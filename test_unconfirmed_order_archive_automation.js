"use strict";

const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  UNCONFIRMED_OPEN_ORDER_ARCHIVE_AFTER_MS,
  UNCONFIRMED_OPEN_ORDER_ARCHIVE_INTERVAL_MS,
  createUnconfirmedOpenOrderArchiveSweep,
  scheduleUnconfirmedOpenOrderArchiveSweep,
} = require("./unconfirmed-order-archive");

const serverSource = fs.readFileSync("server.js", "utf8");
assert.match(serverSource, /function startUnconfirmedOpenOrderArchiveScheduler\(\) \{/);
assert.match(serverSource, /scheduleUnconfirmedOpenOrderArchiveSweep\(\{ sweep, logger: console \}\)/);
assert.match(serverSource, /startOrderArchiveScheduler\(\);\s+startUnconfirmedOpenOrderArchiveScheduler\(\);/);
assert.match(serverSource, /const ORDER_ARCHIVE_AUTOMATION_ENABLED = String\(process\.env\.ORDER_ARCHIVE_AUTOMATION_ENABLED \?\? "true"\)\.trim\(\)\.toLowerCase\(\) !== "false";/,
  "the terminal-order archive scheduler is enabled by default and supports an explicit pause");

const GROUP = "approved-test-group@g.us";
const OTHER_GROUP = "unapproved-test-group@g.us";
const NOW_MS = Date.parse("2026-11-30T00:00:00.000Z");
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "unconfirmed-order-archive-test-"));
const db = new Database(path.join(tempDir, "archive-test.sqlite"));

try {
  db.exec(`
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      order_no INTEGER NOT NULL,
      source_message_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      status TEXT NOT NULL,
      captain_user_id INTEGER,
      pending_captain_user_id INTEGER,
      pending_message_id TEXT,
      pending_at TEXT,
      accepted_message_id TEXT,
      accepted_at TEXT,
      confirmed_by_phone TEXT,
      settlement_state TEXT,
      archive_state TEXT,
      archived_at TEXT,
      archive_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE order_candidates (
      id INTEGER PRIMARY KEY,
      source_message_id TEXT NOT NULL,
      group_id TEXT NOT NULL,
      final_order_id INTEGER,
      status TEXT NOT NULL,
      archive_state TEXT,
      pending_captain_user_id INTEGER,
      pending_message_id TEXT,
      pending_at TEXT
    );
    CREATE TABLE order_candidate_acceptances (
      id INTEGER PRIMARY KEY,
      candidate_id INTEGER NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE order_settlements (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE TABLE wallet_ledger (id INTEGER PRIMARY KEY, order_id INTEGER);
    CREATE TABLE order_confirmation_deliveries (id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, status TEXT NOT NULL);
  `);

  const insertOrder = db.prepare(`
    INSERT INTO orders(
      id,order_no,source_message_id,group_id,status,captain_user_id,
      pending_captain_user_id,pending_message_id,pending_at,accepted_message_id,
      accepted_at,confirmed_by_phone,settlement_state,archive_state,archived_at,
      archive_reason,created_at,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  function addOrder(id, overrides = {}) {
    const createdAt = new Date(NOW_MS - 4 * 60 * 60 * 1000).toISOString();
    const row = {
      id,
      order_no: id,
      source_message_id: `source-${id}`,
      group_id: GROUP,
      status: "open",
      captain_user_id: null,
      pending_captain_user_id: null,
      pending_message_id: null,
      pending_at: null,
      accepted_message_id: null,
      accepted_at: null,
      confirmed_by_phone: null,
      settlement_state: "unlinked",
      archive_state: "active",
      archived_at: null,
      archive_reason: null,
      created_at: createdAt,
      updated_at: createdAt,
      ...overrides,
    };
    insertOrder.run(
      row.id,row.order_no,row.source_message_id,row.group_id,row.status,row.captain_user_id,
      row.pending_captain_user_id,row.pending_message_id,row.pending_at,row.accepted_message_id,
      row.accepted_at,row.confirmed_by_phone,row.settlement_state,row.archive_state,row.archived_at,
      row.archive_reason,row.created_at,row.updated_at,
    );
  }

  assert.equal(UNCONFIRMED_OPEN_ORDER_ARCHIVE_AFTER_MS, THREE_HOURS_MS);
  assert.equal(UNCONFIRMED_OPEN_ORDER_ARCHIVE_INTERVAL_MS, THREE_HOURS_MS);

  addOrder(1); // Old, open, unassigned, no acceptance or financial record: archiveable.
  addOrder(2, { created_at: new Date(NOW_MS - THREE_HOURS_MS + 1000).toISOString() });
  addOrder(3, { created_at: "not-a-date" });
  addOrder(4, { group_id: OTHER_GROUP });
  addOrder(5, { captain_user_id: 55 });
  addOrder(6, { pending_captain_user_id: 56 });
  addOrder(7, { pending_message_id: "pending-acceptance-message" });
  addOrder(8, { pending_at: new Date(NOW_MS - 60_000).toISOString() });
  addOrder(9, { accepted_message_id: "accepted-message" });
  addOrder(10, { accepted_at: new Date(NOW_MS - 60_000).toISOString() });
  addOrder(11, { confirmed_by_phone: "fixture-confirmation" });
  addOrder(12, { settlement_state: "settled" });
  addOrder(13, { status: "accepted" });
  addOrder(14, { archive_state: "archived", archived_at: "2026-11-29T20:00:00.000Z" });
  addOrder(15, { source_message_id: "source-active-candidate" });
  addOrder(16, { source_message_id: "source-pending-acceptance" });
  addOrder(17, { source_message_id: "source-pending-settlement" });
  addOrder(18, { source_message_id: "source-wallet-ledger" });
  addOrder(19, { source_message_id: "source-pending-delivery" });
  addOrder(20, { source_message_id: "source-failed-delivery" });
  addOrder(21, { source_message_id: "source-selected-acceptance" });
  addOrder(22, { created_at: new Date(NOW_MS - THREE_HOURS_MS).toISOString() }); // Exact age boundary.
  addOrder(23, { created_at: new Date(NOW_MS - THREE_HOURS_MS + 999).toISOString() }); // 999 ms short of the age threshold.

  db.prepare(`INSERT INTO order_candidates(id,source_message_id,group_id,status,archive_state)
    VALUES(1,'source-active-candidate',?,'candidate','active')`).run(GROUP);
  db.prepare(`INSERT INTO order_candidates(id,source_message_id,group_id,status,archive_state,pending_captain_user_id,pending_message_id,pending_at)
    VALUES(2,'source-pending-acceptance',?,'pending','active',88,'acceptance-2','2026-11-29T23:00:00.000Z')`).run(GROUP);
  db.prepare(`INSERT INTO order_candidate_acceptances(id,candidate_id,status) VALUES(1,2,'pending')`).run();
  db.prepare(`INSERT INTO order_candidates(id,source_message_id,group_id,status,archive_state)
    VALUES(3,'source-selected-acceptance',?,'cancelled','archived')`).run(GROUP);
  db.prepare(`INSERT INTO order_candidate_acceptances(id,candidate_id,status) VALUES(2,3,'selected')`).run();
  db.prepare(`INSERT INTO order_settlements(id,order_id,status) VALUES(1,17,'pending')`).run();
  db.prepare(`INSERT INTO wallet_ledger(id,order_id) VALUES(1,18)`).run();
  db.prepare(`INSERT INTO order_confirmation_deliveries(id,order_id,status) VALUES(1,19,'pending')`).run();
  db.prepare(`INSERT INTO order_confirmation_deliveries(id,order_id,status) VALUES(2,20,'failed')`).run();

  const auditRows = [];
  const sweep = createUnconfirmedOpenOrderArchiveSweep({
    db,
    getGroupId: () => GROUP,
    isConfiguredGroup: (groupId) => groupId === GROUP,
    now: () => NOW_MS,
    audit: (...args) => auditRows.push(args),
  });
  const result = sweep();
  assert.equal(result.archivedOrders, 2, "only the old eligible order and exact three-hour boundary are archived");
  assert.equal(result.financialMutation, false);
  assert.equal(result.messageMutation, false);
  assert.equal(result.groupScoped, true);
  assert.deepEqual(auditRows.map((row) => row[2]).sort((a, b) => a - b), [1, 22]);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM orders WHERE archive_state='archived'").get().count, 3,
    "only two fresh archive flags were added; the fixture's pre-archived row remains untouched");
  assert.deepEqual(db.prepare("SELECT id,status,settlement_state,captain_user_id,pending_captain_user_id,archive_state FROM orders WHERE id IN (1,22) ORDER BY id").all(), [
    { id: 1, status: "open", settlement_state: "unlinked", captain_user_id: null, pending_captain_user_id: null, archive_state: "archived" },
    { id: 22, status: "open", settlement_state: "unlinked", captain_user_id: null, pending_captain_user_id: null, archive_state: "archived" },
  ]);
  assert.equal(db.prepare("SELECT archive_state FROM orders WHERE id=23").get().archive_state, "active",
    "the candidate 999 ms short of three hours remains active");
  assert.equal(db.prepare("SELECT status FROM order_settlements WHERE order_id=17").get().status, "pending");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM wallet_ledger WHERE order_id=18").get().count, 1);
  assert.equal(db.prepare("SELECT status FROM order_candidate_acceptances WHERE id=1").get().status, "pending");
  assert.equal(db.prepare("SELECT status FROM order_confirmation_deliveries WHERE order_id=19").get().status, "pending");
  assert.equal(db.prepare("SELECT status FROM order_confirmation_deliveries WHERE order_id=20").get().status, "failed");
  assert.equal(sweep().archivedOrders, 0, "repeated sweep is idempotent");

  const wrongGroupSweep = createUnconfirmedOpenOrderArchiveSweep({
    db,
    getGroupId: () => OTHER_GROUP,
    isConfiguredGroup: () => false,
    now: () => NOW_MS + THREE_HOURS_MS,
  });
  const wrongGroupResult = wrongGroupSweep();
  assert.equal(wrongGroupResult.skipped, true);
  assert.equal(wrongGroupResult.reason, "official_group_unavailable");
  assert.equal(db.prepare("SELECT archive_state FROM orders WHERE id=4").get().archive_state, "active");

  let scheduledCallback;
  let scheduledEveryMs;
  let unrefCalls = 0;
  let sweepCalls = 0;
  const logCalls = [];
  const timer = scheduleUnconfirmedOpenOrderArchiveSweep({
    sweep: () => { sweepCalls += 1; return { archivedOrders: 3, cutoff: "fixture-cutoff" }; },
    setIntervalFn: (callback, ms) => {
      scheduledCallback = callback;
      scheduledEveryMs = ms;
      return { unref: () => { unrefCalls += 1; } };
    },
    logger: { log: (line) => logCalls.push(line), error: (line) => logCalls.push(line) },
  });
  assert.ok(timer);
  assert.equal(scheduledEveryMs, THREE_HOURS_MS);
  assert.equal(sweepCalls, 0, "the first production sweep is deferred until the first three-hour tick");
  assert.equal(unrefCalls, 1);
  scheduledCallback();
  assert.equal(sweepCalls, 1);
  assert.match(logCalls[0], /archivedOrders=3/);
  assert.match(logCalls[0], /financialMutation=false messageMutation=false/);

  let invalidGroupSweepCalls = 0;
  assert.throws(() => createUnconfirmedOpenOrderArchiveSweep({
    db,
    getGroupId: () => GROUP,
    isConfiguredGroup: () => true,
    now: () => NOW_MS,
    ageMs: -1,
  }), /non-negative archive age/);
  assert.equal(invalidGroupSweepCalls, 0);

  console.log("unconfirmed open-order archive age, group, acceptance, settlement, idempotency, and 3-hour scheduler checks passed");
} finally {
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
