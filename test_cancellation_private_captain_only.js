const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const { test } = require('node:test');

const source = fs.readFileSync('./server.js', 'utf8');
const notificationStart = source.indexOf('const cancellationPartyNotificationInFlight = new Set();');
const notificationEnd = source.indexOf('async function deleteAcceptanceMessagesForInsufficientBalance(', notificationStart);
const groupSenderStart = source.indexOf('async function sendFinalBookingCancellation(');
const groupSenderEnd = source.indexOf('\nfunction formatAcceptance(', groupSenderStart);
assert.ok(notificationStart >= 0 && notificationEnd > notificationStart);
assert.ok(groupSenderStart >= 0 && groupSenderEnd > groupSenderStart);

const notificationHelpers = source.slice(notificationStart, notificationEnd);
const groupSender = source.slice(groupSenderStart, groupSenderEnd);

test('order cancellations notify only the executor captain privately; group cancellation card is suppressed', async (t) => {
  const databasePath = path.join(os.tmpdir(), `cancel-private-captain-${process.pid}-${crypto.randomBytes(5).toString('hex')}.sqlite`);
  const db = new Database(databasePath);
  t.after(() => {
    db.close();
    fs.rmSync(databasePath, { force: true });
  });
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT NOT NULL, name TEXT, role TEXT);
    CREATE TABLE notifications(
      id INTEGER PRIMARY KEY AUTOINCREMENT, recipient_phone TEXT NOT NULL, recipient_role TEXT NOT NULL,
      event TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL, delivery_status TEXT NOT NULL,
      source_message_id TEXT, idempotency_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, message_id TEXT
    );
    INSERT INTO users(id,phone,name,role) VALUES
      (2,'fixture-producer-phone','Fixture producer','captain'),
      (3,'fixture-executor-phone','Fixture executor','captain');
  `);
  const sentDirectMessages = [];
  const audits = [];
  const groupSends = [];
  const context = {
    db,
    cancellationPartyNotificationInFlight: new Set(),
    phoneWithCountry: (phone) => String(phone || ''),
    isValidJordanPhone: (phone) => ['fixture-producer-phone', 'fixture-executor-phone'].includes(String(phone || '')),
    resolveWhatsAppRecipientId: async (phone) => `private:${phone}`,
    sendWhatsAppAtMostOnce: async (recipientId, message) => {
      sentDirectMessages.push({ recipientId, message });
      return { status: 'sent', message: { id: { _serialized: `fixture-message-${sentDirectMessages.length}` } } };
    },
    serializedMessageId: (message) => message?.id?._serialized || null,
    now: () => '2026-11-28T18:00:00.000Z',
    audit: (...entry) => audits.push(entry),
    sendServer2DirectAtMostOnce: async (...args) => { groupSends.push(args); return { id: 'should-not-send' }; },
    client: { sendMessage: async (...args) => { groupSends.push(args); return { id: 'should-not-send' }; } },
  };
  vm.runInNewContext(
    `${notificationHelpers}\n${groupSender}\nthis.api = { notifyOrderCancellationParty, notifyOrderCancellationCaptain, notifyPendingOrderCancellationCaptain, sendFinalBookingCancellation };`,
    context,
    { timeout: 3000 },
  );
  const api = context.api;
  const producer = { id: 2, phone: 'fixture-producer-phone', name: 'Fixture producer', role: 'captain' };
  const captain = { id: 3, phone: 'fixture-executor-phone', name: 'Fixture executor', role: 'captain' };
  const order = { id: 7, order_no: 7001, accepted_message_id: 'fixture-acceptance-message' };

  const settledNotice = await api.notifyOrderCancellationCaptain({ order, captain, producer, reason: 'producer_thumb_removed' });
  assert.equal(settledNotice.status, 'sent');
  assert.equal(sentDirectMessages.length, 1);
  assert.equal(sentDirectMessages[0].recipientId, 'private:fixture-executor-phone');
  assert.match(sentDirectMessages[0].message, /تمت إعادة العمولة إلى رصيدك/);
  assert.deepEqual(db.prepare('SELECT recipient_phone,recipient_role,event,delivery_status FROM notifications').all(), [
    { recipient_phone: 'fixture-executor-phone', recipient_role: 'captain', event: 'order.cancellation.reversal.executor', delivery_status: 'sent' },
  ]);

  const repeatedSettledNotice = await api.notifyOrderCancellationCaptain({ order, captain, reason: 'producer_thumb_removed' });
  assert.equal(repeatedSettledNotice.status, 'already_sent', 'retry does not create another captain notice');
  assert.equal(sentDirectMessages.length, 1);

  const producerNotice = await api.notifyOrderCancellationParty({ order, recipient: producer, role: 'producer', reason: 'producer_thumb_removed' });
  assert.equal(producerNotice.status, 'suppressed', 'the producer is not sent a cancellation message');
  assert.equal(sentDirectMessages.length, 1);

  const candidate = { id: 8, public_trip_no: 8008, pending_captain_user_id: captain.id, source_message_id: 'fixture-price-message' };
  const acceptance = { captain_user_id: captain.id, acceptance_message_id: 'fixture-pending-acceptance' };
  const pendingNotice = await api.notifyPendingOrderCancellationCaptain({ candidate, acceptance, reason: 'producer_thumb_removed' });
  assert.equal(pendingNotice.status, 'sent');
  assert.equal(sentDirectMessages.length, 2);
  assert.equal(sentDirectMessages[1].recipientId, 'private:fixture-executor-phone');
  assert.match(sentDirectMessages[1].message, /إلغاء الطلب رقم #8008/);
  assert.match(sentDirectMessages[1].message, /لا توجد تسوية مالية أو عمولة/);
  assert.doesNotMatch(sentDirectMessages[1].message, /إعادة العمولة/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM notifications').get().count, 2);

  const groupResult = await api.sendFinalBookingCancellation('fixture-group@g.us', order);
  assert.equal(groupResult, null);
  assert.equal(groupSends.length, 0, 'no cancellation message is sent to the group');
  assert.equal(sentDirectMessages.length, 2, 'group-card suppression does not alter private captain notices');
  assert.ok(audits.some((entry) => entry[0] === 'notification.order.cancellation_card.suppressed' && entry[3].groupNotification === false));
});
