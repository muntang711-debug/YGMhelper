import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import * as helpers from '../public/js/common.js';

const html=await fs.readFile(new URL('../public/index.html',import.meta.url),'utf8');
const {outputFiles:[bundle]} = await build({
  entryPoints:[fileURLToPath(new URL('../public/js/app.js',import.meta.url))],
  bundle:true, write:false, format:'iife', target:'es2022'
});
const script = bundle.text;
const fixtureRange=()=>helpers.selectableRange(helpers.civilDate(2026,10,5));
const flush=()=>new Promise(resolve=>setTimeout(resolve,20));
async function boot(t,fetchImpl,{deniedStorage=false,savedClass='1',width=1024,today='2026-11-05T03:00:00Z',stored={}}={}){
  t.mock.timers.enable({apis:['Date'],now:new Date(today)});
  const dom=new JSDOM(html,{url:'https://ygmhelper.xyz/',runScripts:'outside-only',pretendToBeVisual:true});
  t.after(()=>dom.window.close());const w=dom.window;
  w.Date=Date;
  Object.defineProperty(w,'innerWidth',{value:width,configurable:true});
  w.matchMedia=query=>({matches:query.includes('prefers-reduced-motion'),addEventListener(){}});
  const calls=[];
  w.fetch=async(url,options={})=>{calls.push({url:String(url),options});return fetchImpl?fetchImpl(String(url),options):defaultResponse(String(url));};
  if(deniedStorage)Object.defineProperty(w,'localStorage',{get(){throw Error('SecurityError');}});
  else {w.localStorage.setItem('ygmhelper-class',savedClass);for(const [key,value] of Object.entries(stored))w.localStorage.setItem(key,value);}
  w.eval(script);await flush();return {w,document:w.document,calls};
}
function defaultResponse(url){
  if(url.startsWith('/api/meal-rating'))return Response.json({ok:true,total:0,counts:{},myRating:null,average:null,canVote:true,csrf:"fixture-csrf"});
  if(url.startsWith('/api/meal?'))return Response.json({ok:true,date:new URL(url,'https://test').searchParams.get('date'),items:['비타민C100음료 (12)','우유 (선택)'],calories:'100 Kcal'});
  const days=Array.from({length:5},(_,i)=>{const d=new Date(fixtureRange().minDate);d.setUTCDate(d.getUTCDate()+i);return {date:helpers.dateParam(d),items:[{period:1,subject:'국어',teacher:'교사*'}]};});
  return Response.json({ok:true,classes:[1,2],items:days[0].items,days,available:true});
}
function clickDate(document,param){document.querySelector('.date-trigger').click();let button=document.querySelector(`[data-date="${param}"]:not(:disabled)`);if(!button){document.querySelector('[data-cal-nav="1"]').click();button=document.querySelector(`[data-date="${param}"]:not(:disabled)`);}assert(button,'selectable date exists');button.click();}

test('blocked storage still renders data and submits session CSRF without an anonymous identity',async t=>{
  const {document,calls}=await boot(t,null,{deniedStorage:true});
  assert.equal(document.querySelector('.meal-name').textContent,'비타민C100음료');
  assert.equal(document.querySelector('.meal-allergen-button').textContent,'12');
  assert.equal(calls.find(c=>c.url.startsWith('/api/meal-rating')).options.headers['X-Meal-Voter'],undefined);
  document.querySelector('.meal-rating-option').click();await flush();
  const post=calls.find(c=>c.options.method==='POST');assert.equal(JSON.parse(post.options.body).voterId,undefined);assert.equal(post.options.headers['X-CSRF-Token'],'fixture-csrf');
});
test('tapping the selected meal rating again withdraws it',async t=>{
  const {document,calls}=await boot(t,url=>url.startsWith('/api/meal-rating')?Response.json({ok:true,total:1,counts:{5:1},average:5,myRating:5,canVote:true,csrf:'fixture-csrf'}):defaultResponse(url));
  const selected=document.querySelector('.meal-rating-option[data-rating="5"]');assert.equal(selected.getAttribute('aria-pressed'),'true');
  selected.click();await flush();
  assert.equal(JSON.parse(calls.find(c=>c.options.method==='POST').options.body).rating,null);
});
test('empty invalid-class response does not loop',async t=>{
  const {calls,document}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,classes:[],items:[],invalidClass:true}):defaultResponse(url),{savedClass:'99'});
  assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,1);
  assert.match(document.querySelector('#weekly-timetable').textContent,/시간표가 없어요/);
});
test('verified students can switch to teacher timetable and select a teacher with the shared dropdown',async t=>{
 const {w,document,calls}=await boot(t,url=>url.startsWith('/api/teacher-timetable')?Response.json({ok:true,mode:'teacher',teacherId:'1',teacherName:'교사명',teachers:[{id:'1',name:'교사명'}],days:Array.from({length:5},(_,i)=>({date:'2026110'+(2+i),items:[{period:1,subject:'과학',classLabel:'1-1'}]}))}):defaultResponse(url));
 const toggle=document.querySelector('[data-timetable-mode="teacher"]');assert.equal(toggle.disabled,true);
 w.dispatchEvent(new w.CustomEvent('membership-state',{detail:{studentVerified:true}}));assert.equal(toggle.disabled,false);toggle.click();await flush();
 assert(calls.some(c=>c.url.startsWith('/api/teacher-timetable')));assert.equal(document.querySelector('[data-select="grade"]').hidden,true);assert.equal(document.querySelector('[data-select="teacher"]').hidden,false);assert.match(document.querySelector('#weekly-timetable').textContent,/과학/);assert.match(document.querySelector('#weekly-timetable').textContent,/1-1/);
});

test('guests see rating counts and a login link without being able to submit',async t=>{
 const {document,calls}=await boot(t,url=>url.startsWith('/api/meal-rating')?Response.json({ok:true,total:2,counts:{4:2},average:4,myRating:null,canVote:false,requiresLogin:true,csrf:null}):defaultResponse(url));
 assert.equal(document.querySelector('.rating-count').textContent,'2표');
 assert.equal(document.querySelector('.rating-login').hidden,false);
 for(const button of document.querySelectorAll('.meal-rating-option')){assert.equal(button.disabled,true);button.click();}
 await flush();assert.equal(calls.some(c=>c.options.method==='POST'),false);
});

test('unverified members see a student verification link and cannot submit a meal rating',async t=>{
 const {document,calls}=await boot(t,url=>url.startsWith('/api/meal-rating')?Response.json({ok:true,total:1,counts:{4:1},average:4,canVote:false,requiresLogin:false,requiresStudentVerification:true,csrf:'fixture-csrf'}):defaultResponse(url));
 const link=document.querySelector('.rating-login');assert.equal(link.hidden,false);assert.equal(link.getAttribute('href'),'/student-verification.html');
 for(const button of document.querySelectorAll('.meal-rating-option')){assert.equal(button.disabled,true);button.click();}
 await flush();assert.equal(calls.some(c=>c.options.method==='POST'),false);
});
test('invalid class switches to a valid class and retries only once',async t=>{
  const {calls}=await boot(t,url=>url.startsWith('/api/timetable')&&url.includes('class=99')?Response.json({ok:true,classes:[1,2],items:[],invalidClass:true}):defaultResponse(url),{savedClass:'99'});
  assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,2);
  assert(calls.some(c=>c.url.includes('class=1')));
});
test('calendar keyboard focus, arrow movement, Escape and return focus',async t=>{
  const {document,w}=await boot(t);const trigger=document.querySelector('.date-trigger');trigger.click();
  assert(document.activeElement.matches('.calendar-day'));
  const before=document.activeElement.dataset.date;
  // Today may be Monday, the lower selectable bound; the next day is always valid.
  document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert.notEqual(document.activeElement.dataset.date,before);
  document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(document.querySelector('.date-picker'),null);assert.equal(document.activeElement,trigger);
});
test('modal gets focus, traps Tab and returns focus on Escape',async t=>{
  const {document,w}=await boot(t);const origin=document.querySelector('.allergy-button');origin.click();
  assert.equal(document.activeElement,document.querySelector('.allergen-close'));
  assert.equal(document.querySelector('#app').inert,true);
  document.querySelector('.allergen-scroll').focus();document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
  assert.equal(document.activeElement,document.querySelector('.allergen-close'));
  document.activeElement.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(document.querySelector('.allergen-modal'),null);assert.equal(document.activeElement,origin);assert.equal(document.querySelector('#app').inert,false);
});
test('rating GET failure is visible and retry recovers',async t=>{
  let broken=true;
  const {document}=await boot(t,url=>url.startsWith('/api/meal-rating')&&broken?Response.json({ok:false,error:'집계 일시 오류'},{status:500}):defaultResponse(url));
  assert.equal(document.querySelector('.rating-count').textContent,'집계 실패');assert.equal(document.querySelector('.rating-retry').hidden,false);
  broken=false;document.querySelector('.rating-retry').click();await flush();
  assert.equal(document.querySelector('.rating-count').textContent,'0표');assert.equal(document.querySelector('.rating-retry').hidden,true);
});
test('rating POST failure preserves previous summary and shows recovery message',async t=>{
  const {document}=await boot(t,(url,options)=>options.method==='POST'?Response.json({ok:false,error:'평가 요청이 많아요.'},{status:429}):defaultResponse(url));
  document.querySelector('.meal-rating-option').click();await flush();
  assert.equal(document.querySelector('.rating-count').textContent,'0표');assert.match(document.querySelector('.meal-rating-status').textContent,/요청이 많/);
  assert.equal(document.querySelector('.meal-rating-option').disabled,false);
});
test('repeated viewport/tab triggers deduplicate fresh requests',async t=>{
  const {document,calls}=await boot(t);const before=calls.filter(c=>c.url.startsWith('/api/timetable')).length;
  document.querySelector('[data-view="timetable"]').click();document.querySelector('[data-view="timetable"]').click();await flush();
  assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,before);
});

test('future meal panel allows viewing but disables voting',async t=>{
  const {document}=await boot(t);
  const nextMonday=new Date(fixtureRange().minDate);nextMonday.setUTCDate(nextMonday.getUTCDate()+7);
  clickDate(document,helpers.dateParam(nextMonday));await flush();
  assert.equal(document.querySelector('.meal-rating-title').textContent,'급식 맛 평가');
  assert([...document.querySelectorAll('.meal-rating-option')].every(b=>b.disabled));
  assert.match(document.querySelector('.meal-rating-status').textContent,/오늘 급식/);
});

test('mobile initial load waits to request hidden timetable until tab selection',async t=>{
  const {document,calls}=await boot(t,null,{width:390});
  assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,0);
  document.querySelector('[data-view="timetable"]').click();await flush();
  assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,1);
  assert.match(document.querySelector('#weekly-timetable').textContent,/국어/);
});

test('weekly table renders five dates, changed lessons, safe text and selected day',async t=>{
 const days=Array.from({length:5},(_,index)=>{const date=new Date(fixtureRange().minDate);date.setUTCDate(date.getUTCDate()+index);return {date:helpers.dateParam(date),items:[{period:1,subject:index===0?'<img src=x>':'국어',teacher:'김민수',changed:index===1}]};});
 const {document,calls}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,classes:[1,2],items:days[0].items,days}):defaultResponse(url));
 assert(calls.some(c=>c.url.includes('view=week')));
 assert.equal(document.querySelector('#timetable-card'),null);
 assert.equal(document.querySelector('.period-card'),null);
 assert.equal(document.querySelectorAll('#weekly-timetable .weekly-table thead th').length,6);
 assert.equal(document.querySelectorAll('#weekly-timetable .weekly-table td').length,5);
 assert.equal(document.querySelector('#weekly-timetable .weekly-table img'),null);
 assert.match(document.querySelector('#weekly-timetable .weekly-table').textContent,/<img src=x>/);
 assert.equal(document.querySelectorAll('#weekly-timetable .weekly-table td.is-changed').length,1);
 assert.equal(document.querySelectorAll('.weekly-change').length,0);
 assert.equal(document.querySelector('#weekly-timetable .weekly-table td.is-changed').getAttribute('aria-label'),'변경된 수업');
 assert.match(document.querySelector('#weekly-timetable .weekly-table').textContent,/김민수/);
 assert.equal(document.querySelector('.weekly-hint'),null);
 document.querySelector('.date-trigger').click();document.querySelector('.calendar-day[tabindex="0"]').dispatchEvent(new document.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
 clickDate(document,days[1].date);await flush();
 assert.equal(document.querySelector('#weekly-timetable .weekly-table thead .is-selected').textContent,'화'+Number(days[1].date.slice(4,6))+'.'+Number(days[1].date.slice(6,8)));
});

test('weekly timetable error offers one retry and restores the table',async t=>{
 let broken=true;
 const {document}=await boot(t,url=>url.startsWith('/api/timetable')&&broken?Response.json({ok:false,error:'컴시간 시간표 응답을 해석하지 못했어요.'},{status:502}):defaultResponse(url));
 assert.equal(document.querySelector('#weekly-timetable').textContent,'');
 assert.equal(document.querySelector('.weekly-section').hidden,true);
 assert.equal(document.querySelector('#timetable-status').textContent,'시간표를 불러오지 못했어요.다시 시도');
 assert.equal(document.querySelectorAll('#view-timetable .load-retry').length,1);
 broken=false;document.querySelector('#timetable-status .load-retry').click();await flush();
 assert.equal(document.querySelector('#timetable-status').hidden,true);
 assert.equal(document.querySelector('.weekly-section').hidden,false);
 assert.match(document.querySelector('#weekly-timetable').textContent,/국어/);
});

test('refresh reloads the visible mobile timetable without requesting hidden meals',async t=>{
 const {document,calls}=await boot(t,null,{width:390});
 document.querySelector('[data-view="timetable"]').click();await flush();
 const before=calls.length;
 document.querySelector('#refresh-timetable').click();await flush();
 const added=calls.slice(before);
 assert.equal(added.filter(c=>c.url.startsWith('/api/timetable')).length,1);
 assert(added.some(c=>c.url.startsWith('/api/timetable') && c.url.includes('&fresh=1')));
 assert.equal(added.filter(c=>c.url.startsWith('/api/meal?')).length,0);
 assert.equal(document.querySelector('#refresh-timetable').disabled,false);
});

test('timetable shows a five-day skeleton until the mobile request resolves',async t=>{
 let finish;
 const {document}=await boot(t,url=>url.startsWith('/api/timetable?')?new Promise(resolve=>{finish=()=>resolve(defaultResponse(url));}):defaultResponse(url),{width:390});
 const skeleton=document.querySelector('#weekly-skeleton');
 assert(skeleton.hidden);
 document.querySelector('[data-view="timetable"]').click();
 assert(!skeleton.hidden);
 assert.equal(skeleton.querySelectorAll('thead th').length,6);
 assert.equal(skeleton.querySelectorAll('tbody td').length,35);
 finish();await flush();
 assert(skeleton.hidden);
 assert(!document.querySelector('#weekly-timetable').hidden);
 assert(document.querySelector('#weekly-timetable .weekly-table'));
});

test('refresh stays busy until the request fails and then becomes usable again',async t=>{
 let resolve;let defer=false;
 const {document}=await boot(t,url=>defer&&url.startsWith('/api/meal?')?new Promise(r=>{resolve=r;}):defaultResponse(url));
 defer=true;const button=document.querySelector('#refresh-data');button.click();
 assert.equal(button.closest('.section-heading')?.parentElement.id,'view-meal');
 assert.equal(button.disabled,true);assert.equal(button.getAttribute('aria-busy'),'true');
 resolve(Response.json({ok:false,error:'failed'},{status:502}));await flush();
 assert.equal(button.disabled,false);assert.equal(button.hasAttribute('aria-busy'),false);
});

test('rating choices use SVG icons and NEIS lessons omit teacher placeholders',async t=>{
 const days=Array.from({length:5},(_,i)=>{const d=new Date(fixtureRange().minDate);d.setUTCDate(d.getUTCDate()+i);return {date:helpers.dateParam(d),source:'neis',items:[{period:1,subject:'국어',changed:false}]};});
 const {document}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,classes:[1,2],days,items:days[0].items}):defaultResponse(url));
 assert.equal(document.querySelectorAll('.meal-rating-icon svg').length,5);
 assert.equal(document.querySelectorAll('.weekly-lesson span').length,0);
 assert.equal(document.querySelectorAll('td.is-changed').length,0);
});

test('changing a date within the loaded week only updates the selection',async t=>{
 const {document,calls}=await boot(t);
 const before=calls.filter(c=>c.url.startsWith('/api/timetable')).length;
 const monday=new Date(fixtureRange().minDate);monday.setUTCDate(monday.getUTCDate()+1);
 clickDate(document,helpers.dateParam(monday));await flush();
 assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,before);
 assert.equal(document.querySelector('#weekly-timetable .weekly-table thead .is-selected').textContent,'화'+(monday.getUTCMonth()+1)+'.'+monday.getUTCDate());
 document.querySelector('#refresh-timetable').click();await flush();
 assert.equal(calls.filter(c=>c.url.startsWith('/api/timetable')).length,before+1);
});

test('guest preview renders NEIS table geometry with obscured lower rows and overlay signup links',async t=>{
 const days=Array.from({length:5},(_,i)=>{const d=new Date(fixtureRange().minDate);d.setUTCDate(d.getUTCDate()+i);return {date:helpers.dateParam(d),items:[{period:1,subject:'NEIS 미리보기'}]};});
 const {document}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,preview:true,classes:[1,2],days,items:days[0].items}):defaultResponse(url));
 assert.equal(document.querySelectorAll('#weekly-timetable .weekly-table tbody tr').length,7);
 assert(document.querySelector('#weekly-timetable').classList.contains('is-preview'));
 assert.equal(document.querySelectorAll('.preview-obscured[aria-hidden="true"]').length,6);
 assert.equal(document.querySelector('.membership-gate a').getAttribute('href'),'/login.html');
 assert.equal(document.querySelectorAll('#weekly-timetable .weekly-table td').length,35);
 assert.equal(document.querySelector('#weekly-timetable .weekly-table').textContent.includes('교사'),false);
});

test('on a Saturday the page opens on today, shows no meal and shows the next week timetable',async t=>{
 const {document,calls}=await boot(t,null,{today:'2026-11-07T03:00:00Z'});
 assert(document.querySelector('.date-trigger span').textContent.includes('11월 7일'),'the date shown is the real today');
 assert(document.getElementById('date-today').disabled,'"오늘" is already today');
 assert.equal(calls.filter(c=>c.url.startsWith('/api/meal?')).length,0,'no meal request for a weekend');
 assert.equal(document.querySelector('.meal-rating-option'),null);
 assert(calls.some(c=>c.url.startsWith('/api/timetable?date=20261109')),'the timetable asks for the next week');
});

test('lesson locations have a custom map-pin icon and accessible label',async t=>{
 const days=Array.from({length:5},(_,i)=>{const d=new Date(fixtureRange().minDate);d.setUTCDate(d.getUTCDate()+i);return {date:helpers.dateParam(d),items:[{period:1,subject:'과학',location:'과학실'}]};});
 const {document}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,classes:[1,2],days}):defaultResponse(url));
 assert.equal(document.querySelectorAll('.weekly-location svg').length,5);assert.equal(document.querySelector('.weekly-location').textContent,'과학실');
});
test('a verified student with a saved grade and class opens the timetable on it',async t=>{
 const {document,calls,w}=await boot(t,url=>url.startsWith('/api/timetable')?Response.json({ok:true,classes:[1,2,3,4,5,6,7,8],days:[]}):defaultResponse(url));
 w.dispatchEvent(new w.CustomEvent('membership-state',{detail:{signedIn:true,studentVerified:true,studentProfile:{grade:2,class:3,number:14}}}));
 await flush();
 assert.equal(document.querySelector('[data-select="grade"] .select-value').textContent,'2학년');
 assert.equal(document.querySelector('[data-select="class"] .select-value').textContent,'3반');
 assert(calls.some(c=>c.url.startsWith('/api/timetable')&&c.url.includes('grade=2&class=3')));
});

test('a kept weekly timetable shows before the network answers, and signing out removes it',async t=>{
 const first=await boot(t,url=>url.startsWith('/api/timetable')?defaultResponse(url).json().then(body=>Response.json({...body,keep:true})):defaultResponse(url));
 const saved=first.w.localStorage.getItem('ygmhelper-timetables-v1');assert.match(saved,/국어/);
 t.mock.timers.reset();
 const {document,w}=await boot(t,url=>url.startsWith('/api/timetable')?new Promise(()=>{}):defaultResponse(url),{stored:{'ygmhelper-timetables-v1':saved}});
 assert.match(document.querySelector('#weekly-timetable').textContent,/국어/);assert.equal(document.querySelector('#weekly-skeleton').hidden,true);
 w.dispatchEvent(new w.CustomEvent('membership-state',{detail:{signedIn:false,studentVerified:false}}));
 assert.equal(w.localStorage.getItem('ygmhelper-timetables-v1'),'[]');
});
test('timetables without the keep mark are not stored on the device',async t=>{
 const {w}=await boot(t);assert.doesNotMatch(w.localStorage.getItem('ygmhelper-timetables-v1')||'',/국어/);
});
test('an answer checked a while ago is checked once more and redrawn only when the week changed',async t=>{
 const days=()=>Array.from({length:5},(_,i)=>{const d=new Date(fixtureRange().minDate);d.setUTCDate(d.getUTCDate()+i);return {date:helpers.dateParam(d),items:[{period:1,subject:'국어'}]};});
 const {document,calls}=await boot(t,url=>{
  if(!url.startsWith('/api/timetable'))return defaultResponse(url);
  const week=days();if(url.includes('check=1'))week[0].items[0].subject='체육';
  return Response.json({ok:true,classes:[1,2],days:week,checkedAgo:url.includes('check=1')?0:40000});
 });
 await flush();
 assert.equal(calls.filter(c=>c.url.includes('check=1')).length,1);
 assert.match(document.querySelector('#weekly-timetable').textContent,/체육/);
});
test('a freshly checked answer is not checked again',async t=>{
 const {calls}=await boot(t,url=>url.startsWith('/api/timetable')?defaultResponse(url).json().then(b=>Response.json({...b,checkedAgo:2000})):defaultResponse(url));
 await flush();assert.equal(calls.filter(c=>c.url.includes('check=1')).length,0);
});
