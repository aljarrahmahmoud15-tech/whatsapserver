const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('./server.js', 'utf8');
const root = fs.readFileSync('./public/index.html', 'utf8');
const pinPolicy = fs.readFileSync('./public/captain-pin-policy.js', 'utf8');
const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const v27 = fs.readFileSync('./public/admin-v27.html', 'utf8');

assert.match(source, /function requireCompanyOwner\(req, res, next\)/);
const pinRouteStart = source.indexOf('app.patch("/api/admin/captains/:id/pin", requireCompanyOwner');
const pinRouteEnd = source.indexOf('app.post("/api/admin/captains/:id/suspend-and-remove"', pinRouteStart);
assert.ok(pinRouteStart >= 0 && pinRouteEnd > pinRouteStart, 'dedicated owner PIN route boundaries must exist');
const pinRoute = source.slice(pinRouteStart, pinRouteEnd);
assert.match(pinRoute, /pin !== CAPTAIN_SHARED_PIN/);
assert.match(pinRoute, /captain_pin_hash=\?,captain_pin_ciphertext=NULL,updated_at=\?/);
assert.match(pinRoute, /captain_auth_method/);
assert.doesNotMatch(pinRoute, /UPDATE users SET[^\n]*captain_auth_method=/,
  'reasserting the PIN does not disable an existing WhatsApp authentication method');
assert.match(pinRoute, /normalizeCaptainAuthMethod\(captain\.captain_auth_method\)/);
assert.match(pinRoute, /hashCaptainSharedPin\(\)/);
assert.match(pinRoute, /captain\.pin\.fixed_policy_reasserted/);
assert.match(pinRoute, /pinChanged: false/);
assert.doesNotMatch(pinRoute, /pin:\s*pin\b/, 'the endpoint response must not expose arbitrary PIN input');

const usersRouteStart = source.indexOf('app.patch("/api/admin/users/:id"');
const usersRouteEnd = source.indexOf('app.delete("/api/admin/users/:id"', usersRouteStart);
assert.ok(usersRouteStart >= 0 && usersRouteEnd > usersRouteStart, 'general user route boundaries must exist');
const usersRoute = source.slice(usersRouteStart, usersRouteEnd);
assert.match(usersRoute, /pinFieldRequested/);
assert.match(usersRoute, /pin && pin !== CAPTAIN_SHARED_PIN/);
assert.match(usersRoute, /session\.role !== "company"/);
assert.match(usersRoute, /رمز PIN للكباتن ثابت ولا يمكن تغييره/);

assert.match(root, /<script src="\/captain-pin-policy\.js" defer><\/script>/);
assert.match(root, /id="ops-content"/);
assert.match(root, /id="captainPinDialog"/);
assert.match(root, /data-captain-pin/);
assert.match(pinPolicy, /const fixedPin = '00000'/);
assert.match(pinPolicy, /#captainPinDialog,\[data-captain-pin\]\{display:none!important\}/);
assert.match(pinPolicy, /event\.stopImmediatePropagation\?\.\(\)/);
assert.match(pinPolicy, /PIN موحد ثابت: 00000 · لا يمكن تغييره/);
assert.doesNotMatch(pinPolicy, /fetch\(|XMLHttpRequest|\/api\/admin\/captains/,
  'the UI policy script only hides legacy controls and does not mutate data');
assert.doesNotThrow(() => new vm.Script(pinPolicy, { filename: 'captain-pin-policy.js' }));

for (const [name, page] of [['V26', v26], ['V27', v27]]) {
  assert.match(page, /PIN موحد ثابت: 00000 · لا يمكن تغييره/);
  assert.doesNotMatch(page, /data-safe-action="pin"|updateCaptainPin|captainActionPinConfirm|\/api\/admin\/captains\/[^'"`]*\/pin/,
    `${name} no longer exposes a PIN-change action`);
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.ok(scripts.length > 0, `${name} inline JavaScript exists`);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script, { filename: `${name}#script` }));
}

const rootScripts = [...root.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
assert.ok(rootScripts.length > 0, 'root V27 inline JavaScript exists');
for (const script of rootScripts) assert.doesNotThrow(() => new vm.Script(script, { filename: 'root V27#script' }));

console.log('fixed shared captain PIN: owner-only reassertion, no arbitrary edit UI, and syntactically valid panels: PASS');
