const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const Database = require("better-sqlite3");

const source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
const messageCoreStart = source.indexOf("function messageIdCore(");
const messageCoreEnd = source.indexOf("function messageIdIdentityVariants(", messageCoreStart);
const messageEqualityStart = source.indexOf("function sourceMessageIdsEqual(");
const messageEqualityEnd = source.indexOf("function buildStoredQuotedMessageById(", messageEqualityStart);
const equivalentStart = source.indexOf("function findEquivalentCandidate(");
const equivalentEnd = source.indexOf("function findSettledOrderByAcceptanceMessage(", equivalentStart);
const createStart = source.indexOf("function createOrderCandidate(");
const createEnd = source.indexOf("function recordUnresolvedOrderMessage(", createStart);
const quotedStart = source.indexOf("function findOrderByQuotedId(");
const quotedEnd = source.indexOf("function findOrderByQuotedMessage(", quotedStart);

for (const [start, end, label] of [
  [messageCoreStart, messageCoreEnd, "messageIdCore"],
  [messageEqualityStart, messageEqualityEnd, "sourceMessageIdsEqual"],
  [equivalentStart, equivalentEnd, "equivalent message lookups"],
  [createStart, createEnd, "createOrderCandidate"],
  [quotedStart, quotedEnd, "quoted candidate lookup"],
]) {
  assert.ok(start >= 0 && end > start, `${label} must be extractable from server.js`);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "order-candidate-regression-"));
const db = new Database(path.join(tempDir, "orders.sqlite"));
try {
  db.exec(`
    CREATE TABLE order_candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_message_id TEXT NOT NULL UNIQUE,
      group_id TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      origin TEXT,
      destination TEXT,
      trip_time TEXT,
      order_kind TEXT NOT NULL DEFAULT 'normal',
      producer_user_id INTEGER NOT NULL,
      producer_phone_snapshot TEXT,
      producer_name_snapshot TEXT,
      status TEXT NOT NULL DEFAULT 'candidate',
      lifecycle_stage TEXT NOT NULL DEFAULT 'candidate_created',
      lifecycle_blocker TEXT,
      lifecycle_updated_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id TEXT NOT NULL,
      source_message_id TEXT NOT NULL,
      archive_state TEXT
    );
  `);

  const baseMs = Date.now();
  const timestamps = [
    new Date(baseMs).toISOString(),
    new Date(baseMs + 90_000).toISOString(),
  ];
  let timestampIndex = 0;
  const context = {
    db,
    now: () => timestamps[timestampIndex++] || timestamps.at(-1),
    cents: (value) => Math.round(Number(value) * 100),
    phoneWithCountry: (value) => String(value || ""),
    assignCandidatePublicTripNo: () => 1,
    audit() {},
    logOrderTrace() {},
    orderTraceKey: (value) => String(value || ""),
    console: { log() {}, warn() {}, error() {} },
  };

  vm.runInNewContext([
    source.slice(messageCoreStart, messageCoreEnd),
    source.slice(messageEqualityStart, messageEqualityEnd),
    source.slice(equivalentStart, equivalentEnd),
    source.slice(createStart, createEnd),
    source.slice(quotedStart, quotedEnd),
    "this.api = { createOrderCandidate, findOrderByQuotedId };",
  ].join("\n"), context, { filename: "server.js.order-candidate.vm" });

  const groupId = "approved-group@g.us";
  const body = "السعر 5 من مدينة أ إلى مدينة ب";
  const producer = { id: 7, phone: "fixture-producer-contact", name: "منتج تجريبي" };
  const parsed = {
    isOrder: true,
    price: 5,
    origin: "مدينة أ",
    destination: "مدينة ب",
    tripTime: null,
    orderKind: "normal",
  };
  const firstMessageId = "false_approved-group@g.us_price-one_producer-contact@c.us";
  const secondMessageId = "false_approved-group@g.us_price-two_producer-contact@c.us";

  const first = context.api.createOrderCandidate({ messageId: firstMessageId, groupId, body, producer, parsed });
  const second = context.api.createOrderCandidate({ messageId: secondMessageId, groupId, body, producer, parsed });

  assert.notEqual(first.id, second.id, "two different source message IDs with identical text create separate candidates");
  assert.equal(second.source_message_id, secondMessageId);
  assert.equal(context.api.findOrderByQuotedId(groupId, secondMessageId).id, second.id, "a quoted reply to the second message resolves to its own candidate");
  assert.equal(context.api.createOrderCandidate({ messageId: firstMessageId, groupId, body, producer, parsed }).id, first.id, "replay of the same source message remains idempotent");
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM order_candidates").get().count, 2, "the replay must not create a third candidate");

  const createSource = source.slice(createStart, createEnd);
  assert.doesNotMatch(createSource, /recentCutoff|recentDuplicate/, "candidate creation must not merge by a recent raw-text match");
  console.log("distinct source-message candidates and same-ID idempotency verified");
} finally {
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
