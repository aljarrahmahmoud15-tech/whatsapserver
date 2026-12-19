// Isolated test of the owner-managed exemption list for official-group deletion policies.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
function grab(name) {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0, "missing " + name);
  let depth = 0, i = src.indexOf("{", src.indexOf(")", start));
  for (; i < src.length; i++) { if (src[i] === "{") depth++; else if (src[i] === "}") { depth--; if (depth === 0) break; } }
  return src.slice(start, i + 1);
}
assert(src.includes("isOfficialGroupAdminPhone(normalizedPhone) || isOfficialGroupDeletionExemptPhone(normalizedPhone)") , "exemption wired into the voice protected-sender check");
assert.strictEqual(src.split("isOfficialGroupAdminPhone(normalizedPhone) || isOfficialGroupDeletionExemptPhone(normalizedPhone)").length - 1, 1, "only the voice policy keeps the exempt-phone list");
// Owner order 2026-12-19: unapproved general messages are kept only for group admins (+bot).
assert.ok(src.includes("if (!normalizedPhone || isBotPhone(normalizedPhone) || isOfficialGroupAdminPhone(normalizedPhone) || isOfficialGroupUnapprovedKeepPhone(normalizedPhone)) {"), "general unapproved deletion exempts only bot, admins and the owner keep list");
const keepHelpers = src.slice(src.indexOf("const OFFICIAL_GROUP_UNAPPROVED_KEEP_PHONES_SETTING_KEY"), src.indexOf("function messageSenderPhoneForProtection"));
const keepCtx = { getSetting: () => null, phoneWithCountry: (v) => String(v || "").replace(/[^0-9]/g, "").replace(/^00/, "").replace(/^0/, "962") };
vm.createContext(keepCtx);
vm.runInContext(keepHelpers + "\nthis.isKeep = isOfficialGroupUnapprovedKeepPhone; this.list = officialGroupUnapprovedKeepPhones;", keepCtx);
assert.equal(keepCtx.list().size, 12, "the owner keep list has the 12 unique numbers");
for (const phone of ["962788171786","962787400067","962790636381","962778754669","962777163063","962798690353","962788005405","962779709696","962796114017","962785772155","962775741160","962779169448"]) assert.equal(keepCtx.isKeep(phone), true, `${phone} kept`);
assert.equal(keepCtx.isKeep("0791234567"), false, "other captain not kept");
assert.ok(src.includes("if (!participant?.isAdmin && !participant?.isSuperAdmin) continue;"), "superadmins count as admins");
const generalStart = src.indexOf("async function handleIncomingGeneralMessageDeletionPolicy");
const generalGuard = src.slice(generalStart, src.indexOf("officialGroupAdminSnapshotReady()", generalStart));
assert.ok(!generalGuard.includes("isOfficialGroupDeletionExemptPhone") && !generalGuard.includes("isOfficialGroupMessageSenderProtected"), "general policy no longer exempts extra phones or protected senders");
const settings = {};
const ctx = {
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  OFFICIAL_GROUP_DELETION_EXEMPT_PHONES_SETTING_KEY: "official_group_deletion_exempt_phones",
  DEFAULT_OFFICIAL_GROUP_DELETION_EXEMPT_PHONES: ["962782192665", "962782023233"],
  phoneWithCountry: (p) => { const d = String(p || "").replace(/\D/g, ""); if (!d) return ""; return d.startsWith("962") ? d : "962" + d.replace(/^0/, ""); },
};
vm.createContext(ctx);
vm.runInContext(grab("officialGroupDeletionExemptPhones"), ctx);
vm.runInContext(grab("isOfficialGroupDeletionExemptPhone"), ctx);
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone("962782192665"), true, "phone 1 exempt");
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone("0782023233"), true, "phone 2 exempt (local format)");
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone("0791234567"), false, "other captain not exempt");
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone(""), false, "empty not exempt");
settings.official_group_deletion_exempt_phones = "0790000001, 0790000002";
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone("0790000001"), true, "setting override honoured");
assert.strictEqual(ctx.isOfficialGroupDeletionExemptPhone("962782192665"), false, "override replaces defaults");
console.log("test_official_group_deletion_exempt: 6/6 pass");
