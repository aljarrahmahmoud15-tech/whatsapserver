// Isolated browser test for V27 captain card buttons + instant wallet result.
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
  if (file.endsWith("admin-v27.html")) {
    // Test-only copy: expose internal hooks; production file is untouched.
    let html = fs.readFileSync(file, "utf8");
    html = html.replace("(()=>{\n      'use strict';", "window.__v27={};(()=>{\n      'use strict';");
    const tail = html.lastIndexOf("    })();");
    html = html.slice(0, tail) + "Object.assign(window.__v27,{get state(){return state},set state(v){state=v},renderCaptains,openCaptainAction,captainById});\n" + html.slice(tail);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(html);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  fs.createReadStream(file).pipe(res);
});

const MOCK = `
window.__calls=[];window.__pendingLoad=0;
const j=(o,status=200)=>Promise.resolve(new Response(JSON.stringify(o),{status,headers:{'Content-Type':'application/json'}}));
const orig=window.fetch.bind(window);
window.fetch=function(url,opts={}){
  url=String(url&&url.url||url);window.__calls.push((opts.method||'GET')+' '+url);
  if(url.includes('/direct-credit')||url.includes('/direct-debit')){
    const amt=Math.round(Number(JSON.parse(opts.body||'{}').amount||0)*100);const credit=url.includes('credit');const cur=Math.round(Number(String((window.__mockCaptains||[{balance:'9.20'}])[0].balance).replace(/[^0-9.]/g,''))*100);
    return j({success:true,alreadyApplied:false,ledgerId:777,balance:((cur+(credit?amt:-amt))/100).toFixed(2),balanceCents:cur+(credit?amt:-amt),credited:credit?(amt/100).toFixed(2):undefined,debited:credit?undefined:(amt/100).toFixed(2),delivery:'wallet_only'},201);
  }
  if(url.includes('/api/admin/captains/')&&(opts.method==='PATCH'))return j({success:true,message:'تم الحفظ'});
  if(url.includes('/api/admin/captain-access-requests'))return j({success:true,requests:[{id:55,status:'pending',captainUserId:844,expiresAt:'2026-12-20T22:00:00Z'}]});
  if(url.includes('/topup-requests'))return j({success:true,tickets:[]});
  if(url.includes('/captain-withdrawal-requests'))return j({success:true,requests:[]});
  if(url.includes('/api/admin/captains')&&(opts.method||'GET')==='GET'){window.__pendingLoad++;return new Promise(r=>setTimeout(()=>{window.__pendingLoad--;r(new Response(JSON.stringify({captains:window.__mockCaptains||[]}),{status:200,headers:{'Content-Type':'application/json'}}))},4000));}
  return j({success:true,captains:[],orders:[],bookings:[],settlements:[],requests:[],invites:[],cards:[],leads:[],accounts:[],tickets:[],wallet:{}});
};`;

(async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", args: ["--no-sandbox"] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(MOCK);
  page.on("dialog", async (d) => { try { await d.accept(); } catch (_) {} });
  await page.goto(`http://127.0.0.1:${port}/admin-v27.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction("window.__v27 && typeof window.__v27.renderCaptains==='function'", { timeout: 15000, polling: 50 });

  // Seed one captain and render the card.
  await page.evaluate(() => {
    window.__mockCaptains = [{ id: 844, name: "موكب الملوك", phone: "962776336620", balance: "9.20 JOD", reserve: "1.00 JOD", spendable: "8.20 JOD", active: 1, postedOrders: 0, executedOrders: 1 }];
    const S = window.__v27.state; S.captains = window.__mockCaptains; S.screen = "captains"; S.fullDataLoaded = true;
    document.body.innerHTML += '<input id="captainSearch" value=""><select id="captainFilter"><option value="all"></option></select><div id="captainList"></div><div id="captainCount"></div><div id="toast"></div>';
    document.getElementById('captainSearch').value = ""; document.getElementById('captainFilter').value = "all";
    window.__v27.renderCaptains();
  });
  const labels = await page.$$eval('[data-v27-card="844"] .captain-actions > button', (b) => b.map((x) => x.textContent.trim()));
  for (const need of ["تعديل البيانات", "إرسال بطاقة 5 د.أ", "موافقة السحب", "موافقة الشحن", "PIN موحد ثابت: 00000 · لا يمكن تغييره", "إيقاف الكابتن", "إضافة الرصيد", "الموافقة من «طلبات دخول الكباتن» فقط", "خصم يدوي", "سحب العمولة", "حذف/أرشفة الحساب", "حذف غير الموجود في القروب", "إيقاف وإزالة من القروب"])
    assert.ok(labels.includes(need), "missing button: " + need + " in " + JSON.stringify(labels));

  // Every button must have a live listener: click each and check something happens (modal/toast/confirm) without JS errors.
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  // Debit: open modal, fill, submit, expect instant balance on card before slow loadData finishes.
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-safe-action="debit"]').click(); });
  assert.ok(await page.$eval("#captainActionForm", (f) => f.dataset.idempotencyKey.startsWith("V26-DEBIT-844")), "debit modal key");
  const t0 = Date.now();
  await page.evaluate(() => {
    document.getElementById("captainActionAmount").value = "2.20";
    document.getElementById("captainActionReason").value = "اختبار معزول";
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await page.waitForFunction(() => /7\.00/.test(document.querySelector('[data-v27-card="844"] .balance-top b').textContent), { timeout: 1500, polling: 50 });
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 1500, "instant update too slow: " + elapsed);
  const resultText = await page.$eval('[data-v27-card="844"] [data-wallet-result]', (e) => (e.hidden ? "hidden" : e.textContent));
  assert.ok(/تم الخصم/.test(resultText) && /2\.20/.test(resultText) && /#777/.test(resultText) && /7\.00/.test(resultText), "result banner: " + resultText);
  assert.ok(await page.$eval('[data-v27-card="844"]', (e) => e.classList.contains("v27-flash")), "flash");
  assert.strictEqual(await page.evaluate(() => window.__pendingLoad), 1, "background refresh must run without blocking");

  // Credit instant too.
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-safe-action="credit"]').click(); });
  await page.evaluate(() => {
    document.getElementById("captainActionAmount").value = "3.00";
    document.getElementById("captainActionConfirm").checked = true;
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await page.waitForFunction(() => /10\.00/.test(document.querySelector('[data-v27-card="844"] .balance-top b').textContent), { timeout: 1500, polling: 50 });
  assert.ok(/تمت إضافة الرصيد/.test(await page.$eval('[data-v27-card="844"] [data-wallet-result]', (e) => e.textContent)), "credit banner");

  // Debit exceeding balance must surface the server error clearly and keep the modal open.
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-safe-action="debit"]').click(); });
  await page.evaluate(() => {
    window.fetch = ((f) => function (u, o = {}) { if (String(u).includes("/direct-debit")) return Promise.resolve(new Response(JSON.stringify({ error: "المبلغ يتجاوز الرصيد الحالي" }), { status: 409 })); return f(u, o); })(window.fetch);
    document.getElementById("captainActionAmount").value = "999";
    document.getElementById("captainActionReason").value = "اختبار";
    document.getElementById("captainActionForm").dispatchEvent(new Event("submit", { cancelable: true }));
  });
  await page.waitForFunction(() => /تعذر الخصم: المبلغ يتجاوز/.test(document.getElementById("toast").textContent), { timeout: 1500, polling: 50 });
  assert.ok(!(await page.$eval("#detailModal", (m) => m.hidden)), "modal stays open on error");

  // New buttons fire their paths.
  await page.evaluate(() => { document.getElementById("detailModal").hidden = true; document.querySelector('[data-v27-card="844"] [data-v27-act="pin"]').click(); });
  assert.ok(/00000/.test(await page.$eval("#modalBody", (e) => e.textContent)) && /PIN/.test(await page.$eval("#modalTitle", (e) => e.textContent)), "pin modal");
  await page.evaluate(() => { document.getElementById("detailModal").hidden = true; document.querySelector('[data-v27-card="844"] [data-v27-act="access"]').click(); });
  await page.waitForFunction(() => [...document.querySelectorAll('#modalBody button')].some((b) => b.textContent === 'موافقة الدخول #55'), { timeout: 3000, polling: 50 });
  await page.evaluate(() => { document.getElementById("detailModal").hidden = true; document.querySelector('[data-v27-card="844"] [data-v27-act="status"]').click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c === "PATCH /api/admin/captains/844"), { timeout: 3000, polling: 50 });
  assert.strictEqual(await page.$eval('[data-v27-card="844"] [data-v27-act="status"]', (b) => b.textContent), "تفعيل الكابتن", "status button flips label instantly");
  await page.evaluate(() => { window.__mockCaptains[0].active = 1; window.__v27.captainById(844).active = 1; window.__v27.renderCaptains(); });
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-v27-act="five"]').click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.includes("/topup-requests")) && /لا يوجد طلب شحن/.test(document.getElementById("toast").textContent), { timeout: 3000, polling: 50 });
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-v27-act="withdrawal-approve"]').click(); });
  await page.waitForFunction(() => window.__calls.some((c) => c.includes("/captain-withdrawal-requests?status=pending&captainId=844")) && /لا يوجد طلب سحب/.test(document.getElementById("toast").textContent), { timeout: 3000, polling: 50 });
  await page.evaluate(() => { document.querySelector('[data-v27-card="844"] [data-safe-action="outside-remove"]').click(); });
  assert.strictEqual(await page.$eval("#modalTitle", (e) => e.textContent), "حذف كابتن غير موجود في القروب الرسمي");
  assert.deepStrictEqual(errors, [], "page errors: " + errors.join(" | "));
  console.log("RESULT: PASS v27-captain-card-buttons instantDebitMs=" + elapsed);
  await browser.close(); server.close();
})().catch(async (e) => { console.error("FAIL", e); process.exit(1); });
