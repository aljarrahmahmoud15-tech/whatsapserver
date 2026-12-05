"use strict";

// Owner decision 2026-12-05: «أوقف الرسائل الحذف الغير معتمدة، فقط الحذف تم المرسل من
// الكابتن الذي لا يوجد لديه رصيد للطلب». The live server must not delete general text or
// audio, must not emit the «تم حذف الغير معتمد» notice, and must keep the exact rejected
// «تم» path available when the captain's wallet cannot cover the order.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("server.js", "utf8");
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
};

assert.match(source, /const LOW_BALANCE_ONLY_DELETION_LOCK = true/);
assert.match(source, /const LOW_BALANCE_ONLY_DELETION_LOCK_REASON = "owner_policy_only_insufficient_balance_acceptance"/);

const voiceEnabled = slice("function voiceMessageDeletionEnabled()", "\nfunction voiceMessageDeletionEmergencyStopped()");
assert.match(voiceEnabled, /return LOW_BALANCE_ONLY_DELETION_LOCK \? false : readBooleanSetting/,
  "a stored voice flag must never enable audio deletion while the lock is active");

const generalEnabled = slice("function generalMessageDeletionEnabled()", "\nfunction generalMessageDeletionEmergencyStopped()");
assert.match(generalEnabled, /return LOW_BALANCE_ONLY_DELETION_LOCK \? false : readBooleanSetting/,
  "a stored general flag must never enable text deletion while the lock is active");

for (const name of ["voiceMessageDeletionPolicyResponse", "generalMessageDeletionPolicyResponse"]) {
  const policy = slice(`function ${name}()`, "\nfunction ");
  assert.match(policy, /locked: LOW_BALANCE_ONLY_DELETION_LOCK/);
  assert.match(policy, /lockReason:/);
  assert.match(policy, /locked_low_balance_acceptance_only/);
  assert.match(policy, /effective: !LOW_BALANCE_ONLY_DELETION_LOCK && enabled && !emergencyStopped/);
}

const voiceRoute = slice('app.patch("/api/admin/settings/voice-message-deletion"', '\napp.get("/api/admin/settings/general-message-deletion"');
assert.match(voiceRoute, /LOW_BALANCE_ONLY_DELETION_LOCK && body\.enabled === true/);
assert.match(voiceRoute, /blocked_by_owner_lock/);
assert.match(voiceRoute, /res\.status\(409\)/);
const generalRoute = slice('app.patch("/api/admin/settings/general-message-deletion"', '\napp.patch("/api/admin/settings/customer-booking"');
assert.match(generalRoute, /LOW_BALANCE_ONLY_DELETION_LOCK && body\.enabled === true/);
assert.match(generalRoute, /blocked_by_owner_lock/);
assert.match(generalRoute, /res\.status\(409\)/);

const voicePermit = slice("function voiceMessageDeletePermitValid(context, groupId)", "\nasync function deleteWhatsAppMessageForEveryone");
assert.match(voicePermit, /voiceMessageDeletionEnabled\(\)/);
const generalPermit = slice("function generalUnapprovedMessageDeletePermitValid(context, groupId)", "\nfunction voiceMessageDeletePermitValid");
assert.match(generalPermit, /generalMessageDeletionEnabled\(\)/);

const generalHandler = slice("async function handleIncomingGeneralMessageDeletionPolicy(message, { groupId, senderPhone })", "\nfunction snapshotFromGroupChat");
const generalDisabledCheck = generalHandler.indexOf("if (!generalMessageDeletionEnabled()) return { status: \"disabled\" }");
const generalNoticeCall = generalHandler.indexOf("notifyOfficialGroupMessageDeletionReason");
assert.ok(generalDisabledCheck >= 0 && generalNoticeCall > generalDisabledCheck,
  "the general deletion handler must stop before the «تم حذف الغير معتمد» notice");

const voiceHandler = slice("async function handleIncomingVoiceMessagePolicy(message, { groupId, senderPhone })", "\nfunction messageTextForPolicy");
const voiceDisabledCheck = voiceHandler.indexOf("if (!voiceMessageDeletionEnabled()) return { status: \"disabled\" }");
const voiceNoticeCall = voiceHandler.indexOf("notifyOfficialGroupMessageDeletionReason");
assert.ok(voiceDisabledCheck >= 0 && voiceNoticeCall > voiceDisabledCheck,
  "the voice deletion handler must stop before any audio deletion notice");

const acceptanceDelete = slice("async function deleteAcceptanceMessagesForInsufficientBalance", "\nasync function reopenOrderAfterInsufficientBalance");
assert.match(acceptanceDelete, /exactAcceptanceOnly: true/);
assert.match(acceptanceDelete, /policyAction: "low_balance_acceptance"/);
assert.match(acceptanceDelete, /reason, groupId: targetGroupId, \[LOW_BALANCE_ACCEPTANCE_DELETE_PERMIT\]: true/);
assert.match(acceptanceDelete, /sourceMessageIdsEqual\(value, candidateSourceMessageId\)/,
  "the captain's acceptance must never be confused with the source order message");

const callSites = [...source.matchAll(/await deleteAcceptanceMessagesForInsufficientBalance\(\{/g)].length;
assert.equal(callSites, 3, "the exact acceptance deletion must stay limited to the three insufficient-balance paths");
assert.doesNotMatch(source, /deleteAcceptanceMessagesForInsufficientBalance\(\{[\s\S]{0,400}reason: "unapproved_general_message"/);

const acceptancePolicy = slice("function insufficientBalanceAcceptanceDeletionResponse()", "\nfunction ");
assert.match(acceptancePolicy, /scope: "exact_rejected_acceptance_only"/);
assert.match(acceptancePolicy, /notificationMode: "captain_private_only"/);

console.log("low-balance-only deletion lock: general/audio deletion and their notices are locked; only the exact rejected «تم» remains deletable");
