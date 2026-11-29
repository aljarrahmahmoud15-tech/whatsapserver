const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const { test } = require('node:test');

const source = fs.readFileSync('./server.js', 'utf8');
const activationStart = source.indexOf('function activateHumanCaptainAccount(');
const activationEnd = source.indexOf('\nconst REQUESTED_CAPTAIN_NAME', activationStart);
const membershipStart = source.indexOf('async function suspendCaptainForOfficialGroupDeparture(');
const membershipEnd = source.indexOf('\nasync function requestCaptainOfficialGroupAccessCode', membershipStart);
assert.ok(activationStart >= 0 && activationEnd > activationStart, 'production captain activation helper is available');
assert.ok(membershipStart >= 0 && membershipEnd > membershipStart, 'production official-group departure helpers are available');

const OFFICIAL_GROUP = 'approved-group@g.us';
const fixturePhones = new Set([
  'fixture-captain-a', 'fixture-captain-b', 'fixture-captain-c', 'fixture-captain-d',
  'fixture-manual-hold', 'fixture-archived', 'fixture-deleted', 'fixture-merged',
  'fixture-negative', 'fixture-bot', 'fixture-owner',
]);

function createWorld(t) {
  const databasePath = path.join(os.tmpdir(), `captain-group-auto-status-${process.pid}-${crypto.randomBytes(5).toString('hex')}.sqlite`);
  const db = new Database(databasePath);
  t.after(() => {
    db.close();
    fs.rmSync(databasePath, { force: true });
  });
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      registration_name TEXT, vehicle_type TEXT, vehicle_model TEXT,
      role TEXT NOT NULL, wallet_cents INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL, is_bot INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL, archived_at TEXT, archive_reason TEXT,
      captain_group_membership_auto_suspended INTEGER NOT NULL DEFAULT 0,
      captain_auth_method TEXT, captain_pin_hash TEXT, captain_pin_ciphertext TEXT,
      approved_at TEXT, activated_at TEXT, updated_at TEXT
    );
  `);
  const auditEntries = [];
  const revokedProofs = [];
  const phoneByRecipient = new Map();
  const membershipByPhone = new Map();
  let clock = 0;
  const context = {
    db,
    phoneWithCountry: (value) => String(value || ''),
    isValidJordanPhone: (value) => fixturePhones.has(String(value || '')),
    isBlockedPhone: () => false,
    isProtectedOwnerIdentity: (phone) => phone === 'fixture-owner',
    now: () => `2026-11-30T00:00:00.${String(++clock).padStart(3, '0')}Z`,
    captainDisplayName: (value) => String(value || 'Fixture Captain').trim(),
    findCaptainByPhone: (phone) => db.prepare('SELECT * FROM users WHERE phone=? LIMIT 1').get(phone) || null,
    captainPinHashMatchesSharedPin: (value) => value === 'fixture-pin-hash',
    hashCaptainSharedPin: () => 'fixture-pin-hash',
    isOfficialGroupTarget: (groupId) => groupId === OFFICIAL_GROUP,
    serializedWhatsappUserId: (value) => {
      if (typeof value === 'string') return value;
      return String(value?._serialized || value?.id?._serialized || value?.id || '');
    },
    resolveGroupParticipantPhone: async (recipient) => phoneByRecipient.get(String(recipient || '')) || '',
    getCaptainOfficialGroupMembership: async (phone) => membershipByPhone.get(phone) || { status: 'unavailable' },
    revokeCaptainOfficialGroupVerification: (userId, reason) => { revokedProofs.push({ userId, reason }); return true; },
    audit: (...args) => auditEntries.push(args),
    console: { log() {}, warn() {}, error() {} },
  };
  vm.runInNewContext(
    `${source.slice(activationStart, activationEnd)}\n${source.slice(membershipStart, membershipEnd)}\nthis.api = { activateHumanCaptainAccount, suspendCaptainForOfficialGroupDeparture, suspendCaptainsForOfficialGroupDeparture };`,
    context,
    { timeout: 3000 },
  );
  return { db, api: context.api, auditEntries, revokedProofs, phoneByRecipient, membershipByPhone };
}

function insertCaptain(db, {
  id, phone, role = 'captain', isBot = 0, active = 1, accountStatus = 'active',
  walletCents = 725, autoSuspended = 0, archivedAt = null,
}) {
  db.prepare(`INSERT INTO users(
    id,phone,name,role,wallet_cents,active,is_bot,account_status,archived_at,
    captain_group_membership_auto_suspended,captain_auth_method,captain_pin_hash,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, phone, 'Fixture Captain', role, walletCents, active, isBot, accountStatus,
    archivedAt, autoSuspended, 'phone_only', 'fixture-pin-hash', 'before',
  );
}

function stateFor(db, phone) {
  return db.prepare(`SELECT active,account_status,wallet_cents,archived_at,
    captain_group_membership_auto_suspended FROM users WHERE phone=?`).get(phone);
}

test('official group departure disables only confirmed absent active captain and preserves wallet', async (t) => {
  const world = createWorld(t);
  const phone = 'fixture-captain-a';
  insertCaptain(world.db, { id: 1, phone, walletCents: 8875 });
  world.phoneByRecipient.set('fixture-member-a', phone);
  world.membershipByPhone.set(phone, { status: 'not_member' });

  const result = await world.api.suspendCaptainsForOfficialGroupDeparture({
    chatId: OFFICIAL_GROUP,
    recipientIds: ['fixture-member-a'],
  });

  assert.equal(result.status, 'processed');
  assert.equal(result.suspended, 1);
  assert.deepEqual(stateFor(world.db, phone), {
    active: 0,
    account_status: 'suspended',
    wallet_cents: 8875,
    archived_at: null,
    captain_group_membership_auto_suspended: 1,
  });
  assert.equal(world.revokedProofs.length, 1, 'pending group-access proof is revoked without sending a message');
  assert.equal(world.auditEntries.filter((entry) => entry[0] === 'captain.group_membership.auto_suspended').length, 1);

  const duplicate = await world.api.suspendCaptainsForOfficialGroupDeparture({
    chatId: OFFICIAL_GROUP,
    recipientIds: ['fixture-member-a'],
  });
  assert.equal(duplicate.suspended, 0, 'duplicate leave notifications are idempotent');
  assert.equal(world.auditEntries.filter((entry) => entry[0] === 'captain.group_membership.auto_suspended').length, 1);
});

test('leave notifications do nothing outside the official group or when membership is still present/unavailable', async (t) => {
  const world = createWorld(t);
  insertCaptain(world.db, { id: 1, phone: 'fixture-captain-a' });
  insertCaptain(world.db, { id: 2, phone: 'fixture-captain-b' });
  insertCaptain(world.db, { id: 3, phone: 'fixture-captain-c' });
  world.phoneByRecipient.set('fixture-member-a', 'fixture-captain-a');
  world.phoneByRecipient.set('fixture-member-b', 'fixture-captain-b');
  world.phoneByRecipient.set('fixture-member-c', 'fixture-captain-c');
  world.membershipByPhone.set('fixture-captain-a', { status: 'not_member' });
  world.membershipByPhone.set('fixture-captain-b', { status: 'member' });
  world.membershipByPhone.set('fixture-captain-c', { status: 'unavailable' });

  const wrongGroup = await world.api.suspendCaptainsForOfficialGroupDeparture({ chatId: 'untrusted-group@g.us', recipientIds: ['fixture-member-a'] });
  assert.equal(wrongGroup.status, 'not_official_group');
  assert.equal(stateFor(world.db, 'fixture-captain-a').active, 1);

  const checked = await world.api.suspendCaptainsForOfficialGroupDeparture({
    chatId: OFFICIAL_GROUP,
    recipientIds: ['fixture-member-a', 'fixture-member-b', 'fixture-member-c', 'unresolved-member'],
  });
  assert.equal(checked.suspended, 1);
  assert.equal(checked.stillMember, 1);
  assert.equal(checked.membershipUnavailable, 1);
  assert.equal(checked.unresolved, 1);
  assert.equal(stateFor(world.db, 'fixture-captain-b').active, 1);
  assert.equal(stateFor(world.db, 'fixture-captain-c').active, 1);
});

test('only membership-auto-suspended captains are restored by the automatic group sync', async (t) => {
  const world = createWorld(t);
  insertCaptain(world.db, { id: 1, phone: 'fixture-captain-a', active: 0, accountStatus: 'suspended', autoSuspended: 1, walletCents: 1250 });
  insertCaptain(world.db, { id: 2, phone: 'fixture-manual-hold', active: 0, accountStatus: 'suspended', autoSuspended: 0, walletCents: 1800 });
  insertCaptain(world.db, { id: 3, phone: 'fixture-archived', active: 0, accountStatus: 'suspended', autoSuspended: 1, archivedAt: 'archived-at' });
  insertCaptain(world.db, { id: 4, phone: 'fixture-deleted', active: 0, accountStatus: 'deleted', autoSuspended: 1 });
  insertCaptain(world.db, { id: 5, phone: 'fixture-merged', active: 0, accountStatus: 'merged', autoSuspended: 1 });
  insertCaptain(world.db, { id: 6, phone: 'fixture-negative', active: 0, accountStatus: 'suspended', autoSuspended: 1, walletCents: -1 });

  const activated = await world.api.activateHumanCaptainAccount({
    phone: 'fixture-captain-a', name: 'Fixture Captain', reactivateGroupMembershipSuspendedOnly: true,
  });
  assert.equal(activated.status, 'activated_captain');
  assert.deepEqual(stateFor(world.db, 'fixture-captain-a'), {
    active: 1,
    account_status: 'active',
    wallet_cents: 1250,
    archived_at: null,
    captain_group_membership_auto_suspended: 0,
  });

  for (const phone of ['fixture-manual-hold', 'fixture-archived', 'fixture-deleted', 'fixture-merged', 'fixture-negative']) {
    await world.api.activateHumanCaptainAccount({ phone, name: 'Fixture Captain', reactivateGroupMembershipSuspendedOnly: true });
    const row = stateFor(world.db, phone);
    assert.equal(row.active, 0, `${phone} remains inactive`);
    assert.notEqual(row.account_status, 'active', `${phone} is not reactivated`);
  }
  assert.equal(stateFor(world.db, 'fixture-manual-hold').captain_group_membership_auto_suspended, 0);
  assert.equal(stateFor(world.db, 'fixture-captain-a').wallet_cents, 1250, 'reactivation does not change the wallet');
});

test('automatic join/leave wiring is official-group-only, membership-scoped, and has no outbound send', () => {
  const migration = source.slice(source.indexOf('const existingUserColumns ='), source.indexOf('const existingInviteAuthColumns'));
  assert.match(migration, /captain_group_membership_auto_suspended/);

  const syncStart = source.indexOf('function scheduleConfiguredGroupCaptainSync(');
  const syncEnd = source.indexOf('\nfunction scheduleNonCriticalConfiguredGroupMaintenance', syncStart);
  const sync = source.slice(syncStart, syncEnd);
  assert.match(sync, /reactivateGroupMembershipSuspendedOnly:\s*true/);
  assert.match(source, /readGroupSnapshot\(groupId, \{ forceRefresh: true \}\)/, 'automatic group reactivation relies on a fresh official-group member snapshot');
  assert.doesNotMatch(sync, /reactivate:\s*true/, 'scheduled synchronization cannot broadly reactivate manual suspensions');

  const leaveStart = source.indexOf('instance.on("group_leave"');
  const leaveEnd = source.indexOf('\n  instance.on("message_create"', leaveStart);
  const leaveHandler = source.slice(leaveStart, leaveEnd);
  assert.match(leaveHandler, /isOfficialGroupTarget\(notification\.chatId\)/);
  assert.match(leaveHandler, /suspendCaptainsForOfficialGroupDeparture\(notification\)/);
  assert.doesNotMatch(leaveHandler, /sendBotText|sendMessage|removeParticipants/);
});
