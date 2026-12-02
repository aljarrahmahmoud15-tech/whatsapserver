const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const server = fs.readFileSync('./server.js', 'utf8');
const page = fs.readFileSync('./public/admin-v26.html', 'utf8');
const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1] || '';

assert.equal((server.match(/\.\.\.captainWalletBalanceDetails\(row\.wallet_cents\)/g) || []).length, 2, 'captain list and archive expose authoritative balance, reserve, and spendable cents');
assert.match(page, /إصدار الواجهة 2026-10-26/, 'V26 exposes the deployed build marker');
assert.match(page, /function captainName\(c\)\{return c\?\.name\|\|c\?\.registrationName/, 'editable name has display priority');
assert.match(page, /function walletBalanceCents\(entry\)/, 'V26 has an explicit cents parser');
assert.match(page, /function walletBalanceText\(entry\)/, 'V26 formats balances from authoritative cents');
assert.equal((page.match(/walletBalanceAmount\(c\)/g) || []).length, 7, 'captain balance calculations use the cents contract');
assert.equal((page.match(/walletBalanceText\(c\)/g) || []).length, 6, 'captain balance displays use the cents contract (card, archive, profile, debit modal)');
assert.match(page, /api\('\/api\/admin\/captains\?fresh=1'\)/, 'captain list bypasses stale read cache');
assert.match(page, /api\('\/api\/admin\/company-wallet\?fresh=1'\)/, 'company wallet bypasses stale read cache');
const editStart = page.indexOf('async function saveCaptainEdit');
const creditStart = page.indexOf('async function applyCaptainCredit', editStart);
assert.ok(editStart >= 0 && creditStart > editStart, 'name edit and credit handler boundaries exist');
const edit = page.slice(editStart, creditStart);
assert.ok(edit.includes("await api('/api/admin/captains/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({name})})"),
  'name-only edit uses the captain endpoint');
assert.doesNotMatch(edit, /captainActionPin|\/api\/admin\/users\/|\/pin/i,
  'name editing cannot submit or change a PIN');
assert.doesNotMatch(page, /data-safe-action="pin"|function updateCaptainPin|captainActionPinConfirm|\/api\/admin\/captains\/.*\/pin/,
  'V26 removes PIN-change controls and client requests while showing the shared policy');
assert.match(page, /PIN موحد ثابت: 00000 · لا يمكن تغييره/);
assert.doesNotMatch(page, /wallet_cents\s*=/, 'V26 does not mutate wallet cents');
new vm.Script(script);
console.log('V26 captain edit and balance contract: PASS');
