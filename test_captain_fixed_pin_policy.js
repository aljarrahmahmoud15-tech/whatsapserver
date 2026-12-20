const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');

function sliceBetween(startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${label} source boundaries exist`);
  return source.slice(start, end);
}

assert.match(source, /^const CAPTAIN_SHARED_PIN = "00000";/m);
assert.match(source, /function captainPinHashMatchesSharedPin\(hash\)[\s\S]*?bcrypt\.compareSync\(CAPTAIN_SHARED_PIN/);
assert.match(source, /function hashCaptainSharedPin\(\) \{ return bcrypt\.hashSync\(CAPTAIN_SHARED_PIN, 10\); \}/);
assert.match(source, /function hashCaptainSharedPinAsync\(\)[\s\S]*?bcrypt\.hash\(CAPTAIN_SHARED_PIN, 10/);

const ensureCaptainUser = sliceBetween('function ensureCaptainUser(', 'function captainAppUrl', 'approved-group account creation');
assert.match(ensureCaptainUser, /hashCaptainSharedPin\(\)/);
assert.match(ensureCaptainUser, /wallet_cents,active,is_bot,captain_pin_hash/);
assert.match(ensureCaptainUser, /'captain',0,1,0/);

const ensureCredentials = sliceBetween('function ensureCaptainAccessCredentials(', 'async function sendCaptainAppLink', 'credential normalization');
assert.match(ensureCredentials, /captainPinHashMatchesSharedPin/);
assert.match(ensureCredentials, /hashCaptainSharedPin\(\)/);
assert.match(ensureCredentials, /captain_pin_ciphertext=NULL/);
assert.match(ensureCredentials, /temporaryPin: CAPTAIN_SHARED_PIN/);
assert.doesNotMatch(ensureCredentials, /randomBytes|wallet_cents|UPDATE orders/);

const accessCard = sliceBetween('async function sendCaptainAppLink(', '\nfunction groupParticipantPhone', 'captain access-card instructions');
assert.match(accessCard, /رقمك المحلي الذي يبدأ بـ07 فقط/);
assert.doesNotMatch(accessCard, /CAPTAIN_SHARED_PIN|الرمز الثابت/);

const activation = sliceBetween('function activateHumanCaptainAccount(', 'const REQUESTED_CAPTAIN_NAME', 'human captain activation');
assert.match(activation, /captainPinHashMatchesSharedPin/);
assert.match(activation, /hashCaptainSharedPin\(\)/);
assert.match(activation, /captain_auth_method=COALESCE\(NULLIF\(captain_auth_method,''\),'whatsapp'\)/,
  'activation preserves an existing WhatsApp authentication method');
assert.match(activation, /wallet_cents/);
assert.doesNotMatch(activation, /SET wallet_cents|UPDATE orders|wallet_ledger/,
  'activation never changes account balances or order history');

const adminCreate = sliceBetween('app.post("/api/admin/captains", requireAdminOrDashboardApi', 'app.get("/api/admin/captains/:id/profile"', 'admin captain creation/reactivation');
assert.match(adminCreate, /requestedPin && requestedPin !== CAPTAIN_SHARED_PIN/);
assert.match(adminCreate, /const authMethod = normalizeCaptainAuthMethod\(existing\?\.captain_auth_method\)/);
assert.match(adminCreate, /const pinHash = hashCaptainSharedPin\(\)/);
assert.match(adminCreate, /captain_pin_hash,captain_auth_method/);
assert.match(adminCreate, /captain_auth_method=\?,captain_pin_hash=\?/);

const login = sliceBetween('app.post("/api/captain/login", async (req, res) => {', 'app.delete("/api/captain/account"', 'captain phone-only login');
assert.match(login, /\^07\\d\{8\}\$/);
assert.match(login, /isValidJordanPhone\(phone\)/);
assert.match(login, /user\.active \|\| user\.account_status !== "active"/);
assert.match(login, /captain_owner_approval_pending/);
assert.match(login, /completeCaptainPhoneLogin\(user, res, accessRequest\.id\)/);
assert.match(login, /consumeRateLimit\(loginRate/);
assert.match(login, /consumeRateLimit\(captainGroupAccessRate/);
assert.match(login, /tryDirectCaptainPinLogin\(user, req\.body\?\.pin\)/, 'owner order 2026-12-20: login validates the fixed PIN 00000');
assert.match(login, /consumeRateLimit\(captainDirectPinRate/, 'wrong PINs are rate limited');
assert.doesNotMatch(login, /requestCaptainOfficialGroupAccessCode\(|respondCaptainGroupAccessCodeIssue\(/);
assert.doesNotMatch(login, /setCaptainSessionCookie/,
  'the route delegates session creation to the membership-gated phone handler');

const phoneSession = sliceBetween('async function completeCaptainPhoneLogin(user, res, accessRequestId)', 'async function resolveReadableGroupChat', 'phone-only login membership session');
assert.match(phoneSession, /getCaptainOfficialGroupMembership\(user\.phone\)/);
assert.match(phoneSession, /membership\.status !== "member"/);
assert.match(phoneSession, /membership\.status === "unavailable"/);
assert.match(phoneSession, /UPDATE users SET captain_whatsapp_verified_at=/);
assert.match(phoneSession, /active=1 AND account_status='active'/);
assert.match(phoneSession, /jwt\.sign\(/);
assert.match(phoneSession, /setCaptainSessionCookie\(res, token\)/);
assert.match(phoneSession, /authMethod: "phone_only"/);
assert.doesNotMatch(phoneSession, /sendBotText\(|createCaptainWhatsappCode\(|captain_auth_challenges/);

const accessCode = sliceBetween('async function requestCaptainOfficialGroupAccessCode(', 'function respondCaptainGroupAccessCodeIssue', 'WhatsApp group access-code issuance');
assert.match(accessCode, /getCaptainOfficialGroupMembership\(user\.phone\)/);
assert.match(accessCode, /membership\.status !== "member"/);
assert.match(accessCode, /sendBotText\(/);
assert.match(accessCode, /membershipVerified: true/);
assert.match(source, /async function verifyCaptainOfficialGroupAccessCode\(user, code\)[\s\S]*?getCaptainOfficialGroupMembership\(user\?\.phone\)/);
assert.match(source, /async function completeCaptainGroupAccessVerification\(req, res\)[\s\S]*?verification\.status !== "verified"/);
assert.match(source, /async function completeCaptainGroupAccessVerification\(req, res\)[\s\S]*?setCaptainSessionCookie\(res, token\)/);

assert.doesNotMatch(source, /app\.post\("\/api\/captain\/whatsapp\/(?:request-code|verify)"/,
  'the alternate WhatsApp-code login request and verification routes are retired');
assert.match(source, /app\.post\("\/api\/captain\/group-access\/verify", captainGroupAccessVerificationRoute\)/,
  'the OTP verification route remains for the separate approved login-link flow');

assert.doesNotMatch(source, /app\.post\("\/api\/captain\/change-pin"/);
const recoveryRequest = sliceBetween('app.post("/api/captain/pin-recovery/request-code"', 'app.post("/api/captain/pin-recovery/reset"', 'PIN recovery request rejection');
const recoveryReset = sliceBetween('app.post("/api/captain/pin-recovery/reset"', 'app.post("/api/captain/login-link/exchange"', 'PIN recovery reset rejection');
assert.match(recoveryRequest, /status\(403\)/);
assert.match(recoveryReset, /status\(403\)/);

const restore = sliceBetween('app.post("/api/admin/captains/:id/restore", requireOwnerAdmin', 'app.get("/api/admin/captains/:id/merge-preview"', 'owner-only account restoration');
assert.match(restore, /hashCaptainSharedPin\(\)/);
assert.match(restore, /captain_pin_hash=\?,captain_pin_ciphertext=NULL/);
assert.match(restore, /financialMutation: false/);
assert.match(restore, /groupMembershipChanged: false/);
assert.match(restore, /whatsappMessageSent: false/);

const bulkStart = source.indexOf('const CAPTAIN_SHARED_PIN_PREVIEW_TTL_MS = 10 * 60 * 1000;');
const bulkEnd = source.indexOf('const SELECTIVE_CAPTAIN_PIN_CONFIRMATION', bulkStart);
assert.ok(bulkStart >= 0 && bulkEnd > bulkStart, 'fixed PIN preview/apply implementation exists');
const bulkSource = source.slice(bulkStart, bulkEnd);
assert.match(bulkSource, /app\.post\("\/api\/admin\/captains\/fixed-pin\/preview", requireOwnerAdmin, adminReadLimiter/);
assert.match(bulkSource, /app\.post\("\/api\/admin\/captains\/fixed-pin\/apply", requireOwnerAdmin, adminMutationLimiter/);
assert.match(bulkSource, /mutation: "none"/);
assert.match(bulkSource, /confirmation !== CAPTAIN_SHARED_PIN_APPLY_CONFIRMATION/);
assert.match(bulkSource, /expectedTotal !== preview\.total \|\| expectedNeedsUpdate !== preview\.needsUpdate/);
assert.match(bulkSource, /captainPinPolicyFingerprint\(beforeHashing\) !== preview\.fingerprint/);
assert.match(bulkSource, /captainPinPolicyFingerprint\(currentRows\) !== preview\.fingerprint/);
assert.match(bulkSource, /db\.transaction\(\(\) =>/);
assert.match(bulkSource, /policy: "shared_fixed_pin"/);
assert.match(bulkSource, /whatsappLoginPreserved: true/);
assert.match(bulkSource, /whatsappMessageSent: false/);
assert.match(bulkSource, /groupMembershipChanged: false/);
assert.match(bulkSource, /financialMutation: false/);
assert.match(bulkSource, /walletMutation: false/);
assert.match(bulkSource, /orderMutation: false/);
assert.doesNotMatch(bulkSource, /UPDATE orders|wallet_ledger|wallet_cents\s*=|sendBotText\(|sendWhatsApp/,
  'bulk PIN policy cannot change money, orders, group membership, or WhatsApp messages');
assert.match(bulkSource, /UPDATE users SET captain_pin_hash=\?,captain_pin_ciphertext=NULL,updated_at=\?/);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function createHarness(seedRows, { duringHash = null } = {}) {
  let rows = clone(seedRows);
  let hookPending = Boolean(duringHash);
  const writes = [];
  const audits = [];
  const routes = new Map();
  const requireOwnerAdmin = function ownerGuard() {};
  const adminReadLimiter = function readLimit() {};
  const adminMutationLimiter = function mutationLimit() {};
  const app = { post(path, ...handlers) { routes.set(path, { handlers, middlewares: handlers.slice(0, -1), handler: handlers.at(-1) }); } };
  const bcrypt = {
    compareSync(pin, hash) { return String(hash) === `mock:${pin}:10`; },
    hashSync(pin, rounds) { return `mock:${pin}:${rounds}`; },
    hash(pin, rounds, callback) {
      callback(null, `mock:${pin}:${rounds}`);
      if (hookPending) {
        hookPending = false;
        queueMicrotask(duringHash);
      }
    },
  };
  const db = {
    prepare(query) {
      const sql = String(query).trim();
      if (sql.startsWith('SELECT id,captain_pin_hash,captain_pin_ciphertext,captain_auth_method,active,account_status,archived_at FROM users')) {
        return { all() { return clone(rows); } };
      }
      if (sql.startsWith('UPDATE users SET captain_pin_hash=?,captain_pin_ciphertext=NULL,updated_at=?')) {
        writes.push(sql);
        return { run(hash, stamp, id) {
          const row = rows.find((item) => Number(item.id) === Number(id));
          if (!row || row.archived_at || ['merged', 'deleted'].includes(String(row.account_status || ''))) return { changes: 0 };
          row.captain_pin_hash = hash;
          row.captain_pin_ciphertext = null;
          row.updated_at = stamp;
          return { changes: 1 };
        } };
      }
      throw new Error(`unexpected SQL in isolated PIN test: ${sql}`);
    },
    transaction(fn) {
      return (...args) => {
        const backup = clone(rows);
        try { return fn(...args); }
        catch (error) { rows = backup; throw error; }
      };
    },
  };
  const sharedPinHelpers = sliceBetween('const CAPTAIN_SHARED_PIN = "00000";', 'const CAPTAIN_SESSION_SECRET', 'shared PIN hash helpers');
  const authNormalizer = sliceBetween('function normalizeCaptainAuthMethod(value) {', 'function findCaptainByPhone', 'authentication method normalizer');
  const sandbox = vm.createContext({
    app, db, bcrypt, crypto, audit: (...args) => audits.push(args), now: () => '2026-11-28T13:40:00.000Z',
    requireOwnerAdmin, adminReadLimiter, adminMutationLimiter,
  });
  vm.runInContext(sharedPinHelpers + '\n' + authNormalizer + '\n' + bulkSource, sandbox, { filename: 'isolated-fixed-pin-routes.js' });
  return { rows: () => rows, writes, audits, routes, requireOwnerAdmin, adminReadLimiter, adminMutationLimiter };
}
function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    json(body) { this.body = body; return this; },
  };
}
async function invoke(harness, routeName, body = {}) {
  const route = harness.routes.get(routeName);
  assert.ok(route, `route ${routeName} is registered`);
  const req = { body };
  const res = makeResponse();
  await route.handler(req, res);
  return res;
}

async function testBulkPreviewAndApply() {
  const initialRows = [
    { id: 1, captain_pin_hash: 'old-hash', captain_pin_ciphertext: 'legacy-cipher', captain_auth_method: 'pin', active: 1, account_status: 'active', archived_at: null },
    { id: 2, captain_pin_hash: 'mock:00000:10', captain_pin_ciphertext: null, captain_auth_method: 'whatsapp', active: 0, account_status: 'suspended', archived_at: null },
    { id: 3, captain_pin_hash: null, captain_pin_ciphertext: null, captain_auth_method: 'whatsapp', active: 1, account_status: 'active', archived_at: null },
  ];
  const harness = createHarness(initialRows);
  const previewRoute = harness.routes.get('/api/admin/captains/fixed-pin/preview');
  const applyRoute = harness.routes.get('/api/admin/captains/fixed-pin/apply');
  assert.equal(previewRoute.middlewares[0], harness.requireOwnerAdmin, 'preview is owner-only');
  assert.equal(previewRoute.middlewares[1], harness.adminReadLimiter, 'preview is rate-limited as a read');
  assert.equal(applyRoute.middlewares[0], harness.requireOwnerAdmin, 'apply is owner-only');
  assert.equal(applyRoute.middlewares[1], harness.adminMutationLimiter, 'apply uses the mutation limiter');

  const preview = await invoke(harness, '/api/admin/captains/fixed-pin/preview');
  assert.equal(preview.statusCode, 200);
  assert.equal(preview.body.mutation, 'none');
  assert.equal(preview.body.fixedPin, '00000');
  assert.equal(preview.body.total, 3);
  assert.equal(preview.body.needsUpdate, 2);
  assert.equal(preview.body.alreadyFixed, 1);
  assert.equal(preview.body.whatsappLoginPreserved, true);
  assert.equal(preview.body.whatsappMessageSent, false);
  assert.equal(preview.body.groupMembershipChanged, false);
  assert.equal(preview.body.financialMutation, false);
  assert.equal(JSON.stringify(preview.body.byAuthMethod), JSON.stringify({ pin: 1, whatsapp: 2 }));
  assert.match(preview.body.previewId, /^[a-f0-9]{36}$/);
  assert.deepEqual(harness.rows(), initialRows, 'preview is read-only');
  assert.equal(harness.writes.length, 0);
  assert.equal(harness.audits.length, 0);

  const common = { previewId: preview.body.previewId, expectedTotal: 3, expectedNeedsUpdate: 2 };
  const badConfirmation = await invoke(harness, '/api/admin/captains/fixed-pin/apply', { ...common, confirmation: 'wrong' });
  assert.equal(badConfirmation.statusCode, 400);
  assert.equal(harness.writes.length, 0);
  const badCounts = await invoke(harness, '/api/admin/captains/fixed-pin/apply', { ...common, expectedNeedsUpdate: 3, confirmation: 'APPLY_SHARED_CAPTAIN_PIN_00000' });
  assert.equal(badCounts.statusCode, 409);
  assert.equal(harness.writes.length, 0);

  const applied = await invoke(harness, '/api/admin/captains/fixed-pin/apply', { ...common, confirmation: 'APPLY_SHARED_CAPTAIN_PIN_00000' });
  assert.equal(applied.statusCode, 200);
  assert.equal(applied.body.success, true);
  assert.equal(applied.body.updated, 2);
  assert.equal(applied.body.alreadyFixed, 1);
  assert.equal(applied.body.mutation, 'captain_pin_hash_only');
  assert.equal(applied.body.fixedPin, '00000');
  assert.equal(applied.body.whatsappLoginPreserved, true);
  assert.equal(applied.body.whatsappMessageSent, false);
  assert.equal(applied.body.groupMembershipChanged, false);
  assert.equal(applied.body.financialMutation, false);
  assert.equal(harness.rows()[0].captain_pin_hash, 'mock:00000:10');
  assert.equal(harness.rows()[0].captain_pin_ciphertext, null);
  assert.equal(harness.rows()[0].captain_auth_method, 'pin');
  assert.equal(harness.rows()[0].account_status, 'active');
  assert.equal(harness.rows()[1].captain_pin_hash, 'mock:00000:10');
  assert.equal(harness.rows()[1].captain_auth_method, 'whatsapp');
  assert.equal(harness.rows()[1].active, 0);
  assert.equal(harness.rows()[1].account_status, 'suspended');
  assert.equal(harness.rows()[2].captain_pin_hash, 'mock:00000:10');
  assert.equal(harness.rows()[2].captain_auth_method, 'whatsapp');
  assert.equal(harness.writes.length, 1, 'one prepared update statement only touches PIN credentials and updated_at');
  assert.match(harness.writes[0], /^UPDATE users SET captain_pin_hash=\?,captain_pin_ciphertext=NULL,updated_at=\?/);
  assert.equal(harness.audits.length, 1);
  assert.equal(harness.audits[0][0], 'captain.pin.shared_policy_applied');
  assert.equal(harness.audits[0][3].financialMutation, false);
  assert.equal(harness.audits[0][3].walletMutation, false);
  assert.equal(harness.audits[0][3].orderMutation, false);
  const writesBeforeDuplicate = harness.writes.length;
  const duplicate = await invoke(harness, '/api/admin/captains/fixed-pin/apply', { ...common, confirmation: 'APPLY_SHARED_CAPTAIN_PIN_00000' });
  assert.equal(duplicate.statusCode, 200);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(harness.writes.length, writesBeforeDuplicate, 'replaying the same preview does not update again');
}

async function testStalePreviewAndInTransactionRace() {
  const seed = [
    { id: 1, captain_pin_hash: 'old-hash', captain_pin_ciphertext: null, captain_auth_method: 'whatsapp', active: 1, account_status: 'active', archived_at: null },
  ];
  const stale = createHarness(seed);
  const preview = await invoke(stale, '/api/admin/captains/fixed-pin/preview');
  stale.rows()[0].account_status = 'suspended';
  const staleApply = await invoke(stale, '/api/admin/captains/fixed-pin/apply', {
    previewId: preview.body.previewId, confirmation: 'APPLY_SHARED_CAPTAIN_PIN_00000', expectedTotal: 1, expectedNeedsUpdate: 1,
  });
  assert.equal(staleApply.statusCode, 409);
  assert.equal(staleApply.body.mutation, 'none');
  assert.equal(stale.writes.length, 0);

  let raceHarness;
  raceHarness = createHarness(seed, { duringHash: () => { raceHarness.rows()[0].account_status = 'suspended'; } });
  const racePreview = await invoke(raceHarness, '/api/admin/captains/fixed-pin/preview');
  const raceApply = await invoke(raceHarness, '/api/admin/captains/fixed-pin/apply', {
    previewId: racePreview.body.previewId, confirmation: 'APPLY_SHARED_CAPTAIN_PIN_00000', expectedTotal: 1, expectedNeedsUpdate: 1,
  });
  assert.equal(raceApply.statusCode, 409, 'transaction rechecks the preview fingerprint after asynchronous hash planning');
  assert.equal(raceApply.body.mutation, 'none');
  assert.equal(raceHarness.writes.length, 0);
}

(async () => {
  await testBulkPreviewAndApply();
  await testStalePreviewAndInTransactionRace();
console.log('legacy PIN provisioning lifecycle, phone-only membership-gated login, and isolated preview/apply safeguards: PASS');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
