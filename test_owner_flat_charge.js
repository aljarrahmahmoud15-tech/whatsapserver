const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

function loadFlatCharge(db, auditRows) {
  const source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
  const start = source.indexOf("function ownerFlatChargeEligibleCaptains()");
  const end = source.indexOf("function collectPendingWeeklyCaptainCharges", start);
  assert.ok(start > 0 && end > start, "flat charge functions must exist in server.js");
  const code = source.slice(start, end);
  const factory = new Function(
    "db",
    "CAPTAIN_SUBSCRIPTION_CENTS",
    "isOfficialGroupAdminPhone",
    "currentCaptainSubscriptionPeriod",
    "officialGroupAdminSnapshotReady",
    "audit",
    "ammanDateKey",
    "WHATSAPP_GROUP_ID",
    `${code}\nreturn { ownerFlatChargeEligibleCaptains, applyOwnerFlatWeeklyCaptainCharges };`,
  );
  return factory(
    db,
    100,
    (phone) => phone === "962700000004",
    () => ({ start: "2026-11-25T00:00:00.000Z", end: "2026-12-02T00:00:00.000Z" }),
    () => true,
    (...args) => auditRows.push(args),
    () => "2026-12-04",
    "120363426604560611@g.us",
  );
}

function makeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      wallet_cents INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      is_bot INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active',
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );
    CREATE TABLE wallet_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      balance_after_cents INTEGER NOT NULL,
      reference TEXT NOT NULL UNIQUE,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL,
      details_json TEXT,
      idempotency_key TEXT
    );
    CREATE TABLE captain_subscription_charges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      status TEXT NOT NULL,
      ledger_id INTEGER,
      reference TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      applied_at TEXT,
      details_json TEXT,
      UNIQUE(user_id, period_start)
    );
  `);
  const insert = db.prepare("INSERT INTO users(id,phone,name,role,wallet_cents,active,is_bot,account_status,archived_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)");
  insert.run(1, "962700000001", "نشط رصيد 5", "captain", 500, 1, 0, "active", null, "2026-12-01T00:00:00.000Z");
  insert.run(2, "962700000002", "نشط رصيد 1", "captain", 100, 1, 0, "active", null, "2026-12-01T00:00:00.000Z");
  insert.run(3, "962700000003", "رصيد أقل من دينار", "captain", 99, 1, 0, "active", null, "2026-12-01T00:00:00.000Z");
  insert.run(4, "962700000004", "مشرف", "captain", 500, 1, 0, "active", null, "2026-12-01T00:00:00.000Z");
  insert.run(5, "962700000005", "غير نشط", "captain", 500, 0, 0, "suspended", null, "2026-12-01T00:00:00.000Z");
  insert.run(6, "962700000006", "بوت", "captain", 500, 1, 1, "active", null, "2026-12-01T00:00:00.000Z");
  insert.run(7, "962700000007", "صفر", "captain", 0, 1, 0, "active", null, "2026-12-01T00:00:00.000Z");
  return db;
}

test("owner flat charge deducts exactly 1.00 from every active non-admin captain with balance and is idempotent", () => {
  const db = makeDb();
  const auditRows = [];
  const { applyOwnerFlatWeeklyCaptainCharges } = loadFlatCharge(db, auditRows);
  const stamp = "2026-12-04T01:00:00.000Z";

  const first = applyOwnerFlatWeeklyCaptainCharges(stamp);
  assert.equal(first.status, "completed");
  assert.deepEqual(first.applied.map((row) => Number(row.id)).sort((a, b) => a - b), [1, 2]);
  assert.equal(first.totalCents, 200);
  assert.equal(first.amountCents, 100);
  assert.equal(first.scope, "all_system_captains");

  const balances = Object.fromEntries(db.prepare("SELECT id,wallet_cents FROM users ORDER BY id").all().map((row) => [row.id, row.wallet_cents]));
  assert.deepEqual(balances, { 1: 400, 2: 0, 3: 99, 4: 500, 5: 500, 6: 500, 7: 0 });

  const charges = db.prepare("SELECT user_id,amount_cents,status FROM captain_subscription_charges ORDER BY user_id").all();
  assert.deepEqual(charges, [
    { user_id: 1, amount_cents: 100, status: "applied" },
    { user_id: 2, amount_cents: 100, status: "applied" },
  ]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wallet_ledger").get().n, 2);
  assert.equal(auditRows.filter((row) => row[0] === "captain.subscription.flat_owner_charged").length, 2);

  const second = applyOwnerFlatWeeklyCaptainCharges("2026-12-04T01:01:00.000Z");
  assert.equal(second.status, "completed");
  assert.equal(second.applied.length, 0);
  assert.equal(second.totalCents, 0);
  assert.deepEqual(second.skipped.filter((row) => row.state === "already_recorded").map((row) => Number(row.id)).sort((a, b) => a - b), [1]);
  assert.deepEqual(Object.fromEntries(db.prepare("SELECT id,wallet_cents FROM users ORDER BY id").all().map((row) => [row.id, row.wallet_cents])), { 1: 400, 2: 0, 3: 99, 4: 500, 5: 500, 6: 500, 7: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM wallet_ledger").get().n, 2);
});
