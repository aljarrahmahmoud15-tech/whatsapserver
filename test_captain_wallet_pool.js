const assert = require('node:assert/strict');
const fs = require('node:fs');
const { captainWalletSpendability } = require('./insufficient-balance-cleanup');

const server = fs.readFileSync('./server.js', 'utf8');
const admin = fs.readFileSync('./admin.html', 'utf8');

assert.match(server, /CREATE TABLE IF NOT EXISTS captain_wallet_pool_operations/);
assert.match(server, /app\.post\("\/api\/admin\/captain-wallet-pool\/preview", requireBotWalletOwner/);
assert.match(server, /app\.post\("\/api\/admin\/captain-wallet-pool\/execute", requireBotWalletOwner/);
assert.match(server, /CAPTAIN_WALLET_POOL_PREVIEW_STALE/);
assert.match(server, /db\.transaction\(\(\) => \{/);
assert.match(server, /captain_pool_distribution/);
assert.match(server, /captain_pool_withdrawal/);
assert.match(server, /captain\.wallet_pool\.\$\{operation\}\.applied/);
assert.match(admin, /id="captainWalletPoolCard"/);
assert.match(admin, /previewCaptainWalletPool\('distribute'\)/);
assert.match(admin, /previewCaptainWalletPool\('withdraw'\)/);
assert.match(admin, /APPLY_CAPTAIN_WALLET_POOL/);

function allocations(rows, requestedCents, operation) {
  const base = Math.floor(requestedCents / rows.length);
  const remainder = requestedCents % rows.length;
  return rows.map((row, index) => {
    const equalShare = base + (index < remainder ? 1 : 0);
    const before = row.balanceCents;
    const spendability = captainWalletSpendability(before);
    const amountCents = operation === 'withdraw' ? Math.min(spendability.spendableCents, equalShare) : equalShare;
    const after = before + (operation === 'withdraw' ? -amountCents : amountCents);
    return { id: row.id, before, reserveCents: spendability.reserveCents, spendableCents: spendability.spendableCents, amountCents, after, spendableAfterCents: captainWalletSpendability(after).spendableCents };
  });
}

const distribute = allocations([
  { id: 1, balanceCents: 100 },
  { id: 2, balanceCents: 100 },
  { id: 3, balanceCents: 100 },
], 100, 'distribute');
assert.deepEqual(distribute.map((row) => row.amountCents), [34, 33, 33], 'distribution must split cents deterministically');
assert.equal(distribute.reduce((sum, row) => sum + row.amountCents, 0), 100);

const withdraw = allocations([
  { id: 1, balanceCents: 25 },
  { id: 2, balanceCents: 10000 },
], 10000, 'withdraw');
assert.deepEqual(withdraw.map((row) => row.amountCents), [0, 5000], 'withdraw must leave sub-reserve balances untouched');
assert.deepEqual(withdraw.map((row) => row.reserveCents), [25, 100], 'all positive cents are reserved below one JOD');
assert.ok(withdraw.every((row) => row.before < 100 ? row.after === row.before : row.after >= 100), 'withdraw must preserve the reserve at and above one JOD');
assert.equal(withdraw.reduce((sum, row) => sum + row.amountCents, 0), 5000);

const boundaries = [99, 100, 101].map((balanceCents) => captainWalletSpendability(balanceCents));
assert.deepEqual(boundaries.map((row) => [row.reserveCents, row.spendableCents]), [[99, 0], [100, 0], [100, 1]], 'sub-dinar, exact-dinar, and above-dinar boundaries must be explicit');
assert.match(server, /captainWalletSpendability\(balanceBeforeCents, captainWalletMinimumBalanceCents\(\)\)/);
assert.match(server, /spendableBeforeCents/);
assert.match(server, /spendableAfterCents/);

const executeStart = server.indexOf('app.post("/api/admin/captain-wallet-pool/execute"');
const executeEnd = server.indexOf('app.get("/api/staff/company-wallet"', executeStart);
const executeBlock = server.slice(executeStart, executeEnd);
assert.equal(/sendBotText|sendMessage|sendCaptainStatusText/.test(executeBlock), false, 'wallet pool must not send WhatsApp messages');
assert.match(executeBlock, /expectedEligibleHash/);
assert.match(executeBlock, /confirmation !== CAPTAIN_WALLET_POOL_CONFIRMATION/);

console.log('captain wallet pool regression: PASS');
