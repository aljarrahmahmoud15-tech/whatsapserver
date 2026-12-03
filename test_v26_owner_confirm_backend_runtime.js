const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Database = require('better-sqlite3');
const source = fs.readFileSync('./server.js','utf8');
const start = source.indexOf('app.post("/api/admin/unconfirmed-bookings/candidate/:id/confirm"');
const end = source.indexOf('\napp.post("/api/admin/unconfirmed-bookings/:kind/:id/reject"',start);
assert.ok(start>=0&&end>start);
const code=source.slice(start,end);
const group='approved-group-fixture';
const payload=()=>({groupId:group,sourceMessageId:'source-fixture',acceptanceMessageId:'acceptance-fixture',downloaderPhone:'producer-phone-fixture',executorPhone:'executor-phone-fixture',price:10,origin:'origin-fixture',destination:'destination-fixture',ownerApproval:true});
function harness(options={}){
 const db=new Database(':memory:');
 db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT,phone TEXT,active INTEGER,account_status TEXT,is_bot INTEGER,wallet_cents INTEGER);
 CREATE TABLE order_candidates(id INTEGER PRIMARY KEY,group_id TEXT,status TEXT,source_message_id TEXT,pending_message_id TEXT,producer_user_id INTEGER,price_cents INTEGER,origin TEXT,destination TEXT,order_kind TEXT);
 CREATE TABLE order_candidate_acceptances(id INTEGER PRIMARY KEY,candidate_id INTEGER,acceptance_message_id TEXT,captain_user_id INTEGER,status TEXT);
 INSERT INTO users VALUES(1,'Producer fixture','producer-phone-fixture',1,'active',0,500),(2,'Executor fixture','executor-phone-fixture',1,'active',0,250);
 INSERT INTO order_candidates VALUES(17,'approved-group-fixture','pending','source-fixture','acceptance-fixture',1,1000,'origin-fixture','destination-fixture','regular');
 INSERT INTO order_candidate_acceptances VALUES(21,17,'acceptance-fixture',2,'pending');`);
 if(options.seed)options.seed(db);
 const calls=[];let route;
 const messages=[{id:{_serialized:'source-fixture'},from:group,body:'السعر 10'},{id:{_serialized:'acceptance-fixture'},from:group,body:'تم',quotedId:'source-fixture'}];
 if(options.messages)options.messages(messages);
 const evidence={phoneIdentityResolved:true,producer:{id:1},captain:{id:2},orderMessageId:'source-fixture',acceptanceMessageId:'acceptance-fixture',producerPhone:'producer-phone-fixture',authorizedThumb:false,reason:'missing_authorized_thumb_reaction',existingSettlement:null,...options.evidence};
 const context={app:{locals:{},post:(path,...handlers)=>{assert.equal(path,'/api/admin/unconfirmed-bookings/candidate/:id/confirm');assert.equal(handlers[0],context.requireAdmin);route=handlers.at(-1);}},db,
 requireAdmin:()=>{},requireCompanyOwner:(req,res,next)=>req.owner===false?res.status(403).json({state:'not_owner',financialMutation:false}):next(),
 getSetting:()=>group,isConfiguredGroup:id=>id===group,isSpecialBookingKind:kind=>kind==='special',currentSpecialBookingPolicy:()=>({enabled:options.specialEnabled!==false}),
 phoneWithCountry:value=>value,isValidJordanPhone:value=>['producer-phone-fixture','executor-phone-fixture'].includes(value),recoveryPhoneMatches:(a,b)=>a===b,normalizeRecoveryText:value=>String(value||'').trim(),
 client:{},isReady:options.ready!==false,
 fetchExactGroupEvidenceMessages:async(...args)=>{calls.push({fetch:args});if(options.gate)await options.gate;return messages;},
 serializedMessageId:message=>message.id._serialized,sourceMessageIdsEqual:(a,b)=>a===b,resolveGroupChatId:message=>message.from,isExactCaptainAcceptance:body=>String(body).trim()==='تم',
 inspectConfirmedRecoveryMessage:async message=>{calls.push({inspect:true});return message.quotedId==='source-fixture'?evidence:{...evidence,reason:'not_a_quoted_order'};},
 recoveryExpectedMatches:()=>options.expectedMatches!==false,recoveryEvidenceSummary:value=>({reason:value?.reason}),BOT_FINANCIAL_MODE:'company',connectedBotPhone:()=> 'bot-phone-fixture',
 settlePendingOrder:(...args)=>{calls.push({settle:args});return options.result||{state:'accepted',order:{id:99,order_no:100,price_cents:1000,origin:'origin-fixture',destination:'destination-fixture'},captain:{name:'Executor fixture'},producer:{name:'Producer fixture'},chargedWallet:{userId:2}};},
 rejectPendingAcceptanceAfterBalanceFailure:async args=>{calls.push({reject:args});},sendFinalBookingConfirmation:async(...args)=>{calls.push({card:args});},audit:(...args)=>{calls.push({audit:args});},console:{error:()=>calls.push({error:true})}};
 vm.runInNewContext(code,context);
 async function confirm(body=payload(),owner=true){let resolve;const done=new Promise(r=>resolve=r);let status=200;const res={headersSent:false,status(value){status=value;return this;},json(value){this.headersSent=true;resolve({status,body:value});return this;}};route({params:{id:'17'},body,owner},res);return done;}
 return {db,calls,context,confirm,close:()=>db.close()};
}
async function check(options,body,expectedState,expectedStatus=409){const h=harness(options);try{const result=await h.confirm(body);assert.equal(result.status,expectedStatus);assert.equal(result.body.state,expectedState);assert.equal(result.body.financialMutation,false);assert.equal(h.calls.filter(c=>c.settle).length,0);assert.equal(h.calls.filter(c=>c.card).length,0);assert.equal(h.db.prepare('SELECT wallet_cents FROM users WHERE id=2').get().wallet_cents,250);}finally{h.close();}}

test('owner direct override uses existing settlement approval and sends one card',async()=>{const h=harness();try{const r=await h.confirm();assert.equal(r.status,201);assert.equal(r.body.state,'accepted');assert.equal(r.body.mutation,'applied_once');assert.equal(r.body.ownerApprovalOverride,true);const c=h.calls.find(c=>c.settle);assert.deepEqual(JSON.parse(JSON.stringify(c.settle)),[17,'acceptance-fixture','bot-phone-fixture',{adminApproval:true}]);assert.equal(h.calls.filter(c=>c.card).length,1);assert.equal(h.calls.find(c=>c.card).card[2].deliveryMode,'direct');assert.equal(h.calls.find(c=>c.audit).audit[3].approvalMethod,'owner_override');assert.equal(h.context.app.locals.unconfirmedBookingActions.size,0);}finally{h.close();}});
test('missing explicit owner approval cannot override absent producer thumb',async()=>check({}, {...payload(),ownerApproval:false},'owner_approval_required'));
test('non-owner request cannot reach evidence or settlement',async()=>{const h=harness();try{const r=await h.confirm(payload(),false);assert.equal(r.status,403);assert.equal(h.calls.length,0);}finally{h.close();}});
test('documented producer thumb keeps producer reaction authorization',async()=>{const h=harness({evidence:{authorizedThumb:true,reason:'confirmed'}});try{const r=await h.confirm({...payload(),ownerApproval:false});assert.equal(r.status,201);assert.equal(h.calls.find(c=>c.settle).settle[3].approvalReactionUserId,1);assert.equal(h.calls.find(c=>c.settle).settle[3].adminApproval,undefined);assert.equal(h.calls.find(c=>c.audit).audit[3].approvalMethod,'producer_thumb');}finally{h.close();}});
for(const [name,options,body,state,status] of [
 ['foreign group',{}, {...payload(),groupId:'foreign-group-fixture'},'group_mismatch'],
 ['stale candidate',{seed:db=>db.exec("UPDATE order_candidates SET status='settled'")},payload(),'stale'],
 ['wrong source',{}, {...payload(),sourceMessageId:'other-source-fixture'},'source_mismatch'],
 ['wrong pending acceptance',{}, {...payload(),acceptanceMessageId:'other-acceptance-fixture'},'acceptance_mismatch'],
 ['rejected acceptance',{seed:db=>db.exec("UPDATE order_candidate_acceptances SET status='rejected'")},payload(),'acceptance_missing'],
 ['missing acceptance',{seed:db=>db.exec('DELETE FROM order_candidate_acceptances')},payload(),'acceptance_missing'],
 ['inactive executor',{seed:db=>db.exec('UPDATE users SET active=0 WHERE id=2')},payload(),'executor_inactive'],
 ['wrong supplied executor',{}, {...payload(),executorPhone:'other-phone-fixture'},'identity_mismatch'],
 ['changed price',{}, {...payload(),price:11},'booking_details_mismatch'],
 ['changed route',{}, {...payload(),destination:'other-destination-fixture'},'booking_details_mismatch'],
 ['bot not ready',{ready:false},payload(),'bot_not_ready',503],
 ['missing live messages',{messages:rows=>rows.pop()},payload(),'live_evidence_unavailable'],
 ['foreign live group',{messages:rows=>rows[1].from='foreign-group-fixture'},payload(),'live_evidence_mismatch'],
 ['nonexact acceptance',{messages:rows=>rows[1].body='تم fixture extra'},payload(),'live_evidence_mismatch'],
 ['missing quote',{messages:rows=>delete rows[1].quotedId},payload(),'not_a_quoted_order'],
 ['wrong live phone',{evidence:{captain:{id:1}}},payload(),'missing_authorized_thumb_reaction'],
 ['unresolved live phone',{evidence:{phoneIdentityResolved:false}},payload(),'missing_authorized_thumb_reaction'],
 ['mismatched live details',{expectedMatches:false},payload(),'missing_authorized_thumb_reaction'],
 ['disabled special',{seed:db=>db.exec("UPDATE order_candidates SET order_kind='special'"),specialEnabled:false},payload(),'special_booking_disabled']
])test(`guard refuses ${name} without settlement`,async()=>check(options,body,state,status||409));
test('already-applied settlement returns no financial mutation and no card',async()=>{const h=harness({evidence:{existingSettlement:{status:'applied'}}});try{const r=await h.confirm();assert.equal(r.body.state,'already_settled');assert.equal(r.body.financialMutation,false);assert.equal(h.calls.filter(c=>c.settle||c.card).length,0);}finally{h.close();}});
test('final insufficient-balance result rejects exact acceptance and sends no final card',async()=>{const h=harness({result:{state:'insufficient_balance',requiredCents:250,availableCents:225}});try{const r=await h.confirm();assert.equal(r.status,409);assert.equal(r.body.state,'insufficient_balance');assert.equal(r.body.financialMutation,false);assert.equal(r.body.mutation,'acceptance_rejected');assert.equal(h.calls.filter(c=>c.settle).length,1);const rejection=h.calls.find(c=>c.reject).reject;assert.equal(rejection.candidateId,17);assert.equal(rejection.messageId,'acceptance-fixture');assert.equal(h.calls.filter(c=>c.card).length,0);assert.equal(h.db.prepare('SELECT wallet_cents FROM users WHERE id=2').get().wallet_cents,250);}finally{h.close();}});
test('concurrent owner requests cannot duplicate settlement',async()=>{let release;const gate=new Promise(r=>release=r);const h=harness({gate});try{const first=h.confirm();const second=await h.confirm();assert.equal(second.status,409);assert.equal(second.body.financialMutation,false);assert.equal(h.calls.filter(c=>c.settle).length,0);release();const result=await first;assert.equal(result.status,201);assert.equal(h.calls.filter(c=>c.settle).length,1);assert.equal(h.calls.filter(c=>c.card).length,1);assert.equal(h.context.app.locals.unconfirmedBookingActions.size,0);}finally{h.close();}});
test('route continues to call existing final balance guard after evidence and never direct-debits',()=>{assert.ok(code.indexOf('await inspectConfirmedRecoveryMessage')<code.indexOf('const result = settlePendingOrder'));assert.match(code,/rejectPendingAcceptanceAfterBalanceFailure/);assert.doesNotMatch(code,/UPDATE users|wallet_cents\s*[+-]=|ledger\.insert/);});
