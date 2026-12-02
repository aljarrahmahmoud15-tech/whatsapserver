const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('./server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');

// --- automation on by default, pausable from the environment -----------------------
assert.match(server, /const ORDER_ARCHIVE_AUTOMATION_ENABLED = String\(process\.env\.ORDER_ARCHIVE_AUTOMATION_ENABLED \?\? "true"\)/, 'automatic archiving is on unless the environment disables it');
assert.match(server, /const ORDER_ARCHIVE_AFTER_MS = 24 \* 60 \* 60 \* 1000;/, 'only orders older than 24 hours are eligible');
assert.match(server, /const ORDER_ARCHIVE_INTERVAL_MS = Math\.max\(60 \* 60 \* 1000, Number\(process\.env\.ORDER_ARCHIVE_INTERVAL_MS \|\| 24 \* 60 \* 60 \* 1000\)\)/, 'the sweep runs every 24 hours');
assert.match(server, /setInterval\(\(\) => \{\s*try \{ archiveExpiredOrders\(\); \}/, 'the scheduler runs the sweep on an interval');
assert.ok(server.includes('[OrderArchive] automation enabled'), 'the enabled schedule is logged at startup');

// --- the sweep never touches open orders, pending confirmations or money ----------
const start = server.indexOf('function archiveExpiredOrders()');
const end = server.indexOf('async function initializeCaptainOrderVisibilityCutoffOnce()', start);
assert.ok(start > 0 && end > start, 'the sweep function exists');
const sweep = server.slice(start, end);
assert.ok(sweep.includes("status IN ('accepted','completed','cancelled')"), 'only terminal orders are archived');
assert.ok(sweep.includes("settlement_state IN ('settled','reversed','cancelled')"), 'only settled, reversed or cancelled orders are archived');
assert.equal(sweep.includes("status='open'"), false, 'open orders are never archived by this sweep');
for (const forbidden of ['wallet_cents', 'wallet_ledger', 'order_settlements SET', 'DELETE FROM orders']) {
  assert.equal(sweep.includes(forbidden), false, `the sweep must not mutate ${forbidden}`);
}
assert.ok(sweep.includes('financialMutation: false'), 'the sweep declares no financial mutation');
assert.ok(sweep.includes('order_archive_last_run'), 'each sweep records its last run');

// --- owner visibility and a manual trigger ---------------------------------------
assert.ok(server.includes('app.get("/api/admin/orders/archive/status", requireAdmin'), 'the panel can read archive status');
assert.ok(server.includes('app.post("/api/admin/orders/archive/run", requireOwnerAdmin, adminMutationLimiter'), 'only the owner can trigger a sweep manually');
assert.ok(server.includes('eligibleNow'), 'status reports how many orders are eligible right now');

// --- panel indicator -------------------------------------------------------------
assert.ok(page.includes('id="orderArchiveNotice"'), 'the orders screen shows the archive schedule');
assert.ok(page.includes("'/api/admin/orders/archive/status'"), 'the panel reads the archive status');

console.log('Automatic 24h order archive verified');
