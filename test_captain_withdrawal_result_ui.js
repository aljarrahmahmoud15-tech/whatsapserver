const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const admin = fs.readFileSync('./public/admin-v27.html', 'utf8');

test('owner withdrawal approval shows the returned post-debit reserve and spendable balance', async () => {
  const start = admin.indexOf('async function executeCaptainWithdrawalDecision(');
  const end = admin.indexOf('\n      function renderCaptains()', start);
  assert.notEqual(start, -1, 'withdrawal decision function exists');
  assert.notEqual(end, -1, 'withdrawal decision function has a stable boundary');

  const elements = {
    withdrawalDecisionReason: { value: 'fixture approval reason' },
    executeWithdrawalDecision: { disabled: false, textContent: 'Approve' },
    withdrawalDecisionResult: { className: '', textContent: '' },
    withdrawalDecisionClose: { textContent: 'Cancel' },
  };
  const apiCalls = [];
  const toasts = [];
  let modalClosed = false;
  let refreshed = false;
  const context = {
    $: (id) => elements[id],
    actionKey: () => 'fixture-idempotency-key',
    api: async (path, options) => {
      apiCalls.push({ path, options });
      return {
        financialMutation: true,
        balance: '8.25',
        reserve: '1.00',
        spendable: '7.25',
        message: 'approved',
      };
    },
    closeModal: () => { modalClosed = true; },
    showToast: (text) => { toasts.push(text); },
    loadData: async () => { refreshed = true; },
  };
  vm.runInNewContext(
    `${admin.slice(start, end).trim()}\nthis.runDecision = executeCaptainWithdrawalDecision;`,
    context,
  );

  await context.runDecision({ id: 7, amount: '2.50' }, 'approve');

  assert.equal(apiCalls.length, 1);
  assert.match(apiCalls[0].path, /captain-withdrawal-requests\/7\/decision$/);
  assert.match(elements.withdrawalDecisionResult.textContent, /2\.50 JOD/);
  assert.match(elements.withdrawalDecisionResult.textContent, /الإجمالي 8\.25 JOD/);
  assert.match(elements.withdrawalDecisionResult.textContent, /المحجوز 1\.00 JOD/);
  assert.match(elements.withdrawalDecisionResult.textContent, /المتاح 7\.25 JOD/);
  assert.equal(elements.withdrawalDecisionResult.className, 'notice ok');
  assert.equal(elements.executeWithdrawalDecision.disabled, true);
  assert.equal(elements.withdrawalDecisionClose.textContent, 'إغلاق');
  assert.equal(modalClosed, false, 'approval result stays visible in the decision modal');
  assert.equal(refreshed, true);
  assert.equal(toasts.length, 0);
});
