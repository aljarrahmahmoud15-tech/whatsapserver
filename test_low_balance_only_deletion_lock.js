"use strict";

// Owner decision 2026-12-09: only the exact rejected «تم» message for an insufficient
// order commission may be deleted; voice and every other message-deletion path stay locked.
// Owner order 2026-12-10 («فعل الحذف الغير معتمد»): the general unapproved-message path is
// unlocked and follows its owner setting again.
// Owner order 2026-12-10 21:16 («فعل حذف المقطع الصوتيه»): the voice path is unlocked too and
// follows its own stored setting; the low-balance acceptance guards stay untouched.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("server.js", "utf8");
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
};

assert.match(source, /const LOW_BALANCE_ONLY_DELETION_LOCK = false/,
  "the owner order releases the lock so the voice path follows its setting");
assert.match(source, /const LOW_BALANCE_ONLY_DELETION_LOCK_REASON = "owner_policy_only_insufficient_balance_acceptance"/);

const voiceEnabled = slice("function voiceMessageDeletionEnabled()", "\nfunction voiceMessageDeletionEmergencyStopped()");
assert.match(voiceEnabled, /return LOW_BALANCE_ONLY_DELETION_LOCK \? false : readBooleanSetting/,
  "a stored voice flag must never enable audio deletion while the lock is active");

const generalEnabled = slice("function generalMessageDeletionEnabled()", "\nfunction generalMessageDeletionEmergencyStopped()");
assert.match(generalEnabled, /return readBooleanSetting\(GENERAL_MESSAGE_DELETION_SETTING_KEY, false\)/,
  "the owner order unlocks the general text path so it follows its stored setting");
assert.doesNotMatch(generalEnabled, /LOW_BALANCE_ONLY_DELETION_LOCK \? false :/,
  "the general text path is no longer gated by the voice lock");

const voicePolicy = slice("function voiceMessageDeletionPolicyResponse()", "\nfunction ");
assert.match(voicePolicy, /locked: LOW_BALANCE_ONLY_DELETION_LOCK/);
assert.match(voicePolicy, /lockReason:/);
assert.match(voicePolicy, /locked_low_balance_acceptance_only/);
assert.match(voicePolicy, /effective: !LOW_BALANCE_ONLY_DELETION_LOCK && enabled && !emergencyStopped/);
const generalPolicy = slice("function generalMessageDeletionPolicyResponse()", "\nfunction ");
assert.match(generalPolicy, /locked: false/);
assert.match(generalPolicy, /lockReason: null/);
assert.match(generalPolicy, /deletionPath: "general_permit"/);
assert.match(generalPolicy, /effective: enabled && !emergencyStopped/);

const voiceRoute = slice('app.patch("/api/admin/settings/voice-message-deletion"', '\napp.get("/api/admin/settings/general-message-deletion"');
assert.match(voiceRoute, /LOW_BALANCE_ONLY_DELETION_LOCK && body\.enabled === true/);
assert.match(voiceRoute, /blocked_by_owner_lock/);
assert.match(voiceRoute, /res\.status\(409\)/);
const generalRoute = slice('app.patch("/api/admin/settings/general-message-deletion"', '\napp.patch("/api/admin/settings/customer-booking"');
assert.doesNotMatch(generalRoute, /blocked_by_owner_lock/,
  "the owner order removed the 409 lock from the general text route");
assert.match(generalRoute, /setSetting\(GENERAL_MESSAGE_DELETION_SETTING_KEY, enabled \? "1" : "0"\)/);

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

console.log("deletion policy: only the exact rejected «تم» path for insufficient balance is permitted");
