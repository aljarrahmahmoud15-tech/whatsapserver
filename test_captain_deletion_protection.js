// Isolated test of the owner-protected captain phones (no delete/archive/remove/merge/auto-suspend).
// Extracts the real helpers from server.js and runs them with stubs. Never starts the server,
// never touches WhatsApp, sqlite or the real settings.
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
const USER_ORDER = "962790636381";
const USER_NEW = "962788171786";
const USER_NEW2 = "962787400067";
const USER_NEW3 = "962779169448";
const OTHER = "962799999999";
const users = {
  1: { id: 1, phone: USER_ORDER }, 2: { id: 2, phone: USER_NEW }, 3: { id: 3, phone: OTHER },
  4: { id: 4, phone: USER_NEW2 }, 5: { id: 5, phone: USER_NEW3 },
};
const settings = {};
const audits = [];
const ctx = {
  console,
  BOT_PHONE: "962795528016", BOT_PHONE_INTL: "962778960765",
  db: { prepare: () => ({ get: (id) => users[Number(id)] }) },
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  phoneWithCountry: (p) => {
    const d = String(p || "").replace(/\D/g, "");
    if (!d) return "";
    if (d.startsWith("962")) return d;
    return "962" + d.replace(/^0/, "");
  },
  audit: (...a) => audits.push(a),
};
vm.createContext(ctx);
vm.runInContext(src.match(/const DEFAULT_CAPTAIN_DELETION_PROTECTED_PHONES = \[[\s\S]*?\];/)[0], ctx);
vm.runInContext(grab("captainDeletionProtectedPhones"), ctx);
vm.runInContext(grab("isCaptainDeletionProtected"), ctx);
vm.runInContext(grab("isCaptainIdDeletionProtected"), ctx);
vm.runInContext(grab("rejectCaptainRemovalIfProtected"), ctx);
const fakeRes = () => {
  const r = { statusCode: null, body: null, status(c) { r.statusCode = c; return r; }, json(b) { r.body = b; return r; } };
  return r;
};

(async () => {
  const list = ctx.captainDeletionProtectedPhones();
  for (const p of ["962788171786", "962787400067", "962790636381", "962778754669", "962777163063", "962798690353", "962788005405", "962779709696", "962796114017", "962775741160", "962785772155", "962779169448", "962795528016", "962778960765"]) {
    assert.ok(list.has(p), "protected list has " + p);
  }
  assert.ok(!list.has(OTHER), "other number not protected");
  assert.strictEqual(ctx.isCaptainDeletionProtected("0790636381"), true, "local format protected");
  assert.strictEqual(ctx.isCaptainDeletionProtected("+962 78 817 1786"), true, "plus/spaced format protected");
  assert.strictEqual(ctx.isCaptainDeletionProtected(OTHER), false, "other number not protected");
  assert.strictEqual(ctx.isCaptainIdDeletionProtected(1), true, "id protected");
  assert.strictEqual(ctx.isCaptainIdDeletionProtected(3), false, "id not protected");
  assert.strictEqual(ctx.isCaptainIdDeletionProtected("x"), false, "invalid id not protected");

  const before = audits.length;
  const res = fakeRes();
  assert.strictEqual(ctx.rejectCaptainRemovalIfProtected(res, "captain_delete", 2), true, "protected id rejected");
  assert.strictEqual(res.statusCode, 403, "403");
  assert.strictEqual(res.body.code, "captain_deletion_protected", "code");
  assert.strictEqual(res.body.mutation, "none", "no mutation");
  assert.ok(String(res.body.error).includes("محمي"), "arabic message");
  assert.strictEqual(audits.length, before + 1, "audit written");
  assert.strictEqual(audits[before][0], "captain.removal.blocked_by_protection", "audit event");

  const res2 = fakeRes();
  assert.strictEqual(ctx.rejectCaptainRemovalIfProtected(res2, "captain_delete", 3), false, "non-protected allowed through");
  assert.strictEqual(res2.statusCode, null, "no response for non-protected");

  // Every removal path that consults the pause guard must consult protection first.
  for (const op of ["user_archive", "suspend_and_remove_from_group"]) {
    assert.ok(src.includes(`rejectCaptainRemovalIfProtected(res, "${op}", id)) return;`), op + " guarded");
  }
  assert.ok(src.includes('rejectCaptainRemovalIfProtected(res, "captain_delete", Number(req.params.id))'), "delete guarded");
  assert.ok(src.includes('rejectCaptainRemovalIfProtected(res, "remove_outside_group", targetId)'), "remove outside guarded");
  assert.ok(src.includes('rejectCaptainRemovalIfProtected(res, "captain_merge", Number(req.params.id))'), "merge guarded");
  assert.ok(src.includes("isProtectedOwnerIdentity(phone) || isCaptainDeletionProtected(phone) })"), "bulk plan guarded");
  assert.ok(src.includes("isProtectedOwnerIdentity(phone) || isCaptainDeletionProtected(phone);"), "cleanup guarded");
  assert.ok(src.includes("isCaptainDeletionProtected(phone)) return { status: \"protected\" };"), "zero-balance auto guarded");
  assert.ok(src.includes("if (isCaptainDeletionProtected(normalized)) {"), "group-leave auto suspend guarded");

  console.log("test_captain_deletion_protection: ALL PASSED (" + list.size + " protected)");
})().catch((e) => { console.error(e); process.exit(1); });
