const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

const source = fs.readFileSync('./server.js', 'utf8');
const start = source.indexOf('function handleAdminDirectWalletDebit(req, res)');
const end = source.indexOf('function buildCaptainCommissionWithdrawalPreview(', start);
assert.ok(start > 0 && end > start, 'manual debit handler found');
const sliced = source.slice(start, end);

function makeDb(initialBalance, existingLedger = null) {
  let balance = initialBalance;
  const ledger = [];
  return {
    get balance() { return balance; },
    ledger,
    prepare(sql) {
      if (sql.includes("FROM users WHERE id=? AND role='captain'")) {
        return { get: () => ({ id: 7, phone: 'fixture-phone', name: 'fixture-captain', wallet_cents: balance, active: 1, role: 'captain', account_status: 'active', is_bot: 0 }) };
      }
      if (sql.includes('FROM wallet_ledger WHERE idempotency_key=?')) {
        return { get: () => existingLedger };
      }
      if (sql.startsWith('UPDATE users SET wallet_cents=?')) {
        return { run: (next, stamp, id, expected) => {
          assert.equal(id, 7);
          if (expected !== balance) return { changes: 0 };
          balance = next;
          return { changes: 1 };
        } };
      }
      if (sql.startsWith('INSERT INTO wallet_ledger')) {
        return { run: (userId, type, amount, after, reference, note, createdAt, details, key) => {
          ledger.push({ userId, type, amount, after, reference, note, createdAt, details: JSON.parse(details), key });
          return { lastInsertRowid: ledger.length };
        } };
      }
      throw new Error('unexpected SQL in fixture: ' + sql);
    },
    transaction(fn) { return () => fn(); },
  };
}

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function call(db, amount, idempotencyKey = 'fixture-key-1234567890') {
  const context = {
    db,
    money: (cents) => (cents / 100).toFixed(2),
    crypto,
    now: () => '2026-12-08T00:00:00.000Z',
    audit: () => {},
    notifyOperations: async () => {},
    console: { warn() {}, log() {} },
  };
  vm.runInNewContext(sliced + '\nthis.run = handleAdminDirectWalletDebit;', context);
  const res = makeRes();
  context.run({ params: { id: 7 }, body: { amount, reason: 'خصم يدوي بقرار المالك', idempotencyKey } }, res);
  return res;
}

// 1) A balance below 5.00 JOD can now be debited by the owner.
const low = makeDb(400);
const lowRes = call(low, 3);
assert.equal(lowRes.statusCode, 201, '3.00 JOD debit from 4.00 JOD must succeed');
assert.equal(lowRes.body.balance, '1.00');
assert.equal(low.balance, 100);
assert.equal(low.ledger.length, 1);
assert.equal(low.ledger[0].type, 'admin_debit');
assert.equal(low.ledger[0].amount, -300);
assert.equal(low.ledger[0].after, 100);

// 2) The debit may consume the full balance, including the former 5.00 JOD reserve.
const full = makeDb(400);
const fullRes = call(full, 4);
assert.equal(fullRes.statusCode, 201, 'debiting the full 4.00 JOD must succeed');
assert.equal(fullRes.body.balance, '0.00');
assert.equal(full.balance, 0);

// 3) A debit above the available balance is rejected without mutation.
const over = makeDb(400);
const overRes = call(over, 4.01);
assert.equal(overRes.statusCode, 409);
assert.equal(overRes.body.code, 'DEBIT_EXCEEDS_BALANCE');
assert.equal(over.balance, 400);
assert.equal(over.ledger.length, 0);

// 4) Idempotency returns the original result and never debits twice.
const existing = { id: 9, user_id: 7, amount_cents: -300, balance_after_cents: 100, reference: 'ADMIN-DEBIT-FIXTURE' };
const replay = makeDb(400, existing);
const replayRes = call(replay, 3);
assert.equal(replayRes.statusCode, 200);
assert.equal(replayRes.body.alreadyApplied, true);
assert.equal(replayRes.body.balance, '1.00');
assert.equal(replay.balance, 400);
assert.equal(replay.ledger.length, 0);

console.log('owner manual debit full-balance policy verified');
