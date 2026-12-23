const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

function between(start, end) {
  const a = source.indexOf(start);
  assert.ok(a >= 0, `missing ${start}`);
  const b = source.indexOf(end, a);
  assert.ok(b > a, `missing end after ${start}`);
  return source.slice(a, b);
}

test("owner policy leaves only final booking confirmation and wallet group notice", () => {
  assert.match(source, /const CAPTAIN_SETTLEMENT_NOTICE_ENABLED = true;\nconst CAPTAIN_PRODUCER_NOTICE_ENABLED = true;/);
  assert.match(source, /const GENERIC_BRANDED_MEDIA_ENABLED = false;/);
  assert.match(source, /function finalBookingConfirmationText\(/);
  assert.match(source, /function notifyOfficialGroupWalletCredit\(/);
  assert.match(source, /walletCreditGroupNoticeEnabled\(\)/);
});

test("private producer notice stopped; executor receipt re-enabled by owner order 2026-12-20", () => {
  const captain = between("async function sendCaptainSettlementReceipt", "function producerSettlementNoticeText");
  assert.match(captain, /if \(!CAPTAIN_SETTLEMENT_NOTICE_ENABLED\) return \{ status: "skipped", reason: "owner_settlement_notice_disabled" \};/);
  assert.doesNotMatch(captain.slice(0, captain.indexOf("if (!CAPTAIN_SETTLEMENT_NOTICE_ENABLED")), /sendCaptainStatusText/);
  const producer = between("async function sendProducerSettlementNotice", "async function sendSettlementNotices");
  assert.match(producer, /if \(!CAPTAIN_PRODUCER_NOTICE_ENABLED\) return \{ status: "skipped", reason: "owner_settlement_notice_disabled" \};/);
});

test("generic branded media is disabled and cannot alter group identity", () => {
  const render = between("async function renderOperationsMessageMedia", "async function sendGroupBrandedMessage");
  assert.match(render, /if \(!GENERIC_BRANDED_MEDIA_ENABLED\) return null;/);
  const group = between('app.post("/api/admin/group/apply-identity"', 'app.post("/api/admin/group/send-test-media"');
  assert.match(group, /GENERIC_GROUP_BRANDING_DISABLED/);
  const privateTest = between('app.post("/api/admin/captains/:phone/private-media-test"', 'app.post("/api/customer/register"');
  assert.match(privateTest, /GENERIC_BRANDED_MEDIA_DISABLED/);
  const mediaTest = between('app.post("/api/admin/group/send-test-media"', 'app.post("/api/admin/group/send-captain-welcome-test"');
  assert.match(mediaTest, /GENERIC_BRANDED_MEDIA_DISABLED/);
});

test("final booking confirmation remains a text-only official-group path", () => {
  const confirmation = between("async function sendFinalBookingConfirmationDirect", "async function sendFinalBookingConfirmationViaConfiguredChat");
  assert.match(confirmation, /client\.sendMessage\(groupId, message\)/);
  assert.doesNotMatch(confirmation, /renderOperationsMessageMedia|MessageMedia|brandedMessage/);
  const builder = between("function finalBookingConfirmationText", "function finalBookingConfirmationOrderNo");
  assert.match(builder, /تم تثبيت الرحلة بنجاح/);
  assert.match(builder, /رقم الرحلة/);
});

test("wallet-credit group notice remains enabled and text-only", () => {
  const fn = between("async function notifyOfficialGroupWalletCredit", "function finalBookingConfirmationText");
  assert.match(fn, /walletCreditGroupNoticeEnabled/);
  assert.match(fn, /sendWhatsAppAtMostOnce\(targetGroupId, message/);
  assert.doesNotMatch(fn, /renderOperationsMessageMedia|MessageMedia/);
});
