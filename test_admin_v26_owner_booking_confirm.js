const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const page = fs.readFileSync(process.env.V26_TEST_PAGE || './public/admin-v26.html', 'utf8');
const start = page.indexOf('      const bookingConfirmationsInFlight=');
const end = page.indexOf('      function openCancelOrderModal(', start);
const approveStart = page.indexOf('      async function approveBooking(');
const approveEnd = page.indexOf('      async function loadOrderArchiveStatus(', approveStart);
assert.ok(start >= 0 && end > start && approveEnd > approveStart, 'direct owner-confirmation implementation exists');
const escStart = page.indexOf('      function esc(');
const escEnd = page.indexOf('      function money(', escStart);
const code = page.slice(escStart, escEnd) + page.slice(start, end) + page.slice(approveStart, approveEnd)
  + '\nthis.controls={bookingConfirmationPayload,reviewCard,approveBooking,bookingConfirmationsInFlight};';
const fixture = () => ({kind:'candidate',id:17,status:'pending',canConfirm:true,acceptanceMode:'quoted',acceptanceStatus:'pending',groupId:'approved-group-fixture',sourceMessageId:'source-fixture',acceptanceMessageId:'acceptance-fixture',producer:{name:'producer fixture',phone:'producer-phone-fixture'},executor:{name:'executor fixture',phone:'executor-phone-fixture',active:true},price:'10.00',origin:'origin fixture',destination:'destination fixture'});
function harness(rows=[fixture()], hooks={}) {
  const calls=[],toasts=[];
  const context={state:{unconfirmedBookings:rows},formatTime:()=> 'fixture-time',encodeURIComponent,
    window:{confirm(){throw new Error('Direct owner button must not prompt twice');}},
    api:async(url,options)=>{calls.push({url,options});return hooks.api?hooks.api(url,options):{success:true,state:'accepted',cardSent:false};},
    loadData:async()=>{calls.push({refresh:true});if(hooks.loadData)await hooks.loadData(context);},
    renderOrders:()=>{calls.push({render:true});},showToast:message=>toasts.push(message)};
  vm.runInNewContext(code,context);
  return {...context.controls,context,calls,toasts};
}
function button(disabled=false){return {disabled,textContent:'تثبيت الحجز',attributes:{},setAttribute(k,v){this.attributes[k]=v;}};}

test('payload sends all exact backend fields and explicit owner approval',()=>{
  const h=harness();const payload=JSON.parse(JSON.stringify(h.bookingConfirmationPayload(fixture())));
  assert.deepEqual(payload,{groupId:'approved-group-fixture',sourceMessageId:'source-fixture',acceptanceMessageId:'acceptance-fixture',downloaderPhone:'producer-phone-fixture',executorPhone:'executor-phone-fixture',price:10,origin:'origin fixture',destination:'destination fixture',ownerApproval:true});
});
for(const [name,patch] of [
  ['open order',{kind:'order'}],['candidate not pending',{status:'candidate'}],['server ineligible',{canConfirm:false}],
  ['unquoted acceptance',{acceptanceMode:'unquoted'}],['rejected acceptance',{acceptanceStatus:'rejected'}],
  ['missing acceptance status',{acceptanceStatus:null}],['inactive executor',{executor:{phone:'executor-phone-fixture',active:false}}],
  ['missing producer phone',{producer:{name:'producer fixture'}}],['missing executor phone',{executor:{active:true}}],
  ['missing group',{groupId:''}],['missing source',{sourceMessageId:''}],['missing acceptance ID',{acceptanceMessageId:''}],
  ['zero price',{price:0}],['negative price',{price:-1}],['nonfinite price',{price:'Infinity'}],['invalid price',{price:'ten'}],
  ['invalid candidate ID',{id:'bad'}],['fractional candidate ID',{id:1.5}],['zero candidate ID',{id:0}]
]) {
  test(`ineligible ${name} has disabled button and cannot post`,async()=>{
    const row={...fixture(),...patch},h=harness([row]);
    assert.equal(h.bookingConfirmationPayload(row),null);
    assert.match(h.reviewCard(row),/تثبيت الحجز/);assert.match(h.reviewCard(row),/ disabled/);
    await h.approveBooking(row.id,button());assert.equal(h.calls.length,0);
  });
}
test('selected documented acceptance is eligible',()=>{const h=harness();assert.ok(h.bookingConfirmationPayload({...fixture(),acceptanceStatus:'selected'}));});
test('eligible row shows direct owner decision and live balance check',()=>{const h=harness();const html=h.reviewCard(fixture());assert.match(html,/تثبيت الحجز/);assert.match(html,/قرار صريح من المالك/);assert.match(html,/كفاية الرصيد/);assert.doesNotMatch(html,/ disabled/);});
test('button escapes hostile text without introducing markup',()=>{const h=harness();const html=h.reviewCard({...fixture(),origin:'<script>bad()</script>',producer:{phone:'producer-phone-fixture',name:'<img onerror=bad()>'}});assert.doesNotMatch(html,/<script>|<img/);assert.match(html,/&lt;script&gt;/);});
test('one direct click posts complete contract without a second confirmation',async()=>{const h=harness(),b=button();await h.approveBooking(17,b);const posts=h.calls.filter(c=>c.options);assert.equal(posts.length,1);assert.equal(posts[0].url,'/api/admin/unconfirmed-bookings/candidate/17/confirm');assert.equal(posts[0].options.method,'POST');assert.equal(JSON.parse(posts[0].options.body).ownerApproval,true);assert.equal(h.calls.filter(c=>c.refresh).length,1);assert.equal(b.disabled,true);assert.equal(b.attributes['aria-busy'],'false');assert.match(h.toasts.at(-1),/قيد الإرسال/);assert.doesNotMatch(h.toasts.at(-1),/تم إرسال/);});
test('double click and rerender cannot start a duplicate request',async()=>{let release;const gate=new Promise(resolve=>release=resolve);const h=harness(undefined,{api:async()=>{await gate;return {success:true,state:'accepted'};}}),first=button();const pending=h.approveBooking(17,first);assert.equal(first.disabled,true);assert.equal(first.attributes['aria-busy'],'true');assert.match(h.reviewCard(fixture()),/ disabled/);assert.match(h.reviewCard(fixture()),/جارٍ تثبيت الحجز/);await h.approveBooking(17,button());await h.approveBooking(17);assert.equal(h.calls.filter(c=>c.options).length,1);release();await pending;assert.equal(h.bookingConfirmationsInFlight.size,0);});
test('disabled or unknown booking never posts',async()=>{const h=harness();await h.approveBooking(17,button(true));await h.approveBooking(999,button());assert.equal(h.calls.length,0);});
test('already settled response is truthful and does not retry',async()=>{const h=harness(undefined,{api:async()=>({success:true,state:'already_settled'})});await h.approveBooking(17,button());assert.equal(h.calls.filter(c=>c.options).length,1);assert.match(h.toasts.at(-1),/لم يتكرر الخصم/);});
test('successful confirmation remains successful if subsequent refresh fails',async()=>{const row=fixture(),other={...fixture(),id:18},open={...fixture(),kind:'order'};const h=harness([row,other,open],{loadData:async()=>{throw new Error('refresh failed');}}),b=button();await h.approveBooking(17,b);assert.equal(b.disabled,true);assert.match(h.toasts.at(-1),/تم تثبيت الحجز/);assert.match(h.toasts.at(-1),/تعذّرت المزامنة/);assert.deepEqual(h.context.state.unconfirmedBookings.map(r=>[r.kind,r.id]),[['candidate',18],['order',17]]);assert.equal(h.calls.filter(c=>c.options).length,1);});
test('rejection refresh clears busy state and restores eligible button',async()=>{const h=harness(undefined,{api:async()=>{throw new Error('HTTP 409');}}),b=button();await h.approveBooking(17,b);assert.equal(b.disabled,false);assert.equal(h.bookingConfirmationsInFlight.size,0);assert.equal(h.calls.filter(c=>c.render).length,1);assert.doesNotMatch(h.reviewCard(fixture()),/ disabled/);assert.doesNotMatch(h.toasts.at(-1),/^تم تثبيت/);});
test('balance rejection refresh cannot reactivate a now-rejected acceptance',async()=>{const h=harness(undefined,{api:async()=>{throw new Error('HTTP 409');},loadData:async context=>{context.state.unconfirmedBookings=[{...fixture(),status:'candidate',acceptanceStatus:'rejected',canConfirm:false}];}}),b=button();await h.approveBooking(17,b);assert.equal(b.disabled,true);await h.approveBooking(17,b);assert.equal(h.calls.filter(c=>c.options).length,1);});
test('unknown response plus failed refresh keeps button locked and makes no success claim',async()=>{const h=harness(undefined,{api:async()=>({success:true,state:'unexpected'}),loadData:async()=>{throw new Error('network');}}),b=button();await h.approveBooking(17,b);assert.equal(b.disabled,true);assert.equal(b.textContent,'حدّث اللوحة للتحقق');assert.equal(h.bookingConfirmationsInFlight.size,0);assert.doesNotMatch(h.toasts.at(-1),/^تم تثبيت/);await h.approveBooking(17,b);assert.equal(h.calls.filter(c=>c.options).length,1);});
test('network failure never automatically repeats financial POST',async()=>{const h=harness(undefined,{api:async()=>{throw new Error('network timeout');}});await h.approveBooking(17,button());assert.equal(h.calls.filter(c=>c.options).length,1);assert.equal(h.calls.filter(c=>c.refresh).length,1);});
test('registered order button binding and existing cancellation paths remain present',()=>{assert.match(page,/data-booking-id/);assert.match(page,/approveBooking\(Number\(button\.dataset\.bookingId\),button\)/);assert.match(page,/openCancelOrderModal\(Number\(button\.dataset\.orderCancel\),button\)/);assert.doesNotMatch(page.slice(approveStart,approveEnd),/window\.confirm|confirm-one|settlePendingOrder/);});

test('unknown-result lock survives rerender and direct repeated invocation until a new snapshot',async()=>{
  let fail=true;
  const h=harness(undefined,{api:async()=>{if(fail)throw new Error('network timeout');return {success:true,state:'accepted'};},loadData:async()=>{if(fail)throw new Error('refresh timeout');}});
  await h.approveBooking(17,button());
  assert.match(h.reviewCard(fixture()),/ disabled/);assert.match(h.reviewCard(fixture()),/نتيجة المحاولة غير محسومة/);
  await h.approveBooking(17,button());await h.approveBooking(17);
  assert.equal(h.calls.filter(c=>c.options).length,1);
  h.context.state.unconfirmedBookings=[fixture()];fail=false;
  assert.doesNotMatch(h.reviewCard(fixture()),/ disabled/);
  await h.approveBooking(17,button());assert.equal(h.calls.filter(c=>c.options).length,2);
});
