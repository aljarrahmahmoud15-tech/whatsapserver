const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const catalog = JSON.parse(fs.readFileSync('./public/manus-routes.json', 'utf8'));

// Owner decision 2026-12-20: V27 and its sub-pages are active again and serve their own files.
function routeBlock(route) {
  const start = server.indexOf(`app.get("${route}"`);
  assert.ok(start > 0, `route exists: ${route}`);
  const end = server.indexOf('app.get(', start + 10);
  return server.slice(start, end > 0 ? end : start + 600);
}
for (const route of ['/v27', '/v27.html', '/admin-v27.html', '/waslni-v27']) {
  const block = routeBlock(route);
  assert.ok(block.includes('sendV27Panel(res)'), `${route} serves the V27 panel`);
}
for (const [route, file] of [['/v27/special-booking', 'special-booking-settings.html'], ['/special-booking-settings.html', 'special-booking-settings.html'], ['/special-booking/confirm.html', 'special-booking-confirmation.html'], ['/v27/direct-rides', 'direct-ride-admin.html'], ['/direct-ride-admin.html', 'direct-ride-admin.html'], ['/captain-link-test.html', 'captain-link-test.html'], ['/captain/ride', 'ride-captain.html']]) {
  const block = routeBlock(route);
  assert.ok(block.includes(`"${file}"`), `${route} serves ${file}`);
  assert.ok(fs.existsSync(`./public/${file}`), `file exists: ${file}`);
}
// Classic and superseded admin aliases stay closed with HTTP 410.
for (const route of ['/admin', '/admin.html', '/admin-v24.html', '/admin-merged-readonly.html', '/waslni-now', '/waslni-v26']) {
  const block = routeBlock(route);
  assert.ok(block.includes('retiredPanel(res)'), `${route} stays retired with HTTP 410`);
}
assert.match(server, /status\(410\)/);
assert.match(server, /RETIRED_PANEL_PATHS/);
const retiredStart = server.indexOf('const RETIRED_PANEL_PATHS');
const retiredSet = server.slice(retiredStart, server.indexOf(']);', retiredStart));
for (const active of ['"/v27"', '"/v27.html"', '"/admin-v27.html"', '"/waslni-v27"', '"/v27/special-booking"', '"/v27/direct-rides"', '"/special-booking-settings.html"', '"/special-booking/confirm.html"', '"/direct-ride-admin.html"', '"/captain-link-test.html"', '"/captain/ride"']) {
  assert.ok(!retiredSet.includes(active), `${active} is not in the retired gate`);
}
assert.ok(server.includes('"/admin-v26"'), 'the extensionless V26 alias is retired so only /admin-v26.html is served');

// The staff portal only exists while staff accounts exist.
assert.ok(server.includes('app.get("/staff.html"'), 'staff portal route exists');
assert.match(server, /SELECT COUNT\(\*\) AS count FROM staff_accounts WHERE active=1/);
assert.match(server, /app\.get\("\/staff", \(req, res\) => \{[\s\S]*?res\.redirect\(302, "\/staff\.html"\)/, 'the extensionless staff alias redirects to the canonical staff page');

// The pairing-code endpoint is no longer public.
assert.ok(server.includes('app.get("/code", requireAdmin, async (req, res) => {'), 'pairing-code endpoint requires an admin session');

// Live customer and owner paths stay available.
for (const live of ['/book.html', '/join.html', '/support.html', '/captain', '/v27/customer-bookings', '/group-repair.html', '/qr-main', '/status']) {
  assert.ok(server.includes(`"${live}"`) || fs.existsSync(`./public${live}.html`) || fs.existsSync(`./public${live}`), `live path kept: ${live}`);
}
const groupRepair = fs.readFileSync('./public/group-repair.html', 'utf8');
assert.ok(groupRepair.includes('href="/admin-v26.html"'), 'group repair tool returns to the approved V26 panel');
assert.doesNotMatch(groupRepair, /href="\/admin\.html"/, 'group repair tool no longer links to the retired classic admin panel');
assert.doesNotMatch(groupRepair, />V27</, 'group repair tool is identified as V26');

// The route catalog lists only the single approved admin dashboard.
const paths = catalog.routes.map(r => r.path);
for (const removed of ['/', '/waslni-v26', '/admin-v24.html', '/admin-merged-readonly.html']) {
  assert.ok(!paths.includes(removed), `catalog dropped ${removed}`);
}
for (const kept of ['/v27', '/admin-v27.html', '/waslni-v27', '/v27/special-booking', '/v27/direct-rides', '/special-booking/confirm.html', '/captain/ride']) {
  assert.ok(paths.includes(kept), `catalog keeps active V27 route ${kept}`);
}
assert.ok(paths.includes('/admin-v26.html'), 'catalog keeps the adopted panel');
console.log('Dead routes closed with HTTP 410 and live role routes preserved: PASS');
