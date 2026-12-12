import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {adminHandler} from '../src/admin.js';
import {authHandler} from '../src/auth.js';
import {CAMPAIGN,sendWindowOpen,unsubscribeToken} from '../src/campaign.js';
import {renderCampaignEmail} from '../src/auth-email.js';
const files=['0001_members.sql','0002_email_auth.sql','0003_session_preferences.sql','0004_student_verification.sql','0005_student_quiz_limits.sql','0006_admin.sql','0007_marketing_consent.sql','0008_student_profile.sql','0009_campaign_sends.sql'];
const schemas=await Promise.all(files.map(name=>fs.readFile(new URL('../auth-migrations/'+name,import.meta.url),'utf8')));
const NOON_KST=Date.UTC(2026,11,10,3); // 12:00 KST
const KEY='k'.repeat(40);
const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003'];
function setup(t,{fail=false}={}){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');schemas.forEach(sql=>db.exec(sql));t.after(()=>db.close());
 const AUTH_DB={prepare(sql){let args=[];const s={bind(...v){args=v;return s;},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},async run(){return {meta:{changes:db.prepare(sql).run(...args).changes}};}};return s;},async batch(list){db.exec('BEGIN');try{const r=await Promise.all(list.map(s=>s.run()));db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const add=(id,name,verified,marketing)=>db.prepare("INSERT INTO members (id,username,email,email_verified,password_hash,salt,consent_version,created_at,marketing_email,marketing_email_at) VALUES (?,?,?,?,'','','v',1,?,?)").run(id,name,name+'@example.com',verified,marketing,marketing?Date.UTC(2026,11,3):null);
 add(ids[0],'agreed',1,1);add(ids[1],'declined',1,0);add(ids[2],'unverified',0,1);
 const mails=[];
 const env={AUTH_DB,MEMBERSHIP_ENABLED:'true',AUTH_ORIGIN:'https://localhost',MARKETING_UNSUBSCRIBE_KEY:KEY,ADMIN_KEY_HASHES:JSON.stringify(['ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb']),EMAIL:{async send(m){if(fail)throw Error('down');mails.push(m);}}};
 return {db,env,mails};
}
const adminRequest=(action,body,headers={})=>new Request('https://localhost/api/admin/'+action,{method:body===undefined?'GET':'POST',headers:{Origin:'https://localhost','Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
async function login(c){const r=await adminHandler(adminRequest('login',{method:'key',key:'a'.repeat(64)}),c.env);const d=await r.json();return {Cookie:r.headers.get('Set-Cookie').split(';')[0],'X-CSRF-Token':d.csrf};}

test('the campaign mail carries the legal notices: (광고) subject, sender, consent date and a login-free refusal link',()=>{
 const mail=renderCampaignEmail(CAMPAIGN,{agreedAt:Date.UTC(2026,11,3),unsubscribeUrl:'https://ygmhelper.xyz/unsubscribe#t=x'});
 assert(mail.subject.startsWith('(광고)'));
 for(const part of [mail.html,mail.text]){assert(part.includes('전송자: YGMhelper'));assert(part.includes('support@ygmhelper.xyz'));assert(part.includes('2026년 12월 3일'));assert(part.includes('수신 거부(Unsubscribe)'));assert(part.includes('https://ygmhelper.xyz/unsubscribe#t=x'));}
 assert(mail.html.includes(CAMPAIGN.image));assert(!mail.html.includes('<script'));assert(!mail.html.includes('http://'));
 assert.throws(()=>renderCampaignEmail({...CAMPAIGN,subject:'YGMhelper 소식'},{agreedAt:1,unsubscribeUrl:'x'}));
});

test('promotional mail goes out only between 08:00 and 20:59 KST',()=>{
 assert.equal(sendWindowOpen(Date.UTC(2026,11,9,22,59)),false); // 07:59 KST
 assert.equal(sendWindowOpen(Date.UTC(2026,11,9,23)),true); // 08:00 KST
 assert.equal(sendWindowOpen(Date.UTC(2026,11,10,11,59)),true); // 20:59 KST
 assert.equal(sendWindowOpen(Date.UTC(2026,11,10,12)),false); // 21:00 KST
});

test('admins send the campaign only to verified members who agreed, once each, with one-click unsubscribe headers',async t=>{
 t.mock.method(Date,'now',()=>NOON_KST);
 const c=setup(t);
 assert.equal((await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id}),c.env)).status,401);
 const headers=await login(c);
 const status=await (await adminHandler(adminRequest('campaign',undefined,headers),c.env)).json();
 assert.deepEqual([status.campaign.pending,status.campaign.sent,status.campaign.ready,status.campaign.windowOpen],[1,0,true,true]);
 assert.equal((await adminHandler(adminRequest('campaign',{campaign:'other'},headers),c.env)).status,400);
 const first=await (await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id},headers),c.env)).json();
 assert.deepEqual([first.sent,first.failed,first.remaining],[1,0,0]);
 assert.equal(c.mails.length,1);assert.equal(c.mails[0].to,'agreed@example.com');assert(c.mails[0].subject.startsWith('(광고)'));
 assert.match(c.mails[0].headers['List-Unsubscribe'],/^<https:\/\/localhost\/api\/auth\/unsubscribe\?t=[0-9a-f-]{36}\.[0-9a-f]{64}>$/);
 assert.equal(c.mails[0].headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
 const again=await (await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id},headers),c.env)).json();
 assert.equal(again.sent,0);assert.equal(c.mails.length,1);
});

test('the campaign refuses to send at night or without the unsubscribe key, and releases members whose mail failed',async t=>{
 let now=Date.UTC(2026,11,10,13);t.mock.method(Date,'now',()=>now);
 const c=setup(t,{fail:true}),headers=await login(c);
 assert.equal((await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id},headers),c.env)).status,409);
 now=NOON_KST;
 const failed=await (await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id},headers),c.env)).json();
 assert.deepEqual([failed.sent,failed.failed],[0,1]);assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM campaign_sends').get().n,0);
 const noKey={...c.env,MARKETING_UNSUBSCRIBE_KEY:''};
 assert.equal((await adminHandler(adminRequest('campaign',{campaign:CAMPAIGN.id},headers),noKey)).status,503);
});

test('the unsubscribe link withdraws consent without a login, from any origin, and sends the result notice',async t=>{
 const c=setup(t);const token=await unsubscribeToken(c.env,ids[0]);
 const post=(t2,headers={})=>authHandler(new Request('https://localhost/api/auth/unsubscribe?t='+encodeURIComponent(t2),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...headers},body:'List-Unsubscribe=One-Click'}),c.env);
 assert.equal((await post(token.slice(0,-1)+'0')).status,400);
 assert.equal((await post(ids[1]+token.slice(36))).status,400,'a token signed for one member does not work for another');
 assert.equal((await authHandler(new Request('https://localhost/api/auth/unsubscribe?t='+token),c.env)).status,405);
 assert.equal((await post(token,{Origin:'https://mail.example'})).status,200);
 const row=c.db.prepare('SELECT marketing_email,marketing_email_at FROM members WHERE id=?').get(ids[0]);assert.equal(row.marketing_email,0);assert(row.marketing_email_at>0);
 assert.equal(c.mails.length,1);assert.equal(c.mails[0].to,'agreed@example.com');assert(c.mails[0].subject.includes('수신 설정 결과'));
 assert.equal((await post(token)).status,200);assert.equal(c.mails.length,1,'a second press sends no second notice');
});
