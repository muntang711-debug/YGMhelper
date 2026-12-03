import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderAuthEmail} from '../src/auth-email.js';

test('the sign-up email carries the 6-digit code, its expiry and no link to click',()=>{
 const mail=renderAuthEmail('verify','048213',10);
 assert(mail.html.includes('role="presentation"'));
 assert(mail.html.includes('>048213</td>'),'the code is one text run so it copies without tabs');
 assert(mail.text.includes('인증 코드: 048213'));
 assert(mail.text.includes('10분')&&mail.html.includes('10분'));
 assert(!mail.html.includes('#token=')&&!mail.html.includes('<script')&&!mail.html.includes('http://'));
 assert(mail.text.includes('support@ygmhelper.xyz'));
 assert.throws(()=>renderAuthEmail('verify','12345',10));
 assert.throws(()=>renderAuthEmail('verify','<b>12</b>',10));
});

test('reset and change emails keep the action link, expiry and readable plain text together',()=>{
 const link='https://ygmhelper.xyz/reset#token='+'a'.repeat(64);
 for(const kind of ['reset','changed']){
  const mail=renderAuthEmail(kind,link,15);assert(mail.html.includes('role="presentation"'));assert(mail.text.includes(link));assert(mail.html.includes(link));assert(mail.text.includes('support@ygmhelper.xyz'));
  assert(!mail.html.includes('<script'));assert(!mail.html.includes('http://'));
  if(kind==='reset'){assert(mail.text.includes('15분'));assert(mail.html.includes('15분'));}
 }
 assert(renderAuthEmail('reset','https://example.com/?x="<unsafe>',15).html.includes('&quot;&lt;unsafe&gt;'));
 assert.throws(()=>renderAuthEmail('unsupported',link,15));
});
