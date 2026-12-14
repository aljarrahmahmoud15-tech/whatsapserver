"use strict";

// Owner order 2026-12-14: general unapproved deletion remains enabled, but all private
// WhatsApp messages to captains are suppressed. The deletion path must not touch money or orders.
const assert = require("node:assert/strict");
const fs = require("node:fs");

const source = fs.readFileSync("server.js", "utf8");
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
};

assert.match(source, /const UNAPPROVED_DELETION_CAPTAIN_NOTICE_TEXT = "تم حذف الغير معتمد فقط"/);
assert.match(source, /UNAPPROVED_DELETION_CAPTAIN_NOTICE_COOLDOWN_MS = 5 \* 60 \* 1000/);
assert.match(source, /const CAPTAIN_PRIVATE_MESSAGES_ENABLED = false;/);

const notice = slice("async function notifyCaptainUnapprovedMessageDeleted(", "\nfunction messageHasApprovedGeneralMarker");
assert.match(notice, /findActiveRegisteredUser\(normalizedPhone\)/);
assert.match(notice, /'captain','captain\.unapproved_message\.deleted'/);
assert.match(notice, /sendWhatsAppAtMostOnce\(recipient, UNAPPROVED_DELETION_CAPTAIN_NOTICE_TEXT/);
assert.match(notice, /privateOnly: true/);
assert.match(notice, /financialMutation: false, orderMutation: false/);
assert.doesNotMatch(notice, /sendWhatsAppToGroup|sendGroupMessage|groupId, UNAPPROVED_DELETION_CAPTAIN_NOTICE_TEXT/,
  "the deletion notice must stay private and never be posted in the group");

const voiceHandler = slice("async function handleIncomingVoiceMessagePolicy(message, { groupId, senderPhone })", "\nfunction messageTextForPolicy");
assert.match(voiceHandler, /notifyCaptainUnapprovedMessageDeleted\(\{ phone: normalizedPhone, groupId, messageId, kind: "voice" \}\)/);
const voiceDeleteCall = voiceHandler.indexOf('policyAction: "voice_message"');
const voiceNoticeCall = voiceHandler.indexOf("notifyCaptainUnapprovedMessageDeleted");
assert.ok(voiceDeleteCall >= 0 && voiceNoticeCall > voiceDeleteCall, "the private notice follows the confirmed voice deletion");

const generalHandler = slice("async function handleIncomingGeneralMessageDeletionPolicy(message, { groupId, senderPhone })", "\nfunction snapshotFromGroupChat");
assert.match(generalHandler, /notifyCaptainUnapprovedMessageDeleted\(\{ phone: normalizedPhone, groupId, messageId, kind: "general_message" \}\)/);
const generalDeleteCall = generalHandler.indexOf('policyAction: "general_unapproved_message"');
const generalNoticeCall = generalHandler.indexOf("notifyCaptainUnapprovedMessageDeleted");
assert.ok(generalDeleteCall >= 0 && generalNoticeCall > generalDeleteCall, "the private notice follows the confirmed general deletion");
assert.match(generalHandler, /if \(!generalMessageDeletionEnabled\(\)\) return \{ status: "disabled" \}/);

console.log("unapproved deletion: enabled scope unchanged, private captain notice only");
