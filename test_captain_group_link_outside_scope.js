const assert = require("node:assert/strict");
const fs = require("node:fs");

const server = fs.readFileSync("server.js", "utf8");

assert.match(server, /async function outsideGroupCaptainRecipients\(groupId, inviteUrl = ""\)/, "outside-group recipient scope exists");
assert.match(server, /phonesAlreadySentGroupInvite\(inviteUrl\)/, "recipients who already received this invite are skipped");
assert.match(server, /const inGroup = await officialGroupCaptainRecipients\(groupId\);/, "group members are read from the live official group");
assert.match(server, /const excludedPhones = new Set\(inGroup\.members\.map\(\(member\) => member\.phone\)\);/, "registered group members are excluded");
assert.match(server, /all\.members\.filter\(\(member\) => !excludedPhones\.has\(member\.phone\) && !alreadySent\.has\(member\.phone\)\)/, "only captains outside the group remain recipients");

const scopeGates = server.match(/\["official-group", "outside-group", "all"\]/g) || [];
assert.ok(scopeGates.length >= 2, "preview and send both accept the outside-group scope");

const messageStart = server.indexOf("function captainGroupLinkMessage(");
const messageEnd = server.indexOf("function normalizeCaptainGroupLinkCustomMessage(", messageStart);
assert.ok(messageStart > 0 && messageEnd > messageStart, "group link message builder exists");
const message = server.slice(messageStart, messageEnd);
assert.match(message, /"🌹 أهلًا وسهلًا فيكم\."/);
assert.match(message, /«\$\{BOT_SIGNATURE\}»/);
assert.match(message, /`رابط الانضمام: \$\{inviteUrl\}`/);
assert.match(message, /"يرجى الانضمام من نفس رقم الواتساب المسجل في النظام\."/);

console.log("outside-group group-link scope and message verified");
