const assert = require('node:assert/strict');
const fs = require('node:fs');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');

const start = page.indexOf('function renderCaptains(){');
assert.ok(start > 0, 'renderCaptains exists');
const block = page.slice(start, page.indexOf('function orderIsCancelled', start));
assert.ok(block.includes('.sort((a,b)=>walletBalanceAmount(b)-walletBalanceAmount(a)'), 'captains are sorted by balance descending');
assert.ok(block.indexOf('.filter(') < block.indexOf('.sort('), 'the balance sort runs after search and filters so visible rows stay ordered');
assert.ok(block.includes("localeCompare(String(captainName(b)),'ar')"), 'equal balances fall back to a stable Arabic name order');
console.log('Captain list sorted by balance descending verified');
