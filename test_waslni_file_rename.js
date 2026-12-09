const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const server = fs.readFileSync('server.js', 'utf8');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const LEGACY_DB = ['al', 'jarah.sqlite'].join('');
const LEGACY_BRAND = 'شركة ' + 'الجراح';
const LEGACY_EN = 'Al-' + 'Jarah';

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'data') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (/\.(js|json|html|md|yaml|css|webmanifest)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

test('the service is named Waslni Now everywhere', () => {
  assert.equal(pkg.name, 'waslni-now');
  assert.match(pkg.description, /^Waslni Now/);
  assert.match(server, /const DEFAULT_COMPANY_BRAND_NAME = "وصلني الآن"/);
  assert.match(server, /const BOT_SIGNATURE = "وصلني الآن"/);
  assert.match(server, /const GROUP_BRAND_NAME = "وصلني الآن/);
});

test('no legacy project name survives in source, pages or docs', () => {
  const offenders = [];
  for (const file of walk('.')) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes(LEGACY_DB) || text.includes(LEGACY_BRAND) || text.includes(LEGACY_EN)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no asset or manifest still carries the legacy file prefix', () => {
  const legacyPrefix = 'al' + 'jarah-';
  const leftovers = walk('.')
    .map((file) => path.basename(file))
    .filter((name) => name.startsWith(legacyPrefix));
  assert.deepEqual(leftovers, []);
});

test('the database file is renamed once, atomically, before it is opened', () => {
  assert.match(server, /path\.join\(DATA_DIR, "waslni-now\.sqlite"\)/);
  const adoptAt = server.indexOf('function adoptLegacyDatabaseFile');
  const guardAt = server.indexOf('function guardCorruptDatabaseFile');
  const openAt = server.indexOf('const db = new Database(');
  assert.ok(adoptAt > 0 && guardAt > adoptAt && openAt > guardAt, 'adoption runs before the guard and the open');
  assert.match(server, /fs\.renameSync\(legacyPath, currentPath\)/);
});

test('the approved captain portal link points at the live Frankfurt host', () => {
  assert.match(server, /const CAPTAIN_WALLET_PORTAL_LINK = "https:\/\/alwatan-vip-frankfurt-dvlp\.onrender\.com\/captain\?mode=login";/);
});

test('the captain top-up card shows only the approved wallet', () => {
  const captain = fs.readFileSync('public/captain.html', 'utf8');
  assert.match(captain, /عمر الشرمان — <b dir="ltr">0775969880<\/b>/);
  assert.doesNotMatch(captain, /FADI137137/);
});
