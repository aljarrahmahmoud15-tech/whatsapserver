const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');
const start = source.indexOf('async function sendCaptainStatusText');
const end = source.indexOf('const customerStatusNotificationInFlight', start);
assert.ok(start >= 0 && end > start, 'captain settlement receipt helpers exist');
const helpers = source.slice(start, end);

function createHarness({ receiptEnabled = true, captainStatusEnabled = false } = {}) {
  const notifications = new Map();
  const sentMessages = [];
  const sqlStatements = [];
  const audits = [];
  let sequence = 0;
  const db = {
    prepare(sql) {
      sqlStatements.push(sql);
      if (/^\s*SELECT id,delivery_status,message_id FROM notifications WHERE idempotency_key=\? LIMIT 1/.test(sql)) {
        return { get(key) { return notifications.get(key) || null; } };
      }
      if (/^\s*INSERT INTO notifications/.test(sql)) {
        return {
          run(...args) {
            const key = String(args[5] || '');
            if (notifications.has(key)) throw new Error('UNIQUE constraint failed: notifications.idempotency_key');
            sequence += 1;
            const row = { id: sequence, delivery_status: 'pending', message_id: null };
            notifications.set(key, row);
            return { lastInsertRowid: sequence, changes: 1 };
          },
        };
      }
      if (/^\s*UPDATE notifications SET recipient_phone=/.test(sql)) {
        return {
          run(...args) {
            const id = Number(args.at(-1));
            for (const row of notifications.values()) if (row.id === id) Object.assign(row, { delivery_status: 'pending' });
            return { changes: 1 };
          },
        };
      }
      if (/^\s*UPDATE notifications SET delivery_status=\?/.test(sql)) {
        return {
          run(status, messageId, id) {
            for (const row of notifications.values()) if (row.id === Number(id)) Object.assign(row, { delivery_status: status, message_id: messageId });
            return { changes: 1 };
          },
        };
      }
      throw new Error(`Unexpected SQL in isolated test: ${sql}`);
    },
  };
  const context = {
    CAPTAIN_STATUS_NOTICE_MAX_LENGTH: 70,
    CAPTAIN_SETTLEMENT_RECEIPT_MAX_LENGTH: 600,
    CAPTAIN_STATUS_NOTIFICATIONS_ENABLED: true,
    CAPTAIN_STATUS_TEST_ALLOWLIST: new Set(),
    captainStatusNotificationInFlight: new Set(),
    notificationEnabled: (name) => name === 'captainSettlementReceipt' ? receiptEnabled : captainStatusEnabled,
    db,
    client: {},
    isReady: true,
    phoneWithCountry: (phone) => {
      const digits = String(phone || '').replace(/\D/g, '');
      return digits.startsWith('0') ? `962${digits.slice(1)}` : digits;
    },
    isValidJordanPhone: (phone) => /^9627\d{8}$/.test(String(phone || '')),
    money: (cents) => (Number(cents || 0) / 100).toFixed(2),
    now: () => '2026-12-04T19:00:00.000Z',
    audit: (...args) => audits.push(args),
    resolveWhatsAppRecipientId: async (phone) => `${phone}@c.us`,
    sendWhatsAppAtMostOnce: async (to, text) => {
      sentMessages.push({ to, text });
      return { status: 'sent', message: { id: { _serialized: `fixture-${sentMessages.length}` } } };
    },
  };
  return { context, notifications, sentMessages, sqlStatements, audits };
}

function runReceipt(harness, args) {
  return vm.runInNewContext(
    `${helpers}\nsendCaptainSettlementReceipt(${JSON.stringify(args)})`,
    harness.context,
    { timeout: 2000 },
  );
}

function baseArgs(overrides = {}) {
  return {
    order: {
      id: 501,
      order_no: 11582,
      price_cents: 1000,
      origin: 'اربد',
      destination: 'المنارة',
      producer_cents: 900,
      accepted_message_id: 'acceptance-fixture',
    },
    captain: { id: 42, phone: '0770000042', role: 'captain', is_bot: 0, name: 'كابتن اختبار' },
    chargedWallet: { id: 42, wallet_cents: 4800, role: 'captain', is_bot: 0 },
    settlement: { confirmingCaptainFeeCents: 200 },
    ...overrides,
  };
}

test('captain settlement receipt uses the approved Arabic format and the settlement fee', async () => {
  const harness = createHarness();
  const result = await runReceipt(harness, baseArgs());
  assert.equal(result.status, 'sent');
  assert.equal(harness.sentMessages.length, 1);
  assert.equal(harness.sentMessages[0].to, '962770000042@c.us');
  assert.equal(harness.sentMessages[0].text, [
    'تم تنفيذ الطلب #11582',
    'المسار: اربد ← المنارة',
    'قيمة الطلب: 10.00 د.أ',
    'تم خصم 2.00 د.أ من محفظتك (عمولة تنفيذ الطلب).',
    'الرصيد المتبقي: 48.00 د.أ',
    'لا يوجد أي خصم آخر على هذا الطلب.',
  ].join('\n'));
  assert.ok(harness.sentMessages[0].text.length > 70, 'the approved receipt is intentionally longer than the short status notices');
  assert.equal(harness.notifications.size, 1);
  assert.equal(harness.notifications.get('ORDER-EXECUTED-CAPTAIN-501-42').delivery_status, 'sent');
  assert.equal(harness.sqlStatements.some((sql) => /UPDATE\s+users\s+SET\s+wallet_cents|INSERT\s+INTO\s+wallet_ledger/i.test(sql)), false);
});

test('captain settlement receipt does not use producer_cents as the deducted amount', async () => {
  const harness = createHarness();
  await runReceipt(harness, baseArgs({ settlement: { confirmingCaptainFeeCents: 150 } }));
  assert.match(harness.sentMessages[0].text, /تم خصم 1\.50 د\.أ من محفظتك/);
  assert.doesNotMatch(harness.sentMessages[0].text, /9\.00 د\.أ من محفظتك/);
});

test('captain settlement receipt is idempotent once per order and captain', async () => {
  const harness = createHarness();
  await runReceipt(harness, baseArgs());
  const duplicate = await runReceipt(harness, baseArgs({ chargedWallet: { id: 42, wallet_cents: 4600, role: 'captain', is_bot: 0 } }));
  assert.equal(duplicate.status, 'sent');
  assert.equal(duplicate.duplicate, true);
  assert.equal(harness.sentMessages.length, 1);
  assert.equal(harness.notifications.size, 1);
});

test('captain settlement receipt is suppressed only when its own setting is disabled', async () => {
  const harness = createHarness({ receiptEnabled: false, captainStatusEnabled: true });
  const result = await runReceipt(harness, baseArgs());
  assert.equal(result.status, 'suppressed');
  assert.equal(result.reason, 'owner_settlement_receipt_setting_disabled');
  assert.equal(harness.sentMessages.length, 0);
  assert.equal(harness.notifications.size, 0);
});

test('captain settlement receipt never targets the bot or company wallet', async () => {
  for (const captain of [
    { id: 42, phone: '0770000042', role: 'captain', is_bot: 1 },
    { id: 42, phone: '0770000042', role: 'company', is_bot: 0 },
  ]) {
    const harness = createHarness();
    const result = await runReceipt(harness, baseArgs({ captain }));
    assert.equal(result.status, 'skipped');
    assert.equal(result.reason, 'not_human_executor');
    assert.equal(harness.sentMessages.length, 0);
  }
});

test('captain settlement receipt never reports a balance from a different wallet', async () => {
  const harness = createHarness();
  const result = await runReceipt(harness, baseArgs({ chargedWallet: { id: 99, wallet_cents: 4800 } }));
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'charged_wallet_not_executor');
  assert.equal(harness.sentMessages.length, 0);
});

test('captain settlement receipt is not sent without an accepted settlement', async () => {
  for (const settlement of [null, {}, { confirmingCaptainFeeCents: null }]) {
    const harness = createHarness();
    const result = await runReceipt(harness, baseArgs({ settlement }));
    assert.equal(result.status, 'skipped');
    assert.equal(result.reason, 'missing_settlement');
    assert.equal(harness.sentMessages.length, 0);
  }
});
