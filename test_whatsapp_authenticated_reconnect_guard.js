'use strict';

// This test is intentionally source-only: never require server.js.
// Requiring server.js boots SQLite, Chromium/Puppeteer and WhatsApp clients.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
const authenticatedStart = source.indexOf('instance.on("authenticated"');
const authenticatedEnd = source.indexOf('  instance.on("ready"', authenticatedStart);
const disconnectedStart = source.indexOf('  instance.on("disconnected"');

assert.notEqual(authenticatedStart, -1, 'authenticated listener must exist');
assert.notEqual(authenticatedEnd, -1, 'ready listener boundary must exist');
assert.notEqual(disconnectedStart, -1, 'disconnected listener must exist');
const authenticatedBlock = source.slice(authenticatedStart, authenticatedEnd);

test('authenticated does not dispose or reconnect a successfully authenticated client', () => {
  assert.doesNotMatch(
    authenticatedBlock,
    /disposeAndScheduleReconnect\s*\(/,
    'authenticated must not destroy the client or schedule reconnect',
  );
  assert.doesNotMatch(
    authenticatedBlock,
    /whatsapp\.auth_failure/,
    'authenticated must not be recorded as auth_failure',
  );
});

test('disconnect recovery remains wired outside authenticated', () => {
  const disconnectedBlock = source.slice(disconnectedStart, disconnectedStart + 2200);
  assert.match(
    disconnectedBlock,
    /disposeAndScheduleReconnect\s*\(instance,\s*"disconnected"\)/,
    'normal disconnected recovery must remain enabled',
  );
});

test('test is session-safe and does not contain production identity values', () => {
  const testSource = fs.readFileSync(__filename, 'utf8');
  assert.doesNotMatch(testSource, /96277\d{7,}|077\d{7,}|\d{15,}@g\.us/);
});
