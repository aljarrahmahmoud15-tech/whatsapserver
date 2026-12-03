const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');

// V26 is the only primary dashboard: root and every legacy/parallel entry point resolve to it.
assert.ok(server.includes('const PRIMARY_PANEL_FILE = path.join(__dirname, "public", "admin-v26.html")'), 'primary panel file is declared');
assert.ok(server.includes('app.get(["/", "/index", "/index.html"], (req, res) => sendPrimaryPanel(res, { serve: true }));'), 'root serves the primary panel directly');
for (const route of ['/v27', '/v27.html', '/admin', '/admin.html', '/admin-v27.html', '/waslni-now', '/waslni-v27']) {
  assert.ok(server.includes(`app.get("${route}"`) || server.includes(`app.get("${route}", v27PageLimiter`), `route ${route} still exists`);
}
assert.ok(!server.includes('sendFile(path.join(__dirname, "admin.html"))'), 'legacy admin.html is no longer served');
assert.ok(!server.includes('sendFile(path.join(__dirname, "public", "admin-v27.html"))'), 'V27 dashboard file is no longer served');
for (const path of ['"/admin-v24.html"', '"/admin-merged-readonly.html"', '"/waslni-now"', '"/waslni-v27"', '"/v27"']) {
  assert.ok(server.includes(path), `superseded path ${path} is redirected`);
}
// Feature screens reached from V26 and the role portals stay available.
for (const kept of ['app.get("/v27/special-booking"', 'app.get("/v27/customer-bookings"', 'app.get("/v27/direct-rides"']) {
  assert.ok(server.includes(kept), `feature screen kept: ${kept}`);
}
assert.ok(server.includes('X-Aljarah-Primary-Panel'), 'redirects identify the adopted panel');
assert.ok(page.includes('اللوحة الرئيسية للمشروع'), 'the panel shows it is the adopted primary dashboard');
console.log('V26 primary panel adoption: PASS');
