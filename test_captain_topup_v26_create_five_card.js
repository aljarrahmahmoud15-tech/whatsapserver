const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const handlerStart = v26.indexOf('async function createFixedFiveJodCardForTicket(');
const handlerEnd = v26.indexOf('async function approveCaptainTopup(', handlerStart);
assert.ok(handlerStart >= 0 && handlerEnd > handlerStart, 'fixed 5 JOD create handler boundaries exist');
const handlerSource = v26.slice(handlerStart, handlerEnd);

const fixtureTicket = (overrides = {}) => ({
  id: 501,
  ticket_code: 'FIXTURE-TOPUP-5',
  requestedValue: '5.00',
  status: 'new',
  requester_name: 'Fixture Captain',
  ...overrides,
});

function makeHarness({ tickets = [], active = true, confirmValue = true, createResult = { created: true, cardId: 9001 } } = {}) {
  const calls = [];
  const toasts = [];
  const confirmations = [];
  let refreshCalls = 0;
  const button = { disabled: false, textContent: 'إنشاء بطاقة 5 د.أ' };
  const captain = { id: 7, name: 'Fixture Captain', active };
  const state = { topupCardCreationNotice: '', captains: [captain], cards: [], topupTickets: [] };
  const context = {
    state,
    captainById(id) { return Number(id) === 7 ? captain : null; },
    captainName(row) { return row.name; },
    showToast(message) { toasts.push(String(message)); },
    numberFromMoney(value) { return Number(value || 0); },
    money(value) { return Number(value || 0).toFixed(2); },
    async loadData() { refreshCalls += 1; },
    window: {
      confirm(message) { confirmations.push(String(message)); return confirmValue; },
    },
    async api(url, options = {}) {
      calls.push({ url, options });
      if (url === '/api/admin/captains/7/topup-requests') return { tickets };
      if (url === '/api/admin/support-tickets/501/create-fixed-five-jod-card') return createResult;
      throw new Error('Unexpected fixture API route: ' + url);
    },
  };
  vm.runInNewContext(`${handlerSource}\nthis.runCreate = createFiveJodTopupCard;`, context);
  return { run: context.runCreate, calls, toasts, confirmations, button, captain, state, get refreshCalls() { return refreshCalls; } };
}

test('fixed 5 JOD create action refuses missing, multiple, non-5, or inactive cases', async () => {
  const empty = makeHarness();
  await empty.run(7, empty.button);
  assert.equal(empty.calls.length, 1);
  assert.equal(empty.calls.some((call) => /create-fixed-five-jod-card|fulfill-topup|send-text/.test(call.url)), false);
  assert.equal(empty.confirmations.length, 0);
  assert.ok(empty.toasts.some((message) => message.includes('لا يوجد طلب')));

  const multiple = makeHarness({ tickets: [fixtureTicket(), fixtureTicket({ id: 502, ticket_code: 'FIXTURE-TOPUP-5B' })] });
  await multiple.run(7, multiple.button);
  assert.equal(multiple.calls.some((call) => /create-fixed-five-jod-card|fulfill-topup|send-text/.test(call.url)), false);
  assert.equal(multiple.confirmations.length, 0);
  assert.ok(multiple.toasts.some((message) => message.includes('أكثر من طلب')));

  const wrongAmount = makeHarness({ tickets: [fixtureTicket({ requestedValue: '12.50' })] });
  await wrongAmount.run(7, wrongAmount.button);
  assert.equal(wrongAmount.calls.some((call) => /create-fixed-five-jod-card|fulfill-topup|send-text/.test(call.url)), false);
  assert.equal(wrongAmount.confirmations.length, 0);
  assert.ok(wrongAmount.toasts.some((message) => message.includes('12.50')));

  const inactive = makeHarness({ tickets: [fixtureTicket()], active: false });
  await inactive.run(7, inactive.button);
  assert.equal(inactive.calls.length, 0, 'inactive captain causes no request read, creation, or send');
});

test('fixed 5 JOD creation requires owner confirmation, saves without delivery, and notifies the owner', async () => {
  const cancelled = makeHarness({ tickets: [fixtureTicket()], confirmValue: false });
  await cancelled.run(7, cancelled.button);
  assert.equal(cancelled.confirmations.length, 1);
  assert.match(cancelled.confirmations[0], /5\.00 JOD/);
  assert.match(cancelled.confirmations[0], /لن تُرسل الآن عبر WhatsApp/);
  assert.match(cancelled.confirmations[0], /لن يُضاف الرصيد عند الإنشاء/);
  assert.equal(cancelled.calls.some((call) => call.url.includes('create-fixed-five-jod-card')), false);
  assert.equal(cancelled.refreshCalls, 0);

  const approved = makeHarness({ tickets: [fixtureTicket()] });
  await approved.run(7, approved.button);
  const post = approved.calls.find((call) => call.url.includes('create-fixed-five-jod-card'));
  assert.ok(post, 'a matching request is created only after owner confirmation');
  assert.equal(post.url, '/api/admin/support-tickets/501/create-fixed-five-jod-card');
  assert.deepEqual(JSON.parse(post.options.body), { confirmation: 'CREATE_FIVE_JOD_TOPUP_CARD' });
  assert.match(approved.confirmations[0], /Fixture Captain/);
  assert.equal(approved.calls.some((call) => /fulfill-topup|send-text|wallet/.test(call.url)), false,
    'creation does not fulfill the request, send WhatsApp, or credit a wallet');
  assert.equal(approved.state.topupCardCreationNotice, 'إشعار: أُنشئت البطاقة #9001 وحُفظت للطلب FIXTURE-TOPUP-5. لم تُرسل للكابتن.');
  assert.ok(approved.toasts.some((message) => message.includes('لم تُرسل للكابتن')));
  assert.equal(approved.refreshCalls, 1);
  assert.equal(approved.button.disabled, false);
});

test('an idempotent duplicate result notifies the owner and does not create a second card', async () => {
  const existing = makeHarness({ tickets: [fixtureTicket()], createResult: { created: false, cardId: 9001 } });
  await existing.run(7, existing.button);
  assert.equal(existing.calls.filter((call) => call.url.includes('create-fixed-five-jod-card')).length, 1);
  assert.match(existing.state.topupCardCreationNotice, /محفوظة مسبقًا/);
  assert.match(existing.state.topupCardCreationNotice, /لم تُرسل/);
});

console.log('V26 fixed 5 JOD create/save/manual-delivery UI harness: no live card or WhatsApp send');
