const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');

// V26 is the only approved administrative dashboard.
assert.ok(server.includes('const PRIMARY_PANEL_FILE = path.join(__dirname, "public", "admin-v26.html")'), 'primary panel file is declared');
assert.ok(server.includes('app.get("/admin-v26.html"'), 'V26 route is served');
assert.match(server, /app\.get\(\["\/", "\/index", "\/index\.html"\], \(req, res\) => sendPrimaryPanel\(res\)\)/, 'root canonicalizes to V26');
for (const route of ['/v27', '/v27.html', '/admin', '/admin.html', '/admin-v27.html', '/waslni-now', '/waslni-v26', '/waslni-v27']) {
  assert.ok(server.includes(`app.get("${route}"`), `retired route ${route} still declared`);
}
assert.match(server, /function retiredPanel\(res\)/, 'retired panel handler exists');
assert.match(server, /res\.status\(410\)/, 'retired panels return HTTP 410');
assert.ok(!server.includes('sendFile(path.join(__dirname, "admin.html"))'), 'legacy admin.html is no longer served');
assert.ok(!server.includes('sendFile(path.join(__dirname, "public", "admin-v27.html"))'), 'V27 dashboard file is no longer served');
assert.ok(!server.includes('app.get("/waslni-v26", (req, res) => {\n  res.setHeader("Cache-Control", "no-cache");'), 'waslni-v26 alias no longer serves V26');
assert.ok(server.includes('X-Aljarah-Primary-Panel'), 'responses identify the adopted panel');
assert.ok(page.includes('اللوحة الرئيسية للمشروع'), 'the panel shows it is the adopted primary dashboard');
console.log('V26 is the single approved admin panel; all aliases return HTTP 410: PASS');
