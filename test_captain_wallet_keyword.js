const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');

const APPROVED_CAPTAIN_LINK = 'https://alwatan-vip-frankfurt-dvlp.onrender.com/captain?mode=login';
const APPROVED_WALLET_TEXT = ['عمر الشرمان', 'Orange', '0775200256', 'الاتحاد FADI137137', 'فادي الجراح'].join('\n');

function walletInstructionsFromSource() {
  assert.match(source, /const CAPTAIN_WALLET_TOPUP_INSTRUCTIONS = \[/, 'wallet instruction constant exists');
  assert.match(source, /const CAPTAIN_WALLET_TOPUP_INSTRUCTIONS = \[\s*\n\s*"عمر الشرمان",\s*\n\s*"Orange",\s*\n\s*"0775200256",\s*\n\s*"الاتحاد FADI137137",\s*\n\s*"فادي الجراح",/,
    'the reply is the wallet holder, the Orange brand, the approved number, the bank alias and the bank holder');
  return APPROVED_WALLET_TEXT;
}

async function runGroupInstruction({ groupId, instructions }) {
  const sentMessages = [];
  const sqlStatements = [];
  const audits = [];
  const db = {
    prepare(sql) {
      sqlStatements.push(sql);
      return {
        get() { return null; },
        run() { return { lastInsertRowid: 17, changes: 1 }; },
      };
    },
  };
  const context = {
    CAPTAIN_WALLET_TOPUP_INSTRUCTIONS: instructions,
    captainWalletInstructionInFlight: new Set(),
    db,
    isOfficialGroupTarget: (target) => target === 'approved-group@g.us',
    client: {},
    isReady: true,
    sendWhatsAppAtMostOnce: async (to, text) => {
      sentMessages.push({ to, text });
      return { status: 'sent', message: { id: { _serialized: 'fixture-message' } } };
    },
    now: () => 'fixture-time',
    audit: (...args) => audits.push(args),
  };
  const start = source.indexOf('async function sendCaptainWalletTopupGroupInstructions');
  const end = source.indexOf('\nfunction ownerNotificationPhones()', start);
  assert.ok(start >= 0 && end > start, 'group wallet sender exists');
  const handler = source.slice(start, end);
  const helpersStart = source.indexOf('function captainWalletCardHeading');
  const helpersEnd = source.indexOf('// «يرد عليه مباشرة»', helpersStart);
  const helpers = source.slice(helpersStart, helpersEnd);
  const result = await vm.runInNewContext(
    `${helpers}\n${handler}\nsendCaptainWalletTopupGroupInstructions({ groupId: ${JSON.stringify(groupId)}, sourceMessageId: 'fixture-source' })`,
    context,
    { timeout: 1000 },
  );
  return { result, sentMessages, sqlStatements, audits };
}

test('wallet instructions are fixed to the approved Omar account only', () => {
  const configured = walletInstructionsFromSource();
  assert.equal(configured, APPROVED_WALLET_TEXT);
  assert.equal((configured.match(/^Orange$/gm) || []).length, 1);
  assert.deepEqual(configured.split('\n'), ['عمر الشرمان', 'Orange', '0775200256', 'الاتحاد FADI137137', 'فادي الجراح'],
    'the wallet reply is the holder, the Orange brand, the approved number, the bank alias and the bank holder');
  assert.doesNotMatch(configured, /captain\?mode=login/, 'the captain link is no longer part of the wallet reply');
  assert.match(configured, /\n0775200256\n/, 'the approved Omar Al-Sharman wallet number is present');
  assert.doesNotMatch(configured, /0779110123|0775969880|0796229162|0787100977/,
    'no other wallet number may leak into the reply');
  assert.doesNotMatch(source, /process\.env\.CAPTAIN_WALLET_TOPUP_INSTRUCTIONS/,
    'a stale environment variable must not override the approved single-account reply');
});

test('captain wallet keyword sends configured instructions only to the approved group without financial mutation', async () => {
  const instructions = walletInstructionsFromSource();

  const allowed = await runGroupInstruction({ groupId: 'approved-group@g.us', instructions });
  assert.equal(allowed.result.status, 'sent');
  assert.equal(allowed.sentMessages.length, 1);
  assert.equal(allowed.sentMessages[0].to, 'approved-group@g.us');
  assert.equal(allowed.sentMessages[0].text, APPROVED_WALLET_TEXT);
  assert.equal((allowed.sentMessages[0].text.match(/^Orange$/gm) || []).length, 1);
  assert.equal(allowed.sqlStatements.every((sql) => /notifications/i.test(sql)), true);
  assert.equal(allowed.sqlStatements.some((sql) => /UPDATE\s+users\s+SET\s+wallet_cents|INSERT\s+INTO\s+wallet_ledger/i.test(sql)), false);
  assert.equal(allowed.audits[0][3].financialMutation, false);
  assert.equal(allowed.audits[0][3].walletMutation, false);

  const blocked = await runGroupInstruction({ groupId: 'other-group@g.us', instructions });
  assert.equal(blocked.result.status, 'blocked');
  assert.equal(blocked.sentMessages.length, 0);
  assert.equal(blocked.sqlStatements.length, 0);
});

test('wallet trigger wiring remains captain-only and uses the official-group sender', () => {
  assert.match(source, /const captain = findActiveRegisteredUser\(phone\);/);
  assert.match(source, /if \(captain && \/\^\(محفظة\|محفظه\|شحن محفظة\|شحن محفظه\)\$\/\.test\(normalized\)\)/);
  assert.match(source, /async function sendCaptainWalletTopupGroupInstructions\(\{ groupId, sourceMessageId = null, senderPhone = null, captainName = null, ticketCode = null \}\)/);
  assert.match(source, /const officialGroupTarget = typeof isOfficialGroupTarget === "function" && isOfficialGroupTarget\(groupId\);/);
  assert.match(source, /if \(officialGroupTarget && groupCaptain && \/\^\(محفظة\|محفظه\|شحن محفظة\|شحن محفظه\)\$\/\.test\(normalizedGroupBody\)/);
  assert.match(source, /await sendCaptainWalletTopupGroupInstructions\(\{ groupId, sourceMessageId:/);
  assert.match(source, /group\.captain\.wallet\.topup_instructions/);

  const handlerStart = source.indexOf('async function sendCaptainWalletTopupInstructions');
  const handlerEnd = source.indexOf('function ownerNotificationPhones', handlerStart);
  const handler = source.slice(handlerStart, handlerEnd);
  assert.doesNotMatch(handler, /UPDATE users SET wallet_cents/);
  assert.doesNotMatch(handler, /INSERT INTO wallet_ledger/);
  assert.doesNotMatch(handler, /sendMessage\([^\n]*@g\.us/);
  assert.match(handler, /financialMutation: false/);
  assert.match(handler, /groupMutation: false/);
  assert.match(handler, /walletMutation: false/);
});

test('wallet keyword is captain-only and does not mutate wallet or group state', () => {
  assert.match(source, /const captain = findActiveRegisteredUser\(phone\);/);
  assert.match(source, /if \(captain && \/\^\(محفظة\|محفظه\|شحن محفظة\|شحن محفظه\)\$\/.test\(normalized\)\)/);
  assert.match(source, /async function sendCaptainWalletTopupGroupInstructions\(\{ groupId, sourceMessageId = null, senderPhone = null, captainName = null, ticketCode = null \}\)/);
  assert.match(source, /const officialGroupTarget = typeof isOfficialGroupTarget === "function" && isOfficialGroupTarget\(groupId\);/);
  assert.match(source, /if \(officialGroupTarget && groupCaptain && \/\^\(محفظة\|محفظه\|شحن محفظة\|شحن محفظه\)\$\/.test\(normalizedGroupBody\)/);
  assert.match(source, /group\.captain\.wallet\.topup_instructions/);
  const handlerStart = source.indexOf('async function sendCaptainWalletTopupInstructions');
  const handlerEnd = source.indexOf('function ownerNotificationPhones', handlerStart);
  const handler = source.slice(handlerStart, handlerEnd);
  assert.doesNotMatch(handler, /UPDATE users SET wallet_cents/);
  assert.doesNotMatch(handler, /INSERT INTO wallet_ledger/);
  assert.doesNotMatch(handler, /sendMessage\([^\n]*@g\.us/);
  assert.match(handler, /financialMutation: false/);
  assert.match(handler, /groupMutation: false/);
  assert.match(handler, /walletMutation: false/);
});
