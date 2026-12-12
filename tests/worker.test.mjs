import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import iconv from 'iconv-lite';
import {createHash} from 'node:crypto';
import worker from '../src/worker.js';
import {dateParam, kstToday, baseMonday} from '../public/js/common.js';
import {readBounded, SECURITY_HEADERS} from '../src/http.js';

const schema=await fs.readFile(new URL('../migrations/0001_meal_ratings.sql',import.meta.url),'utf8');
const today=dateParam(kstToday());
const monday=dateParam(baseMonday());
const voter='abcdefab-cdef-4abc-8abc-abcdefabcdef';
const neis={mealServiceDietInfo:[{head:[{RESULT:{CODE:'INFO-000'}}]},{row:[{MMEAL_SC_CODE:'2',DDISH_NM:'밥 (5)<br/>우유 (2)',CAL_INFO:'800 Kcal'}]}]};
function limiter(limit){const counts=new Map();return {async limit({key}){const n=(counts.get(key)||0)+1;counts.set(key,n);return {success:n<=limit};}};}
function environment(t){
  const db=new DatabaseSync(':memory:');db.exec(schema);db.exec(schema); // Existing production baseline must be safe.
  t.after(()=>db.close());
  return {sqlite:db,NEIS_API_KEY:'test-placeholder',RATING_IP_LIMITER:limiter(120),RATING_VOTER_LIMITER:limiter(5),
    DB:{prepare(sql){return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)};},async first(){return db.prepare(sql).get(...args)||null;},async run(){return db.prepare(sql).run(...args);}};}};}},
    ASSETS:{async fetch(){return new Response('not found',{status:404});}}};
}
const authSchema=(await Promise.all(['0001_members.sql','0002_email_auth.sql','0003_session_preferences.sql','0004_student_verification.sql','0005_student_quiz_limits.sql','0006_admin.sql','0007_marketing_consent.sql','0008_student_profile.sql'].map(name=>fs.readFile(new URL('../auth-migrations/'+name,import.meta.url),'utf8')))).join('\n');
const sessionToken='a'.repeat(64),csrf='c'.repeat(64);
function ratingEnvironment(t){
 const env=environment(t);env.sqlite.exec(authSchema);
 env.sqlite.prepare('INSERT INTO members (id,username,password_hash,salt,consent_version,created_at,email,email_verified) VALUES (?,?,?,?,?,?,?,?)').run('member-1','student','unused','unused','test',Date.now(),'student@example.com',1);
 for(const token of [sessionToken,'b'.repeat(64)])env.sqlite.prepare('INSERT INTO member_sessions (token_hash,member_id,csrf,expires_at,last_seen,persistent) VALUES (?,?,?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),'member-1',csrf,Date.now()+3600000,Date.now(),0);
 env.sqlite.prepare('UPDATE members SET student_verified_at=?').run(Date.now());
 return {...env,AUTH_DB:env.DB,MEMBERSHIP_ENABLED:'true'};
}
function request(route,body,headers={}){return new Request('https://ygmhelper.xyz'+route,body===undefined?{headers:{Cookie:'__Host-ygm_session='+sessionToken,...headers}}:{method:'POST',headers:{Cookie:'__Host-ygm_session='+sessionToken,'X-CSRF-Token':csrf,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...headers},body:JSON.stringify(body)});}
function vote(overrides={}){return {date:today,voterId:voter,rating:4,...overrides};}
function quiet(t){t.mock.method(console,'log',()=>{});t.mock.method(console,'warn',()=>{});t.mock.method(console,'error',()=>{});}
function mockMeal(t,payload=neis){t.mock.method(globalThis,'fetch',async()=>Response.json(payload));}
function comciData(){
  const matrix=()=>[null,...[1,2,3].map(()=>[null,...[1,2,3].map(()=>[null,...[1,2,3,4,5].map(()=>[2,1001,2002])])])];
  return {학급수:[0,2,2,3],가상학급수:[0,0,0,0],자료101:['','교사A','교사B'],자료102:['','국어','수학'],자료103:'fixture',자료104:matrix(),자료105:matrix()};
}
function mockComci(t,data){
  const calls=[];
  const html="./36179?991l sc_data('123_ Q성명(자료.자료101 자료.자료102[sb] '수정일: '+QnmsbChange(H시간표.자료103) 일일자료=Q자료(자료.자료104 원자료=Q자료(자료.자료105";
  const hex=Array.from({length:html.length},(_,i)=>(html.charCodeAt(i)^((100+i*13)&255)).toString(16).padStart(4,'0')).join('');
  const token='a1'.repeat(32);
  const wrapped=`<script>window.__HourRequestToken="${token}";</script>/* hour-obfuscated-v2 */(function(a,k){})([[0,"${hex}"]],100);`;
  t.mock.method(globalThis,'fetch',async (url,options)=>{if(new URL(String(url)).pathname==='/hub/SchoolSchedule')return Response.json({RESULT:{CODE:'INFO-200'}});calls.push(String(url));if(new URL(String(url)).pathname==='/st')return new Response(iconv.encode(wrapped,'euc-kr'));assert.equal(options.headers['X-Hour-Token'],token);assert.equal(options.cf.cacheTtl,0);return String(url).includes('991l')?Response.json({학교검색:[[0,'서울','용곡중학교',40807]]}):Response.json(data);});
  return calls;
}

test('all APIs reject impossible dates without calling upstream',async t=>{
  quiet(t);const env=environment(t);let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('unexpected');});
  for(const path of ['/api/meal?date=20260230','/api/timetable?date=20260010&grade=1&class=1','/api/meal-rating?date=20260230'])assert.equal((await worker.fetch(request(path),env)).status,400);
  assert.equal(calls,0);
});
test('meal JSON and security headers',async t=>{
  quiet(t);mockMeal(t);const r=await worker.fetch(request('/api/meal?date='+today),environment(t));
  assert.equal(r.status,200);assert.deepEqual((await r.json()).items,['밥 (5)','우유 (2)']);
  for(const [k,v]of Object.entries(SECURITY_HEADERS))assert.equal(r.headers.get(k),v);
  assert(r.headers.get('X-Request-Id'));
});
test('unknown paths are 404 and read APIs reject write methods',async t=>{
  quiet(t);const env=environment(t);
  assert.equal((await worker.fetch(request('/api/unknown'),env)).status,404);
  assert.equal((await worker.fetch(request('/missing.css'),env)).status,404);
  for(const path of ['/api/meal','/api/timetable']){
    const r=await worker.fetch(request(path,{}),env);assert.equal(r.status,405);assert.equal(r.headers.get('Allow'),'GET, HEAD');
  }
});
test('HTTPS and canonical redirects preserve method-compatible status and query',async t=>{
  quiet(t);const env=environment(t);
  const r=await worker.fetch(new Request('http://ygmhelper.xyz/api/meal?date='+today),env);
  assert.equal(r.status,308);assert.equal(r.headers.get('Location'),'https://ygmhelper.xyz/api/meal?date='+today);
  const www=await worker.fetch(new Request('https://www.ygmhelper.xyz/a?b=c'),env);assert.equal(www.headers.get('Location'),'https://ygmhelper.xyz/a?b=c');
});
test('rating identity comes from the member session regardless of supplied voter IDs',async t=>{
  quiet(t);mockMeal(t);const env=ratingEnvironment(t);
  assert.equal((await worker.fetch(request('/api/meal-rating?date='+today),env)).status,200);
  for(const [voterId,rating]of [[voter,4],[voter.toUpperCase(),2]])assert.equal((await worker.fetch(request('/api/meal-rating',vote({voterId,rating})),env)).status,200);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,1);
  const r=await worker.fetch(request('/api/meal-rating?date='+today,undefined,{'X-Meal-Voter':voter.toUpperCase()}),env);
  const body=await r.json();assert.equal(body.myRating,2);assert.equal(body.total,1);assert.equal(body.average,2);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({voterId:'forged-device',rating:5}),{Cookie:'__Host-ygm_session='+'b'.repeat(64)}),env)).status,200);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,1);
  assert.equal(env.sqlite.prepare('SELECT rating FROM meal_ratings').get().rating,5);
});

test('guests can read aggregates but cannot vote or obtain personal ratings',async t=>{
 quiet(t);mockMeal(t);const env=ratingEnvironment(t);
 await worker.fetch(request('/api/meal-rating',vote()),env);
 const r=await worker.fetch(request('/api/meal-rating?date='+today,undefined,{Cookie:'','X-Meal-Voter':voter}),env);
 assert.equal(r.status,200);const data=await r.json();assert.equal(data.total,1);assert.equal(data.myRating,null);assert.equal(data.canVote,false);assert.equal(data.requiresLogin,true);assert.equal(data.csrf,null);
 for(const cookie of ['', '__Host-ygm_session=invalid', '__Host-ygm_session='+'f'.repeat(64)])assert.equal((await worker.fetch(request('/api/meal-rating',vote(),{Cookie:cookie}),env)).status,401);
 assert.equal((await worker.fetch(request('/api/meal-rating',vote(),{'X-CSRF-Token':''}),env)).status,403);
 env.sqlite.exec('UPDATE member_sessions SET expires_at=0');
 assert.equal((await worker.fetch(request('/api/meal-rating',vote()),env)).status,401);
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,1);
});

test('unverified members can read ratings but only verified students can submit',async t=>{
 quiet(t);mockMeal(t);const env=ratingEnvironment(t);env.sqlite.exec('UPDATE members SET student_verified_at=NULL');
 const summary=await (await worker.fetch(request('/api/meal-rating?date='+today),env)).json();
 assert.equal(summary.requiresLogin,false);assert.equal(summary.requiresStudentVerification,true);assert.equal(summary.canVote,false);
 const denied=await worker.fetch(request('/api/meal-rating',vote()),env);assert.equal(denied.status,403);assert.equal((await denied.json()).code,'STUDENT_VERIFICATION_REQUIRED');
 assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,0);
 env.sqlite.prepare('UPDATE members SET student_verified_at=?').run(Date.now());
 assert.equal((await worker.fetch(request('/api/meal-rating',vote()),env)).status,200);
});
test('teacher timetable requires student verification and uses only live daily lessons for school 40807',async t=>{
 quiet(t);const env=ratingEnvironment(t),data=comciData();mockComci(t,data);
 const path='/api/teacher-timetable?date='+monday+'&teacher=1';
 assert.equal((await worker.fetch(request(path,undefined,{Cookie:''}),env)).status,401);
 env.sqlite.exec('UPDATE members SET student_verified_at=NULL');assert.equal((await worker.fetch(request(path),env)).status,403);
 env.sqlite.prepare('UPDATE members SET student_verified_at=?').run(Date.now());
 const r=await worker.fetch(request(path),env);assert.equal(r.status,200);const body=await r.json();assert.equal(body.schoolCode,40807);assert.equal(body.mode,'teacher');assert.equal(body.days.length,5);
 assert.equal(body.days[0].items[0].subject,'국어');assert.match(body.days[0].items[0].classLabel,/1-1/);assert.equal(body.days[0].items.length,1);
 assert.equal((await worker.fetch(request(path.replace('teacher=1','teacher=999')),env)).status,400);
 data.자료104[1][1][1]=[0];data.자료104[1][2][1]=[0];data.자료104[2][1][1]=[0];data.자료104[2][2][1]=[0];for(let n=1;n<=3;n++)data.자료104[3][n][1]=[0];mockComci(t,data);
 const empty=await (await worker.fetch(request(path),env)).json();assert.deepEqual(empty.days[0].items,[]);
});

test('full teacher names are filtered on the server until student verification, including weekly responses',async t=>{
 quiet(t);const env=ratingEnvironment(t),data=comciData();data.자료101=['','교사*','실명교'];mockComci(t,data);
 const month=Number(monday.slice(4,6));env.TEACHER_NAME_MAP=JSON.stringify({schoolCode:40807,year:Number(monday.slice(0,4))-(month<3?1:0),semester:month>=3&&month<=7?1:2,teachers:{1:{masked:'교사*',full:'교사명'}}});
 env.sqlite.exec('UPDATE members SET student_verified_at=NULL');
 const route='/api/timetable?date='+monday+'&grade=1&class=1&view=week';
 const masked=await (await worker.fetch(request(route),env)).json();
 assert.equal(masked.days[0].items[0].teacher,'교사*');assert.equal(masked.days[0].items[1].teacher,'실명*');assert(!JSON.stringify(masked).includes('교사명'));assert(!JSON.stringify(masked).includes('실명교'));
 env.sqlite.prepare('UPDATE members SET student_verified_at=?').run(Date.now());
 const full=await (await worker.fetch(request(route),env)).json();assert.equal(full.days[0].items[0].teacher,'교사명');assert.equal(full.days[0].items[1].teacher,'실명교');
});
test('future and missing meals cannot be rated',async t=>{
  quiet(t);const env=ratingEnvironment(t);mockMeal(t,{RESULT:{CODE:'INFO-200'}});
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({date:'20990101'})),env)).status,403);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote()),env)).status,422);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,0);
});
test('rating limits are enforced before writes',async t=>{
  quiet(t);mockMeal(t);const env=ratingEnvironment(t);
  for(let i=0;i<5;i++)assert.equal((await worker.fetch(request('/api/meal-rating',vote()),env)).status,200);
  const r=await worker.fetch(request('/api/meal-rating',vote()),env);assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'60');
  env.RATING_IP_LIMITER={async limit(){return {success:false};}};
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({voterId:'11111111-1111-4111-8111-111111111111'})),env)).status,429);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,1);
});
test('a null rating withdraws only the member\'s own vote and updates the aggregate',async t=>{
  quiet(t);mockMeal(t);const env=ratingEnvironment(t);
  env.sqlite.prepare("INSERT INTO meal_ratings (date, voter_key, rating) VALUES (?, 'other-voter', 3)").run(today);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({rating:5})),env)).status,200);
  const r=await worker.fetch(request('/api/meal-rating',vote({rating:null})),env);assert.equal(r.status,200);
  const body=await r.json();assert.equal(body.myRating,null);assert.equal(body.total,1);assert.equal(body.counts['5'],0);assert.equal(body.counts['3'],1);
  assert.equal(env.sqlite.prepare('SELECT COUNT(*) AS n FROM meal_ratings').get().n,1);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({rating:null,date:'20990101'})),env)).status,403);
});
test('oversized, invalid media, cross-origin and invalid rating requests',async t=>{
  quiet(t);const env=ratingEnvironment(t);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote({extra:'x'.repeat(3000)})),env)).status,413);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote(),{'Content-Type':'text/plain'}),env)).status,415);
  assert.equal((await worker.fetch(request('/api/meal-rating',vote(),{Origin:'https://example.com'}),env)).status,403);
  for(const rating of [0,6,'3',2.5])assert.equal((await worker.fetch(request('/api/meal-rating',vote({rating})),env)).status,400);
});
test('HEAD has no body; database exception stays private and logs no raw identifiers',async t=>{
  quiet(t);const env=ratingEnvironment(t);const errors=[];t.mock.method(console,'error',x=>errors.push(x));
  const h=await worker.fetch(new Request('https://ygmhelper.xyz/api/meal-rating?date='+today,{method:'HEAD'}),env);assert.equal(h.status,200);assert.equal(await h.text(),'');
  env.DB.prepare=()=>{throw Error('private SQL with '+voter);};
  const r=await worker.fetch(request('/api/meal-rating?date='+today+'&voter='+voter),env);
  assert.equal(r.status,500);assert(!JSON.stringify(await r.json()).includes('private SQL'));assert(!errors.join('').includes(voter));
});
test('bounded reader rejects declared and streamed oversize bodies',async()=>{
  await assert.rejects(()=>readBounded(new Response('x',{headers:{'Content-Length':'999'}}),4),e=>e.status===502);
  await assert.rejects(()=>readBounded(new Response('12345'),4,{request:true}),e=>e.status===413);
});
test('bounded reader stops a stalled response',async()=>{
  const stream=new ReadableStream({start(){},cancel(){}});
  await assert.rejects(()=>readBounded(new Response(stream),100,{timeoutMs:10}),e=>e.status===504);
});
test('Comcigan EUC-KR discovery and decoded lessons',async t=>{
  quiet(t);mockComci(t,comciData());const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1'),environment(t));
  assert.equal(r.status,200);const data=await r.json();assert.equal(data.school,'용곡중학교');assert.deepEqual(data.items.map(i=>i.subject),['국어','수학']);
});
test('configured school skips search, reuses a current-week snapshot and refreshes from upstream on demand',async t=>{
  quiet(t);const env={...environment(t),COMCIGAN_SCHOOL_CODE:'40807'}, data=comciData();
  const calls=mockComci(t,data);const route='/api/timetable?date='+monday+'&grade=1&class=1&view=week';
  const load=async suffix=>{const response=await worker.fetch(request(route+suffix),env);assert.equal(response.status,200);return response.json();};
  assert.equal((await load('')).days[0].items.length,2);
  assert.equal(calls.filter(url=>!new URL(url).pathname.endsWith('/st')).length,1);
  assert(!calls.some(url=>url.includes('991l')));
  data.자료104[1][1][1]=[0];
  assert.equal((await load('')).days[0].items.length,2);
  assert.equal(calls.filter(url=>!new URL(url).pathname.endsWith('/st')).length,1);
  assert.deepEqual((await load('&fresh=1')).days[0].items,[]);
  assert.equal(calls.filter(url=>!new URL(url).pathname.endsWith('/st')).length,2);
  assert.deepEqual((await load('')).days[0].items,[]);
});
test('malformed Comcigan lookup and excessive class/period counts reject',async t=>{
  quiet(t);const env=environment(t);
  for(const mutate of [d=>delete d.자료101,d=>d.학급수[1]=100000,d=>d.자료104[1][1][1][0]=100000]){
    const d=comciData();mutate(d);mockComci(t,d);
    const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1'),env);assert.equal(r.status,502);
  }
});

test('weekly timetable shares one snapshot and maps weekday and weekend selections',async t=>{
  quiet(t);const calls=mockComci(t,comciData());const env=environment(t);
  for(const offset of [0,1,5,6]){
    calls.length=0;const date=new Date(baseMonday());date.setUTCDate(date.getUTCDate()+offset);
    const r=await worker.fetch(request('/api/timetable?date='+dateParam(date)+'&grade=1&class=1&view=week'),env);
    assert.equal(r.status,200);const data=await r.json();
    assert.equal(data.days.length,5);assert.equal(data.weekStart,monday);
    assert.equal(data.days[0].date,monday);assert.equal(data.days[4].items.length,2);
    assert.equal(data.items.length,offset<5?2:0);
    assert.equal(calls.filter(url=>new URL(url).pathname!=='/st'&&!url.includes('991l')).length,1);
  }
});

test('rotated Comcigan endpoint is rediscovered once after invalid JSON',async t=>{
 quiet(t);let payloads=0,refreshes=0;
 const html="./36179?991l sc_data('123_ Q성명(자료.자료101 자료.자료102[sb] =H시간표.자료103 일일자료=Q자료(자료.자료104 원자료=Q자료(자료.자료105";
 t.mock.method(globalThis,'fetch',async url=>{
  const u=new URL(String(url));
  if(u.pathname==='/hub/SchoolSchedule')return Response.json({RESULT:{CODE:'INFO-200'}});
  if(u.pathname==='/st'){if(u.searchParams.has('refresh'))refreshes++;return new Response(iconv.encode(html,'euc-kr'));}
  if(u.search.includes('991l'))return Response.json({학교검색:[[0,'서울','용곡중학교',12345]]});
  payloads++;return payloads===1?new Response('expired endpoint'):Response.json(comciData());
 });
 const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1&view=week'),environment(t));
 assert.equal(r.status,200);assert.equal((await r.json()).days.length,5);assert.equal(payloads,2);assert.equal(refreshes,1);
});

test('empty daily days and lessons never inherit the original timetable',async t=>{
 quiet(t);const d=comciData();
 d.자료104[1][1][1]=[0];d.자료104[1][1][2]=[2,0,2002];delete d.자료104[1][1][3];
 mockComci(t,d);const env=environment(t);
 const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1&view=week'),env);
 const body=await r.json();assert.equal(r.status,200);
 assert.deepEqual(body.days[0].items,[]);assert.deepEqual(body.days[2].items,[]);
 assert.deepEqual(body.days[1].items.map(i=>i.period),[2]);
 assert.equal(body.days[3].items.length,2);
});

function neisPayload(service, rows) { return {[service]:[{head:[{RESULT:{CODE:'INFO-000'}}]},{row:rows}]}; }
function weekdayDate(offset) { const d=new Date(baseMonday()); d.setUTCDate(d.getUTCDate()+offset); return dateParam(d); }
test('exam week uses NEIS only with no teachers or changed markers',async t=>{
 quiet(t);const calls=[];const dates=Array.from({length:5},(_,i)=>weekdayDate(i));
 t.mock.method(globalThis,'fetch',async value=>{const u=new URL(String(value));calls.push(u);
  if(u.pathname==='/hub/SchoolSchedule')return Response.json(neisPayload('SchoolSchedule',dates.map(AA_YMD=>({AA_YMD,EVENT_NM:'2학기 기말시험',ONE_GRADE_EVENT_YN:'Y'}))));
  if(u.pathname==='/hub/misTimetable')return Response.json(neisPayload('misTimetable',dates.map(ALL_TI_YMD=>({ALL_TI_YMD,GRADE:'1',CLASS_NM:'1',PERIO:'1',ITRT_CNTNT:'국어'}))));
  throw Error('Comcigan must not be requested');
 });
 const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1&view=week'),environment(t));
 assert.equal(r.status,200);const b=await r.json();assert.equal(calls.length,2);
 assert.equal(calls[0].pathname,'/hub/SchoolSchedule');assert.equal(calls[0].searchParams.get('AA_TO_YMD'),weekdayDate(6));
 for(const d of b.days){assert.equal(d.source,'neis');assert.equal(d.items[0].subject,'국어');assert.equal(d.items[0].changed,false);assert.equal('teacher' in d.items[0],false);}
});
test('mixed week checks schedule first, ignores other grades, and preserves empty NEIS exam days',async t=>{
 quiet(t);mockComci(t,comciData());const comciFetch=globalThis.fetch;const paths=[];
 t.mock.method(globalThis,'fetch',async (value,options)=>{const u=new URL(String(value));paths.push(u.pathname);
  if(u.pathname==='/hub/SchoolSchedule')return Response.json(neisPayload('SchoolSchedule',[
   {AA_YMD:weekdayDate(1),EVENT_NM:'중간고사',ONE_GRADE_EVENT_YN:'Y'},
   {AA_YMD:weekdayDate(2),EVENT_NM:'기말시험',ONE_GRADE_EVENT_YN:'N',TW_GRADE_EVENT_YN:'Y'}]));
  if(u.pathname==='/hub/misTimetable')return Response.json({RESULT:{CODE:'INFO-200'}});
  return comciFetch(value,options);
 });
 const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1&view=week'),environment(t));assert.equal(r.status,200);const b=await r.json();
 assert.equal(paths[0],'/hub/SchoolSchedule');assert.equal(paths[1],'/hub/misTimetable');
 assert.equal(paths.filter(p=>p==='/hub/SchoolSchedule').length,1);
 assert.equal(b.days[1].source,'neis');assert.deepEqual(b.days[1].items,[]);
 assert.equal(b.days[2].source,'comcigan');assert.equal(b.days[2].items.length,2);
});
test('schedule failure is surfaced instead of silently using the wrong timetable',async t=>{
 quiet(t);const paths=[];t.mock.method(globalThis,'fetch',async value=>{paths.push(new URL(String(value)).pathname);return Response.json({RESULT:{CODE:'ERROR-290'}});});
 const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1&view=week'),environment(t));assert.equal(r.status,502);assert.deepEqual(paths,['/hub/SchoolSchedule']);
});

test('temporary names stay server-side and only match the correct school, term and masked teacher',async t=>{
 const {readTeacherNames,teacherDisplayName}=await import('../src/teacher-names.js');
 const secret=JSON.stringify({schoolCode:40807,year:2026,semester:2,teachers:{1:{masked:'교사*',full:'교사명'}}});
 const names=readTeacherNames(secret,'20261104',40807);
 assert.equal(teacherDisplayName('교사*',1,names),'교사명');
 assert.equal(teacherDisplayName('다른*',1,names),'다른*');
 assert.equal(teacherDisplayName('교사*',2,names),'교사*');
 assert.equal(readTeacherNames(secret,'20270302',40807),null);
 assert.equal(readTeacherNames(secret,'20261104',123),null);
 assert.equal(readTeacherNames('invalid','20261104',40807),null);
 assert.equal(teacherDisplayName('교사*',1,{1:{masked:'교사*',full:'엉뚱함'}}),'교사*');
});
test('Comcigan POST layout recovers from a stale GET endpoint and reads randomized fields',async t=>{
  quiet(t);const {POST_LAYOUT_PAGE,POST_LAYOUT_TOKEN}=await import('./comcigan-post.fixture.mjs');
  const old=comciData(),data={학급수:old.학급수,가상학급수:old.가상학급수,PRO727:old.자료101,MYH433:old.자료102,XMM890:'2026-12-02 14:06:14',KLQ315:old.자료104,WCN531:old.자료105};
  const posts=[];
  t.mock.method(globalThis,'fetch',async (url,options={})=>{
    const u=new URL(String(url));
    if(u.pathname==='/hub/SchoolSchedule')return Response.json({RESULT:{CODE:'INFO-200'}});
    if(u.pathname==='/st')return new Response(iconv.encode(POST_LAYOUT_PAGE,'euc-kr'));
    if(options.method!=='POST')return new Response('Not Found',{status:404});
    assert.equal(u.pathname,'/542529');assert.equal(u.search,'');assert.equal(options.headers['X-Hour-Token'],POST_LAYOUT_TOKEN);
    assert.equal(options.headers['Content-Type'],'text/plain;charset=UTF-8');
    const body=String(options.body);posts.push(body);
    if(atob(decodeURIComponent(body)).startsWith('52857l')){
      assert.equal(atob(decodeURIComponent(body)),'52857l'+encodeURIComponent('용곡중학교')+'_7105');
      return new Response(JSON.stringify({학교검색:[[11144,'서울','용곡중학교',0,40807]]}));
    }
    assert.match(atob(body),/^75018_40807_0_[12]_7105$/);
    return new Response(JSON.stringify(data));
  });
  const r=await worker.fetch(request('/api/timetable?date='+monday+'&grade=1&class=1'),environment(t));
  assert.equal(r.status,200);const result=await r.json();
  assert.deepEqual(result.items.map(i=>i.subject),['국어','수학']);assert.equal(result.updatedAt,'2026-12-02 14:06:14');
  assert.ok(posts.some(body=>/^75018_/.test(atob(decodeURIComponent(body)))));
});
test('NEIS retries a transient failure once, then serves the last good answer before failing',async t=>{
  quiet(t);const store=new Map();
  globalThis.caches={default:{put:async(key,response)=>{store.set(String(key),await response.text());},match:async key=>store.has(String(key))?new Response(store.get(String(key))):undefined}};
  t.after(()=>{delete globalThis.caches;});
  const env=environment(t);let mode='ok',calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    calls++;assert.equal(new URL(String(url)).pathname,'/hub/mealServiceDietInfo');
    if(mode==='flaky'&&calls===1)throw Object.assign(new Error('slow'),{name:'TimeoutError'});
    if(mode==='down')throw Object.assign(new Error('slow'),{name:'TimeoutError'});
    if(mode==='badkey')return Response.json({RESULT:{CODE:'ERROR-290'}});
    if(mode==='slowbody')return new Response(new ReadableStream({start(c){c.error(Object.assign(new Error('aborted while reading'),{name:'TimeoutError'}));}}));
    return Response.json(neis);
  });
  const meal=async()=>worker.fetch(request('/api/meal?date='+today),env);
  assert.equal((await meal()).status,200);assert.equal(calls,1);assert.equal(store.size,1);
  assert.ok(![...store.keys()][0].includes('KEY='),'the API key must not be part of the cache key');
  mode='flaky';calls=0;assert.equal((await meal()).status,200);assert.equal(calls,2);
  mode='down';calls=0;const fallback=await meal();assert.equal(fallback.status,200);assert.equal(calls,2);
  assert.deepEqual((await fallback.json()).items,['밥 (5)','우유 (2)']);
  // A body cut off by the timeout is retried and falls back instead of becoming a 500.
  mode='slowbody';calls=0;assert.equal((await meal()).status,200);assert.equal(calls,2);
  store.clear();calls=0;assert.equal((await meal()).status,504);assert.equal(calls,2);
  mode='badkey';calls=0;assert.equal((await meal()).status,502);assert.equal(calls,1);
});
test('rooms are sent only to verified students',async t=>{
 quiet(t);const env=ratingEnvironment(t),data=comciData();
 data.자료245=[null,...[1,2,3].map(()=>[null,...[1,2,3].map(()=>[null,...[1,2,3,4,5].map(()=>['','1_과학실','2_음악실'])])])];mockComci(t,data);
 const route='/api/timetable?date='+monday+'&grade=1&class=1&view=week';
 const verified=await (await worker.fetch(request(route),env)).json();assert.equal(verified.days[0].items[0].location,'과학실');
 env.sqlite.exec('UPDATE members SET student_verified_at=NULL');
 const member=await (await worker.fetch(request(route,undefined,{'Cache-Control':'no-cache'}),env)).json();
 assert(member.days[0].items.length>0);assert(member.days[0].items.every(item=>!item.location));assert(!JSON.stringify(member).includes('과학실'));
});
test('on a Saturday the coming week is Comcigan week 0 and the past week is not served from Comcigan',async t=>{
 quiet(t);t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-05T03:00:00Z')});
 const env=ratingEnvironment(t),calls=mockComci(t,comciData());
 const weekOf=url=>{const query=String(url).split('?')[1];if(!query)return null;try{return atob(decodeURIComponent(query)).match(/_0_(\d+)/)?.[1]??null;}catch{return null;}};
 const next=await worker.fetch(request('/api/timetable?date=20261207&grade=1&class=1&view=week'),env);const body=await next.json();
 assert.equal(next.status,200);assert.equal(body.days[0].date,'20261207');
 assert.deepEqual([...new Set(calls.map(weekOf).filter(Boolean))],['1'],'Comcigan is asked for its current week');
 calls.length=0;
 const past=await worker.fetch(request('/api/timetable?date=20261204&grade=1&class=1&view=week'),env);
 assert(past.status>=400||!(await past.json()).days?.some(day=>day.items?.length),'the week that already ended is not filled from Comcigan');
 assert.equal(calls.map(weekOf).filter(Boolean).length,0);
});
function fakeKv(){const data=new Map(),puts=[];return {data,puts,async getWithMetadata(key,{type}={}){const hit=data.get(key);if(!hit)return {value:null,metadata:null};return {value:type==='json'?JSON.parse(hit.text):hit.text,metadata:hit.metadata};},async put(key,text,{metadata}={}){puts.push(key);data.set(key,{text,metadata});}};}
test('one stored copy answers without Comcigan or NEIS, is rewritten only on change, and old copies are refreshed or used as a last resort',async t=>{
 quiet(t);const kv=fakeKv(),env={...ratingEnvironment(t),COMCIGAN_SCHOOL_CODE:'40807',TIMETABLE_CACHE:kv},data=comciData();
 const waits=[];const ctx={waitUntil:p=>waits.push(p)};
 let calls=mockComci(t,data);
 await worker.scheduled({scheduledTime:Date.UTC(2026,11,11,0,1)},env,ctx);await Promise.all(waits);
 assert.deepEqual([...kv.data.keys()],['timetable:v1']);
 const stored=JSON.parse(kv.data.get('timetable:v1').text);
 assert.deepEqual(Object.keys(stored['comcigan-40807']).sort(),[monday,weekdayDate(7)]);assert.deepEqual(Object.keys(stored.exams).sort(),[monday,weekdayDate(7)]);
 await worker.scheduled({scheduledTime:Date.UTC(2026,11,11,0,2)},env,ctx);await Promise.all(waits);
 assert.equal(kv.puts.length,1,'unchanged data is not written again');
 t.mock.method(globalThis,'fetch',async()=>{throw Error('no upstream on the request path');});
 const route='/api/timetable?date='+monday+'&grade=1&class=1&view=week';
 const r=await worker.fetch(request(route),env,ctx);assert.equal(r.status,200);const body=await r.json();
 assert.equal(body.days[0].items[0].subject,'국어');assert.equal(body.days[0].items[0].teacher,'교사A');
 assert.equal((await worker.fetch(request('/api/teacher-timetable?date='+monday+'&teacher=1'),env,ctx)).status,200);
 // A copy the cron stopped checking is replaced from upstream; if upstream is down it still answers.
 const aged=()=>{const kv2=fakeKv(),value=JSON.parse(kv.data.get('timetable:v1').text);for(const weeks of Object.values(value))for(const piece of Object.values(weeks))piece.at=Date.now()-3*3600000;kv2.data.set('timetable:v1',{text:JSON.stringify(value),metadata:{writtenAt:Date.now()-3*3600000}});return {...env,TIMETABLE_CACHE:kv2};};
 const down=await worker.fetch(request(route),aged(),ctx);assert.equal(down.status,200);assert.equal((await down.json()).days[0].items.length,2);
 data.자료104[1][1][1]=[0];calls=mockComci(t,data);
 const third=aged();const live=await (await worker.fetch(request(route),third,ctx)).json();await Promise.all(waits);
 assert.deepEqual(live.days[0].items,[]);assert(calls.length>0);
 assert.equal(JSON.parse(third.TIMETABLE_CACHE.data.get('timetable:v1').text)['comcigan-40807'][monday].data.dailyTimetable[1][1][1][0],0);
});
test('only "keep me signed in" sessions are told they may keep the weekly timetable on the device',async t=>{
 quiet(t);const env=ratingEnvironment(t);mockComci(t,comciData());
 const route='/api/timetable?date='+monday+'&grade=1&class=1&view=week';
 assert.equal((await (await worker.fetch(request(route),env)).json()).keep,undefined);
 env.sqlite.exec('UPDATE member_sessions SET persistent=1');
 assert.equal((await (await worker.fetch(request(route),env)).json()).keep,true);
 assert.equal((await (await worker.fetch(request('/api/teacher-timetable?date='+monday+'&teacher=1'),env)).json()).keep,true);
});
test('live checks share one Comcigan request per window, update the stored copy when it changed, and report their age',async t=>{
 quiet(t);const kv=fakeKv(),env={...ratingEnvironment(t),COMCIGAN_SCHOOL_CODE:'40807',TIMETABLE_CACHE:kv},data=comciData();
 const waits=[];const ctx={waitUntil:p=>waits.push(p)};
 mockComci(t,data);await worker.scheduled({scheduledTime:Date.UTC(2026,11,11,0,1)},env,ctx);await Promise.all(waits);
 const route='/api/timetable?date='+weekdayDate(7)+'&grade=1&class=1&view=week';
 const stored=await (await worker.fetch(request(route),env,ctx)).json();assert(stored.checkedAgo>=0&&stored.checkedAgo<5000);
 data.자료104[1][1][1]=[0];const calls=mockComci(t,data);
 const [a,b]=await Promise.all([1,2].map(async()=>(await worker.fetch(request(route+'&check=1'),env,ctx)).json()));await Promise.all(waits);
 assert.equal(calls.filter(url=>!new URL(url).pathname.endsWith('/st')).length,1,'one upstream request for both checks');
 assert.deepEqual(a.days[0].items,[]);assert.deepEqual(b.days[0].items,[]);assert(a.checkedAgo<5000);
 assert.equal(JSON.parse(kv.data.get('timetable:v1').text)['comcigan-40807'][weekdayDate(7)].data.dailyTimetable[1][1][1][0],0);
 await worker.fetch(request(route+'&check=1'),env,ctx);
 assert.equal(calls.filter(url=>!new URL(url).pathname.endsWith('/st')).length,1,'a check inside the window reuses the result');
});
