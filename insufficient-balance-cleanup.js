"use strict";

// Shared low-balance policy. Wallet values are integer cents and rates are basis points.
const TOTAL_COMMISSION_BPS = 1_500; // 15% = 12% producer + 3% company
const PRODUCER_COMMISSION_BPS = 1_200;
const COMPANY_COMMISSION_BPS = 300;
const CAPTAIN_WALLET_RESERVE_CENTS = 100;
// No captain balance may be withdrawn or manually debited unless the balance
// is strictly above 5.00 JOD. The threshold is intentionally a floor, not a
// target balance: 5.00 is blocked and 5.01 is eligible.
const CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS = 500;

function captainWalletSpendability(balanceCents, minimumBalanceCents = CAPTAIN_WALLET_RESERVE_CENTS) {
  const balance = Number(balanceCents);
  const configuredMinimum = Number(minimumBalanceCents);
  if (![balance, configuredMinimum].every(Number.isSafeInteger)) throw new TypeError("wallet balance values must be safe integers");
  const minimum = Math.max(CAPTAIN_WALLET_RESERVE_CENTS, configuredMinimum);
  const reserveCents = Math.min(Math.max(balance, 0), CAPTAIN_WALLET_RESERVE_CENTS);
  const spendableCents = Math.max(0, balance - minimum);
  return { balanceCents: balance, reserveCents, spendableCents, minimumBalanceCents: minimum };
}

function captainWithdrawalEligibility(balanceCents) {
  const balance = Number(balanceCents);
  if (!Number.isSafeInteger(balance)) throw new TypeError("wallet balance values must be safe integers");
  const withdrawableCents = Math.max(0, balance - CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS);
  return {
    balanceCents: balance,
    fixedBalanceCents: CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS,
    minimumBalanceCents: CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS,
    withdrawableCents,
    eligible: balance > CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS,
  };
}

function requiredCommissionCents(fareCents, totalCommissionBps = TOTAL_COMMISSION_BPS) {
  const fare = Number(fareCents);
  const rate = Number(totalCommissionBps);
  if (!Number.isSafeInteger(fare) || fare < 0) throw new RangeError("fareCents must be a non-negative integer");
  if (!Number.isSafeInteger(rate) || rate < 0) throw new RangeError("totalCommissionBps must be a non-negative integer");
  return Math.floor((fare * rate + 5_000) / 10_000);
}

function evaluateBalance({ balanceCents, requiredCents, minimumBalanceCents = 0 }) {
  const balance = Number(balanceCents);
  const required = Number(requiredCents);
  const minimum = Number(minimumBalanceCents);
  if (![balance, required, minimum].every(Number.isSafeInteger)) throw new TypeError("balance values must be safe integers");
  if (required < 0) throw new RangeError("requiredCents must be non-negative");
  const projectedBalanceCents = balance - required;
  const allowed = projectedBalanceCents >= minimum;
  return {
    allowed,
    state: allowed ? "allowed" : "insufficient_balance",
    balanceCents: balance,
    requiredCents: required,
    projectedBalanceCents,
  };
}

function isDoneMessage(body) {
  const normalized = String(body || "").replace(/[\u200e\u200f]/g, "").trim().replace(/\s+/g, " ");
  return new Set(["تم", "تم.", "تم!", "تم جاهز", "تم جاهز الآن"]).has(normalized);
}

function buildIdempotencyKey({ orderId, captainId, sourceMessageId = "" }) {
  const order = Number(orderId);
  const captain = Number(captainId);
  const source = String(sourceMessageId || "").trim();
  if (!Number.isSafeInteger(order) || order <= 0) throw new RangeError("orderId must be a positive integer");
  if (!Number.isSafeInteger(captain) || captain <= 0) throw new RangeError("captainId must be a positive integer");
  return `INSUFFICIENT-HOME-${order}-CAPTAIN-${captain}${source ? `-SOURCE-${source}` : ""}`;
}

module.exports = {
  CAPTAIN_WALLET_RESERVE_CENTS,
  CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS,
  COMPANY_COMMISSION_BPS,
  PRODUCER_COMMISSION_BPS,
  TOTAL_COMMISSION_BPS,
  buildIdempotencyKey,
  captainWithdrawalEligibility,
  captainWalletSpendability,
  evaluateBalance,
  isDoneMessage,
  requiredCommissionCents,
};
