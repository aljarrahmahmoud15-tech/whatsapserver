const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CAPTAIN_WALLET_RESERVE_CENTS, captainWalletSpendability, evaluateBalance } = require('./insufficient-balance-cleanup');
const server = fs.readFileSync('./server.js', 'utf8');

assert.equal(CAPTAIN_WALLET_RESERVE_CENTS, 100);
assert.deepEqual(captainWalletSpendability(99), { balanceCents: 99, reserveCents: 99, spendableCents: 0, minimumBalanceCents: 100 });
assert.deepEqual(captainWalletSpendability(100), { balanceCents: 100, reserveCents: 100, spendableCents: 0, minimumBalanceCents: 100 });
assert.deepEqual(captainWalletSpendability(101), { balanceCents: 101, reserveCents: 100, spendableCents: 1, minimumBalanceCents: 100 });
assert.equal(captainWalletSpendability(399).spendableCents, 299);
assert.equal(captainWalletSpendability(400).spendableCents, 300);
assert.equal(captainWalletSpendability(400, 500).spendableCents, 0, 'an existing stricter floor remains in force');
assert.equal(evaluateBalance({ balanceCents: 224, requiredCents: 125, minimumBalanceCents: 100 }).allowed, false);
assert.equal(evaluateBalance({ balanceCents: 224, requiredCents: 125, minimumBalanceCents: 100 }).projectedBalanceCents, 99);
assert.equal(evaluateBalance({ balanceCents: 225, requiredCents: 125, minimumBalanceCents: 100 }).allowed, true);
assert.equal(evaluateBalance({ balanceCents: 225, requiredCents: 125, minimumBalanceCents: 100 }).projectedBalanceCents, 100);
assert.equal(evaluateBalance({ balanceCents: 0, requiredCents: 1 }).allowed, false, 'zero balance cannot create debt');
assert.match(server, /process\.env\.CAPTAIN_MIN_BALANCE_CENTS \|\| 0/);
assert.match(server, /function captainWalletMinimumBalanceCents\(\)\s*\{\s*return Math\.max\(CAPTAIN_WALLET_RESERVE_CENTS, CAPTAIN_MIN_BALANCE_CENTS\);/);
assert.match(server, /policy: "no_debt_no_removal"/);
assert.match(server, /captainWalletReserve: `\$\{money\(CAPTAIN_WALLET_RESERVE_CENTS\)\} JOD احتياطي محجوز`/);
assert.match(server, /orderSettlementDebtPolicy: `projected captain wallet balances below \$\{money\(captainWalletMinimumBalanceCents\(\)\)\} JOD are rejected/);
for (const name of ['acceptanceBalanceGuard', 'settlePendingOrder', 'settleHistoricalConfirmedOrder']) {
  const start = server.indexOf(`function ${name}(`);
  const ends = [server.indexOf('\nfunction ', start + 1), server.indexOf('\nasync function ', start + 1)].filter((index) => index > start);
  assert.ok(start >= 0 && ends.length, `${name} exists and has a function boundary`);
  assert.match(server.slice(start, Math.min(...ends)), /minimumBalanceCents:\s*walletMinimumBalanceCents\(walletOwner\)/, `${name} preserves the captain reserve`);
}
console.log('1.00 JOD captain reserve, spendability boundaries, existing stricter floor, and no-debt policy verified');
