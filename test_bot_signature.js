// Guardrail: the owner-approved signature «وصلني الآن» is the default signature
// for every outgoing bot message, applied once, on text payloads only.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
const failures = [];
const check = (ok, label) => { if (!ok) failures.push(label); };

check(/const BOT_SIGNATURE = "وصلني الآن";/.test(src), "signature constant is «وصلني الآن»");
check(!/إبشر \| عزوة الشمال/.test(src), "legacy brand «إبشر | عزوة الشمال» is gone from the server");

const fnStart = src.indexOf("function botSignedText(text) {");
const fnEnd = src.indexOf("\n}", fnStart) + 2;
check(fnStart > 0 && fnEnd > fnStart, "botSignedText helper exists");
const botSignedText = new Function("BOT_SIGNATURE", src.slice(fnStart, fnEnd).replace("function botSignedText", "return function botSignedText") + "\n")( "وصلني الآن");
check(botSignedText("مرحبًا") === "مرحبًا\n\nوصلني الآن", "plain text is signed");
check(botSignedText("مرحبًا\n\nوصلني الآن") === "مرحبًا\n\nوصلني الآن", "already signed text is not signed twice");
check(botSignedText("") === "", "empty text is left untouched");

const groupSend = src.slice(src.indexOf("async function sendWhatsAppAtMostOnce"), src.indexOf("const insufficientBalanceCaptainNotificationInFlight"));
check(/typeof content === "string" && !options\?\.noSignature \? botSignedText\(content\) : content/.test(groupSend), "group text sends are signed");
check(/client\.sendMessage\(to, payload\) : client\.sendMessage\(to, payload, signedOptions\)/.test(groupSend), "signed payload is what gets sent");

const directSend = src.slice(src.indexOf("async function sendServer2DirectAtMostOnce"), src.indexOf("function normalizeCustomerText"));
check(/typeof content === "string" \? botSignedText\(content\) : content/.test(directSend), "private text sends are signed");

const rawSend = src.slice(src.indexOf("async function sendBotTextRaw"), src.indexOf("const NEXORA_OTP_TEXT_PATTERN"));
check(/client\.sendMessage\(to, botSignedText\(text\)\)/.test(rawSend), "raw text sends are signed");

const branded = src.slice(src.indexOf("function brandedMessage"), src.indexOf("function escapeXml"));
check(/`┃ \$\{BOT_SIGNATURE\}`,/.test(branded), "branded cards carry the signature line");

const morning = src.slice(src.indexOf("const CAPTAIN_GOOD_MORNING_MESSAGE"), src.indexOf("const CAPTAIN_GOOD_MORNING_MIN_DELAY_MS"));
check(/BOT_SIGNATURE,/.test(morning) && !/فريق وصلني الآن/.test(morning), "good morning message uses the signature");

const link = src.slice(src.indexOf("function captainGroupLinkMessage"), src.indexOf("function normalizeCaptainGroupLinkCustomMessage"));
check(/«\$\{BOT_SIGNATURE\}»/.test(link), "group link message uses the signature brand");

const testRoute = src.slice(src.indexOf('app.post("/api/admin/group/send-test-text"'), src.indexOf("app.post(\"/api/admin/send-captain-welcome-direct-test\""));
check(/\+ BOT_SIGNATURE/.test(testRoute), "test text endpoint signs by default");

if (failures.length) {
  console.error("FAIL:", failures.join(" | "));
  process.exit(1);
}
console.log("PASS: bot signature guardrails");
