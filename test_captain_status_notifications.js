const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("./server.js", "utf8");

assert.match(server, /CAPTAIN_STATUS_NOTICE_MAX_LENGTH\s*=\s*70/);
assert.match(server, /async function sendCaptainStatusText\(/);
assert.match(server, /const captainStatusNotificationInFlight = new Set\(\)/);
assert.match(server, /async function retryCaptainStatusNotifications\(/);
assert.match(server, /delivery_status IN \('pending','failed'\)/);
assert.match(server, /retryCaptainStatusNotifications\(\)/);
assert.match(server, /idempotency_key TEXT/);
assert.match(server, /source_message_id TEXT/);
assert.match(server, /idx_notifications_idempotency/);
assert.match(server, /instance\.on\("message_ack"/);
assert.match(server, /captain\.join\.received/);
assert.match(server, /captain\.approval/);
assert.match(server, /captain\.access_card\.sent/);
assert.match(server, /captain\.access_card\.delivered/);
assert.match(server, /تم استلام طلب تسجيلك، وبانتظار موافقة الشركة/);
assert.match(server, /تمت موافقة الشركة على الكابتن الجديد وتفعيل حسابك/);
assert.match(server, /تم إرسال بطاقة دخولك إلى واتساب/);
assert.match(server, /تم تسليم بطاقة الدخول إلى واتسابك/);
assert.match(server, /مرحبًا بك يا كابتن/);
assert.match(server, /مرحبًا بك، حسابك جاهز للدخول/);
assert.match(server, /رابط الدخول التلقائي لمرة واحدة: \$\{accessLink\.url\}/);
assert.match(server, /الرابط صالح لمدة 10 دقائق ويفتح الحساب تلقائيًا/);
assert.match(server, /whatsappAuth \? `يمكنك الدخول برمز WhatsApp أو PIN الموحد \$\{CAPTAIN_SHARED_PIN\} ثم إكمال تحقق عضوية القروب/,
  'existing WhatsApp-authenticated captains retain the OTP access option');
assert.match(server, /إذا انتهت الصلاحية استخدم الهاتف والرمز الثابت \$\{CAPTAIN_SHARED_PIN\} ثم أكمل تحقق WhatsApp وعضوية القروب/,
  'fixed-PIN access still instructs captains to complete WhatsApp and official-group verification');
assert.match(server, /captain_login_links/);
assert.match(server, /used_at IS NULL AND revoked_at IS NULL/);
assert.doesNotMatch(server, /الخطوة 1: افتح رابط الدخول المباشر المرفق/);
assert.doesNotMatch(server, /لا تستخدم رابطًا آخر ولا تشارك رمز الدخول/);
assert.match(server, /message\.length > CAPTAIN_STATUS_NOTICE_MAX_LENGTH/);
assert.match(server, /CAPTAIN-REQUEST-RECEIVED-\$\{invite\.id\}/);
assert.match(server, /CAPTAIN-APPROVAL-\$\{id\}/);
assert.match(server, /CAPTAIN-ACCESS-DELIVERED-\$\{cardNotice\.id\}/);

const shortTexts = [
  "تم استلام طلب تسجيلك، وبانتظار موافقة الشركة.",
  "تمت موافقة الشركة على الكابتن الجديد وتفعيل حسابك.",
  "تم إرسال بطاقة دخولك إلى واتساب.",
  "تم تسليم بطاقة الدخول إلى واتسابك.",
];
for (const text of shortTexts) assert.ok(text.length <= 70, `notice exceeds 70 chars: ${text}`);

console.log("captain status notification guardrails verified");
