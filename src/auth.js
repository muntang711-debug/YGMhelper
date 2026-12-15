import {pbkdf2Async} from '@noble/hashes/pbkdf2.js';
import {sha256} from '@noble/hashes/sha2.js';
import {readBounded, SECURITY_HEADERS} from './http.js';
import {renderAuthEmail, renderMarketingEmail} from './auth-email.js';
import {unsubscribeMember} from './campaign.js';
import {CLASS_COUNTS} from '../public/js/common.js';
import {oauthHandler, socialProviders} from './oauth.js';

const encoder = new TextEncoder();
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const digest = value => hex(sha256(encoder.encode(value)));
const cookieName = '__Host-ygm_session';
export const consentVersion = '2026-12-15-social';
export const reply = (body,status=200,extra={}) => Response.json(body,{status,headers:{...SECURITY_HEADERS,'Cache-Control':'no-store',...extra}});
export const fail = (error,status=400,field) => reply({ok:false,error,...field?{field}:{}},status);
export const cookie = (token,persistent=false) => `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict${!token?'; Max-Age=0':persistent?'; Max-Age=2592000':''}`;
const verificationCookie = value => `__Host-ygm_verify=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${value?1800:0}`;
export const readCookie=(request,name)=>request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';
const validPassword = value => typeof value==='string' && Array.from(value).length>=1 && Array.from(value).length<=128 && encoder.encode(value).length<=512;
const validNewPassword = value => validPassword(value) && Array.from(value).length>=10 && Array.from(value).length<=64;
const validEmail = value => typeof value==='string' && value.length<=254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(value);
export const validToken = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export const passwordHash = async (password,salt) => hex(await pbkdf2Async(sha256,password,salt,{c:600000,dkLen:32}));
export function equal(a,b) { if(typeof a!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0; }
export const sessionCsrfValid = (request,session) => !!session && equal(request.headers.get('X-CSRF-Token'),session.csrf);
export const memberRatingKey = id => digest(`member:${id}`);
export const isVerifiedStudent = session => Number(session?.student_verified_at) > 0;
const studentIpKey = request => digest('student-quiz-ip:'+(request.headers.get('CF-Connecting-IP')||'local'));
export const studentIpBlocked = async (request,env) => !!await env.DB.prepare('SELECT ip_hash FROM student_quiz_ip_blocks WHERE ip_hash=?').bind(studentIpKey(request)).first();
const studentLocked = (error = '학생 인증 기회를 모두 사용했어요.') => reply({ok:false,error,code:'STUDENT_VERIFICATION_LOCKED'},429);
async function bump(env,key,period=900000) {
 const now=Date.now(),bucket=Math.floor(now/period);
 const row=await env.DB.prepare('INSERT INTO auth_attempts (key,count,expires_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count').bind(digest(key+':'+bucket),now+period).first();
 return row.count;
}
export const limit = async (env,key,max,period=900000) => await bump(env,key,period)<=max;

// Sign-up email verification uses a 6-digit code. The code is stored only as a hash bound to the member,
// can be tried only from the browser that signed up (its verify cookie), expires after 10 minutes and is
// discarded after CODE_ATTEMPTS tries.
const CODE_TTL = 600000;
export const CODE_ATTEMPTS = 8;
const validCode = value => typeof value==='string' && /^\d{6}$/.test(value);
const codeHash = (memberId,code) => digest(`verify-code:${memberId}:${code}`);
function newCode() {
 // Rejection sampling keeps every 6-digit value equally likely (4294000000 is a multiple of 10^6).
 const box=new Uint32Array(1);
 do crypto.getRandomValues(box); while(box[0]>=4294000000);
 return String(box[0]%1000000).padStart(6,'0');
}
export const maskEmail = email => {const [local,domain]=String(email).split('@');return `${local.slice(0,Math.min(2,local.length-1))}${'*'.repeat(Math.max(1,Math.min(6,local.length-2)))}@${domain}`;};
async function pendingVerification(request,env) {
 const browser=readCookie(request,'__Host-ygm_verify');
 if(!validToken(browser))return null;
 return env.DB.prepare("SELECT t.member_id,t.token_hash,t.issued_at,t.expires_at,m.email FROM auth_tokens t JOIN members m ON m.id=t.member_id WHERE t.kind='verify' AND t.browser_hash=? AND m.email_verified=0").bind(digest(browser)).first();
}
const codeExpired = () => reply({ok:false,error:'인증 코드가 만료됐어요. 새 코드를 받아 주세요.',code:'CODE_EXPIRED'},410);
async function checkCode(request,env,code) {
 if(!validCode(code))return {error:fail('6자리 숫자를 입력해 주세요.',400,'code')};
 const pending=await pendingVerification(request,env);
 if(!pending||pending.expires_at<=Date.now())return {error:codeExpired()};
 const tries=await bump(env,'verify-code:'+pending.token_hash,86400000);
 const remaining=CODE_ATTEMPTS-tries;
 const locked=async()=>{await env.DB.prepare('DELETE FROM auth_tokens WHERE token_hash=?').bind(pending.token_hash).run();return {error:reply({ok:false,error:'입력 기회를 모두 썼어요. 새 코드를 받아 주세요.',code:'CODE_LOCKED'},429)};};
 if(remaining<0)return locked();
 if(!equal(codeHash(pending.member_id,code),pending.token_hash)){
  if(remaining===0)return locked();
  return {error:reply({ok:false,error:`코드가 맞지 않아요. ${remaining}번 더 입력할 수 있어요.`,code:'CODE_MISMATCH',remaining},400)};
 }
 return {pending};
}
// Timetable requests may reuse a lookup from the last few seconds in this isolate, or one still
// running: the page asks for the session and the timetable at the same time. Any account change
// (a POST to /api/auth/*) forgets them, so reuse never outlives SESSION_REUSE_MS elsewhere.
const SESSION_REUSE_MS = 10000, sessionsByDb = new WeakMap();
export async function memberSession(request,env,{reuse=false,ctx=null}={}) {
 env={...env,DB:env.AUTH_DB||env.DB};if(env.MEMBERSHIP_ENABLED!=='true')return null;
 const token=request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);
 if(!validToken(token))return null;
 const recentSessions=sessionsByDb.get(env.DB)||sessionsByDb.set(env.DB,new Map()).get(env.DB);
 const key=digest(token),recent=recentSessions.get(key);
 if(reuse&&recent&&(recent.pending||recent.until>Date.now()))return recent.lookup;
 const entry={pending:true,lookup:readSession(env,key,ctx)};
 recentSessions.delete(key);recentSessions.set(key,entry);
 if(recentSessions.size>1000)recentSessions.delete(recentSessions.keys().next().value);
 try{const session=await entry.lookup;entry.pending=false;entry.until=Date.now()+SESSION_REUSE_MS;return session;}
 catch(error){if(recentSessions.get(key)===entry)recentSessions.delete(key);throw error;}
}
async function readSession(env,key,ctx) {
 const now=Date.now();
 const session=await env.DB.prepare('SELECT s.token_hash,s.csrf,s.last_seen,s.persistent,m.id,m.username,m.email,m.student_verified_at,m.student_quiz_attempts,m.marketing_email,m.marketing_email_at,m.student_grade,m.student_class,m.student_number FROM member_sessions s JOIN members m ON m.id=s.member_id WHERE s.token_hash=? AND s.expires_at>? AND (s.persistent=1 OR s.last_seen>?) AND m.email_verified=1').bind(key,now,now-7200000).first();
 if(session&&now-session.last_seen>60000){const touch=env.DB.prepare('UPDATE member_sessions SET last_seen=? WHERE token_hash=?').bind(now,session.token_hash).run();if(ctx?.waitUntil)ctx.waitUntil(touch.catch(()=>{}));else await touch;}
 return session;
}
async function verifyBot(body,request,env,action) {
 if(typeof body.turnstile!=='string'||!body.turnstile||body.turnstile.length>2048||!env.TURNSTILE_SECRET)return false;
 const host=new URL(request.url).hostname;if(!String(env.TURNSTILE_HOSTNAMES||'').split(',').includes(host))return false;
 try{const res=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',signal:AbortSignal.timeout(10000),body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:body.turnstile,...request.headers.get('CF-Connecting-IP')?{remoteip:request.headers.get('CF-Connecting-IP')}:{}})});const v=await res.json();return res.ok&&v.success===true&&v.hostname===host&&v.action===action;}catch{return false;}
}
async function authMail(env,member,kind) {
 if(!env.EMAIL?.send)throw Error('EMAIL_UNAVAILABLE');
 if(!await limit(env,'mail-global',100,86400000))throw Error('EMAIL_LIMIT');
 const now=Date.now(),ttl=kind==='verify'?CODE_TTL:900000;
 const previous=await env.DB.prepare('SELECT issued_at FROM auth_tokens WHERE member_id=? AND kind=?').bind(member.id,kind).first();
 if(previous&&now-previous.issued_at<60000)return;
 // Sign-up mails carry a 6-digit code; password reset mails keep a one-time link.
 const code=kind==='verify'?newCode():null,token=code?null:random();
 const hash=code?codeHash(member.id,code):digest(token);
 await env.DB.prepare('INSERT INTO auth_tokens (token_hash,member_id,kind,expires_at,issued_at,browser_hash) VALUES (?,?,?,?,?,?) ON CONFLICT(member_id,kind) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,issued_at=excluded.issued_at,browser_hash=excluded.browser_hash').bind(hash,member.id,kind,now+ttl,now,member.browserHash||null).run();
 const origin=env.AUTH_ORIGIN||'https://ygmhelper.xyz';
 const subject=code?'YGMhelper 이메일 인증 코드':'YGMhelper 비밀번호 재설정';
 const content=code?renderAuthEmail('verify',code,ttl/60000,{marketingAt:member.marketingAt}):renderAuthEmail('reset',`${origin}/reset#token=${token}`,ttl/60000);
 try{await env.EMAIL.send({from:{email:'noreply@ygmhelper.xyz',name:'YGMhelper'},to:member.email,replyTo:'support@ygmhelper.xyz',subject,...content});}catch{await env.DB.prepare('DELETE FROM auth_tokens WHERE token_hash=?').bind(hash).run();throw Error('EMAIL_FAILED');}
}
// The law on promotional email (정보통신망법 제50조) asks that the member be told the result of agreeing or withdrawing.
export async function marketingMail(env,email,agreed,at) {
 if(!env.EMAIL?.send||!email)return;
 if(!await limit(env,'mail-global',100,86400000))throw Error('EMAIL_LIMIT');
 await env.EMAIL.send({from:{email:'noreply@ygmhelper.xyz',name:'YGMhelper'},to:email,replyTo:'support@ygmhelper.xyz',subject:'YGMhelper 광고성 정보 수신 설정 결과',...renderMarketingEmail(agreed,at)});
}
export function defer(ctx,promise) {if(ctx?.waitUntil){ctx.waitUntil(promise.catch(()=>console.error(JSON.stringify({event:'auth_mail_error'}))));return Promise.resolve();}return promise;}
export async function authHandler(request,env,ctx) {
 const ratingDB=env.AUTH_DB?env.DB:null;
 env={...env,DB:env.AUTH_DB||env.DB};const url=new URL(request.url),action=url.pathname.split('/').pop();
 if(request.method!=='GET'&&request.method!=='HEAD')sessionsByDb.get(env.DB)?.clear();
 if(env.MEMBERSHIP_ENABLED!=='true')return fail('회원 기능을 준비 중이에요.',503);
 if(url.pathname.startsWith('/api/auth/oauth/'))return oauthHandler(request,env,ctx,ratingDB);
 if(action==='config'&&request.method==='GET')return reply({ok:true,sitekey:env.TURNSTILE_SITEKEY||'',consentVersion,registrationOpen:env.REGISTRATION_OPEN==='true',passwordAuthAvailable:env.PASSWORD_AUTH_AVAILABLE!=='false',social:socialProviders(env)});
 if(action==='session'&&request.method==='GET'){const s=await memberSession(request,env);return reply({ok:true,user:s?{username:s.username,studentVerified:isVerifiedStudent(s),studentVerificationAttemptsRemaining:Math.max(0,5-s.student_quiz_attempts),studentVerificationBlocked:!isVerifiedStudent(s)&&(s.student_quiz_attempts>=5||await studentIpBlocked(request,env)),marketingEmail:s.marketing_email===1,marketingEmailAt:s.marketing_email_at??null,studentProfile:isVerifiedStudent(s)&&s.student_grade?{grade:s.student_grade,class:s.student_class,number:s.student_number}:null}:null,csrf:s?.csrf||null});}
 if(action==='verify-status'&&request.method==='GET'){
  const pending=await pendingVerification(request,env);
  return reply({ok:true,pending:!!pending,expired:!!pending&&pending.expires_at<=Date.now(),email:pending?maskEmail(pending.email):null,resendAt:pending?pending.issued_at+60000:null});
 }
 // Unsubscribe link in promotional mail. The signed token in the query is the only credential, so it works
 // without a login and from mail apps' one-click POST (RFC 8058), which come from another origin.
 if(action==='unsubscribe'){
  if(request.method!=='POST')return fail('지원하지 않는 요청 방식이에요.',405);
  if(!await limit(env,'unsubscribe:'+(request.headers.get('CF-Connecting-IP')||'local'),30))return fail('잠시 후 다시 시도해 주세요.',429);
  const id=await unsubscribeMember(env,url.searchParams.get('t'));
  if(!id)return fail('수신 거부 링크가 올바르지 않아요. 계정 관리에서 끌 수 있어요.');
  const now=Date.now();
  const row=await env.DB.prepare('UPDATE members SET marketing_email=0,marketing_email_at=? WHERE id=? AND marketing_email=1 RETURNING email').bind(now,id).first();
  if(row)await defer(ctx,marketingMail(env,row.email,false,now));
  return reply({ok:true});
 }
 if(!['signup','login','logout','delete','verify','verify-code','resend-code','forgot','reset','resend','student-verify','marketing','student-profile'].includes(action))return fail('경로를 찾을 수 없어요.',404);
 if(request.method!=='POST')return fail('지원하지 않는 요청 방식이에요.',405);
 if(request.headers.get('Origin')!==url.origin||request.headers.get('Sec-Fetch-Site')==='cross-site')return fail('허용되지 않은 요청 출처예요.',403);
 if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return fail('JSON 요청이 필요해요.',415);
 let body;try{body=JSON.parse(new TextDecoder().decode(await readBounded(request,4096,{request:true})));}catch{return fail('요청을 확인해 주세요.');}
 if(!body||typeof body!=='object'||Array.isArray(body))return fail('요청을 확인해 주세요.');
 const ip=request.headers.get('CF-Connecting-IP')||'local';
 // Grade, class and number of a verified student. The timetable opens on this grade and class.
 if(action==='student-profile'){
  const session=await memberSession(request,env);
  if(!session)return fail('다시 로그인해 주세요.',401);
  if(!sessionCsrfValid(request,session))return fail('페이지를 새로고침한 후 다시 시도해 주세요.',403);
  if(!isVerifiedStudent(session))return fail('학생 인증 후 입력할 수 있어요.',403);
  const grade=body.grade,klass=body.class,number=body.number;
  if(!Number.isInteger(grade)||grade<1||grade>3)return fail('학년을 확인해 주세요.',400,'grade');
  if(!Number.isInteger(klass)||klass<1||klass>CLASS_COUNTS[grade])return fail('반을 확인해 주세요.',400,'class');
  if(!Number.isInteger(number)||number<1||number>35)return fail('번호를 확인해 주세요.',400,'number');
  if(!await limit(env,'profile:'+session.id,20))return fail('잠시 후 다시 시도해 주세요.',429);
  await env.DB.prepare('UPDATE members SET student_grade=?,student_class=?,student_number=? WHERE id=?').bind(grade,klass,number,session.id).run();
  return reply({ok:true,studentProfile:{grade,class:klass,number}});
 }
 if(action==='marketing'){
  const session=await memberSession(request,env);
  if(!session)return fail('다시 로그인해 주세요.',401);
  if(!sessionCsrfValid(request,session))return fail('페이지를 새로고침한 후 다시 시도해 주세요.',403);
  if(typeof body.marketingEmail!=='boolean')return fail('요청을 확인해 주세요.');
  if(!session.email)return fail('이메일이 없는 계정이라 소식을 받을 수 없어요.');
  if(!await limit(env,'marketing:'+session.id,10))return fail('잠시 후 다시 시도해 주세요.',429);
  const agreed=body.marketingEmail;
  if((session.marketing_email===1)===agreed)return reply({ok:true,marketingEmail:agreed,marketingEmailAt:session.marketing_email_at??null});
  const now=Date.now();
  await env.DB.prepare('UPDATE members SET marketing_email=?,marketing_email_at=? WHERE id=?').bind(agreed?1:0,now,session.id).run();
  await defer(ctx,marketingMail(env,session.email,agreed,now));
  return reply({ok:true,marketingEmail:agreed,marketingEmailAt:now});
 }
 if(action==='student-verify'){
  const session=await memberSession(request,env);
  if(!session)return fail('로그인 후 학생 인증을 진행해 주세요.',401);
  if(!sessionCsrfValid(request,session))return fail('페이지를 새로고침한 후 다시 시도해 주세요.',403);
  if(isVerifiedStudent(session))return reply({ok:true,studentVerified:true});
  if(session.student_quiz_attempts>=5)return studentLocked();
  if(await studentIpBlocked(request,env))return studentLocked('이 네트워크에서는 학생 인증을 할 수 없어요.');
  let answers;try{answers=JSON.parse(env.STUDENT_QUIZ_ANSWERS);}catch{return fail('학생 인증을 준비 중이에요. 잠시 후 다시 시도해 주세요.',503);}
  if(!Array.isArray(answers.mealOrder)||answers.mealOrder.length!==3||[...answers.mealOrder].sort().join(',')!=='1,2,3'||!['main','east','cheongsol'].includes(answers.building)||!Number.isInteger(answers.floor)||answers.floor<1||answers.floor>5)return fail('학생 인증을 준비 중이에요.',503);
  if(!Array.isArray(body.mealOrder)||body.mealOrder.length!==3||[...body.mealOrder].sort().join(',')!=='1,2,3'||!body.mealOrder.every(Number.isInteger)||!['main','east','cheongsol'].includes(body.building)||!Number.isInteger(body.floor)||body.floor<1||body.floor>5)return fail('두 문제의 답을 모두 선택해 주세요.');
  if(!await limit(env,'student-ip:'+ip,60,3600000))return fail('인증 요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  const correct=equal(JSON.stringify(body.mealOrder),JSON.stringify(answers.mealOrder))&&body.building===answers.building&&body.floor===answers.floor;
  const now=Date.now();
  const attempt=env.DB.prepare('UPDATE members SET student_quiz_attempts=student_quiz_attempts+1,student_verified_at=CASE WHEN ? THEN ? ELSE student_verified_at END WHERE id=? AND email_verified=1 AND student_quiz_attempts<5 AND student_verified_at IS NULL RETURNING student_quiz_attempts').bind(correct?1:0,now,session.id);
  let result;
  if(correct)result=await attempt.first();
  else{
   // Only the transaction that records the fifth failed attempt may block this IP.
   const block=env.DB.prepare('INSERT OR IGNORE INTO student_quiz_ip_blocks (ip_hash,blocked_at,member_id) SELECT ?,?,id FROM members WHERE id=? AND email_verified=1 AND student_quiz_attempts=4 AND student_verified_at IS NULL').bind(studentIpKey(request),now,session.id);
   const [,updated]=await env.DB.batch([block,attempt]);
   result=updated.results[0];
  }
  if(!result){const current=await env.DB.prepare('SELECT student_verified_at FROM members WHERE id=?').bind(session.id).first();if(isVerifiedStudent(current))return reply({ok:true,studentVerified:true});return studentLocked();}
  if(!correct){if(result.student_quiz_attempts===5)return studentLocked('학생 인증 기회를 모두 사용했어요. 이 네트워크에서는 추가 인증과 회원가입을 할 수 없어요.');return fail('정답이 일치하지 않아요. 두 문제의 답을 다시 확인해 주세요.');}
  return reply({ok:true,studentVerified:true});
 }
 if(action==='signup'&&await studentIpBlocked(request,env))return reply({ok:false,error:'현재 네트워크에서는 회원가입을 할 수 없어요. 문의: support@ygmhelper.xyz',code:'STUDENT_VERIFICATION_LOCKED'},403);
 if(!await limit(env,'ip:'+ip,20))return fail('요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
 if(action!=='logout'&&env.PASSWORD_AUTH_AVAILABLE==='false')return fail('회원 기능을 점검 중이에요. 잠시 후 다시 이용해 주세요.',503);
 if(action==='logout'||action==='delete') {
  const session=await memberSession(request,env);if(!session||!equal(request.headers.get('X-CSRF-Token'),session.csrf))return fail('다시 로그인해 주세요.',403);
  if(action==='delete'){
   if(!validPassword(body.password))return fail('비밀번호를 입력해 주세요.',400,'password');
   const row=await env.DB.prepare('SELECT password_hash,salt FROM members WHERE id=?').bind(session.id).first();
   if(!equal(await passwordHash(body.password,row.salt),row.password_hash))return fail('비밀번호가 일치하지 않아요.',403,'password');
   await deleteMember(env,ratingDB,session.id);
  }else await env.DB.prepare('DELETE FROM member_sessions WHERE token_hash=?').bind(session.token_hash).run();
  return reply({ok:true},200,{'Set-Cookie':cookie('')});
 }
 if(action==='verify-code'){
  const checked=await checkCode(request,env,body.code);
  return checked.error||reply({ok:true,codeVerified:true});
 }
 if(action==='resend-code'){
  const pending=await pendingVerification(request,env);
  if(!pending)return reply({ok:false,error:'가입한 브라우저에서 다시 시도하거나, 이메일로 새 코드를 요청해 주세요.',code:'NO_PENDING_SIGNUP'},404);
  const wait=pending.issued_at+60000-Date.now();
  if(wait>0)return reply({ok:false,error:`${Math.ceil(wait/1000)}초 뒤에 다시 받을 수 있어요.`,code:'RESEND_WAIT',resendAt:pending.issued_at+60000},429);
  if(!await limit(env,'mail-ip:'+ip,5)||!await limit(env,'mail-email:'+pending.email,3))return fail('메일 요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  const browser=readCookie(request,'__Host-ygm_verify');
  try{await authMail(env,{id:pending.member_id,email:pending.email,browserHash:digest(browser)},'verify');}catch{return fail('메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요.',503);}
  return reply({ok:true,sent:true,resendAt:Date.now()+60000},200,{'Set-Cookie':verificationCookie(browser)});
 }
 if(action==='verify'&&body.code!==undefined){
  // Check the password first so an invalid password does not use up a code attempt.
  if(!validNewPassword(body.password))return fail('비밀번호를 10~64자로 입력해 주세요.',400,'password');
  const checked=await checkCode(request,env,body.code);
  if(checked.error)return checked.error;
  const salt=random(),hash=await passwordHash(body.password,salt);
  const row=await env.DB.prepare("UPDATE members SET email_verified=1,password_hash=?,salt=? WHERE email_verified=0 AND id=(SELECT member_id FROM auth_tokens WHERE token_hash=? AND kind='verify' AND expires_at>?) RETURNING id,username").bind(hash,salt,checked.pending.token_hash,Date.now()).first();
  if(!row)return codeExpired();
  await env.DB.prepare("DELETE FROM auth_tokens WHERE member_id=? AND kind='verify'").bind(row.id).run();
  const response=await createSession(request,env,row,false,{verified:true,autoLogin:true});
  response.headers.append('Set-Cookie',verificationCookie(''));
  return response;
 }
 if(action==='verify'){
  // Links sent before the switch to codes stay valid until they expire.
  if(!validToken(body.token))return fail('인증 링크가 올바르지 않아요.');
  if(!validNewPassword(body.password))return fail('비밀번호를 10~64자로 입력해 주세요.',400,'password');
  const tokenHash=digest(body.token);
  const invalidLink=()=>fail('만료되었거나 이미 사용한 인증 링크예요. 다시 인증 메일을 요청해 주세요.');
  const proof=await env.DB.prepare("SELECT browser_hash FROM auth_tokens WHERE token_hash=? AND kind='verify' AND expires_at>?").bind(tokenHash,Date.now()).first();
  if(!proof)return invalidLink();
  const salt=random(),hash=await passwordHash(body.password,salt);
  // Recheck the token in the same statement that activates the account and sets its password.
  const row=await env.DB.prepare("UPDATE members SET email_verified=1,password_hash=?,salt=? WHERE email_verified=0 AND id=(SELECT member_id FROM auth_tokens WHERE token_hash=? AND kind='verify' AND expires_at>?) RETURNING id,username").bind(hash,salt,tokenHash,Date.now()).first();
  if(!row)return invalidLink();
  await env.DB.prepare("DELETE FROM auth_tokens WHERE member_id=? AND kind='verify'").bind(row.id).run();
  const browser=readCookie(request,'__Host-ygm_verify');
  if(validToken(browser)&&proof?.browser_hash&&equal(digest(browser),proof.browser_hash)){
   const response=await createSession(request,env,row,false,{verified:true,autoLogin:true});response.headers.append('Set-Cookie',verificationCookie(''));return response;
  }
  return reply({ok:true,verified:true,autoLogin:false},200,{'Set-Cookie':verificationCookie('')});
 }
 if(action==='reset'){
  if(!validToken(body.token))return fail('재설정 링크가 올바르지 않아요.');
  if(!validNewPassword(body.password))return fail('비밀번호를 10자 이상 입력해 주세요.',400,'password');
  const now=Date.now(),row=await env.DB.prepare("DELETE FROM auth_tokens WHERE token_hash=? AND kind='reset' AND expires_at>? RETURNING member_id").bind(digest(body.token),now).first();
  if(!row)return fail('만료되었거나 이미 사용한 링크예요. 다시 비밀번호 찾기를 진행해 주세요.');
  const salt=random(),hash=await passwordHash(body.password,salt);
  const member=await env.DB.prepare('SELECT email FROM members WHERE id=?').bind(row.member_id).first();
  await env.DB.batch([env.DB.prepare('UPDATE members SET password_hash=?,salt=? WHERE id=? AND email_verified=1').bind(hash,salt,row.member_id),env.DB.prepare('DELETE FROM member_sessions WHERE member_id=?').bind(row.member_id),env.DB.prepare('DELETE FROM auth_tokens WHERE member_id=?').bind(row.member_id)]);
  if(member?.email&&env.EMAIL?.send)await defer(ctx,env.EMAIL.send({from:{email:'noreply@ygmhelper.xyz',name:'YGMhelper'},to:member.email,replyTo:'support@ygmhelper.xyz',subject:'YGMhelper 비밀번호 변경 알림',...renderAuthEmail('changed',(env.AUTH_ORIGIN||'https://ygmhelper.xyz')+'/forgot')}).catch(()=>console.error(JSON.stringify({event:'auth_notification_error'}))));
  return reply({ok:true,reset:true},200,{'Set-Cookie':cookie('')});
 }
 if(action==='forgot'||action==='resend'){
  const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(!validEmail(email))return fail('이메일 주소를 확인해 주세요.',400,'email');
  if(!await limit(env,'mail-ip:'+ip,5))return fail('메일 요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  if(!await verifyBot(body,request,env,action))return fail('로봇 확인을 다시 진행해 주세요.',403);
  if(!await limit(env,'mail-email:'+email,3))return fail('메일 요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  if(!env.EMAIL?.send)return fail('메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.',503);
  const current=readCookie(request,'__Host-ygm_verify'),browser=validToken(current)?current:random();
  const task=(async()=>{const row=await env.DB.prepare('SELECT id,email,email_verified FROM members WHERE email=?').bind(email).first();if(row&&(action==='forgot'?row.email_verified===1:row.email_verified===0))await authMail(env,{...row,browserHash:action==='resend'?digest(browser):null},action==='forgot'?'reset':'verify');})();
  await defer(ctx,task);return reply({ok:true,sent:true},200,action==='resend'?{'Set-Cookie':verificationCookie(browser)}:{});
 }
 const username=typeof body.username==='string'?body.username.trim().toLowerCase():'';
 if(!/^[a-z0-9_]{4,24}$/.test(username))return fail('아이디는 영문, 숫자, 밑줄 4~24자로 입력해 주세요.',400,'username');
 if(action==='login'&&!validPassword(body.password))return fail('비밀번호를 입력해 주세요.',400,'password');
 const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
 if(action==='signup'&&!validEmail(email))return fail('이메일 주소를 확인해 주세요.',400,'email');
 if(action==='signup'&&!await limit(env,'signup:'+ip,5))return fail('요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
 if(!await verifyBot(body,request,env,action))return fail('로봇 확인을 다시 진행해 주세요.',403);
 // Per account and network, so guesses from one place cannot lock the owner out from another; the wider cap
 // still bounds guessing spread over many networks.
 if(action==='login'&&(!await limit(env,'account:'+username+':'+ip,10)||!await limit(env,'account:'+username,100)))return fail('잠시 후 다시 시도해 주세요.',429);
 let row;
 if(action==='signup'){
  if(env.REGISTRATION_OPEN!=='true')return fail('회원가입을 준비 중이에요.',503);
  if(body.age14!==true||body.terms!==true||body.privacy!==true||body.betaReset!==true||body.consentVersion!==consentVersion)return fail('필수 동의 항목을 확인해 주세요.');
  if(body.marketing!==undefined&&typeof body.marketing!=='boolean')return fail('요청을 확인해 주세요.');
  const marketingAt=body.marketing===true?Date.now():null;
  if(!env.EMAIL?.send)return fail('메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.',503);
  if(!await limit(env,'mail-email:'+email,3))return fail('요청이 많아요. 잠시 후 다시 시도해 주세요.',429);
  const existing=await env.DB.prepare('SELECT id FROM members WHERE username=? OR email=?').bind(username,email).first();if(existing)return fail('이미 사용 중인 아이디 또는 이메일이에요. 미인증 계정은 인증 메일을 다시 요청해 주세요.',409);
  const id=crypto.randomUUID();
  const inserted=await env.DB.prepare("INSERT OR IGNORE INTO members (id,username,email,email_verified,password_hash,salt,consent_version,created_at,marketing_email,marketing_email_at) VALUES (?,?,?,0,'','',?,?,?,?)").bind(id,username,email,consentVersion,Date.now(),marketingAt?1:0,marketingAt).run();
  if(!inserted.meta.changes)return fail('이미 사용 중인 아이디 또는 이메일이에요.',409);
  const browser=random();
  try{await authMail(env,{id,email,browserHash:digest(browser),marketingAt},'verify');}catch{await env.DB.prepare('DELETE FROM auth_tokens WHERE member_id=?').bind(id).run();await env.DB.prepare('DELETE FROM members WHERE id=?').bind(id).run();return fail('인증 메일을 보내지 못했어요. 잠시 후 다시 가입해 주세요.',503);}
  return reply({ok:true,verificationRequired:true},200,{'Set-Cookie':verificationCookie(browser)});
 }
 row=await env.DB.prepare('SELECT id,username,password_hash,salt,email_verified FROM members WHERE username=?').bind(username).first();
 const hash=await passwordHash(body.password,row?.salt||'0'.repeat(64));
 if(!row||!equal(hash,row.password_hash))return fail('아이디 또는 비밀번호가 일치하지 않아요.',401);
 if(row.email_verified!==1)return reply({ok:false,error:'이메일 인증을 완료해 주세요.',code:'EMAIL_UNVERIFIED'},403);
 return createSession(request,env,row,body.remember===true);
}
// Everything a member leaves behind goes at once: ratings, links to other services, sign-ins and the account.
export async function deleteMember(env,ratingDB,id) {
 if(ratingDB)await ratingDB.prepare('DELETE FROM meal_ratings WHERE voter_key=?').bind(memberRatingKey(id)).run();
 await env.DB.batch([env.DB.prepare('DELETE FROM auth_tokens WHERE member_id=?').bind(id),env.DB.prepare('DELETE FROM member_sessions WHERE member_id=?').bind(id),env.DB.prepare('DELETE FROM member_identities WHERE member_id=?').bind(id),env.DB.prepare('DELETE FROM oauth_flows WHERE data LIKE ?').bind(`%"member":"${id}"%`),env.DB.prepare('DELETE FROM members WHERE id=?').bind(id)]);
 sessionsByDb.get(env.DB)?.clear();
}
export async function createSession(request,env,row,persistent=false,extra={}) {
 const token=random(),csrf=random(),now=Date.now();
 const old=readCookie(request,cookieName);
 await env.DB.batch([
  env.DB.prepare('DELETE FROM member_sessions WHERE expires_at<=? OR (persistent=0 AND last_seen<=?)').bind(now,now-7200000),
  env.DB.prepare('DELETE FROM auth_attempts WHERE expires_at<=?').bind(now),
  env.DB.prepare('DELETE FROM member_sessions WHERE token_hash=?').bind(validToken(old)?digest(old):''),
  env.DB.prepare('INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen,persistent) VALUES (?,?,?,?,?,?)').bind(digest(token),row.id,csrf,now+(persistent?2592000000:86400000),now,persistent?1:0)
 ]);
 return reply({ok:true,user:{username:row.username},csrf,...extra},200,{'Set-Cookie':cookie(token,persistent)});
}
