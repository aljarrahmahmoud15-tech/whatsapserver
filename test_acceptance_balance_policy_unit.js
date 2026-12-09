'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const {
  rejectAcceptanceForBalance,
  insufficientAcceptanceNotice,
} = require('./acceptance-balance-policy');

const GROUP = 'symbolic-approved-group';
const STAMP = '2026-12-03T17:00:00.000Z';
const MINIMUM = 100;
const REQUIRED = 125;

function openFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptance-balance-policy-'));
  const db = new Database(path.join(dir, 'fixture.sqlite'));
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      role TEXT NOT NULL,
      wallet_cents INTEGER NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'active',
      group_membership_state TEXT NOT NULL DEFAULT 'member'
    );
    CREATE TABLE order_candidates (
      id INTEGER PRIMARY KEY,
      group_id TEXT NOT NULL,
      status TEXT NOT NULL,
      final_order_id INTEGER,
      source_message_id TEXT NOT NULL,
      pending_captain_user_id INTEGER,
      pending_message_id TEXT,
      pending_at TEXT,
      lifecycle_stage TEXT,
      lifecycle_blocker TEXT,
      lifecycle_updated_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE order_candidate_acceptances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL,
      captain_user_id INTEGER NOT NULL,
      acceptance_message_id TEXT NOT NULL,
      acceptance_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      source_message_id TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE group_memberships (
      id INTEGER PRIMARY KEY,
      group_id TEXT NOT NULL,
      captain_user_id INTEGER NOT NULL,
      membership_status TEXT NOT NULL
    );
  `);
  return { db, dir };
}

function closeFixture({ db, dir }) {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

function addUser(db, id, walletCents = 500) {
  db.prepare("INSERT INTO users(id,role,wallet_cents) VALUES(?, 'captain', ?)").run(id, walletCents);
}

function addCandidate(db, {
  id,
  status = 'candidate',
  sourceMessageId = `source-${id}`,
  finalOrderId = null,
  pendingCaptainUserId = null,
  pendingMessageId = null,
  pendingAt = null,
} = {}) {
  db.prepare(`INSERT INTO order_candidates(
    id,group_id,status,final_order_id,source_message_id,pending_captain_user_id,
    pending_message_id,pending_at,lifecycle_stage,lifecycle_blocker,lifecycle_updated_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, GROUP, status, finalOrderId, sourceMessageId, pendingCaptainUserId,
    pendingMessageId, pendingAt, 'acceptance_pending', 'awaiting_authorized_thumb', STAMP, STAMP,
  );
}

function addAcceptance(db, {
  candidateId,
  captainId,
  messageId,
  mode = 'quoted',
  status = 'pending',
  createdAt = STAMP,
} = {}) {
  db.prepare(`INSERT INTO order_candidate_acceptances(
    candidate_id,captain_user_id,acceptance_message_id,acceptance_mode,status,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?)`).run(candidateId, captainId, messageId, mode, status, createdAt, createdAt);
}

function core(value) {
  const raw = String(value || '');
  const match = raw.match(/^(?:true|false)_([^_]+@g\.us)_([^_]+)/i);
  return match ? match[2] : raw;
}

function idsEqual(left, right) {
  const leftCore = core(left);
  const rightCore = core(right);
  return Boolean(leftCore && rightCore && leftCore === rightCore);
}

function reject(db, args) {
  return rejectAcceptanceForBalance(db, {
    groupId: GROUP,
    balanceCents: 224,
    requiredCents: REQUIRED,
    minimumBalanceCents: MINIMUM,
    stamp: STAMP,
    idsEqual,
    ...args,
  });
}

test('initial low-balance rejection inserts one durable rejected row and reopens the candidate', () => {
  const fixture = openFixture();
  try {
    addUser(fixture.db, 11, 224);
    addCandidate(fixture.db, { id: 1, status: 'candidate', sourceMessageId: 'source-1' });
    fixture.db.prepare("INSERT INTO group_memberships(id,group_id,captain_user_id,membership_status) VALUES(1,?,?, 'member')").run(GROUP, 11);
    const beforeUsers = fixture.db.prepare('SELECT * FROM users').all();
    const beforeOrders = fixture.db.prepare('SELECT * FROM orders').all();
    const beforeMemberships = fixture.db.prepare('SELECT * FROM group_memberships').all();

    const result = reject(fixture.db, { candidateId: 1, captainId: 11, messageId: 'acceptance-1' });

    assert.equal(result.state, 'rejected');
    assert.equal(result.financialMutation, false);
    assert.deepEqual(fixture.db.prepare('SELECT status,captain_user_id,acceptance_message_id,acceptance_mode FROM order_candidate_acceptances').all(), [
      { status: 'rejected', captain_user_id: 11, acceptance_message_id: 'acceptance-1', acceptance_mode: 'quoted' },
    ]);
    const candidate = fixture.db.prepare('SELECT * FROM order_candidates WHERE id=1').get();
    assert.equal(candidate.status, 'candidate');
    assert.equal(candidate.pending_captain_user_id, null);
    assert.equal(candidate.pending_message_id, null);
    assert.equal(candidate.source_message_id, 'source-1');
    assert.equal(candidate.lifecycle_stage, 'candidate_reopened');
    assert.deepEqual(fixture.db.prepare('SELECT * FROM users').all(), beforeUsers, 'wallet/account rows remain unchanged');
    assert.deepEqual(fixture.db.prepare('SELECT * FROM orders').all(), beforeOrders, 'settlement/order rows remain unchanged');
    assert.deepEqual(fixture.db.prepare('SELECT * FROM group_memberships').all(), beforeMemberships, 'membership rows remain unchanged');
  } finally {
    closeFixture(fixture);
  }
});

test('rejecting the selected captain releases the next pending captain without replacing another valid selection', () => {
  const fixture = openFixture();
  try {
    addUser(fixture.db, 11, 224);
    addUser(fixture.db, 12, 500);
    addCandidate(fixture.db, {
      id: 2,
      status: 'pending',
      sourceMessageId: 'source-2',
      pendingCaptainUserId: 11,
      pendingMessageId: 'acceptance-a',
      pendingAt: STAMP,
    });
    addAcceptance(fixture.db, { candidateId: 2, captainId: 11, messageId: 'acceptance-a', status: 'selected' });
    addAcceptance(fixture.db, { candidateId: 2, captainId: 12, messageId: 'acceptance-b', status: 'pending', createdAt: '2026-12-03T17:01:00.000Z' });

    const result = reject(fixture.db, { candidateId: 2, captainId: 11, messageId: 'acceptance-a' });

    assert.equal(result.state, 'rejected');
    assert.deepEqual(fixture.db.prepare('SELECT captain_user_id,acceptance_message_id,status FROM order_candidate_acceptances ORDER BY id').all(), [
      { captain_user_id: 11, acceptance_message_id: 'acceptance-a', status: 'rejected' },
      { captain_user_id: 12, acceptance_message_id: 'acceptance-b', status: 'pending' },
    ]);
    const candidate = fixture.db.prepare('SELECT status,pending_captain_user_id,pending_message_id,lifecycle_stage FROM order_candidates WHERE id=2').get();
    assert.deepEqual(candidate, {
      status: 'pending',
      pending_captain_user_id: 12,
      pending_message_id: 'acceptance-b',
      lifecycle_stage: 'acceptance_pending',
    });
  } finally {
    closeFixture(fixture);
  }
});

test('finalized candidates, source-message identity, and already-settled sources are protected', () => {
  const cases = [
    { id: 3, finalOrderId: 9001, messageId: 'acceptance-finalized', sourceMessageId: 'source-finalized' },
    {
      id: 4,
      messageId: 'false_symbolic-approved-group@g.us_source-protected_symbolic@c.us',
      sourceMessageId: 'false_symbolic-approved-group@g.us_source-protected_symbolic@lid',
    },
    { id: 5, messageId: 'acceptance-settled', sourceMessageId: 'source-settled', settled: true },
  ];
  for (const fixtureCase of cases) {
    const fixture = openFixture();
    try {
      addUser(fixture.db, 13, 224);
      addCandidate(fixture.db, {
        id: fixtureCase.id,
        status: 'pending',
        finalOrderId: fixtureCase.finalOrderId || null,
        sourceMessageId: fixtureCase.sourceMessageId,
        pendingCaptainUserId: 13,
        pendingMessageId: fixtureCase.messageId,
      });
      addAcceptance(fixture.db, { candidateId: fixtureCase.id, captainId: 13, messageId: fixtureCase.messageId, status: 'pending' });
      if (fixtureCase.settled) {
        fixture.db.prepare("INSERT INTO orders(id,source_message_id,status) VALUES(?,?, 'completed')").run(700 + fixtureCase.id, fixtureCase.sourceMessageId);
      }
      const beforeCandidate = fixture.db.prepare('SELECT * FROM order_candidates WHERE id=?').get(fixtureCase.id);
      const beforeAcceptance = fixture.db.prepare('SELECT * FROM order_candidate_acceptances WHERE candidate_id=?').all(fixtureCase.id);

      const result = reject(fixture.db, { candidateId: fixtureCase.id, captainId: 13, messageId: fixtureCase.messageId });

      assert.equal(result.state, 'protected', JSON.stringify(fixtureCase));
      assert.deepEqual(fixture.db.prepare('SELECT * FROM order_candidates WHERE id=?').get(fixtureCase.id), beforeCandidate);
      assert.deepEqual(fixture.db.prepare('SELECT * FROM order_candidate_acceptances WHERE candidate_id=?').all(fixtureCase.id), beforeAcceptance);
    } finally {
      closeFixture(fixture);
    }
  }
});

test('same acceptance identity across symbolic PN/LID variants is rejected exactly once', () => {
  const fixture = openFixture();
  try {
    const lid = 'false_symbolic-approved-group@g.us_acceptance-variant_symbolic@lid';
    const pn = 'false_symbolic-approved-group@g.us_acceptance-variant_symbolic@c.us';
    addUser(fixture.db, 14, 224);
    addCandidate(fixture.db, { id: 6, status: 'pending', sourceMessageId: 'source-6', pendingCaptainUserId: 14, pendingMessageId: lid });
    addAcceptance(fixture.db, { candidateId: 6, captainId: 14, messageId: lid, status: 'pending' });

    const result = reject(fixture.db, { candidateId: 6, captainId: 14, messageId: pn, acceptanceMode: 'unquoted' });

    assert.equal(result.state, 'rejected');
    assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM order_candidate_acceptances WHERE candidate_id=6').get().count, 1);
    assert.deepEqual(fixture.db.prepare('SELECT captain_user_id,acceptance_message_id,acceptance_mode,status FROM order_candidate_acceptances WHERE candidate_id=6').get(), {
      captain_user_id: 14,
      acceptance_message_id: lid,
      acceptance_mode: 'quoted',
      status: 'rejected',
    });
    assert.equal(fixture.db.prepare('SELECT status FROM order_candidates WHERE id=6').get().status, 'candidate');
  } finally {
    closeFixture(fixture);
  }
});

test('exact spendable threshold allows acceptance, while a configured special fee rejects below it', () => {
  const fixture = openFixture();
  try {
    addUser(fixture.db, 15, 375);
    addCandidate(fixture.db, { id: 7, status: 'candidate', sourceMessageId: 'source-7' });
    const exact = rejectAcceptanceForBalance(fixture.db, {
      groupId: GROUP,
      candidateId: 7,
      captainId: 15,
      messageId: 'special-exact',
      balanceCents: 375,
      requiredCents: 275,
      minimumBalanceCents: MINIMUM,
      stamp: STAMP,
      idsEqual,
      acceptanceMode: 'unquoted',
    });
    assert.equal(exact.state, 'sufficient_balance');
    assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM order_candidate_acceptances').get().count, 0);

    const insufficient = rejectAcceptanceForBalance(fixture.db, {
      groupId: GROUP,
      candidateId: 7,
      captainId: 15,
      messageId: 'special-insufficient',
      balanceCents: 374,
      requiredCents: 275,
      minimumBalanceCents: MINIMUM,
      stamp: STAMP,
      idsEqual,
      acceptanceMode: 'unquoted',
    });
    assert.equal(insufficient.state, 'rejected');
    assert.equal(fixture.db.prepare('SELECT acceptance_mode,status FROM order_candidate_acceptances').get().acceptance_mode, 'unquoted');
    assert.equal(fixture.db.prepare('SELECT status FROM order_candidates WHERE id=7').get().status, 'candidate');
  } finally {
    closeFixture(fixture);
  }
});

test('private notice truthfully distinguishes confirmed deletion from failed deletion and reports spendable balance', () => {
  const deleted = insufficientAcceptanceNotice({
    publicTripNo: 'symbolic-trip-1',
    balanceCents: 224,
    requiredCents: 125,
    minimumBalanceCents: 100,
    deletionStatus: 'deleted',
  });
  assert.match(deleted, /symbolic-trip-1/);
  assert.match(deleted, /1\.25/);
  assert.match(deleted, /2\.24/);
  assert.match(deleted, /1\.24/);
  assert.match(deleted, /تم حذف رسالة/);
  assert.match(deleted, /لم تُخصم منك عمولة/);
  assert.match(deleted, /للشحن عبر المحفظة: https:\/\/alwatan-vip-frankfurt-dvlp\.onrender\.com\/captain\?mode=login\nOrange Money 0775200256\n🌹عمر الشرمان 🌹/);
  assert.match(deleted, /للشحن عبر المحفظة/);

  const failed = insufficientAcceptanceNotice({
    publicTripNo: 'symbolic-trip-2',
    balanceCents: 99,
    requiredCents: 125,
    minimumBalanceCents: 100,
    deletionStatus: 'failed',
  });
  assert.match(failed, /symbolic-trip-2/);
  assert.match(failed, /1\.25/);
  assert.match(failed, /0\.99/);
  assert.match(failed, /0\.00/);
  assert.match(failed, /لم يتأكد حذف رسالة/);
  assert.doesNotMatch(failed, /تم حذف رسالة «تم» الخاصة بهذا الطلب فقط/);
  assert.match(failed, /الطلب يبقى متاحًا لكابتن آخر/);
  assert.match(failed, /captain\?mode=login\nOrange Money 0775200256\n🌹عمر الشرمان 🌹$/);
});

console.log('acceptance balance policy: durable rejection, pending release, source/final protection, reserve threshold, and truthful private notice verified');
