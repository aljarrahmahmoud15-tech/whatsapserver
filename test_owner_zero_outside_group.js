// Isolated test: owner-zero-outside-group preview/apply. Never requires server.js.
const fs = require("fs");
const path = require("path");
const os = require("os");
const vm = require("vm");
const assert = require("assert");
const Database = require("better-sqlite3");

const src = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
function slice(name, endMarker) {
  const start = src.indexOf(name);
  assert(start > 0, "missing " + name);
  const end = src.indexOf(endMarker, start);
  assert(end > start, "missing end for " + name);
  return src.slice(start, end + endMarker.length);
}
const code = [
  slice("const OWNER_ZERO_OUTSIDE_CONFIRMATION", "\n"),
  slice("async function ownerZeroOutsideGroupCandidates()", "\n}\n"),
  slice('app.get("/api/admin/captains/owner-zero-outside-group/preview"', "\n});\n"),
  slice("async function executeOwnerZeroOutsideGroup(", "\n}\n"),
  slice('app.post("/api/admin/captains/owner-zero-outside-group/apply"', "\n});\n"),
].join("");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zero-outside-"));
const db = new Database(path.join(dir, "t.sqlite"));
db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, name TEXT, registration_name TEXT, wallet_cents INTEGER, role TEXT, active INTEGER, is_bot INTEGER, account_status TEXT, archived_at TEXT, merged_into_user_id INTEGER, updated_at TEXT);
CREATE TABLE wallet_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, order_id INTEGER, type TEXT, amount_cents INTEGER, balance_after_cents INTEGER, reference TEXT, note TEXT, created_at TEXT, details_json TEXT, idempotency_key TEXT);`);
const ins = db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)");
ins.run(1, "962778960765", "owner", null, 8366, "captain", 1, 0, "active", null, null); // owner/bot, outside
ins.run(2, "962790862891", "a", "A", 1437, "captain", 1, 0, "active", null, null); // group owner, outside
ins.run(9, "962770000001", "h", null, 777, "captain", 1, 0, "active", null, null); // plain outside
ins.run(3, "962776271415", "b", null, 1323, "captain", 1, 0, "active", null, null); // outside
ins.run(4, "962779819698", "c", null, 1227, "captain", 1, 0, "active", null, null); // INSIDE
ins.run(5, "962792935154", "d", null, 5, "captain", 0, 0, "suspended", null, null); // suspended
ins.run(6, "962782288027", "e", null, 5, "captain", 1, 0, "active", "2026-01-01", null); // archived
ins.run(7, "merged-1", "f", null, 500, "captain", 1, 0, "merged", null, 2); // merged
ins.run(8, "962770038476", "g", null, 0, "captain", 1, 0, "active", null, null); // zero

const GROUP = "120363000000000001";
const snapshots = [
  { id: GROUP, isGroup: true, name: "official", participants: [{ id: { _serialized: "962779819698@c.us" } }, { id: { _serialized: "962778960765@c.us" } }, { id: { user: "962771171953" } }] },
  { id: GROUP, isGroup: true, name: "official", participants: [{ id: { _serialized: "962779819698@c.us" } }, { id: { _serialized: "962778960765@c.us" } }] }, // membership changed before apply
];
let reads = 0;
const audits = [], calls = [];
const routes = { get: {}, post: {} };
const handlers = { preview: null, apply: null };
const ok = () => (req, res) => res;
const app = { get: (p, _a, _b, h) => { routes.get[p] = h; }, post: (p, _a, _b, h) => { routes.post[p] = h; } };
const ctx = {
  require, path, fs, db,
  DATA_DIR: dir, console,
  money: (v) => (Number(v || 0) / 100).toFixed(2),
  now: () => new Date().toISOString(),
  configuredRuntimeGroupId: () => GROUP,
  isConfiguredGroup: (g) => g === GROUP,
  readGroupSnapshot: async () => snapshots[Math.min(reads++, snapshots.length - 1)],
  resolveGroupChat: async () => null,
  client: { getChatById: async () => ({ groupMetadata: { owner: "962790862891@c.us" } }) }, isReady: true,
  withTimeout: async (p, _ms, fb) => (await p) || fb,
  phoneWithCountry: (v) => String(v || "").replace(/^0?(\d+)$/, (m, d) => "962" + d.replace(/^962/, "")).slice(0, 13),
  groupParticipantPhone: (p) => String(p.id._serialized || p.id.user).replace(/@c\.us$/, ""),
  isProtectedOwnerIdentity: (p) => p === "962778960765" || p === "962771171953",
  audit: (...a) => audits.push(a),
  app, requireOwnerAdmin: ok(), adminReadLimiter: ok(), adminMutationLimiter: ok(),
};
vm.runInNewContext(code + "\nthis.OWNER_ZERO_OUTSIDE_CONFIRMATION=OWNER_ZERO_OUTSIDE_CONFIRMATION;this.__t={candidates:ownerZeroOutsideGroupCandidates,exec:executeOwnerZeroOutsideGroup};", ctx);
const T = ctx.__t;

function mkRes() { const r = { code: 0, body: null, setHeader() {}, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; } }; return r; }

(async () => {
  // 1. Preview is read-only and lists only active outside non-bot/non-merged/non-archived with balance>0
  const before = db.prepare("SELECT SUM(wallet_cents) s FROM users").get().s;
  const res = mkRes(); await routes.get["/api/admin/captains/owner-zero-outside-group/preview"]({ query: {} }, res);
  assert.strictEqual(res.body.readOnly, true);
  assert.strictEqual(res.body.count, 2, "expected 2 outside candidates, got " + res.body.count);
  assert.strictEqual(JSON.stringify(res.body.candidates.map((c) => c.id).sort()), JSON.stringify([3, 9]));
  assert.strictEqual(res.body.totalCents, 1323 + 777);
  assert.strictEqual(res.body.protectedExcluded.length, 2, "group owner must be excluded as protected");
  assert.strictEqual(db.prepare("SELECT SUM(wallet_cents) s FROM users").get().s, before, "preview must not mutate");
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM wallet_ledger").get().c, 0);

  // 2. Apply requires exact confirmation
  let res2 = mkRes(); await routes.post["/api/admin/captains/owner-zero-outside-group/apply"]({ body: { confirmation: "wrong" } }, res2);
  assert.strictEqual(res2.code, 400);
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM wallet_ledger").get().c, 0);

  // 3. Apply zeroes exactly candidates, writes ledger + audit, makes a backup, touches nothing else
  res2 = mkRes(); await routes.post["/api/admin/captains/owner-zero-outside-group/apply"]({ body: { confirmation: T ? ctx.OWNER_ZERO_OUTSIDE_CONFIRMATION : "" } }, res2);
  assert.strictEqual(res2.code, 200, JSON.stringify(res2.body));
  assert.strictEqual(res2.body.appliedCount, 2);
  assert.strictEqual(res2.body.totalZeroed, "21.00");
  assert.strictEqual(res2.body.notifications, "none");
  const bal = Object.fromEntries(db.prepare("SELECT id,wallet_cents FROM users").all().map((r) => [r.id, r.wallet_cents]));
  assert.strictEqual(JSON.stringify(bal), JSON.stringify({ 1: 8366, 2: 1437, 3: 0, 4: 1227, 5: 5, 6: 5, 7: 500, 8: 0, 9: 0 }));
  const led = db.prepare("SELECT * FROM wallet_ledger ORDER BY id").all();
  assert.strictEqual(led.length, 2);
  assert.strictEqual(led[0].type, "owner_zero_outside_group");
  assert.strictEqual(led[0].amount_cents, -1323);
  assert.strictEqual(led[0].balance_after_cents, 0);
  assert.ok(audits.some((a) => a[0] === "captain.wallet.owner_zeroed_outside_group"));
  assert.ok(res2.body.backup && fs.existsSync(path.join(dir, "backups", res2.body.backup)), "backup must exist");
  assert.ok(!JSON.stringify(res2.body).includes("962770000001"), "no full phone in response");

  // 4. Re-run is idempotent (already) and changes nothing
  const res3 = mkRes(); await routes.post["/api/admin/captains/owner-zero-outside-group/apply"]({ body: { confirmation: ctx.OWNER_ZERO_OUTSIDE_CONFIRMATION } }, res3);
  assert.strictEqual(res3.body.appliedCount, 0);
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM wallet_ledger").get().c, 2);

  // 5. Static: routes are owner-only and the deleted server.js money paths are untouched (checked separately by gates)
  assert.ok(src.includes('app.post("/api/admin/captains/owner-zero-outside-group/apply", requireOwnerAdmin, adminMutationLimiter'));
  assert.ok(!/sendDirect|sendMessage|sendServer2DirectAtMostOnce/.test(code), "zeroing code must not send any message");
  console.log("RESULT: PASS owner-zero-outside-group");
})().catch((e) => { console.error("FAIL", e); process.exit(1); });
