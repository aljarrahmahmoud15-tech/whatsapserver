"use strict";
// Cancellation notices are private to the executor captain. The old group-card
// sender remains only as a fail-closed audit stub; no cancellation path calls it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("server.js", "utf8");
assert.equal((source.match(/sendFinalBookingCancellation\(/g) || []).length, 1, "only the disabled group-card sender definition remains");
const senderStart = source.indexOf("async function sendFinalBookingCancellation");
const senderEnd = source.indexOf("\nfunction formatAcceptance", senderStart);
assert.ok(senderStart >= 0 && senderEnd > senderStart, "disabled group-card sender slice exists");
const sender = source.slice(senderStart, senderEnd);
assert.match(sender, /reason: "captain_private_only"/);
assert.match(sender, /groupNotification: false/);
assert.doesNotMatch(sender, /notificationEnabled\(|sendServer2DirectAtMostOnce\(|sendWhatsAppAtMostOnce\(|client\.sendMessage\(/);

const captainNoticeStart = source.indexOf("async function notifyOrderCancellationCaptain(");
const captainNoticeEnd = source.indexOf("async function notifyPendingOrderCancellationCaptain(", captainNoticeStart);
assert.ok(captainNoticeStart >= 0 && captainNoticeEnd > captainNoticeStart);
assert.match(source.slice(captainNoticeStart, captainNoticeEnd), /recipient: captain, role: "executor"/);
assert.match(source, /async function notifyPendingOrderCancellationCaptain\([\s\S]*?settlementReversed: false, recordType: "candidate"/);
assert.match(source, /if \(role !== "executor"\) return \{ status: "suppressed", reason: "captain_only" \}/);
assert.doesNotMatch(source, /notifyOrderCancellationParties\(/);

// Keep regression coverage for the legacy cancellation text's safe rendering,
// although production no longer posts this text to the group.
const textStart = source.indexOf("function finalBookingCancellationText");
const textEnd = source.indexOf("\nconst confirmationDeliveryInFlight", textStart);
assert.ok(textStart >= 0 && textEnd > textStart, "legacy text formatter remains safe to inspect");
const moneyLine = source.match(/^const money = .*$/m);
assert.ok(moneyLine, "money helper found");
const context = { module: { exports: {} } };
vm.createContext(context);
vm.runInContext(`${moneyLine[0]}\n${source.slice(textStart, textEnd)}\nthis.finalBookingCancellationText = finalBookingCancellationText;`, context);
const settledRow = { id: 905, order_no: 905, price_cents: 500, origin: "جبل عمان", destination: "كفر اسد", producer_name_snapshot: "Fixture producer", captain_name_snapshot: "Fixture executor", status: "cancelled", accepted_message_id: "fixture-acceptance" };
const detailed = context.finalBookingCancellationText(settledRow).split("\n");
assert.equal(detailed.length, 6);
assert.match(detailed[2], /🔴 إلغاء الحجز #905/);
assert.match(detailed[5], /عُكست التسوية/);
const bareRow = { order_no: 906, price_cents: 700, accepted_message_id: "fixture-acceptance" };
const fallback = context.finalBookingCancellationText(bareRow);
assert.equal(fallback.split("\n").length, 6);
assert.match(fallback, /🔴 إلغاء الحجز #906/);
assert.doesNotMatch(fallback, /\d{7,}|@lid|@g\.us/);
assert.deepEqual(context.finalBookingCancellationText(null).split("\n"), ["🔴 رفض أو إلغاء الطلب", "📌 غير معتمد — لا توجد عمولة أو تسوية."]);

console.log("cancellation group card cannot send; captain-only notification and safe legacy text guard passed");
