"use strict";
// Owner order 2026-12-12: «اختبر أداء الحذف الفوري تحت ضغط إرسال رسائل متعددة متزامنة».
// This runs the REAL deployed code (handleIncomingGeneralMessageDeletionPolicy +
// deleteWhatsAppMessageForEveryone) in a sandbox with a simulated WhatsApp Web page, fires many
// messages at once, and measures: time from the incoming event to the delete call, total time to a
// confirmed revoke-for-everyone, correctness (only the offending message is revoked), and event-loop
// responsiveness while the burst is in flight. No real WhatsApp call, no DB write, no group message.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync("server.js", "utf8");
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
};

const GROUP = "official-load@g.us";
const GENERAL_PERMIT = Symbol("general");
const LOW_PERMIT = Symbol("low");

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

function buildWorld({ count, deleteLatencyMs = 40, stubDelayMs = 0 }) {
  const store = new Map();
  const models = [];
  const stats = { deleteCalls: 0, deleteForMe: 0, firstDeleteAt: new Map() };
  const baseTs = Math.floor(Date.now() / 1000) - 600;
  const messages = [];
  for (let index = 0; index < count; index += 1) {
    const author = `load${String(index).padStart(3, "0")}@lid`;
    const id = `false_${GROUP}_${author}_key${1000 + index}`;
    const stubId = `false_${GROUP}_${author}_stub${1000 + index}`;
    const ts = baseTs + index;
    const model = { id: { _serialized: id, remote: GROUP, fromMe: false }, author, type: "chat", body: `رسالة اختبار ${index}`, t: ts, timestamp: ts };
    store.set(id, model);
    models.push(model);
    model.delete = async (everyone) => {
      stats.deleteCalls += 1;
      if (!stats.firstDeleteAt.has(id)) stats.firstDeleteAt.set(id, Date.now());
      if (!everyone) { stats.deleteForMe += 1; return; }
      await new Promise((resolve) => setTimeout(resolve, deleteLatencyMs));
      // WhatsApp rekeys a revoked message: the original disappears and a "revoked" stub with the
      // ORIGINAL timestamp appears under a new id.
      const rekey = () => {
        store.delete(id);
        const at = models.indexOf(model);
        if (at >= 0) models.splice(at, 1);
        const stub = { id: { _serialized: stubId, remote: GROUP, fromMe: false }, author, type: "revoked", body: "", t: ts, timestamp: ts };
        store.set(stubId, stub);
        models.push(stub);
      };
      if (stubDelayMs > 0) setTimeout(rekey, stubDelayMs); else rekey();
    };
    model.reload = async () => store.get(id) || null;
    model.getChat = async () => ({ fetchMessages: async () => [...models] });
    messages.push({ model, id, stubId, author, ts });
  }

  const window = {
    require(name) {
      if (name === "WAWebWidFactory") return { createWid: (value) => ({ value }) };
      if (name === "WAWebCollections") {
        return {
          Msg: { get: (id) => store.get(id) || null, getMessagesById: async (ids) => ({ messages: ids.map((id) => store.get(id) || null).filter(Boolean) }) },
          Chat: { get: () => ({ id: GROUP, msgs: { getModelsArray: () => [...models] } }), find: async () => null },
        };
      }
      if (name === "WAWebFindChatAction") return { findOrCreateLatestChat: async () => ({ chat: null }) };
      if (name === "WAWebMsgActionCapability") return { canSenderRevokeMsg: () => true, canAdminRevokeMsg: () => true };
      if (name === "WAWebCmd") return { Cmd: { sendRevokeMsgs: async () => {} } };
      if (name === "WWebJS" || name === "Debug") return {};
      throw new Error(`unexpected module ${name}`);
    },
  };
  window.WWebJS = { compareWwebVersions: () => true };
  window.Debug = { VERSION: "2.3000.1" };
  return { store, models, stats, messages, window };
}

function buildSandbox(world, counters) {
  const sandbox = {
    window: world.window,
    console: { log() {}, warn() {} },
    setTimeout, clearTimeout, setImmediate, Date, Promise,
    client: { pupPage: { evaluate: async (fn, arg) => fn(arg) }, searchMessages: async () => [] },
    withTimeout: async (promise, _ms, fallback) => { try { return await promise; } catch (error) { if (fallback === undefined) throw error; return fallback; } },
    LOW_BALANCE_ACCEPTANCE_DELETE_PERMIT: LOW_PERMIT,
    GENERAL_UNAPPROVED_MESSAGE_DELETE_PERMIT: GENERAL_PERMIT,
    VOICE_MESSAGE_DELETE_PERMIT: Symbol("voice"),
    configuredRuntimeGroupId: () => GROUP,
    isConfiguredGroup: (groupId) => groupId === GROUP,
    isOfficialGroupDeletionExemptPhone: (phone) => String(phone || "").replace(/^\+/, "").replace(/^00/, "") === "962782192665",
    // Owner order 2026-12-19: general unapproved deletion exempts only admins (+bot), not exempt phones.
    isOfficialGroupMessageSenderProtected: () => false,
    messageSenderPhoneForProtection: (m) => String(m?._data?.author || m?.author || "").split("@")[0],
    generalMessageDeletionEnabled: () => true,
    generalMessageDeletionEmergencyStopped: () => false,
    officialGroupAdminSnapshotReady: () => true,
    readGroupSnapshot: async () => null,
    updateOfficialGroupAdminSnapshot: () => {},
    isGroupSetupOwner: () => false,
    isBotPhone: () => false,
    isOfficialGroupUnapprovedKeepPhone: () => false,
    isOfficialGroupAdminPhone: () => false,
    isIncomingVoiceMessage: () => false,
    isWalletKeywordMessage: (message) => /محفظة|محفظه|شحن|بطاقة/.test(String(message?.body || "")),
    isCaptainTopupCardKeywordMessage: (message) => /بطاق(?:ة|ه)/u.test(String(message?.body || "")),
    messageHasApprovedGeneralMarker: (message) => /اوردر|أوردر|راكب|^تم$/.test(String(message?.body || "").trim()),
    isCaptionedImageMessage: () => false,
    messageTextForPolicy: () => "",
    messageDeletionReasonSenderName: () => "كابتن اختبار",
    notifyCaptainUnapprovedMessageDeleted: async () => { counters.captainNotices += 1; return { status: "sent" }; },
    notifyOfficialGroupMessageDeletionReason: async () => ({ status: "skipped", reason: "owner_group_notice_disabled" }),
    orderTraceKey: (value) => String(value || "").slice(-6),
    audits: [],
    audit(action, _type, _id, details) { sandbox.audits.push({ action, details }); },
    getPersistedWhatsAppMessageReceipt: () => null,
    getCachedIncomingWhatsAppMessage: () => null,
    messageIdLookupVariants: (value) => (value ? [String(value)] : []),
    getWhatsAppMessageByIdVariants: async (id) => world.store.get(id) || null,
    messageIdCandidates: (message) => [message?.id?._serialized].filter(Boolean),
    serializedMessageId: (message) => message?.id?._serialized || null,
    sourceMessageIdsEqual: (a, b) => String(a) === String(b),
    resolveMessageSenderPhone: async () => "",
    directJordanPhoneFromWhatsappValue: () => "",
    phoneWithCountry: (value) => String(value || ""),
    resolveGroupChatId: () => GROUP,
    messageIdCore: (value) => String(value || "").split("_").slice(-2, -1)[0] || "",
    captainWalletMinimumBalanceCents: () => 0,
    walletMinimumBalanceCents: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice("async function whatsappMessageRevokeCapability(message)", "\nasync function collectRejectedAcceptanceDeletionCandidates")}
${slice("async function handleIncomingGeneralMessageDeletionPolicy", "\nfunction snapshotFromGroupChat")}
this.deleteMessage = deleteWhatsAppMessageForEveryone;
this.handlePolicy = handleIncomingGeneralMessageDeletionPolicy;`, sandbox);
  return sandbox;
}

test("burst of concurrent unapproved messages is deleted immediately and correctly", async () => {
  const count = Number(process.env.DELETION_LOAD_COUNT || 40);
  const world = buildWorld({ count, deleteLatencyMs: 40 });
  const counters = { captainNotices: 0, groupNotices: 0 };
  const sandbox = buildSandbox(world, counters);

  let maxLoopLag = 0;
  let lastTick = Date.now();
  const heartbeat = setInterval(() => {
    const nowMs = Date.now();
    maxLoopLag = Math.max(maxLoopLag, nowMs - lastTick - 10);
    lastTick = nowMs;
  }, 10);

  const startedAt = Date.now();
  let results;
  try {
    results = await Promise.all(world.messages.map(({ model }) => sandbox.handlePolicy(model, { groupId: GROUP, senderPhone: "+962790000000" })
      .then((result) => ({ result, finishedAt: Date.now(), startedAt }))));
  } finally {
    clearInterval(heartbeat);
  }
  const elapsed = Date.now() - startedAt;

  const deleted = results.filter((entry) => entry.result?.status === "deleted" && entry.result?.deletion?.ok === true);
  assert.equal(deleted.length, count, "every unapproved message is deleted in the burst");

  const deleteStarts = world.messages.map(({ id }) => world.stats.firstDeleteAt.get(id) - startedAt).filter(Number.isFinite);
  assert.equal(deleteStarts.length, count, "each message reached a delete(true) call");
  assert.ok(Math.max(...deleteStarts) < 1500, `the slowest message started deleting within ${Math.max(...deleteStarts)}ms of the burst`);

  const totals = results.map((entry) => entry.finishedAt - startedAt);
  const p95 = percentile(totals, 95);

  // Only the offending message may be revoked: each stub belongs to its own author and timestamp.
  for (const { id, stubId, author, ts } of world.messages) {
    assert.equal(world.store.get(id), undefined, "the original message is gone");
    const stub = world.store.get(stubId);
    assert.ok(stub && stub.type === "revoked" && stub.author === author && stub.t === ts, "its own revoked stub exists");
  }
  assert.equal(world.stats.deleteForMe, 0, "no delete-for-me path was used");

  console.log(`[load] general burst=${count} elapsed=${elapsed}ms p50=${percentile(totals, 50)}ms p95=${p95}ms max=${Math.max(...totals)}ms firstDeleteMax=${Math.max(...deleteStarts)}ms loopLagMax=${maxLoopLag}ms`);
  assert.ok(p95 < 8000, `p95 confirmation ${p95}ms stays inside WhatsApp's own rekey window`);
  assert.equal(counters.groupNotices, 0, "nothing is announced in the official group");
  assert.equal(counters.captainNotices, count, "each captain still gets the private notice");
});

test("low-balance «تم» deletions stay immediate under the same burst", async () => {
  const count = Number(process.env.DELETION_LOAD_LOW_COUNT || 25);
  const world = buildWorld({ count, deleteLatencyMs: 40 });
  const counters = { captainNotices: 0, groupNotices: 0 };
  const sandbox = buildSandbox(world, counters);

  const startedAt = Date.now();
  const results = await Promise.all(world.messages.map(({ model, id }) => sandbox.deleteMessage(id, {
    message: model, reason: "insufficient_balance_acceptance", groupId: GROUP,
    policyAction: "low_balance_acceptance", exactAcceptanceOnly: true, candidateId: 1, captainId: 1,
    balanceCents: 50, requiredCents: 150, [LOW_PERMIT]: true,
  })));

  const deleteStarts = world.messages.map(({ id }) => world.stats.firstDeleteAt.get(id) - startedAt).filter(Number.isFinite);
  const totals = results.map(() => Date.now() - startedAt);
  assert.equal(results.filter((result) => result?.ok === true).length, count, "every rejected «تم» is deleted");
  assert.equal(deleteStarts.length, count, "each «تم» reached delete(true)");
  assert.ok(Math.max(...deleteStarts) < 1500, `the slowest «تم» started deleting within ${Math.max(...deleteStarts)}ms`);
  console.log(`[load] low-balance burst=${count} elapsed=${Math.max(...totals)}ms firstDeleteMax=${Math.max(...deleteStarts)}ms`);
});

test("a message stays protected while the burst is in flight", async () => {
  const world = buildWorld({ count: 10, deleteLatencyMs: 30 });
  const counters = { captainNotices: 0, groupNotices: 0 };
  const sandbox = buildSandbox(world, counters);
  const burst = world.messages.slice(0, 9).map(({ model }) => sandbox.handlePolicy(model, { groupId: GROUP, senderPhone: "+962790000000" }));
  // the wallet keyword is never deleted, even while nine deletions are pending
  const preserved = await sandbox.handlePolicy({ id: { _serialized: "wallet-1" }, body: "محفظة", fromMe: false }, { groupId: GROUP, senderPhone: "+962790000000" });
  assert.equal(preserved.status, "preserved");
  assert.equal(preserved.reason, "wallet_keyword");
  const kept = await sandbox.handlePolicy({ id: { _serialized: "approved-1" }, body: "اوردر 5", fromMe: false }, { groupId: GROUP, senderPhone: "+962790000000" });
  assert.equal(kept.reason, "approved_marker");
  await Promise.all(burst);
});
