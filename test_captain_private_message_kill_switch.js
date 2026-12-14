"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("server.js", "utf8");
assert.match(source, /const CAPTAIN_PRIVATE_MESSAGES_ENABLED = false;/);
assert.match(source, /captain_private_messages_disabled/);
assert.match(source, /if \(captainPrivateMessageSuppressed\(to\)\)/);
assert.match(source, /if \(captainPrivateMessageSuppressed\(`\$\{phone\}@c\.us`\)/);

const start = source.indexOf("function isCaptainPrivateMessageTarget");
const end = source.indexOf("\nconst captainBalanceImportService", start);
assert.ok(start >= 0 && end > start);
const helper = source.slice(start, end);

const captainPhones = new Set(["962799000111"]);
const context = {
  CAPTAIN_PRIVATE_MESSAGES_ENABLED: false,
  db: {
    prepare: (sql) => ({
      get: (value) => sql.includes("whatsapp_identities") ? null : (captainPhones.has(String(value)) ? { id: 7, role: "captain" } : null),
    }),
  },
  phoneWithCountry: (value) => String(value || "").replace(/[^0-9]/g, ""),
  findCaptainByPhone: (phone) => captainPhones.has(phone) ? { id: 7, role: "captain" } : null,
};
vm.createContext(context);
vm.runInContext(`${helper}\nthis.api = { isCaptainPrivateMessageTarget, captainPrivateMessageSuppressed };`, context);
assert.equal(context.api.isCaptainPrivateMessageTarget("962799000111@c.us"), true);
assert.equal(context.api.captainPrivateMessageSuppressed("962799000111@c.us"), true);
assert.equal(context.api.captainPrivateMessageSuppressed("962799000222@c.us"), false);
assert.equal(context.api.captainPrivateMessageSuppressed("120363000000000000@g.us"), false);

console.log("captain private-message kill switch: captain targets suppressed, customer and group targets preserved");
