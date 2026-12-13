const assert = require('assert');
const fs = require('fs');

const server = fs.readFileSync('./server.js', 'utf8');

// Owner-approved change 2026-12-13: the QR page must reload faster than the WhatsApp code lifetime.
const reload = 'setTimeout(()=>location.href=${JSON.stringify(refreshTarget)},';
const indexes = [...server.matchAll(new RegExp(reload.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].map((m) => m.index);
assert(indexes.length >= 2, 'QR pages reload through refreshTarget');
for (const index of indexes) {
  const snippet = server.slice(index, index + reload.length + 12);
  assert(snippet.includes(',10000)'), `QR page reloads every 10s, found: ${snippet}`);
  assert(!snippet.includes(',30000)'), 'no 30s reload remains on the QR pages');
}
assert(server.includes('رقم البوت: ${BOT_PHONE_INTL || BOT_PHONE}'), 'QR page shows the target bot number');
assert(server.includes('الرمز يتجدد تلقائيًا كل 10 ثوانٍ'), 'QR page states the 10 second refresh');

console.log('qr page refresh 10s: OK');
