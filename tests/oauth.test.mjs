import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {authHandler,passwordHash} from '../src/auth.js';

const files=['0001_members.sql','0002_email_auth.sql','0003_session_preferences.sql','0004_student_verification.sql','0005_student_quiz_limits.sql','0006_admin.sql','0007_marketing_consent.sql','0008_student_profile.sql','0011_social_login.sql'];
const schema=(await Promise.all(files.map(name=>fs.readFile(new URL('../auth-migrations/'+name,import.meta.url),'utf8')))).join('\n');
const origin='https://localhost';

function setup(t,{google={sub:'g-1',email:'new@example.com',email_verified:true}}={}){
 const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');db.exec(schema);t.after(()=>db.close());
 const DB={
  prepare(sql){const args=[];return {bind(...a){args.push(...a);return this;},async first(){return db.prepare(sql).get(...args)||null;},async all(){return {results:db.prepare(sql).all(...args)};},run(){const st=db.prepare(sql);if(st.columns().length)return {results:st.all(...args)};return {meta:{changes:st.run(...args).changes}};}};},
  async batch(stmts){db.exec('BEGIN');try{const r=stmts.map(s=>s.run());db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}}
 };
 const calls=[],state={google,steamValid:true};
 t.mock.method(globalThis,'fetch',async(url,opts={})=>{
  url=String(url);calls.push({url,opts});
  if(url==='https://oauth2.googleapis.com/token'){const body=new URLSearchParams(opts.body);return body.get('code')==='good'&&body.get('code_verifier')?Response.json({access_token:'at'}):Response.json({error:'invalid_grant'},{status:400});}
  if(url==='https://openidconnect.googleapis.com/v1/userinfo')return Response.json(state.google);
  if(url==='https://steamcommunity.com/openid/login')return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${state.steamValid}\n`);
  throw Error('unexpected '+url);
 });
 const env={DB,MEMBERSHIP_ENABLED:'true',REGISTRATION_OPEN:'true',OAUTH_GOOGLE_ID:'gid',OAUTH_GOOGLE_SECRET:'gsecret',OAUTH_KAKAO_ID:'kid',OAUTH_STEAM:'on'};
 return {db,env,calls,state};
}
const cookieOf=(response,name)=>response.headers.getSetCookie().find(c=>c.startsWith(name+'='))?.split(';')[0]||'';
const post=(path,body,headers={})=>new Request(origin+'/api/auth/'+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
const get=(path,headers={})=>new Request(origin+'/api/auth/'+path,{headers});
const consents={age14:true,terms:true,privacy:true,betaReset:true,consentVersion:'2026-12-15-social'};

async function start(c,provider,body={},headers={}){
 const r=await authHandler(post(`oauth/${provider}/start`,body,headers),c.env);
 assert.equal(r.status,200);
 const {url}=await r.json();
 return {url:new URL(url),cookie:cookieOf(r,'__Host-ygm_oauth')};
}
async function roundTrip(c,body={},headers={},code='good'){
 const {url,cookie}=await start(c,'google',body,headers);
 return authHandler(get(`oauth/google/callback?state=${url.searchParams.get('state')}&code=${code}`,{Cookie:cookie}),c.env);
}
async function passwordMember(c,{id='m-1',username='student_1',email='old@example.com'}={}){
 const salt='a'.repeat(64);
 c.db.prepare("INSERT INTO members (id,username,email,email_verified,password_hash,salt,consent_version,created_at) VALUES (?,?,?,1,?,?,'v',0)").run(id,username,email,await passwordHash('a-long-password',salt),salt);
 c.db.prepare("INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen,persistent) VALUES (?,?,?,?,?,0)").run(id.padEnd(64,'0'),id,'csrf-'+id,Date.now()+3600000,Date.now());
}
// memberSession looks sessions up by the hash of the cookie; tests insert a row by hash, so they sign in for real.
async function signIn(c,id){
 const {createSession}=await import('../src/auth.js');
 const r=await createSession(new Request(origin),c.env,{id,username:'x'});
 const {csrf}=await r.json();
 return {Cookie:cookieOf(r,'__Host-ygm_session'),'X-CSRF-Token':csrf};
}

test('only services with keys are offered, and Steam needs no keys',async t=>{
 const c=setup(t);
 const config=await (await authHandler(get('config'),c.env)).json();
 assert.deepEqual(config.social,['google','steam'],'a service needs both its ID and secret');
 assert.equal((await authHandler(post('oauth/naver/start',{}),c.env)).status,404);
 c.env.OAUTH_OFF='google';
 assert.deepEqual((await (await authHandler(get('config'),c.env)).json()).social,['steam'],'OAUTH_OFF hides a service with keys');
 assert.equal((await authHandler(post('oauth/google/start',{}),c.env)).status,404);
});

test('the round trip carries a single-use state with PKCE, and a stranger cannot finish it',async t=>{
 const c=setup(t);
 const {url,cookie}=await start(c,'google');
 assert.equal(url.origin+url.pathname,'https://accounts.google.com/o/oauth2/v2/auth');
 assert.equal(url.searchParams.get('redirect_uri'),origin+'/api/auth/oauth/google/callback');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.match(cookie,/^__Host-ygm_oauth=[a-f0-9]{64}$/);
 const state=url.searchParams.get('state');
 const noCookie=await authHandler(get(`oauth/google/callback?state=${state}&code=good`),c.env);
 assert.equal(noCookie.headers.get('Location'),'/login.html#social=expired&p=google');
 const wrongState=await authHandler(get(`oauth/google/callback?state=${'f'.repeat(64)}&code=good`,{Cookie:cookie}),c.env);
 assert.equal(wrongState.headers.get('Location'),'/login.html#social=expired&p=google');
 // The wrong state used the flow up, so even the right one no longer works.
 const replay=await authHandler(get(`oauth/google/callback?state=${state}&code=good`,{Cookie:cookie}),c.env);
 assert.equal(replay.headers.get('Location'),'/login.html#social=expired&p=google');
 assert.equal(c.calls.length,0,'nothing reaches the service without a valid state');
 const cancelled=await authHandler(get(`oauth/google/callback?state=${(await start(c,'google')).url.searchParams.get('state')}&error=access_denied`,{Cookie:(await start(c,'google')).cookie}),c.env);
 assert.equal(cancelled.status,303);
});

test('a first sign-in leads to sign-up; the member is created with the verified email and signs in again later',async t=>{
 const c=setup(t);
 const r=await roundTrip(c,{remember:true});
 assert.equal(r.headers.get('Location'),'/signup.html#social');
 const flow={Cookie:cookieOf(r,'__Host-ygm_oauth')};
 assert.deepEqual((await (await authHandler(get('oauth/signup',flow),c.env)).json()).pending,{provider:'google',email:'ne*@example.com'});
 assert.equal((await authHandler(post('oauth/signup',{...consents,username:'x'},flow),c.env)).status,400);
 assert.equal((await authHandler(post('oauth/signup',{...consents,consentVersion:'old',username:'new_member'},flow),c.env)).status,400);
 const done=await authHandler(post('oauth/signup',{...consents,username:'new_member',marketing:false},flow),c.env);
 assert.equal(done.status,200);
 assert.match(cookieOf(done,'__Host-ygm_session'),/^__Host-ygm_session=[a-f0-9]{64}$/);
 assert.match(done.headers.getSetCookie().find(x=>x.startsWith('__Host-ygm_session')),/Max-Age=2592000/,'"로그인 유지" is kept through the round trip');
 const member=c.db.prepare('SELECT * FROM members').get();
 assert.equal(member.email,'new@example.com');assert.equal(member.email_verified,1);assert.equal(member.password_hash,'');
 assert.equal(c.db.prepare('SELECT count(*) n FROM member_identities WHERE member_id=?').get(member.id).n,1);
 assert.equal(c.db.prepare('SELECT count(*) n FROM oauth_flows').get().n,0);
 assert.equal((await authHandler(post('oauth/signup',{...consents,username:'second_one'},flow),c.env)).status,410,'a sign-up flow is used once');
 const again=await roundTrip(c);
 assert.equal(again.headers.get('Location'),'/');
 assert.ok(cookieOf(again,'__Host-ygm_session'));
 assert.equal(c.db.prepare('SELECT count(*) n FROM members').get().n,1);
 // Members without a password cannot sign in with the username form.
 assert.equal((await authHandler(post('login',{username:'new_member',password:'',turnstile:'x'}),c.env)).status,400);
});

test('an unverified email is not kept, and the same email never links accounts by itself',async t=>{
 const c=setup(t,{google:{sub:'g-2',email:'old@example.com',email_verified:false}});
 await passwordMember(c);
 const r=await roundTrip(c);
 assert.equal(r.headers.get('Location'),'/signup.html#social','an unverified address is not treated as the member\'s');
 const pending=await (await authHandler(get('oauth/signup',{Cookie:cookieOf(r,'__Host-ygm_oauth')}),c.env)).json();
 assert.equal(pending.pending.email,null);
 c.state.google={sub:'g-3',email:'OLD@example.com',email_verified:true};
 const taken=await roundTrip(c);
 assert.equal(taken.headers.get('Location'),'/login.html#social=email-taken&p=google');
 assert.equal(c.db.prepare('SELECT count(*) n FROM member_identities').get().n,0);
});

test('a signed-in member links and unlinks a service, but keeps at least one way in',async t=>{
 const c=setup(t);
 await passwordMember(c);
 const auth=await signIn(c,'m-1');
 assert.equal((await authHandler(post('oauth/google/start',{mode:'link'}),c.env)).status,401);
 assert.equal((await authHandler(post('oauth/google/start',{mode:'link'},{Cookie:auth.Cookie}),c.env)).status,403,'linking needs the CSRF token');
 const r=await roundTrip(c,{mode:'link'},auth);
 assert.equal(r.headers.get('Location'),'/account.html#social=linked&p=google');
 assert.equal(c.db.prepare('SELECT member_id FROM member_identities').get().member_id,'m-1');
 const links=await (await authHandler(get('oauth/links',{Cookie:auth.Cookie}),c.env)).json();
 assert.deepEqual(links,{ok:true,password:true,email:true,links:[{provider:'google',email:'ne*@example.com'}]});
 // Another member cannot take the same service account.
 await passwordMember(c,{id:'m-2',username:'student_2',email:'two@example.com'});
 const other=await roundTrip(c,{mode:'link'},await signIn(c,'m-2'));
 assert.equal(other.headers.get('Location'),'/account.html#social=linked-elsewhere&p=google');
 // With a password the link can go; without one the last link stays.
 assert.equal((await authHandler(post('oauth/google/unlink',{},auth),c.env)).status,200);
 c.db.prepare("UPDATE members SET password_hash='' WHERE id='m-1'").run();
 await roundTrip(c,{mode:'link'},auth);
 assert.equal((await authHandler(post('oauth/google/unlink',{},auth),c.env)).status,409);
 assert.equal(c.db.prepare('SELECT count(*) n FROM member_identities').get().n,1);
});

test('a member without a password deletes the account by signing in to the linked service again',async t=>{
 const c=setup(t);
 const first=await roundTrip(c);
 await authHandler(post('oauth/signup',{...consents,username:'new_member'},{Cookie:cookieOf(first,'__Host-ygm_oauth')}),c.env);
 const id=c.db.prepare('SELECT id FROM members').get().id;
 const auth=await signIn(c,id);
 assert.equal((await authHandler(post('oauth/google/start',{mode:'delete'},auth),c.env)).status,400,'the consent box must be ticked');
 c.state.google={sub:'someone-else',email:'x@example.com',email_verified:true};
 const wrong=await roundTrip(c,{mode:'delete',deleteConfirm:true},auth);
 assert.equal(wrong.headers.get('Location'),'/withdraw.html#social=mismatch&p=google');
 assert.equal(c.db.prepare('SELECT count(*) n FROM members').get().n,1);
 c.state.google={sub:'g-1',email:'new@example.com',email_verified:true};
 const done=await roundTrip(c,{mode:'delete',deleteConfirm:true},auth);
 assert.equal(done.headers.get('Location'),'/');
 assert.match(done.headers.getSetCookie().join('\n'),/__Host-ygm_session=; .*Max-Age=0/);
 for(const table of ['members','member_identities','member_sessions','oauth_flows'])assert.equal(c.db.prepare(`SELECT count(*) n FROM ${table}`).get().n,0,table);
});

test('Steam answers are checked with Steam and must come back to our own address',async t=>{
 const c=setup(t);
 const {url,cookie}=await start(c,'steam');
 const returnTo=url.searchParams.get('openid.return_to');
 assert.match(returnTo,/^https:\/\/localhost\/api\/auth\/oauth\/steam\/callback\?state=[a-f0-9]{64}$/);
 const answer=(over={})=>new URLSearchParams({'openid.ns':'http://specs.openid.net/auth/2.0','openid.mode':'id_res','openid.op_endpoint':'https://steamcommunity.com/openid/login','openid.claimed_id':'https://steamcommunity.com/openid/id/76561197960287930','openid.identity':'https://steamcommunity.com/openid/id/76561197960287930','openid.return_to':returnTo,'openid.response_nonce':'n','openid.assoc_handle':'1','openid.signed':'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle','openid.sig':'s',...over});
 const state=new URL(returnTo).searchParams.get('state');
 const forged=await authHandler(get(`oauth/steam/callback?state=${state}&${answer({'openid.return_to':'https://evil.example/'})}`,{Cookie:cookie}),c.env);
 assert.equal(forged.headers.get('Location'),'/login.html#social=failed&p=steam');
 const next=await start(c,'steam');
 const nextReturn=next.url.searchParams.get('openid.return_to'),nextState=new URL(nextReturn).searchParams.get('state');
 c.state.steamValid=false;
 const invalid=await authHandler(get(`oauth/steam/callback?state=${nextState}&${answer({'openid.return_to':nextReturn})}`,{Cookie:next.cookie}),c.env);
 assert.equal(invalid.headers.get('Location'),'/login.html#social=failed&p=steam');
 c.state.steamValid=true;
 const ok=await start(c,'steam'),okReturn=ok.url.searchParams.get('openid.return_to');
 const good=await authHandler(get(`oauth/steam/callback?state=${new URL(okReturn).searchParams.get('state')}&${answer({'openid.return_to':okReturn})}`,{Cookie:ok.cookie}),c.env);
 assert.equal(good.headers.get('Location'),'/signup.html#social');
 const check=c.calls.at(-1);
 assert.equal(new URLSearchParams(check.opts.body).get('openid.mode'),'check_authentication');
});

test('a Steam answer cannot carry two values for one field to sign in as someone else',async t=>{
 const c=setup(t);
 const victim='https://steamcommunity.com/openid/id/76561197960287930',attacker='https://steamcommunity.com/openid/id/76561197960287931';
 await passwordMember(c,{id:'victim'});
 c.db.prepare("INSERT INTO member_identities (provider,subject,member_id,email,created_at) VALUES ('steam','76561197960287930','victim',NULL,0)").run();
 // Steam vouches only for the attacker's own, genuinely signed answer.
 t.mock.method(globalThis,'fetch',async(url,opts={})=>new Response(`is_valid:${new URLSearchParams(opts.body).get('openid.claimed_id')===attacker}\n`));
 const {url,cookie}=await start(c,'steam');
 const returnTo=url.searchParams.get('openid.return_to'),state=new URL(returnTo).searchParams.get('state');
 const signed='signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle';
 const base=`openid.ns=http://specs.openid.net/auth/2.0&openid.mode=id_res&openid.op_endpoint=https://steamcommunity.com/openid/login&openid.return_to=${encodeURIComponent(returnTo)}&openid.response_nonce=n&openid.assoc_handle=1&openid.signed=${signed}&openid.sig=s`;
 const forged=`openid.claimed_id=${victim}&openid.identity=${victim}&${base}&openid.claimed_id=${attacker}&openid.identity=${attacker}`;
 const r=await authHandler(get(`oauth/steam/callback?state=${state}&${forged}`,{Cookie:cookie}),c.env);
 assert.equal(r.headers.get('Location'),'/login.html#social=failed&p=steam');
 assert.equal(r.headers.getSetCookie().some(v=>v.startsWith('__Host-ygm_session=')&&!v.startsWith('__Host-ygm_session=;')),false);
});
