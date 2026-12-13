const assert = require('assert');
const fs = require('fs');

const server = fs.readFileSync('./server.js', 'utf8');

// Owner order 2026-12-13 («لا ترسل بطاقة دخول الكابتن أوقفها»)
assert(server.includes('const CAPTAIN_ACCESS_CARD_SETTING_KEY = "captain_access_card_enabled"'), 'owner switch key exists');
assert(server.includes('const CAPTAIN_ACCESS_CARD_DEFAULT = false;'), 'captain login card is OFF by default');
assert(server.includes('function captainAccessCardEnabled()'), 'switch reader exists');

// The single choke point every card path goes through must refuse to send while OFF.
const chokeStart = server.indexOf('async function sendCaptainAppLink(');
assert(chokeStart > 0, 'sendCaptainAppLink exists');
const chokeBody = server.slice(chokeStart, chokeStart + 700);
assert(chokeBody.indexOf('if (!captainAccessCardEnabled())') > 0, 'sendCaptainAppLink is guarded by the owner switch');
assert(chokeBody.indexOf('if (!captainAccessCardEnabled())') < chokeBody.indexOf('ensureCaptainAccessCredentials'), 'guard runs before credentials and link issuance');

// Every known caller stays behind the choke point.
for (const caller of [
  'sendLinks && captain ? await sendCaptainAppLink(captain, baseUrl)',
  'notified = await sendCaptainAppLink(captain, baseUrl)',
  'const accessCardSent = captain ? await sendCaptainAppLink(captain, captainInviteBaseUrl(req)) : false',
  'const accountLinkSent = await sendCaptainAppLink({ phone, name }, captainInviteBaseUrl(req))',
  'const sent = await sendCaptainAppLink(captain, captainInviteBaseUrl(req))',
]) {
  assert(server.includes(caller), `caller still routed through choke point: ${caller.slice(0, 48)}`);
}
assert(!/client\.sendMessage\([^)]*accessLink/.test(server), 'no direct card send bypasses the guard');

// Manual resend route answers with an explicit disabled code instead of a generic failure.
assert(server.includes('code: "CAPTAIN_ACCESS_CARD_DISABLED"'), 'resend route reports the disabled policy');
assert(server.includes('بطاقة دخول الكابتن موقوفة بأمر المالك'), 'disabled wording is explicit');

// Owner-only endpoints to read/flip the switch.
assert(server.includes('app.get("/api/admin/settings/captain-access-card", requireOwnerAdmin'), 'owner read endpoint exists');
assert(server.includes('app.patch("/api/admin/settings/captain-access-card", requireOwnerAdmin'), 'owner patch endpoint exists');
assert(server.includes('function captainAccessCardPolicyResponse()'), 'policy response exists');

// Creation/approval responses report the real delivery state, never a hardcoded true.
assert(!server.includes('accountLinkSent: true });'), 'captain creation no longer claims a card was sent');
assert(server.includes('accessCardDisabled: !captainAccessCardEnabled()'), 'captain creation reports the disabled policy');

console.log('captain access card disabled policy: OK');
