const assert = require('node:assert/strict');
const fs = require('node:fs');

// Guard the approved minimal captain view: visual hiding only, no financial or route changes.
const captain = fs.readFileSync('./public/captain.html', 'utf8');

assert.match(captain, /<style id="captain-minimal-style">/, 'minimal style block exists');
assert.match(captain, /#app\.captain-minimal > :not\(\.captain-minimal-keep\)\{display:none!important\}/, 'all non-approved app children are hidden');
assert.match(captain, /#app\.captain-minimal > \.captain-minimal-keep\.captain-account-item\{display:block!important\}/, 'the approved withdrawal panel stays visible');
assert.match(captain, /#app\.captain-minimal\.captain-topup-open > \.topup-window,\n    #app\.captain-minimal\.captain-topup-open > \.topup-cards\{display:block!important\}/, 'top-up request and card redemption panels appear only when requested');
assert.match(captain, /body\.captain-minimal-page \.bar\{display:none!important\}/, 'brand bar is hidden in minimal mode');

const appStart = captain.indexOf('<section id="app" class="hidden">');
const scriptStart = captain.indexOf('<script>', appStart);
assert.ok(appStart >= 0 && scriptStart > appStart, 'captain app markup is present');
const app = captain.slice(appStart, scriptStart);

assert.match(app, /<div class="head captain-minimal-keep">/, 'minimal header is kept');
assert.match(app, /id="captain-minimal-refresh"/, 'refresh button exists');
assert.match(app, /id="captain-topup-toggle" type="button" aria-expanded="false">طلب بطاقة شحن<\/button>/, 'top-up request button is available in the minimal header');
assert.match(app, /class="topup-request topup-window panel captain-account-item hidden"[^>]*aria-label="طلب بطاقة شحن الرصيد"/, 'top-up request panel stays in the DOM');
assert.match(app, /<h2>طلب بطاقة شحن<\/h2>/, 'top-up panel explains the request path');
assert.match(app, /class="topup-cards panel captain-account-item"[^>]*aria-label="بطاقات شحن الرصيد"/, 'card redemption panel stays in the DOM');
assert.match(app, /id="captain-minimal-balance"[^>]*class="panel captain-minimal-keep captain-minimal-balance"/, 'balance panel is kept');
assert.match(app, /id="minimal-balance"/, 'balance value is shown');
assert.match(app, /id="minimal-wallet-fixed"/, 'fixed five-dinar floor is shown');
assert.match(app, /id="minimal-wallet-withdrawable"/, 'withdrawable amount is shown');
assert.match(app, /id="captain-executed-only"[^>]*class="panel captain-minimal-keep"/, 'executed orders panel is kept');
assert.match(app, /id="captain-executed-count"/, 'executed orders counter exists');
assert.match(app, /id="captain-executed-list"/, 'executed orders list exists');
assert.match(app, /class="topup-request panel withdrawal-request-panel captain-account-item captain-minimal-keep"[^>]*aria-label="طلب سحب المستحقات"/, 'withdrawal panel is kept');
assert.match(app, /<h2>سحب الرصيد<\/h2>/, 'withdrawal heading uses the approved wording');
assert.match(app, /id="withdrawal-request-value"/, 'withdrawal amount input remains');
assert.match(app, /id="withdrawal-request-btn"/, 'withdrawal submit button remains');
assert.doesNotMatch(app, /OWNER APPROVAL/, 'English owner approval badge is removed');

assert.match(captain, /document\.getElementById\('app'\)\?\.classList\.add\('captain-minimal'\)/, 'render activates minimal mode');
assert.match(captain, /document\.body\.classList\.toggle\('captain-minimal-page', id === 'app' && Boolean\(document\.getElementById\('app'\)\?\.classList\.contains\('captain-minimal'\)\)\)/, 'body class follows the active app view');
assert.match(captain, /function setCaptainTopupOpen\(open\) \{ const app = document\.getElementById\('app'\); const button = document\.getElementById\('captain-topup-toggle'\); const next = Boolean\(open\);/, 'top-up visibility has a single controlled toggle');
assert.match(captain, /app\.classList\.toggle\('captain-topup-open', next\)/, 'toggle controls the approved reveal class');
assert.match(captain, /button\.textContent = next \? 'إخفاء طلب البطاقة' : 'طلب بطاقة شحن'/, 'button label reflects open and closed states');
assert.match(captain, /\$\('#captain-topup-toggle'\)\?\.addEventListener\('click', \(\) => \{/, 'top-up button has a click handler');
assert.match(captain, /document\.querySelector\('\.topup-window'\)\?\.scrollIntoView\(\{behavior:'smooth', block:'start'\}\)/, 'opening scrolls to the top-up request panel');
assert.match(captain, /const executedTrips = trips\.filter\(\(trip\) => String\(trip\.captain_user_id\) === String\(captainId\) && \['accepted', 'completed'\]\.includes\(String\(trip\.status\)\)\)/, 'only the current captain accepted or completed trips are shown');
assert.match(captain, /الطلب #\$\{escapeHtml\(trip\.order_no \|\| '—'\)\}/, 'executed card shows the order number');
assert.match(captain, /أجرة الطلب: \$\{escapeHtml\(trip\.price \|\| '0\.00'\)\} د\.أ/, 'executed card shows the order price');
assert.match(captain, /تاريخ التنفيذ: \$\{escapeHtml\(formatCaptainExecutedAt/, 'executed card shows the execution date');
assert.doesNotMatch(captain.slice(captain.indexOf('const executedList'), captain.indexOf('const activeOrders')), /settlement_captain_fee_cents|executorDebit|خصم/, 'executed card never shows a deducted amount');

assert.doesNotMatch(captain, /wallet-adjust|commission-withdrawal|\/api\/admin\//, 'no financial or admin route is introduced');
assert.match(captain, /\/api\/captain\/withdrawal-requests/, 'the existing withdrawal API remains in use');

console.log('minimal captain view guardrails verified');
