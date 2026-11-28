const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const captainPage = fs.readFileSync('public/captain.html', 'utf8');
const ridePage = fs.readFileSync('public/ride-captain.html', 'utf8');
const rideScript = fs.readFileSync('public/ride-captain.js', 'utf8');

function loginPinContext(page) {
  const marker = 'id="pin"';
  const index = page.indexOf(marker);
  assert.notEqual(index, -1, 'login PIN input exists');
  return page.slice(Math.max(0, index - 220), Math.min(page.length, index + 900));
}

function loginPinInput(page) {
  const input = page.match(/<input\b[^>]*\bid="pin"[^>]*>/);
  assert.ok(input, 'login PIN input element exists');
  return input[0];
}

test('Captain PIN login checks official-group membership automatically without WhatsApp OTP', () => {
  const captainContext = loginPinContext(captainPage);
  const rideContext = loginPinContext(ridePage);
  assert.doesNotMatch(captainContext, /captain-pin-private-note|تغيير رمز الدخول|استعادة رمز الدخول/);
  assert.match(captainContext, /PIN ثابت لجميع الكباتن:[\s\S]*?00000/);
  assert.match(captainContext, /يفحص النظام عضوية القروب الرسمي تلقائيًا قبل فتح البوابة/);
  assert.match(captainContext, /لا يُطلب رمز WhatsApp بعد PIN/);
  assert.doesNotMatch(captainContext, /رمز تحقق WhatsApp وفحص عضوية القروب الرسمي/);
  assert.doesNotMatch(captainPage, /whatsapp-login-btn|\/api\/captain\/whatsapp\/request-code/);
  assert.doesNotMatch(ridePage, /whatsapp-login-button/);
  assert.match(rideContext, /id="captain-pin-private-note"/);
  assert.match(rideContext, /لا يمكنك تغيير رمز الدخول أو استعادته من هذه الصفحة/);
  assert.doesNotMatch(rideContext, /0{5}/, 'the separate ride page is not changed to expose the shared PIN');
});

test('both login forms still accept exactly five numeric characters as masked passwords', () => {
  for (const page of [captainPage, ridePage]) {
    const input = loginPinInput(page);
    assert.match(input, /\btype="password"/);
    assert.match(input, /\binputmode="numeric"/);
    assert.match(input, /\bmaxlength="5"/);
    assert.match(input, /\bpattern="\[0-9\]\{5\}"/);
  }
});

test('Captain registration and login display the fixed PIN without a self-service change path', () => {
  assert.match(captainPage, /id="reg-pin-policy"[\s\S]*?00000[\s\S]*?يفحص النظام عضوية القروب الرسمي تلقائيًا/);
  assert.doesNotMatch(captainPage, /id="reg-pin"/);
  assert.doesNotMatch(captainPage, /aria-label="إدارة رمز الكابتن"|pin-owner-callout|captain-change-pin-form|\/api\/captain\/change-pin|pin-recovery|forgot-pin-btn|تغيير رمز الدخول|استعادة رمز الدخول/);
  assert.doesNotMatch(captainPage, /whatsapp-login-btn/);
  assert.doesNotMatch(ridePage, /whatsapp-login-button/);
  assert.match(captainPage, /\/api\/captain\/group-access\/verify/);
  assert.doesNotMatch(rideScript, /\/api\/captain\/group-access\/verify/);
  assert.doesNotMatch(captainPage.slice(captainPage.indexOf('async function loginCaptain'), captainPage.indexOf("$('#registration-form')")), /requiresGroupVerification|beginGroupVerification/);
});

test('Captain group-verification and membership-lock UI wiring remains in place', () => {
  assert.match(captainPage, /id="group-verification-code"/);
  assert.match(captainPage, /loginWithAutoLink[\s\S]*?beginGroupVerification/);
  assert.doesNotMatch(ridePage, /id="verify-card"|id="verify-code"/);
  assert.doesNotMatch(rideScript, /group-access\/verify|verify-button|beginVerification/);
  assert.match(rideScript, /captain_official_group_membership_required/);
  assert.match(rideScript, /lockAccess/);
});
