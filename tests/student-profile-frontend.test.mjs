import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const html=await fs.readFile(new URL('../public/account.html',import.meta.url),'utf8');
const {outputFiles:[bundle]}=await build({entryPoints:[fileURLToPath(new URL('../public/js/student-profile.js',import.meta.url))],bundle:true,write:false,format:'iife',target:'es2022'});
const flush=()=>new Promise(r=>setTimeout(r,0));
async function boot(t,profile=null){
 const dom=new JSDOM(html,{url:'https://ygmhelper.xyz/account.html#student-profile',runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());
 const w=dom.window,calls=[];w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.fetch=async(url,options={})=>{calls.push({url,options});if(url.endsWith('/session'))return Response.json({ok:true,user:{studentVerified:true,studentProfile:profile},csrf:'fixture'});const body=JSON.parse(options.body);return Response.json({ok:true,studentProfile:body});};
 w.eval(bundle.text);await flush();await flush();
 const d=w.document,pick=(name,value)=>{d.querySelector(`[data-select="profile-${name}"] .select-trigger`).click();d.querySelector(`[data-select="profile-${name}"] [data-value="${value}"]`).click();};
 const trigger=name=>d.querySelector(`[data-select="profile-${name}"] .select-trigger`);
 const options=name=>[...d.querySelectorAll(`[data-select="profile-${name}"] .select-option`)].map(o=>o.textContent);
 return {w,d,calls,pick,trigger,options};
}
test('grade, class and number are picked in order with the shared dropdown and per-grade class counts',async t=>{
 const {d,calls,pick,trigger,options}=await boot(t);
 assert.equal(d.querySelector('#student-profile').hidden,false);
 assert.equal(d.querySelector('#student-profile select, #student-profile input'),null,'no native inputs');
 assert.equal(trigger('class').disabled,true);assert.equal(trigger('number').disabled,true);assert.equal(d.querySelector('#profile-save').disabled,true);
 assert.equal(trigger('grade').textContent.trim(),'선택');
 for(const [grade,count] of [[1,6],[2,8],[3,7]]){pick('grade',grade);assert.equal(options('class').length,count);assert.equal(options('class').at(-1),count+'반');}
 assert.equal(trigger('class').disabled,false);assert.equal(trigger('number').disabled,true);
 assert(d.querySelector('[data-select="profile-class"]').classList.contains('is-open'),'class opens next');
 pick('class',7);assert.equal(trigger('number').disabled,false);assert.equal(options('number').length,50);
 pick('number',14);assert.equal(d.querySelector('#profile-save').disabled,false);
 pick('grade',1);assert.equal(trigger('class').textContent.trim(),'선택','class 7 does not exist in grade 1');assert.equal(trigger('number').disabled,true);assert.equal(d.querySelector('#profile-save').disabled,true);
 pick('class',6);pick('number',3);d.querySelector('#profile-save').click();await flush();await flush();
 assert.deepEqual(JSON.parse(calls.at(-1).options.body),{grade:1,class:6,number:3});assert.equal(calls.at(-1).options.headers['X-CSRF-Token'],'fixture');
 assert.match(d.querySelector('#profile-status').textContent,/1학년 6반 3번으로 저장했어요/);
});
test('a saved profile fills all three steps',async t=>{
 const {d,trigger}=await boot(t,{grade:2,class:8,number:30});
 assert.deepEqual(['grade','class','number'].map(n=>trigger(n).textContent.trim()),['2학년','8반','30번']);
 assert.equal(d.querySelector('#profile-save').disabled,false);
});
