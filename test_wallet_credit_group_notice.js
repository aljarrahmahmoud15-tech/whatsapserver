// Guard for owner order 2026-12-13 («عندما يتم الشحن يدويًا إلى أي captain، قم بإرسال إشعار إلى
// القروب الرسمي باسم الذي تم الشحن له»). Approved format = option A: captain name + amount only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const server = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

function sliceBetween(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  assert.ok(start >= 0, `missing marker: ${startMarker}`);
  const end = text.indexOf(endMarker, start);
  assert.ok(end > start, `missing end marker after: ${startMarker}`);
  return text.slice(start, end);
}

function loadTextBuilder() {
  const fnStart = server.indexOf("function walletCreditGroupNoticeText(");
  assert.ok(fnStart >= 0, "walletCreditGroupNoticeText must exist");
  const fnEnd = server.indexOf("\n}\n", fnStart) + 3;
  const fnSource = server.slice(fnStart, fnEnd);
  const money = (cents) => (Number(cents) / 100).toFixed(2);
  const factory = new Function("money", `${fnSource}; return walletCreditGroupNoticeText;`);
  return factory(money);
}

test("approved format is exactly: title, captain name, amount, no phone/balance/reason", () => {
  const build = loadTextBuilder();
  const text = build({ captainName: "محمد أحمد", amountCents: 500 });
  assert.equal(text, "💳 تم شحن رصيد كابتن\n\n👤 الكابتن: محمد أحمد\n💰 المبلغ: 5.00 د.أ");
  assert.doesNotMatch(text, /07\d{8}/, "no phone number in the group notice");
  assert.doesNotMatch(text, /الرصيد الحالي/, "balance must not be published in the group");
  assert.doesNotMatch(text, /السبب/, "internal reason must not be published");
  assert.doesNotMatch(text, /وصلني الآن/, "signature is appended by the sender, not the template");
});

test("missing captain name falls back to a neutral label instead of breaking the message", () => {
  const build = loadTextBuilder();
  assert.match(build({ captainName: "   ", amountCents: 100 }), /👤 الكابتن: غير محدد/);
});

test("owner switch exists, defaults to enabled, and is read through readBooleanSetting", () => {
  assert.match(server, /const WALLET_CREDIT_GROUP_NOTICE_SETTING_KEY = "wallet_credit_group_notice_enabled";/);
  assert.match(server, /const WALLET_CREDIT_GROUP_NOTICE_DEFAULT = true;/);
  assert.match(server, /function walletCreditGroupNoticeEnabled\(\) \{\s*return readBooleanSetting\(WALLET_CREDIT_GROUP_NOTICE_SETTING_KEY, WALLET_CREDIT_GROUP_NOTICE_DEFAULT\);\s*\}/);
});

test("V26 direct credit announces once, after the successful ledger write only", () => {
  const handler = sliceBetween(server, "function handleAdminDirectWalletCredit(req, res) {", "function handleAdminDirectWalletDebit(req, res) {");
  const call = handler.indexOf('notifyOfficialGroupWalletCredit({ captain, amountCents, ledgerId, source: "admin.direct_credit" })');
  assert.ok(call > 0, "admin direct credit must announce to the official group");
  const alreadyAppliedReturn = handler.indexOf("alreadyApplied: true");
  assert.ok(alreadyAppliedReturn > 0 && call > alreadyAppliedReturn, "a retried (already applied) credit must not announce again");
  const ledgerWrite = handler.indexOf("const ledgerId = db.transaction(");
  assert.ok(call > ledgerWrite, "announcement must happen after the wallet/ledger commit");
  const successReturn = handler.indexOf("return res.status(201)");
  assert.ok(call < successReturn, "announcement is queued before responding");
  assert.match(handler.slice(ledgerWrite, successReturn), /void notifyOfficialGroupWalletCredit/, "announcement is fire-and-forget and never blocks the credit response");
});

test("dashboard manual credit is repaired and announces as well", () => {
  const route = sliceBetween(server, 'app.post("/api/dashboard/captains/:id/wallet-adjustment"', 'if (direction === "credit") {');
  assert.match(route, /const creditMode = String\(req\.body\?\.creditMode \|\| "card"\)\.toLowerCase\(\);/);
  assert.match(route, /SELECT id,phone,name,wallet_cents,active,account_status FROM users WHERE id=\? AND role='captain'/);
  assert.match(route, /void notifyOfficialGroupWalletCredit\(\{ captain, amountCents, ledgerId, source: "dashboard\.wallet_adjustment\.direct" \}\);/);
});

test("only the two direct-credit paths announce: cards, redemptions, bulk scripts and debits stay silent", () => {
  const calls = server.match(/void notifyOfficialGroupWalletCredit\(/g) || [];
  assert.equal(calls.length, 2, "exactly two announcement call sites");
  const cardIssue = sliceBetween(server, "async function handleAdminWalletAdjustment(req, res) {", "function handleAdminDirectWalletCredit(req, res) {");
  assert.doesNotMatch(cardIssue, /notifyOfficialGroupWalletCredit/);
  const debit = sliceBetween(server, "function handleAdminDirectWalletDebit(req, res) {", "function buildCaptainCommissionWithdrawalPreview(");
  assert.doesNotMatch(debit, /notifyOfficialGroupWalletCredit/);
});

test("notifier is guarded, idempotent per ledger row, and never touches money", () => {
  const fn = sliceBetween(server, "async function notifyOfficialGroupWalletCredit(", "function finalBookingConfirmationText(");
  assert.match(fn, /if \(!walletCreditGroupNoticeEnabled\(\)\) return \{ status: "skipped", reason: "owner_switch_disabled" \};/);
  assert.match(fn, /isOfficialGroupTarget\(targetGroupId\)/);
  assert.match(fn, /isServer2OutboundTargetAllowed\(targetGroupId\)/);
  assert.match(fn, /GROUP-WALLET-CREDIT-\$\{targetGroupId\}-\$\{ledgerKey\}/);
  assert.match(fn, /delivery_status === "sent" \|\| existing\.delivery_status === "uncertain"/);
  assert.match(fn, /walletCreditGroupNoticeInFlight\.has\(idempotencyKey\)/);
  assert.match(fn, /sendWhatsAppAtMostOnce\(targetGroupId, message, undefined, 30000\)/);
  assert.match(fn, /UPDATE notifications SET delivery_status=\?/);
  assert.doesNotMatch(fn, /UPDATE users SET wallet_cents/, "the notifier must never move money");
  assert.doesNotMatch(fn, /INSERT INTO wallet_ledger/, "the notifier must never write ledger rows");
  assert.match(fn, /financialMutation: false/);
});

test("owner endpoints expose the switch with a rendered preview", () => {
  assert.match(server, /app\.get\("\/api\/admin\/settings\/wallet-credit-group-notice", requireOwnerAdmin, adminReadLimiter/);
  assert.match(server, /app\.patch\("\/api\/admin\/settings\/wallet-credit-group-notice", requireOwnerAdmin, adminMutationLimiter/);
  assert.match(server, /setSetting\(WALLET_CREDIT_GROUP_NOTICE_SETTING_KEY, enabled \? "1" : "0"\);/);
  assert.match(server, /preview: walletCreditGroupNoticeText\(\{ captainName: "اسم الكابتن", amountCents: 500 \}\)/);
});
