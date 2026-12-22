const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const { test } = require('node:test');

const source = fs.readFileSync('./server.js', 'utf8');
function sliceBetween(startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${label} source boundaries exist`);
  return source.slice(start, end);
}

const rateLimitHelpers = sliceBetween('function pruneRateLimitStore(', '\nfunction constantTimeEquals', 'production rate-limit helpers');
const captainLookup = sliceBetween('function findCaptainByPhone(', '\nfunction persistWhatsappIdentity', 'production captain-phone lookup');
const accessHelpers = sliceBetween('const CAPTAIN_GROUP_ACCESS_PURPOSE = "official_group_access";', 'async function resolveReadableGroupChat(groupId)', 'production captain group membership and session helpers');
const sessionValidator = sliceBetween('async function validateCaptainSessionGroupAccess(session) {', '\nasync function requireCaptain', 'production live membership session guard');
const accessRequestHelpers = sliceBetween('function inviteTokenHash(token) {', 'function expireCaptainInvites()', 'production owner-approved access request helpers');
const autoLoginFlag = sliceBetween('const CAPTAIN_GROUP_AUTO_LOGIN_ENABLED', '\n', 'production captain group auto-login flag');
const directPinFlag = sliceBetween('const CAPTAIN_DIRECT_PIN_LOGIN_ENABLED', '\n', 'production captain direct PIN login flag (owner order 2026-12-20)');
const sharedPin = sliceBetween('const CAPTAIN_SHARED_PIN', '\n', 'production captain shared PIN constant');
const directPinRate = sliceBetween('const captainDirectPinRate', '\n', 'production direct PIN rate-limit store');
const completeLogin = sliceBetween('async function completeCaptainPhoneLogin(user, res, accessRequestId) {', '\nasync function resolveReadableGroupChat(groupId)', 'production phone-only login completion');
const loginRoute = sliceBetween('app.post("/api/captain/login", async (req, res) => {', '\napp.delete("/api/captain/account"', 'production phone-only login route');

async function runLoginSuite(t, autoLoginEnv) {
  const databasePath = path.join(os.tmpdir(), `captain-phone-login-${process.pid}-${crypto.randomBytes(5).toString('hex')}.sqlite`);
  const db = new Database(databasePath);
  t.after(() => {
    db.close();
    fs.rmSync(databasePath, { force: true });
  });
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
      is_bot INTEGER NOT NULL, active INTEGER NOT NULL, account_status TEXT NOT NULL,
      captain_pin_hash TEXT, captain_whatsapp_verified_at TEXT, captain_last_login_at TEXT,
      updated_at TEXT, wallet_cents INTEGER NOT NULL DEFAULT 0, approved_at TEXT
    );
    CREATE TABLE captain_phone_aliases (phone TEXT NOT NULL, captain_user_id INTEGER NOT NULL);
    CREATE TABLE captain_invites (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT, status TEXT);
    CREATE TABLE captain_auth_challenges (
      id INTEGER PRIMARY KEY AUTOINCREMENT, captain_user_id INTEGER NOT NULL, phone TEXT NOT NULL,
      purpose TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL, verified_at TEXT, created_at TEXT NOT NULL, access_request_id INTEGER
    );
    CREATE TABLE captain_access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, request_token_hash TEXT NOT NULL UNIQUE,
      request_token_last8 TEXT NOT NULL, phone TEXT NOT NULL, captain_user_id INTEGER,
      status TEXT NOT NULL DEFAULT 'pending', source TEXT NOT NULL DEFAULT 'phone_login',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, approved_at TEXT, expires_at TEXT,
      consumed_at TEXT, decision_note TEXT
    );
  `);

  const localPhone = `07${'0'.repeat(8)}`;
  const fixturePhone = `9627${'0'.repeat(8)}`;
  const otherMemberPhone = `9627${'1'.repeat(8)}`;
  const officialGroup = 'approved-group@g.us';
  db.prepare(`INSERT INTO users(id,phone,name,role,is_bot,active,account_status,captain_pin_hash,wallet_cents)
    VALUES(1,?,'Fixture Captain','captain',0,1,'active',NULL,12500)`).run(fixturePhone);

  let snapshotAvailable = true;
  let memberPresent = true;
  const routes = new Map();
  const freshReads = [];
  const sentMessages = [];
  const audits = [];
  const loginRate = new Map();
  const captainGroupAccessRate = new Map();
  const fixtureSecret = Buffer.alloc(32, 37);
  const context = {
    app: { post(route, handler) { routes.set(route, handler); }, get() {}, patch() {} },
    routes,
    db,
    crypto,
    Buffer,
    Date,
    Map,
    Set,
    String,
    Number,
    JSON,
    CAPTAIN_SESSION_SECRET: fixtureSecret,
    RATE_LIMIT_WINDOW_MS: 60_000,
    RATE_LIMIT_MAX_KEYS: 1000,
    loginRate,
    captainGroupAccessRate,
    configuredRuntimeGroupId: () => officialGroup,
    isOfficialGroupTarget: (groupId) => groupId === officialGroup,
    client: {},
    isReady: true,
    connectionGeneration: 11,
    phoneWithCountry(value) {
      const raw = String(value || '').replace(/[^0-9]/g, '').replace(/^00/, '');
      return raw.startsWith('0') ? `962${raw.slice(1)}` : raw;
    },
    isValidJordanPhone(value) { return /^9627\d{8}$/.test(String(value || '')); },
    readGroupSnapshot: async (groupId, options) => {
      freshReads.push({ groupId, options });
      if (!snapshotAvailable || groupId !== officialGroup) return null;
      const phone = memberPresent ? fixturePhone : otherMemberPhone;
      return { id: groupId, isGroup: true, participants: [{ id: `${phone}@c.us`, user: phone }] };
    },
    resolveWhatsappLidsFromConfiguredGroup: async () => [],
    serializedWhatsappUserId: (value) => typeof value === 'string' ? value : String(value?._serialized || value?.id?._serialized || value?.id || ''),
    directJordanPhoneFromWhatsappValue: (value) => {
      const raw = typeof value === 'string' ? value : String(value?.id || value?.user || '');
      if (raw.endsWith('@c.us')) return raw.slice(0, -5);
      return /^9627\d{8}$/.test(raw) ? raw : '';
    },
    now: () => '2026-11-29T20:00:00.000Z',
    audit: (...entry) => audits.push(entry),
    sendBotText: async (...message) => { sentMessages.push(message); return true; },
    createCaptainWhatsappCode: () => '123456',
    clientAddress: (req) => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || ''),
    CAPTAIN_ACCESS_REQUEST_TTL_MS: 15 * 60 * 1000,
    notifyOperations: async () => {},
    process: { env: { CAPTAIN_GROUP_AUTO_LOGIN: autoLoginEnv } },
    sha256Hex: (value) => crypto.createHash('sha256').update(String(value)).digest('hex'),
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
    `${autoLoginFlag}\n${directPinFlag}\n${sharedPin}\n${directPinRate}\n${rateLimitHelpers}\n${captainLookup}\n${accessHelpers}\n${sessionValidator}\n${accessRequestHelpers}\n${completeLogin}\n${loginRoute}\nthis.__loginTest = { validateCaptainSessionGroupAccess, invalidateCaptainGroupMembershipCache };`,
    context,
    { timeout: 3000 },
  );
  const handler = routes.get('/api/captain/login');
  assert.equal(typeof handler, 'function', 'the production login route is captured without starting the server');
  const api = context.__loginTest;
  const makeResponse = () => ({
    statusCode: 200,
    body: null,
    sessionToken: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  async function invoke(body, client = 'fixture-client') {
    const req = { body: { pin: '00000', ...body }, headers: { 'x-forwarded-for': client }, socket: { remoteAddress: '127.0.0.1' } }; // owner order 2026-12-20: default valid PIN
    const res = makeResponse();
    await handler(req, res);
    return res;
  }
  // The shared PIN validates the request only; live access requires owner approval unless group auto-login is explicitly enabled.
  async function directLogin(phone, client) {
    memberPresent = true;
    api.invalidateCaptainGroupMembershipCache();
    return invoke({ phone }, client);
  }
  {
    // A wrong or missing shared PIN is still rejected before an owner request is created.
    const wrongPin = await invoke({ phone: localPhone, pin: '12345' }, 'fixture-badpin');
    assert.equal(wrongPin.statusCode, 401, 'a wrong PIN is rejected');
    assert.equal(wrongPin.body.code, 'captain_pin_invalid');
    assert.equal(wrongPin.sessionToken, null);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM captain_access_requests WHERE captain_user_id=1").get().c, 0, 'a wrong PIN creates no approval row');
    const noPin = await invoke({ phone: localPhone, pin: '' }, 'fixture-nopin');
    assert.equal(noPin.statusCode, 401, 'a missing PIN is rejected');
    const first = await directLogin(localPhone, 'fixture-direct');
    if (autoLoginEnv === 'true') {
      assert.equal(first.statusCode, 200, 'group auto-login remains available only when explicitly enabled');
      assert.equal(first.body.authMethod, 'phone_only');
      assert.ok(first.sessionToken, 'explicit group auto-login issues the captain session');
      const autoRow = db.prepare("SELECT status,source FROM captain_access_requests WHERE source='auto_official_group_member' ORDER BY id DESC LIMIT 1").get();
      assert.deepEqual(autoRow, { status: 'consumed', source: 'auto_official_group_member' }, 'explicit auto-login is recorded and consumed once');
    } else {
      assert.equal(first.statusCode, 202, 'an official-group member still waits for owner approval');
      assert.equal(first.body.code, 'captain_owner_approval_pending');
      assert.equal(first.sessionToken, null, 'a valid shared PIN cannot issue a session before owner approval');
    }
    memberPresent = false; api.invalidateCaptainGroupMembershipCache();
    const nonMemberDirect = await invoke({ phone: localPhone }, 'fixture-direct-nonmember');
    assert.equal(nonMemberDirect.statusCode, 202, 'a confirmed non-member still waits for owner approval');
    assert.equal(nonMemberDirect.sessionToken, null);
    snapshotAvailable = false; api.invalidateCaptainGroupMembershipCache();
    const unavailableDirect = await invoke({ phone: localPhone }, 'fixture-direct-unavailable');
    assert.equal(unavailableDirect.statusCode, autoLoginEnv === 'true' ? 503 : 202, 'only explicit auto-login requires a live membership lookup before requesting access');
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM captain_access_requests WHERE source='direct_pin_official_group_member'").get().c, 0, 'shared PIN never authorizes a direct session');
    snapshotAvailable = true;
    for (let i = 0; i < 4; i += 1) {
      const wrong = await invoke({ phone: localPhone, pin: '99999' }, 'fixture-badpin');
      assert.equal(wrong.statusCode, 401);
    }
    const limited = await invoke({ phone: localPhone, pin: '99999' }, 'fixture-badpin');
    assert.equal(limited.statusCode, 429, 'repeated wrong PINs are rate limited');
    assert.equal(sentMessages.length, 0, 'PIN failures send no WhatsApp message');
    assert.equal(db.prepare('SELECT wallet_cents FROM users WHERE id=1').get().wallet_cents, 12500, 'PIN failures never touch the wallet');
  }
  // Owner-approval fallback: the captain asks for access, the owner approves in the dashboard, then the captain retries with the token.
  async function requestAccess(phone, client) {
    memberPresent = false;
    api.invalidateCaptainGroupMembershipCache();
    const pending = await invoke({ phone }, client);
    assert.equal(pending.statusCode, 202, 'login without an owner approval only creates a pending request');
    assert.equal(pending.body.code, 'captain_owner_approval_pending');
    assert.equal(pending.sessionToken, null, 'no session is created before owner approval');
    const token = pending.body.accessRequestToken;
    assert.ok(token, 'a pending request returns its token to the waiting captain');
    db.prepare("UPDATE captain_access_requests SET status='approved',approved_at=updated_at WHERE request_token_hash=?").run(context.sha256Hex(token));
    return token;
  }

  const missing = await invoke({});
  assert.equal(missing.statusCode, 400, 'empty phone is rejected');
  const international = await invoke({ phone: `9627${'0'.repeat(8)}` });
  assert.equal(international.statusCode, 400, 'international 962 input is refused; the manual form accepts local 07 only');
  const wrongPrefix = await invoke({ phone: `08${'0'.repeat(8)}` });
  assert.equal(wrongPrefix.statusCode, 400, 'a local number not starting with 07 is refused');

  const unregisteredLocal = `07${'1'.repeat(8)}`;
  const notRegistered = await invoke({ phone: unregisteredLocal });
  assert.equal(notRegistered.statusCode, 202, 'an unregistered local 07 number cannot open a session; it only queues an owner request');
  const unregisteredToken = notRegistered.body.accessRequestToken;
  assert.ok(unregisteredToken);
  db.prepare("UPDATE captain_access_requests SET status='approved',approved_at=updated_at WHERE request_token_hash=?").run(context.sha256Hex(unregisteredToken));
  const approvedButUnregistered = await invoke({ phone: unregisteredLocal, accessRequestToken: unregisteredToken });
  assert.equal(approvedButUnregistered.statusCode, 409, 'an owner-approved but unregistered number must complete registration first');
  assert.equal(approvedButUnregistered.body.code, 'captain_registration_required');
  assert.equal(approvedButUnregistered.sessionToken, null);

  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const response = await invoke({ phone: unregisteredLocal }, 'fixture-login-limit');
    assert.equal(response.statusCode, 202, `unregistered lookup attempt ${attempt} remains rate-limited but does not create a session`);
  }
  const loginRateLimited = await invoke({ phone: unregisteredLocal }, 'fixture-login-limit');
  assert.equal(loginRateLimited.statusCode, 429, 'the existing per-phone login rate limit still blocks the next attempt');

  const forged = await invoke({ phone: localPhone, accessRequestToken: 'x'.repeat(40) });
  assert.equal(forged.statusCode, 401, 'an unknown access token is refused');
  assert.equal(forged.sessionToken, null);
  const otherPhoneToken = await requestAccess(unregisteredLocal, 'fixture-other-phone');
  const mismatched = await invoke({ phone: localPhone, accessRequestToken: otherPhoneToken }, 'fixture-mismatch');
  assert.equal(mismatched.statusCode, 401, 'an approval for another phone cannot open this account');

  db.prepare('UPDATE users SET active=0 WHERE id=1').run();
  const disabled = await invoke({ phone: localPhone, accessRequestToken: await requestAccess(localPhone, 'fixture-disabled-account') }, 'fixture-disabled-account');
  assert.equal(disabled.statusCode, 403, 'inactive accounts remain blocked before membership is checked');
  db.prepare("UPDATE users SET active=1,account_status='suspended' WHERE id=1").run();
  const unapproved = await invoke({ phone: localPhone, accessRequestToken: await requestAccess(localPhone, 'fixture-unapproved-account') }, 'fixture-unapproved-account');
  assert.equal(unapproved.statusCode, 403, 'non-active account status remains blocked');
  db.prepare("UPDATE users SET account_status='active' WHERE id=1").run();

  const unavailableToken = await requestAccess(localPhone, 'fixture-membership-unavailable');
  snapshotAvailable = false; api.invalidateCaptainGroupMembershipCache();
  const unavailable = await invoke({ phone: localPhone, accessRequestToken: unavailableToken }, 'fixture-membership-unavailable');
  assert.equal(unavailable.statusCode, 503, 'membership uncertainty fails closed');
  assert.equal(unavailable.body.code, 'captain_group_verification_unavailable');
  assert.equal(unavailable.sessionToken, null);

  snapshotAvailable = true;
  memberPresent = false;
  api.invalidateCaptainGroupMembershipCache();
  const nonMember = await invoke({ phone: localPhone, accessRequestToken: await requestAccess(localPhone, 'fixture-non-member') }, 'fixture-non-member');
  assert.equal(nonMember.statusCode, 403, 'a confirmed non-member is denied');
  assert.equal(nonMember.body.code, 'captain_official_group_membership_required');
  assert.equal(nonMember.sessionToken, null);

  memberPresent = true;
  api.invalidateCaptainGroupMembershipCache();
  const successToken = await requestAccess(localPhone, 'fixture-successful-login');
  memberPresent = true; api.invalidateCaptainGroupMembershipCache();
  const login = await invoke({ phone: localPhone, accessRequestToken: successToken }, 'fixture-successful-login');
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.success, true);
  assert.equal(login.body.authMethod, 'phone_only');
  assert.equal(login.body.user.id, 1);
  assert.ok(login.sessionToken, 'a valid active member receives the captain session cookie without a PIN field');
  assert.equal(db.prepare('SELECT status FROM captain_access_requests WHERE request_token_hash=?').get(context.sha256Hex(successToken)).status, 'consumed', 'the owner approval is single-use');
  const reused = await invoke({ phone: localPhone, accessRequestToken: successToken }, 'fixture-reused-token');
  assert.equal(reused.statusCode, 410, 'a consumed approval cannot be replayed to open another session');
  assert.equal(reused.sessionToken, null);
  const session = JSON.parse(login.sessionToken);
  const stored = db.prepare('SELECT active,account_status,wallet_cents,captain_pin_hash,captain_whatsapp_verified_at,captain_last_login_at FROM users WHERE id=1').get();
  assert.equal(session.role, 'captain');
  assert.equal(session.userId, 1);
  assert.equal(session.phone, fixturePhone);
  assert.equal(session.groupVerifiedAt, stored.captain_whatsapp_verified_at, 'session proof matches the persisted official-group membership timestamp');
  assert.ok(stored.captain_last_login_at);
  assert.equal(stored.captain_pin_hash, null, 'the phone-only login succeeds for an account without a PIN hash');
  assert.deepEqual({ active: stored.active, account_status: stored.account_status, wallet_cents: stored.wallet_cents }, { active: 1, account_status: 'active', wallet_cents: 12500 }, 'login leaves account state and wallet unchanged');
  assert.equal((await api.validateCaptainSessionGroupAccess(session)).status, 'member', 'the issued session passes the existing live membership gate');
  assert.equal(freshReads.at(-1).groupId, officialGroup);
  assert.equal(freshReads.at(-1).options.forceRefresh, true, 'the membership check reads a fresh snapshot of the configured official group');
  assert.equal(sentMessages.length, 0, 'phone-only login sends no WhatsApp code or message');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM captain_auth_challenges').get().count, 0, 'phone-only login creates no code challenge');
  assert.ok(audits.some((entry) => entry[0] === 'captain.phone_only_login.membership_verified' && entry[3].otpSent === false));
  assert.ok(audits.some((entry) => entry[0] === 'captain.access_request.created' && entry[3].financialMutation === false && entry[3].walletMutation === false), 'requesting access never touches money');

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const token = await requestAccess(localPhone, 'fixture-group-limit');
    memberPresent = true; api.invalidateCaptainGroupMembershipCache();
    const response = await invoke({ phone: localPhone, accessRequestToken: token }, 'fixture-group-limit');
    assert.equal(response.statusCode, 200, `official-group access attempt ${attempt} remains within its existing limit`);
  }
  const groupLimitToken = await requestAccess(localPhone, 'fixture-group-limit');
  memberPresent = true; api.invalidateCaptainGroupMembershipCache();
  const groupRateLimited = await invoke({ phone: localPhone, accessRequestToken: groupLimitToken }, 'fixture-group-limit');
  assert.equal(groupRateLimited.statusCode, 429, 'the existing group-access rate limit still blocks the next login attempt');

  assert.equal(db.prepare('SELECT wallet_cents FROM users WHERE id=1').get().wallet_cents, 12500, 'no wallet mutation occurs during login');
  assert.equal(sentMessages.length, 0, 'none of the login checks sends WhatsApp messages');
}
for (const [label, autoLoginEnv] of [['legacy auto-login flag off', ''], ['legacy auto-login flag on', 'true']]) {
  test(`Captain phone-only login accepts local 07 and retains rate, account, group and PIN gates without WhatsApp OTP (${label})`, async (t) => {
    await runLoginSuite(t, autoLoginEnv);
  });
}
