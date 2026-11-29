const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const Database = require('better-sqlite3');

const server = fs.readFileSync('./server.js', 'utf8');
const captain = fs.readFileSync('./public/captain.html', 'utf8');
const v26 = fs.readFileSync('./public/admin-v26.html', 'utf8');

assert.match(captain, /class="topup-request topup-window panel captain-account-item hidden"/,
  'captain top-up request method is hidden');
assert.doesNotMatch(captain, /<option value="topup_card">/,
  'captain cannot select balance top-up through the support form');
assert.match(captain, /id="topup-redeem-form"/,
  'previously issued top-up cards remain redeemable');
assert.match(captain, /id="withdrawal-request-btn"/,
  'withdrawal request UI remains visible and unchanged');
assert.match(captain, /api\('\/api\/captain\/withdrawal-requests'/,
  'withdrawal API wiring remains present');
assert.match(server, /app\.post\("\/api\/captain\/topup-request", requireCaptain/,
  'captain top-up API remains unchanged; this is a UI hide only');

assert.match(v26,
  /data-safe-action="edit">تعديل البيانات<\/button><button class="secondary" type="button" data-captain-withdrawal-approve="\$\{id\}"[^>]*>موافقة السحب<\/button><button class="secondary" type="button" data-captain-topup-approve="\$\{id\}"/,
  'withdrawal approval is beside edit while top-up approval remains available');
assert.match(v26, /async function approveCaptainTopup\(/,
  'V26 approval handler exists');
assert.ok(v26.includes("api('/api/admin/captains/'+encodeURIComponent(id)+'/topup-requests')"),
  'V26 loads scoped pending requests for the selected captain');
assert.ok(v26.includes("api('/api/admin/support-tickets/'+encodeURIComponent(ticket.id)+'/fulfill-topup'"),
  'V26 reuses the existing top-up fulfillment route');
assert.match(v26, /window\.confirm\(`اعتماد طلب الشحن/,
  'the owner must confirm the amount and card-send effect before fulfillment');
assert.match(v26, /tickets\.length!==1/,
  'V26 refuses to choose automatically if more than one open ticket exists');

const routeStart = server.indexOf('app.get("/api/admin/captains/:id/topup-requests", requireAdmin, adminReadLimiter, (req, res) => {');
const routeEnd = server.indexOf('\napp.get("/api/admin/notifications"', routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, 'scoped read route boundaries exist');
const route = server.slice(routeStart, routeEnd);
assert.match(route, /SELECT id,phone FROM users WHERE id=\? AND role='captain'/,
  'route verifies the requested captain account');
assert.match(route, /category='topup_card' AND status IN \('new','in_progress'\)/,
  'route returns only open top-up tickets for this captain');
assert.match(route, /SELECT id,ticket_code,requested_value_cents,status,created_at,updated_at FROM support_tickets/,
  'route selects only the minimum ticket fields');
assert.doesNotMatch(route, /SELECT \*|receipt_data|wallet_ledger|topup_cards|INSERT|UPDATE|DELETE|sendServer2DirectAtMostOnce/,
  'scoped route neither returns receipts nor mutates money or sends messages');
assert.match(route, /res\.setHeader\("Cache-Control", "no-store"\)/,
  'ticket lookup is not cached in the browser');
assert.match(server, /app\.post\("\/api\/admin\/support-tickets\/:id\/fulfill-topup", requireAdmin/,
  'existing protected fulfillment route remains the only execution path');

const handlerMarker = '(req, res) => {';
const handlerStart = route.indexOf(handlerMarker) + handlerMarker.length;
const handlerEnd = route.indexOf('\n});', handlerStart);
assert.ok(handlerStart >= handlerMarker.length && handlerEnd > handlerStart,
  'read route handler can be isolated for behavior tests');
const handlerBody = route.slice(handlerStart, handlerEnd);
function responseStub() {
  const result = { statusCode: 200, headers: {}, body: null };
  return {
    result,
    status(code) { result.statusCode = code; return this; },
    setHeader(name, value) { result.headers[name] = value; return this; },
    json(body) { result.body = body; return this; },
  };
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v26-topup-fixture-'));
const realDb = new Database(path.join(tempDir, 'fixture.sqlite'));
try {
  realDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, phone TEXT NOT NULL, role TEXT NOT NULL);
    CREATE TABLE support_tickets (
      id INTEGER PRIMARY KEY,
      ticket_code TEXT NOT NULL,
      requested_value_cents INTEGER,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      account_ref TEXT NOT NULL,
      category TEXT NOT NULL,
      receipt_data TEXT
    );
  `);
  realDb.prepare('INSERT INTO users (id,phone,role) VALUES (?,?,?)').run(7, '071', 'captain');
  realDb.prepare('INSERT INTO users (id,phone,role) VALUES (?,?,?)').run(8, '072', 'customer');
  const insertTicket = realDb.prepare(`INSERT INTO support_tickets
    (id,ticket_code,requested_value_cents,status,created_at,updated_at,account_ref,category,receipt_data)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  insertTicket.run(501, 'FIXTURE-TOPUP-1', 1250, 'new', 'fixture-time', 'fixture-time', '96271', 'topup_card', 'private-receipt');
  insertTicket.run(502, 'FIXTURE-WITHDRAWAL-1', 500, 'new', 'fixture-time', 'fixture-time', '96271', 'withdrawal', 'private-receipt');
  insertTicket.run(503, 'FIXTURE-CLOSED-TOPUP', 900, 'resolved', 'fixture-time', 'fixture-time', '96271', 'topup_card', 'private-receipt');
  insertTicket.run(504, 'FIXTURE-OTHER-CAPTAIN', 700, 'new', 'fixture-time', 'fixture-time', '96279', 'topup_card', 'private-receipt');

  const queries = [];
  const context = {
    db: {
      prepare(sql) {
        queries.push(sql);
        return realDb.prepare(sql);
      },
    },
    phoneWithCountry(value) {
      return value === '071' ? '96271' : String(value);
    },
    money(cents) {
      return (Number(cents || 0) / 100).toFixed(2);
    },
  };
  const handler = vm.runInNewContext(`(function(req,res){${handlerBody}\n})`, context);

const invalidRes = responseStub();
handler({ params: { id: 'not-an-id' } }, invalidRes);
assert.equal(invalidRes.result.statusCode, 400);
assert.equal(queries.length, 0, 'invalid captain id causes no database read');

const missingRes = responseStub();
handler({ params: { id: '8' } }, missingRes);
assert.equal(missingRes.result.statusCode, 404);
assert.equal(queries.length, 1, 'unknown captain causes only the account lookup');

const validRes = responseStub();
handler({ params: { id: '7' } }, validRes);
assert.equal(validRes.result.statusCode, 200);
assert.equal(validRes.result.headers['Cache-Control'], 'no-store');
assert.deepEqual(JSON.parse(JSON.stringify(validRes.result.body)), {
  tickets: [{
    id: 501,
    ticket_code: 'FIXTURE-TOPUP-1',
    requestedValue: '12.50',
    status: 'new',
    created_at: 'fixture-time',
    updated_at: 'fixture-time',
  }],
});
assert.equal(queries.length, 3, 'the route performs only account and scoped ticket reads');
assert.ok(queries.every((sql) => /^\s*SELECT\b/i.test(sql)),
  'scoped route performs SELECT queries only');
assert.doesNotMatch(JSON.stringify(validRes.result.body), /private-receipt/,
  'receipt data is excluded from the route response');
} finally {
  realDb.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}

const scripts = [...v26.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
assert.ok(scripts.length > 0, 'V26 page must contain a script');
new vm.Script(scripts.at(-1), { filename: 'public/admin-v26.html#script' });

console.log('captain top-up V26 approval UI and read-route guardrails: PASS');
