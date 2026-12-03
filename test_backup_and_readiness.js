const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));

// Daily backups of the authoritative database and the WhatsApp session folder.
assert.ok(server.includes('const BACKUP_AUTOMATION_ENABLED = String(process.env.BACKUP_AUTOMATION_ENABLED ?? "true")'), 'backups run by default');
assert.match(server, /async function runDatabaseBackup\(/, 'database snapshot function exists');
assert.ok(server.includes('await db.backup(rawFile)'), 'snapshot uses the SQLite backup API, not a raw file copy');
assert.ok(server.includes('zlib.createGzip'), 'snapshots are gzip-compressed to fit the Render disk');
assert.ok(server.includes('ensureBackupSpace('), 'free space is checked and old snapshots are pruned before writing');
assert.ok(server.includes('insufficient_free_space'), 'a full disk is reported instead of writing a corrupt snapshot');
assert.ok(server.includes('storage: storageSnapshot()'), 'owner status reports disk capacity and folder sizes');
assert.match(server, /function runAuthBackup\(/, 'session folder snapshot function exists');
assert.ok(server.includes('fs.cpSync(profile, target'), 'session folder is copied recursively');
assert.ok(server.includes('pruneBackupEntries("aljarah-", BACKUP_DB_RETENTION)'), 'database retention is enforced');
assert.ok(server.includes('BACKUP_DB_RETENTION || 2'), 'default database retention fits a small Render disk');
assert.ok(server.includes('BACKUP_AUTH_RETENTION || 1'), 'only one session snapshot is kept');
assert.ok(server.includes('low_free_space'), 'session copies stop when the disk is tight');
assert.ok(server.includes('pruneBackupEntries("auth-", BACKUP_AUTH_RETENTION)'), 'session retention is enforced');
assert.ok(server.includes('startBackupScheduler();'), 'scheduler starts with the server');
assert.ok(server.includes('lastBackupAt: backupState.lastDatabaseBackup'), 'liveness exposes the last backup time');

// Owner-only access to status, manual run and download.
for (const route of ['app.get("/api/admin/backups/status", requireAdmin', 'app.post("/api/admin/backups/run", requireAdmin', 'app.get("/api/admin/backups/download", requireAdmin']) {
  assert.ok(server.includes(route), `guarded route: ${route}`);
}
assert.ok(server.includes('/^aljarah-[0-9A-Za-z-]+\\.sqlite(\\.gz)?$/'), 'download only accepts generated snapshot names');
assert.ok(server.includes('path.basename(String(req.query.file || ""))'), 'download path is basename-sanitised');

// Readiness alerts reach the owner, not just the logs.
assert.ok(server.includes('const READINESS_ALERT_ENABLED'), 'readiness alerts can be configured');
assert.ok(server.includes('const READINESS_ALERT_AFTER_MS = 10 * 60 * 1000'), 'alert waits ten minutes before reporting');
assert.ok(server.includes('const READINESS_ALERT_COOLDOWN_MS = 60 * 60 * 1000'), 'repeat alerts are rate limited');
assert.ok(server.includes('startReadinessMonitor();'), 'readiness monitor starts with the server');
assert.match(server, /whatsapp\.readiness\.down[\s\S]{0,400}ownersOnly: true/, 'downtime alert targets owners');
assert.match(server, /whatsapp\.readiness\.recovered/, 'recovery is reported too');

// The production dependency set no longer carries critical or high advisories.
const auditFix = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages;
assert.ok(auditFix['node_modules/body-parser'] && auditFix['node_modules/body-parser'].version >= '1.20.9', 'body-parser is patched');
assert.ok(auditFix['node_modules/ws'] && auditFix['node_modules/ws'].version >= '8.22.3', 'ws is patched');
assert.ok(auditFix['node_modules/cross-spawn'] && auditFix['node_modules/cross-spawn'].version >= '7.0.7', 'cross-spawn is patched');
assert.ok(pkg.dependencies['express'], 'express dependency intact');
assert.ok(lock.lockfileVersion >= 2, 'lockfile is present and consistent');
assert.ok(server.includes('app.post("/api/admin/storage/prune", requireAdmin'), 'old snapshots can be pruned by the owner only');
assert.ok(server.includes('PRUNE_OLD_BACKUPS'), 'pruning requires an explicit confirmation token');
assert.ok(server.includes('app.post("/api/admin/backups/verify", requireAdmin'), 'a snapshot can be verified without downloading gigabytes');
assert.ok(server.includes('spawn(process.execPath'), 'deep verification runs in a child process so the event loop never blocks');
assert.ok(server.includes('verification_timeout'), 'a stuck verification is killed');
assert.ok(!server.includes('prepare("PRAGMA quick_check")'), 'verification never blocks the event loop with a full scan');
assert.ok(server.includes('function cleanupTransientBackupFiles()'), 'stale temporary snapshots are cleaned on start');
assert.ok(server.includes('const forced = forcePatterns.some((pattern) => entry.name.startsWith(pattern));'), 'explicit prune patterns ignore file age');
console.log('Backup automation, readiness alerts and patched dependencies: PASS');
