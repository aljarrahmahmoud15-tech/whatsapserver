const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const captainPage = fs.readFileSync('public/captain.html', 'utf8');
const server = fs.readFileSync('server.js', 'utf8');
const ridePage = fs.readFileSync('public/ride-captain.html', 'utf8');
const rideScript = fs.readFileSync('public/ride-captain.js', 'utf8');

function section(page, id) {
  const start = page.indexOf(`<section id="${id}"`);
  const end = page.indexOf('</section>', start);
  assert.ok(start >= 0 && end > start, `${id} section exists`);
  return page.slice(start, end + '</section>'.length);
}
function ridePinInput(page) {
  const input = page.match(/<input\b[^>]*\bid="pin"[^>]*>/);
  assert.ok(input, 'the separate ride-captain PIN input remains unchanged');
  return input[0];
}

const captainLoginSection = section(captainPage, 'login');
const registrationSection = section(captainPage, 'registration');
const loginRouteStart = server.indexOf('app.post("/api/captain/login", async (req, res) => {');
const loginRouteEnd = server.indexOf('\napp.delete("/api/captain/account"', loginRouteStart);
assert.ok(loginRouteStart >= 0 && loginRouteEnd > loginRouteStart, 'captain login API route exists');
const loginRoute = server.slice(loginRouteStart, loginRouteEnd);
const loginClientStart = captainPage.indexOf('async function loginCaptain(');
const loginClientEnd = captainPage.indexOf("$('#registration-form')", loginClientStart);
assert.ok(loginClientStart >= 0 && loginClientEnd > loginClientStart, 'phone login client code exists');
const loginClient = captainPage.slice(loginClientStart, loginClientEnd);

test('captain manual login uses local 07 with the fixed PIN 00000 and no WhatsApp OTP', () => {
  assert.match(captainLoginSection, /رقم هاتفك المحلي المسجل الذي يبدأ بـ07/);
  assert.match(captainLoginSection, /placeholder="07xxxxxxxx"/);
  assert.match(captainLoginSection, /الدخول متاح لكباتن القروب الرسمي/);
  assert.match(captainLoginSection, /id="login-pin"/, 'owner order 2026-12-20: PIN field present');
  assert.doesNotMatch(captainLoginSection, /one-time-code|whatsapp-login-btn/);
  assert.match(loginClient, /async function loginCaptain\(phone(?:, approved = false)?\)/);
  assert.match(loginClient, /const body = \{phone, pin: \(\$\('#login-pin'\)\?\.value \|\| ''\)\.trim\(\)\}/, 'the login body carries the phone and the fixed PIN');
  assert.match(loginClient, /body\.accessRequestToken = captainLoginAccessToken/, 'the owner-approved access token is attached only after approval');
  assert.match(loginClient, /JSON\.stringify\(body\)/);
  assert.match(loginClient, /pending_owner_approval[\s\S]*?beginCaptainAccessRequestWait/, 'login waits for the owner approval instead of entering the account');
  assert.ok(captainPage.includes("loginCaptain($('#phone').value.trim())"), 'the submit handler sends only the local phone value');
  assert.doesNotMatch(loginClient, /requiresGroupVerification|beginGroupVerification/);
  assert.match(loginRoute, /\^07\\d\{8\}\$/);
  assert.match(loginRoute, /isValidJordanPhone\(phone\)/);
  assert.match(loginRoute, /completeCaptainPhoneLogin\(user, res, accessRequest\.id\)/, 'the session is created through a persisted approved access request (owner-approved or direct PIN)');
  assert.match(loginRoute, /pending_owner_approval[\s\S]*?captain_owner_approval_pending/, 'login without owner approval only queues a request');
  assert.match(loginRoute, /accessRequestToken/, 'the owner approval is passed back through the access request token');
  assert.match(loginRoute, /tryDirectCaptainPinLogin\(user, req\.body\?\.pin\)/, 'owner order 2026-12-20: PIN 00000 validated before owner approval');
});

test('registration page describes the phone-only login and sends no PIN credential', () => {
  assert.match(registrationSection, /id="reg-login-policy"[\s\S]*?رقم الهاتف المحلي[\s\S]*?07[\s\S]*?دون PIN أو رمز تحقق/);
  assert.doesNotMatch(registrationSection, /id="reg-pin-policy"|00000/);
  const registrationStart = captainPage.indexOf("$('#registration-form')");
  const registrationEnd = captainPage.indexOf("$('#entry-register')", registrationStart);
  const registrationClient = captainPage.slice(registrationStart, registrationEnd);
  assert.match(registrationClient, /JSON\.stringify\(\{name,phone,vehicleType,vehicleModel\}\)/);
  assert.match(registrationClient, /submittedCaptain = \{phone\}/);
  assert.doesNotMatch(registrationClient, /\bpin\b|authMethod/);
});

test('the separate ride-captain page still uses its existing PIN input', () => {
  const input = ridePinInput(ridePage);
  assert.match(input, /\btype="password"/);
  assert.match(input, /\binputmode="numeric"/);
  assert.match(input, /\bmaxlength="5"/);
  assert.match(input, /\bpattern="\[0-9\]\{5\}"/);
  assert.match(ridePage, /id="captain-pin-private-note"/);
  assert.match(ridePage, /لا يمكنك تغيير رمز الدخول أو استعادته من هذه الصفحة/);
  assert.doesNotMatch(rideScript, /group-access\/verify|verify-button|beginVerification/);
});

test('the OTP screen remains wired only to the separate one-time login-link flow', () => {
  assert.match(captainPage, /id="group-verification-code"/);
  assert.match(captainPage, /loginWithAutoLink[\s\S]*?beginGroupVerification/);
  assert.match(captainPage, /\/api\/captain\/group-access\/verify/);
  assert.doesNotMatch(loginClient, /requiresGroupVerification|beginGroupVerification/);
  assert.doesNotMatch(ridePage, /id="verify-card"|id="verify-code"/);
  assert.match(rideScript, /captain_official_group_membership_required/);
  assert.match(rideScript, /lockAccess/);
});
