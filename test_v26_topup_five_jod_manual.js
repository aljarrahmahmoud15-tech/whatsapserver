const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const server = fs.readFileSync('./server.js', 'utf8');
const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');
const v27 = fs.readFileSync('./public/admin-v27.html', 'utf8');

const createRouteStart = server.indexOf('app.post("/api/admin/support-tickets/:id/create-fixed-five-jod-card", requireOwnerAdmin');
const createRouteEnd = server.indexOf('\n});', createRouteStart);
assert.ok(createRouteStart >= 0 && createRouteEnd > createRouteStart, 'owner-only fixed five-JOD create route exists');
const createRoute = server.slice(createRouteStart, createRouteEnd);
assert.match(createRoute, /CREATE_FIVE_JOD_TOPUP_CARD/, 'route requires explicit owner confirmation');
assert.match(createRoute, /isSingleFiveJodTopupRequest\(ticketId, valueCents, openTicketIds\)/, 'route requires one open request for exactly 5 JOD');
assert.match(createRoute, /SUPPORT-TICKET-\$\{ticketId\}/, 'card is idempotently linked to its support ticket');
assert.match(createRoute, /VALUES\(\?,\?,500,'issued'/, 'route stores an issued card with exactly 500 fils');
assert.match(createRoute, /sent: false/, 'creation response confirms the card remains unsent');
assert.match(createRoute, /status='in_progress'/, 'request remains open while the saved card awaits manual delivery');
assert.doesNotMatch(createRoute, /sendServer2DirectAtMostOnce|notifyOperations|wallet_ledger|UPDATE users/, 'creation neither sends a message nor credits a wallet');

assert.match(server, /supportTicketId: supportTicketMatch \? Number\(supportTicketMatch\[1\]\) : null/, 'admin card list safely exposes only the linked ticket ID');
assert.match(server, /support\.topup_request\.fulfilled_manually/, 'linked request is closed only after the manual delivery handler succeeds');
assert.match(server, /app\.post\("\/api\/admin\/cards\/:id\/send-text"/, 'manual card send route remains separate');

assert.match(v26, /data-card-create-five-topup-card/, 'V26 renders the fixed-value create button for a matching open request');
assert.match(v26, /createFixedFiveJodCardForTicket/, 'V26 wires the request button to its saved-card handler');
assert.match(v26, /CREATE_FIVE_JOD_TOPUP_CARD/, 'V26 sends explicit owner confirmation to the protected endpoint');
assert.match(v26, /لم تُرسل/, 'V26 visibly notifies the owner that the new card remains unsent');
assert.match(v26, /data-card-send/, 'V26 exposes a separate manual send action for saved cards');
assert.match(v26, /إرسال يدوي عبر WhatsApp/, 'V26 labels the separate saved-card delivery action as manual');
const cardsPanelStart = v26.indexOf('function cardsPanel(){');
const cardsPanelEnd = v26.indexOf('\nfunction cardsStatus(', cardsPanelStart);
assert.ok(cardsPanelStart >= 0 && cardsPanelEnd > cardsPanelStart, 'V26 card-panel action boundaries exist');
const cardsPanelSource = v26.slice(cardsPanelStart, cardsPanelEnd);
const fiveJodBranchStart = cardsPanelSource.indexOf('else if(valueCents===500&&openCount===1)');
const genericApprovalStart = cardsPanelSource.indexOf('data-card-approve=', fiveJodBranchStart);
assert.ok(fiveJodBranchStart >= 0 && genericApprovalStart > fiveJodBranchStart, 'the five-JOD branch precedes the generic approval branch');
const fiveJodAction = cardsPanelSource.slice(fiveJodBranchStart, genericApprovalStart);
assert.match(fiveJodAction, /data-card-create-five-topup-card/, 'a unique open five-JOD request gets only the saved-card creation action');
assert.doesNotMatch(fiveJodAction, /data-card-approve|fulfill-topup/, 'a five-JOD request cannot use the send-on-approval action');
assert.doesNotMatch(v27, /data-create-five-topup-card|createFiveJodCardForRequest/, 'the feature UI is not left in retired V27');

const scripts = [...v26.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
assert.ok(scripts.length > 0, 'V26 page contains inline scripts');
new vm.Script(scripts.at(-1), { filename: 'public/admin-v26.html#script' });

function responseStub() {
  const result = { statusCode: 200, body: null };
  return {
    result,
    status(code) { result.statusCode = code; return this; },
    json(body) { result.body = body; return this; },
  };
}
function createFixture(valueCents = 500) {
  const fixture = {
    ticket: { id: 501, category: 'topup_card', status: 'new', account_ref: '+962790000001', requested_value_cents: valueCents },
    captain: { id: 7, name: 'كابتن اختبار', phone: '+962790000001', active: 1 },
    card: null,
    insertCount: 0,
    auditRows: [],
    ticketUpdates: 0,
  };
  const db = {
    prepare(sql) {
      return {
        get(...params) {
          if (sql.includes('FROM support_tickets WHERE id=?')) return Number(params[0]) === fixture.ticket.id ? fixture.ticket : null;
          if (sql.includes("FROM users WHERE phone=? AND role='captain'")) return params[0] === fixture.captain.phone ? fixture.captain : null;
          if (sql.includes('FROM topup_cards WHERE issue_idempotency_key=?')) return fixture.card;
          if (sql.includes('FROM topup_cards WHERE code_hash=?')) return null;
          if (sql.includes('FROM topup_cards WHERE id=?')) return fixture.card && Number(params[0]) === fixture.card.id ? fixture.card : null;
          throw new Error(`Unexpected fixture query: ${sql}`);
        },
        all(...params) {
          if (sql.includes("FROM support_tickets WHERE account_ref=? AND category='topup_card'")) return params[0] === fixture.ticket.account_ref && ['new', 'in_progress'].includes(fixture.ticket.status) ? [{ id: fixture.ticket.id }] : [];
          throw new Error(`Unexpected fixture query: ${sql}`);
        },
        run(...params) {
          if (sql.startsWith('INSERT INTO topup_cards')) {
            fixture.insertCount += 1;
            fixture.card = { id: 900, code_hash: params[0], code_last4: params[1], value_cents: 500, status: 'issued', assigned_captain_id: params[2], issue_idempotency_key: params[3], code_ciphertext: params[4], sent_at: null };
            return { lastInsertRowid: fixture.card.id, changes: 1 };
          }
          if (sql.startsWith('UPDATE support_tickets')) {
            fixture.ticket.status = 'in_progress';
            fixture.ticket.admin_reply = params[0];
            fixture.ticket.updated_at = params[1];
            fixture.ticketUpdates += 1;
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
    phoneWithCountry: value => String(value || ''),
    isSingleFiveJodTopupRequest: (ticketId, value, openIds) => Number(ticketId) > 0 && Number(value) === 500 && Array.isArray(openIds) && openIds.length === 1 && Number(openIds[0]) === Number(ticketId),
    randomCode: () => 'FIXTURE-CODE-UNIQUE',
    hashCode: value => `HASH:${value}`,
    encryptCardCode: value => `ENCRYPTED:${value}`,
    now: () => '2026-12-21T00:00:00.000Z',
    audit: (...args) => fixture.auditRows.push(args),
  };
  const marker = '(req, res) => {';
  const handlerStart = createRoute.indexOf(marker) + marker.length;
  assert.ok(handlerStart >= marker.length, 'create route handler can be isolated');
  const handlerBody = createRoute.slice(handlerStart);
  const handler = vm.runInNewContext(`(function(req,res){${handlerBody}\n})`, context);
  return { fixture, handler };
}

const { fixture, handler } = createFixture();
const invalidConfirmation = responseStub();
handler({ params: { id: '501' }, body: {} }, invalidConfirmation);
assert.equal(invalidConfirmation.result.statusCode, 400, 'missing owner confirmation refuses creation');
assert.equal(fixture.insertCount, 0, 'missing confirmation cannot create a card');

const createResponse = responseStub();
handler({ params: { id: '501' }, body: { confirmation: 'CREATE_FIVE_JOD_TOPUP_CARD' }, ownerSession: { role: 'company' } }, createResponse);
assert.equal(createResponse.result.statusCode, 201);
assert.deepEqual(JSON.parse(JSON.stringify(createResponse.result.body)), { success: true, created: true, ticketId: 501, cardId: 900, value: '5.00', status: 'issued', sent: false });
assert.equal(fixture.insertCount, 1, 'one card is stored');
assert.equal(fixture.card.sent_at, null, 'stored card remains unsent');
assert.equal(fixture.ticket.status, 'in_progress', 'ticket awaits manual sending');
assert.match(fixture.ticket.admin_reply, /بانتظار الإرسال اليدوي/);
assert.equal(fixture.auditRows.length, 1, 'creation is recorded in the audit log');

const repeatResponse = responseStub();
handler({ params: { id: '501' }, body: { confirmation: 'CREATE_FIVE_JOD_TOPUP_CARD' }, ownerSession: { role: 'company' } }, repeatResponse);
assert.equal(repeatResponse.result.statusCode, 200);
assert.equal(repeatResponse.result.body.created, false, 'retries reuse the existing card');
assert.equal(fixture.insertCount, 1, 'retry cannot create a duplicate');

const { fixture: wrongValueFixture, handler: wrongValueHandler } = createFixture(499);
const wrongValueResponse = responseStub();
wrongValueHandler({ params: { id: '501' }, body: { confirmation: 'CREATE_FIVE_JOD_TOPUP_CARD' } }, wrongValueResponse);
assert.equal(wrongValueResponse.result.statusCode, 409, 'request values other than 5 JOD are rejected');
assert.equal(wrongValueFixture.insertCount, 0, 'a non-5-JOD request cannot create this card');

console.log('V26 fixed 5 JOD create/save, owner confirmation, idempotency, manual-only delivery, and no automatic wallet credit: PASS');
