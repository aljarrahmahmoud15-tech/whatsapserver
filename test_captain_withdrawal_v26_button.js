const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const { test } = require('node:test');
const { captainWithdrawalEligibility } = require('./insufficient-balance-cleanup');

const server = fs.readFileSync('./server.js', 'utf8');
const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');

const readRouteStart = server.indexOf('app.get("/api/admin/captain-withdrawal-requests", requireOwnerAdmin, adminReadLimiter, (req, res) => {');
const readRouteEnd = server.indexOf('\n});', readRouteStart);
assert.ok(readRouteStart >= 0 && readRouteEnd > readRouteStart, 'owner-only withdrawal read route boundaries exist');
const readRoute = server.slice(readRouteStart, readRouteEnd + '\n});'.length);
assert.match(readRoute, /requireOwnerAdmin, adminReadLimiter/,
  'scoped request lookup remains owner-authenticated and rate-limited');
assert.match(readRoute, /req\.query\?\.captainId/,
  'V26 can request a captain-scoped pending list');
assert.match(readRoute, /Number\.isSafeInteger\(captainId\)/,
  'invalid or unsafe captain ids are rejected before reading');
assert.match(readRoute, /captainWithdrawalRequestRows\(status, 100, captainId\)/,
  'the read helper receives the validated captain scope');
assert.match(readRoute, /Cache-Control", "private, no-store"/,
  'withdrawal request data is not cached');
assert.doesNotMatch(readRoute, /\b(?:INSERT|UPDATE|DELETE)\b/i,
  'scoped read route performs no financial or request mutation');

const helperStart = server.indexOf('function captainWithdrawalRequestRows(');
const helperEnd = server.indexOf('\nfunction buildV27BootstrapPayload', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'withdrawal read helper boundaries exist');
const helperSource = server.slice(helperStart, helperEnd);
const helperOpen = helperSource.indexOf('{') + 1;
const helperClose = helperSource.lastIndexOf('}');
const helperBody = helperSource.slice(helperOpen, helperClose);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v26-withdrawal-scope-'));
const sqlite = new Database(path.join(tempDir, 'fixture.sqlite'));
try {
  sqlite.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      role TEXT NOT NULL,
      is_bot INTEGER NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      wallet_cents INTEGER NOT NULL
    );
    CREATE TABLE captain_withdrawal_requests (
      id INTEGER PRIMARY KEY,
      request_code TEXT NOT NULL,
      captain_user_id INTEGER NOT NULL,
      amount_cents INTEGER NOT NULL,
      balance_snapshot_cents INTEGER NOT NULL,
      note TEXT,
      status TEXT NOT NULL,
      owner_note TEXT,
      approved_ledger_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      decided_at TEXT
    );
  `);
  const addUser = sqlite.prepare('INSERT INTO users (id,role,is_bot,name,phone,wallet_cents) VALUES (?,?,?,?,?,?)');
  addUser.run(7, 'captain', 0, 'Fixture Captain A', 'fixture-captain-a', 1000);
  addUser.run(8, 'captain', 0, 'Fixture Captain B', 'fixture-captain-b', 1500);
  addUser.run(9, 'customer', 0, 'Fixture Customer', 'fixture-customer', 700);
  addUser.run(10, 'captain', 1, 'Fixture Bot', 'fixture-bot', 500);
  const addRequest = sqlite.prepare(`INSERT INTO captain_withdrawal_requests
    (id,request_code,captain_user_id,amount_cents,balance_snapshot_cents,note,status,owner_note,approved_ledger_id,created_at,updated_at,decided_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  addRequest.run(101, 'FIXTURE-WITHDRAWAL-A', 7, 400, 1200, 'fixture note A', 'pending', '', null, 'fixture-time', 'fixture-time', null);
  addRequest.run(102, 'FIXTURE-WITHDRAWAL-B', 8, 300, 1600, 'fixture note B', 'pending', '', null, 'fixture-time', 'fixture-time', null);
  addRequest.run(103, 'FIXTURE-WITHDRAWAL-DONE', 7, 100, 1200, 'fixture note done', 'approved', 'fixture', 501, 'fixture-time', 'fixture-time', 'fixture-time');
  addRequest.run(104, 'FIXTURE-CUSTOMER-REQUEST', 9, 100, 700, 'fixture', 'pending', '', null, 'fixture-time', 'fixture-time', null);
  addRequest.run(105, 'FIXTURE-BOT-REQUEST', 10, 100, 500, 'fixture', 'pending', '', null, 'fixture-time', 'fixture-time', null);

  const queries = [];
  const context = {
    db: { prepare(sql) { queries.push(sql); return sqlite.prepare(sql); } },
    money(cents) { return (Number(cents || 0) / 100).toFixed(2); },
    captainWithdrawalEligibility,
    captainWalletBalanceDetails(cents) {
      const balanceCents = Number(cents || 0);
      const reserveCents = Math.min(Math.max(balanceCents, 0), 100);
      const spendableCents = Math.max(0, balanceCents - reserveCents);
      return {
        reserve: (reserveCents / 100).toFixed(2),
        reserveCents,
        spendable: (spendableCents / 100).toFixed(2),
        spendableCents,
      };
    },
  };
  vm.runInNewContext(`${helperSource}\nthis.captainWithdrawalRequestRows = captainWithdrawalRequestRows;`, context);
  const readRows = context.captainWithdrawalRequestRows;

  const captainA = JSON.parse(JSON.stringify(readRows('pending', 100, 7)));
  assert.equal(captainA.length, 1, 'captain-scoped list contains only one pending request for the selected captain');
  assert.equal(captainA[0].id, 101);
  assert.equal(captainA[0].captainUserId, 7);
  assert.equal(captainA[0].amountCents, 400);
  assert.equal(captainA[0].currentBalanceCents, 1000);
  assert.equal(captainA[0].currentReserveCents, 100);
  assert.equal(captainA[0].currentSpendableCents, 900);

  const allPending = JSON.parse(JSON.stringify(readRows('pending', 100, null)));
  assert.deepEqual(allPending.map((row) => row.id), [102, 101]);
  assert.ok(queries.every((sql) => /^\s*SELECT\b/i.test(sql)), 'withdrawal lookup only runs SELECT statements');

  const marker = '(req, res) => {';
  const bodyStart = readRoute.indexOf(marker) + marker.length;
  const bodyEnd = readRoute.lastIndexOf('\n});');
  assert.ok(bodyStart >= marker.length && bodyEnd > bodyStart, 'read-route handler body can be isolated');
  const routeBody = readRoute.slice(bodyStart, bodyEnd);
  function responseStub() {
    const result = { statusCode: 200, headers: {}, body: null };
    return {
      result,
      status(code) { result.statusCode = code; return this; },
      setHeader(name, value) { result.headers[name] = value; },
      json(body) { result.body = body; },
    };
  }
  const routeHandler = vm.runInNewContext(`(function(req,res){${routeBody}\n})`, context);
  queries.length = 0;
  const invalidRes = responseStub();
  routeHandler({ query: { status: 'pending', captainId: 'not-an-id' } }, invalidRes);
  assert.equal(invalidRes.result.statusCode, 400);
  assert.equal(queries.length, 0, 'invalid captain id causes no database query');

  const scopedRes = responseStub();
  routeHandler({ query: { status: 'pending', captainId: '7' } }, scopedRes);
  assert.equal(scopedRes.result.statusCode, 200);
  assert.equal(scopedRes.result.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(JSON.parse(JSON.stringify(scopedRes.result.body.requests)).map((row) => row.id), [101]);
  assert.equal(queries.length, 1);
  assert.match(queries[0], /r\.captain_user_id=\?/);

  const unscopedRes = responseStub();
  routeHandler({ query: { status: 'pending' } }, unscopedRes);
  assert.deepEqual(JSON.parse(JSON.stringify(unscopedRes.result.body.requests)).map((row) => row.id), [102, 101]);
} finally {
  sqlite.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const buttonMarkup = /data-safe-action="edit">تعديل البيانات<\/button><button class="secondary" type="button" data-captain-topup-five-create="\$\{id\}"[^>]*>إنشاء بطاقة 5 د\.أ<\/button><button class="secondary" type="button" data-captain-withdrawal-approve="\$\{id\}"[^>]*>موافقة السحب<\/button>/;
assert.match(v26, buttonMarkup, 'fixed 5 JOD create-only button is beside edit and withdrawal approval remains available');
assert.match(v26, /async function approveCaptainWithdrawal\(/, 'V26 withdrawal approval handler exists');
assert.match(v26, /data-captain-withdrawal-approve/, 'delegated click target exists');
assert.match(v26, /captainWithdrawalRequestRows|captain-withdrawal-requests\?status=pending&captainId=/,
  'V26 performs a captain-scoped pending request read');
assert.match(v26, /OWNER_CAPTAIN_WITHDRAWAL_APPROVAL/, 'approval uses the existing server confirmation contract');
assert.match(v26, /CAPTAIN-WITHDRAWAL-APPROVAL/, 'approval includes an idempotency key');
assert.match(v26, /window\.prompt\(/, 'owner must provide a reason');
assert.match(v26, /window\.confirm\(/, 'owner must explicitly confirm the displayed financial effect');
assert.match(v26, /currentReserveCents|المحجوز/, 'the confirmation displays the reserve');
assert.match(v26, /currentSpendableCents|المتاح/, 'the confirmation displays spendable balance');
assert.match(v26, /api\('\/api\/admin\/captain-withdrawal-requests\/'.*\/decision'/,
  'V26 calls the existing owner decision route rather than a new financial route');

const decisionStart = server.indexOf('app.post("/api/admin/captain-withdrawal-requests/:id/decision", requireOwnerAdmin, adminMutationLimiter, (req, res) => {');
const decisionEnd = server.indexOf('\n});', decisionStart);
assert.ok(decisionStart >= 0 && decisionEnd > decisionStart, 'existing decision route remains present');
const decisionRoute = server.slice(decisionStart, decisionEnd);
assert.match(decisionRoute, /db\.transaction\(\(\) => \{/,
  'existing wallet debit remains transactional');
assert.match(decisionRoute, /amountCents > availableCents/,
  'existing approval revalidates the withdrawable amount above the fixed 5.00 JOD');
assert.match(decisionRoute, /idempotencyKey/,
  'existing financial idempotency remains in place');
assert.match(decisionRoute, /financialMutation: decision === "approve"/,
  'the existing route reports whether a wallet mutation occurred');

const uiStart = v26.indexOf('async function approveCaptainWithdrawal(');
const uiEnd = v26.indexOf('function actionKey', uiStart);
assert.ok(uiStart >= 0 && uiEnd > uiStart, 'V26 withdrawal handler boundaries exist');
const uiFunction = v26.slice(uiStart, uiEnd);

function sampleRequest(overrides = {}) {
  return {
    id: 19,
    requestCode: 'FIXTURE-WITHDRAWAL-19',
    captainUserId: 7,
    amount: '4.00',
    amountCents: 400,
    currentBalance: '10.00',
    currentBalanceCents: 1000,
    currentReserve: '1.00',
    currentReserveCents: 100,
    currentSpendable: '9.00',
    currentSpendableCents: 900,
    currentWithdrawable: '5.00',
    currentWithdrawableCents: 500,
    currentWithdrawalEligible: true,
    withdrawalMinimumBalance: '5.00',
    withdrawalMinimumBalanceCents: 500,
    status: 'pending',
    ...overrides,
  };
}

function makeHarness({ requests = [], active = true, promptValue = 'Reviewed fixture request', confirmValue = true, decisionResult = { financialMutation: true, balance: '6.00', reserve: '1.00', spendable: '5.00', message: 'approved' } } = {}) {
  const calls = [];
  const toasts = [];
  const confirmations = [];
  let promptCalls = 0;
  let refreshCalls = 0;
  const button = { disabled: false, textContent: 'موافقة السحب' };
  const captain = { id: 7, name: 'Fixture Captain', active };
  const context = {
    captainById(id) { return Number(id) === 7 ? captain : null; },
    captainName(row) { return row.name; },
    actionKey(prefix, id) { return `V26-${prefix}-${id}-fixture-nonce`; },
    showToast(message) { toasts.push(String(message)); },
    async loadData() { refreshCalls += 1; },
    window: {
      prompt() { promptCalls += 1; return promptValue; },
      confirm(message) { confirmations.push(String(message)); return confirmValue; },
    },
    async api(url, options = {}) {
      calls.push({ url, options });
      if (url.startsWith('/api/admin/captain-withdrawal-requests?')) return { requests };
      if (url.includes('/decision')) return decisionResult;
      throw new Error('Unexpected fixture API route');
    },
  };
  vm.runInNewContext(`${uiFunction}\nthis.runApproval = approveCaptainWithdrawal;`, context);
  return { run: context.runApproval, calls, toasts, confirmations, get promptCalls() { return promptCalls; }, get refreshCalls() { return refreshCalls; }, button, captain };
}

test('V26 withdrawal button does nothing when there is no single pending request', async () => {
  const empty = makeHarness();
  await empty.run(7, empty.button);
  assert.equal(empty.calls.length, 1);
  assert.match(empty.calls[0].url, /captainId=7$/);
  assert.equal(empty.promptCalls, 0);
  assert.equal(empty.confirmations.length, 0);

  const multiple = makeHarness({ requests: [sampleRequest(), sampleRequest({ id: 20, requestCode: 'FIXTURE-WITHDRAWAL-20' })] });
  await multiple.run(7, multiple.button);
  assert.equal(multiple.calls.filter((call) => call.url.includes('/decision')).length, 0);
  assert.equal(multiple.promptCalls, 0);
  assert.equal(multiple.confirmations.length, 0);
  assert.ok(multiple.toasts.some((message) => message.includes('أكثر من طلب')));
});

test('V26 requires an owner note and explicit confirmation before posting an approval', async () => {
  const cancelled = makeHarness({ requests: [sampleRequest()], promptValue: null });
  await cancelled.run(7, cancelled.button);
  assert.equal(cancelled.calls.filter((call) => call.url.includes('/decision')).length, 0);
  assert.equal(cancelled.confirmations.length, 0);

  const shortReason = makeHarness({ requests: [sampleRequest()], promptValue: 'ok' });
  await shortReason.run(7, shortReason.button);
  assert.equal(shortReason.calls.filter((call) => call.url.includes('/decision')).length, 0);

  const declined = makeHarness({ requests: [sampleRequest()], confirmValue: false });
  await declined.run(7, declined.button);
  assert.equal(declined.calls.filter((call) => call.url.includes('/decision')).length, 0);
  assert.equal(declined.refreshCalls, 0);
});

test('V26 approval shows amount and protected balance, then calls the existing idempotent owner route', async () => {
  const h = makeHarness({ requests: [sampleRequest()] });
  await h.run(7, h.button);
  const post = h.calls.find((call) => call.url.includes('/decision'));
  assert.ok(post, 'approval POST occurs only after note and confirmation');
  assert.match(post.url, /captain-withdrawal-requests\/19\/decision$/);
  const body = JSON.parse(post.options.body);
  assert.equal(body.decision, 'approve');
  assert.equal(body.reason, 'Reviewed fixture request');
  assert.equal(body.confirmation, 'OWNER_CAPTAIN_WITHDRAWAL_APPROVAL');
  assert.match(body.idempotencyKey, /^V26-CAPTAIN-WITHDRAWAL-APPROVAL-19-/);
  assert.match(h.confirmations[0], /4\.00 JOD/);
  assert.match(h.confirmations[0], /الرصيد الحالي: 10\.00 JOD/);
  assert.match(h.confirmations[0], /الإجمالي 6\.00 JOD/);
  assert.match(h.confirmations[0], /الحد الثابت 5\.00 JOD/);
  assert.match(h.confirmations[0], /المتاح للسحب 1\.00 JOD/);
  assert.match(h.confirmations[0], /لا يوجد تحويل خارجي ولا رسالة WhatsApp/);
  assert.equal(h.refreshCalls, 1);
  assert.ok(h.toasts.some((message) => message.includes('تم اعتماد الطلب')));
  assert.equal(h.button.disabled, false);
  assert.equal(h.button.textContent, 'موافقة السحب');
});

test('V26 blocks inactive captains and requests exceeding current spendable balance', async () => {
  const inactive = makeHarness({ active: false, requests: [sampleRequest()] });
  await inactive.run(7, inactive.button);
  assert.equal(inactive.calls.length, 0, 'inactive captain causes no API read or write');

  const insufficient = makeHarness({ requests: [sampleRequest({ currentSpendable: '3.00', currentSpendableCents: 300, currentWithdrawable: '3.00', currentWithdrawableCents: 300 })] });
  await insufficient.run(7, insufficient.button);
  assert.equal(insufficient.calls.filter((call) => call.url.includes('/decision')).length, 0);
  assert.equal(insufficient.promptCalls, 0);
  assert.equal(insufficient.confirmations.length, 0);
  assert.ok(insufficient.toasts.some((message) => message.includes('لا يكفي')));
});

test('V26 blocks a request when the current balance does not exceed 5.00 JOD', async () => {
  const h = makeHarness({ requests: [sampleRequest({ currentBalance: '5.00', currentBalanceCents: 500, currentSpendable: '4.00', currentSpendableCents: 400, currentWithdrawable: '0.00', currentWithdrawableCents: 0, currentWithdrawalEligible: false })] });
  await h.run(7, h.button);
  assert.equal(h.calls.filter((call) => call.url.includes('/decision')).length, 0);
  assert.equal(h.promptCalls, 0);
  assert.equal(h.confirmations.length, 0);
  assert.ok(h.toasts.some((message) => message.includes('5.00')));
});

test('V26 reports an already-decided request without repeating a wallet mutation', async () => {
  const h = makeHarness({
    requests: [sampleRequest()],
    decisionResult: { alreadyDecided: true, financialMutation: false, message: 'already decided' },
  });
  await h.run(7, h.button);
  assert.equal(h.calls.filter((call) => call.url.includes('/decision')).length, 1);
  assert.equal(h.refreshCalls, 1);
  assert.ok(h.toasts.some((message) => message.includes('already decided')));
});

const scripts = [...v26.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
assert.ok(scripts.length > 0, 'V26 page must contain a script');
new vm.Script(scripts.at(-1), { filename: 'public/admin-v26.html#script' });
console.log('V26 captain withdrawal approval UI, scoped read, reserve, owner confirmation and idempotency guards: PASS');
