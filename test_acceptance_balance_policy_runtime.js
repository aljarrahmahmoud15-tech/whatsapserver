'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const Database = require('better-sqlite3');
const { insufficientAcceptanceNotice } = require('./acceptance-balance-policy');

const server = fs.readFileSync('server.js', 'utf8');
const GROUP = 'symbolic-approved-group';
const OTHER_GROUP = 'symbolic-other-group';
const LOW_BALANCE_PERMIT = Symbol('test_low_balance_acceptance_permit');

function sliceBetween(startMarker, endMarker, label = startMarker) {
  const start = server.indexOf(startMarker);
  const end = server.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `${label} source slice exists`);
  return server.slice(start, end);
}

function core(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(?:true|false)_([^_]+@g\.us)_([^_]+)/i);
  return match ? match[2] : raw;
}

function idsEqual(left, right) {
  const leftCore = core(left);
  const rightCore = core(right);
  return Boolean(leftCore && rightCore && leftCore === rightCore);
}

function openNotificationDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-balance-runtime-'));
  const db = new Database(path.join(dir, 'notifications.sqlite'));
  db.exec(`
    CREATE TABLE notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_phone TEXT NOT NULL,
      recipient_role TEXT NOT NULL,
      event TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'pending',
      message_id TEXT,
      source_message_id TEXT,
      idempotency_key TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_notifications_idempotency ON notifications(idempotency_key);
  `);
  return { db, dir };
}

function closeNotificationDb({ db, dir }) {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

test('low-balance deletion permit uses the configured reserve and exact spendable threshold', () => {
  const minimumSource = sliceBetween('function captainWalletMinimumBalanceCents(', '\nfunction walletMinimumBalanceCents', 'wallet minimum helper');
  const permitSource = sliceBetween('function lowBalanceAcceptanceDeletePermitValid(context, groupId)', '\nfunction generalUnapprovedMessageDeletePermitValid', 'low-balance permit');
  const context = {
    LOW_BALANCE_ACCEPTANCE_DELETE_PERMIT: LOW_BALANCE_PERMIT,
    CAPTAIN_WALLET_RESERVE_CENTS: 100,
    CAPTAIN_MIN_BALANCE_CENTS: 0,
    CAPTAIN_RESERVE_LOCK_CENTS: 100,
    configuredRuntimeGroupId: () => GROUP,
    isConfiguredGroup: (groupId) => groupId === GROUP,
  };
  vm.runInNewContext(`${minimumSource}\n${permitSource}\nthis.validate = lowBalanceAcceptanceDeletePermitValid;`, context);
  const base = {
    [LOW_BALANCE_PERMIT]: true,
    policyAction: 'low_balance_acceptance',
    reason: 'insufficient_balance_acceptance',
    candidateId: 71,
    captainId: 9,
    balanceCents: 224,
    requiredCents: 125,
  };
  assert.equal(context.validate(base, GROUP), true, '224 cents cannot cover 125 cents while preserving 100 cents');
  assert.equal(context.validate({ ...base, balanceCents: 225 }, GROUP), false, 'exact 125-cent spendable amount is valid and must not be deleted');
  assert.equal(context.validate({ ...base, balanceCents: 224, requiredCents: 126 }, GROUP), true, 'a configured fee one cent above spendable is rejected');
  assert.equal(context.validate({ ...base, balanceCents: 374, requiredCents: 275 }, GROUP), true, 'special configured fee uses the same reserve-aware rule');
  assert.equal(context.validate({ ...base, balanceCents: 375, requiredCents: 275 }, GROUP), false, 'special configured fee exact threshold is valid');
  assert.equal(context.validate({ ...base, balanceCents: 224, reason: 'unapproved_general_message' }, GROUP), false);
  assert.equal(context.validate(base, OTHER_GROUP), false);
  assert.equal(context.validate({ ...base, [LOW_BALANCE_PERMIT]: false }, GROUP), false);
});

test('insufficient-balance deletion helper passes exact-only context and never fans out to source or other acceptance IDs', async () => {
  const helperSource = sliceBetween('async function deleteAcceptanceMessagesForInsufficientBalance(', '\nasync function reopenOrderAfterInsufficientBalance', 'exact-only deletion helper');
  const calls = [];
  const audits = [];
  const acceptanceId = 'false_symbolic-approved-group@g.us_accept-core_symbolic@lid';
  const sourceId = 'false_symbolic-approved-group@g.us_source-core_symbolic@lid';
  const otherAcceptanceId = 'false_symbolic-approved-group@g.us_other-core_symbolic@lid';
  const context = {
    LOW_BALANCE_ACCEPTANCE_DELETE_PERMIT: LOW_BALANCE_PERMIT,
    insufficientBalanceAcceptanceDeletionEnabled: () => true,
    audit: (...entry) => audits.push(entry),
    sourceMessageIdsEqual: idsEqual,
    serializedMessageId: (message) => message?.id?._serialized || null,
    messageIdCandidates: () => [acceptanceId, sourceId, otherAcceptanceId],
    getWhatsAppMessageByIdVariants: async () => null,
    deleteWhatsAppMessageForEveryone: async (messageId, deletionContext) => {
      calls.push({ messageId, deletionContext });
      return { ok: true, requested: true, revoked: true };
    },
  };
  vm.runInNewContext(`${helperSource}\nthis.deleteAcceptance = deleteAcceptanceMessagesForInsufficientBalance;`, context);
  const result = await context.deleteAcceptance({
    groupId: GROUP,
    messageId: acceptanceId,
    message: { id: { _serialized: acceptanceId } },
    providedMessageIdCandidates: [acceptanceId, sourceId, otherAcceptanceId],
    reason: 'insufficient_balance_acceptance',
    candidateId: 71,
    captainId: 9,
    candidateSourceMessageId: sourceId,
    balanceCents: 224,
    requiredCents: 125,
  });
  assert.equal(result.deletionStatus, 'deleted');
  assert.equal(result.deletionResult.deletedCount, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].messageId, acceptanceId);
  assert.equal(calls[0].deletionContext.exactAcceptanceOnly, true);
  assert.equal(calls[0].deletionContext.policyAction, 'low_balance_acceptance');
  assert.equal(calls[0].deletionContext.candidateId, 71);
  assert.equal(calls[0].deletionContext.captainId, 9);
  assert.deepEqual(calls[0].deletionContext.messageIdCandidates, [acceptanceId]);
  assert.equal(calls[0].deletionContext.candidateSourceMessageId, undefined, 'source identity is not forwarded as a deletable ID');
  assert.ok(audits.every((entry) => entry[3]?.financialMutation === false), 'deletion bookkeeping has no financial mutation');

  const sourceOnly = await context.deleteAcceptance({
    groupId: GROUP,
    messageId: sourceId,
    providedMessageIdCandidates: [sourceId],
    reason: 'insufficient_balance_acceptance',
    candidateId: 71,
    captainId: 9,
    candidateSourceMessageId: sourceId,
    balanceCents: 224,
    requiredCents: 125,
  });
  assert.equal(sourceOnly.deletionStatus, 'failed');
  assert.equal(sourceOnly.deletionResult.attemptedCount, 0);
  assert.equal(calls.length, 1, 'source message is never sent to the deletion path');
});

test('private notice is canonical, idempotent, single-flight, and truthful on delivery failure', async () => {
  const fixture = openNotificationDb();
  try {
    const captainHelperSource = sliceBetween('const insufficientBalanceCaptainNotificationInFlight = new Set();', '\nconst insufficientBalanceGroupNotificationInFlight', 'private captain notice helper');
    const sent = [];
    const audits = [];
    let sendMode = 'sent';
    let gate = null;
    const context = {
      db: fixture.db,
      phoneWithCountry: () => 'symbolic-captain',
      isValidJordanPhone: () => true,
      messageIdCore: core,
      insufficientAcceptanceNotice,
      captainWalletMinimumBalanceCents: () => 100,
      resolveWhatsAppRecipientId: async () => 'symbolic-recipient',
      sendWhatsAppAtMostOnce: async (target, content) => {
        sent.push({ target, content });
        if (gate) await gate;
        if (sendMode === 'throw') throw new Error('symbolic-send-failure');
        if (sendMode === 'failed') return { status: 'failed', message: null };
        return { status: 'sent', message: { id: { _serialized: `symbolic-sent-${sent.length}` } } };
      },
      now: () => '2026-12-03T17:00:00.000Z',
      audit: (...entry) => audits.push(entry),
    };
    vm.runInNewContext(`${captainHelperSource}\nthis.notify = notifyCaptainInsufficientAcceptanceBalance;`, context);

    const captain = { id: 9, phone: 'symbolic-phone', name: 'كابتن رمزي' };
    const pn = 'false_symbolic-approved-group@g.us_notice-core_symbolic@c.us';
    const lid = 'false_symbolic-approved-group@g.us_notice-core_symbolic@lid';
    const args = (sourceMessageId) => ({
      captain,
      sourceMessageId,
      publicTripNo: 'symbolic-trip',
      balanceCents: 224,
      requiredCents: 125,
      minimumBalanceCents: 100,
      deletionStatus: 'deleted',
    });

    const first = await context.notify(args(pn));
    assert.equal(first.status, 'sent');
    assert.equal(sent.length, 1);
    assert.match(sent[0].content, /عمولة الطلب فقط: 1\.25 د\.أ\./);
    assert.doesNotMatch(sent[0].content, /رصيدك الحالي|الرصيد المتاح للعمولة/);
    assert.match(sent[0].content, /تم حذف رسالة/);
    assert.match(sent[0].content, /مروان\nالبنك العربي الاسلامي\nDARBRIHAN\nبشار نصيرات/);
    assert.ok(sent[0].content.endsWith('وصلني الآن'));
    assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM notifications').get().count, 1);

    const canonicalDuplicate = await context.notify(args(lid));
    assert.equal(canonicalDuplicate.status, 'already_sent');
    assert.equal(sent.length, 1, 'PN/LID variants share one canonical idempotency key');

    gate = new Promise((resolve) => { context.releaseGate = resolve; });
    const inFlightCore = 'false_symbolic-approved-group@g.us_notice-inflight_symbolic@c.us';
    const firstFlight = context.notify(args(inFlightCore));
    await Promise.resolve();
    const duplicateFlight = await context.notify(args('false_symbolic-approved-group@g.us_notice-inflight_symbolic@lid'));
    assert.equal(duplicateFlight.status, 'already_in_flight');
    assert.equal(sent.length, 2);
    context.releaseGate();
    assert.equal((await firstFlight).status, 'sent');
    gate = null;

    sendMode = 'failed';
    const failed = await context.notify(args('false_symbolic-approved-group@g.us_notice-failed_symbolic@c.us'));
    assert.equal(failed.status, 'failed');
    const failedRow = fixture.db.prepare("SELECT delivery_status,message FROM notifications WHERE source_message_id LIKE '%failed%'").get();
    assert.equal(failedRow.delivery_status, 'failed');
    assert.match(failedRow.message, /لم يتأكد حذف رسالة|تم حذف رسالة/);
    assert.equal(fixture.db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE delivery_status='sent'").get().count, 2);

    sendMode = 'throw';
    const thrown = await context.notify(args('false_symbolic-approved-group@g.us_notice-thrown_symbolic@c.us'));
    assert.equal(thrown.status, 'failed');
    assert.equal(fixture.db.prepare("SELECT delivery_status FROM notifications WHERE source_message_id LIKE '%thrown%'").get().delivery_status, 'failed');
    assert.ok(audits.every((entry) => entry[3]?.financialMutation === false), 'private notification audits remain non-financial');
  } finally {
    closeNotificationDb(fixture);
  }
});

console.log('acceptance balance runtime slices: reserve permit, exact-only deletion, canonical private notice, single-flight, and failure receipts verified');
