const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const page = fs.readFileSync('public/captain.html', 'utf8');

assert.doesNotMatch(server, /app\.post\("\/api\/captain\/change-pin"/,
  'the retired Captain self-change API route is not registered');
assert.doesNotMatch(page, /aria-label="إدارة رمز الكابتن"|captain-change-pin-form|\/api\/captain\/change-pin|captain-current-pin|captain-pin-private-note|pin-owner-callout|تغيير رمز الدخول|استعادة رمز الدخول/,
  'the legacy Captain page contains no PIN change or recovery path');
assert.match(server, /app\.post\("\/api\/captain\/login"/,
  'PIN-based Captain login remains registered');
assert.match(page, /id="pin" type="password" inputmode="numeric" pattern="\[0-9\]\{5\}" maxlength="5"/,
  'the five-digit PIN remains available only as a masked login credential');
assert.doesNotMatch(page, /whatsapp-login-btn|\/api\/captain\/whatsapp\/request-code/,
  'the alternate WhatsApp-code login path is removed');
assert.doesNotMatch(server, /app\.post\("\/api\/captain\/whatsapp\/(?:request-code|verify)"/,
  'the alternate WhatsApp-code API routes are removed');
assert.match(server, /app\.post\("\/api\/captain\/group-access\/verify"/,
  'the separate one-time-link flow retains its WhatsApp-code verification route');
assert.match(server, /async function completeCaptainPinLogin\(user, res\)[\s\S]*?getCaptainOfficialGroupMembership\(user\.phone\)[\s\S]*?setCaptainSessionCookie\(res, token\)/,
  'PIN login creates a direct session only after current official-group membership is verified');
const pinLoginRoute = server.slice(server.indexOf('app.post("/api/captain/login"'), server.indexOf('app.delete("/api/captain/account"'));
assert.doesNotMatch(pinLoginRoute, /requestCaptainOfficialGroupAccessCode\(/,
  'PIN login does not request a WhatsApp OTP');
assert.match(server, /app\.post\("\/api\/captain\/pin-recovery\/request-code"/,
  'the separate owner-only recovery request route remains untouched');
assert.match(server, /app\.post\("\/api\/captain\/pin-recovery\/reset"/,
  'the separate owner-only recovery reset route remains untouched');

console.log('Captain self-service PIN change and alternate WhatsApp-code login removed; PIN direct membership check retained: PASS');
