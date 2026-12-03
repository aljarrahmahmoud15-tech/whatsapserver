const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');
const catalog = JSON.parse(fs.readFileSync('./public/manus-routes.json', 'utf8'));

// Unused screens are retired behind the adopted panel, not deleted, so no data is lost.
for (const dead of ['"/captain-link-test.html"', '"/v27/special-booking"', '"/special-booking-settings.html"',
  '"/special-booking/confirm.html"', '"/v27/direct-rides"', '"/direct-ride-admin.html"', '"/captain/ride"']) {
  assert.ok(server.includes(dead), `retired path listed: ${dead}`);
}
for (const route of ['/v27/special-booking', '/special-booking-settings.html', '/special-booking/confirm.html', '/v27/direct-rides', '/captain/ride']) {
  const start = server.indexOf(`app.get("${route}"`);
  assert.ok(start > 0, `route exists: ${route}`);
  const line = server.slice(start, server.indexOf('\n', start));
  assert.ok(line.includes('sendPrimaryPanel(res)'), `${route} redirects to the primary panel`);
  assert.ok(!line.includes('sendFile'), `${route} no longer serves its old page`);
}
assert.ok(!server.includes('sendFile(path.join(__dirname, "public", "direct-ride-admin.html"))'), 'direct-ride admin page is not served');
assert.ok(!server.includes('sendFile(path.join(__dirname, "public", "special-booking-confirmation.html"))'), 'special booking confirmation page is not served');

// The staff portal only exists while staff accounts exist.
assert.ok(server.includes('app.get("/staff.html"'), 'staff portal route exists');
assert.match(server, /SELECT COUNT\(\*\) AS count FROM staff_accounts WHERE active=1/);
assert.ok(server.indexOf('app.get("/staff.html"') > 0);

// The pairing-code endpoint is no longer public.
assert.ok(server.includes('app.get("/code", requireAdmin, async (req, res) => {'), 'pairing-code endpoint requires an admin session');

// Live customer and owner paths stay available.
for (const live of ['/book.html', '/join.html', '/support.html', '/captain', '/v27/customer-bookings', '/group-repair.html', '/qr-main', '/status']) {
  assert.ok(server.includes(`"${live}"`) || fs.existsSync(`./public${live}.html`) || fs.existsSync(`./public${live}`), `live path kept: ${live}`);
}

// The route catalog lists only current entries.
const paths = catalog.routes.map(r => r.path);
for (const removed of ['/admin-v24.html', '/admin-merged-readonly.html', '/v27/special-booking', '/v27/direct-rides', '/special-booking/confirm.html']) {
  assert.ok(!paths.includes(removed), `catalog dropped ${removed}`);
}
assert.ok(paths.includes('/admin-v26.html'), 'catalog keeps the adopted panel');
console.log('Dead routes disabled and live routes preserved: PASS');
