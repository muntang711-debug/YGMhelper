// Sign-in with other services. Each service is one entry in PROVIDERS; adding one means adding an entry,
// its icon in public/img/social.svg and its name in public/js/social.js.
//
// Safety rules:
// - A service account is only ever tied to a member by an explicit choice: signing up with it, or linking it
//   from the account page while signed in. The same email address never links accounts by itself.
// - The round trip carries a single-use state bound to this browser's cookie (and PKCE where offered).
// - An email address is kept only when the service says it has verified it.
// - Members who joined through a service and set no password delete their account by signing in to it again.
import {SECURITY_HEADERS} from './http.js';
import {random, digest, consentVersion, reply, fail, cookie, readCookie, validToken, equal, studentIpBlocked, limit, maskEmail, marketingMail, defer, createSession, deleteMember, memberSession, sessionCsrfValid} from './auth.js';

const FLOW_COOKIE = '__Host-ygm_oauth';
const flowCookie = value => `${FLOW_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${value?1800:0}`;
const START_TTL = 600000, SIGNUP_TTL = 1800000;
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

async function getJson(url,token,headers={}) {
 const r=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json','User-Agent':'YGMhelper/1.0',...headers},signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error(`profile ${r.status} ${new URL(url).hostname}`);
 return r.json();
}
// ID tokens here come straight from the service's token endpoint over TLS, so the claims are checked but the
// signature is not (OpenID Connect Core 3.1.3.7).
function idClaims(tokens,clientId,issuer) {
 const claims=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(tokens.id_token).split('.')[1].replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));
 const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
 if(!aud.includes(clientId)||!issuer.test(String(claims.iss))||!(claims.exp*1000>Date.now()))throw Error('id_token');
 return claims;
}
const verified = (email,ok) => ok&&typeof email==='string'&&email.length<=254&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)?email.toLowerCase():null;

const PROVIDERS = {
 kakao:{auth:'https://kauth.kakao.com/oauth/authorize',token:'https://kauth.kakao.com/oauth/token',pkce:true,
  profile:async t=>{const u=await getJson('https://kapi.kakao.com/v2/user/me',t),a=u.kakao_account||{};return {subject:String(u.id),email:verified(a.email,a.is_email_valid===true&&a.is_email_verified===true)};}},
 naver:{auth:'https://nid.naver.com/oauth2.0/authorize',token:'https://nid.naver.com/oauth2.0/token',
  profile:async t=>({subject:String((await getJson('https://openapi.naver.com/v1/nid/me',t)).response?.id||''),email:null})},
 google:{auth:'https://accounts.google.com/o/oauth2/v2/auth',token:'https://oauth2.googleapis.com/token',scope:'openid email',pkce:true,extra:{prompt:'select_account'},
  profile:async t=>{const u=await getJson('https://openidconnect.googleapis.com/v1/userinfo',t);return {subject:String(u.sub||''),email:verified(u.email,u.email_verified===true)};}},
 microsoft:{auth:'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',token:'https://login.microsoftonline.com/common/oauth2/v2.0/token',scope:'openid',pkce:true,extra:{prompt:'select_account'},
  profile:async(t,tokens,id)=>{const c=idClaims(tokens,id,/^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/);return {subject:`${c.tid}:${c.sub}`,email:null};}},
 github:{auth:'https://github.com/login/oauth/authorize',token:'https://github.com/login/oauth/access_token',scope:'read:user user:email',pkce:true,
  profile:async t=>{const [u,emails]=await Promise.all([getJson('https://api.github.com/user',t),getJson('https://api.github.com/user/emails',t)]);const e=Array.isArray(emails)?emails.find(x=>x.primary):null;return {subject:String(u.id||''),email:verified(e?.email,e?.verified===true)};}},
 gitlab:{auth:'https://gitlab.com/oauth/authorize',token:'https://gitlab.com/oauth/token',scope:'openid email',pkce:true,
  profile:async t=>{const u=await getJson('https://gitlab.com/oauth/userinfo',t);return {subject:String(u.sub||''),email:verified(u.email,u.email_verified===true)};}},
 discord:{auth:'https://discord.com/oauth2/authorize',token:'https://discord.com/api/oauth2/token',scope:'identify email',
  profile:async t=>{const u=await getJson('https://discord.com/api/users/@me',t);return {subject:String(u.id||''),email:verified(u.email,u.verified===true)};}},
 facebook:{auth:'https://www.facebook.com/dialog/oauth',token:'https://graph.facebook.com/oauth/access_token',scope:'public_profile',
  profile:async t=>({subject:String((await getJson('https://graph.facebook.com/me?fields=id',t)).id||''),email:null})},
 pinterest:{auth:'https://www.pinterest.com/oauth/',token:'https://api.pinterest.com/v5/oauth/token',scope:'user_accounts:read',basic:true,
  profile:async t=>({subject:String((await getJson('https://api.pinterest.com/v5/user_account',t)).id||''),email:null})},
 line:{auth:'https://access.line.me/oauth2/v2.1/authorize',token:'https://api.line.me/oauth2/v2.1/token',scope:'openid',pkce:true,
  profile:async(t,tokens,id)=>({subject:String(idClaims(tokens,id,/^https:\/\/access\.line\.me$/).sub||''),email:null})},
 twitch:{auth:'https://id.twitch.tv/oauth2/authorize',token:'https://id.twitch.tv/oauth2/token',scope:'openid user:read:email',extra:{claims:JSON.stringify({userinfo:{email:null,email_verified:null}})},
  profile:async t=>{const u=await getJson('https://id.twitch.tv/oauth2/userinfo',t);return {subject:String(u.sub||''),email:verified(u.email,u.email_verified===true)};}},
 kick:{auth:'https://id.kick.com/oauth/authorize',token:'https://id.kick.com/oauth/token',scope:'user:read',pkce:true,
  profile:async t=>({subject:String((await getJson('https://api.kick.com/public/v1/users',t)).data?.[0]?.user_id||''),email:null})},
 reddit:{auth:'https://www.reddit.com/api/v1/authorize',token:'https://www.reddit.com/api/v1/access_token',scope:'identity',basic:true,extra:{duration:'temporary'},
  profile:async t=>({subject:String((await getJson('https://oauth.reddit.com/api/v1/me',t)).id||''),email:null})},
 roblox:{auth:'https://apis.roblox.com/oauth/v1/authorize',token:'https://apis.roblox.com/oauth/v1/token',scope:'openid',pkce:true,
  profile:async t=>({subject:String((await getJson('https://apis.roblox.com/oauth/v1/userinfo',t)).sub||''),email:null})},
 battlenet:{auth:'https://oauth.battle.net/authorize',token:'https://oauth.battle.net/token',scope:'openid',
  profile:async t=>({subject:String((await getJson('https://oauth.battle.net/userinfo',t)).sub||''),email:null})},
 notion:{auth:'https://api.notion.com/v1/oauth/authorize',token:'https://api.notion.com/v1/oauth/token',basic:true,json:true,extra:{owner:'user'},
  profile:async(t,tokens)=>({subject:String(tokens.owner?.user?.id||''),email:null})},
 dropbox:{auth:'https://www.dropbox.com/oauth2/authorize',token:'https://api.dropboxapi.com/oauth2/token',scope:'account_info.read',pkce:true,extra:{token_access_type:'online'},
  profile:async t=>{const r=await fetch('https://api.dropboxapi.com/2/users/get_current_account',{method:'POST',headers:{Authorization:'Bearer '+t},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('profile');const u=await r.json();return {subject:String(u.account_id||''),email:verified(u.email,u.email_verified===true)};}},
 zoom:{auth:'https://zoom.us/oauth/authorize',token:'https://zoom.us/oauth/token',basic:true,pkce:true,
  profile:async t=>{const u=await getJson('https://api.zoom.us/v2/users/me',t);return {subject:String(u.id||''),email:verified(u.email,u.verified===1)};}},
 epicgames:{auth:'https://www.epicgames.com/id/authorize',token:'https://api.epicgames.dev/epic/oauth/v2/token',scope:'basic_profile',basic:true,
  profile:async(t,tokens)=>({subject:String(tokens.account_id||''),email:null})},
 // Steam still uses OpenID 2.0: no keys, no email, only the 64-bit Steam ID.
 steam:{openid:'https://steamcommunity.com/openid/login'}
};
const keys = (env,name) => ({id:env[`OAUTH_${name.toUpperCase()}_ID`],secret:env[`OAUTH_${name.toUpperCase()}_SECRET`]});
// OAUTH_OFF hides services whose keys stay registered, e.g. while the provider reviews the app.
const enabled = (env,name) => !String(env.OAUTH_OFF||'').split(',').includes(name) && (PROVIDERS[name]?.openid?env.OAUTH_STEAM==='on':!!(keys(env,name).id&&keys(env,name).secret));
export const socialProviders = env => Object.keys(PROVIDERS).filter(name=>enabled(env,name));

const redirect = (location,cookies=[]) => {
 const headers=new Headers({...SECURITY_HEADERS,Location:location,'Cache-Control':'no-store'});
 for(const c of cookies)headers.append('Set-Cookie',c);
 return new Response(null,{status:303,headers});
};
// Results go back to the page in the hash, which never reaches the server or other sites.
const back = (page,code,provider,cookies=[flowCookie('')]) => redirect(`${page}#social=${code}${provider?'&p='+provider:''}`,cookies);
const pageFor = mode => mode==='link'?'/account.html':mode==='delete'?'/withdraw.html':'/login.html';

async function saveFlow(env,kind,provider,data,ttl) {
 const token=random();
 await env.DB.prepare('INSERT INTO oauth_flows (token_hash,kind,provider,data,expires_at) VALUES (?,?,?,?,?)').bind(digest(token),kind,provider,JSON.stringify(data),Date.now()+ttl).run();
 return token;
}
async function takeFlow(env,request,kind,remove=true) {
 const token=readCookie(request,FLOW_COOKIE);
 if(!validToken(token))return null;
 const sql=remove?'DELETE FROM oauth_flows WHERE token_hash=? AND kind=? AND expires_at>? RETURNING provider,data':'SELECT provider,data FROM oauth_flows WHERE token_hash=? AND kind=? AND expires_at>?';
 const row=await env.DB.prepare(sql).bind(digest(token),kind,Date.now()).first();
 return row?{provider:row.provider,...JSON.parse(row.data)}:null;
}
async function postBody(request,url) {
 if(request.method!=='POST')return {error:fail('지원하지 않는 요청 방식이에요.',405)};
 if(request.headers.get('Origin')!==url.origin||request.headers.get('Sec-Fetch-Site')==='cross-site')return {error:fail('허용되지 않은 요청 출처예요.',403)};
 if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return {error:fail('JSON 요청이 필요해요.',415)};
 try{const text=await request.text();if(text.length>2048)throw Error();const body=JSON.parse(text);if(!body||typeof body!=='object'||Array.isArray(body))throw Error();return {body};}
 catch{return {error:fail('요청을 확인해 주세요.')};}
}

export async function oauthHandler(request,env,ctx,ratingDB) {
 const url=new URL(request.url),[,,,,name,step]=url.pathname.split('/');
 const ip=request.headers.get('CF-Connecting-IP')||'local';
 const maintenance=env.PASSWORD_AUTH_AVAILABLE==='false';

 // Which services the signed-in member has linked, and whether a password is set.
 if(name==='links'&&!step&&request.method==='GET'){
  const session=await memberSession(request,env);
  if(!session)return fail('다시 로그인해 주세요.',401);
  const [member,links]=await Promise.all([env.DB.prepare("SELECT password_hash<>'' AS password,email IS NOT NULL AS email FROM members WHERE id=?").bind(session.id).first(),env.DB.prepare('SELECT provider,email FROM member_identities WHERE member_id=? ORDER BY created_at').bind(session.id).all()]);
  return reply({ok:true,password:member?.password===1,email:member?.email===1,links:(links.results||[]).map(l=>({provider:l.provider,email:l.email?maskEmail(l.email):null}))});
 }

 // Sign-up after a first sign-in with a service: the form asks for a username and the consents.
 if(name==='signup'&&!step){
  if(request.method==='GET'){
   const flow=await takeFlow(env,request,'signup',false);
   return reply({ok:true,pending:flow?{provider:flow.provider,email:flow.email?maskEmail(flow.email):null}:null});
  }
  const {body,error}=await postBody(request,url);if(error)return error;
  if(maintenance)return fail('회원 기능을 점검 중이에요. 잠시 후 다시 이용해 주세요.',503);
  if(env.REGISTRATION_OPEN!=='true')return fail('회원가입을 준비 중이에요.',503);
  if(!await limit(env,'signup:'+ip,5))return fail('요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  if(await studentIpBlocked(request,env))return reply({ok:false,error:'현재 네트워크에서는 회원가입을 할 수 없어요. 문의: support@ygmhelper.xyz',code:'STUDENT_VERIFICATION_LOCKED'},403);
  const username=typeof body.username==='string'?body.username.trim().toLowerCase():'';
  if(!/^[a-z0-9_]{4,24}$/.test(username))return fail('아이디는 영문, 숫자, 밑줄 4~24자로 입력해 주세요.',400,'username');
  if(body.age14!==true||body.terms!==true||body.privacy!==true||body.betaReset!==true||body.consentVersion!==consentVersion)return fail('필수 동의 항목을 확인해 주세요.');
  if(body.marketing!==undefined&&typeof body.marketing!=='boolean')return fail('요청을 확인해 주세요.');
  const flow=await takeFlow(env,request,'signup',false);
  if(!flow)return reply({ok:false,error:'가입 시간이 지났어요. 처음부터 다시 시도해 주세요.',code:'SOCIAL_EXPIRED'},410);
  if(await env.DB.prepare('SELECT id FROM members WHERE username=?').bind(username).first())return fail('이미 사용 중인 아이디예요.',409,'username');
  if(flow.email&&await env.DB.prepare('SELECT id FROM members WHERE email=?').bind(flow.email).first())return reply({ok:false,error:'이 이메일로 가입한 계정이 있어요. 그 계정으로 로그인한 뒤 계정 관리에서 연결해 주세요.',code:'EMAIL_TAKEN'},409);
  const id=crypto.randomUUID(),now=Date.now(),marketingAt=flow.email&&body.marketing===true?now:null;
  try{
   await env.DB.batch([
    env.DB.prepare("INSERT INTO members (id,username,email,email_verified,password_hash,salt,consent_version,created_at,marketing_email,marketing_email_at) VALUES (?,?,?,1,'','',?,?,?,?)").bind(id,username,flow.email||null,consentVersion,now,marketingAt?1:0,marketingAt),
    env.DB.prepare('INSERT INTO member_identities (provider,subject,member_id,email,created_at) VALUES (?,?,?,?,?)').bind(flow.provider,flow.subject,id,flow.email||null,now),
    env.DB.prepare('DELETE FROM oauth_flows WHERE token_hash=?').bind(digest(readCookie(request,FLOW_COOKIE)))
   ]);
  }catch{return fail('이미 사용 중인 아이디이거나 이미 가입한 계정이에요.',409,'username');}
  if(marketingAt)await defer(ctx,marketingMail(env,flow.email,true,marketingAt));
  const response=await createSession(request,env,{id,username},flow.remember===true,{next:flow.next||null});
  response.headers.append('Set-Cookie',flowCookie(''));
  return response;
 }

 const provider=PROVIDERS[name];
 // Unlinking still works for a service that was turned off, so members are never stuck with it.
 if(!provider||(step!=='unlink'&&!enabled(env,name)))return fail('지원하지 않는 로그인 방법이에요.',404);

 // Start: the page asks for the service's sign-in address and goes there.
 if(step==='start'){
  const {body,error}=await postBody(request,url);if(error)return error;
  if(maintenance)return fail('회원 기능을 점검 중이에요. 잠시 후 다시 이용해 주세요.',503);
  if(!await limit(env,'oauth:'+ip,30))return fail('요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  const mode=['login','link','delete'].includes(body.mode)?body.mode:'login';
  const data={mode,remember:body.remember===true,next:body.next==='student-verification'?'student-verification':null};
  if(mode!=='login'){
   const session=await memberSession(request,env);
   if(!session)return fail('다시 로그인해 주세요.',401);
   if(!sessionCsrfValid(request,session))return fail('페이지를 새로고침한 후 다시 시도해 주세요.',403);
   if(mode==='delete'&&body.deleteConfirm!==true)return fail('탈퇴 동의를 확인해 주세요.',400,'deleteConfirm');
   data.member=session.id;data.session=session.token_hash;
  }
  const state=random(),callback=`${url.origin}/api/auth/oauth/${name}/callback`;
  let target;
  if(provider.openid){
   target=new URL(provider.openid);
   for(const [k,v] of Object.entries({'openid.ns':'http://specs.openid.net/auth/2.0','openid.mode':'checkid_setup','openid.return_to':`${callback}?state=${state}`,'openid.realm':url.origin,'openid.identity':'http://specs.openid.net/auth/2.0/identifier_select','openid.claimed_id':'http://specs.openid.net/auth/2.0/identifier_select'}))target.searchParams.set(k,v);
  }else{
   target=new URL(provider.auth);
   const params={response_type:'code',client_id:keys(env,name).id,redirect_uri:callback,state,...provider.scope?{scope:provider.scope}:{},...provider.extra};
   if(provider.pkce){data.verifier=random();params.code_challenge=b64url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data.verifier))));params.code_challenge_method='S256';}
   for(const [k,v] of Object.entries(params))target.searchParams.set(k,v);
  }
  data.state=digest(state);
  const token=await saveFlow(env,'start',name,data,START_TTL);
  return reply({ok:true,url:target.href},200,{'Set-Cookie':flowCookie(token)});
 }

 // Unlink a service. A member must keep at least one way to sign in.
 if(step==='unlink'){
  const {error}=await postBody(request,url);if(error)return error;
  const session=await memberSession(request,env);
  if(!session)return fail('다시 로그인해 주세요.',401);
  if(!sessionCsrfValid(request,session))return fail('페이지를 새로고침한 후 다시 시도해 주세요.',403);
  const row=await env.DB.prepare("DELETE FROM member_identities WHERE member_id=?1 AND provider=?2 AND ((SELECT password_hash FROM members WHERE id=?1)<>'' OR (SELECT count(*) FROM member_identities WHERE member_id=?1)>1) RETURNING provider").bind(session.id,name).first();
  if(!row)return fail('다른 로그인 방법이 없어서 연결을 끊을 수 없어요.',409);
  return reply({ok:true});
 }

 if(step!=='callback'||request.method!=='GET')return fail('경로를 찾을 수 없어요.',404);
 const flow=await takeFlow(env,request,'start');
 const state=url.searchParams.get('state');
 if(!flow||flow.provider!==name||!validToken(state)||!equal(digest(state),flow.state)){console.log(`oauth ${name} expired: ${flow?'state mismatch':'no flow'}`);return back('/login.html','expired',name);}
 const page=pageFor(flow.mode);
 if(maintenance)return back(page,'failed',name);
 let profile;
 try{
  if(provider.openid){
   const callback=`${url.origin}/api/auth/oauth/${name}/callback?state=${state}`;
   const p=url.searchParams,claimed=p.get('openid.claimed_id')||'';
   if(p.get('openid.mode')==='cancel')return back(page,'cancelled',name);
   // One value per field, and Steam's signature must cover every field read here: otherwise a second
   // claimed_id could send Steam a genuine answer while this code reads someone else's Steam ID.
   const fields=[...p.keys()].filter(k=>k.startsWith('openid.')),signed=new Set(String(p.get('openid.signed')).split(','));
   if(new Set(fields).size!==fields.length||!['op_endpoint','claimed_id','identity','return_to','response_nonce','assoc_handle'].every(f=>signed.has(f)))throw Error('openid');
   const id=claimed.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/)?.[1];
   if(p.get('openid.mode')!=='id_res'||p.get('openid.op_endpoint')!==provider.openid||p.get('openid.return_to')!==callback||p.get('openid.identity')!==claimed||!id)throw Error('openid');
   const check=new URLSearchParams();for(const [k,v] of p)if(k.startsWith('openid.'))check.set(k,v);check.set('openid.mode','check_authentication');
   const r=await fetch(provider.openid,{method:'POST',body:check,signal:AbortSignal.timeout(10000)});
   if(!r.ok||!/^is_valid:true$/m.test(await r.text()))throw Error('openid');
   profile={subject:id,email:null};
  }else{
   if(url.searchParams.get('error')){console.log(`oauth ${name} error ${String(url.searchParams.get('error')).slice(0,40)} ${String(url.searchParams.get('error_description')||'').slice(0,120)}`);return back(page,'cancelled',name);}
   const code=url.searchParams.get('code');if(!code||code.length>2048)throw Error('code');
   const {id,secret}=keys(env,name);
   const form={grant_type:'authorization_code',code,redirect_uri:`${url.origin}/api/auth/oauth/${name}/callback`,...provider.basic?{}:{client_id:id,client_secret:secret},...flow.verifier?{code_verifier:flow.verifier}:{}};
   const r=await fetch(provider.token,{method:'POST',headers:{Accept:'application/json','Content-Type':provider.json?'application/json':'application/x-www-form-urlencoded','User-Agent':'YGMhelper/1.0',...provider.basic?{Authorization:'Basic '+btoa(`${id}:${secret}`)}:{}},body:provider.json?JSON.stringify(form):new URLSearchParams(form),signal:AbortSignal.timeout(10000)});
   const tokens=await r.json();
   if(!r.ok||typeof tokens.access_token!=='string')throw Error(`token ${r.status} ${String(tokens.error_code||tokens.error||'').slice(0,40)} ${String(tokens.error_description||'').slice(0,120)}`);
   profile=await provider.profile(tokens.access_token,tokens,id);
  }
  if(!profile.subject||profile.subject.length>200)throw Error('subject');
 }catch(e){console.log(`oauth ${name} failed: ${String(e?.message||e).slice(0,200)}`);return back(page,'failed',name);}

 const identity=await env.DB.prepare('SELECT member_id FROM member_identities WHERE provider=? AND subject=?').bind(name,profile.subject).first();
 if(flow.mode==='link'||flow.mode==='delete'){
  const live=await env.DB.prepare('SELECT member_id FROM member_sessions WHERE token_hash=? AND member_id=? AND expires_at>?').bind(flow.session,flow.member,Date.now()).first();
  if(!live)return back('/login.html','expired',name);
  if(flow.mode==='delete'){
   if(identity?.member_id!==flow.member)return back(page,'mismatch',name);
   await deleteMember(env,ratingDB,flow.member);
   return redirect('/',[flowCookie(''),cookie('')]);
  }
  if(identity)return back(page,identity.member_id===flow.member?'linked':'linked-elsewhere',name);
  const inserted=await env.DB.prepare('INSERT OR IGNORE INTO member_identities (provider,subject,member_id,email,created_at) VALUES (?,?,?,?,?)').bind(name,profile.subject,flow.member,profile.email,Date.now()).run();
  return back(page,inserted.meta.changes?'linked':'already',name);
 }

 if(identity){
  if(!await limit(env,'oauth-login:'+identity.member_id,30))return back(page,'busy',name);
  const member=await env.DB.prepare('SELECT id,username FROM members WHERE id=? AND email_verified=1').bind(identity.member_id).first();
  if(!member)return back(page,'failed',name);
  const session=await createSession(request,env,member,flow.remember);
  return redirect(flow.next==='student-verification'?'/student-verification.html':'/',[flowCookie(''),session.headers.get('Set-Cookie')]);
 }
 // A new member: the same email never links on its own, so a taken address is sent to sign in first.
 if(env.REGISTRATION_OPEN!=='true')return back(page,'closed',name);
 if(await studentIpBlocked(request,env))return back(page,'blocked',name);
 if(profile.email&&await env.DB.prepare('SELECT id FROM members WHERE email=?').bind(profile.email).first())return back(page,'email-taken',name);
 const token=await saveFlow(env,'signup',name,{subject:profile.subject,email:profile.email,remember:flow.remember,next:flow.next},SIGNUP_TTL);
 return redirect('/signup.html#social',[flowCookie(token)]);
}
