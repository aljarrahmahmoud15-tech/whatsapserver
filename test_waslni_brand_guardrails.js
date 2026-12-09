const assert = require('node:assert/strict');
const fs = require('node:fs');
const server = fs.readFileSync('server.js', 'utf8');
const owner = fs.readFileSync('public/index.html', 'utf8');
const captain = fs.readFileSync('public/captain.html', 'utf8');
// The canonical brand stays the default; a sibling deployment may override it
// through BRAND_NAME / BRAND_NAME_EN without forking the code base.
assert.match(server, /const DEFAULT_COMPANY_BRAND_NAME = "وصلني الآن"/);
assert.match(server, /const DEFAULT_COMPANY_BRAND_ENGLISH = "WASLNI NOW"/);
assert.match(server, /const COMPANY_BRAND_NAME = String\(process\.env\.BRAND_NAME \|\| ""\)\.trim\(\) \|\| DEFAULT_COMPANY_BRAND_NAME;/);
assert.match(server, /const COMPANY_BRAND_ENGLISH = String\(process\.env\.BRAND_NAME_EN \|\| ""\)\.trim\(\) \|\| DEFAULT_COMPANY_BRAND_ENGLISH;/);
assert.match(server, /`┃ \$\{COMPANY_BRAND_NAME\} \| بوابة التشغيل الرسمية`/);
assert.match(owner, /وصلني الآن/);
assert.match(captain, /وصلني الآن/);
assert.doesNotMatch(server, /العزوة/);
assert.doesNotMatch(owner, /العزوة/);
assert.doesNotMatch(captain, /العزوة/);
const LEGACY_BRAND = "شركة " + "الجراح";
assert.ok(!server.includes(LEGACY_BRAND));
assert.ok(!owner.includes(LEGACY_BRAND));
assert.ok(!captain.includes(LEGACY_BRAND));
assert.ok(!captain.includes("<strong>" + "الجراح" + "</strong>"));
console.log('Waslni Now branding guardrails verified');
