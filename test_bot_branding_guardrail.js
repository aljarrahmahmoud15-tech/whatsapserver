const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('./server.js', 'utf8');
const sendCardStart = source.indexOf('async function sendCompanyOperationsCard');
const sendCardEnd = source.indexOf('function sendBotText(', sendCardStart);
const sendCard = source.slice(sendCardStart, sendCardEnd);

assert.match(source, /function isBotOutboundTarget\(target\)/);
assert.match(source, /whatsapp_identities WHERE whatsapp_lid=\? AND active=1/);
assert.match(sendCard, /isBotOutboundTarget\(to\)/);
assert.match(sendCard, /blocked: "bot_identity"/);
assert.match(sendCard, /non_official_group/);
assert.match(sendCard, /result\.error/);
assert.match(source, /function isOfficialGroupTarget\(target\)/);
assert.match(source, /server2_official_group_target_required/);
const cancellationSenderStart = source.indexOf('async function sendFinalBookingCancellation');
const cancellationSenderEnd = source.indexOf('\nfunction formatAcceptance', cancellationSenderStart);
const cancellationSender = source.slice(cancellationSenderStart, cancellationSenderEnd);
assert.match(cancellationSender, /reason: "captain_private_only"/);
assert.match(cancellationSender, /groupNotification: false/);
assert.doesNotMatch(cancellationSender, /sendServer2DirectAtMostOnce\(|client\.sendMessage\(/);
assert.match(source, /isProtectedOwnerIdentity\(phone\) \|\| isBotPhone\(phone\)/);

console.log('bot branding guardrail and captain-only welcome path verified');
