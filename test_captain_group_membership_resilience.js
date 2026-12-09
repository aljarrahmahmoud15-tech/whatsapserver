const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('./server.js', 'utf8');

const snapshotStart = server.indexOf('async function readGroupSnapshot(');
const snapshotEnd = server.indexOf('const CAPTAIN_GROUP_ACCESS_PURPOSE');
assert.ok(snapshotStart > 0 && snapshotEnd > snapshotStart, 'group snapshot reader exists');
const snapshotCode = server.slice(snapshotStart, snapshotEnd);
assert.match(snapshotCode, /if \(forceRefresh\) \{[\s\S]*?return null;\s*\}\s*const fallbackChat/, 'fresh membership failures never fall back to a stale participant snapshot');

const helperStart = server.indexOf('async function resolveOfficialGroupLidPhones(');
const helperEnd = server.indexOf('async function loadOfficialGroupMemberPhones(');
assert.ok(helperStart > 0 && helperEnd > helperStart, 'LID membership resolver exists');
const helperCode = server.slice(helperStart, helperEnd);
assert.match(helperCode, /findPersistedWhatsappPhone\(lid\)/, 'persisted LID mappings are reused');
assert.match(helperCode, /whatsappLidPhoneCache\.get\(lid\)/, 'warm in-memory LID mappings are reused');
assert.match(helperCode, /client\.getContactLidAndPhone\(chunk\)/, 'LID mappings are requested from WhatsApp in bounded chunks');
assert.match(helperCode, /resolveWhatsappLidsFromConfiguredGroup\(\[\.\.\.pending\], \{ hydrateGroup: false \}\)/, 'the configured group mapping is used as a fallback');
assert.match(helperCode, /resolveWhatsappLidsDirectFromPage\(\[\.\.\.pending\]\)/, 'the direct page toPn mapping is the final fallback');

const loadStart = server.indexOf('async function loadOfficialGroupMemberPhones(');
const loadEnd = server.indexOf('async function getCaptainOfficialGroupMembership(');
assert.ok(loadStart > 0 && loadEnd > loadStart, 'captain membership loader exists');
const loadCode = server.slice(loadStart, loadEnd);
assert.match(loadCode, /let snapshot = await readGroupSnapshot\(groupId, \{ forceRefresh: true \}\)/, 'the loader still prefers a fresh snapshot');
assert.match(loadCode, /await new Promise\(\(resolve\) => setTimeout\(resolve, 1500\)\)/, 'the loader waits briefly for WhatsApp metadata to warm');
assert.match(loadCode, /snapshot = await readGroupSnapshot\(groupId, \{ forceRefresh: true \}\)/, 'the loader retries with another fresh snapshot, never a stale chat snapshot');
assert.match(loadCode, /const phoneByLid = await resolveOfficialGroupLidPhones\(lids\);/, 'the loader uses the resilient LID resolver');
assert.doesNotMatch(loadCode, /catch \(_\) \{ return \{ status: "unavailable" \}; \}/, 'a mapping failure no longer fails the whole membership check');

assert.match(server, /function warmOfficialGroupSnapshot\(generation = connectionGeneration\)/, 'group metadata is warmed after every ready event');
assert.match(server, /readGroupSnapshot\(groupId, \{ forceRefresh: true \}\)\.then/, 'the warm-up uses forced snapshots, never stale ones');
assert.match(server, /\[WhatsApp\]\[GroupWarmup\] ready participants=/, 'the warm-up result is logged');
assert.match(server, /warmOfficialGroupSnapshot\(generation\);/, 'the ready handler starts the group warm-up');

assert.match(snapshotCode, /allowDegraded = forceRefresh && Number\.isFinite\(readyAtMs\) && Date\.now\(\) - readyAtMs < 15 \* 60 \* 1000/, 'the live chat model is only allowed inside a bounded post-ready window');
assert.match(snapshotCode, /freshness: metadataRefreshed \? "network_refreshed" : "live_chat_model"/, 'each snapshot records whether it was network-refreshed');
assert.match(snapshotCode, /queryAndUpdateGroupMetadataById\(\{ id: requestedId \}\)/, 'metadata is queried by id even when the chat model is cold');
assert.match(snapshotCode, /reason: "forced_snapshot_deadline" \}\), 6000/, 'a forced snapshot is bounded on the Node side so a throttled page timer cannot stall login');
assert.match(snapshotCode, /if \(forceRefresh && \(!result \|\| !result\.ok\) && allowDegraded\)/, 'the live chat fallback is limited to the bounded post-ready window');
assert.match(snapshotCode, /withTimeout\(clientAtStart\.getChatById\(groupId\), 5000, null\)/, 'the live chat fallback is itself time-bounded');
assert.match(snapshotCode, /liveSnapshot\.freshness = "live_chat_model"/, 'the live chat fallback is labelled so diagnostics stay honest');
assert.match(snapshotCode, /const networkCold = Date\.now\(\) - lastNetworkGroupSnapshotAt > 5 \* 60 \* 1000/, 'the live model only competes while the network path is cold');
assert.match(snapshotCode, /const allowLiveModel = allowDegraded && networkCold/, 'the live model race is doubly gated');
assert.match(snapshotCode, /if \(result\.snapshot\.freshness === "network_refreshed"\) lastNetworkGroupSnapshotAt = Date\.now\(\)/, 'successful network refreshes are remembered');
assert.doesNotMatch(snapshotCode, /if \(!chat \|\| !chat\.groupMetadata\) return \{ ok: false, reason: "group_chat_metadata_unavailable"[\s\S]{0,200}queryAndUpdateGroupMetadataById/, 'the cold-chat guard no longer runs before the metadata query');

const membershipStart = server.indexOf('async function getCaptainOfficialGroupMembership(');
const membershipEnd = server.indexOf('function revokeCaptainOfficialGroupVerification(');
const membershipCode = server.slice(membershipStart, membershipEnd);
assert.ok(membershipCode.indexOf('members.memberPhones.has(normalizedPhone)') < membershipCode.indexOf('members.unresolvedLids'), 'a found captain is accepted before unrelated unresolved LIDs are considered');

const syncStart = server.indexOf('async function syncOfficialGroupMembershipCache(');
const syncEnd = server.indexOf('function startOfficialGroupMembershipSync(');
assert.ok(syncStart > 0 && syncEnd > syncStart, 'weekly membership sync exists');
const syncCode = server.slice(syncStart, syncEnd);
assert.match(syncCode, /const resolvedNonJordan = \/\^\\d\{8,15\}@c\\\.us\$\/i\.test\(rawId\)/, 'a resolved non-Jordan number is distinguished from an unresolved identity');
assert.match(syncCode, /if \(!resolvedNonJordan\) return \{ status: "membership_identity_unresolved" \};/, 'genuinely unresolved identities still abort the sync');
assert.match(syncCode, /unresolved\.push\(rawId\);/, 'resolved non-Jordan participants are recorded');
assert.match(syncCode, /continue;/, 'one resolved non-Jordan participant does not abort the entire sync');
assert.match(syncCode, /status: "completed", groupId, count: phones\.size, skipped: unresolved\.length/, 'the completed sync reports skipped participants');

console.log('Captain group membership resilience guardrails verified');
