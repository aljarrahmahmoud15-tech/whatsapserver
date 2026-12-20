const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const page = fs.readFileSync('public/captain.html', 'utf8');

assert.doesNotMatch(server, /app\.post\("\/api\/captain\/change-pin"/,
  'the retired Captain self-change API route is not registered');
assert.doesNotMatch(page, /aria-label="إدارة رمز الكابتن"|captain-change-pin-form|\/api\/captain\/change-pin|captain-current-pin|captain-pin-private-note|pin-owner-callout|تغيير رمز الدخول|استعادة رمز الدخول/,
  'the legacy Captain page contains no PIN change or recovery path');
assert.match(server, /app\.post\("\/api\/captain\/login"/,
  'phone-only Captain login remains registered');
assert.match(page, /id="login-pin"/,
  'owner order 2026-12-20: the manual Captain login page has the fixed PIN field');
assert.match(page, /placeholder="07xxxxxxxx"/,
  'the manual login page requests the local 07 phone format');
assert.doesNotMatch(page, /whatsapp-login-btn|\/api\/captain\/whatsapp\/request-code/,
  'the alternate WhatsApp-code login path is removed');
assert.doesNotMatch(server, /app\.post\("\/api\/captain\/whatsapp\/(?:request-code|verify)"/,
  'the alternate WhatsApp-code API routes are removed');
assert.match(server, /app\.post\("\/api\/captain\/group-access\/verify"/,
  'the separate one-time-link flow retains its WhatsApp-code verification route');
assert.match(server, /async function completeCaptainPhoneLogin\(user, res, accessRequestId\)[\s\S]*?getCaptainOfficialGroupMembership\(user\.phone\)[\s\S]*?setCaptainSessionCookie\(res, token\)/,
  'phone-only login creates a direct session only after current official-group membership is verified');
const pinLoginRoute = server.slice(server.indexOf('app.post("/api/captain/login"'), server.indexOf('app.delete("/api/captain/account"'));
assert.doesNotMatch(pinLoginRoute, /requestCaptainOfficialGroupAccessCode\(/,
  'manual phone login does not request a WhatsApp OTP');
assert.match(pinLoginRoute, /tryDirectCaptainPinLogin\(user, req\.body\?\.pin\)/,
  'owner order 2026-12-20: manual login validates the fixed PIN 00000 (self change still retired)');
assert.match(server, /app\.post\("\/api\/captain\/pin-recovery\/request-code"/,
  'the separate owner-only recovery request route remains untouched');
assert.match(server, /app\.post\("\/api\/captain\/pin-recovery\/reset"/,
  'the separate owner-only recovery reset route remains untouched');

console.log('Captain self-service PIN change remains disabled; manual login is phone-only and the separate link OTP remains: PASS');
