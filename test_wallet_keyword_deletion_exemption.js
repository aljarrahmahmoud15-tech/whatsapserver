const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');

function loadWalletHelpers() {
  const start = source.indexOf('const WALLET_KEYWORD_TEXT_PATTERN');
  const end = source.indexOf('// Owner order 2026-12-10', start);
  assert.ok(start >= 0 && end > start, 'wallet keyword helpers exist in server.js');
  const slice = source.slice(start, end);
  const context = {};
  vm.runInNewContext(`${slice}\n__helpers = { isWalletKeywordMessage, isCaptainWalletKeywordRequest, isCaptainWalletReplyKeywordRequest, walletKeywordMessageText };`, context, { timeout: 1000 });
  return context.__helpers;
}

test('wallet keyword helpers detect the operational wallet request and its variants', () => {
  const { isWalletKeywordMessage, isCaptainWalletKeywordRequest } = loadWalletHelpers();
  for (const body of ['محفظة', 'محفظه', 'محفظة؟', 'محفظة 🌹', 'شحن محفظه', 'بدي محفظة', 'وين المحفظه', 'محفظتي',
    'محفضه', 'محفضة', 'شحن', 'بدي أشحن رصيد', 'بدي اشحن رصيد', 'أشحن رصيد', 'شحنتي', 'الشحن', 'شحن الرصيد']) {
    assert.equal(isWalletKeywordMessage({ body }), true, `wallet keyword must be preserved: ${body}`);
    assert.equal(isCaptainWalletKeywordRequest({ body }), true, `wallet keyword must trigger the reply: ${body}`);
  }
  for (const body of ['تم', 'السعر 7', 'راكب 7', 'من سحاب العبدليه الى الزرقاء ياجوز', '']) {
    assert.equal(isWalletKeywordMessage({ body }), false, `non wallet text must stay governed by the general policy: ${body}`);
  }
});

test('a long operational message mentioning the wallet never auto-triggers the wallet reply', () => {
  const { isWalletKeywordMessage, isCaptainWalletKeywordRequest } = loadWalletHelpers();
  const longBody = 'السعر 15 دينار من عمان إلى إربد راكبين مع شحن محفظة قبل الساعة السادسة مساء اليوم';
  assert.equal(isWalletKeywordMessage({ body: longBody }), true);
  assert.equal(isCaptainWalletKeywordRequest({ body: longBody }), false);
});

test('general deletion policy preserves wallet keyword messages before any delete call', () => {
  const policyStart = source.indexOf('async function handleIncomingGeneralMessageDeletionPolicy');
  const policyEnd = source.indexOf('function snapshotFromGroupChat', policyStart);
  assert.ok(policyStart >= 0 && policyEnd > policyStart, 'general deletion policy exists');
  const policy = source.slice(policyStart, policyEnd);
  const preserveIndex = policy.indexOf('isWalletKeywordMessage(message)');
  const deleteIndex = policy.indexOf('deleteWhatsAppMessageForEveryone(messageId');
  assert.ok(preserveIndex >= 0, 'wallet keyword preservation guard is present');
  assert.ok(deleteIndex > preserveIndex, 'wallet keyword guard runs before the delete call');
  assert.match(policy, /general_message_deletion\.preserved_wallet_keyword/);
  assert.match(policy, /reason: "wallet_keyword"/);
  assert.match(policy, /financialMutation: false, orderMutation: false/);
});

test('wallet reply still runs in the official group before any deletion policy is evaluated', () => {
  const walletIndex = source.indexOf('await sendCaptainWalletTopupGroupInstructions({ groupId, sourceMessageId: serializedMessageId(msg) || null, senderPhone');
  const generalDeletionIndex = source.indexOf('const generalDeletionResult = typeof handleIncomingGeneralMessageDeletionPolicy');
  assert.ok(walletIndex >= 0 && generalDeletionIndex > walletIndex, 'wallet reply returns before the general deletion policy');
  assert.match(source, /const walletKeywordRequest = Boolean\(officialGroupTarget && groupCaptain && isCaptainWalletKeywordRequest\(msg\)\);/);
  assert.match(source, /const walletReplyKeywordRequest = Boolean\(officialGroupTarget && groupCaptain && isCaptainWalletReplyKeywordRequest\(msg\)\);/);
  assert.match(source, /if \(walletReplyKeywordRequest \|\| \(walletKeywordRequest && topupCardRequest\)\)/);
});

test('wallet replies trigger only for exact approved keywords and legacy phrases', () => {
  const { isCaptainWalletReplyKeywordRequest } = loadWalletHelpers();
  for (const body of ['محفظة', 'محفظه', 'شحن', 'رصيد', 'شحن محفظة', 'شحن محفظه']) {
    assert.equal(isCaptainWalletReplyKeywordRequest({ body }), true, `wallet reply should trigger: ${body}`);
  }
  for (const body of ['بدي رصيد', 'أريد شحن رصيد', 'وين المحفظة', 'مرحبا']) {
    assert.equal(isCaptainWalletReplyKeywordRequest({ body }), false, `wallet reply should not trigger: ${body}`);
  }
});

test('wallet preservation never touches money or order state', () => {
  const start = source.indexOf('const WALLET_KEYWORD_TEXT_PATTERN');
  const end = source.indexOf('function messageHasApprovedGeneralMarker', start);
  const block = source.slice(start, end);
  assert.doesNotMatch(block, /UPDATE\s+users\s+SET\s+wallet_cents|INSERT\s+INTO\s+wallet_ledger|INSERT\s+INTO\s+orders|INSERT\s+INTO\s+order_candidates/);
});
