"use strict";

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const UNCONFIRMED_OPEN_ORDER_ARCHIVE_AFTER_MS = THREE_HOURS_MS;
const UNCONFIRMED_OPEN_ORDER_ARCHIVE_INTERVAL_MS = THREE_HOURS_MS;
const MAX_ORDERS_PER_SWEEP = 1000;
const ARCHIVE_REASON = "أرشفة دورية للطلب المفتوح غير المؤكد الأقدم من 3 ساعات";

const ELIGIBLE_ORDERS_SQL = `
  SELECT o.id,o.order_no,o.source_message_id,o.settlement_state
  FROM orders o
  WHERE o.group_id=?
    AND o.status='open'
    AND COALESCE(o.archive_state,'active')='active'
    AND o.captain_user_id IS NULL
    AND o.pending_captain_user_id IS NULL
    AND COALESCE(TRIM(o.pending_message_id),'')=''
    AND o.pending_at IS NULL
    AND COALESCE(TRIM(o.accepted_message_id),'')=''
    AND o.accepted_at IS NULL
    AND COALESCE(TRIM(o.confirmed_by_phone),'')=''
    AND COALESCE(o.settlement_state,'pending') NOT IN ('settled','applied','reversed','cancelled')
    AND julianday(o.created_at)<=julianday(?)
    AND NOT EXISTS (
      SELECT 1 FROM order_candidates c
      WHERE c.group_id=o.group_id
        AND (c.source_message_id=o.source_message_id OR c.final_order_id=o.id)
        AND COALESCE(c.archive_state,'active')='active'
        AND c.status IN ('candidate','pending','finalized')
    )
    AND NOT EXISTS (
      SELECT 1
      FROM order_candidate_acceptances a
      JOIN order_candidates c ON c.id=a.candidate_id
      WHERE c.group_id=o.group_id
        AND (c.source_message_id=o.source_message_id OR c.final_order_id=o.id)
        AND a.status IN ('pending','selected')
    )
    AND NOT EXISTS (SELECT 1 FROM order_settlements s WHERE s.order_id=o.id)
    AND NOT EXISTS (SELECT 1 FROM wallet_ledger l WHERE l.order_id=o.id)
    AND NOT EXISTS (
      SELECT 1 FROM order_confirmation_deliveries d
      WHERE d.order_id=o.id AND d.status IN ('pending','failed')
    )
  ORDER BY o.id ASC
  LIMIT ?
`;

function toEpochMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return Date.parse(String(value));
}

function createUnconfirmedOpenOrderArchiveSweep({
  db,
  getGroupId,
  isConfiguredGroup,
  audit = () => {},
  now = () => Date.now(),
  ageMs = UNCONFIRMED_OPEN_ORDER_ARCHIVE_AFTER_MS,
  batchLimit = MAX_ORDERS_PER_SWEEP,
} = {}) {
  if (!db || typeof db.prepare !== "function" || typeof db.transaction !== "function") {
    throw new TypeError("A SQLite-compatible database is required");
  }
  if (typeof getGroupId !== "function" || typeof isConfiguredGroup !== "function") {
    throw new TypeError("Configured-group accessors are required");
  }
  if (!Number.isFinite(Number(ageMs)) || Number(ageMs) < 0) {
    throw new TypeError("A non-negative archive age is required");
  }
  const limit = Number.isFinite(Number(batchLimit))
    ? Math.max(1, Math.min(MAX_ORDERS_PER_SWEEP, Math.floor(Number(batchLimit))))
    : MAX_ORDERS_PER_SWEEP;
  const selectEligible = db.prepare(ELIGIBLE_ORDERS_SQL);
  const archiveOrder = db.prepare(`
    UPDATE orders
    SET archive_state='archived',archived_at=?,archive_reason=?,updated_at=?
    WHERE id=? AND group_id=? AND status='open'
      AND COALESCE(archive_state,'active')='active'
      AND captain_user_id IS NULL AND pending_captain_user_id IS NULL
      AND COALESCE(TRIM(pending_message_id),'')='' AND pending_at IS NULL
      AND COALESCE(TRIM(accepted_message_id),'')='' AND accepted_at IS NULL
      AND COALESCE(TRIM(confirmed_by_phone),'')=''
      AND COALESCE(settlement_state,'pending') NOT IN ('settled','applied','reversed','cancelled')
      AND julianday(created_at)<=julianday(?)
  `);
  let sweepRunning = false;

  return function archiveUnconfirmedOpenOrders() {
    if (sweepRunning) {
      return { archivedOrders: 0, skipped: true, reason: "sweep_already_running", financialMutation: false };
    }
    sweepRunning = true;
    try {
      const groupId = String(getGroupId() || "").trim();
      if (!groupId || !isConfiguredGroup(groupId)) {
        return { archivedOrders: 0, skipped: true, reason: "official_group_unavailable", financialMutation: false };
      }
      const currentMs = toEpochMs(now());
      if (!Number.isFinite(currentMs)) throw new TypeError("Archive clock returned an invalid timestamp");
      const archivedAt = new Date(currentMs).toISOString();
      const cutoff = new Date(currentMs - Number(ageMs)).toISOString();
      let archivedOrders = 0;
      const archiveBatch = db.transaction(() => {
        const rows = selectEligible.all(groupId, cutoff, limit);
        for (const row of rows) {
          const changed = archiveOrder.run(archivedAt, ARCHIVE_REASON, archivedAt, row.id, groupId, cutoff);
          if (changed.changes !== 1) continue;
          archivedOrders += 1;
          audit("order.archived", "order", row.id, {
            orderNo: row.order_no,
            sourceMessageId: row.source_message_id,
            reason: ARCHIVE_REASON,
            scope: "scheduled_unconfirmed_open_order_archive",
            cutoff,
            settlementState: row.settlement_state,
            financialMutation: false,
            messageMutation: false,
          });
        }
      });
      archiveBatch.immediate();
      return {
        archivedOrders,
        cutoff,
        archivedAt,
        groupScoped: true,
        financialMutation: false,
        messageMutation: false,
      };
    } finally {
      sweepRunning = false;
    }
  };
}

function scheduleUnconfirmedOpenOrderArchiveSweep({
  sweep,
  setIntervalFn = setInterval,
  logger = console,
} = {}) {
  if (typeof sweep !== "function") throw new TypeError("An archive sweep function is required");
  if (typeof setIntervalFn !== "function") throw new TypeError("A setInterval-compatible scheduler is required");
  const timer = setIntervalFn(() => {
    try {
      const result = sweep();
      if (Number(result?.archivedOrders || 0) > 0) {
        logger.log?.(`[UnconfirmedOrderArchive] archivedOrders=${result.archivedOrders} cutoff=${result.cutoff} financialMutation=false messageMutation=false`);
      }
    } catch (error) {
      logger.error?.("[UnconfirmedOrderArchive] sweep failed:", error?.message || String(error));
    }
  }, UNCONFIRMED_OPEN_ORDER_ARCHIVE_INTERVAL_MS);
  timer?.unref?.();
  return timer;
}

module.exports = {
  UNCONFIRMED_OPEN_ORDER_ARCHIVE_AFTER_MS,
  UNCONFIRMED_OPEN_ORDER_ARCHIVE_INTERVAL_MS,
  createUnconfirmedOpenOrderArchiveSweep,
  scheduleUnconfirmedOpenOrderArchiveSweep,
};
