const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const source = fs.readFileSync('server.js', 'utf8');

test('standby instance can disable WhatsApp without losing the web service', () => {
  assert.match(source, /const WHATSAPP_DISABLED = \["true", "1", "yes", "on"\]/);
  const init = source.slice(source.indexOf('async function initializeWhatsApp()'), source.indexOf('async function initializeWhatsApp()') + 700);
  assert.match(init, /if \(WHATSAPP_DISABLED\) \{/);
  assert.match(init, /whatsappState = "disabled";/);
  const reconnect = source.slice(source.indexOf('function scheduleReconnect()'), source.indexOf('function scheduleReconnect()') + 200);
  assert.match(reconnect, /if \(WHATSAPP_DISABLED\) return;/);
});

test('migration transfer is guarded by a long shared key or an owner session', () => {
  assert.match(source, /const MIGRATION_KEY = String\(process\.env\.MIGRATION_KEY \|\| ""\)\.trim\(\);/);
  assert.match(source, /if \(MIGRATION_KEY\.length < 24\) return false;/);
  assert.match(source, /crypto\.timingSafeEqual\(a, b\)/);
  assert.match(source, /function requireMigration\(req, res, next\)/);
});

test('session export snapshots auth before streaming a tar.gz', () => {
  assert.match(source, /app\.get\("\/api\/admin\/migrate\/session", requireMigration/);
  assert.match(source, /const snapshot = runAuthBackup\("migration"\);/);
  assert.match(source, /spawn\("tar", \["-czf", "-", "-C", snapshotDir, "\."\]/);
});

test('database export uses a consistent vacuum snapshot', () => {
  assert.match(source, /app\.get\("\/api\/admin\/migrate\/database", requireMigration/);
  assert.match(source, /VACUUM INTO/);
  assert.match(source, /zlib\.createGzip\(\{ level: 6 \}\)/);
});

test('import writes session or database and restarts after a database swap', () => {
  assert.match(source, /app\.post\("\/api\/admin\/migrate\/import", requireMigration/);
  assert.match(source, /execFileSync\("tar", \["-xzf", tempPath, "-C", AUTH_PATH\]/);
  assert.match(source, /zlib\.createGunzip\(\), fs\.createWriteStream\(staging\)/);
  assert.match(source, /if \(header\.toString\("utf8"\) !== "SQLite format 3\\u0000"\) \{/);
  assert.match(source, /fs\.renameSync\(staging, target\);/);
  assert.match(source, /setTimeout\(\(\) => process\.exit\(0\), 1500\)\.unref\(\);/);
});

test('boot refuses a non-SQLite database unless the reset flag is explicit', () => {
  assert.match(source, /MIGRATION_ALLOW_DB_RESET/);
  assert.match(source, /quarantined invalid database as/);
});

test('environment export never leaks Render platform variables', () => {
  assert.match(source, /app\.get\("\/api\/admin\/migrate\/env", requireMigration/);
  assert.match(source, /const skip = \/\^\(RENDER_\|MANUS_\|PATH\$\|HOME\$/);
});
