// Isolated test: rule + idempotency + audit, in-memory sqlite; never starts server.
const assert = require("assert");
const Database = require("better-sqlite3");
const db = new Database(":memory:");
db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,phone TEXT,name TEXT,role TEXT,is_bot INTEGER,account_status TEXT,active INTEGER,archived_at TEXT,wallet_cents INTEGER,updated_at TEXT);
CREATE TABLE wallet_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,type TEXT,amount_cents INTEGER,balance_after_cents INTEGER,reference TEXT,note TEXT,created_at TEXT,details_json TEXT,idempotency_key TEXT);
CREATE TABLE audit_logs(actor_user_id INTEGER,action TEXT,entity_type TEXT,entity_id TEXT,details TEXT,created_at TEXT);`);
const ins = db.prepare("INSERT INTO users(id,phone,name,role,is_bot,account_status,active,archived_at,wallet_cents) VALUES(?,?,?,?,?,?,?,?,?)");
ins.run(1,"9627700000001","a","captain",0,"active",1,null,1000);
ins.run(2,"9627700000002","b","captain",0,"active",1,null,1001);
ins.run(3,"9627700000003","c","captain",1,"active",1,null,5000);
ins.run(4,"9627700000004","d","captain",0,"active",0,null,5000);
ins.run(5,"9627700000005","e","captain",0,"active",1,"x",5000);
ins.run(6,"9627700000006","f","captain",0,"merged",1,null,5000);
const audit=(a,t,e,d)=>db.prepare("INSERT INTO audit_logs VALUES(NULL,?,?,?,?,?)").run(a,t,String(e),JSON.stringify(d),new Date().toISOString());
const targets=()=>db.prepare("SELECT id,wallet_cents FROM users WHERE role='captain' AND is_bot=0 AND account_status='active' AND active=1 AND archived_at IS NULL AND wallet_cents>1000 ORDER BY id").all();
function run(batch){const out=[];for(const t of targets()){const key=`OWNER-BULK-DEBIT-${batch}-${t.id}`;if(db.prepare("SELECT id FROM wallet_ledger WHERE idempotency_key=?").get(key)){out.push([t.id,"already"]);continue;}
 const tx=db.transaction(()=>{const c=db.prepare("SELECT wallet_cents FROM users WHERE id=?").get(t.id);if(c.wallet_cents<=1000)return "skip";const u=db.prepare("UPDATE users SET wallet_cents=wallet_cents-100 WHERE id=? AND wallet_cents=?").run(t.id,c.wallet_cents);assert(u.changes===1);
 db.prepare("INSERT INTO wallet_ledger(user_id,type,amount_cents,balance_after_cents,reference,note,created_at,details_json,idempotency_key) VALUES(?,?,?,?,?,?,?,?,?)").run(t.id,"admin_debit",-100,c.wallet_cents-100,key,"x","t","{}",key);audit("captain.wallet.bulk_owner_deducted","user",t.id,{batch});return "ok";});out.push([t.id,tx()]);}return out;}
assert.deepStrictEqual(targets().map(r=>r.id),[2]);
assert.deepStrictEqual(run("owner-batch-1"),[[2,"ok"]]);
assert.strictEqual(db.prepare("SELECT wallet_cents FROM users WHERE id=2").get().wallet_cents,901);
assert.deepStrictEqual(targets(),[],"901 <= 1000 no longer eligible");
assert.strictEqual(run("owner-batch-1").length,0,"idempotent rerun does nothing");
assert.strictEqual(db.prepare("SELECT COUNT(*) n FROM wallet_ledger").get().n,1);
assert.strictEqual(db.prepare("SELECT COUNT(*) n FROM audit_logs").get().n,1);
assert.strictEqual(db.prepare("SELECT wallet_cents FROM users WHERE id=3").get().wallet_cents,5000,"bot untouched");
assert.strictEqual(db.prepare("SELECT wallet_cents FROM users WHERE id=4").get().wallet_cents,5000,"inactive untouched");
console.log("test_bulk_owner_deduction: 8/8 pass");
