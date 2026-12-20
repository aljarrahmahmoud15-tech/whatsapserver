// Owner order 2026-12-20: captains in the official group log in with phone + PIN 00000, no owner approval.
// Isolated vm harness: no server start, no SQLite file, no WhatsApp client.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');
const start = source.indexOf('async function tryDirectCaptainPinLogin');
const end = source.indexOf('function getCaptainAccessRequestByToken', start);
assert.ok(start > 0 && end > start, 'direct pin login helper exists');
const helper = source.slice(start, end);

function run(user, pin, { membership = 'member', enabled = true, sourceTag = 'direct_pin_official_group_member' } = {}) {
  const calls = { audit: [], created: [], sent: [] };
  const ctx = {
    CAPTAIN_DIRECT_PIN_LOGIN_ENABLED: enabled,
    CAPTAIN_SHARED_PIN: '00000',
    getCaptainOfficialGroupMembership: async () => ({ status: membership }),
    createAutoApprovedCaptainAccessRequest: (phone, id, src) => { calls.created.push({ phone, id, src }); return { id: 77 }; },
    audit: (...args) => calls.audit.push(args),
    sendMessage: () => calls.sent.push(1),
    client: { sendMessage: () => calls.sent.push(1) },
    void: undefined,
    _sourceTag: sourceTag,
  };
  vm.createContext(ctx);
  vm.runInContext(helper + '\ntryDirectCaptainPinLogin', ctx);
  return ctx.tryDirectCaptainPinLogin(user, pin).then((result) => ({ result, calls }));
}

const captain = (over = {}) => ({ id: 5, role: 'captain', is_bot: 0, active: 1, account_status: 'active', phone: '962790000005', ...over });

test('member captain with PIN 00000 logs in directly (approved) and is audited', async () => {
  const { result, calls } = await run(captain(), '00000');
  assert.equal(result.status, 'approved');
  assert.equal(result.id, 77);
  assert.deepEqual(calls.created[0].src, 'direct_pin_official_group_member');
  assert.equal(calls.audit[0][0], 'captain.access_request.direct_pin_approved');
  assert.equal(calls.audit[0][3].phoneLast4, '0005', 'audit stores only the last 4 digits');
  assert.equal(calls.sent.length, 0, 'no WhatsApp message is sent');
});

test('wrong or missing PIN is rejected without creating an approval', async () => {
  for (const pin of ['12345', '', null, undefined, '0000', '000000']) {
    const { result, calls } = await run(captain(), pin);
    assert.equal(result.status, 'bad_pin', `pin=${pin}`);
    assert.equal(calls.created.length, 0);
  }
});

test('inactive, merged, archived and bot captains are never eligible', async () => {
  const cases = [
    captain({ active: 0 }),
    captain({ account_status: 'suspended' }),
    captain({ merged_into_user_id: 9 }),
    captain({ archived_at: '2026-01-01' }),
    captain({ is_bot: 1 }),
    { id: 6, role: 'admin', active: 1, account_status: 'active' },
    null,
  ];
  for (const user of cases) {
    const { result, calls } = await run(user, '00000');
    assert.equal(result.status, 'not_eligible');
    assert.equal(calls.created.length, 0);
  }
});

test('captain outside the official group falls back to the existing approval flow', async () => {
  const { result, calls } = await run(captain(), '00000', { membership: 'not_member' });
  assert.equal(result.status, 'not_eligible');
  assert.equal(result.reason, 'not_official_group_member');
  assert.equal(calls.created.length, 0);
});

test('membership check unavailable blocks login instead of guessing', async () => {
  const { result } = await run(captain(), '00000', { membership: 'unavailable' });
  assert.equal(result.status, 'unavailable');
});

test('login route checks the direct PIN path before auto approval and rate limits bad PINs', () => {
  const route = source.slice(source.indexOf('app.post("/api/captain/login"'), source.indexOf('app.get("/api/captain/access-requests/:token"'));
  const directIdx = route.indexOf('tryDirectCaptainPinLogin(user, req.body?.pin)');
  const autoIdx = route.indexOf('tryAutoApproveOfficialGroupCaptainLogin(user)');
  assert.ok(directIdx > 0 && autoIdx > directIdx, 'direct PIN login runs first');
  assert.match(route, /consumeRateLimit\(captainDirectPinRate, `\$\{clientAddress\(req\)\}:\$\{phone\}:pin`, 5\)/);
  assert.match(route, /captain\.direct_pin_login\.bad_pin/);
  assert.match(source, /^const CAPTAIN_DIRECT_PIN_LOGIN_ENABLED = true;$/m);
});

test('captain page sends the PIN with the phone', () => {
  const html = fs.readFileSync('public/captain.html', 'utf8');
  assert.match(html, /id="login-pin"/);
  assert.match(html, /const body = \{phone, pin: \(\$\('#login-pin'\)\?\.value \|\| ''\)\.trim\(\)\}/);
});
