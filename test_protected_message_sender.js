// Isolated test: messages from 962776532858 are never deleted in the official group.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
function grab(name) {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0, "missing " + name);
  let depth = 0, i = src.indexOf("{", src.indexOf(")", start));
  for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}") { depth--; if (depth === 0) break; } }
  const pre = src.slice(Math.max(0, start - 6), start);
  return (pre === "async " ? "async " : "") + src.slice(start, i + 1);
}
const G = "120363000000000000@g.us";
const settings = {};
const audits = [];
const ctx = {
  console, ADMIN_MENTION_ALL_DELETION_SETTING_KEY: "admin_mention_all_deletion_enabled", OFFICIAL_GROUP_MESSAGE_SENDER_PROTECTED_PHONES_SETTING_KEY: "official_group_message_sender_protected_phones",
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  phoneWithCountry: (p) => { const d = String(p || "").replace(/\D/g, ""); if (!d) return ""; return d.startsWith("962") ? d : "962" + d.replace(/^0/, ""); },
  audit: (...a) => audits.push(a),
  ADMIN_MENTION_ALL_DELETE_SETTING_KEY: "admin_mention_all_deletion_enabled",
  configuredRuntimeGroupId: () => G, isConfiguredGroup: (g) => g === G, isOfficialGroupTarget: (g) => g === G,
  isOfficialGroupDeletionExemptPhone: () => false, connectedBotPhone: () => "962795528016",
  officialGroupAdminSnapshotReady: () => true, officialGroupAdminPhones: new Set(["962776532858", "962779000001"]),
  withTimeout: async (p) => p, readGroupSnapshot: async () => null, updateOfficialGroupAdminSnapshot: () => {},
  serializedMessageId: (m) => m.id, messageIdCandidates: () => [], orderTraceKey: (x) => x,
  deleteWhatsAppMessageForEveryone: async (id) => ({ ok: true, revoked: true, deleted: true }),
  orderTraceKey: (x) => x,
};
vm.createContext(ctx);
vm.runInContext(src.match(/const DEFAULT_OFFICIAL_GROUP_MESSAGE_SENDER_PROTECTED_PHONES = \[[^\]]*\];/)[0], ctx);
for (const n of ["officialGroupMessageSenderProtectedPhones", "isOfficialGroupMessageSenderProtected", "messageSenderPhoneForProtection", "adminMentionAllDeletionEnabled", "isMentionEveryoneMessage", "handleIncomingAdminMentionAllDeletionPolicy"]) vm.runInContext(grab(n), ctx);

(async () => {
  assert.ok(ctx.isOfficialGroupMessageSenderProtected("962776532858"), "protected");
  assert.ok(ctx.isOfficialGroupMessageSenderProtected("0776532858"), "local format");
  assert.strictEqual(ctx.isOfficialGroupMessageSenderProtected("962779000001"), false, "other not protected");
  assert.strictEqual(ctx.messageSenderPhoneForProtection({ fromMe: false, _data: { author: "962776532858@c.us" } }), "962776532858", "sender from group author");
  assert.strictEqual(ctx.messageSenderPhoneForProtection({ fromMe: true, _data: { author: "962776532858@c.us" } }), "", "bot message ignored");
  // @الكل from protected number in official group is never deleted
  const r = await ctx.handleIncomingAdminMentionAllDeletionPolicy({ id: "M1", body: "@الكل تنبيه", fromMe: false, _data: { author: "962776532858@c.us" } }, { groupId: G, senderPhone: "962776532858" });
  assert.strictEqual(r.status, "skipped", "protected @الكل skipped");
  assert.strictEqual(r.reason, "exempt_sender", "reason");
  assert.ok(audits.some((a) => a[0] === "admin_mention_all_deletion.skipped_protected_message_sender"), "audit written");
  // source checks for every deletion path
  assert.ok((src.match(/isOfficialGroupDeletionExemptPhone\(normalizedPhone\) \|\| isOfficialGroupMessageSenderProtected\(normalizedPhone\)/g) || []).length === 1, "voice guarded");
  // Owner order 2026-12-19: the general unapproved policy keeps only admins (+bot).
  assert.ok(src.includes("if (!normalizedPhone || isBotPhone(normalizedPhone) || isOfficialGroupAdminPhone(normalizedPhone) || isOfficialGroupUnapprovedKeepPhone(normalizedPhone)) {"), "general policy is bot + admins + owner keep list");
  assert.ok(src.includes("isOfficialGroupMessageSenderProtected(messageSenderPhoneForProtection(context.message))"), "central guard");
  assert.ok(src.includes("isCaptainAcceptance(quotedBody) && !isOfficialGroupMessageSenderProtected(messageSenderPhoneForProtection(quotedForRecovery))"), "owner quoted acceptance guarded");
  console.log("test_protected_message_sender: ALL PASSED");
})().catch((e) => { console.error(e); process.exit(1); });
