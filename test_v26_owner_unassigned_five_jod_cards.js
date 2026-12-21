const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const server = fs.readFileSync('./server.js', 'utf8');
const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const v27 = fs.readFileSync('./public/admin-v27.html', 'utf8');

const createRouteStart = server.indexOf('app.post("/api/admin/cards/owner-five-jod", requireOwnerAdmin');
const assignRouteStart = server.indexOf('app.post("/api/admin/cards/:id/assign", requireOwnerAdmin');
const createRouteEnd = server.indexOf('\n});', createRouteStart);
const assignRouteEnd = server.indexOf('\n});', assignRouteStart);
assert.ok(createRouteStart >= 0 && createRouteEnd > createRouteStart, 'owner-only saved-card create route exists');
assert.ok(assignRouteStart >= 0 && assignRouteEnd > assignRouteStart, 'owner-only saved-card assignment route exists');
const createRoute = server.slice(createRouteStart, createRouteEnd);
const assignRoute = server.slice(assignRouteStart, assignRouteEnd);
assert.match(createRoute, /CREATE_OWNER_UNASSIGNED_FIVE_JOD_CARD/, 'creation requires explicit owner confirmation');
assert.match(createRoute, /requireOwnerAdmin/, 'creation route requires owner authorization');
assert.match(createRoute, /VALUES\(\?,\?,500,'issued',NULL,\?,\?,\?\)/, 'creation stores exactly 5 JOD as issued and unassigned');
assert.match(createRoute, /issueIdempotencyKey/, 'creation persists an idempotency key');
assert.match(createRoute, /sent: false/, 'creation leaves the card unsent');
assert.doesNotMatch(createRoute, /sendServer2DirectAtMostOnce|notifyOperations|wallet_ledger|UPDATE users/, 'creation does not send messages or alter wallets');
assert.match(assignRoute, /requireOwnerAdmin/, 'assignment route requires owner authorization');
assert.match(assignRoute, /ASSIGN_UNASSIGNED_TOPUP_CARD/, 'assignment requires explicit confirmation');
assert.match(assignRoute, /active=1 AND account_status='active' AND is_bot=0/, 'only active, approved human captains may receive a card');
assert.match(assignRoute, /assigned_captain_id IS NULL/, 'assignment mutates only cards not previously assigned');
assert.match(assignRoute, /sent: false/, 'assignment does not send the card');
assert.doesNotMatch(assignRoute, /sendServer2DirectAtMostOnce|wallet_ledger|UPDATE users/, 'assignment does not send messages or alter wallets');

assert.match(v26, /zeroBalanceOwnerSession\?'<div class="panel"/, 'the create button is rendered for the owner only');
assert.match(v26, /data-owner-create-five-jod-card/, 'V26 exposes the owner create-and-save button');
assert.match(v26, /\/api\/admin\/cards\/owner-five-jod/, 'V26 calls the owner-only creation route');
assert.match(v26, /CREATE_OWNER_UNASSIGNED_FIVE_JOD_CARD/, 'V26 sends the required create confirmation');
assert.match(v26, /idempotencyKey:issueKey/, 'V26 sends a create idempotency key');
assert.match(v26, /data-owner-card-assign/, 'V26 exposes assignment for unassigned cards');
assert.match(v26, /\/api\/admin\/cards\/.*\/assign/, 'V26 assigns a saved card through the protected route');
assert.match(v26, /const sendAction=canSend&&!unassigned\?/, 'manual send is shown only after a card has been assigned');
assert.match(v26, /إرسال يدوي عبر WhatsApp/, 'the saved-card send remains a separate manual action');
assert.match(v26, /لم تُرسل/, 'the UI states that creation and assignment do not send the card');
assert.doesNotMatch(v27, /data-owner-create-five-jod-card|owner-five-jod/, 'the feature is not added to V27');

const scripts = [...v26.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
assert.ok(scripts.length >= 2, 'V26 page contains both the owner-button wiring and the main app script');
for (const [index, script] of scripts.entries()) new vm.Script(script, { filename: `public/admin-v26.html#script-${index}` });

function responseStub() {
  const result = { statusCode: 200, body: null };
  return {
    result,
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
}
function createFixture() {
  const fixture = {
    card: null,
    captain: { id: 7, name: 'كابتن اختبار', phone: '+962790000001', active: 1, account_status: 'active', is_bot: 0 },
    inserts: 0,
    assignments: 0,
    audits: [],
  };
  const db = {
    prepare(sql) {
      return {
        get(...params) {
          if (sql.includes('FROM topup_cards WHERE issue_idempotency_key=?')) return fixture.card?.issue_idempotency_key === params[0] ? fixture.card : null;
          if (sql.includes('FROM topup_cards WHERE code_hash=?')) return null;
          if (sql.includes('FROM topup_cards WHERE id=?')) return fixture.card && Number(params[0]) === fixture.card.id ? fixture.card : null;
          if (sql.includes("FROM users WHERE phone=? AND role='captain'")) {
            const c = fixture.captain;
            return c && c.phone === params[0] && c.active === 1 && c.account_status === 'active' && c.is_bot === 0 ? c : null;
          }
          throw new Error(`Unexpected fixture query: ${sql}`);
        },
        run(...params) {
          if (sql.startsWith('INSERT INTO topup_cards')) {
            fixture.inserts += 1;
            fixture.card = { id: 900, code_hash: params[0], code_last4: params[1], value_cents: 500, status: 'issued', assigned_captain_id: null, issue_idempotency_key: params[2], code_ciphertext: params[3], sent_at: null };
            return { lastInsertRowid: fixture.card.id, changes: 1 };
          }
          if (sql.startsWith('UPDATE topup_cards SET assigned_captain_id=?')) {
            if (!fixture.card || Number(params[1]) !== fixture.card.id || fixture.card.status !== 'issued' || fixture.card.sent_at || fixture.card.assigned_captain_id !== null) return { changes: 0 };
            fixture.card.assigned_captain_id = Number(params[0]);
            fixture.assignments += 1;
            return { changes: 1 };
          }
          throw new Error(`Unexpected fixture mutation: ${sql}`);
        },
      };
    },
  };
  const context = {
    db,
    cardEncryptionKey: 'fixture-key',
    adminActionRate: new Map(),
    consumeRateLimit: () => true,
    clientAddress: () => 'fixture-client',
    randomCode: () => 'FIXTURE-CODE-UNIQUE',
    hashCode: value => `HASH:${value}`,
    encryptCardCode: value => `ENCRYPTED:${value}`,
    now: () => '2026-12-22T00:00:00.000Z',
    money: value => (Number(value) / 100).toFixed(2),
    phoneWithCountry: value => {
      const digits = String(value || '').replace(/\D/g, '');
      return digits.startsWith('962') ? `+${digits}` : `+962${digits.replace(/^0/, '')}`;
    },
    isValidJordanPhone: value => /^\+9627\d{8}$/.test(String(value || '')),
    isBlockedPhone: () => false,
    audit: (...args) => fixture.audits.push(args),
  };
  function isolate(route) {
    const marker = '(req, res) => {';
    const handlerStart = route.indexOf(marker) + marker.length;
    assert.ok(handlerStart >= marker.length, 'route handler can be isolated for testing');
    return vm.runInNewContext(`(function(req,res){${route.slice(handlerStart)}\n})`, context);
  }
  return { fixture, create: isolate(createRoute), assign: isolate(assignRoute) };
}

const { fixture, create, assign } = createFixture();
const deniedConfirmation = responseStub();
create({ body: { idempotencyKey: 'OWNER-CARD-KEY-0001' } }, deniedConfirmation);
assert.equal(deniedConfirmation.result.statusCode, 400, 'creation refuses a missing confirmation');
assert.equal(fixture.inserts, 0, 'missing confirmation cannot create a card');
const missingKey = responseStub();
create({ body: { confirmation: 'CREATE_OWNER_UNASSIGNED_FIVE_JOD_CARD' } }, missingKey);
assert.equal(missingKey.result.statusCode, 400, 'creation requires an idempotency key');
const created = responseStub();
create({ body: { confirmation: 'CREATE_OWNER_UNASSIGNED_FIVE_JOD_CARD', idempotencyKey: 'OWNER-CARD-KEY-0001' }, ownerSession: { role: 'company' } }, created);
assert.equal(created.result.statusCode, 201, 'the confirmed owner create succeeds');
assert.equal(created.result.body.value, '5.00');
assert.equal(created.result.body.assigned, false, 'the card remains unassigned at creation');
assert.equal(created.result.body.sent, false, 'the card remains unsent at creation');
assert.equal(fixture.card.value_cents, 500);
assert.equal(fixture.card.assigned_captain_id, null);
assert.equal(fixture.card.sent_at, null);
assert.equal(fixture.inserts, 1);
assert.equal(fixture.audits.length, 1, 'creation is audited');
const retried = responseStub();
create({ body: { confirmation: 'CREATE_OWNER_UNASSIGNED_FIVE_JOD_CARD', idempotencyKey: 'OWNER-CARD-KEY-0001' } }, retried);
assert.equal(retried.result.statusCode, 200, 'a retry returns the saved card');
assert.equal(retried.result.body.created, false);
assert.equal(fixture.inserts, 1, 'idempotent retry does not create a duplicate');

const noAssignConfirmation = responseStub();
assign({ params: { id: '900' }, body: { phone: '+962790000001' } }, noAssignConfirmation);
assert.equal(noAssignConfirmation.result.statusCode, 400, 'assignment refuses missing confirmation');
assert.equal(fixture.card.assigned_captain_id, null);
fixture.captain = { ...fixture.captain, active: 0 };
const inactiveCaptain = responseStub();
assign({ params: { id: '900' }, body: { phone: '+962790000001', confirmation: 'ASSIGN_UNASSIGNED_TOPUP_CARD' } }, inactiveCaptain);
assert.equal(inactiveCaptain.result.statusCode, 409, 'inactive captains cannot receive a card');
assert.equal(fixture.card.assigned_captain_id, null);
fixture.captain = { ...fixture.captain, active: 1 };
const assigned = responseStub();
assign({ params: { id: '900' }, body: { phone: '+962790000001', confirmation: 'ASSIGN_UNASSIGNED_TOPUP_CARD' }, ownerSession: { role: 'company' } }, assigned);
assert.equal(assigned.result.statusCode, 200, 'an active captain can be assigned');
assert.equal(assigned.result.body.assigned, true);
assert.equal(assigned.result.body.sent, false, 'assignment does not send the card');
assert.equal(fixture.card.assigned_captain_id, 7);
assert.equal(fixture.card.sent_at, null);
assert.equal(fixture.assignments, 1);
assert.equal(fixture.audits.length, 2, 'assignment is audited separately');
const reassign = responseStub();
assign({ params: { id: '900' }, body: { phone: '+962790000001', confirmation: 'ASSIGN_UNASSIGNED_TOPUP_CARD' } }, reassign);
assert.equal(reassign.result.statusCode, 200, 'retrying assignment to the same captain is safe');
assert.equal(reassign.result.body.alreadyAssigned, true);
assert.equal(fixture.assignments, 1, 'idempotent assignment retry does not mutate twice');

console.log('V26 owner-only 5 JOD unassigned card creation, idempotency, active-captain assignment, and manual-only delivery: PASS');
