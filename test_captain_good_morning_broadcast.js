const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('./server.js', 'utf8');

assert.match(server, /const CAPTAIN_GOOD_MORNING_CONFIRMATION = "SEND_GOOD_MORNING_TO_OFFICIAL_GROUP_CAPTAINS"/, 'the owner confirmation token is fixed');
assert.match(server, /صباح الرزق والبركة/, 'the greeting starts with the requested good-morning blessing');
assert.match(server, /فريق وصلني الآن/, 'the greeting is signed by the company');
assert.match(server, /const captainGoodMorningBroadcasts = new Map\(\)/, 'the broadcast has an in-memory run registry');
assert.match(server, /async function officialGroupCaptainRecipients\(groupId\)/, 'recipients are resolved from the official group snapshot');
assert.match(server, /role='captain' AND is_bot=0 AND active=1 AND account_status='active'/, 'only active non-bot captains are selected');
assert.match(server, /recipientByPhone\.has\(phone\)/, 'captains must be present in the official group participant list');
assert.match(server, /GOOD-MORNING-\$\{runKey\}-\$\{member\.id\}/, 'each captain has a stable per-run idempotency key');
assert.match(server, /\["sent", "delivered", "uncertain"\]\.includes\(existing\.delivery_status\)/, 'sent, delivered and uncertain notices are never resent');
assert.match(server, /CAPTAIN_GOOD_MORNING_MIN_DELAY_MS = 4500/, 'private messages are throttled to reduce WhatsApp block risk');
assert.match(server, /await sendWhatsAppAtMostOnce\(recipient, CAPTAIN_GOOD_MORNING_MESSAGE/, 'the greeting uses the at-most-once plain-text sender');
assert.match(server, /app\.get\("\/api\/admin\/captains\/good-morning\/preview", requireOwnerAdmin/, 'preview is owner-only');
assert.match(server, /app\.post\("\/api\/admin\/captains\/good-morning", requireOwnerAdmin/, 'send is owner-only');
assert.match(server, /recipients\.members\.length !== expectedCount/, 'the live recipient count must match the owner preview');
assert.match(server, /financialMutation: false, groupMutation: false/, 'the greeting cannot change wallets or group membership');
assert.match(server, /app\.get\("\/api\/admin\/captains\/good-morning\/:runKey", requireOwnerAdmin/, 'progress is readable by the owner only');

const groupLinkPreviewStart = server.indexOf('app.get("/api/admin/captains/group-link/preview"');
const groupLinkProgressStart = server.indexOf('app.get("/api/admin/captains/group-link/:runKey"');
assert.ok(groupLinkPreviewStart > 0 && groupLinkProgressStart > groupLinkPreviewStart, 'group-link owner routes exist');
const groupLinkRoutes = server.slice(groupLinkPreviewStart, groupLinkProgressStart);
assert.match(groupLinkRoutes, /await officialGroupCaptainRecipients\(configuredRuntimeGroupId\(\)\)/, 'group-link broadcast recipients are limited to captains currently in the official group');
assert.match(groupLinkRoutes, /scope === "all"/, 'the owner may explicitly widen the broadcast to every active registered captain');
assert.match(groupLinkRoutes, /String\(req\.(query|body)\?\.scope \|\| "official-group"\)/, 'the default group-link scope remains the official group');
assert.match(groupLinkRoutes, /recipients\.members\.length !== expectedCount/, 'the live official-group captain count must match the owner preview');
assert.match(server, /member\.recipientId && \/@\(c\\\.us\|lid\)\$\/i\.test\(member\.recipientId\)/, 'group-link broadcast prefers the participant WhatsApp id for LID members');
assert.match(server, /GROUP-LINK-\$\{runKey\}-\$\{member\.id\}/, 'group-link broadcast has a stable per-captain idempotency key');
assert.match(server, /function normalizeCaptainGroupLinkCustomMessage\(value, inviteUrl\)/, 'group-link accepts an owner-provided message only when it contains the invite link');
assert.match(groupLinkRoutes, /req\.body\?\.message/, 'the send route accepts an optional custom message');
assert.match(server, /const webVersionSetting = String\(process\.env\.WHATSAPP_WEB_VERSION \|\| ""\)\.trim\(\)[\s\S]*?webVersion: webVersionSetting \|\| "2\.3000\.1058029178-alpha"/, 'the WhatsApp client pins an explicit known-stable web build');
assert.match(server, /webVersionCache: \{ type: "local", path: path\.join\(__dirname, "wa-version-cache"\), strict: true \}/, 'the pinned web build is served from a bundled local cache and cannot fall back to latest');
assert.match(server, /process\.env\.WHATSAPP_SET_DISPLAY_NAME === "true"/, 'automatic display-name updates stay opt-in because they can reload a fresh session');
assert.match(server, /function shouldIgnoreTransientBrowserLifecycleError\(\)/, 'transient page-navigation errors must not destroy a freshly paired session');
assert.match(server, /\["starting", "qr", "authenticated", "ready", "loading"\]\.includes/, 'the guard covers every active pairing lifecycle state');
assert.match(server, /members\.push\(\{ id: Number\(captain\.id\), phone, name: String\(captain\.name \|\| ""\)\.slice\(0, 120\), recipientId: `\$\{phone\}@c\.us` \}\)/, 'all-captain broadcasts use the direct phone id and skip a slow per-recipient lookup');

console.log('Captain good-morning broadcast guardrails verified');
