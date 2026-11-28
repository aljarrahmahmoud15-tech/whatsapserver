const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const { test } = require('node:test');

const source = fs.readFileSync('./server.js', 'utf8');
const accessStart = source.indexOf('const CAPTAIN_GROUP_ACCESS_PURPOSE = "official_group_access";');
const accessEnd = source.indexOf('async function resolveReadableGroupChat(groupId)', accessStart);
const sessionStart = source.indexOf('async function validateCaptainSessionGroupAccess(session) {');
const sessionEnd = source.indexOf('\nasync function requireCaptain', sessionStart);
assert.ok(accessStart >= 0 && accessEnd > accessStart, 'production official-group access helpers are available');
assert.ok(sessionStart >= 0 && sessionEnd > sessionStart, 'production captain session membership guard is available');

const accessHelpers = source.slice(accessStart, accessEnd);
const sessionValidator = source.slice(sessionStart, sessionEnd);

test('PIN login issues no OTP and opens a session only for an active current official-group member', async (t) => {
  const databasePath = path.join(os.tmpdir(), `captain-pin-login-${process.pid}-${crypto.randomBytes(5).toString('hex')}.sqlite`);
  const db = new Database(databasePath);
  t.after(() => {
    db.close();
    fs.rmSync(databasePath, { force: true });
  });
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL, role TEXT NOT NULL, is_bot INTEGER NOT NULL,
      active INTEGER NOT NULL, account_status TEXT NOT NULL, captain_whatsapp_verified_at TEXT,
      captain_last_login_at TEXT, updated_at TEXT, wallet_cents INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE captain_auth_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT, captain_user_id INTEGER NOT NULL, phone TEXT NOT NULL,
      purpose TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL
    );
    INSERT INTO users(id,phone,role,is_bot,active,account_status,wallet_cents)
      VALUES(1,'fixture-captain-phone','captain',0,1,'active',12500);
  `);

  const fixturePhone = 'fixture-captain-phone';
  const officialGroup = 'approved-group@g.us';
  let snapshotAvailable = true;
  let memberPresent = true;
  const freshReads = [];
  const sentMessages = [];
  const audits = [];
  const fixtureSecret = Buffer.alloc(32, 37);
  const context = {
    db,
    crypto,
    Buffer,
    CAPTAIN_SESSION_SECRET: fixtureSecret,
    configuredRuntimeGroupId: () => officialGroup,
    isOfficialGroupTarget: (groupId) => groupId === officialGroup,
    client: {},
    isReady: true,
    connectionGeneration: 11,
    readGroupSnapshot: async (groupId, options) => {
      freshReads.push({ groupId, options });
      if (!snapshotAvailable || groupId !== officialGroup) return null;
      const phone = memberPresent ? fixturePhone : 'fixture-other-member';
      return { id: groupId, isGroup: true, participants: [{ id: `${phone}@c.us`, user: phone }] };
    },
    resolveWhatsappLidsFromConfiguredGroup: async () => [],
    serializedWhatsappUserId: (value) => typeof value === 'string' ? value : String(value?._serialized || value?.id?._serialized || value?.id || ''),
    directJordanPhoneFromWhatsappValue: (value) => {
      const raw = typeof value === 'string' ? value : String(value?.id || value?.user || '');
      if (raw.endsWith('@c.us')) return raw.slice(0, -5);
      return raw === fixturePhone || raw === 'fixture-other-member' ? raw : '';
    },
    phoneWithCountry: (value) => String(value || ''),
    isValidJordanPhone: (value) => [fixturePhone, 'fixture-other-member'].includes(String(value || '')),
    now: () => '2026-11-28T16:00:00.000Z',
    audit: (...entry) => audits.push(entry),
    sendBotText: async (...message) => { sentMessages.push(message); return true; },
    createCaptainWhatsappCode: () => '123456',
    jwt: {
      sign(payload, secret, options) {
        assert.equal(secret, fixtureSecret);
        assert.equal(options.expiresIn, '7d');
        return JSON.stringify(payload);
      },
    },
    setCaptainSessionCookie: (res, token) => { res.sessionToken = token; },
  };
  vm.runInNewContext(
    `${accessHelpers}\n${sessionValidator}\nthis.__captainPinLogin = { completeCaptainPinLogin, validateCaptainSessionGroupAccess, invalidateCaptainGroupMembershipCache };`,
    context,
    { timeout: 3000 },
  );
  const api = context.__captainPinLogin;
  const user = { id: 1, phone: fixturePhone, name: 'Fixture Captain', role: 'captain', is_bot: 0 };
  const makeResponse = () => ({
    statusCode: 200,
    body: null,
    sessionToken: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });

  snapshotAvailable = false;
  api.invalidateCaptainGroupMembershipCache();
  const unavailableResponse = makeResponse();
  await api.completeCaptainPinLogin(user, unavailableResponse);
  assert.equal(unavailableResponse.statusCode, 503, 'membership lookup failure fails closed');
  assert.equal(unavailableResponse.body.code, 'captain_group_verification_unavailable');
  assert.equal(unavailableResponse.sessionToken, null, 'no session is issued when membership cannot be checked');

  snapshotAvailable = true;
  memberPresent = false;
  api.invalidateCaptainGroupMembershipCache();
  const nonMemberResponse = makeResponse();
  await api.completeCaptainPinLogin(user, nonMemberResponse);
  assert.equal(nonMemberResponse.statusCode, 403, 'a confirmed non-member is denied');
  assert.equal(nonMemberResponse.body.code, 'captain_official_group_membership_required');
  assert.equal(nonMemberResponse.sessionToken, null);

  memberPresent = true;
  api.invalidateCaptainGroupMembershipCache();
  db.prepare('UPDATE users SET active=0 WHERE id=1').run();
  const inactiveResponse = makeResponse();
  await api.completeCaptainPinLogin(user, inactiveResponse);
  assert.equal(inactiveResponse.statusCode, 403, 'the SQL write guard rejects a concurrently disabled account');
  assert.equal(inactiveResponse.body.code, 'captain_account_inactive');
  assert.equal(inactiveResponse.sessionToken, null);
  db.prepare('UPDATE users SET active=1 WHERE id=1').run();

  api.invalidateCaptainGroupMembershipCache();
  const loginResponse = makeResponse();
  await api.completeCaptainPinLogin(user, loginResponse);
  assert.equal(loginResponse.statusCode, 200);
  assert.equal(loginResponse.body.success, true);
  assert.equal(loginResponse.body.authMethod, 'pin');
  assert.equal(loginResponse.body.user.id, 1);
  assert.ok(loginResponse.sessionToken, 'successful PIN login sets the captain session cookie');
  const session = JSON.parse(loginResponse.sessionToken);
  const stored = db.prepare('SELECT active,account_status,wallet_cents,captain_whatsapp_verified_at,captain_last_login_at FROM users WHERE id=1').get();
  assert.equal(session.role, 'captain');
  assert.equal(session.userId, 1);
  assert.equal(session.phone, fixturePhone);
  assert.equal(session.groupVerifiedAt, stored.captain_whatsapp_verified_at, 'session proof matches the persisted membership timestamp');
  assert.ok(stored.captain_last_login_at);
  assert.deepEqual({ active: stored.active, account_status: stored.account_status, wallet_cents: stored.wallet_cents }, { active: 1, account_status: 'active', wallet_cents: 12500 }, 'login leaves account state and wallet unchanged');
  assert.equal((await api.validateCaptainSessionGroupAccess(session)).status, 'member', 'the issued session passes the existing live membership gate');
  assert.equal(freshReads.at(-1).groupId, officialGroup);
  assert.equal(freshReads.at(-1).options.forceRefresh, true, 'the membership check reads a fresh snapshot of the configured official group');
  assert.equal(sentMessages.length, 0, 'PIN login does not send any WhatsApp OTP or other message');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM captain_auth_challenges').get().count, 0, 'PIN login does not create a code challenge');
  assert.ok(audits.some((entry) => entry[0] === 'captain.pin_login.membership_verified' && entry[3].otpSent === false));

  snapshotAvailable = false;
  api.invalidateCaptainGroupMembershipCache();
  assert.equal((await api.validateCaptainSessionGroupAccess(session)).status, 'unavailable', 'transient check failures do not silently grant or revoke membership');
  assert.equal(db.prepare('SELECT captain_whatsapp_verified_at FROM users WHERE id=1').get().captain_whatsapp_verified_at, session.groupVerifiedAt);

  snapshotAvailable = true;
  memberPresent = false;
  api.invalidateCaptainGroupMembershipCache();
  assert.equal((await api.validateCaptainSessionGroupAccess(session)).status, 'not_member', 'membership loss is detected by the existing session guard');
  assert.equal(db.prepare('SELECT captain_whatsapp_verified_at FROM users WHERE id=1').get().captain_whatsapp_verified_at, null, 'confirmed membership loss revokes only the group-access proof');
  assert.equal(db.prepare('SELECT wallet_cents FROM users WHERE id=1').get().wallet_cents, 12500, 'membership revocation does not alter the wallet');
});
