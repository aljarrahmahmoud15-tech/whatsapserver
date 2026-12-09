const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const source = fs.readFileSync('server.js', 'utf8');

test('storage inventory walk never blocks the event loop in request handlers', () => {
  assert.match(source, /function storageInventoryAsync\(\)/);
  assert.match(source, /fs\.promises\.readdir\(directory, \{ withFileTypes: true \}\)/);
  const botStatus = source.slice(source.indexOf('app.get("/api/admin/bot/status"'), source.indexOf('app.get("/api/admin/bot/status"') + 400);
  assert.match(botStatus, /async \(req, res\)/);
  assert.match(botStatus, /await storageInventoryAsync\(\)/);
  assert.doesNotMatch(botStatus, /storageInventory\(\)/);
  const storageRoute = source.slice(source.indexOf('app.get("/api/admin/system/storage"'), source.indexOf('app.get("/api/admin/system/storage"') + 400);
  assert.match(storageRoute, /await storageInventoryAsync\(\)/);
});

test('inventory cache is single-flight and bounded', () => {
  assert.match(source, /const STORAGE_INVENTORY_CACHE_MS = 60000;/);
  assert.match(source, /if \(storageInventoryInflight\) return storageInventoryInflight;/);
  assert.match(source, /storageInventoryInflight = null;/);
});

test('sqlite read path is tuned for latency', () => {
  assert.match(source, /db\.pragma\("cache_size = -65536"\);/);
  assert.match(source, /db\.pragma\("mmap_size = 268435456"\);/);
  assert.match(source, /db\.pragma\("synchronous = NORMAL"\);/);
  assert.match(source, /idx_order_settlements_status_applied/);
  assert.match(source, /idx_orders_group_created/);
});

test('panels send early hints for the local font and bootstrap', () => {
  assert.match(source, /function applyPanelEarlyHints\(res, filePath\)/);
  assert.match(source, /res\.writeEarlyHints\(\{ link: links \}\)/);
  assert.match(source, /"admin-v26\.html": \["<\/fonts\/cairo\.css>; rel=preload; as=style"/);
  assert.match(source, /"admin-v26\.html": \[[^\]]*\/api\/admin\/v27\/bootstrap/);
  assert.match(source, /setHeaders: \(res, filePath\) => \{ applyStaticCacheHeaders\(res, filePath\); applyPanelEarlyHints\(res, filePath\); \}/);
});

test('event loop lag and slow requests are measured', () => {
  assert.match(source, /function monitorEventLoopLag/);
  assert.match(source, /\[Perf\] event-loop lag/);
  assert.match(source, /\[Perf\] slow request/);
  assert.match(source, /eventLoopLagMs, buildCommit: BUILD_COMMIT/);
});

test('event loop lag variable is declared before the health route uses it', () => {
  assert.ok(source.indexOf('let eventLoopLagMs = 0;') > 0);
  assert.ok(source.indexOf('let eventLoopLagMs = 0;') < source.indexOf('app.get("/health"'), 'lag variable must be module scope before /health');
  assert.ok(source.indexOf('let eventLoopLagMs = 0;') < source.indexOf('const httpServer = app.listen'), 'lag variable must not live inside the listen callback');
});

test('storage inventory is warmed in the background so no request pays the walk', () => {
  assert.match(source, /function startStorageInventoryWarmup\(\)/);
  assert.match(source, /setInterval\(refresh, 45000\)\.unref\?\.\(\);/);
  assert.match(source, /^startStorageInventoryWarmup\(\);$/m);
});

test('every response carries server timing and the tree RSS read is memoized', () => {
  assert.match(source, /res\.writeHead = \(\.\.\.args\) => \{/);
  assert.match(source, /Server-Timing", `app;dur=\$\{elapsed\.toFixed\(2\)\}`/);
  assert.match(source, /instanceRssMb: processTreeRssMb\(\)/);
});
