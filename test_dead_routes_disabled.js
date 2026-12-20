const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const catalog = JSON.parse(fs.readFileSync('./public/manus-routes.json', 'utf8'));

// Retired admin screens are closed with HTTP 410, never served or redirected.
for (const route of ['/v27/special-booking', '/special-booking-settings.html', '/special-booking/confirm.html', '/v27/direct-rides', '/captain/ride']) {
  const start = server.indexOf(`app.get("${route}"`);
  assert.ok(start > 0, `route exists: ${route}`);
  const line = server.slice(start, server.indexOf('\n', start));
  assert.ok(line.includes('retiredPanel(res)'), `${route} is retired with HTTP 410`);
  assert.ok(!line.includes('sendFile'), `${route} no longer serves its old page`);
  assert.ok(!line.includes('sendPrimaryPanel'), `${route} no longer redirects as an active alias`);
}
assert.match(server, /status\(410\)/);
assert.match(server, /RETIRED_PANEL_PATHS/);
assert.ok(server.includes('"/direct-ride-admin.html"'), 'dead admin file is listed for retirement');
assert.ok(server.includes('"/captain-link-test.html"'), 'captain link test file is listed for retirement');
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
for (const removed of ['/', '/waslni-v26', '/admin-v24.html', '/admin-merged-readonly.html', '/v27/special-booking', '/v27/direct-rides', '/special-booking/confirm.html']) {
  assert.ok(!paths.includes(removed), `catalog dropped ${removed}`);
}
assert.ok(paths.includes('/admin-v26.html'), 'catalog keeps the adopted panel');
console.log('Dead routes closed with HTTP 410 and live role routes preserved: PASS');
