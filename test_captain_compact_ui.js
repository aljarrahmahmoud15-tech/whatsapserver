'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'public', 'captain.html'), 'utf8');
const metrics = html.match(/<section class="metrics"[^>]*>([\s\S]*?)<\/section>/)?.[1] || '';

test('captain portal always applies the compact design and has no design gallery controls', () => {
  assert.match(html, /function applyCaptainDesign\(\) \{ document\.body\.dataset\.captainDesign = 'compact'; \}/);
  assert.match(html, /applyCaptainDesign\(\);/);
  assert.doesNotMatch(html, /captain-design-gallery|captainDesignTitles|activateCaptainDesign|\/api\/captain\/ui-design/);
});

test('captain financial summary shows balance and debited commission but no production share', () => {
  assert.match(metrics, /id="balance"/);
  assert.match(metrics, /id="wallet-fixed"/);
  assert.match(metrics, /id="wallet-withdrawable"/);
  assert.match(metrics, /id="wallet-spendable"/);
  assert.match(metrics, /id="fees"/);
  assert.match(metrics, /عمولة الطلبات المخصومة من رصيدك/);
  assert.doesNotMatch(metrics, /net-earnings|posted-share|صافي الأرباح|حصة الإنتاج/);
  assert.match(html, /setText\('fees', data\.earnings\?\.executedDebit \|\| data\.earnings\?\.fees \|\| '0\.00'\);/);
  assert.doesNotMatch(html, /setText\('net-earnings'|postedShare|earnings\?\.gross/);
  assert.match(html, /setText\('wallet-fixed', data\.wallet\?\.withdrawalFixedBalance/);
  assert.match(html, /setText\('wallet-withdrawable', data\.wallet\?\.withdrawalWithdrawable/);
  assert.match(html, /setText\('wallet-spendable', data\.wallet\?\.spendable/);
  assert.match(html, /withdrawalAmountInput\.max = withdrawalEligible \? \(Number\(data\.wallet\?\.withdrawalWithdrawableCents \|\| 0\) \/ 100\)\.toFixed\(2\) : '0\.00'/);
});

test('captain top-up request is hidden while withdrawal and other sections remain present', () => {
  assert.match(html, /\.hidden\{display:none!important\}/);
  assert.match(html, /class="topup-request topup-window panel captain-account-item hidden"/);
  assert.doesNotMatch(html, /<option value="topup_card">/);
  assert.match(html, /id="topup-redeem-form"/);
  assert.match(html, /class="payment-box" aria-label="طرق التحويل"/);
  assert.match(html, /<strong>Orange Money<\/strong>/);
  assert.match(html, /عمر الشرمان — <b dir="ltr">0775969880<\/b>/);
  assert.doesNotMatch(html, /FADI137137/);
  assert.match(html, /id="captain-active-orders-panel"/);
  assert.match(html, /id="captain-new-orders"/);
  assert.match(html, /id="ledger"/);
  assert.match(html, /id="withdrawal-request-btn"/);
  assert.match(html, /id="captain-support-panel"/);
  assert.match(html, /id="captain-account-toggle"/);
});
