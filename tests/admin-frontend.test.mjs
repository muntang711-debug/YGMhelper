import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const html=await fs.readFile(new URL('../public/admin.html',import.meta.url),'utf8');
const script=await fs.readFile(new URL('../public/js/admin.js',import.meta.url),'utf8');
async function boot(t,{authenticated=false,otpEnabled=false}={}){
 const dom=new JSDOM(html,{url:'https://ygmhelper.xyz/admin.html',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,calls=[];
 w.fetch=async(url,options)=>{calls.push({url,options});if(url.endsWith('/session'))return Response.json({ok:true,authenticated,otpEnabled,csrf:authenticated?'fixture':null});if(url.endsWith('/login'))return Response.json({ok:true,csrf:'fixture'});if(url.includes('/members'))return Response.json({ok:true,members:[{id:'member',username:'<script>unsafe</script>',email:'student@example.com',email_verified:1,student_verified_at:null,student_quiz_attempts:5,created_at:Date.now(),marketing_email:0,marketing_email_at:null,student_grade:null,student_class:null,student_number:null},{id:'profiled',username:'profiled',email:'p@example.com',email_verified:1,student_verified_at:Date.now(),student_quiz_attempts:0,created_at:Date.now(),marketing_email:1,marketing_email_at:Date.UTC(2026,11,3,1),student_grade:2,student_class:7,student_number:15}],nextCursor:null});if(url.includes('/ip-blocks'))return Response.json({ok:true,blocks:[{ip_hash:'f'.repeat(64),blocked_at:Date.now(),username:'student'}]});return Response.json({ok:true});};
 await w.eval('(async()=>{'+script+'})()');return {w,d:w.document,calls};
}
test('admin login switches between OTP and keys and never sends credentials in a URL',async t=>{
 const {w,d,calls}=await boot(t,{otpEnabled:true});assert.equal(d.querySelector('#admin-otp-field').hidden,false);
 d.querySelector('[data-method="key"]').click();d.querySelector('#admin-key').value='a'.repeat(64);d.querySelector('#admin-login-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await new Promise(r=>setTimeout(r,0));
 const post=calls.find(c=>c.url.endsWith('/login'));assert.equal(post.url,'/api/admin/login');assert.equal(JSON.parse(post.options.body).key,'a'.repeat(64));assert.equal(post.options.credentials,'same-origin');assert.equal(d.querySelector('#admin-key').value,'');assert.equal(d.querySelector('#admin-workspace').hidden,false);
 assert.equal(d.querySelector('#admin-list script'),null);assert.match(d.querySelector('#admin-list').textContent,/<script>unsafe/);
});
test('admin actions carry CSRF and network controls remain inside the protected workspace',async t=>{
 const {d,calls}=await boot(t,{authenticated:true});
 [...d.querySelectorAll('#admin-list button')].find(b=>b.textContent==='시도 초기화').click();await new Promise(r=>setTimeout(r,0));
 const action=calls.find(c=>c.url.endsWith('/member'));assert.equal(action.options.headers['X-CSRF-Token'],'fixture');assert.equal(JSON.parse(action.options.body).action,'reset-attempts');
 d.querySelector('[data-section="ip-blocks"]').click();await new Promise(r=>setTimeout(r,0));[...d.querySelectorAll('#admin-list button')].find(b=>b.textContent==='차단 해제').click();await new Promise(r=>setTimeout(r,0));assert(calls.some(c=>c.url.endsWith('/unblock-ip')));
});
test('OTP enrollment renders pixels and rejects markup before inserting it in the document',async t=>{
 const {w,d}=await boot(t,{authenticated:true});
 const container=d.querySelector('#otp-qr');
 const reveal=d.querySelector('#otp-reveal');
 function setupResponse(qr){w.fetch=async()=>Response.json({ok:true,qr,secret:'fixture'});}
 setupResponse({size:21,bits:'1'+'0'.repeat(440)});
 reveal.click();
 await new Promise(r=>setTimeout(r,0));
 assert.equal(container.querySelector('svg').namespaceURI,'http://www.w3.org/2000/svg');
 assert.equal(container.querySelector('path').getAttribute('d'),'M4 4h1v1h-1z');
 assert.equal(d.querySelector('#otp-enrollment').hidden,false);
 setupResponse('<svg onload="throw Error()"></svg>');
 reveal.click();
 await new Promise(r=>setTimeout(r,0));
 assert.equal(container.childElementCount,0);
 assert.equal(d.querySelector('#otp-enrollment').hidden,true);
 assert.equal(d.querySelector('#otp-seed').value,'');
});
test('public and member pages contain no route to the administrator page',async()=>{
 for(const page of ['index','account']){const html=await fs.readFile(new URL('../public/'+page+'.html',import.meta.url),'utf8');const dom=new JSDOM(html);assert.equal(dom.window.document.querySelector('a[href*="admin"]'),null);dom.window.close();}
});
test('member list shows grade, class, number and marketing consent',async t=>{
 const {d}=await boot(t,{authenticated:true});
 const [empty,filled]=[...d.querySelectorAll('#admin-list tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent));
 assert.deepEqual([empty[4],empty[5]],['미입력','미동의']);
 assert.equal(filled[4],'2학년 7반 15번');assert.match(filled[5],/^동의동의일 26\. 12\. 3\./);
});
test('every member and block cell names its column so phones can list rows',async t=>{
 const {d}=await boot(t,{authenticated:true});
 const names=['아이디 / 이메일','가입일','이메일 인증','학생 인증','학년·반·번호','마케팅 수신','인증 시도'];
 for(const row of d.querySelectorAll('#admin-list tbody tr')){assert.deepEqual([...row.cells].slice(0,7).map(cell=>cell.dataset.label),names);assert(row.cells[7].querySelector('.admin-row-actions button'));}
 d.querySelector('[data-section="ip-blocks"]').click();await new Promise(r=>setTimeout(r,0));
 assert.deepEqual([...d.querySelector('#admin-list tbody tr').cells].slice(0,3).map(cell=>cell.dataset.label),['차단 식별자','관련 회원','차단 시각']);
});
test('on phones a member folds to one summary line and opens in place',async t=>{
 const {d}=await boot(t,{authenticated:true});
 const [empty,filled]=d.querySelectorAll('#admin-list tbody tr'),toggle=filled.querySelector('.admin-row-toggle');
 assert.equal(empty.querySelector('.admin-row-toggle .admin-sub').textContent,'학년·반·번호 미입력 · 학생 미인증');
 assert.equal(toggle.querySelector('.admin-sub').textContent,'2학년 7반 15번 · 학생 인증');
 assert.equal(toggle.getAttribute('aria-expanded'),'false');assert(!filled.classList.contains('is-open'));
 toggle.click();assert.equal(toggle.getAttribute('aria-expanded'),'true');assert(filled.classList.contains('is-open'));assert(!empty.classList.contains('is-open'));
 toggle.click();assert.equal(toggle.getAttribute('aria-expanded'),'false');assert(!filled.classList.contains('is-open'));
});
