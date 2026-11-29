const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const captain = fs.readFileSync('public/captain.html', 'utf8');

function section(startMarker, endMarker, label) {
  const start = server.indexOf(startMarker);
  const end = server.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${label} boundaries exist`);
  return server.slice(start, end);
}

const selfRoute = section(
  'app.post("/api/captain/register", captainRegistrationLimiter',
  'function captainInviteBaseUrl',
  'self-registration route',
);
assert.match(selfRoute, /captainRegistrationLimiter/);
assert.match(selfRoute, /isValidJordanPhone/);
assert.match(selfRoute, /isProtectedOwnerIdentity/);
assert.match(selfRoute, /requestedPin && requestedPin !== CAPTAIN_SHARED_PIN/);
assert.match(selfRoute, /const pinHash = hashCaptainSharedPin\(\)/);
assert.match(selfRoute, /status: "pending"/);
assert.match(selfRoute, /accountCreated: false/);
assert.match(selfRoute, /INSERT INTO captain_invites/);
assert.match(selfRoute, /captain\.join\.self_requested/);
assert.match(selfRoute, /ownersOnly: true/);
assert.doesNotMatch(selfRoute, /INSERT INTO users/);
assert.doesNotMatch(selfRoute, /addCaptainToConfiguredGroup/);
assert.doesNotMatch(selfRoute, /wallet_cents/);

const inviteApplyRoute = section(
  'app.post("/api/captain/invites/:token/apply", captainRegistrationLimiter',
  'app.get("/api/admin/captain-invites"',
  'invite application route',
);
assert.match(inviteApplyRoute, /\["issued", "pending"\]/);
assert.match(inviteApplyRoute, /requestedPin && requestedPin !== CAPTAIN_SHARED_PIN/);
assert.match(inviteApplyRoute, /const pinHash = hashCaptainSharedPin\(\)/);
assert.match(inviteApplyRoute, /UPDATE captain_invites SET status='pending'/);
assert.match(inviteApplyRoute, /activated: false, accountCreated: false/);
assert.doesNotMatch(inviteApplyRoute, /INSERT INTO users/);
assert.doesNotMatch(inviteApplyRoute, /wallet_cents/);

const approvalRoute = section(
  'app.post("/api/admin/captain-invites/:id/decision", requireAdmin',
  'app.post("/api/admin/captains/:id/approval-notification-test"',
  'owner approval route',
);
assert.match(approvalRoute, /invite\.status !== "pending"/);
assert.match(approvalRoute, /normalizeCaptainAuthMethod\(existing\?\.captain_auth_method \|\| requestedAuthMethod\)/);
assert.match(approvalRoute, /captain_auth_method=\?,captain_pin_hash=\?/);
assert.match(approvalRoute, /captain_pin_hash=\?/);
assert.match(approvalRoute, /hashCaptainSharedPin\(\)/);
assert.match(approvalRoute, /account_status='active'/);
assert.match(approvalRoute, /approved_at=COALESCE/);
assert.match(approvalRoute, /activated_at=COALESCE/);
assert.match(approvalRoute, /addCaptainToConfiguredGroup\(captain\)/);
assert.match(approvalRoute, /captain\.join\.approved/);

assert.match(server, /app\.post\("\/api\/captain\/register", captainRegistrationLimiter/);
assert.match(captain, /تسجيل كابتن جديد ذاتيًا/);
assert.match(captain, /تسجيل كابتن جديد/);
assert.match(captain, /لا يُنشأ الحساب أو يُفعّل الدخول قبل موافقة المالك/);
assert.match(captain, /id="reg-login-policy"[\s\S]*?رقم الهاتف المحلي[\s\S]*?07[\s\S]*?دون PIN أو رمز تحقق/);
assert.match(captain, /const registrationUrl = inviteToken \? .*\/api\/captain\/register/);
assert.match(captain, /id="entry-login"/);
assert.match(captain, /id="invite-hint"/);

console.log('captain registration stays pending until approval; the portal explains phone-only login: PASS');
