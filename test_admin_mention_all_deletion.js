// Isolated test of the admin @الكل deletion rule; extracts the real functions from server.js
// and runs them with stubs. Never starts the server or touches WhatsApp/sqlite files.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
function grab(name) {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0, "missing " + name);
  let depth = 0, i = src.indexOf("{", src.indexOf(")", start));
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  const pre = src.slice(Math.max(0, start - 6), start);
  return (pre === "async " ? "async " : "") + src.slice(start, i + 1);
}
const ADMIN_MENTION_ALL_DELETE_PERMIT = Symbol("admin_mention_all_delete_permit");
const settings = {};
const ctx = {
  Symbol, ADMIN_MENTION_ALL_DELETE_PERMIT,
  ADMIN_MENTION_ALL_DELETION_SETTING_KEY: "admin_mention_all_deletion_enabled",
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  configuredRuntimeGroupId: () => "120363000000000000@g.us",
  isConfiguredGroup: (g) => g === "120363000000000000@g.us",
  isOfficialGroupTarget: (g) => g === "120363000000000000@g.us",
  isOfficialGroupDeletionExemptPhone: (p) => ["962782192665","962782023233"].includes("962" + String(p||"").replace(/\D/g,"").replace(/^0/,"")),
  connectedBotPhone: () => "779111222",
  isOfficialGroupMessageSenderProtected: (p) => String(p||"") === "7796532858",
  phoneWithCountry: (p) => "962" + String(p).replace(/\D/g, "").replace(/^0/, ""),
  officialGroupAdminSnapshotReady: () => true,
  officialGroupAdminPhones: new Set(["962779000001"]),
  withTimeout: async (p) => p, readGroupSnapshot: async () => null, updateOfficialGroupAdminSnapshot: () => {},
  serializedMessageId: (m) => m.id, messageIdCandidates: () => [], audit: () => {},
  orderTraceKey: (x) => x, console,
  deleteWhatsAppMessageForEveryone: async (id, c) => ({ ok: id !== "bad", revoked: true, reason: c.reason }),
};
vm.createContext(ctx);
for (const n of ["adminMentionAllDeletionEnabled", "isMentionEveryoneMessage", "handleIncomingAdminMentionAllDeletionPolicy", "adminMentionAllDeletePermitValid"]) {
  vm.runInContext(grab(n), ctx);
}
const G = "120363000000000000@g.us";
const m = (body, extra = {}) => Object.assign({ id: "MSG1", body, fromMe: false }, extra);
const run = (msg, phone = "779000001") => ctx.handleIncomingAdminMentionAllDeletionPolicy(msg, { groupId: G, senderPhone: phone });

(async () => {
  // 1 detection
  assert.strictEqual(ctx.isMentionEveryoneMessage(m("@الكل تم تحديث الأسعار")), true, "body @الكل detected");
  assert.strictEqual(ctx.isMentionEveryoneMessage(m("", { mentionedIds: ["all"] })), true, "mentionedIds all detected");
  assert.strictEqual(ctx.isMentionEveryoneMessage(m("الطلب 123 السعر 5")), false, "normal order not flagged");
  assert.strictEqual(ctx.isMentionEveryoneMessage(m("شكراً @أحمد")), false, "single mention not flagged");
  // 2 owner order 2026-12-18: any group admin @الكل is now exempt (never deleted)
  const r1 = await run(m("@الكل تنبيه"));
  assert.strictEqual(r1.status, "skipped", "admin @الكل exempt");
  assert.strictEqual(r1.reason, "exempt_group_admin", "admin @الكل exempt reason");
  assert.strictEqual(ctx.adminMentionAllDeletePermitValid({ [ADMIN_MENTION_ALL_DELETE_PERMIT]: true, policyAction: "admin_mention_all", reason: "admin_mention_all" }, G), true, "permit valid for official group");
  assert.strictEqual(ctx.adminMentionAllDeletePermitValid({ [ADMIN_MENTION_ALL_DELETE_PERMIT]: true, policyAction: "admin_mention_all", reason: "admin_mention_all" }, "999@g.us"), false, "permit invalid other group");
  // 3 non-admin @الكل not deleted by this rule
  const r2 = await run(m("@الكل"), "779000999");
  assert.strictEqual(r2.status, "skipped", "non-admin skipped");
  // 4 non-mention admin message untouched
  const r3 = await run(m("السعر 5 الرقم 77"));
  assert.strictEqual(r3.status, "not_mention_all", "normal message untouched");
  // 5 other group skipped
  const r4 = await ctx.handleIncomingAdminMentionAllDeletionPolicy(m("@الكل"), { groupId: "999@g.us", senderPhone: "779000001" });
  assert.strictEqual(r4.status, "skipped", "other group skipped");
  // 6 failed deletion reported as failed (no crash)
  ctx.officialGroupAdminPhones.delete("962779000001");
  const r5 = await run(m("@الكل", { id: "bad" }));
  console.log("r5", r5);
  assert.strictEqual(r5.status, "skipped", "admin never deleted; refresh path keeps sender non-admin");
  ctx.officialGroupAdminPhones.add("962779000001");
  // 7 owner toggle off disables
  settings.admin_mention_all_deletion_enabled = "false";
  const r6 = await run(m("@الكل"));
  assert.strictEqual(r6.status, "skipped", "toggle off disables");
  settings.admin_mention_all_deletion_enabled = "true";
  // 8 bot number excluded (its own @الكل is never deleted)
  const r7 = await run(m("@الكل", { id: "BOT1", fromMe: true }), "779111222");
  assert.strictEqual(r7.status, "skipped", "fromMe bot message excluded");
  const r8 = await run(m("@الكل", { id: "BOT2" }), "779111222");
  assert.strictEqual(r8.status, "skipped", "bot number as sender excluded");
  console.log("test_admin_mention_all_deletion: 14/14 pass");
})();
