const assert = require('node:assert/strict');
const fs = require('node:fs');
const server = fs.readFileSync('server.js', 'utf8');

assert.match(server, /async function notifyCaptainInsufficientAcceptanceBalance/);
assert.match(server, /const \{ rejectAcceptanceForBalance, insufficientAcceptanceNotice \} = require\("\.\/acceptance-balance-policy"\)/);
assert.match(server, /const message = insufficientAcceptanceNotice/);
assert.match(server, /minimumBalanceCents = captainWalletMinimumBalanceCents/);
assert.match(server, /async function deleteAcceptanceMessagesForInsufficientBalance/);
assert.match(server, /const ids = new Set\(\[messageId\]/);
assert.match(server, /exactAcceptanceOnly: true/);
assert.match(server, /candidateSourceMessageId/);
assert.match(server, /deleteWhatsAppMessageForEveryone\(acceptanceId/);

const groupNoticeStart = server.indexOf('const insufficientBalanceGroupNotificationInFlight = new Set();');
const groupNoticeEnd = server.indexOf('\nconst cancellationPartyNotificationInFlight', groupNoticeStart);
assert.ok(groupNoticeStart >= 0 && groupNoticeEnd > groupNoticeStart);
const groupNotice = server.slice(groupNoticeStart, groupNoticeEnd);
assert.match(groupNotice, /async function notifyOfficialGroupInsufficientAcceptanceBalance\(\{ groupId, sourceMessageId, messageId, deletionStatus, deletionResult, publicTripNo, captainName, captainPhone = null, captainBalanceAmount, tripRequiredAmount \}\)/);
assert.match(groupNotice, /deletionStatus !== "deleted"/);
assert.match(groupNotice, /deletionResult\?\.ok !== true/);
assert.match(groupNotice, /deletionResult\?\.revoked !== true/);
assert.match(groupNotice, /!Number\.isFinite\(deletedCount\)/);
assert.match(groupNotice, /deletedCount <= 0/);
assert.match(groupNotice, /deletionResult\?\.paused === true/);
assert.match(groupNotice, /sourceMessageIdsEqual\(entry\?\.messageId, sourceKey\)/);
assert.match(groupNotice, /isOfficialGroupTarget\(targetGroupId\)/);
assert.match(groupNotice, /isServer2OutboundTargetAllowed\(targetGroupId\)/);
assert.match(groupNotice, /,'group',/);
assert.match(groupNotice, /group\.acceptance\.insufficient_balance_deleted/);
assert.match(groupNotice, /حذف رد «تم» — رصيد غير كافٍ/);
assert.doesNotMatch(groupNotice, /captain_private_only|insufficient_balance_suppressed|إلغاء الرحلة|wallet|balanceCents/);
assert.match(groupNotice, /INSERT OR IGNORE INTO notifications/);
assert.match(groupNotice, /inserted\?\.changes !== 1/);
assert.match(groupNotice, /delivery_status='pending'/);
assert.match(groupNotice, /deliveryStatus === "uncertain"/);

assert.ok((server.match(/notifyCaptainInsufficientAcceptanceBalance/g) || []).length >= 3, 'private helper is defined and used by live/recovery rejection paths');
for (const [startMarker, endMarker] of [
  ['if (unquotedResult?.state === "insufficient_balance")', 'if (!unquotedResult ||'],
  ['if (acceptanceResult.state === "insufficient_balance")', '// لا يصل هذا السطر إلى حالة نقص الرصيد'],
]) {
  const start = server.indexOf(startMarker);
  const end = server.indexOf(endMarker, start);
  const branch = server.slice(start, end);
  assert.match(branch, /notifyCaptainInsufficientAcceptanceBalance/);
  assert.match(branch, /minimumBalanceCents/);
  assert.doesNotMatch(branch, /notifyOfficialGroupInsufficientAcceptanceBalance/);
  assert.match(branch, /deleteAcceptanceMessagesForInsufficientBalance/);
  assert.match(branch, /reopenOrderAfterInsufficientBalance/);
}

const retryStart = server.indexOf('async function retryCaptainStatusNotifications');
const retryEnd = server.indexOf('function startCaptainStatusNotificationRetryScheduler', retryStart);
assert.ok(retryStart >= 0 && retryEnd > retryStart);
assert.doesNotMatch(server.slice(retryStart, retryEnd), /group\.acceptance\.insufficient_balance_deleted/);
console.log('insufficient-balance rejection uses a private current/spendable-balance notice and exact-only deletion');
