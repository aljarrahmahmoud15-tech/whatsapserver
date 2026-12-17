// Isolated test of the car-request (ID4/ID6) tagging rule; extracts the real functions from
// server.js, runs them against a temp SQLite DB with stubbed WhatsApp. Never starts the server.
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
const db = new Database(path.join(os.tmpdir(), `car-tag-${process.pid}.sqlite`));
db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, name TEXT, registration_name TEXT, role TEXT, active INTEGER, is_bot INTEGER, account_status TEXT, archived_at TEXT);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE captain_group_membership(phone TEXT, in_group INTEGER, synced_at TEXT);`);
const add = (id, phone, name, extra = {}) => db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)").run(id, phone, name, extra.reg || null, extra.role || "captain", extra.active ?? 1, extra.bot ?? 0, extra.status || "active", extra.archived || null);
add(1, "962770000001", "قيس الزعبي ID6");            // in group, active
add(2, "962770000002", "مروان ID.6");                // in group, active
add(3, "962770000003", "حبيب ID4");                  // in group, active
add(4, "962770000004", "سامي ID6");                  // NOT in group
add(5, "962770000005", "قيس القديم", { active: 0, status: "suspended" }); add(6,"962770000006","معلّق ID6",{active:0,status:"suspended"});
add(7, "962770000007", "مدمج ID6", { archived: "x" });
add(8, "962770000008", "TAREQ-ID4-VIB");             // in group, active
add(9, "962770000009", "محمد ID40");                 // must NOT match ID4
add(10, "962770000010", "البوت", { role: "producer", bot: 1 });
add(11, "962778960765", "بوت النظام", { role: "producer", bot: 1 });
add(12, "962770000011", "درب للتوصيل VIB");
const ins = db.prepare("INSERT INTO captain_group_membership VALUES(?,1,?)");
["962770000001","962770000002","962770000003","962770000008","962770000009","962770000011"].forEach((p) => ins.run(p, new Date().toISOString()));
const settings = {};
const audits = []; const sent = [];
const ctx = {
  db, console, Symbol, Date,
  now: () => new Date().toISOString(),
  BOT_PHONE: "0778960765",
  phoneWithCountry: (p) => { const d = String(p || "").replace(/\D/g, "").replace(/^0/, ""); return d.startsWith("962") ? d : "962" + d; },
  getSetting: (k, d) => (k in settings ? settings[k] : d),
  officialGroupMembershipSnapshot: () => ({ fresh: true, syncedAt: null, phones: new Set(db.prepare("SELECT phone FROM captain_group_membership").all().map((r) => r.phone)) }),
  syncOfficialGroupMembershipCache: async () => ({ status: "completed" }),
  isOfficialGroupTarget: (g) => g === G,
  audit: (action, type, id, details) => audits.push({ action, details }),
  serializedMessageId: (m) => m.id || null,
  withTimeout: async (p) => p,
  readGroupSnapshot: async () => ({ participants: [
    { id: "962770000001@c.us", user: "962770000001" },
    { id: "88112233@lid", user: "88112233" },
    { id: "88112244@lid", user: "88112244" },
    { id: "962770000009@c.us", user: "962770000009" } ] }),
  resolveGroupParticipantPhone: async (p) => ({ "88112233@lid": "962770000002", "88112244@lid": "962770000003" }[p.id] || null),
  client: { sendMessage: async (to, text, opts) => { sent.push({ to, text, opts }); return { id: { id: "X" } }; } },
};
vm.createContext(ctx);
for (const line of src.split("\n")) { if (/^const (CAR_REQUEST_|carRequestTaggedKeys|ARABIC_DIGITS)/.test(line)) vm.runInContext(line, ctx); }
for (const n of ["carRequestTaggingEnabled","normalizeCarRequestText","detectCarRequestTypes","carTypeNamePattern","matchCarCaptainsByNames","selectCarRequestMentionTargets","resolveCarRequestMentionIds","carRequestTagKey","carRequestTagRecentlySent","rememberCarRequestTag","buildCarRequestTagMessage","handleIncomingCarRequestTag"]) vm.runInContext(grab(n), ctx);
const msg = (body, id = "MSG1", extra = {}) => Object.assign({ id, body, fromMe: false }, extra);
const run = (m, phone = "962770000011") => ctx.handleIncomingCarRequestTag(m, { groupId: G, senderPhone: phone });
(async () => {
  // detection
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("السعر 6 سيارة ID6 من الجامعة لإربد")), ["ID6"]);
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("السعر 5 id4 شب")), ["ID4"]);
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("السعر 7 آي دي 6")), ["ID6"]);
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("ID6 سعر 5")), ["ID6"]);
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("ID6 هلا شباب")), [], "no order hint -> none");
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("السعر 5 هيونداي")), [], "no car type -> none");
  assert.deepStrictEqual(Array.from(ctx.detectCarRequestTypes("السعر 5 ID40")), [], "ID40 not ID4");
  // ID6 run
  const r1 = await run(msg("السعر 6 سيارة ID6 من الجامعة لإربد", "M1"));
  assert.strictEqual(r1.status, "sent"); assert.strictEqual(r1.mentioned, 2, "only in-group ID6 (lid resolved)");
  const s1 = sent[0];
  assert.strictEqual(s1.to, G);
  assert.ok(s1.text.startsWith("🚗 مطلوب سيارة ID6"));
  assert.ok(s1.text.includes("(قيس الزعبي ID6)") && s1.text.includes("(مروان ID.6)"), "registered names shown");
  assert.deepStrictEqual(s1.opts.mentions.sort(), ["88112233@lid", "962770000001@c.us"]);
  assert.strictEqual(s1.opts.quotedMessageId, "M1", "quotes the order");
  assert.strictEqual(audits.filter((a) => a.action === "car_request_tag.sent").length, 1);
  // duplicate body same sender -> no second message
  assert.strictEqual((await run(msg("السعر 6 سيارة ID6 من الجامعة لإربد", "M2"))).status, "duplicate");
  assert.strictEqual(sent.length, 1);
  // ID4 run -> only حبيب (TAREQ not in group, ID40 excluded, bot excluded)
  const r3 = await run(msg("السعر 5 ID4 شب من الجامعة للزرقا", "M3"));
  assert.strictEqual(r3.status, "sent"); assert.strictEqual(sent.length, 2);
  assert.ok(sent[1].text.includes("(حبيب ID4)") && !sent[1].text.includes("ID40"));
  assert.deepStrictEqual(sent[1].opts.mentions, ["88112244@lid"]);
  // non-captain sender
  assert.strictEqual((await run(msg("السعر 5 ID6 xx", "M5"), "962700000000")).status, "sender_not_captain");
  // bot message ignored
  assert.strictEqual((await run(msg("السعر 5 ID6", "M6", { fromMe: true }))).status, "not_applicable");
  // other group ignored
  assert.strictEqual((await ctx.handleIncomingCarRequestTag(msg("السعر 5 ID6", "M7"), { groupId: "999@g.us", senderPhone: "962770000011" })).status, "not_applicable");
  // owner switch off
  settings.car_request_tagging_enabled = "0";
  assert.strictEqual((await run(msg("السعر 5 ID6 yy", "M8"))).status, "disabled");
  settings.car_request_tagging_enabled = "1";
  // stale membership -> skip + refresh, no send
  const snapBackup = ctx.officialGroupMembershipSnapshot;
  ctx.officialGroupMembershipSnapshot = () => ({ fresh: false, phones: new Set() });
  const s0 = sent.length;
  assert.strictEqual((await run(msg("السعر 5 ID6 zz", "M9"))).status, "membership_stale");
  assert.strictEqual(sent.length, s0, "no send on stale membership");
  ctx.officialGroupMembershipSnapshot = snapBackup;
  // no in-group targets: remove ID4 captain from membership
  db.prepare("DELETE FROM captain_group_membership WHERE phone='962770000003'").run();
  const r10 = await run(msg("السعر 5 ID4 aa", "M10"));
  assert.strictEqual(r10.status, "unresolved"); assert.ok(audits.some((a) => a.action === "car_request_tag.unresolved"));
  db.prepare("DELETE FROM captain_group_membership").run();
  const r11 = await run(msg("السعر 5 ID6 bb", "M11"));
  assert.strictEqual(r11.status, "no_match"); assert.ok(audits.some((a) => a.action === "car_request_tag.no_match"));
  const sCount = sent.length;
  assert.strictEqual(sCount, 2, "no extra message on no_match/unresolved");
  console.log("car request tagging: ALL PASS");
})().catch((e) => { console.error(e); process.exit(1); });
