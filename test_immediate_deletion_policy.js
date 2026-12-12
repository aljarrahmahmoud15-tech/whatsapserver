"use strict";
// Owner order 2026-12-12: «أريد أن يكون الحذف لغير المعتمد، والتم الذي تُرسل من الـ captain الذي لا يوجد
// لديه رصيد كافي للطلب المنزل، تكون فورًا الحذف». These tests prove, without booting the server, that both
// deletions start in the same message-handler run (no queue, timer, approval step or delay) and that the
// revoke confirmation no longer waits for the slow in-store verification before it is probed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");

const source = fs.readFileSync("server.js", "utf8");

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker} -> ${endMarker}`);
  return source.slice(start, end);
}

const generalPolicy = slice("async function handleIncomingGeneralMessageDeletionPolicy", "\nfunction snapshotFromGroupChat");
const deletionEngine = slice("async function deleteWhatsAppMessageForEveryone", "\nasync function collectRejectedAcceptanceDeletionCandidates");
const acceptanceDelete = slice("async function deleteAcceptanceMessagesForInsufficientBalance", "\nfunction ");

test("unapproved messages are deleted inside the same handler run with no timer or queue", () => {
  const deleteIndex = generalPolicy.indexOf("await deleteWhatsAppMessageForEveryone(");
  assert.ok(deleteIndex > 0, "the policy deletes directly");
  const beforeDelete = generalPolicy.slice(0, deleteIndex);
  assert.ok(!/setTimeout|setInterval|setImmediate|process\.nextTick|debounce/.test(beforeDelete),
    "nothing may defer the deletion call");
  assert.ok(!/await new Promise/.test(beforeDelete), "no artificial wait before the deletion");
});

test("the low-balance «تم» deletion runs before any notice is sent", () => {
  const callIndex = acceptanceDelete.indexOf("await deleteWhatsAppMessageForEveryone(");
  const noticeIndex = acceptanceDelete.indexOf("notifyCaptainInsufficientAcceptanceBalance");
  assert.ok(callIndex > 0, "the acceptance path deletes the «تم»");
  assert.ok(noticeIndex === -1 || callIndex < noticeIndex, "deletion happens first, the private notice after it");
});

test("the live acceptance handler deletes the «تم» before notifying the captain", () => {
  const startIndex = source.indexOf("const acceptanceResult = registerAcceptance({");
  assert.ok(startIndex > 0, "the live acceptance handler exists");
  const handler = source.slice(startIndex, startIndex + 4000);
  const deletionIndex = handler.indexOf("await deleteAcceptanceMessagesForInsufficientBalance(");
  const noticeIndex = handler.indexOf("notifyCaptainInsufficientAcceptanceBalance");
  assert.ok(deletionIndex > 0 && noticeIndex > deletionIndex, "delete then notify, in that order");
  assert.ok(!/setTimeout|await new Promise/.test(handler.slice(0, deletionIndex)), "no delay before deleting");
});

test("the revoke stub is probed in parallel with the in-store verification", () => {
  const verifyIndex = deletionEngine.indexOf("const verification = await verifyWhatsAppMessageDeletion(originalMessage, messageId);");
  const probeIndex = deletionEngine.indexOf("fastRevokeStubProbe = whatsappRevokeStubEvidence({");
  assert.ok(probeIndex > 0 && probeIndex < verifyIndex, "the probe starts before the slow verification");
  assert.match(deletionEngine, /fastProbe: true/, "an early confirmed revoke short-circuits the fallback chain");
  assert.match(deletionEngine, /fast_probe=true/, "the early confirmation is logged for owner verification");
});

test("a cold admin snapshot refreshes once instead of leaving the message undeleted", () => {
  const guardIndex = generalPolicy.indexOf("if (!officialGroupAdminSnapshotReady())");
  assert.ok(guardIndex > 0, "the admin-snapshot guard exists");
  const guardBlock = generalPolicy.slice(guardIndex, guardIndex + 900);
  const refreshIndex = guardBlock.indexOf("readGroupSnapshot(groupId)");
  const skipIndex = guardBlock.indexOf("admin_snapshot_unavailable");
  assert.ok(refreshIndex > 0 && refreshIndex < skipIndex, "the refresh runs before the skip");
  assert.ok(guardBlock.indexOf("updateOfficialGroupAdminSnapshot(") > refreshIndex, "a successful refresh is applied");
});

test("deletion timing is recorded for owner verification", () => {
  assert.match(deletionEngine, /sinceMessageMs=\$\{/, "the start log records the arrival latency");
  assert.match(deletionEngine, /sinceMessageMs: sourceLatencyMs/, "the audit stores the arrival latency");
  assert.match(deletionEngine, /deletionDurationMs: Date\.now\(\) - deletionRequestedAtMs/, "the audit stores the deletion duration");
});

test("both owner switches stay enabled by default and neither requires approval", () => {
  assert.match(source, /function insufficientBalanceAcceptanceDeletionEnabled\(\)[\s\S]{0,200}if \(raw === null\) return true;/,
    "the low-balance «تم» deletion is on by default");
  const policyText = generalPolicy;
  assert.ok(policyText.indexOf("generalMessageDeletionEnabled()") < policyText.indexOf("await deleteWhatsAppMessageForEveryone("),
    "the general switch is checked inline, not deferred");
  assert.ok(!/owner_approval_required|pending_owner_confirmation/.test(generalPolicy + acceptanceDelete),
    "no owner approval step delays a deletion");
});

test("a low-balance rejection deletes immediately even when the setting row is absent", () => {
  const sandbox = {
    console,
    getSetting: () => null,
    INSUFFICIENT_BALANCE_ACCEPTANCE_DELETION_SETTING_KEY: "insufficient_balance_acceptance_deletion_enabled",
    audit: () => {},
    now: () => "fixture-time",
    rejectAcceptanceForBalance: () => ({ state: "rejected" }),
    sourceMessageIdsEqual: (a, b) => String(a) === String(b),
    db: { prepare: () => ({ run: () => ({ lastInsertRowid: 1 }), get: () => null, all: () => [] }) },
    walletMinimumBalanceCents: () => 0,
  };
  vm.createContext(sandbox);
  vm.runInContext(`const INSUFFICIENT_BALANCE_ACCEPTANCE_DELETION_SETTING_KEY = "insufficient_balance_acceptance_deletion_enabled";
${slice("function insufficientBalanceAcceptanceDeletionEnabled()", "\nfunction insufficientBalanceAcceptanceDeletionResponse")}
this.enabled = insufficientBalanceAcceptanceDeletionEnabled;`, sandbox);
  assert.equal(sandbox.enabled(), true);
});
