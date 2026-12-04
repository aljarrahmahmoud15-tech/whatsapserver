const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
for (const route of ['/waslni-now', '/waslni-v26', '/waslni-v27']) {
  assert.ok(server.includes(`app.get("${route}"`), `missing retired alias ${route}`);
}
for (const legacy of ['/admin.html', '/admin-v26.html', '/admin-v27.html']) {
  assert.ok(server.includes(`app.get("${legacy}"`), `missing route ${legacy}`);
}
assert.match(server, /retiredPanel\(res\)/);
assert.match(server, /status\(410\)/);
assert.match(server, /اللوحة الإدارية المعتمدة الوحيدة هي \/admin-v26\.html/);
assert.match(server, /app\.get\("\/admin-v26\.html"/);
assert.doesNotMatch(server, /app\.get\("\/waslni-v26",[^\n]*sendFile/);
console.log('dashboard aliases retired with HTTP 410 and V26 is the only served admin panel: PASS');
