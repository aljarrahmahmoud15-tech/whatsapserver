const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('./server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');

// --- manual debit -----------------------------------------------------------------
assert.match(server, /function handleAdminDirectWalletDebit\(req, res\)/, 'V26 has an owner-only manual debit handler');
assert.match(server, /app\.post\("\/api\/admin\/captains\/:id\/direct-debit", requireOwnerAdmin, adminMutationLimiter, handleAdminDirectWalletDebit\)/, 'the debit route is owner-only and rate limited');
const debitStart = server.indexOf('function handleAdminDirectWalletDebit(req, res)');
const debitEnd = server.indexOf('function buildCaptainCommissionWithdrawalPreview(', debitStart);
assert.ok(debitStart > 0 && debitEnd > debitStart, 'the manual debit handler has a bounded source range');
const debit = server.slice(debitStart, debitEnd);
assert.ok(debit.includes('amountCents > currentBalance'), 'the manual debit is capped at the current wallet balance');
assert.ok(debit.includes('DEBIT_EXCEEDS_BALANCE'), 'a debit above the balance is rejected explicitly');
assert.ok(debit.includes('const nextBalance = currentBalance - amountCents;'), 'the debit subtracts only from the available balance');
assert.equal(debit.includes('captainWithdrawalEligibility'), false, 'the manual debit does not apply the 5.00 JOD withdrawal floor');
assert.equal(debit.includes('WITHDRAWAL_MINIMUM_BALANCE_NOT_MET'), false, 'a captain below 5.00 JOD remains eligible for an owner manual debit');
assert.equal(debit.includes('WITHDRAWAL_EXCEEDS_FIXED_FIVE_JOD'), false, 'the manual debit has no fixed 5.00 JOD reserve');
assert.ok(server.includes('"admin_debit"'), 'the debit is written to the wallet ledger');
assert.ok(server.includes('captain.wallet.debited_direct'), 'the debit is audited and notified');
assert.ok(server.includes('balanceBeforeCents: currentBalance'), 'the ledger records the balance before the debit');
assert.ok(server.includes('WHERE id=? AND role=\'captain\' AND is_bot=0 AND wallet_cents=?'), 'the balance update is compare-and-set so concurrent changes cannot be overwritten');

// --- per-captain removal of captains outside the official group --------------------
assert.match(server, /app\.post\("\/api\/admin\/captains\/:id\/remove-outside-group", requireOwnerAdmin, adminMutationLimiter/, 'the per-captain removal route is owner-only');
const singleStart = server.indexOf('app.post("/api/admin/captains/:id/remove-outside-group"');
const singleEnd = server.indexOf('// Owner decision 2026-11-24 12:38 +03:', singleStart);
assert.ok(singleStart > 0 && singleEnd > singleStart, 'the per-captain removal block exists');
const single = server.slice(singleStart, singleEnd);
for (const required of [
  'OUTSIDE_GROUP_CAPTAIN_REMOVAL_CONFIRMATION',
  'req.body?.execute !== true',
  'await db.backup(',
  'if (!plan.trust.trusted)',
  'CAPTAIN_INSIDE_OFFICIAL_GROUP',
  'deleteOutsideGroupCaptainRow(',
  'unlinkOutsideGroupCaptainRow(',
  'ownersOnly: true',
]) assert.ok(single.includes(required), `per-captain removal must keep ${required}`);
assert.equal(single.includes('DELETE FROM users'), false, 'the per-captain route reuses the single guarded deletion helper');
assert.equal(single.includes('DELETE FROM wallet_ledger'), false, 'per-captain removal never touches money rows');

assert.ok(server.includes('ids: {\n      delete: plan.buckets.delete.map((item) => item.id),'), 'the preview exposes the full membership buckets for the panel');

// --- panel wiring -----------------------------------------------------------------
assert.ok(page.includes('data-safe-action="debit">خصم يدوي</button>'), 'every captain card has a manual debit button');
assert.ok(page.includes('data-safe-action="outside-remove"'), 'every captain card has an outside-group delete button');
assert.ok(page.includes("title='خصم يدوي من محفظة الكابتن'") || page.includes('title="خصم يدوي من محفظة الكابتن"'), 'the debit modal exists');
assert.ok(page.includes("'/direct-debit'"), 'the panel calls the debit route');
assert.ok(page.includes("'/remove-outside-group'"), 'the panel calls the per-captain removal route');
assert.ok(page.includes("confirmation:'REMOVE_CAPTAINS_OUTSIDE_OFFICIAL_GROUP'"), 'the panel sends the explicit owner confirmation token');
assert.ok(page.includes('/api/admin/captains/outside-group-preview'), 'the panel reads live group membership before enabling the delete button');
assert.ok(page.includes('function outsideGroupBucket(id)'), 'membership is resolved per captain card');
assert.ok(page.includes("id=\"outsideGroupRefresh\""), 'the owner can refresh group membership from the captains screen');
assert.ok(page.includes('ogOutside?"":" disabled"'), 'the delete button stays disabled unless the captain is outside the official group');

console.log('V26 manual debit and outside-group captain buttons verified');
