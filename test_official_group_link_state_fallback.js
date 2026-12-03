const assert = require('node:assert/strict');
const fs = require('node:fs');
const server = fs.readFileSync('./server.js', 'utf8');
assert.match(server, /const storedInviteUrl = normalizeOfficialGroupInviteUrl\(getSetting\(OFFICIAL_GROUP_INVITE_SETTING_KEY/, 'يستخدم رابط الدعوة المحفوظ عندما لا يعيد WhatsApp رمز الدعوة');
assert.match(server, /inviteUrl: inviteUrl \|\|/, 'يعيد رابط الدعوة المحفوظ في استجابة link-state');
assert.doesNotMatch(server, /chat\.whatsapp\.com\/[A-Za-z0-9_-]{10,}/, 'لا يوجد رابط دعوة مثبت في الخادم');
console.log('official group link-state fallback verified');
