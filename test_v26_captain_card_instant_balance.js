// Isolated browser test for the V26 captain card instant balance result (owner order 2026-12-20).
// Serves public/ locally; every API call is mocked in-page. Never contacts the real bot.
const http = require("http");
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const puppeteer = require("puppeteer");

const ROOT = path.join(__dirname, "public");
const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(req.url.split("?")[0]).replace(/^\//, "") || "index.html");
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  if (file.endsWith("admin-v26.html")) {
    // Test-only copy: expose internal hooks; production file is untouched.
    let html = fs.readFileSync(file, "utf8");
    html = html.replace("(()=>{\n      'use strict';", "window.__v26={};(()=>{\n      'use strict';");
    const tail = html.lastIndexOf("    })();");
    assert.ok(tail > 0, "IIFE tail found");
    html = html.slice(0, tail) + "Object.assign(window.__v26,{get state(){return state},set state(v){state=v},renderCaptains,openCaptainAction,captainById});\n" + html.slice(tail);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(html);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(file).pipe(res);
});

const MOCK = `
window.__calls=[];window.__pendingLoad=0;
const j=(o,status=200)=>Promise.resolve(new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json'}}));
window.fetch=function(url,opts={}){
  url=String(url&&url.url||url);const method=(opts.method||'GET').toUpperCase();window.__calls.push(method+' '+url+' '+(opts.headers&&opts.headers['X-Idempotency-Key']||''));
  if(url.includes('/api/staff/me'))return j({user:{id:1,role:'company',name:'Owner'},permissions:[]});
  if(url.includes('/direct-credit')||url.includes('/direct-debit')){
    const body=JSON.parse(opts.body||'{}');const amt=Math.round(Number(body.amount||0)*100);const credit=url.includes('credit');
    const cur=Math.round(Number((window.__mockCaptains||[{wallet_cents:920}])[0].wallet_cents)||0);
    if(!credit&&amt>cur)return j({error:'المبلغ يتجاوز الرصيد الحالي '+(cur/100).toFixed(2)+' دينار؛ لا يمكن أن يصبح رصيد الكابتن سالبًا'},409);
    const next=cur+(credit?amt:-amt);
    if(window.__mockCaptains&&window.__mockCaptains[0]){window.__mockCaptains[0].wallet_cents=next;window.__mockCaptains[0].balance=(next/100).toFixed(2)+' JOD';delete window.__mockCaptains[0].balanceCents;}
    return j({success:true,alreadyApplied:false,ledgerId:credit?778:777,reference:'REF-X',balance:(next/100).toFixed(2),balanceCents:next,credited:credit?(amt/100).toFixed(2):undefined,debited:credit?undefined:(amt/100).toFixed(2),delivery:'wallet_only'},201);
  }
  if(url.includes('/api/admin/captains?')&&method==='GET'){window.__pendingLoad++;return new Promise(r=>setTimeout(()=>{window.__pendingLoad--;r(new Response(JSON.stringify({captains:JSON.parse(JSON.stringify(window.__mockCaptains||[]))}),{status:200,headers:{'Content-Type':'application/json'}}))},4000))}
  if(url.includes('/api/admin/captains/outside-group-preview'))return j({success:true,preview:null,buckets:{}});
  if(url.includes('/api/admin/captains/')&&method==='PATCH')return j({success:true,message:'تم الحفظ'});
  return j({success:true,captains:[],orders:[],bookings:[],settlements:[],requests:[],invites:[],cards:[],leads:[],accounts:[],tickets:[],wallet:{},status:{},bot:{},group:{},preview:null});
};`;

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e && e.message || e)));
  await page.evaluateOnNewDocument(MOCK);
  page.on("dialog", async (d) => { try { await d.accept(); } catch (_) {} });
  await page.goto(`http://127.0.0.1:${port}/admin-v26.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__v26 && typeof window.__v26.renderCaptains==='function'", { timeout: 15000, polling: 50 });

  await page.evaluate(() => {
    window.__mockCaptains = [{ id: 844, name: "موكب الملوك", phone: "962776336620", balance: "9.20 JOD", wallet_cents: 920, reserveCents: 100, spendableCents: 820, active: 1, postedOrders: 0, executedOrders: 1 }];
    const S = window.__v26.state; S.captains = window.__mockCaptains; S.screen = "captains"; S.fullDataLoaded = true;
    if (!document.getElementById("captainList")) document.body.innerHTML += '<input id="captainSearch" value=""><select id="captainFilter"><option value="all"></option></select><div id="captainList"></div><div id="captainCount"></div><div id="toast"></div>';
    document.getElementById("captainSearch").value = ""; document.getElementById("captainFilter").value = "all";
    window.__v26.renderCaptains();
  });
  assert.ok(await page.$('[data-v26-card="844"]'), "captain card rendered with marker");
  assert.ok(/9\.20/.test(await page.$eval('[data-v26-card="844"] .balance-top', (e) => e.textContent)), "initial balance shown");

  // Debit 2.20: card must show the new balance immediately, before the slow refresh returns.
  await page.evaluate(() => { window.__v26.openCaptainAction(844, "debit"); });
  assert.ok(await page.$eval("#captainActionForm", (f) => f.dataset.idempotencyKey.startsWith("V26-DEBIT-844")), "debit modal key");
  const t0 = Date.now();
  await page.evaluate(() => {
    document.getElementById("captainActionAmount").value = "2.20";
    document.getElementById("captainActionReason").value = "اختبار معزول";
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await page.waitForFunction(() => { const el = document.querySelector('[data-v26-card="844"] [data-wallet-result]'); return el && !el.hidden; }, { timeout: 3000, polling: 50 });
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 1500, "instant update too slow: " + elapsed);
  assert.ok(await page.evaluate(() => window.__pendingLoad > 0), "result shown while background refresh is still pending");
  const debitText = await page.$eval('[data-v26-card="844"] [data-wallet-result]', (e) => e.textContent);
  assert.ok(/تم الخصم/.test(debitText) && /2\.20 JOD/.test(debitText) && /7\.00/.test(debitText) && /#777/.test(debitText), "debit result text: " + debitText);
  assert.ok(/7\.00 JOD/.test(await page.$eval('[data-v26-card="844"] .balance-top', (e) => e.textContent)), "card balance updated to 7.00");
  assert.ok(/متاح 6\.00/.test(await page.$eval('[data-v26-card="844"] .balance-top', (e) => e.textContent)), "spendable recalculated");
  assert.ok(/الرصيد الجديد: 7\.00/.test(await page.$eval("#toast", (e) => e.textContent)), "toast shows new balance");

  // Credit 3.00 instant.
  await page.evaluate(() => { document.getElementById("detailModal").hidden = true; window.__v26.openCaptainAction(844, "credit"); });
  const t1 = Date.now();
  await page.evaluate(() => {
    document.getElementById("captainActionAmount").value = "3.00";
    document.getElementById("captainActionReason").value = "اختبار معزول";
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await page.waitForFunction(() => /تمت إضافة الرصيد/.test((document.querySelector('[data-v26-card="844"] [data-wallet-result]') || {}).textContent || ""), { timeout: 3000, polling: 50 });
  const elapsedCredit = Date.now() - t1;
  assert.ok(elapsedCredit < 1500, "credit too slow: " + elapsedCredit);
  const creditText = await page.$eval('[data-v26-card="844"] [data-wallet-result]', (e) => e.textContent);
  assert.ok(/3\.00 JOD/.test(creditText) && /10\.00 JOD/.test(creditText) && /#778/.test(creditText), "credit result text: " + creditText);

  await page.evaluate(() => { window.__mockCaptains[0].wallet_cents = 1000; window.__v26.captainById(844).wallet_cents = 1000; delete window.__v26.captainById(844).balanceCents; window.__v26.captainById(844).balance = '10.00 JOD'; });
  // Over-limit debit keeps the modal open and the balance untouched.
  await page.evaluate(() => { document.getElementById("detailModal").hidden = true; window.__v26.openCaptainAction(844, "debit"); });
  await page.evaluate(() => {
    document.getElementById("captainActionAmount").value = "999";
    document.getElementById("captainActionReason").value = "اختبار";
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
 await page.waitForFunction(() => /تعذر الخصم: المبلغ يتجاوز/.test(document.getElementById("toast").textContent), { timeout: 1500, polling: 50 });
  assert.ok(!(await page.$eval("#detailModal", (m) => m.hidden)), "modal stays open on error");
  assert.ok(/10\.00 JOD/.test(await page.$eval('[data-v26-card="844"] .balance-top', (e) => e.textContent)), "balance unchanged after rejected debit");

  const debitCall = await page.evaluate(() => window.__calls.find((c) => c.startsWith("POST") && c.includes("/direct-debit")));
  assert.ok(/X-Idempotency-Key|V26-DEBIT-844/.test(debitCall), "debit sends idempotency key: " + debitCall);
  const sentTexts = await page.evaluate(() => window.__calls.join("\n"));
  const msgCalls = await page.evaluate(() => window.__calls.filter((c) => /\/api\/admin\/send|send-test|whatsapp\/|\/message|broadcast|topup-five-send|access-card/i.test(c)));
  assert.deepStrictEqual(msgCalls, [], "no message endpoints called: " + msgCalls.join(", "));

  assert.deepStrictEqual(errors, [], "page errors: " + errors.join(" | "));
  console.log("RESULT: PASS v26-captain-card-instant-balance instantDebitMs=" + elapsed + " instantCreditMs=" + elapsedCredit);
  await browser.close(); server.close();
})().catch(async (e) => { console.error("FAIL", e); process.exit(1); });
