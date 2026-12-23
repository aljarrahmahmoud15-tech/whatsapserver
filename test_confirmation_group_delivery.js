const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");

const start = server.indexOf("async function sendFinalBookingConfirmation(groupId, details, options = {})");
const end = server.indexOf("async function retryFailedBookingConfirmations()", start);
assert.ok(start > 0 && end > start, "final booking confirmation sender exists");
const sender = server.slice(start, end);

assert.match(sender, /sendFinalBookingConfirmationDirect\(groupId, message\)/, "the confirmation is posted to the official group directly");
assert.match(sender, /sendFinalBookingConfirmationViaConfiguredChat\(groupId, message\)/, "the group chat fallback stays available");
assert.match(sender, /notification\.order\.confirmation_card\.group/, "the group delivery is audited");
assert.doesNotMatch(sender, /executorPhone|captain_private_recipient_unresolved|captain_private_confirmation/, "no private captain delivery remains in the confirmation path");
assert.doesNotMatch(sender, /sendWhatsAppAtMostOnce\(recipient/, "the confirmation never targets a private recipient");

const textStart = server.indexOf("function finalBookingConfirmationText(");
const textEnd = server.indexOf("function finalBookingConfirmationOrderNo(", textStart);
assert.ok(textStart > 0 && textEnd > textStart, "confirmation text builder exists");
const text = server.slice(textStart, textEnd);
assert.match(text, /"✅ تم تثبيت الرحلة بنجاح"/, "the card carries a clear header");
assert.match(text, /`اسم المنفذ: \$\{String\(executorName \|\| "غير مسجل"\)\}`/, "the card carries the executing captain");
assert.match(text, /`رقم الرحلة: \$\{normalizedOrderNo\}`/, "the card carries the trip number");

console.log("booking confirmation is delivered to the official group");
