const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { CAPTAIN_WALLET_RESERVE_CENTS, evaluateBalance } = require('./insufficient-balance-cleanup');
const server = fs.readFileSync('server.js', 'utf8');
const minimumStart = server.indexOf('function captainWalletMinimumBalanceCents');
const minimumEnd = server.indexOf('\nfunction captainWalletBalanceDetails', minimumStart);
const guardStart = server.indexOf('function acceptanceBalanceGuard');
const guardEnd = server.indexOf('\nfunction latestOpenOrder', guardStart);
assert.ok(minimumStart >= 0 && minimumEnd > minimumStart && guardStart >= 0 && guardEnd > guardStart);
const minimumSource = server.slice(minimumStart, minimumEnd);
const guardSource = server.slice(guardStart, guardEnd);
const context = {
  CAPTAIN_MIN_BALANCE_CENTS: 0,
  CAPTAIN_RESERVE_LOCK_CENTS: 100,
  settlementExemption: () => ({ exempt: false, enforced: true, orderKind: "normal", minCents: 500, priceCents: 1000, reason: "" }),
  CAPTAIN_WALLET_RESERVE_CENTS,
  BOT_FINANCIAL_MODE: 'captain',
  calculateConfiguredSettlement: () => ({ confirmingCaptainFeeCents: 125 }),
  companyUser: () => ({ id: 1, role: 'company' }),
  evaluateBalance,
};
vm.runInNewContext(`${minimumSource}\n${guardSource}\nthis.acceptanceBalanceGuard = acceptanceBalanceGuard;`, context);
const candidate = { id: 55, price_cents: 1000, order_kind: 'regular' };
const insufficient = context.acceptanceBalanceGuard(candidate, { id: 17, role: 'captain', is_bot: 0, wallet_cents: 224 });
assert.equal(insufficient.allowed, false);
assert.equal(insufficient.state, 'insufficient_balance');
assert.equal(insufficient.projectedBalanceCents, 99);
assert.equal(insufficient.minimumBalanceCents, 100);
const exact = context.acceptanceBalanceGuard(candidate, { id: 19, role: 'captain', is_bot: 0, wallet_cents: 225 });
assert.equal(exact.allowed, true);
assert.equal(exact.projectedBalanceCents, 100);
assert.equal(exact.minimumBalanceCents, 100);
assert.match(server, /const balanceGuard = evaluateBalance\(/);
assert.match(server, /if \(!balanceGuard\.allowed\)/);
assert.match(server, /orderSettlementDebtPolicy: `تثبيت الطلب مستثنى من الحد الثابت ويجوز أن يخصم العمولة من كامل الرصيد بما فيه الخمسة دنانير، بشرط ألا ينزل الرصيد عن صفر/);
assert.match(server, /negativeBalanceAction: "يُرفض الرصيد السالب/);
console.log('captain order confirmation may consume the fixed 5.00 JOD down to zero but never below it');
