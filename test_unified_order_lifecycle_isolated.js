const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { calculateSettlement, settlementLedgerNotes } = require("./finance");
const { CAPTAIN_WALLET_RESERVE_CENTS, evaluateBalance } = require("./insufficient-balance-cleanup");
const { isBotGeneratedMessage } = require("./message_guardrails");

const source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const helperStart = source.indexOf("function createOrderRecord(");
const helperEnd = source.indexOf("function brandedMessage(", helperStart);
const messageHelperStart = source.indexOf("function serializedMessageId(");
const messageHelperEnd = source.indexOf("function orderTraceKey(", messageHelperStart);
const reactionEvidenceStart = source.indexOf("function reactionEvidenceSenderKey(");
const reactionEvidenceEnd = source.indexOf("function isConnectedBotReactionIdentity(", reactionEvidenceStart);
// The reaction handler now resolves targets through two new local helpers, so the
// extracted slice must contain them or the handler throws ReferenceError.
const resolutionStart = source.indexOf("function buildSettledOrderAcceptanceTarget(");
const resolutionEnd = source.indexOf("function reactionEvidenceSenderKey(", resolutionStart);
const incomingStart = source.indexOf("async function handleIncomingMessage(");
const incomingEnd = source.indexOf("function reactionId(", incomingStart);
const reactionStart = source.indexOf("async function handleMessageReaction(");
const reactionEnd = source.indexOf("async function reconcileStoredThumbReaction(", reactionStart);
const settleStart = source.indexOf("function settlePendingOrder(");
const settleEnd = source.indexOf("function settleHistoricalConfirmedOrder(", settleStart);
const reverseStart = source.indexOf("function cancelOrderForReactionRemoval(");
const reverseEnd = source.indexOf("function cancelPendingOrderForProducerReaction(", reverseStart);
const cancelStart = source.indexOf("function cancelPendingOrderForProducerReaction(");
const cancelEnd = source.indexOf("async function hasVisibleThumbReaction(", cancelStart);
const equivalentStart = source.indexOf("function findEquivalentCandidate(");
const equivalentEnd = source.indexOf("function orderTraceKey(", equivalentStart);
const walletMinimumStart = source.indexOf("function captainWalletMinimumBalanceCents(");
const walletMinimumEnd = source.indexOf("\nfunction captainWalletBalanceDetails", walletMinimumStart);
assert(helperStart >= 0 && helperEnd > helperStart);
assert(messageHelperStart >= 0 && messageHelperEnd > messageHelperStart);
assert(reactionEvidenceStart >= 0 && reactionEvidenceEnd > reactionEvidenceStart);
assert(walletMinimumStart >= 0 && walletMinimumEnd > walletMinimumStart);
assert(resolutionStart >= 0 && resolutionEnd > resolutionStart);
assert(incomingStart >= 0 && incomingEnd > incomingStart);
assert(reactionStart >= 0 && reactionEnd > reactionStart);
assert(settleStart >= 0 && settleEnd > settleStart);
assert(reverseStart >= 0 && reverseEnd > reverseStart);
assert(cancelStart >= 0 && cancelEnd > cancelStart);
assert(equivalentStart >= 0 && equivalentEnd > equivalentStart);

const GROUP = "test-group@g.us";
const PRODUCER = "962771111111";
const EXECUTOR = "962772222222";
const BOT = "962771111111";
const users = {
  producer: { id: 2, phone: PRODUCER, name: "المنتج", role: "captain", wallet_cents: 0, active: 1, account_status: "active", is_bot: 0 },
  executor: { id: 3, phone: EXECUTOR, name: "المنفذ", role: "captain", wallet_cents: 5000, active: 1, account_status: "active", is_bot: 0 },
  company: { id: 1, phone: "system-company", name: "وصلني الآن", role: "company", wallet_cents: 0, active: 1, account_status: "active", is_bot: 0 },
};

const state = {
  candidate: null,
  acceptance: null,
  order: null,
  settlement: null,
  archivedOrder: null,
  ledgers: [],
  reactionEvidence: [],
  messages: new Set(),
  confirmations: [],
  cancellations: [],
  captainNotifications: [],
  reactionSender: PRODUCER,
  lifecycle: [],
};

function reset({ archived = false, executorBalance = 5000 } = {}) {
  state.candidate = null;
  state.acceptance = null;
  state.order = null;
  state.settlement = null;
  state.archivedOrder = archived ? { id: 77, order_no: 77, source_message_id: "price-archived", group_id: GROUP, archive_state: "archived" } : null;
  state.ledgers = [];
  state.reactionEvidence = [];
  state.messages = new Set();
  state.confirmations = [];
  state.cancellations = [];
  state.captainNotifications = [];
  state.reactionSender = PRODUCER;
  state.lifecycle = [];
  users.producer.wallet_cents = 0;
  users.executor.wallet_cents = executorBalance;
  users.company.wallet_cents = 0;
}

function normalize(sql) { return sql.replace(/\s+/g, " ").trim(); }
function userById(id) { return Object.values(users).find((user) => user.id === Number(id)) || null; }

const db = {
  transaction(fn) { return () => fn(); },
  prepare(sql) {
    const query = normalize(sql);
    return {
      get(...args) {
        if (query.startsWith("SELECT * FROM order_candidates WHERE source_message_id=?")) return state.candidate && state.candidate.source_message_id === args[0] ? { ...state.candidate } : null;
        if (query.startsWith("SELECT * FROM orders WHERE source_message_id=?")) return state.archivedOrder && state.archivedOrder.source_message_id === args[0] ? { ...state.archivedOrder } : (state.order && state.order.source_message_id === args[0] ? { ...state.order } : null);
        if (query.startsWith("SELECT * FROM order_candidates WHERE group_id=? AND producer_user_id=?")) return null;
        if (query.startsWith("SELECT * FROM order_candidates WHERE id=?")) return state.candidate && state.candidate.id === Number(args[0]) ? { ...state.candidate } : null;
        if (query.startsWith("SELECT * FROM order_candidates WHERE group_id=? AND source_message_id=?")) return state.candidate && state.candidate.group_id === args[0] && state.candidate.source_message_id === args[1] && ["candidate", "pending"].includes(state.candidate.status) ? { ...state.candidate } : null;
        if (query.startsWith("SELECT * FROM orders WHERE group_id=? AND source_message_id=?")) {
          const order = state.archivedOrder || state.order;
          return order && order.group_id === args[0] && order.source_message_id === args[1] ? { ...order } : null;
        }
        if (query.startsWith("SELECT * FROM order_candidates WHERE group_id=? AND status='pending' AND pending_message_id=?")) return state.candidate && state.candidate.group_id === args[0] && state.candidate.status === "pending" && state.candidate.pending_message_id === args[1] ? { ...state.candidate } : null;
        if (query.startsWith("SELECT a.*,c.* FROM order_candidate_acceptances")) {
          return state.acceptance && state.candidate?.status === "pending" && state.acceptance.acceptance_message_id === args[1] && ["pending", "selected"].includes(state.acceptance.status)
            ? { ...state.acceptance, ...state.candidate }
            : null;
        }
        if (query.startsWith("SELECT * FROM order_candidate_acceptances WHERE candidate_id=? AND acceptance_message_id=?")) {
          return state.acceptance && state.acceptance.candidate_id === Number(args[0]) && state.acceptance.acceptance_message_id === args[1] && ["pending", "selected"].includes(state.acceptance.status) ? { ...state.acceptance } : null;
        }
        if (query.startsWith("SELECT * FROM order_candidate_acceptances WHERE candidate_id=? AND status='pending'")) {
          return state.acceptance && state.acceptance.candidate_id === Number(args[0]) && state.acceptance.status === "pending" ? { ...state.acceptance } : null;
        }
        if (query.startsWith("SELECT * FROM order_candidate_acceptances WHERE id=?")) return state.acceptance && state.acceptance.id === Number(args[0]) && ["pending", "selected"].includes(state.acceptance.status) ? { ...state.acceptance } : null;
        if (query.startsWith("SELECT id,order_no,archive_state FROM orders WHERE source_message_id=?")) return state.archivedOrder && state.archivedOrder.source_message_id === args[0] ? { ...state.archivedOrder } : null;
        if (query.startsWith("SELECT 1 FROM voice_booking_intakes WHERE candidate_id=? AND group_id=?")) return null;
        if (query.startsWith("SELECT * FROM orders WHERE id=?")) return state.order && state.order.id === Number(args[0]) ? { ...state.order } : null;
        if (query.startsWith("SELECT * FROM users WHERE id=?")) return userById(args[0]) ? { ...userById(args[0]) } : null;
        if (query.startsWith("SELECT whatsapp_lid FROM whatsapp_identities")) return null;
        if (query.startsWith("SELECT COALESCE(MAX(order_no),0)+1")) return { next: state.order ? state.order.order_no + 1 : 1 };
        if (query.startsWith("SELECT wallet_cents FROM users WHERE id=?")) return userById(args[0]) ? { wallet_cents: userById(args[0]).wallet_cents } : null;
        if (query.startsWith("SELECT id,status FROM order_settlements WHERE order_id=?")) return state.settlement ? { id: 1, status: state.settlement.status } : null;
        if (query.startsWith("SELECT * FROM order_settlements WHERE order_id=? AND status='applied'")) return state.settlement?.status === "applied" ? { company_cents: 60, producer_cents: 240, captain_fee_cents: 300, approval_reaction_user_id: state.settlement.approval_reaction_user_id, approval_method: state.settlement.approval_method, applied_at: state.settlement.applied_at, details_json: "{}" } : null;
        if (query.startsWith("SELECT id FROM notifications WHERE event=?")) return null;
        // The settled-order target lookup is answered as "no local settled evidence"
        // so these lifecycle tests keep resolving targets through the live fetch stub.
        if (query.startsWith("SELECT id,group_id,captain_user_id,producer_user_id,accepted_message_id")) return null;
        if (query.startsWith("SELECT id,price_cents,group_id,source_message_id FROM order_candidates WHERE id=?")) return state.candidate ? { id: state.candidate.id, price_cents: state.candidate.price_cents, group_id: state.candidate.group_id, source_message_id: state.candidate.source_message_id } : null;
        if (query.startsWith("SELECT c.id,c.price_cents,c.origin,c.destination,c.trip_time,c.order_kind,c.group_id")) return state.candidate ? { id: state.candidate.id, price_cents: state.candidate.price_cents, origin: state.candidate.origin, destination: state.candidate.destination, trip_time: state.candidate.trip_time, order_kind: state.candidate.order_kind, group_id: state.candidate.group_id, producer_name: users.producer?.name || "المنتج" } : null;
        if (query.startsWith("SELECT * FROM orders WHERE group_id=?")) return state.order && state.order.accepted_message_id === args[1] ? { ...state.order } : null;
        throw new Error(`Unexpected get query: ${query}`);
      },
      all(...args) {
        // The settled-order target lookup is answered as "no local settled evidence"
        // so these lifecycle tests keep resolving targets through the live fetch stub.
        if (query.startsWith("SELECT id,group_id,captain_user_id,producer_user_id,accepted_message_id")) return [];
        if (query.startsWith("SELECT * FROM reaction_evidence WHERE message_id=? AND emoji=? AND active=1")) {
          return state.reactionEvidence.filter((row) => row.message_id === args[0] && row.emoji === args[1] && row.active === 1).sort((a, b) => b.id - a.id).map((row) => ({ ...row }));
        }
        if (query.includes("FROM order_candidates") && state.candidate) return [{ ...state.candidate }];
        if (query.includes("FROM orders") && (state.order || state.archivedOrder)) return [{ ...(state.order || state.archivedOrder) }];
        return [];
      },
      run(...args) {
        if (query.startsWith("INSERT INTO reaction_evidence")) {
          const [messageId, groupId, emoji, senderKey, senderId, senderPhone, source, capturedAt] = args;
          const existing = state.reactionEvidence.find((row) => row.message_id === messageId && row.emoji === emoji && row.sender_key === senderKey);
          const row = { id: existing?.id || state.reactionEvidence.length + 1, message_id: messageId, group_id: groupId, emoji, sender_key: senderKey, sender_id: senderId, sender_phone: senderPhone, active: 1, source, captured_at: capturedAt };
          if (existing) Object.assign(existing, row); else state.reactionEvidence.push(row);
          return { changes: 1 };
        }
        if (query.startsWith("UPDATE reaction_evidence SET active=0")) {
          const [capturedAt, messageId, groupId, emoji, senderPhone] = args;
          let changes = 0;
          for (const row of state.reactionEvidence) {
            if (row.message_id === messageId && row.group_id === groupId && row.emoji === emoji && row.sender_phone === senderPhone && row.active === 1) {
              row.active = 0;
              row.captured_at = capturedAt;
              changes += 1;
            }
          }
          return { changes };
        }
        if (query.startsWith("INSERT OR IGNORE INTO messages")) {
          const id = String(args[0]);
          if (state.messages.has(id)) return { changes: 0 };
          state.messages.add(id);
          return { changes: 1 };
        }
        if (query.startsWith("INSERT INTO order_candidates")) {
          state.candidate = { id: 1, source_message_id: args[0], group_id: args[1], raw_text: args[2], price_cents: args[3], origin: args[4], destination: args[5], trip_time: args[6], order_kind: args[7], producer_user_id: args[8], status: "candidate", pending_captain_user_id: null, pending_message_id: null, lifecycle_stage: "candidate_created", lifecycle_blocker: null };
          return { changes: 1, lastInsertRowid: 1 };
        }
        if (query.startsWith("UPDATE order_candidates SET lifecycle_stage='candidate_created'")) { state.candidate.lifecycle_stage = "candidate_created"; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidates SET lifecycle_stage=?")) { state.candidate.lifecycle_stage = args[0]; state.candidate.lifecycle_blocker = args[1]; state.lifecycle.push({ stage: args[0], blocker: args[1] }); return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidates SET lifecycle_stage='acceptance_pending'")) { state.candidate.lifecycle_stage = "acceptance_pending"; state.candidate.lifecycle_blocker = "awaiting_authorized_thumb"; return { changes: 1 }; }
        if (query.startsWith("INSERT OR IGNORE INTO order_candidate_acceptances")) {
          if (state.acceptance) return { changes: 0 };
          state.acceptance = { id: 10, candidate_id: args[0], captain_user_id: args[1], acceptance_message_id: args[2], status: "pending" };
          return { changes: 1 };
        }
        if (query.startsWith("UPDATE order_candidates SET status='pending'")) { state.candidate.status = "pending"; state.candidate.pending_captain_user_id = args[0]; state.candidate.pending_message_id = args[1]; state.candidate.lifecycle_stage = "acceptance_pending"; state.candidate.lifecycle_blocker = "awaiting_authorized_thumb"; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidates SET lifecycle_stage='debt_limit'")) { state.candidate.lifecycle_stage = "debt_limit"; state.candidate.lifecycle_blocker = "debt_limit"; return { changes: 1 }; }
        if (query.startsWith("INSERT INTO orders")) { state.order = { id: 20, order_no: 1, source_message_id: state.candidate.source_message_id, group_id: GROUP, price_cents: state.candidate.price_cents, origin: state.candidate.origin, destination: state.candidate.destination, trip_time: state.candidate.trip_time, producer_user_id: users.producer.id, captain_user_id: users.executor.id, accepted_message_id: state.acceptance.acceptance_message_id, producer_name_snapshot: users.producer.name, captain_name_snapshot: users.executor.name, status: "accepted", settlement_state: "settled" }; return { changes: 1, lastInsertRowid: 20 }; }
        if (query.startsWith("INSERT OR IGNORE INTO order_settlements")) { if (state.settlement) return { changes: 0 }; state.settlement = { status: "pending", approval_reaction_user_id: args[9], approval_method: args[10], details_json: args[11] }; return { changes: 1 }; }
        if (query.startsWith("UPDATE users SET wallet_cents=wallet_cents+?")) { userById(args[2]).wallet_cents += Number(args[0]); return { changes: 1 }; }
        if (query.startsWith("UPDATE users SET wallet_cents=wallet_cents-?")) { userById(args[2]).wallet_cents -= Number(args[0]); return { changes: 1 }; }
        if (query.startsWith("INSERT INTO wallet_ledger")) { state.ledgers.push(args); return { changes: 1 }; }
        if (query.startsWith("UPDATE order_settlements SET status='applied'")) { state.settlement.status = "applied"; state.settlement.applied_at = args[0]; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_settlements SET status='reversed'")) { state.settlement.status = "reversed"; return { changes: 1 }; }
        if (query.startsWith("UPDATE orders SET status='cancelled',settlement_state='reversed'")) { state.order.status = "cancelled"; state.order.settlement_state = "reversed"; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidates SET pending_captain_user_id")) { state.candidate.pending_captain_user_id = args[0]; state.candidate.pending_message_id = args[1]; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidate_acceptances SET status='selected'")) { state.acceptance.status = "selected"; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidate_acceptances SET status='cancelled'")) { state.acceptance.status = "cancelled"; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidate_acceptances SET status='rejected'")) return { changes: 1 };
        if (query.startsWith("INSERT OR IGNORE INTO order_confirmation_deliveries")) return { changes: 1 };
        if (query.startsWith("UPDATE order_candidates SET status='finalized'")) { state.candidate.status = "finalized"; state.candidate.lifecycle_stage = "settled"; state.candidate.lifecycle_blocker = null; state.candidate.pending_message_id = null; return { changes: 1 }; }
        if (query.startsWith("UPDATE order_candidates SET status='cancelled'")) { state.candidate.status = "cancelled"; state.candidate.lifecycle_stage = "cancelled"; state.candidate.lifecycle_blocker = "producer_cancelled"; state.candidate.pending_message_id = null; return { changes: 1 }; }
        throw new Error(`Unexpected run query: ${query}`);
      },
    };
  },
};

function canonicalMessageId(id, sender) {
  return String(id).includes("@g.us") ? String(id) : `false_${GROUP}_${id}_${sender}@c.us`;
}
function message(id, body, sender, quoted = null) {
  const serializedId = canonicalMessageId(id, sender);
  return {
    from: GROUP,
    fromMe: false,
    body,
    type: "text",
    timestamp: 1,
    id: { _serialized: serializedId },
    author: `${sender}@c.us`,
    hasQuotedMsg: Boolean(quoted),
    getContact: async () => ({ number: sender, pushname: sender === PRODUCER ? "المنتج" : "المنفذ" }),
    getQuotedMessage: quoted ? async () => quoted : undefined,
  };
}

	const context = {
	  WHATSAPP_GROUP_ID: GROUP,
	  db,
	  withReactionMessageLock: async (_messageId, _kind, task) => task(),
	  assignCandidatePublicTripNo: () => {
	    if (state.candidate) state.candidate.public_trip_no = state.candidate.public_trip_no || 1;
	    return state.candidate?.public_trip_no || 1;
	  },
	  client: { async getMessageById(id) { const key = canonicalMessageId(id, EXECUTOR); return state.targets?.[id] || state.targets?.[key] || message(key, String(id).includes("done") ? "تم" : "رسالة أخرى", EXECUTOR, message("price-1", "السعر 20", PRODUCER)); } },
  isReady: true,
  withTimeout: async (value) => value,
  resolveReactionSenderPhone: async () => state.reactionSender,
  reactionSenderValues: () => [],
  resolveMessageSenderPhone: async (msg) => msg?.fromMe ? BOT : (msg?.__senderPhone || msg?.author?.split("@")[0] || (msg?.getContact ? (await msg.getContact()).number : "")),
  resolveGroupChatId: (msg) => msg?.from || GROUP,
  isConfiguredGroup: (groupId) => groupId === GROUP,
  isOfficialGroupTarget: (groupId) => groupId === GROUP,
  isQuotedOrderRecoveryCommand: () => false,
  isBotGeneratedMessage,
  isCaptainAcceptance: (body) => /^تم(?:$|[\s،,:؛.!؟؟\-–—])/u.test(String(body || "").trim()),
  isCaptainWalletKeywordRequest: (message) => Boolean(message) && /مح(?:فظ|فض)|شحن/u.test(String(message.body || message.caption || "")),
  isCaptainWalletReplyKeywordRequest: () => false,
  ORDER_MIN_SETTLEMENT_DEFAULT_CENTS: 500,
  ORDER_MIN_SETTLEMENT_ENFORCED_SETTING_KEY: "order_min_settlement_enforced",
  ORDER_MIN_SETTLEMENT_SETTING_KEY: "order_min_settlement_cents",
  ORDER_SETTLEMENT_EXEMPT_STATE: "exempt_below_min",
  CAPTAIN_RESERVE_LOCK_CENTS: 100,
  settlementExemption: (priceCents, orderKind) => ({ exempt: false, enforced: true, orderKind: String(orderKind || "normal"), minCents: 0, priceCents: Number(priceCents || 0), reason: "" }),
  isMentionEveryoneMessage: (message) => { const body = String(message?.body || ""); const lists = [message?.mentionedIds, message?._data?.mentionedJidList]; const t = lists.flatMap((x) => (Array.isArray(x) ? x : [])).map((id) => String(id?.id || id || "").trim().toLowerCase()); return t.some((id) => id === "all" || id === "0" || id === "status@broadcast") || /(?:^|\s)@\s?(?:الكل|كل|all)(?=$|[\s.!،,:؛])/i.test(body) },
  normalizeCustomerText: (value) => String(value || "").replace(/[إأآ]/g, "ا").replace(/[ًٌٍَُِّْـ]/g, "").replace(/\s+/g, " ").trim(),
  parseOrder: (body) => ({ isOrder: /^السعر\s*\d+/u.test(String(body || "")), price: 20, priceMin: 20, priceMax: 20, origin: null, destination: null, tripTime: null, orderKind: "normal" }),
  connectedBotPhone: () => BOT,
  phoneWithCountry: (value) => String(value || "").replace(/[^0-9]/g, "").replace(/^0/, "962"),
  isValidJordanPhone: (value) => /^9627\d{8}$/.test(String(value)),
  isBlockedPhone: () => false,
  isProtectedOwnerIdentity: (phone) => String(phone) === BOT,
  companyUser: () => ({ ...users.company }),
  botEmployeeUser: () => ({ ...users.company, is_bot: 1, role: "producer", phone: BOT }),
  ensureProducerUser: () => ({ ...users.producer }),
  ensureCaptainUser: (phone, name) => phone === EXECUTOR ? { ...users.executor, name: name || users.executor.name } : null,
  findActiveRegisteredUser: (phone) => Object.values(users).find((user) => user.phone === phone && user.active === 1 && user.account_status === "active") || null,
  findCaptainByPhone: (phone, { activeOnly = false } = {}) => Object.values(users).find((user) => user.role === "captain" && user.phone === phone && (!activeOnly || (user.active === 1 && user.account_status === "active"))) || null,
  isBotPhone: (phone) => String(phone) === BOT,
  isBotGeneratedMessage,
  cents: (value) => Math.round(Number(value) * 100),
  now: () => "2026-01-01T00:00:00.000Z",
  audit: () => {},
  notificationEnabled: () => false,
  settlementPolicyFromDetails: () => ({}),
  logOrderTrace: () => {},
  logSettlementCompleted: () => {},
  orderTraceKey: (value) => `trace:${String(value)}`,
  maskSettlementPhone: (value) => String(value || ""),
  directJordanPhoneFromWhatsappValue: (value) => String(value || "").replace(/@c\.us$/i, ""),
  findPersistedWhatsappPhone: () => null,
  money: (value) => (Number(value || 0) / 100).toFixed(2),
  calculateSettlement,
  evaluateBalance,
  settlementLedgerNotes,
  PRODUCER_RATE_BPS: 1200,
  SPECIAL_ORDER_RATE_BPS: 1500,
  SPECIAL_ORDER_PRODUCER_RATE_BPS: 1500,
  COMPANY_FROM_PRODUCER_RATE_BPS: 300,
  SPECIAL_ORDER_COMPANY_FROM_PRODUCER_RATE_BPS: 500,
  currentSettlementPolicy: () => ({ producerRateBps: 1200, companyRateBps: 300, totalRateBps: 1500, regularProducerRateBps: 1200, specialOrderProducerRateBps: 1200, companyFromProducerRateBps: 300, specialOrderCompanyFromProducerRateBps: 300 }),
  calculateConfiguredSettlement: (input = {}) => ({ ...calculateSettlement({ ...input, regularProducerRateBps: 1200, specialOrderProducerRateBps: 1200, companyFromProducerRateBps: 300, specialOrderCompanyFromProducerRateBps: 300 }), companyRateBps: 300 }),
  BOT_FINANCIAL_MODE: "company",
  CAPTAIN_MIN_BALANCE_CENTS: -300,
  CAPTAIN_WALLET_RESERVE_CENTS,
  serializedMessageId: (msg) => msg?.id?._serialized || msg?.id || null,
  reactionId: (value) => typeof value === "string" ? value : value?._serialized || value?.id || null,
  serializedWhatsappUserId: (value) => typeof value === "string" ? value : value?._serialized || value?.id || "",
  persistWhatsappIdentity: () => null,
  displayPhone: (phone) => String(phone || "غير معروف"),
  getQuotedMessageWithFallback: async (msg) => msg?.hasQuotedMsg && typeof msg.getQuotedMessage === "function" ? msg.getQuotedMessage() : (msg?.__quoted || msg?.quotedMsg || null),
  updateOrderCandidateLifecycle: () => ({ changes: 1 }),
  notifyOrderLifecycleBlocker: () => {},
  notificationEnabled: () => true,
  notifyOperations: () => Promise.resolve([]),
  notifyCaptainNegativeBalance: async () => {},
  notifyCaptainInsufficientAcceptanceBalance: async () => ({ status: "sent" }),
  notifyOfficialGroupInsufficientAcceptanceDeletionFailure: async () => ({ status: "sent" }),
  reopenOrderAfterInsufficientBalance: async () => ({ status: "not_reopened" }),
  deleteAcceptanceOnlyAfterGroupAlert: async () => ({
    correction: { status: "sent", card: true, messageId: "alert-1" },
    deletionStatus: "deleted",
    deletionResult: { ok: true },
  }),
  reactToCaptainAcceptance: async () => true,
  enforceCaptainWalletThresholds: async () => {},
  sendFinalBookingConfirmation: async (_groupId, details) => { state.confirmations.push(details); return { id: { _serialized: `confirmation-${details.orderNo}` } }; },
  sendFinalBookingCancellation: async () => { state.cancellations.push(true); return { id: { _serialized: "cancellation-1" } }; },
  notifyOrderCancellationCaptain: async ({ order, captain }) => { state.captainNotifications.push({ recordType: "order", orderId: order?.id, captainId: captain?.id }); return { status: "sent" }; },
  notifyPendingOrderCancellationCaptain: async ({ candidate, acceptance }) => { state.captainNotifications.push({ recordType: "candidate", candidateId: candidate?.id, captainId: Number(acceptance?.captain_user_id || candidate?.pending_captain_user_id || 0) }); return { status: "sent" }; },
  findPendingAcceptanceByMessage: null,
};

vm.runInNewContext(`${source.slice(walletMinimumStart, walletMinimumEnd)}\n${source.slice(messageHelperStart, messageHelperEnd)}\n${source.slice(resolutionStart, resolutionEnd)}\n${source.slice(reactionEvidenceStart, reactionEvidenceEnd)}\n${source.slice(equivalentStart, equivalentEnd)}\n${source.slice(helperStart, helperEnd)}\n${source.slice(incomingStart, incomingEnd)}\n${source.slice(reactionStart, reactionEnd)}\n${source.slice(settleStart, settleEnd)}\n${source.slice(reverseStart, reverseEnd)}\n${source.slice(cancelStart, cancelEnd)}\nthis.handleIncomingMessage=handleIncomingMessage;this.handleMessageReaction=handleMessageReaction;this.cancelPendingOrderForProducerReaction=cancelPendingOrderForProducerReaction;`, context);

async function ingestPrice(sourceId = "price-1") {
  const price = message(sourceId, "السعر 20", PRODUCER);
  await context.handleIncomingMessage(price);
  assert.ok(state.candidate, "السعر ينشئ مرشحًا خاصًا");
}
async function ingestAcceptance(doneId = "done-1") {
  const quoted = message("price-1", "السعر 20", PRODUCER);
  await context.handleIncomingMessage(message(doneId, "تم جاهز الآن", EXECUTOR, quoted));
  assert.equal(state.acceptance?.acceptance_message_id, canonicalMessageId(doneId, EXECUTOR), "تم المقتبسة تسجل معرف WhatsApp الكامل");
}
async function approve(doneId = "done-1", approverPhone = PRODUCER) {
  const acceptanceId = canonicalMessageId(doneId, EXECUTOR);
  state.targets = { [acceptanceId]: message(acceptanceId, "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = approverPhone;
  await context.handleMessageReaction({ reaction: "👍", msgId: acceptanceId });
}

(async () => {
  reset();
  await ingestPrice();
  await ingestAcceptance();
  await approve();
  assert.equal(state.candidate.status, "finalized");
  assert.equal(state.ledgers.length, 3, "التسوية الذرية تسجل 3 حركات فقط");
  assert.equal(state.settlement.approval_reaction_user_id, users.producer.id, "يحفظ سجل التسوية هوية الكابتن الذي اعتمدها بالإعجاب");
  assert.equal(state.settlement.approval_method, "reaction", "يسجل أن التسوية اعتمدت بتفاعل 👍");
  assert.equal(users.producer.wallet_cents, 240, "يُضاف 12% للمنتج");
  assert.equal(users.company.wallet_cents, 60, "يُضاف 3% للشركة");
  assert.equal(users.executor.wallet_cents, 4700, "يُخصم 15% من المنفذ");
  await approve();
  assert.equal(state.ledgers.length, 3, "التفاعل المكرر لا يكرر التسوية");
  assert.equal(state.confirmations.length, 1, "بطاقة واحدة فقط");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-any-captain");
  await approve("done-any-captain", EXECUTOR);
  assert.equal(state.candidate.status, "finalized", "أي كابتن بشري نشط يستطيع اعتماد رسالة تم");
  assert.equal(state.ledgers.length, 3);

  reset();
  await ingestPrice();
  await ingestAcceptance("done-remove-after-settlement");
  await approve("done-remove-after-settlement");
  assert.equal(state.candidate.status, "finalized");
  state.targets = { [canonicalMessageId("done-remove-after-settlement", EXECUTOR)]: message("done-remove-after-settlement", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = EXECUTOR;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-remove-after-settlement", EXECUTOR) });
  assert.equal(state.order.status, "accepted", "كابتن آخر لا يستطيع إزالة إعجاب صاحب التسوية");
  assert.equal(state.ledgers.length, 3, "محاولة كابتن آخر لا تعكس الحوالة");
  await approve("done-remove-after-settlement", EXECUTOR);
  state.reactionSender = EXECUTOR;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-remove-after-settlement", EXECUTOR) });
  assert.equal(state.order.status, "accepted", "حتى إعجاب لاحق من كابتن آخر لا يخوله عكس تسوية الأول");
  assert.equal(state.ledgers.length, 3, "إزالة الإعجاب اللاحق لا تنشئ حركات عكسية");
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-remove-after-settlement", EXECUTOR) });
  assert.equal(state.order.status, "cancelled", "إزالة 👍 من المنزّل بعد التسوية تلغي الرحلة");
  assert.equal(state.order.settlement_state, "reversed", "إزالة 👍 بعد التسوية تعكس حالة التسوية");
  assert.equal(state.settlement.status, "reversed", "إزالة 👍 بعد التسوية تعكس سجل التسوية");
  assert.equal(state.ledgers.length, 6, "العكس بعد إزالة 👍 يسجل ثلاث حركات إضافية");
  assert.equal(users.producer.wallet_cents, 0);
  assert.equal(users.company.wallet_cents, 0);
  assert.equal(users.executor.wallet_cents, 5000);
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-remove-after-settlement", EXECUTOR) });
  assert.equal(state.ledgers.length, 6, "الإزالة المكررة لا تكرر العكس المالي");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-legacy-reversal");
  await approve("done-legacy-reversal");
  const legacyApproverEvidence = state.reactionEvidence.find((row) => row.sender_phone === PRODUCER && row.active === 1);
  assert.ok(legacyApproverEvidence, "يحفظ النظام دليل الإعجاب قبل تثبيت الطلب");
  legacyApproverEvidence.captured_at = "2026-11-13T00:00:00.000Z";
  state.settlement.approval_reaction_user_id = null;
  state.settlement.approval_method = null;
  state.settlement.applied_at = "2026-11-13T00:00:01.000Z";
  await approve("done-legacy-reversal", EXECUTOR);
  const laterCaptainEvidence = state.reactionEvidence.find((row) => row.sender_phone === EXECUTOR && row.active === 1);
  assert.ok(laterCaptainEvidence, "يُسجل إعجاب الكابتن الآخر بعد التسوية");
  laterCaptainEvidence.captured_at = "2026-11-13T00:00:02.000Z";
  state.targets = { [canonicalMessageId("done-legacy-reversal", EXECUTOR)]: message("done-legacy-reversal", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = EXECUTOR;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-legacy-reversal", EXECUTOR) });
  assert.equal(state.order.status, "accepted", "لا يعكس كابتن آخر تسوية قديمة بإعجاب أُضيف بعد تطبيقها");
  assert.equal(state.ledgers.length, 3, "الإعجاب اللاحق لا ينشئ حركة عكسية للتسوية القديمة");
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-legacy-reversal", EXECUTOR) });
  assert.equal(state.order.status, "cancelled", "يُقبل عكس السجل القديم عند إثبات إعجاب صاحبه قبل applied_at");
  assert.equal(state.ledgers.length, 6, "عكس السجل القديم يسجل الحركات العكسية مرة واحدة");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-non-reaction-settlement");
  await approve("done-non-reaction-settlement");
  const nonReactionEvidence = state.reactionEvidence.find((row) => row.sender_phone === PRODUCER && row.active === 1);
  assert.ok(nonReactionEvidence);
  nonReactionEvidence.captured_at = "2026-11-13T00:00:00.000Z";
  state.settlement.approval_reaction_user_id = null;
  state.settlement.approval_method = "non_reaction";
  state.settlement.applied_at = "2026-11-13T00:00:01.000Z";
  state.targets = { [canonicalMessageId("done-non-reaction-settlement", EXECUTOR)]: message("done-non-reaction-settlement", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-non-reaction-settlement", EXECUTOR) });
  assert.equal(state.order.status, "accepted", "الإعجاب لا يعكس تسوية جديدة لم تعتمد على الإعجاب");
  assert.equal(state.ledgers.length, 3, "التسوية غير التفاعلية تبقى بلا حركة عكسية عند إزالة 👍");

  reset();
  await ingestPrice();
  await approve("done-race");
  assert.equal(state.candidate.status, "finalized", "التفاعل قبل وصول حدث تم يعيد بناء القبول من الاقتباس");
  assert.equal(state.ledgers.length, 3);

  reset();
  await ingestPrice();
  await ingestAcceptance("done-replay");
  await context.handleIncomingMessage(message("done-replay", "تم", EXECUTOR, message("price-1", "السعر 20", PRODUCER)));
  await approve("done-replay");
  assert.equal(state.ledgers.length, 3, "إعادة تشغيل تم لا تنشئ قبولًا أو تسوية ثانية");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-lid");
  state.targets = { [canonicalMessageId("done-lid", EXECUTOR)]: message("done-lid", "تم", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = "";
  await context.handleMessageReaction({ reaction: "👍", msgId: canonicalMessageId("done-lid", EXECUTOR) });
  assert.equal(state.candidate.status, "pending", "لا يتم التثبيت قبل حل هوية صاحب 👍");
  assert.equal(state.ledgers.length, 0);
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "👍", msgId: canonicalMessageId("done-lid", EXECUTOR) });
  assert.equal(state.candidate.status, "finalized", "بعد حل هوية صاحب 👍 الأصلي يتم التثبيت");
  assert.equal(state.ledgers.length, 3);
  assert.equal(users.producer.wallet_cents, 240);
  assert.equal(users.company.wallet_cents, 60);
  assert.equal(users.executor.wallet_cents, 4700);

  reset({ executorBalance: 400 });
  await ingestPrice();
  await context.handleIncomingMessage(message("done-debt", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)));
  assert.ok(state.acceptance, "يُسجل تم عندما يبقى 1.00 JOD محجوزًا بعد العمولة");
  assert.equal(state.candidate.status, "pending", "يبقى القبول بانتظار التأكيد حتى التسوية");
  assert.equal(state.ledgers.length, 0, "تسجيل القبول لا ينشئ حركة مالية قبل التأكيد");
  assert.equal(users.executor.wallet_cents, 400, "لا يتغير الرصيد قبل تأكيد التسوية");

  reset({ archived: true });
  await context.handleIncomingMessage(message("price-archived", "السعر 20", PRODUCER));
  assert.equal(state.candidate, null, "الطلب المؤرشف لا يعود إلى المرشحات");

  reset();
  await ingestPrice();
  const botAcceptance = message("done-bot", "تم", BOT, message("price-1", "السعر 20", PRODUCER));
  botAcceptance.fromMe = true;
  state.targets = { [canonicalMessageId("done-bot", BOT)]: botAcceptance };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "👍", msgId: canonicalMessageId("done-bot", BOT) });
  assert.equal(state.candidate.status, "candidate", "رد تم الصادر عن البوت لا ينشئ قبولًا");
  assert.equal(state.ledgers.length, 0);

  reset();
  await ingestPrice();
  await ingestAcceptance("done-cancel");
  state.targets = { [canonicalMessageId("done-cancel", EXECUTOR)]: message("done-cancel", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "❌", msgId: canonicalMessageId("done-cancel", EXECUTOR) });
  assert.equal(state.candidate.status, "cancelled", "X من صاحب السعر يلغي الطلب المعلق");
  assert.equal(state.ledgers.length, 0, "الإلغاء قبل التسوية لا ينشئ حركات مالية");
  assert.equal(state.cancellations.length, 0, "إلغاء الطلب المعلق لا يرسل بطاقة إلى القروب");
  assert.equal(state.captainNotifications.length, 1, "إلغاء الطلب المعلق يرسل إشعارًا خاصًا واحدًا");
  assert.equal(state.captainNotifications[0].captainId, users.executor.id, "الإشعار الخاص يصل إلى الكابتن المنفذ فقط");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-remove-thumb");
  state.targets = { [canonicalMessageId("done-remove-thumb", EXECUTOR)]: message("done-remove-thumb", "تم جاهز الآن", EXECUTOR, message("price-1", "السعر 20", PRODUCER)) };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "", msgId: canonicalMessageId("done-remove-thumb", EXECUTOR) });
  assert.equal(state.candidate.status, "pending", "إزالة 👍 غير المثبتة بهوية صاحبها لا تلغي الطلب المعلق");
  assert.equal(state.ledgers.length, 0, "إزالة 👍 قبل التسوية لا تنشئ حركات مالية");
  assert.equal(state.cancellations.length, 0, "لا تُرسل بطاقة قروب عند غياب دليل الإعجاب");
  assert.equal(state.captainNotifications.length, 0, "لا يرسل إشعار خاص عند غياب دليل الإعجاب");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-source-cancel");
  const sourceMessageId = canonicalMessageId("price-1", PRODUCER);
  state.targets = { [sourceMessageId]: message("price-1", "السعر 20", PRODUCER) };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "❌", msgId: sourceMessageId });
  assert.equal(state.candidate.status, "cancelled", "❌ على رسالة السعر يلغي القبول المعلق المرتبط بها");
  assert.equal(state.ledgers.length, 0, "إلغاء رسالة السعر قبل التسوية لا ينشئ حركات مالية");
  assert.equal(state.cancellations.length, 0, "إلغاء رسالة السعر قبل التسوية لا يرسل بطاقة إلى القروب");
  assert.equal(state.captainNotifications.length, 1, "إلغاء رسالة السعر قبل التسوية يرسل إشعارًا خاصًا واحدًا");
  assert.equal(state.captainNotifications[0].captainId, users.executor.id, "الإلغاء قبل التسوية يخطر الكابتن المعني فقط");

  reset();
  await ingestPrice();
  await ingestAcceptance("done-source-reverse");
  await approve("done-source-reverse");
  state.targets = { [sourceMessageId]: message("price-1", "السعر 20", PRODUCER) };
  state.reactionSender = PRODUCER;
  await context.handleMessageReaction({ reaction: "❌", msgId: sourceMessageId });
  assert.equal(state.order.status, "cancelled", "❌ على رسالة السعر يلغي الحجز المثبت المرتبط بها");
  assert.equal(state.order.settlement_state, "reversed", "إلغاء رسالة السعر يعكس حالة التسوية");
  assert.equal(state.settlement.status, "reversed", "إلغاء رسالة السعر يعكس سجل التسوية");
  assert.equal(state.ledgers.length, 6, "العكس المالي يسجل ثلاث حركات إضافية مرة واحدة");
  assert.equal(users.producer.wallet_cents, 0, "عكس رسالة السعر يعيد حصة المنزل");
  assert.equal(users.company.wallet_cents, 0, "عكس رسالة السعر يعيد حصة الشركة");
  assert.equal(users.executor.wallet_cents, 5000, "عكس رسالة السعر يعيد خصم المنفذ");
  assert.equal(state.cancellations.length, 0, "عكس رسالة السعر لا يرسل إشعار إلغاء إلى القروب");
  assert.equal(state.captainNotifications.length, 1, "عكس رسالة السعر يرسل إشعارًا خاصًا واحدًا فقط");
  assert.equal(state.captainNotifications[0].recordType, "order");
  assert.equal(state.captainNotifications[0].captainId, users.executor.id, "بعد التسوية يخطر الكابتن المنفذ وحده");

  console.log("unified order lifecycle race, identity, debt, idempotency, and archive guards verified");
})().catch((error) => { console.error(error); process.exitCode = 1; });
