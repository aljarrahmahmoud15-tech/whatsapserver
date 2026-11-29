const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const handlerStart = v26.indexOf('async function sendFiveJodTopupCard(');
const handlerEnd = v26.indexOf('async function approveCaptainTopup(', handlerStart);
assert.ok(handlerStart >= 0 && handlerEnd > handlerStart, 'fixed 5 JOD handler boundaries exist');
const handlerSource = v26.slice(handlerStart, handlerEnd);

const fixtureTicket = (overrides = {}) => ({
  id: 501,
  ticket_code: 'FIXTURE-TOPUP-5',
  requestedValue: '5.00',
  status: 'new',
  ...overrides,
});

function makeHarness({ tickets = [], active = true, confirmValue = true } = {}) {
  const calls = [];
  const toasts = [];
  const confirmations = [];
  let refreshCalls = 0;
  const button = { disabled: false, textContent: 'إرسال بطاقة 5 د.أ' };
  const captain = { id: 7, name: 'Fixture Captain', active };
  const context = {
    captainById(id) { return Number(id) === 7 ? captain : null; },
    captainName(row) { return row.name; },
    showToast(message) { toasts.push(String(message)); },
    money(value) { return Number(value || 0).toFixed(2); },
    async loadData() { refreshCalls += 1; },
    window: {
      confirm(message) { confirmations.push(String(message)); return confirmValue; },
    },
    async api(url, options = {}) {
      calls.push({ url, options });
      if (url === '/api/admin/captains/7/topup-requests') return { tickets };
      if (url === '/api/admin/support-tickets/501/fulfill-topup') return { success: true, status: 'resolved' };
      throw new Error('Unexpected fixture API route');
    },
  };
  vm.runInNewContext(`${handlerSource}\nthis.runSend = sendFiveJodTopupCard;`, context);
  return { run: context.runSend, calls, toasts, confirmations, button, captain, get refreshCalls() { return refreshCalls; } };
}

test('fixed 5 JOD send performs no fulfillment for missing, multiple, non-5, or inactive cases', async () => {
  const empty = makeHarness();
  await empty.run(7, empty.button);
  assert.equal(empty.calls.length, 1);
  assert.equal(empty.calls.some((call) => call.url.includes('/fulfill-topup')), false);
  assert.equal(empty.confirmations.length, 0);
  assert.ok(empty.toasts.some((message) => message.includes('لا يوجد طلب')));

  const multiple = makeHarness({ tickets: [fixtureTicket(), fixtureTicket({ id: 502, ticket_code: 'FIXTURE-TOPUP-5B' })] });
  await multiple.run(7, multiple.button);
  assert.equal(multiple.calls.some((call) => call.url.includes('/fulfill-topup')), false);
  assert.equal(multiple.confirmations.length, 0);
  assert.ok(multiple.toasts.some((message) => message.includes('أكثر من طلب')));

  const wrongAmount = makeHarness({ tickets: [fixtureTicket({ requestedValue: '12.50' })] });
  await wrongAmount.run(7, wrongAmount.button);
  assert.equal(wrongAmount.calls.some((call) => call.url.includes('/fulfill-topup')), false);
  assert.equal(wrongAmount.confirmations.length, 0);
  assert.ok(wrongAmount.toasts.some((message) => message.includes('12.50')));

  const inactive = makeHarness({ tickets: [fixtureTicket()], active: false });
  await inactive.run(7, inactive.button);
  assert.equal(inactive.calls.length, 0, 'inactive captain causes no request read or fulfillment');
});

test('fixed 5 JOD send waits for explicit owner confirmation and uses the guarded existing fulfillment path', async () => {
  const cancelled = makeHarness({ tickets: [fixtureTicket()], confirmValue: false });
  await cancelled.run(7, cancelled.button);
  assert.equal(cancelled.confirmations.length, 1);
  assert.match(cancelled.confirmations[0], /5\.00 JOD/);
  assert.equal(cancelled.calls.some((call) => call.url.includes('/fulfill-topup')), false);
  assert.equal(cancelled.refreshCalls, 0);

  const approved = makeHarness({ tickets: [fixtureTicket()] });
  await approved.run(7, approved.button);
  const post = approved.calls.find((call) => call.url.includes('/fulfill-topup'));
  assert.ok(post, 'a matching request is fulfilled only after confirmation');
  assert.equal(post.url, '/api/admin/support-tickets/501/fulfill-topup');
  assert.deepEqual(JSON.parse(post.options.body), { fixedFiveJod: true });
  assert.match(approved.confirmations[0], /Fixture Captain/);
  assert.match(approved.confirmations[0], /لا يُضاف الرصيد إلا بعد استردادها/);
  assert.equal(approved.refreshCalls, 1);
  assert.equal(approved.button.disabled, false);
});

console.log('V26 fixed 5 JOD top-up UI harness: isolated-only; no live API or WhatsApp send');
