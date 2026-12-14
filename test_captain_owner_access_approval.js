const assert = require('node:assert/strict');
const fs = require('node:fs');
const server = fs.readFileSync('server.js', 'utf8');
const panel = fs.readFileSync('public/admin-v26.html', 'utf8');

assert.match(server, /app\.post\("\/api\/admin\/captains\/:id\/access-approval", requireOwnerAdmin/);
assert.match(server, /UPDATE users SET approved_at=COALESCE\(approved_at,\?/);
assert.match(server, /captain_owner_approval_required/);
assert.match(server, /if \(!user\.approved_at\).*captain_owner_approval_required/);
assert.match(server, /if \(!link\.approved_at\).*captain_owner_approval_required/);
assert.match(server, /SELECT l\.id,l\.captain_user_id,[\s\S]*u\.approved_at/);
assert.match(server, /SELECT id,phone,role,active,account_status,approved_at,captain_whatsapp_verified_at/);
assert.match(server, /financialMutation: false, walletMutation: false, orderMutation: false/);
assert.match(panel, /data-captain-access-approval/);
assert.match(panel, /approveCaptainAccess/);
assert.match(panel, /data-safe-action="debit">خصم يدوي/);
console.log('captain owner access approval guard: PASS');
