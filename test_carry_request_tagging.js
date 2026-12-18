// Isolated test of the «حمل <amount>» tagging rule (last 50 active-in-group captains, 7 days).
// Extracts real functions from server.js, temp SQLite, stubbed WhatsApp. Never starts the server.
const assert = require("assert");
const fs = require("fs");
const vm = require("vm");
const os = require("os");
const path = require("path");
const Database = require("better-sqlite3");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
function grab(name) {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0, "missing " + name);
  let depth = 0, i = src.indexOf("{", src.indexOf(")", start));
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) break; }
  }
  const pre = src.slice(Math.max(0, start - 6), start);
  return (pre === "async " ? "async " : "") + src.slice(start, i + 1);
}
const G = "120363000000000000@g.us";
const db = new Database(path.join(os.tmpdir(), `carry-tag-${process.pid}.sqlite`));
db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, name TEXT, registration_name TEXT, role TEXT, active INTEGER, is_bot INTEGER, account_status TEXT, archived_at TEXT);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE captain_group_membership(phone TEXT, in_group INTEGER, synced_at TEXT);
CREATE TABLE messages(id INTEGER PRIMARY KEY, message_id TEXT, group_id TEXT, sender_phone TEXT, sent_at TEXT);`);
const ins = db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)");
const day = 86400000;
const nowMs = Date.now();
const iso = (ago) => new Date(nowMs - ago).toISOString();
// 60 active captains: activity staggered; some outside window, suspended, archived, bot, not in group
for (let n = 1; n <= 60; n++) {
  const phone = `9627700${String(n).padStart(5, "0")}`;
  ins.run(n, phone, `كابتن ${n}`, null, "captain", 1, 0, "active", null);
  db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run(phone, iso(0));
}
ins.run(61, "962770000061", "قديم منذ 10 أيام", null, "captain", 1, 0, "active", null); // activity 10 days ago
db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run("962770000061", iso(0));
ins.run(62, "962770000062", "موقوف", null, "captain", 0, 0, "suspended", null);
db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run("962770000062", iso(0));
ins.run(63, "962770000063", "مدموج", null, "captain", 1, 0, "active", "x");
db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run("962770000063", iso(0));
ins.run(64, "962778960765", "بوت النظام", null, "producer", 1, 1, "active", null);
db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run("962778960765", iso(0));
ins.run(65, "962770000065", "خارج القروب", null, "captain", 1, 0, "active", null); // no membership row
ins.run(66, "962770000066", "ناشط نشط المرسل", null, "captain", 1, 0, "active", null);
db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)").run("962770000066", iso(0));
// messages: captain n last activity at n minutes ago (n=1 newest); 61 ten days ago; 62/63/64/65 recent
const msgIns = db.prepare("INSERT INTO messages(message_id,group_id,sender_phone,sent_at) VALUES(?,?,?,?)");
for (let n = 1; n <= 60; n++) msgIns.run(`M${n}`, G, `9627700${String(n).padStart(5, "0")}`, iso(n * 60000));
msgIns.run("M61", G, "962770000061", iso(10 * day));
msgIns.run("M62", G, "962770000062", iso(5 * 60000));
msgIns.run("M63", G, "962770000063", iso(5 * 60000));
msgIns.run("M64", G, "962778960765", iso(5 * 60000));
msgIns.run("M65", G, "962770000065", iso(5 * 60000));
const addCaptainActivity = (map, id, type, at) => { if (!id) return; const ms = Date.parse(at); const prev = map.get(id); if (!prev || ms > prev.ms) map.set(id, { lastActivityAt: at, ms }); };
const buildIdx = ({ groupId, cutoff }) => { const cms = Date.parse(cutoff); const rows = db.prepare("SELECT sender_phone,sent_at FROM messages WHERE group_id=? AND sent_at>=?").all(groupId, cutoff); const byPhone = new Map(db.prepare("SELECT id,phone FROM users").all().map((r) => [r.phone, r.id])); const m = new Map(); for (const r of rows) addCaptainActivity(m, byPhone.get(r.sender_phone), "message", r.sent_at); return { activityById: m }; };
const settings = {}; const audits = []; const sent = [];
const ctx = { db, console, Symbol, Date, BOT_PHONE: "0778960765", now: () => new Date().toISOString(),
  phoneWithCountry: (p) => { const d = String(p || "").replace(/\D/g, "").replace(/^0/, ""); return d.startsWith("962") ? d : "962" + d; },
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  officialGroupMembershipSnapshot: () => ({ fresh: true, phones: new Set(db.prepare("SELECT phone FROM captain_group_membership").all().map((r) => r.phone)) }),
  syncOfficialGroupMembershipCache: async () => ({}), configuredRuntimeGroupId: () => G, isOfficialGroupTarget: (g) => g === G,
  audit: (a, t, id, d) => audits.push({ action: a, details: d }), serializedMessageId: (m) => m.id || null, withTimeout: async (p) => p,
  readGroupSnapshot: async () => ({ participants: db.prepare("SELECT phone FROM captain_group_membership").all().map((r) => ({ id: `${r.phone}@c.us`, user: r.phone })) }),
  resolveGroupParticipantPhone: async (p) => String(p.id).split("@")[0],
  client: { sendMessage: async (to, text, opts) => { sent.push({ to, text, opts }); return { id: {} }; } } };
vm.createContext(ctx);
for (const line of src.split("\n")) if (/^const (CARRY_REQUEST_|CAR_REQUEST_|carryRequestTaggedKeys|ARABIC_DIGITS)/.test(line)) vm.runInContext(line, ctx);
vm.runInContext("var addCaptainActivity = " + addCaptainActivity.toString() + "; var buildCaptainSevenDayActivityIndex = " + buildIdx.toString() + ";", ctx);
for (const n of ["normalizeCarRequestText","detectCarryRequestAmount","carryRequestTaggingEnabled","selectCarryRequestMentionTargets","carryRequestTagKey","carryRequestTagRecentlySent","rememberCarryRequestTag","buildCarryRequestTagMessage","resolveCarRequestMentionIds","handleIncomingCarryRequestTag"]) vm.runInContext(grab(n), ctx);
const msg = (body, id = "X1", extra = {}) => Object.assign({ id, body, fromMe: false }, extra);
const run = (m, phone = "962770000066") => ctx.handleIncomingCarryRequestTag(m, { groupId: G, senderPhone: phone });
(async () => {
  // detection
  assert.strictEqual(ctx.detectCarryRequestAmount("حمل 15 دينار من الزرقا لعمان")?.amount, "15");
  assert.strictEqual(ctx.detectCarryRequestAmount("حمل ١٥ دينار")?.amount, "15");
  assert.strictEqual(ctx.detectCarryRequestAmount("حمل 7.5 دينار")?.amount, "7.5");
  assert.strictEqual(ctx.detectCarryRequestAmount("#حمل 20")?.amount, "20");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 5 حمل 15"), null, "السعر 5 without دينار never tags");
  assert.strictEqual(ctx.detectCarryRequestAmount("حمل بدون مبلغ"), null);
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 6 من الجامعة"), null);
  // Owner approval 2026-12-18: «السعر» is an approved keyword only for 15/20/25/30 with دينار
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 15 دينار من الزرقا")?.keyword, "السعر");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 20 دينار")?.amount, "20");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر ٢٥ دينار")?.amount, "25");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 20"), null, "دينار is required with السعر");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر ٣٠ دينار")?.amount, "30", "owner approval: 30 added");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 35 دينار"), null, "only approved prices");
  assert.strictEqual(ctx.detectCarryRequestAmount("السعر 6 دينار"), null, "only approved prices");
  // selection: 50 newest, excludes old/suspended/merged/bot/not-in-group/sender? sender IS active and in group
  const sel = ctx.selectCarryRequestMentionTargets();
  assert.strictEqual(sel.status, "ok"); assert.strictEqual(sel.targets.length, 50, "exactly 50");
  const names = sel.targets.map((t) => t.name);
  assert.strictEqual(names[0], "كابتن 1", "newest first");
  // actual: 66 has no message row -> excluded; newest = كابتن 1 (1 min)
  console.log("first:", names.slice(0, 3).join(" | "));
  assert.ok(!names.includes("قديم منذ 10 أيام") && !names.includes("موقوف") && !names.includes("مدموج") && !names.includes("بوت النظام") && !names.includes("خارج القروب"));
  // full run
  const r = await run(msg("حمل 15 دينار من الزرقا لعمان", "C1"));
  assert.strictEqual(r.status, "sent"); assert.strictEqual(r.amount, "15");
  assert.strictEqual(sent[0].to, G);
  assert.ok(sent[0].text.startsWith("🚚 حمل 15 دينار\nالكباتن النشطون:"));
  assert.strictEqual(sent[0].opts.mentions.length, 50);
  assert.strictEqual(sent[0].opts.quotedMessageId, "C1");
  assert.ok(!sent[0].text.includes("بوت النظام") && !sent[0].text.includes("موقوف"));
  const price = await run(msg("السعر 20 دينار من الزرقا", "P1"));
  assert.strictEqual(price.status, "sent"); assert.strictEqual(price.amount, "20");
  assert.ok(sent[sent.length - 1].text.startsWith("🚚 السعر 20 دينار\nالكباتن النشطون:"), sent[sent.length - 1].text.slice(0, 40));
  assert.strictEqual(sent[sent.length - 1].opts.mentions.length, 50);
  assert.strictEqual(sent[sent.length - 1].opts.quotedMessageId, "P1");
  assert.strictEqual((await run(msg("السعر 30 دينار من الزرقا", "P2"))).status, "sent"); assert.strictEqual(sent[sent.length - 1].opts.mentions.length, 50);
  assert.strictEqual((await run(msg("السعر 35 دينار", "P3"))).status, "not_applicable");
  // duplicate
  assert.strictEqual((await run(msg("حمل 15 دينار من الزرقا لعمان", "C2"))).status, "duplicate");
  assert.strictEqual(sent.length, 3, "one carry tag and two price-keyword tags (20 and 30)");
  // non-captain sender, fromMe, other group, disabled
  assert.strictEqual((await run(msg("حمل 9 دنانير", "C3"), "962700000000")).status, "sender_not_captain");
  assert.strictEqual((await run(msg("حمل 9 دنانير", "C4", { fromMe: true }))).status, "not_applicable");
  assert.strictEqual((await ctx.handleIncomingCarryRequestTag(msg("حمل 9 دنانير", "C5"), { groupId: "999@g.us", senderPhone: "962770000066" })).status, "not_applicable");
  settings.carry_request_tagging_enabled = "0";
  assert.strictEqual((await run(msg("حمل 9 دنانير", "C6"))).status, "disabled");
  settings.carry_request_tagging_enabled = "1";
  // no activity -> no_match
  db.prepare("DELETE FROM messages").run();
  assert.strictEqual((await run(msg("حمل 9 دنانير", "C7"))).status, "no_match");
  assert.ok(audits.some((a) => a.action === "carry_request_tag.no_match"));
  console.log("carry request tagging: ALL PASS");
})().catch((e) => { console.error(e); process.exit(1); });
