const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(end, -1, `missing ${endMarker}`);
  return source.slice(start, end);
}

function loadCardHelpers() {
  const walletText = slice('const WALLET_KEYWORD_TEXT_PATTERN', '// Owner order 2026-12-10');
  const cardHelpers = slice('const CAPTAIN_WALLET_PORTAL_LINK', '// «يرد عليه مباشرة»');
  const sandbox = { console, Object };
  vm.createContext(sandbox);
  vm.runInContext(`${walletText}\n${cardHelpers}\nthis.__api = { captainWalletCardHeading, captainWalletCardText, isCaptainTopupCardKeywordMessage, CAPTAIN_WALLET_TOPUP_INSTRUCTIONS, CAPTAIN_WALLET_PORTAL_LINK };`, sandbox);
  return sandbox.__api;
}

test('the card starts with the captain first name', () => {
  const api = loadCardHelpers();
  assert.equal(api.captainWalletCardHeading('محمد أحمد'), 'محمد');
  assert.equal(api.captainWalletCardHeading('  B.Nusairat  '), 'B Nusairat');
  assert.equal(api.captainWalletCardHeading('🌹 عمر الشرمان'), 'عمر');
  const lines = api.captainWalletCardText('محمد أحمد').split('\n');
  assert.equal(lines[0], 'محمد', 'the first line is the captain name');
  assert.deepEqual(lines.slice(1), ['مروان','البنك العربي الاسلامي','DARBRIHAN','بشار نصيرات','https://alwatan-vip-frankfurt-dvlp.onrender.com/captain?mode=login','وصلني الآن']);
});

test('without a registered name the ticket code identifies the captain', () => {
  const api = loadCardHelpers();
  assert.equal(api.captainWalletCardHeading(null, 'TC-ABC123'), 'كابتن #TC-ABC123');
  assert.equal(api.captainWalletCardText('', 'TC-ABC123').split('\n')[0], 'كابتن #TC-ABC123');
  assert.equal(api.captainWalletCardHeading(null), 'كابتن');
  assert.equal(api.captainWalletCardHeading('كابتن', 'TC-9'), 'كابتن #TC-9', 'a placeholder name falls back to the ticket');
  assert.equal(api.captainWalletCardHeading('كابتن'), 'كابتن');
});

test('the card keeps the approved wallet lines and captain link', () => {
  const api = loadCardHelpers();
  const text = api.captainWalletCardText('سامر');
  assert.equal((text.match(/^Orange$/gm) || []).length, 0);
  assert.equal((text.match(/0775200256/g) || []).length, 0);
  assert.equal((text.match(/FADI137137|الاتحاد/g) || []).length, 0, 'old wallet identity removed');
  assert.ok(text.includes('DARBRIHAN'));
  assert.ok(text.includes('https://alwatan-vip-frankfurt-dvlp.onrender.com/captain?mode=login'));
  assert.ok(text.endsWith('وصلني الآن'));
});

test('«بطاقة» is a card request keyword, long order text is not', () => {
  const api = loadCardHelpers();
  for (const body of ['بطاقة', 'بطاقه', 'بدي بطاقة', 'بطاقة شحن', 'بدي بطاقه 10']) {
    assert.equal(api.isCaptainTopupCardKeywordMessage({ body }), true, body);
  }
  const longOrder = 'السعر 15 دينار من عمان إلى إربد راكبين مع بطاقة شحن قبل الساعة السادسة مساء اليوم';
  assert.equal(api.isCaptainTopupCardKeywordMessage({ body: longOrder }), false);
  assert.equal(api.isCaptainTopupCardKeywordMessage({ body: 'تم' }), false);
});

test('the reply branch creates one pending card request and passes its ticket code', () => {
  assert.match(source, /const topupCardRequest = Boolean\(officialGroupTarget && groupCaptain && typeof isCaptainTopupCardKeywordMessage === "function" && isCaptainTopupCardKeywordMessage\(msg\)\);/);
  assert.match(source, /ensureCaptainGroupTopupCardRequest\(\{ captain: groupCaptain, message: msg, sourceMessageId: serializedMessageId\(msg\) \|\| null \}\)/);
  assert.match(source, /ticketCode: cardRequest\?\.ticketCode \|\| null/);
  assert.match(source, /INSERT INTO support_tickets\(ticket_code,requester_name,account_ref,category,message,requested_value_cents,status,created_at,updated_at\) VALUES\(\?,\?,\?,\?,\?,\?,'new',\?,\?\)/);
});

test('a card keyword message is never deleted as unapproved', () => {
  assert.match(source, /typeof isCaptainTopupCardKeywordMessage === "function" && isCaptainTopupCardKeywordMessage\(message\)/);
  assert.match(source, /reason: "wallet_keyword"/);
});

test('the request notification shows the name and the ticket first and never moves money', () => {
  const block = slice('function ensureCaptainGroupTopupCardRequest', '\nasync function');
  assert.match(block, /title: `طلب بطاقة — \$\{heading\}`/);
  assert.match(block, /lines: \[`الاسم: \$\{heading\} · رقم الطلب: \$\{ticketCode\}`/);
  assert.match(block, /financialMutation: false, walletMutation: false, orderMutation: false/);
  assert.doesNotMatch(block, /wallet_ledger|UPDATE users|INSERT INTO wallet_ledger/);
});
