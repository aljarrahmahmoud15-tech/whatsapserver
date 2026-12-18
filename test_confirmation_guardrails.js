const assert = require("assert/strict");
const fs = require("fs");
const path = require("path");

const server = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const confirmationStart = server.indexOf("function finalBookingConfirmationText(");
const confirmationEnd = server.indexOf("function finalBookingCancellationText", confirmationStart);
const confirmationBody = server.slice(confirmationStart, confirmationEnd);
assert.match(server, /CREATE TABLE IF NOT EXISTS order_candidates/);
assert.match(server, /function createOrderCandidate\(/);
assert.match(server, /const priceKeyword = "\(?:الايجار|الإيجار|ايجار|إيجار|الأجرة|الاجرة|أجرة|اجرة|أجار|اجار|عصفورة|عصفور|عصافير|الحمل|حمولة|حمل|راكبة|راكب|ركاب|السعر|سعر|القيمة|قيمة|المبلغ|مبلغ|price|passenger\)";/);
assert.match(server, /const acceptanceCaptain = pending\.captain_user_id/);
assert.match(server, /const settlementConfirmerPhone = voiceBooking \? phoneWithCountry\(producer\.phone\) : phoneWithCountry\(acceptanceCaptain\.phone\)/);
assert.match(server, /const result = settlePendingOrder\(pending\.candidate_id, pending\.acceptance_message_id, settlementConfirmerPhone, \{ approvalReactionUserId: voiceBooking \? approvingProducer\.id : approvingCaptain\.id \}\)/);
assert.match(server, /const captainApproved = Boolean\(/);
assert.match(server, /reaction_approver_not_active_human_captain/);
// Target resolution now lives in resolveReactionTarget(): the stored pending
// acceptance must still be tried before the live WhatsApp fetch, the settled
// booking must be resolved locally before the fetch, and the handler must use
// the resolver instead of the old expression that returned silently.
assert.match(server, /const resolvedReactionTarget = await resolveReactionTarget\(messageId\);\n\s*const target = resolvedReactionTarget\.target;/);
assert.match(server, /async function resolveStoredReactionTarget\(messageId\) \{[\s\S]*?pendingAcceptanceTarget = typeof buildStoredAcceptanceMessageById === "function"[\s\S]*?\n\s*if \(pendingAcceptanceTarget\) return \{ target: pendingAcceptanceTarget, source: "stored_pending_acceptance" \};[\s\S]*?settledOrderTarget = typeof buildSettledOrderAcceptanceTarget === "function"[\s\S]*?\n\s*if \(settledOrderTarget\) return \{ target: settledOrderTarget, source: "stored_settled_order" \};[\s\S]*?\n\s*return \{ target: null, source: null \};\n\}/);
assert.doesNotMatch(server, /const target = storedAcceptanceTarget \|\| await getWhatsAppMessageByIdVariants/);
assert.match(server, /async function resolveReactionTarget\(messageId\) \{\n\s*const stored = await resolveStoredReactionTarget\(messageId\);\n\s*if \(stored\.target\) return stored;\n\s*const fetched = await getWhatsAppMessageByIdVariants\(messageId, 5000\);/);
assert.match(server, /async function resolveReconcileReactionTarget\(messageId\) \{\n\s*const fetched = await getWhatsAppMessageByIdVariants\(messageId, 5000\);/);
assert.match(server, /reactionIsByCurrentAccount/);
assert.match(server, /reaction sender mapped to connected bot from self-reaction evidence/);
assert.match(server, /function reactionSenderValues\(reaction\)/);
assert.match(server, /isConnectedBotReactionIdentity/);
assert.match(server, /reaction sender resolved from LID mapping/);
assert.match(server, /reaction_approver_identity_unresolved/);
assert.match(server, /hasReactionByMe: storedReaction\?\.hasReactionByMe === true/);
assert.match(server, /if \(!reaction \|\| \(!removedThumb && !cancellationReaction && reactionValue !== "👍"\)\) return;/);
assert.doesNotMatch(server, /hasVisibleThumbReaction\(messageId\)\)[\s\S]{0,180}hasReactionByMe: true/);
assert.match(server, /if \(!senders\.length\)/);
assert.match(server, /if \(await hasVisibleThumbReaction\(normalizedMessageId\)\)/);
assert.doesNotMatch(server, /if \(!target \|\| !target\.hasReaction \|\| typeof target\.getReactions !== "function"\) return;/);
assert.match(server, /async function recoverPendingAcceptanceMessages\(groupId\)/);
assert.match(server, /async function recoverHistoricalOrderCandidates\(groupId\)/);
assert.match(server, /whatsappHistoricalCandidateRecoveryAttempted/);
assert.match(server, /WHATSAPP_HISTORICAL_CANDIDATE_RECOVERY_INTERVAL_MS/);
assert.match(server, /Date\.now\(\) - whatsappHistoricalCandidateRecoveryAt < WHATSAPP_HISTORICAL_CANDIDATE_RECOVERY_INTERVAL_MS/);
assert.match(server, /await recoverHistoricalOrderCandidates\(groupId\)/);
assert.match(server, /fetchGroupOrderScanBatch\(groupId, \{ cutoff, batch: 50, includeOutgoing: true, earlierLoadLimit: WHATSAPP_RECOVERY_EARLIER_LOADS \}\)/);
// The historical recovery now reports the source it actually used, so a history fallback is no
// longer mislabelled as an order-scan read. "order-scan" must remain the default when no fallback ran.
assert.match(server, /recovery\.source = fastScan\.source \|\| "order-scan"/);
assert.doesNotMatch(server, /await fetchGroupHistory\(groupId, 300, \{ includeOutgoing: true \}\)/);
assert.match(server, /await recoverPendingAcceptanceMessages\(groupId\)/);
assert.match(server, /const maxPages = WHATSAPP_RECOVERY_MAX_PAGES/);
assert.match(server, /const WHATSAPP_RECOVERY_SCAN_HOURS = boundedEnvironmentInteger\("WHATSAPP_RECOVERY_SCAN_HOURS", 6, 1, 6\);/);
assert.match(server, /const WHATSAPP_RECOVERY_MAX_PAGES = boundedEnvironmentInteger\("WHATSAPP_RECOVERY_MAX_PAGES", 5, 1, 5\);/);
assert.match(server, /cutoff = Date\.now\(\) - WHATSAPP_RECOVERY_SCAN_HOURS \* 60 \* 60 \* 1000/);
assert.match(server, /fetchGroupOrderScanBatch\(groupId, \{ before, cutoff, batch: 10, includeOutgoing: true, earlierLoadLimit: WHATSAPP_RECOVERY_EARLIER_LOADS \}\)/);
assert.match(server, /fetchGroupHistory\(groupId, Math\.min\(WHATSAPP_RECOVERY_BATCH_LIMIT \* WHATSAPP_RECOVERY_MAX_PAGES, 200\), \{ includeOutgoing: true, earlierLoadLimit: WHATSAPP_RECOVERY_EARLIER_LOADS, cacheOnly: true \}\)/);
assert.match(server, /chat\.fetchMessages\(includeOutgoing \? \{ limit \} : \{ limit, fromMe: false \}\), WHATSAPP_RECOVERY_PAGE_TIMEOUT_MS, \[\]\)/);
assert.match(server, /fetchGroupHistory\(groupId, Math\.min\(WHATSAPP_RECOVERY_BATCH_LIMIT \* WHATSAPP_RECOVERY_MAX_PAGES, 200\), \{ includeOutgoing: true, earlierLoadLimit: WHATSAPP_RECOVERY_EARLIER_LOADS, cacheOnly: true \}\), WHATSAPP_RECOVERY_PAGE_TIMEOUT_MS \+ 25000/);
assert.match(server, /source: "history-fallback"/);
assert.match(server, /if \(normalizedMessages\.length\) return \{ chat, messages: normalizedMessages \};/);
assert.match(server, /scanMessages\.slice\(0, WHATSAPP_RECOVERY_BATCH_LIMIT \* WHATSAPP_RECOVERY_MAX_PAGES\)/);
assert.match(server, /message\?\._data\?\.quotedMsg\?\.id\?\._serialized/);
assert.match(server, /async function getQuotedMessageWithFallback\(message\)/);
assert.match(server, /const quoted = await getQuotedMessageWithFallback\(msg\)/);
assert.match(server, /Array\.from\(pendingSourceIds\)\.find\(\(pendingSourceId\) => sourceMessageIdsEqual\(pendingSourceId, sourceId\)\)/);
assert.match(server, /const senderPhone = message\.fromMe\s*\? connectedBotPhone\(\)\s*:\s*await resolveMessageSenderPhone\(message\)/);
assert.match(server, /historical_order_producer_unresolved/);
assert.match(server, /if \(!insertedMessage\.changes && !captainAcceptance\) return;/);
assert.match(server, /acceptance_message_replayed_after_duplicate_guard/);
assert.match(server, /const authorizedThumb = botProducer\s*\? true\s*:\s*Boolean\(reactionPresentOnAcceptance && reactionPhones\.some\(\(phone\) => recoveryPhoneMatches\(phone, producerPhone\)\)\)/);
assert.match(server, /reaction_target_not_selected_quoted_reply/);
assert.match(server, /sourceMessageIdsEqual\(quotedReplyId, pending\.source_message_id\)/);
assert.match(server, /confirmingCaptainFeeCents/);
console.log("hidden candidate confirmation guardrails verified");
