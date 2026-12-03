import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rate} from '../public/js/password-strength.js';

test('password strength follows the 10-character server minimum and rewards variety',()=>{
 assert.equal(rate(''),0);
 assert.equal(rate('abcdefghi'),0,'9 characters is too short');
 assert.equal(rate('abcdefghij'),1);
 assert.equal(rate('abcdeFGHIJ'),2,'mixed case');
 assert.equal(rate('abcdeFGHI1'),3,'mixed case and a number');
 assert.equal(rate('abcdeFGH1!'),4,'mixed case, number and symbol');
 assert.equal(rate('가나다라마바사아자차'),1,'Korean counts by characters, not bytes');
 assert.equal(rate('a'.repeat(16)),2,'very long passwords score higher');
});
