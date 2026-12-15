import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {authHandler,memberSession,passwordHash,memberRatingKey} from '../src/auth.js';
import worker from '../src/worker.js';
import {createHash} from 'node:crypto';
const schema=(await fs.readFile(new URL('../auth-migrations/0001_members.sql',import.meta.url),'utf8'))+(await fs.readFile(new URL('../auth-migrations/0002_email_auth.sql',import.meta.url),'utf8'));
const sessionSchema=await fs.readFile(new URL('../auth-migrations/0003_session_preferences.sql',import.meta.url),'utf8');
const awaitStudentSchema=await fs.readFile(new URL('../auth-migrations/0004_student_verification.sql',import.meta.url),'utf8');
const quizLimitsSchema=await fs.readFile(new URL('../auth-migrations/0005_student_quiz_limits.sql',import.meta.url),'utf8');
const adminSchema=await fs.readFile(new URL('../auth-migrations/0006_admin.sql',import.meta.url),'utf8');
const marketingSchema=await fs.readFile(new URL('../auth-migrations/0007_marketing_consent.sql',import.meta.url),'utf8');
const profileSchema=await fs.readFile(new URL('../auth-migrations/0008_student_profile.sql',import.meta.url),'utf8');
const socialSchema=await fs.readFile(new URL('../auth-migrations/0011_social_login.sql',import.meta.url),'utf8');
const password='a-long-local-test-password';
function setup(t){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');db.exec(schema);db.exec(sessionSchema);db.exec(awaitStudentSchema);db.exec(quizLimitsSchema);db.exec(adminSchema);db.exec(marketingSchema);db.exec(profileSchema);db.exec(socialSchema);t.after(()=>db.close());
 const DB={
  prepare(sql){
   const args=[];
   return {
    bind(...a){args.push(...a);return this;},
    async first(){return db.prepare(sql).get(...args)||null;},
    run(){
     const statement=db.prepare(sql);
     if(statement.columns().length)return {results:statement.all(...args)};
     return {meta:{changes:statement.run(...args).changes}};
    }
   };
  },
  async batch(stmts){
   db.exec('BEGIN');
   try{const results=stmts.map(statement=>statement.run());db.exec('COMMIT');return results;}
   catch(error){db.exec('ROLLBACK');throw error;}
  }
 };
 const used=new Set(),mails=[];let bots=0;
 t.mock.method(globalThis,'fetch',async(url,opts)=>{if(!String(url).includes('siteverify'))throw Error('unexpected upstream');bots++;const token=new URLSearchParams(opts.body).get('response');if(used.has(token))return Response.json({success:false});used.add(token);return Response.json({success:true,hostname:'localhost',action:token.split(':')[0]});});
 const env={DB,MEMBERSHIP_ENABLED:'true',REGISTRATION_OPEN:'true',TURNSTILE_SECRET:'fixture',TURNSTILE_HOSTNAMES:'localhost',NEIS_API_KEY:'fixture',AUTH_ORIGIN:'https://localhost',EMAIL:{async send(m){mails.push(m);return {messageId:'fixture'};}}};
 return {db,env,mails,get bots(){return bots;}};
}
function req(action,body={},extra={}){return new Request('https://localhost/api/auth/'+action,{method:'POST',headers:{Origin:'https://localhost','Content-Type':'application/json',...extra},body:JSON.stringify(body)});}
const signup=(token='signup:1')=>({username:'student_1',email:'student@example.com',age14:true,terms:true,privacy:true,betaReset:true,consentVersion:'2026-12-15-social',turnstile:token});
const tokenOf=mail=>mail.text.match(/#token=([a-f0-9]{64})/)[1];
const codeOf=mail=>mail.text.match(/인증 코드: (\d{6})/)[1];
const verifyCookie=response=>({Cookie:response.headers.get('Set-Cookie').split(';')[0]});
async function register(ctx){const r=await authHandler(req('signup',signup()),ctx.env);assert.equal(r.status,200);assert.equal((await authHandler(req('verify',{password,code:codeOf(ctx.mails[0])},verifyCookie(r)),ctx.env)).status,200);return authHandler(req('login',{username:'student_1',password,turnstile:'login:first'}),ctx.env);}

test('email proof is required to set a password, legacy pending credentials are replaced and verification cannot be replayed',async t=>{
 const c=setup(t),pendingPassword='a-legacy-pending-password';
 const r=await authHandler(req('signup',{...signup(),password:pendingPassword}),c.env);assert.equal(r.status,200);assert.match(r.headers.get('Set-Cookie'),/^__Host-ygm_verify=/);assert.equal((await r.json()).verificationRequired,true);
 const member=c.db.prepare('SELECT * FROM members').get();assert.equal(member.password_hash,'');assert.equal(member.salt,'');assert.equal(member.email_verified,0);
 const salt='c'.repeat(64);
 c.db.prepare('UPDATE members SET password_hash=?,salt=?').run(await passwordHash(pendingPassword,salt),salt);
 const code=codeOf(c.mails[0]),browser=verifyCookie(r);assert.notEqual(c.db.prepare('SELECT token_hash FROM auth_tokens').get().token_hash,code);assert(!c.mails[0].text.includes(password));
 assert.equal(c.mails[0].subject,'YGMhelper 이메일 인증 코드');assert(!c.mails[0].subject.includes(code));assert(!c.mails[0].html.match(/opacity:0;">([^<]*)</)[1].includes(code),'the inbox preview text hides the code');assert(!c.mails[0].text.includes('#token='));
 assert.equal((await authHandler(req('verify',{code}),c.env)).status,400);
 assert.equal((await authHandler(req('verify',{code,password}),c.env)).status,410,'a code only works from the browser that signed up');
 assert.equal(c.db.prepare('SELECT email_verified FROM members').get().email_verified,0);
 assert.equal((await authHandler(req('login',{username:'student_1',password:pendingPassword,turnstile:'login:unverified'}),c.env)).status,403);
 const verified=await authHandler(req('verify',{code,password},browser),c.env);assert.equal(verified.status,200);assert.equal((await verified.json()).autoLogin,true);
 assert.equal((await authHandler(req('verify',{code,password},browser),c.env)).status,410);
 assert.equal((await authHandler(req('login',{username:'student_1',password:pendingPassword,turnstile:'login:legacy'}),c.env)).status,401);
 const login=await authHandler(req('login',{username:'student_1',password,turnstile:'login:verified'}),c.env);assert.equal(login.status,200);assert.match(login.headers.get('Set-Cookie'),/HttpOnly; Secure; SameSite=Strict/);
});
test('expired verification and reset links fail closed',async t=>{
 const c=setup(t);const r=await authHandler(req('signup',signup()),c.env);const code=codeOf(c.mails[0]);c.db.exec('UPDATE auth_tokens SET expires_at=0');assert.equal((await authHandler(req('verify',{code,password},verifyCookie(r)),c.env)).status,410);assert.equal(c.db.prepare('SELECT email_verified FROM members').get().email_verified,0);
 c.db.exec('UPDATE members SET email_verified=1');await authHandler(req('forgot',{email:'student@example.com',turnstile:'forgot:expired'}),c.env);
 const resetToken=tokenOf(c.mails[1]);c.db.exec('UPDATE auth_tokens SET expires_at=0');
 assert.equal((await authHandler(req('reset',{token:resetToken,password:'another-long-password'}),c.env)).status,400);
});
test('consent, email, origin and reused CAPTCHA are checked',async t=>{
 const c=setup(t);assert.equal((await authHandler(req('signup',signup(),{Origin:'https://evil.invalid'}),c.env)).status,403);
 assert.equal((await authHandler(req('signup',{...signup(),email:'bad'}),c.env)).status,400);
 assert.equal((await authHandler(req('signup',{...signup(),age14:false}),c.env)).status,400);
 assert.equal((await authHandler(req('signup',signup()),c.env)).status,403);
 assert.equal((await authHandler(req('signup',{...signup('signup:2'),privacy:false}),c.env)).status,400);
 assert.equal((await authHandler(req('signup',{...signup('signup:3'),betaReset:false}),c.env)).status,400);
 assert.equal((await authHandler(req('signup',{...signup('signup:4'),terms:false}),c.env)).status,400);});
test('password reset is single-use, invalidates all sessions, and never auto logs in',async t=>{
 const c=setup(t);const login=await register(c);const cookie=login.headers.get('Set-Cookie').split(';')[0];assert(await memberSession(new Request('https://localhost',{headers:{Cookie:cookie}}),c.env));
 assert.equal((await authHandler(req('forgot',{email:'student@example.com',turnstile:'forgot:1'}),c.env)).status,200);const token=tokenOf(c.mails[1]);
 const next='a-new-secure-password';const reset=await authHandler(req('reset',{token,password:next}),c.env);assert.equal(reset.status,200);assert.match(reset.headers.get('Set-Cookie'),/Max-Age=0/);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM member_sessions').get().n,0);
 assert.equal((await authHandler(req('reset',{token,password:next}),c.env)).status,400);
 assert.equal((await authHandler(req('login',{username:'student_1',password,turnstile:'login:old'}),c.env)).status,401);
 assert.equal((await authHandler(req('login',{username:'student_1',password:next,turnstile:'login:new'}),c.env)).status,200);
});
test('forgot hides account existence and does not send to unknown addresses',async t=>{
 const c=setup(t);await register(c);const existing=await authHandler(req('forgot',{email:'student@example.com',turnstile:'forgot:existing'}),c.env);const unknown=await authHandler(req('forgot',{email:'unknown@example.com',turnstile:'forgot:unknown'}),c.env);
 assert.deepEqual(await existing.json(),await unknown.json());assert.equal(c.mails.length,2);
});
test('mail failure rolls signup back and unverified accounts can resend',async t=>{
 const c=setup(t);c.env.EMAIL.send=async()=>{throw Error('fixture');};assert.equal((await authHandler(req('signup',signup()),c.env)).status,503);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM members').get().n,0);
 c.env.EMAIL.send=async m=>{c.mails.push(m);};const first=await authHandler(req('signup',signup('signup:again')),c.env);assert.equal(first.status,200);
 c.db.exec('UPDATE auth_tokens SET issued_at=0');const resent=await authHandler(req('resend',{email:'student@example.com',turnstile:'resend:1'}),c.env);assert.equal(resent.status,200);assert.equal(c.mails.length,2);
 assert.equal((await authHandler(req('verify',{password,code:codeOf(c.mails[0])},verifyCookie(first)),c.env)).status,410,'resending from another browser moves the code there');
 assert.equal((await authHandler(req('verify',{password,code:codeOf(c.mails[1])},verifyCookie(resent)),c.env)).status,200);
});
test('logout and deletion enforce CSRF; deletion removes email tokens too',async t=>{
 const c=setup(t);const r=await register(c),b=await r.json(),cookie=r.headers.get('Set-Cookie').split(';')[0];assert.equal((await authHandler(req('logout',{}, {Cookie:cookie}),c.env)).status,403);
 c.env.AUTH_DB=c.env.DB;c.db.exec(await fs.readFile(new URL('../migrations/0001_meal_ratings.sql',import.meta.url),'utf8'));
 const ratingKey=memberRatingKey(c.db.prepare('SELECT id FROM members').get().id);
 for(const key of [ratingKey,'other-member'])c.db.prepare('INSERT INTO meal_ratings (date,voter_key,rating) VALUES (?,?,?)').run('20261109',key,4);
 assert.equal((await authHandler(req('delete',{password:'incorrect-password'},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).status,403);
 assert.equal(c.db.prepare('SELECT COUNT(*) n FROM meal_ratings').get().n,2);
 assert.equal((await authHandler(req('delete',{password},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).status,200);assert.equal(c.db.prepare('SELECT COUNT(*) n FROM members').get().n,0);
 assert.deepEqual(c.db.prepare('SELECT voter_key FROM meal_ratings').all().map(x=>x.voter_key),['other-member']);
});
test('verification enforces 10–64 password bounds without consuming the link for invalid input',async t=>{
 const c=setup(t);
 const r=await authHandler(req('signup',signup()),c.env);assert.equal(r.status,200);
 const code=codeOf(c.mails[0]);
 for(let i=0;i<5;i++)for(const length of [9,65])assert.equal((await authHandler(req('verify',{code,password:'a'.repeat(length)},verifyCookie(r)),c.env)).status,400);
 assert.equal((await authHandler(req('verify',{code,password:'a'.repeat(10)},verifyCookie(r)),c.env)).status,200,'invalid passwords do not use up code attempts');
 const second=await authHandler(req('signup',{...signup('signup:2'),username:'student_2',email:'two@example.com'}),c.env);assert.equal(second.status,200);
 assert.equal((await authHandler(req('verify',{code:codeOf(c.mails[1]),password:'b'.repeat(64)},verifyCookie(second)),c.env)).status,200);
});
test('links sent before the switch to codes still finish sign-up',async t=>{
 const c=setup(t);const r=await authHandler(req('signup',signup()),c.env);assert.equal(r.status,200);
 const token='d'.repeat(64);c.db.prepare('UPDATE auth_tokens SET token_hash=?').run(createHash('sha256').update(token).digest('hex'));
 assert.equal((await authHandler(req('verify',{token,password}),c.env)).status,200);
 assert.equal(c.db.prepare('SELECT email_verified FROM members').get().email_verified,1);
});
test('verification codes are bound to the browser, show a masked address, lock after the allowed tries and resend after a minute',async t=>{
 const {CODE_ATTEMPTS}=await import('../src/auth.js');
 const c=setup(t);const r=await authHandler(req('signup',signup()),c.env),browser=verifyCookie(r),code=codeOf(c.mails[0]);
 const status=await authHandler(new Request('https://localhost/api/auth/verify-status',{headers:browser}),c.env);
 assert.deepEqual(await status.json().then(({ok,pending,expired,email})=>({ok,pending,expired,email})),{ok:true,pending:true,expired:false,email:'st*****@example.com'});
 assert.equal((await (await authHandler(new Request('https://localhost/api/auth/verify-status'),c.env)).json()).pending,false);
 assert.equal((await authHandler(req('verify-code',{code:'12a456'},browser),c.env)).status,400);
 assert.equal((await authHandler(req('verify-code',{code},browser),c.env)).status,200);
 assert.equal((await authHandler(req('resend-code',{},browser),c.env)).status,429,'a new code waits a minute');
 const wrong=code==='000000'?'111111':'000000';
 for(let i=1;i<CODE_ATTEMPTS-1;i++){const miss=await authHandler(req('verify-code',{code:wrong},browser),c.env);assert.equal(miss.status,400);assert.equal((await miss.json()).remaining,CODE_ATTEMPTS-1-i);}
 const last=await authHandler(req('verify-code',{code:wrong},browser),c.env);assert.equal(last.status,429);assert.equal((await last.json()).code,'CODE_LOCKED');
 assert.equal((await authHandler(req('verify',{code,password},browser),c.env)).status,410,'the right code no longer works once locked');
 c.db.exec('UPDATE members SET email_verified=0');
 assert.equal((await authHandler(req('resend-code',{},browser),c.env)).status,404,'a locked code is gone, so the e-mail form is needed');
 const again=await authHandler(req('resend',{email:'student@example.com',turnstile:'resend:locked'},browser),c.env);assert.equal(again.status,200);
 c.db.exec('UPDATE auth_tokens SET issued_at=0');
 const resent=await authHandler(req('resend-code',{},browser),c.env);assert.equal(resent.status,200);assert.equal(c.mails.length,3);
 assert.equal((await authHandler(req('verify',{code:codeOf(c.mails[2]),password},browser),c.env)).status,200);
});
test('session expiry and account rate limits are enforced',async t=>{
 const c=setup(t),r=await register(c),cookie=r.headers.get('Set-Cookie').split(';')[0];c.db.exec('UPDATE member_sessions SET expires_at=0');assert.equal(await memberSession(new Request('https://localhost',{headers:{Cookie:cookie}}),c.env),null);
 for(let i=0;i<10;i++)await authHandler(req('login',{username:'target',password,turnstile:'login:limit'+i}),c.env);
 const before=c.bots;assert.equal((await authHandler(req('login',{username:'target',password,turnstile:'login:last'}),c.env)).status,429);assert.equal(c.bots,before+1);
 assert.equal((await authHandler(req('login',{username:'target',password,turnstile:'login:elsewhere'},{'CF-Connecting-IP':'203.0.113.9'}),c.env)).status,401,'another network is not locked out');
});
test('failed bot checks use IP quotas without consuming login or recovery quotas for the account',async t=>{
 const c=setup(t);
 assert.equal((await register(c)).status,200);
 const login={username:'student_1',password};
 const recovery={email:'student@example.com'};
 for(let i=0;i<10;i++){
  const headers={'CF-Connecting-IP':`192.0.2.${i+1}`};
  assert.equal((await authHandler(req('login',{...login,turnstile:`signup:login-${i}`},headers),c.env)).status,403);
  assert.equal((await authHandler(req('forgot',{...recovery,turnstile:`signup:forgot-${i}`},headers),c.env)).status,403);
 }
 assert.equal((await authHandler(req('login',{...login,turnstile:'login:legitimate'}),c.env)).status,200);
 assert.equal((await authHandler(req('forgot',{...recovery,turnstile:'forgot:legitimate'}),c.env)).status,200);
 assert.equal(c.mails.length,2);
 const headers={'CF-Connecting-IP':'192.0.2.99'};
 for(let i=0;i<5;i++)assert.equal((await authHandler(req('forgot',recovery,headers),c.env)).status,403);
 const before=c.bots;
 assert.equal((await authHandler(req('forgot',{...recovery,turnstile:'forgot:ip-limited'},headers),c.env)).status,429);
 assert.equal(c.bots,before);
});
test('guest preview contains full public NEIS week but no Comcigan or teacher names',async t=>{
 const {env}=setup(t);const {dateParam,baseMonday}=await import('../public/js/common.js');const date=dateParam(baseMonday());let calls=[];
 t.mock.method(globalThis,'fetch',async url=>{calls.push(String(url));assert.equal(new URL(url).pathname,'/hub/misTimetable');return Response.json({misTimetable:[{head:[{RESULT:{CODE:'INFO-000'}}]},{row:[{ALL_TI_YMD:date,GRADE:'1',CLASS_NM:'1',PERIO:'1',ITRT_CNTNT:'국어'},{ALL_TI_YMD:date,GRADE:'1',CLASS_NM:'1',PERIO:'2',ITRT_CNTNT:'수학'}]}]});});
 t.mock.method(console,'log',()=>{});const r=await worker.fetch(new Request('https://localhost/api/timetable?date='+date+'&grade=1&class=1&view=week'),env);const b=await r.json();assert.equal(r.status,200);assert.equal(b.preview,true);assert.equal(b.days[0].items.length,2);assert.equal(b.days[0].items[0].subject,'국어');assert.equal(b.days[0].items[0].teacher,undefined);assert.equal(calls.length,1);
});

function quizSession(c){
 const token='d'.repeat(64),csrf='e'.repeat(64),now=Date.now();
 c.db.prepare('INSERT INTO members (id,username,password_hash,salt,consent_version,created_at,email,email_verified) VALUES (?,?,?,?,?,?,?,?)').run('quiz-member','quiz_student','unused','unused','test',now,'quiz@example.com',1);
 c.db.prepare('INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen) VALUES (?,?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'quiz-member',csrf,now+3600000,now);
 c.env.STUDENT_QUIZ_ANSWERS=JSON.stringify({mealOrder:[2,1,3],building:'east',floor:4});
 return {Cookie:'__Host-ygm_session='+token,'X-CSRF-Token':csrf};
}
const quizAnswer=()=>({mealOrder:[2,1,3],building:'east',floor:4});
test('student verification requires a session, CSRF, configured secret and both correct answers',async t=>{
 const c=setup(t),headers=quizSession(c);
 assert.equal((await authHandler(req('student-verify',quizAnswer()),c.env)).status,401);
 assert.equal((await authHandler(req('student-verify',quizAnswer(),{...headers,'X-CSRF-Token':'wrong'}),c.env)).status,403);
 const secret=c.env.STUDENT_QUIZ_ANSWERS;delete c.env.STUDENT_QUIZ_ANSWERS;
 assert.equal((await authHandler(req('student-verify',quizAnswer(),headers),c.env)).status,503);c.env.STUDENT_QUIZ_ANSWERS=secret;
 assert.equal((await authHandler(req('student-verify',{...quizAnswer(),mealOrder:[2,2,3]},headers),c.env)).status,400);
 const first=await authHandler(req('student-verify',{...quizAnswer(),mealOrder:[1,2,3],studentVerified:true},headers),c.env);
 const second=await authHandler(req('student-verify',{...quizAnswer(),floor:5},headers),c.env);
 assert.equal(first.status,400);assert.deepEqual(await first.json(),await second.json());
 assert.equal(c.db.prepare('SELECT student_verified_at FROM members').get().student_verified_at,null);
 const result=await authHandler(req('student-verify',quizAnswer(),headers),c.env);assert.equal(result.status,200);
 assert(c.db.prepare('SELECT student_verified_at FROM members').get().student_verified_at>0);
 const session=await authHandler(new Request('https://localhost/api/auth/session',{headers}),c.env);assert.equal((await session.json()).user.studentVerified,true);
 assert.equal((await authHandler(req('student-verify',{},headers),c.env)).status,200);
});
test('student quiz attempts cannot be bypassed by changing session or returning the right answer after the limit',async t=>{
 const c=setup(t),headers=quizSession(c);
 for(let i=0;i<4;i++)assert.equal((await authHandler(req('student-verify',{...quizAnswer(),floor:5},headers),c.env)).status,400);
 assert.equal((await authHandler(req('student-verify',{...quizAnswer(),floor:5},headers),c.env)).status,429);
 c.db.prepare('INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen) VALUES (?,?,?,?,?)').run(createHash('sha256').update('f'.repeat(64)).digest('hex'),'quiz-member','e'.repeat(64),Date.now()+3600000,Date.now());
 const otherNetwork={'CF-Connecting-IP':'192.0.2.99'};
 assert.equal((await authHandler(req('student-verify',quizAnswer(),{...headers,...otherNetwork,Cookie:'__Host-ygm_session='+'f'.repeat(64)}),c.env)).status,429);
 assert.equal(c.db.prepare('SELECT student_verified_at FROM members').get().student_verified_at,null);
 assert.equal(c.db.prepare('SELECT student_quiz_attempts FROM members').get().student_quiz_attempts,5);
 assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM student_quiz_ip_blocks').get().n,1);
 const botCalls=c.bots;
 assert.equal((await authHandler(req('signup',signup()),c.env)).status,403);assert.equal(c.bots,botCalls);
 assert.equal((await authHandler(req('signup',signup(),otherNetwork),c.env)).status,200);
 const session=await authHandler(new Request('https://localhost/api/auth/session',{headers}),c.env);assert.equal((await session.json()).user.studentVerified,false);
});

test('a correct fifth answer succeeds without blocking the network',async t=>{
 const c=setup(t),headers=quizSession(c);
 for(let i=0;i<4;i++)await authHandler(req('student-verify',{...quizAnswer(),floor:5},headers),c.env);
 assert.equal((await authHandler(req('student-verify',quizAnswer(),headers),c.env)).status,200);
 assert.equal(c.db.prepare('SELECT student_quiz_attempts FROM members').get().student_quiz_attempts,5);
 assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM student_quiz_ip_blocks').get().n,0);
});
test('parallel quiz guesses stop at five and the network block also applies to another existing account',async t=>{
 const c=setup(t),headers=quizSession(c);
 await Promise.all(Array.from({length:12},(_,i)=>authHandler(req('student-verify',{...quizAnswer(),floor:5},{...headers,'CF-Connecting-IP':`192.0.2.${i+1}`}),c.env)));
 assert.equal(c.db.prepare('SELECT student_quiz_attempts FROM members').get().student_quiz_attempts,5);
 const blocks=c.db.prepare('SELECT ip_hash FROM student_quiz_ip_blocks').all();
 assert.equal(blocks.length,1);
 const blockedIp=Array.from({length:12},(_,i)=>`192.0.2.${i+1}`).find(ip=>createHash('sha256').update('student-quiz-ip:'+ip).digest('hex')===blocks[0].ip_hash);
 assert(blockedIp);
 const token='8'.repeat(64),now=Date.now();
 c.db.prepare('INSERT INTO members (id,username,password_hash,salt,consent_version,created_at,email,email_verified) VALUES (?,?,?,?,?,?,?,?)').run('other-member','other_student','unused','unused','test',now,'other@example.com',1);
 c.db.prepare('INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen) VALUES (?,?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'other-member','e'.repeat(64),now+3600000,now);
 const otherHeaders={...headers,'CF-Connecting-IP':blockedIp,Cookie:'__Host-ygm_session='+token};
 assert.equal((await authHandler(req('student-verify',quizAnswer(),otherHeaders),c.env)).status,429);
 const s=await (await authHandler(new Request('https://localhost/api/auth/session',{headers:otherHeaders}),c.env)).json();assert.equal(s.user.studentVerificationBlocked,true);
 assert.equal(c.db.prepare("SELECT student_quiz_attempts FROM members WHERE id='other-member'").get().student_quiz_attempts,0);
});


test('verification auto signs in only the browser that started signup',async t=>{
 const c=setup(t);const signupResponse=await authHandler(req('signup',signup()),c.env);const browser=signupResponse.headers.get('Set-Cookie').split(';')[0];
 const r=await authHandler(req('verify',{password,code:codeOf(c.mails[0])},{Cookie:browser}),c.env);const b=await r.json();assert.equal(b.autoLogin,true);
 const sessionCookie=r.headers.getSetCookie().find(v=>v.startsWith('__Host-ygm_session='));assert(sessionCookie);assert(!sessionCookie.includes('Max-Age='));
 assert.equal((await memberSession(new Request('https://localhost',{headers:{Cookie:sessionCookie.split(';')[0]}}),c.env)).username,'student_1');
 assert.equal((await authHandler(req('verify',{password,code:codeOf(c.mails[0])},{Cookie:browser}),c.env)).status,410);
});
test('a different browser cannot use the code, and a legacy link there verifies without an automatic session',async t=>{
 const c=setup(t);await authHandler(req('signup',signup()),c.env);
 assert.equal((await authHandler(req('verify',{password,code:codeOf(c.mails[0])},{Cookie:'__Host-ygm_verify='+'f'.repeat(64)}),c.env)).status,410);
 const token='e'.repeat(64);c.db.prepare('UPDATE auth_tokens SET token_hash=?').run(createHash('sha256').update(token).digest('hex'));
 const r=await authHandler(req('verify',{password,token},{Cookie:'__Host-ygm_verify='+'f'.repeat(64)}),c.env);
 assert.equal((await r.json()).autoLogin,false);assert(!r.headers.get('Set-Cookie').includes('__Host-ygm_session'));
 assert.equal(c.db.prepare('SELECT count(*) n FROM member_sessions').get().n,0);
});
test('remember choice controls cookie and server lifetime without extending default sessions',async t=>{
 const c=setup(t);const normal=await register(c);assert(!normal.headers.get('Set-Cookie').includes('Max-Age='));
 const r=await authHandler(req('login',{username:'student_1',password,turnstile:'login:remember',remember:true}),c.env);assert.match(r.headers.get('Set-Cookie'),/Max-Age=2592000/);
 const cookie=r.headers.get('Set-Cookie').split(';')[0];c.db.exec('UPDATE member_sessions SET last_seen=last_seen-10800000');
 assert(await memberSession(new Request('https://localhost',{headers:{Cookie:cookie}}),c.env));
 assert.equal(await memberSession(new Request('https://localhost',{headers:{Cookie:normal.headers.get('Set-Cookie').split(';')[0]}}),c.env),null);
 c.db.exec('UPDATE member_sessions SET expires_at=0');assert.equal(await memberSession(new Request('https://localhost',{headers:{Cookie:cookie}}),c.env),null);
});
test('guests always get the grade 1 class 1 preview, whatever grade and class they ask for',async t=>{
 const {env}=setup(t);const {dateParam,baseMonday}=await import('../public/js/common.js');const date=dateParam(baseMonday());let asked;
 t.mock.method(globalThis,'fetch',async url=>{asked=new URL(url).searchParams.get('GRADE');return Response.json({misTimetable:[{head:[{RESULT:{CODE:'INFO-000'}}]},{row:[{ALL_TI_YMD:date,GRADE:'1',CLASS_NM:'1',PERIO:'1',ITRT_CNTNT:'국어'},{ALL_TI_YMD:date,GRADE:'3',CLASS_NM:'2',PERIO:'1',ITRT_CNTNT:'체육'}]}]});});
 t.mock.method(console,'log',()=>{});
 const b=await (await worker.fetch(new Request('https://localhost/api/timetable?date='+date+'&grade=3&class=2&view=week'),env)).json();
 assert.equal(asked,'1');assert.equal(b.grade,'1');assert.equal(b.class,'1');assert.equal(b.preview,true);assert.deepEqual(b.days[0].items.map(i=>i.subject),['국어']);
});
test('marketing email consent is optional at sign-up, stored with its date and noted in the code mail',async t=>{
 const c=setup(t);
 assert.equal((await authHandler(req('signup',{...signup(),marketing:'yes'}),c.env)).status,400);
 const r=await authHandler(req('signup',{...signup('signup:2'),marketing:true}),c.env);assert.equal(r.status,200);
 const row=c.db.prepare('SELECT marketing_email,marketing_email_at FROM members').get();assert.equal(row.marketing_email,1);assert(row.marketing_email_at>0);
 assert(c.mails[0].text.includes('광고성 정보 이메일 수신에 동의했어요'));
 const c2=setup(t);assert.equal((await authHandler(req('signup',signup()),c2.env)).status,200);
 const plain=c2.db.prepare('SELECT marketing_email,marketing_email_at FROM members').get();assert.equal(plain.marketing_email,0);assert.equal(plain.marketing_email_at,null);
 assert(!c2.mails[0].text.includes('광고성'));
});
test('members can turn marketing email on and off with CSRF and get a result notice each time',async t=>{
 const c=setup(t);const r=await register(c),b=await r.json(),cookie=r.headers.get('Set-Cookie').split(';')[0];const before=c.mails.length;
 const session=await (await authHandler(new Request('https://localhost/api/auth/session',{headers:{Cookie:cookie}}),c.env)).json();assert.equal(session.user.marketingEmail,false);
 assert.equal((await authHandler(req('marketing',{marketingEmail:true},{Cookie:cookie}),c.env)).status,403);
 assert.equal((await authHandler(req('marketing',{marketingEmail:'on'},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).status,400);
 const on=await (await authHandler(req('marketing',{marketingEmail:true},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).json();
 assert.equal(on.marketingEmail,true);assert(on.marketingEmailAt>0);assert.equal(c.db.prepare('SELECT marketing_email FROM members').get().marketing_email,1);
 assert.equal(c.mails.length,before+1);assert(c.mails.at(-1).text.includes('처리 결과: 수신 동의'));assert(c.mails.at(-1).text.includes('전송자: YGMhelper'));
 const again=await (await authHandler(req('marketing',{marketingEmail:true},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).json();assert.equal(again.marketingEmail,true);assert.equal(c.mails.length,before+1,'no notice when nothing changed');
 const off=await (await authHandler(req('marketing',{marketingEmail:false},{Cookie:cookie,'X-CSRF-Token':b.csrf}),c.env)).json();
 assert.equal(off.marketingEmail,false);assert.equal(c.db.prepare('SELECT marketing_email FROM members').get().marketing_email,0);assert(c.mails.at(-1).text.includes('수신 거부(동의 철회)'));
 assert.equal((await authHandler(req('marketing',{marketingEmail:true}),c.env)).status,401);
});
test('only verified students can save grade, class and number, within range, and the session returns them',async t=>{
 const c=setup(t);const r=await register(c),b=await r.json(),cookie=r.headers.get('Set-Cookie').split(';')[0];
 const save=(body,headers={Cookie:cookie,'X-CSRF-Token':b.csrf})=>authHandler(req('student-profile',body,headers),c.env);
 const session=async()=>(await (await authHandler(new Request('https://localhost/api/auth/session',{headers:{Cookie:cookie}}),c.env)).json()).user;
 assert.equal((await save({grade:2,class:3,number:14})).status,403,'not verified yet');
 c.db.prepare('UPDATE members SET student_verified_at=?').run(Date.now());
 assert.equal((await save({grade:2,class:3,number:14},{Cookie:cookie})).status,403,'CSRF is required');
 for(const bad of [{grade:4,class:3,number:14},{grade:2,class:0,number:14},{grade:1,class:7,number:14},{grade:2,class:9,number:14},{grade:3,class:8,number:14},{grade:2,class:3,number:36},{grade:'2',class:3,number:14}])assert.equal((await save(bad)).status,400);
 assert.equal((await session()).studentProfile,null);
 assert.equal((await save({grade:2,class:8,number:1})).status,200,'grade 2 has eight classes');
 const ok=await (await save({grade:2,class:3,number:14})).json();assert.deepEqual(ok.studentProfile,{grade:2,class:3,number:14});
 assert.deepEqual((await session()).studentProfile,{grade:2,class:3,number:14});
 assert.equal((await authHandler(req('student-profile',{grade:2,class:3,number:14}),c.env)).status,401);
});
