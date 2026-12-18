'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { calculateSettlement, settlementLedgerNotes } = require('./finance');
const { evaluateBalance } = require('./insufficient-balance-cleanup');
const { rejectAcceptanceForBalance, insufficientAcceptanceNotice } = require('./acceptance-balance-policy');
const source = fs.readFileSync('server.js', 'utf8');
function fn(name) {
  const re = new RegExp('(?:^|\\n)((?:async )?function '+name+'\\()');
  const m = re.exec(source); assert.ok(m, name);
  const start = m.index + (source[m.index] === '\n' ? 1 : 0);
  const tail = source.slice(start + m[1].length);
  const next = /\n(?:async )?function /.exec(tail); assert.ok(next, name+' boundary');
  return source.slice(start, start + m[1].length + next.index);
}
function fixture() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY,phone TEXT,name TEXT,role TEXT,wallet_cents INTEGER,active INTEGER,account_status TEXT,is_bot INTEGER,updated_at TEXT);
    CREATE TABLE order_candidates (id INTEGER PRIMARY KEY,source_message_id TEXT,group_id TEXT,raw_text TEXT,price_cents INTEGER,origin TEXT,destination TEXT,trip_time TEXT,order_kind TEXT,producer_user_id INTEGER,status TEXT,pending_captain_user_id INTEGER,pending_message_id TEXT,pending_at TEXT,public_trip_no INTEGER,final_order_id INTEGER,finalized_at TEXT,lifecycle_stage TEXT,lifecycle_blocker TEXT,lifecycle_updated_at TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE order_candidate_acceptances (id INTEGER PRIMARY KEY,candidate_id INTEGER,captain_user_id INTEGER,acceptance_message_id TEXT UNIQUE,acceptance_mode TEXT,status TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE orders (id INTEGER PRIMARY KEY,order_no INTEGER,source_message_id TEXT,group_id TEXT,raw_text TEXT,price_cents INTEGER,origin TEXT,destination TEXT,trip_time TEXT,order_kind TEXT,producer_user_id INTEGER,producer_phone_snapshot TEXT,producer_name_snapshot TEXT,status TEXT,captain_user_id INTEGER,captain_phone_snapshot TEXT,captain_name_snapshot TEXT,accepted_message_id TEXT,accepted_at TEXT,confirmed_by_phone TEXT,company_cents INTEGER,producer_cents INTEGER,captain_cents INTEGER,settlement_state TEXT,archive_state TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE order_settlements (id INTEGER PRIMARY KEY,order_id INTEGER,status TEXT,idempotency_key TEXT UNIQUE,captain_user_id INTEGER,producer_user_id INTEGER,charged_user_id INTEGER,price_cents INTEGER,company_cents INTEGER,producer_cents INTEGER,captain_fee_cents INTEGER,approval_reaction_user_id INTEGER,approval_method TEXT,details_json TEXT,created_at TEXT,applied_at TEXT);
    CREATE TABLE wallet_ledger (id INTEGER PRIMARY KEY,user_id INTEGER,order_id INTEGER,type TEXT,amount_cents INTEGER,balance_after_cents INTEGER,reference TEXT,note TEXT,created_at TEXT,details_json TEXT);
    CREATE TABLE order_confirmation_deliveries(order_id INTEGER UNIQUE,group_id TEXT,status TEXT,attempts INTEGER,created_at TEXT,updated_at TEXT);`);
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(1,'company','company','company',0,1,'active',0,'stamp');
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(2,'producer','producer','captain',0,1,'active',0,'stamp');
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(3,'captain-a','captain-a','captain',400,1,'active',0,'stamp');
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)').run(4,'captain-b','captain-b','captain',600,1,'active',0,'stamp');
  db.prepare("INSERT INTO order_candidates(id,source_message_id,group_id,raw_text,price_cents,order_kind,producer_user_id,status,pending_captain_user_id,pending_message_id,pending_at,public_trip_no,created_at) VALUES(1,'request-a','official-test@g.us','price fixture',2000,'normal',2,'candidate',NULL,NULL,NULL,1,'stamp')").run();
  const sent=[],deleted=[],cards=[];
  const idsEqual=(a,b)=>Boolean(a && b) && String(a).replace(/^alias:/,'')===String(b).replace(/^alias:/,'');
  const policy={regularProducerRateBps:1200,specialOrderProducerRateBps:1700,companyFromProducerRateBps:300,specialOrderCompanyFromProducerRateBps:300,companyRateBps:300,producerRateBps:1200};
  const context={db,console:{log(){},warn(){},error(){}},Date,Math,JSON,
    configuredRuntimeGroupId:()=> 'official-test@g.us', isConfiguredGroup:(g)=>g==='official-test@g.us',
    sourceMessageIdsEqual:idsEqual, rejectAcceptanceForBalance, groupPolicy:()=>({settlements:true}),
    CAPTAIN_WALLET_RESERVE_CENTS:100,CAPTAIN_RESERVE_LOCK_CENTS:100,captainWalletMinimumBalanceCents:()=>100,settlementExemption:(priceCents,orderKind)=>({exempt:false,enforced:true,orderKind:String(orderKind||'normal'),minCents:0,priceCents:Number(priceCents||0),reason:''}),CAPTAIN_WITHDRAWAL_MIN_BALANCE_CENTS:500,phoneWithCountry:(value)=>value,orderTraceKey:(value)=>value,
    isBotPhone:(p)=>p==='bot', connectedBotPhone:()=> 'bot', BOT_FINANCIAL_MODE:'company',
    currentSettlementPolicy:()=>policy,calculateSettlement,settlementLedgerNotes,
    calculateConfiguredSettlement:(p)=>calculateSettlement({...p,...policy}),evaluateBalance,
    walletMinimumBalanceCents:(u)=>u?.role==='captain'?100:0,
    companyUser:()=>db.prepare('SELECT * FROM users WHERE id=1').get(),
    ensureCaptainUser:(phone)=>db.prepare('SELECT * FROM users WHERE phone=?').get(phone),
    findActiveRegisteredUser:(phone)=>db.prepare('SELECT * FROM users WHERE phone=? AND active=1').get(phone),
    findEquivalentOrder:(_g,id)=>db.prepare('SELECT * FROM orders WHERE source_message_id=?').get(id),
    now:()=> 'stamp',audit(){},notifyPendingBookingApproval(){},persistWhatsappIdentity(){},serializedWhatsappUserId:(v)=>String(v||''),
    serializedMessageId:(m)=>m?.id?._serialized||'',messageIdCandidates:(m)=>[m?.id?._serialized].filter(Boolean),
    insufficientBalanceAcceptanceDeletionEnabled:()=>true, LOW_BALANCE_ACCEPTANCE_DELETE_PERMIT:Symbol('permit'),
    getWhatsAppMessageByIdVariants:async(id)=>({id:{_serialized:id},body:'تم حاضر',from:'official-test@g.us'}),
    deleteWhatsAppMessageForEveryone:async(id,ctx)=>{deleted.push({id,ctx});return {ok:false,revoked:false,reason:'fixture_permission_denied'};},
    notifyCaptainInsufficientAcceptanceBalance:async(p)=>{sent.push({id:p.captain.id,text:insufficientAcceptanceNotice(p)});return {status:'sent'};},
    updateOrderCandidateLifecycle:(id,stage,blocker)=>db.prepare('UPDATE order_candidates SET lifecycle_stage=?,lifecycle_blocker=? WHERE id=?').run(stage,blocker,id),
    maskSettlementPhone:(p)=>p,logSettlementCompleted(){},
    sendFinalBookingConfirmation:async(...args)=>cards.push(args),reactToCaptainAcceptance:async()=>true,
  };
  vm.createContext(context);
  const names=['registerAcceptance','acceptanceBalanceGuard','settlePendingOrder','settleHistoricalConfirmedOrder','isRejectedAcceptanceMessage','rejectInsufficientBalanceAcceptance','deleteAcceptanceMessagesForInsufficientBalance','reopenOrderAfterInsufficientBalance','rejectPendingAcceptanceAfterBalanceFailure','approveBotOwnedAcceptance'];
  vm.runInContext(names.map(fn).join('\n')+'\nthis.api={'+names.join(',')+'};',context);
  const get=()=>db.prepare('SELECT * FROM order_candidates WHERE id=1').get();
  const register=(id='done-a',phone='captain-a')=>context.api.registerAcceptance({groupId:'official-test@g.us',messageId:id,senderPhone:phone,senderName:phone,candidate:get()});
  return {db,context,sent,deleted,cards,get,register};
}

for (const mode of ['bot_approval','reaction_approval','owner_approval']) {
  test('wallet decrease before '+mode+' rejects exact acceptance with no money/card change',async()=>{
    const f=fixture();assert.equal(f.register().state,'recorded');
    f.db.prepare('UPDATE users SET wallet_cents=299 WHERE id=3').run();
    const before=JSON.stringify(f.db.prepare('SELECT * FROM users ORDER BY id').all());
    let result;
    if (mode==='bot_approval') result=await f.context.api.approveBotOwnedAcceptance({groupId:'official-test@g.us',candidateId:1,acceptanceMessageId:'done-a',message:{id:{_serialized:'done-a'}}});
    else {
      result=f.context.api.settlePendingOrder(1,'done-a','producer',mode==='owner_approval'?{adminApproval:true}:{approvalReactionUserId:2});
      assert.equal(result.state,'insufficient_balance');
      await f.context.api.rejectPendingAcceptanceAfterBalanceFailure({candidateId:1,messageId:'done-a',result});
    }
    assert.equal(result.state,'insufficient_balance');
    assert.equal(f.get().status,'candidate');assert.equal(f.get().pending_message_id,null);
    assert.equal(f.db.prepare("SELECT status FROM order_candidate_acceptances WHERE acceptance_message_id='done-a'").get().status,'rejected');
    assert.equal(JSON.stringify(f.db.prepare('SELECT * FROM users ORDER BY id').all()),before);
    for (const table of ['orders','order_settlements','wallet_ledger','order_confirmation_deliveries']) assert.equal(f.db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
    assert.equal(f.cards.length,0);assert.deepEqual(f.deleted.map((d)=>d.id),['done-a']);
    assert.equal(f.deleted[0].ctx.exactAcceptanceOnly,true);
    assert.equal(f.sent.length,1);assert.equal(f.sent[0].id,3);
    assert.match(f.sent[0].text,/3\.00/);assert.match(f.sent[0].text,/2\.99/);assert.match(f.sent[0].text,/الرصيد المتاح للعمولة: 2\.99/);assert.doesNotMatch(f.sent[0].text,/الاحتياطي/);
    assert.match(f.sent[0].text,/لم يتأكد حذف/);assert.doesNotMatch(f.sent[0].text,/تم حذف رسالة/);
    // The still-visible rejected message does not become valid after a top-up.
    f.db.prepare('UPDATE users SET wallet_cents=900 WHERE id=3').run();
    assert.equal(f.register('alias:done-a').state,'acceptance_rejected');
    assert.equal(f.register('done-b','captain-b').state,'recorded');
    assert.equal(f.get().pending_message_id,'done-b');
    f.db.close();
  });
}

test('exact fee plus existing reserve succeeds once with unchanged rate distribution',()=>{
  const f=fixture();assert.equal(f.register().state,'recorded');
  const result=f.context.api.settlePendingOrder(1,'done-a','producer',{approvalReactionUserId:2});
  assert.equal(result.state,'accepted');assert.equal(f.get().status,'finalized');
  assert.deepEqual(f.db.prepare('SELECT wallet_cents FROM users WHERE id IN (1,2,3) ORDER BY id').all().map(r=>r.wallet_cents),[60,240,100]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM wallet_ledger').get().n,3);
  assert.equal(f.context.api.settlePendingOrder(1,'done-a','producer').state,'stale');
  assert.equal(f.db.prepare('SELECT count(*) n FROM wallet_ledger').get().n,3);f.db.close();
});

test('historical recovery refuses a durable rejected acceptance after top-up before any ledger write',()=>{
  const f=fixture();f.db.prepare('UPDATE users SET wallet_cents=299 WHERE id=3').run();assert.equal(f.register().state,'insufficient_balance');
  f.db.prepare("INSERT INTO orders(id,source_message_id,group_id,status,archive_state,producer_user_id,price_cents,order_kind) VALUES(7,'request-a','official-test@g.us','open','active',2,2000,'normal')").run();
  f.db.prepare('UPDATE users SET wallet_cents=900 WHERE id=3').run();
  const result=f.context.api.settleHistoricalConfirmedOrder({orderId:7,captainId:3,acceptedMessageId:'alias:done-a',acceptedAt:'stamp',confirmedByPhone:'producer'});
  assert.equal(result.state,'acceptance_rejected');assert.equal(f.db.prepare('SELECT status FROM orders WHERE id=7').get().status,'open');
  assert.equal(f.db.prepare('SELECT count(*) n FROM wallet_ledger').get().n,0);f.db.close();
});

test('all pending settlement entrypoints clean low balance and recovery match excludes tombstones',()=>{
  for (const name of ['approveBotOwnedAcceptance','handleMessageReactionUnlocked']) {
    const body=fn(name);assert.match(body,/result\.state === "insufficient_balance"/);assert.match(body,/await rejectPendingAcceptanceAfterBalanceFailure/);
  }
  const start=source.indexOf('const result = settlePendingOrder(candidate.id, acceptance.acceptance_message_id, confirmerPhone, settlementApproval)');
  assert.ok(start>0);assert.match(source.slice(start,start+700),/await rejectPendingAcceptanceAfterBalanceFailure/);
  assert.match(fn('inspectConfirmedRecoveryMessage'),/authorizedThumb && !rejectedAcceptance/);
});
