const fs = require('fs');
const server = fs.readFileSync('server.js', 'utf8');
const admin = fs.readFileSync('public/admin-v26.html', 'utf8');

function must(pattern, message) {
  if (!pattern.test(server)) throw new Error(message);
}

must(/app\.post\("\/api\/admin\/free-cards", requireAdmin/, 'owner-only free-card issue route missing');
must(/card_scope='free'/, 'free-card scope guard missing');
must(/assigned_captain_id\)\s+VALUES|assigned_captain_id,issue_idempotency_key/, 'free card must be unassigned');
must(/app\.post\("\/api\/admin\/free-cards\/:id\/send-text", requireAdmin/, 'free-card delivery route missing');
must(/app\.get\(.*free-cards.*code.*requireOwnerAdmin/, 'owner-only free-card code view route missing');
must(/topup_card\.free_code_viewed/, 'free-card code viewing must be audited');
must(/getCaptainOfficialGroupMembership\(phone\)/, 'free-card delivery must verify official-group membership');
must(/getCaptainOfficialGroupMembership\(captain\.phone\)/, 'free-card redemption must verify official-group membership');
must(/card\.card_scope !== "free" && Number\(card\.assigned_captain_id\)/, 'free-card redemption must not be captain-bound');
must(/UPDATE topup_cards SET status='redeemed'.*redemption_idempotency_key/, 'redemption must atomically claim the card');
must(/INSERT INTO wallet_ledger\([^\n]+idempotency_key\)/, 'redemption must write an idempotent wallet ledger entry');
if (!admin.includes('بطاقة شحن حُرّة') || !admin.includes('/api/admin/free-cards')) throw new Error('V26 free-card panel missing');
if (!admin.includes('data-free-card-send') || !admin.includes('إرسال لكابتن')) throw new Error('V26 free-card delivery control missing');
if (!admin.includes('data-free-card-code') || !admin.includes('عرض الكود') || !admin.includes('سجل بطاقات الشحن')) throw new Error('V26 free-card code history control missing');
if (!admin.includes('freeCardCodes') || !admin.includes('هذا كود الشحن') || !admin.includes('free-card-code-row')) throw new Error('V26 free-card code must persist in the panel with highlighted styling');
if (!admin.includes('state.freeCardCodes[String(card.id)]') || !admin.includes('باللون الأصفر')) throw new Error('V26 free-card issue must save returned code into the panel');
console.log('free top-up card guardrails verified');
