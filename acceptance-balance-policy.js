'use strict';

// This module changes acceptance bookkeeping only. It never changes wallets,
// settlements, source messages, account state or group membership.
function rejectAcceptanceForBalance(db, { groupId, candidateId, captainId, messageId,
  balanceCents, requiredCents, minimumBalanceCents, stamp, idsEqual, acceptanceMode = 'quoted' }) {
  if (!groupId || !messageId || !Number.isSafeInteger(candidateId) || candidateId <= 0 ||
      !Number.isSafeInteger(captainId) || captainId <= 0 || typeof idsEqual !== 'function' ||
      ![balanceCents, requiredCents, minimumBalanceCents].every(Number.isSafeInteger) || requiredCents < 0) {
    return { state: 'invalid', financialMutation: false };
  }
  if (balanceCents - requiredCents >= minimumBalanceCents) return { state: 'sufficient_balance', financialMutation: false };
  return db.transaction(() => {
    const candidate = db.prepare('SELECT * FROM order_candidates WHERE id=? AND group_id=?').get(candidateId, groupId);
    if (!candidate || !['candidate', 'pending'].includes(candidate.status) || candidate.final_order_id ||
        idsEqual(candidate.source_message_id, messageId)) return { state: 'protected', financialMutation: false };
    const settledSource = db.prepare("SELECT id FROM orders WHERE source_message_id=? AND status IN ('accepted','completed') LIMIT 1").get(candidate.source_message_id);
    if (settledSource) return { state: 'protected', financialMutation: false };
    const rows = db.prepare('SELECT * FROM order_candidate_acceptances WHERE candidate_id=? ORDER BY id').all(candidateId);
    const existing = rows.find((row) => idsEqual(row.acceptance_message_id, messageId));
    if (existing && Number(existing.captain_user_id) !== captainId) return { state: 'identity_mismatch', financialMutation: false };
    if (existing && !['pending', 'selected', 'rejected'].includes(existing.status)) return { state: 'protected', financialMutation: false };
    if (existing) {
      db.prepare("UPDATE order_candidate_acceptances SET status='rejected',updated_at=? WHERE id=? AND status IN ('pending','selected')").run(stamp, existing.id);
    } else {
      db.prepare("INSERT OR IGNORE INTO order_candidate_acceptances(candidate_id,captain_user_id,acceptance_message_id,acceptance_mode,status,created_at,updated_at) VALUES(?,?,?,?,'rejected',?,?)")
        .run(candidateId, captainId, messageId, acceptanceMode === 'unquoted' ? 'unquoted' : 'quoted', stamp, stamp);
    }
    // Never replace another captain's valid pending selection while cleaning up.
    if (!candidate.pending_message_id || idsEqual(candidate.pending_message_id, messageId)) {
      const next = db.prepare("SELECT * FROM order_candidate_acceptances WHERE candidate_id=? AND status IN ('pending','selected') ORDER BY id LIMIT 1").get(candidateId);
      if (next) {
        db.prepare("UPDATE order_candidates SET status='pending',pending_captain_user_id=?,pending_message_id=?,pending_at=?,lifecycle_stage='acceptance_pending',lifecycle_blocker='awaiting_authorized_thumb',lifecycle_updated_at=?,updated_at=? WHERE id=? AND status IN ('candidate','pending') AND final_order_id IS NULL")
          .run(next.captain_user_id, next.acceptance_message_id, next.created_at, stamp, stamp, candidateId);
      } else {
        db.prepare("UPDATE order_candidates SET status='candidate',pending_captain_user_id=NULL,pending_message_id=NULL,pending_at=NULL,lifecycle_stage='candidate_reopened',lifecycle_blocker=NULL,lifecycle_updated_at=?,updated_at=? WHERE id=? AND status IN ('candidate','pending') AND final_order_id IS NULL")
          .run(stamp, stamp, candidateId);
      }
    }
    return { state: 'rejected', duplicate: existing?.status === 'rejected', candidate: db.prepare('SELECT * FROM order_candidates WHERE id=?').get(candidateId), financialMutation: false };
  })();
}

// Owner-approved format 2026-12-10 (final): captain link, Orange Money number, account name.
const WALLET_TOPUP_INSTRUCTIONS = [
  'https://alwatan-vip-frankfurt-dvlp.onrender.com/captain?mode=login',
  'Orange Money 0775200256',
  '🌹عمر الشرمان 🌹',
].join('\n');

function insufficientAcceptanceNotice({ publicTripNo, balanceCents, requiredCents, minimumBalanceCents, deletionStatus, walletInstructions = WALLET_TOPUP_INSTRUCTIONS }) {
  if (![balanceCents, requiredCents, minimumBalanceCents].every(Number.isSafeInteger)) throw new TypeError('notice amounts must be integer cents');
  const money = (value) => (value / 100).toFixed(2);
  const availableCents = Math.max(0, balanceCents - minimumBalanceCents);
  return [
    `رُفض ردك «تم» على الطلب رقم ${String(publicTripNo || 'غير محدد')} لعدم كفاية الرصيد.`,
    `عمولة الطلب المطلوبة: ${money(requiredCents)} د.أ.`,
    `رصيدك الحالي: ${money(balanceCents)} د.أ.`,
    `الرصيد المتاح للعمولة: ${money(availableCents)} د.أ.`,
    deletionStatus === 'deleted' ? 'تم حذف رسالة «تم» الخاصة بهذا الطلب فقط.' : 'لم يتأكد حذف رسالة «تم»، لكنها مرفوضة داخل النظام ولا تثبّت الطلب.',
    'الطلب يبقى متاحًا لكابتن آخر. لم تُخصم منك عمولة لهذا القبول.',
    `للشحن عبر المحفظة: ${String(walletInstructions || WALLET_TOPUP_INSTRUCTIONS)}`,
  ].join('\n');
}

module.exports = { rejectAcceptanceForBalance, insufficientAcceptanceNotice, WALLET_TOPUP_INSTRUCTIONS };
