const assert = require('node:assert/strict');
const fs = require('node:fs');

const server = fs.readFileSync('server.js', 'utf8');
const captainPanel = fs.readFileSync('public/captain.html', 'utf8');
const adminPanel = fs.readFileSync('public/admin-v26.html', 'utf8');

// The access request is a per-attempt gate, not a permanent captain flag.
assert.match(server, /CREATE TABLE IF NOT EXISTS captain_access_requests/);
assert.match(server, /status IN \('pending','approved','consumed','rejected','expired'\)/);
assert.match(server, /request_token_hash TEXT NOT NULL UNIQUE/);
assert.match(server, /CAPTAIN_ACCESS_REQUEST_TTL_MS/);
assert.match(server, /CAPTAIN_ACCESS_APPROVAL_TTL_MS/);
assert.match(server, /function createCaptainAccessRequest\(phone/);
assert.match(server, /function getCaptainAccessRequestByToken\(token\)/);
assert.match(server, /function consumeCaptainAccessRequest\(id, userId\)/);

// First phone submission creates a request and returns before any session or OTP.
assert.match(server, /app\.post\("\/api\/captain\/login", async \(req, res\) =>/);
assert.match(server, /status: "pending_owner_approval"/);
assert.match(server, /accessRequestToken: created\.token/);
assert.match(server, /لن يُرسل رمز ولن تُنشأ جلسة قبل الموافقة/);
assert.match(server, /if \(!accessRequestToken\)/);
assert.match(server, /createCaptainAccessRequest\(phone, \{ captainUserId: user\?\.id \|\| null, source: "phone_login" \}\)/);
assert.match(server, /app\.get\("\/api\/captain\/access-requests\/:token"/);

// Approved access is bound to one request and consumed when the session is created.
assert.match(server, /status='approved' AND expires_at>\?/);
assert.match(server, /completeCaptainPhoneLogin\(user, res, accessRequest\.id\)/);
assert.match(server, /consumeCaptainAccessRequest\(accessRequestId, user\.id\)/);
assert.match(server, /code: "captain_access_request_consumed"/);
assert.match(server, /UPDATE captain_access_requests SET status='consumed'/);

// Owner decisions are protected and do not touch financial, order, or settlement data.
assert.match(server, /app\.get\("\/api\/admin\/captain-access-requests", requireOwnerAdmin/);
assert.match(server, /app\.post\("\/api\/admin\/captain-access-requests\/:id\/decision", requireOwnerAdmin/);
assert.match(server, /\["approve", "reject"\]/);
assert.match(server, /financialMutation: false, walletMutation: false, orderMutation: false/);
assert.match(server, /captain\.access_request\.\$\{status\}/);

// Magic links also require a fresh request before issuing a WhatsApp code.
assert.match(server, /const accessRequestToken = String\(req\.body\?\.accessRequestToken \|\| ""\)\.trim\(\);/);
assert.match(server, /source: "magic_link"/);
assert.match(server, /accessRequestId: accessRequest\.id/);
assert.match(server, /INSERT INTO captain_auth_challenges\(captain_user_id,phone,purpose,code_hash,attempts,expires_at,created_at,access_request_id\)/);
assert.doesNotMatch(server, /if \(!link\.approved_at\).*captain_owner_approval_required/);

// Existing sessions continue to use activity, identity, verification, and group checks;
// they are not invalidated merely because approved_at is absent.
const sessionAccessBlock = server.slice(server.indexOf('async function validateCaptainSessionGroupAccess'), server.indexOf('function requireCaptain', server.indexOf('async function validateCaptainSessionGroupAccess')));
assert.doesNotMatch(sessionAccessBlock, /if \(!user\.approved_at\)/);
assert.match(sessionAccessBlock, /getCaptainOfficialGroupMembership\(user\.phone\)/);

// The V26 owner panel exposes request-level decisions, not permanent captain approval.
assert.match(adminPanel, /captainAccessRequestsPanel/);
assert.match(adminPanel, /data-access-request-decision="approve"/);
assert.match(adminPanel, /data-access-request-decision="reject"/);
assert.doesNotMatch(adminPanel, /data-captain-access-approval/);
assert.doesNotMatch(adminPanel, /approveCaptainAccess/);
assert.match(adminPanel, /data-safe-action="debit">خصم يدوي/);

// The captain page persists only the opaque request token for polling and clears it on logout.
assert.match(captainPanel, /waslni\.captain\.accessRequestToken/);
assert.match(captainPanel, /beginCaptainAccessRequestWait/);
assert.match(captainPanel, /\/api\/captain\/access-requests\//);
assert.match(captainPanel, /clearCaptainAccessRequest\(\)/);
assert.match(captainPanel, /\/api\/captain\/logout/);

console.log('captain per-attempt owner access request guard: PASS');
