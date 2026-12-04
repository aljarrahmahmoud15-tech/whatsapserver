const assert = require('node:assert/strict');
const fs = require('node:fs');

const page = fs.readFileSync('./public/admin-v26.html', 'utf8');
const server = fs.readFileSync('./server.js', 'utf8');

// The owner approves or rejects a pending captain from the V26 employment screen.
assert.match(page, /data-invite-decision="approve" data-invite-id="\$\{Number\(item\.id\)\}">موافقة وتفعيل<\/button>/, 'approve button is rendered for a pending captain');
assert.match(page, /data-invite-decision="reject" data-invite-id="\$\{Number\(item\.id\)\}">رفض<\/button>/, 'reject button is rendered for a pending captain');
assert.match(page, /const pending=String\(item\.status\|\|''\)==='pending'/, 'buttons are limited to pending requests');
assert.match(page, /statusLabel=\(\{pending:'بانتظار الموافقة',approved:'تمت الموافقة',rejected:'مرفوض',expired:'منتهي',issued:'مُصدر'\}\)/, 'the request status is shown in Arabic');
assert.match(page, /id="inviteDecisionMessage"[^>]*role="status"[^>]*aria-live="polite"/, 'the decision result has a live status area');

// The click handler must confirm, lock the buttons, call the owner-only route, and refresh.
const handlerStart = page.indexOf("$('adminDetailPanel').addEventListener('click',async event=>{const button=event.target.closest('[data-invite-decision]')");
assert.ok(handlerStart >= 0, 'invite decision click handler exists');
const handler = page.slice(handlerStart, handlerStart + 7000);
assert.match(handler, /window\.confirm\(`تأكيد الموافقة على \$\{label\}؟/, 'approval requires explicit owner confirmation');
assert.match(handler, /window\.prompt\('سبب الرفض \(اختياري\):'/, 'rejection can record an optional reason');
assert.match(handler, /buttons\.forEach\(item=>item\.disabled=true\)/, 'buttons are locked during the decision');
assert.match(handler, /\/api\/admin\/captain-invites\/\$\{id\}\/decision/, 'the existing owner-only decision route is used');
assert.match(handler, /decision,note/, 'the decision and optional note are submitted');
assert.match(handler, /state\.invites=Array\.isArray\(data\.invites\)\?data\.invites:\[\]/, 'the invite list is refreshed after the decision');
assert.match(handler, /تمت الموافقة وتفعيل الكابتن الجديد وإرسال بطاقة الدخول\./, 'successful approval is reported');
assert.match(handler, /تم رفض طلب الانضمام وإبلاغ المتقدم\./, 'successful rejection is reported');
assert.match(handler, /catch\(error\)[\s\S]*buttons\.forEach\(item=>item\.disabled=false\)/, 'buttons are restored when the decision fails');

// The confirmation must disclose the real side effects of approval.
assert.match(page, /إرسال إشعار WhatsApp وبطاقة الدخول، إضافة الكابتن إلى القروب الرسمي، وقد تُصدر بطاقة شحن تلقائية/, 'approval confirmation explains the side effects');

// Backend guardrails remain in place.
assert.match(server, /app\.post\("\/api\/admin\/captain-invites\/:id\/decision", requireAdmin, adminMutationLimiter/, 'decision route is owner-only');
assert.match(server, /invite\.status !== "pending"/, 'already-decided invites are rejected');
assert.match(server, /captain\.join\.approved/, 'approval is audited');
assert.match(server, /captain\.join\.rejected/, 'rejection is audited');

console.log('V26 captain invite approval guardrails verified');
