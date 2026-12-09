const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");

test("pairing page falls back to the live canvas instead of a preparing spinner", () => {
  assert.match(source, /app\.get\("\/pair-live\.png"/);
  assert.match(source, /const capture = await captureLiveWhatsAppQrPng\(\{ force: req\.query\.force === "1" \}\);/);
  const pairRoute = source.slice(source.indexOf('app.get("/pair",'), source.indexOf('app.get("/qr",'));
  assert.match(pairRoute, /\/pair-live\.png\?key=/);
  assert.doesNotMatch(pairRoute, /جاري تجهيز رمز الربط/);
  assert.match(pairRoute, /img\.onload=function\(\)/);
});

test("live pairing capture is key-guarded and never exposes the payload", () => {
  const route = source.slice(source.indexOf('app.get("/pair-live.png"'), source.indexOf('app.get("/pair",'));
  assert.match(route, /if \(String\(req\.query\.key \|\| ""\) !== PAIR_PAGE_KEY\) return res\.status\(401\)\.end\(\);/);
  assert.match(route, /res\.setHeader\("Content-Type", "image\/png"\);/);
  assert.doesNotMatch(route, /qrCodeData/);
});

test("invite resolution is read-only and reports the configured match", () => {
  assert.match(source, /app\.get\("\/api\/admin\/group\/resolve-invite", requireAdmin/);
  const route = source.slice(source.indexOf('app.get("/api/admin/group/resolve-invite"'), source.indexOf('app.patch("/api/admin/group/invite-link"'));
  assert.match(route, /client\.getInviteInfo\(code\)/);
  assert.match(route, /mutation: "none"/);
  assert.doesNotMatch(route, /setSetting\(|db\.prepare\([^)]*INSERT|db\.prepare\([^)]*UPDATE/);
});
