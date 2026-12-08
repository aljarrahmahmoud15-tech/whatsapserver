'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS,
  captainWithdrawalEligibility,
} = require('./insufficient-balance-cleanup');

assert.equal(CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS, 500, 'the withdrawal floor is exactly 5.00 JOD');

for (const balance of [0, 100, 499, 500]) {
  const result = captainWithdrawalEligibility(balance);
  assert.equal(result.eligible, false, `${balance} cents must not be eligible for withdrawal`);
  assert.equal(result.minimumBalanceCents, 500);
  assert.equal(result.withdrawableCents, 0, `${balance} cents has no excess above the fixed 5.00 JOD`);
}
for (const balance of [501, 600, 1000]) {
  const result = captainWithdrawalEligibility(balance);
  assert.equal(result.eligible, true, `${balance} cents must be eligible for withdrawal`);
  assert.equal(result.minimumBalanceCents, 500);
  assert.equal(result.withdrawableCents, balance - 500, `${balance} cents may withdraw only the excess above 5.00 JOD`);
}
assert.throws(() => captainWithdrawalEligibility('not-a-number'), /safe integers/);

const server = fs.readFileSync('./server.js', 'utf8');
const captain = fs.readFileSync('./public/captain.html', 'utf8');
const adminV26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const adminV27 = fs.readFileSync('./public/admin-v27.html', 'utf8');

assert.match(server, /CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS/);
assert.match(server, /captainWithdrawalEligibility/);

const captainRequestStart = server.indexOf('app.post("/api/captain/withdrawal-requests"');
const captainRequestEnd = server.indexOf('app.post("/api/captain/redeem-card"', captainRequestStart);
assert.ok(captainRequestStart >= 0 && captainRequestEnd > captainRequestStart);
const captainRequestBlock = server.slice(captainRequestStart, captainRequestEnd);
assert.match(captainRequestBlock, /withdrawalMinimumBalanceCents/);
assert.match(captainRequestBlock, /WITHDRAWAL_MINIMUM_BALANCE_NOT_MET/);
assert.match(captainRequestBlock, /withdrawal\.withdrawableCents/);

const decisionStart = server.indexOf('app.post("/api/admin/captain-withdrawal-requests/:id/decision"');
const decisionEnd = server.indexOf('app.post("/api/admin/users/:id/direct-credit"', decisionStart);
assert.ok(decisionStart >= 0 && decisionEnd > decisionStart);
const decisionBlock = server.slice(decisionStart, decisionEnd);
assert.match(decisionBlock, /captainWithdrawalEligibility\(currentBalanceCents\)/);
assert.match(decisionBlock, /WITHDRAWAL_MINIMUM_BALANCE_NOT_MET/);
assert.match(decisionBlock, /withdrawal\.withdrawableCents/);

const commissionStart = server.indexOf('app.post("/api/admin/captains/:id/commission-withdrawal"');
const commissionEnd = server.indexOf('app.get("/api/admin/captain-withdrawal-requests"', commissionStart);
assert.ok(commissionStart >= 0 && commissionEnd > commissionStart);
const commissionBlock = server.slice(commissionStart, commissionEnd);
assert.match(commissionBlock, /captainWithdrawalEligibility\(currentBalanceCents\)/);
assert.match(commissionBlock, /WITHDRAWAL_MINIMUM_BALANCE_NOT_MET/);
assert.match(commissionBlock, /withdrawal\.withdrawableCents/);

const debitStart = server.indexOf('function handleAdminDirectWalletDebit');
const debitEnd = server.indexOf('function buildCaptainCommissionWithdrawalPreview', debitStart);
assert.ok(debitStart >= 0 && debitEnd > debitStart);
const debitBlock = server.slice(debitStart, debitEnd);
assert.doesNotMatch(debitBlock, /captainWithdrawalEligibility/, 'owner manual debit is not a captain withdrawal');
assert.doesNotMatch(debitBlock, /WITHDRAWAL_MINIMUM_BALANCE_NOT_MET/, 'the 5.00 JOD withdrawal floor does not block an owner manual debit');
assert.match(debitBlock, /amountCents > currentBalance/, 'a manual debit cannot exceed the current balance');
assert.match(debitBlock, /DEBIT_EXCEEDS_BALANCE/, 'a debit above the balance is rejected explicitly');

const poolStart = server.indexOf('function captainWalletPoolAllocations');
const poolEnd = server.indexOf('function captainWalletPoolPreview', poolStart);
assert.ok(poolStart >= 0 && poolEnd > poolStart);
const poolBlock = server.slice(poolStart, poolEnd);
assert.match(poolBlock, /Math\.min\(withdrawal\.withdrawableCents, equalShare\)/);

assert.match(captain, /لا يمكن طلب السحب إلا عندما يتجاوز رصيدك 5\.00 JOD/);
assert.match(captain, /withdrawalEligible/);
assert.match(captain, /withdrawalMinimumBalance/);
assert.match(captain, /withdrawalWithdrawable/);
assert.match(adminV26, /currentWithdrawalEligible/);
assert.match(adminV26, /5\.00 د\.أ/);
assert.match(adminV27, /withdrawalEligible/);
assert.match(adminV27, /withdrawalMinimumBalance/);

console.log('captain withdrawal minimum 5.00 JOD policy: PASS');
