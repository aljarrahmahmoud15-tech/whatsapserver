// Guardrail: the owner-only test text endpoint for the official group must stay
// top-level, verified-group-only, idempotent, and financially inert.
const fs = require("fs");
const src = fs.readFileSync(__dirname + "/server.js", "utf8");
const failures = [];
const check = (ok, label) => { if (!ok) failures.push(label); };

const routeLine = src.split("\n").find((line) => line.startsWith('app.post("/api/admin/group/send-test-text"'));
check(Boolean(routeLine), "route is declared at top level");

const start = src.indexOf('app.post("/api/admin/group/send-test-text"');
const end = src.indexOf('\n});\n', src.indexOf("message.group_test_text.failed", start));
const block = start >= 0 && end > start ? src.slice(start, end) : "";
check(block.length > 500, "route body found");

check(/requireAdmin/.test(routeLine || ""), "route requires admin");
check(/consumeRateLimit\(adminActionRate/.test(block), "route is rate limited");
check(/groupId !== officialGroupId \|\| !isConfiguredGroup\(groupId\) \|\| !isServer2OutboundTargetAllowed\(groupId\)/.test(block), "only the verified official group is accepted");
check(/req\.body\?\.confirm !== true \|\| operationId\.length < 16/.test(block), "owner confirmation and operation id are required");
check(/if \(!client \|\| !isReady\)/.test(block), "route refuses to run when the bot is not ready");
check(/isWhatsAppStorageSendBlocked\(\)/.test(block), "route honors the storage-pressure send pause");
check(/registerAdminSend\(\{ operationId, chatId: groupId, message \}\)/.test(block), "route is idempotent per operation id");
check(/sendWhatsAppAtMostOnce\(groupId, message, undefined, ADMIN_SEND_TIMEOUT_MS\)/.test(block), "route sends once with a strict timeout");
check(/walletChanged: false/.test(block), "route reports no wallet change");
check(!/UPDATE\s+(captains|wallets|orders)/i.test(block), "route contains no financial mutation");
check(!/deleteWhatsAppMessage/.test(block), "route performs no deletion");

if (failures.length) {
  console.error("FAIL:", failures.join(" | "));
  process.exit(1);
}
console.log("PASS: group test text endpoint guardrails");
