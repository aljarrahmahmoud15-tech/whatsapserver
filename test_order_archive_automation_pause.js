const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("server.js", "utf8");
assert.match(source, /const ORDER_ARCHIVE_AUTOMATION_ENABLED = String\(process\.env\.ORDER_ARCHIVE_AUTOMATION_ENABLED \?\? "true"\)\.trim\(\)\.toLowerCase\(\) !== "false";/,
  "terminal-order auto-archive is enabled by default and can be paused explicitly");

const schedulerMatch = source.match(/^function startOrderArchiveScheduler\(\) \{[\s\S]*?^\}/m);
assert.ok(schedulerMatch, "archive scheduler exists");

function runScheduler(enabled) {
  const state = { cutoffInitializations: 0, archiveCalls: 0, intervals: [] };
  const context = {
    ORDER_ARCHIVE_AUTOMATION_ENABLED: enabled,
    ORDER_ARCHIVE_AFTER_MS: 24 * 60 * 60 * 1000,
    ORDER_ARCHIVE_INTERVAL_MS: 24 * 60 * 60 * 1000,
    initializeCaptainOrderVisibilityCutoffOnce: async () => {
      state.cutoffInitializations += 1;
      return { skipped: true };
    },
    archiveExpiredOrders: () => { state.archiveCalls += 1; },
    setInterval: (callback) => { state.intervals.push(callback); return { unref() {} }; },
    setTimeout: () => ({ unref() {} }),
    console: { log() {}, error() {} },
  };
  vm.runInNewContext(`${schedulerMatch[0]}\nthis.startScheduler = startOrderArchiveScheduler;`, context);
  context.startScheduler();
  return state;
}

const disabled = runScheduler(false);
assert.equal(disabled.cutoffInitializations, 1, "the visibility-cutoff initialization remains available");
assert.equal(disabled.archiveCalls, 0, "no archive sweep runs when explicitly paused");
assert.equal(disabled.intervals.length, 0, "no periodic archive is scheduled when explicitly paused");

const enabled = runScheduler(true);
assert.equal(enabled.cutoffInitializations, 1, "the visibility-cutoff initialization remains available");
assert.equal(enabled.archiveCalls, 1, "one initial archive sweep runs");
assert.equal(enabled.intervals.length, 1, "a periodic archive is scheduled");
enabled.intervals[0]();
assert.equal(enabled.archiveCalls, 2, "the scheduled sweep runs on its interval");

console.log("terminal order archive automation is enabled by default and still supports an explicit pause");
