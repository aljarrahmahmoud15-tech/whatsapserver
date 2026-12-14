"use strict";
// Owner order 2026-12-12: «فقط لا ترسل عند كل حذف ... فقط ارسل إلى الكابتن على الخاص تم حذف الغير
// معتمد ... هذا القروب فقط للشغل الرسمي». This proves, without booting the server, that the group
// never receives a deletion notice, and the private captain notice is now suppressed by the
// owner's all-private-messages kill switch.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync("server.js", "utf8");

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
}

test("group deletion notices are disabled by default in the code", () => {
  assert.match(source, /let MESSAGE_DELETION_GROUP_NOTICE_ENABLED = false;/,
    "the owner order keeps the group notice off until an explicit new order");
  const fn = slice("async function notifyOfficialGroupMessageDeletionReason", "\nasync function handleIncomingVoiceMessagePolicy");
  const guardIndex = fn.indexOf("if (!MESSAGE_DELETION_GROUP_NOTICE_ENABLED)");
  const sendIndex = fn.indexOf("sendWhatsAppAtMostOnce");
  assert.ok(guardIndex > 0, "the guard exists");
  assert.ok(sendIndex === -1 || guardIndex < sendIndex, "the guard runs before any group send");
});

test("a confirmed deletion returns skipped and never reaches WhatsApp in the group", async () => {
  const sent = [];
  const sandbox = {
    console,
    notificationEnabled: () => true,
    configuredRuntimeGroupId: () => "120363000000000000@g.us",
    isOfficialGroupTarget: () => true,
    isServer2OutboundTargetAllowed: () => true,
    phoneWithCountry: (value) => String(value || ""),
    db: { prepare: () => ({ run: () => ({ lastInsertRowid: 1 }), get: () => null }) },
    sendWhatsAppAtMostOnce: async (to, text) => { sent.push({ to, text }); return { status: "sent" }; },
    audit: () => {},
    now: () => "fixture-time",
    MESSAGE_DELETION_REASON_SENDER_COOLDOWN_MS: 60000,
    messageDeletionReasonRecentSender: new Map(),
    messageDeletionReasonInFlight: new Set(),
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice("const MESSAGE_DELETION_REASON_TEXTS = Object.freeze({", "\nasync function handleIncomingVoiceMessagePolicy")}
this.notify = notifyOfficialGroupMessageDeletionReason;`, sandbox);
  const result = await sandbox.notify({
    groupId: "120363000000000000@g.us",
    messageId: "false_120363000000000000@g.us_A1_B2",
    reason: "unapproved_general_message",
    deletion: { ok: true, revoked: true },
    senderName: "كابتن تجريبي",
    senderPhone: "962790000000",
  });
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "owner_group_notice_disabled");
  assert.equal(sent.length, 0, "nothing is published in the official group");
});

test("the private captain notice remains defined but is blocked by the owner kill switch", () => {
  assert.match(source, /const UNAPPROVED_DELETION_CAPTAIN_NOTICE_TEXT = "تم حذف الغير معتمد فقط";/);
  assert.match(source, /const CAPTAIN_PRIVATE_MESSAGES_ENABLED = false;/);
  assert.match(source, /'captain\.unapproved_message\.deleted'/);
  assert.match(source, /privateOnly: true/);
  const fn = slice("async function notifyCaptainUnapprovedMessageDeleted", "\nfunction isCaptionedImageMessage");
  assert.doesNotMatch(fn, /UNAPPROVED_DELETION_DOWNLOAD_INSTRUCTIONS/, "the private notice carries no download instructions");
  assert.doesNotMatch(fn, /MESSAGE_DELETION_GROUP_NOTICE_ENABLED/, "the private notice is independent of the group switch");
  assert.match(fn, /sendWhatsAppAtMostOnce\(recipient, UNAPPROVED_DELETION_CAPTAIN_NOTICE_TEXT/, "the legacy call remains behind the central send guard");
});

test("the download instructions stay defined but are never published while the group notice is off", () => {
  assert.match(source, /const UNAPPROVED_DELETION_DOWNLOAD_INSTRUCTIONS = \[/);
  const fn = slice("async function notifyOfficialGroupMessageDeletionReason", "\nasync function handleIncomingVoiceMessagePolicy");
  const guardIndex = fn.indexOf("if (!MESSAGE_DELETION_GROUP_NOTICE_ENABLED)");
  const textIndex = fn.indexOf("messageDeletionReasonNoticeText(");
  assert.ok(guardIndex > 0 && guardIndex < textIndex, "the text is built only after the owner switch");
});
