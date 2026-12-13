import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RULES} from '../public/js/password-rules.js';

const met = value => RULES.filter(([, check]) => check(value)).map(([label]) => label);

test('password rules follow the 10-character server minimum and count characters, not bytes',()=>{
 assert.deepEqual(met(''),[]);
 assert.deepEqual(met('abcdefghi'),[],'9 characters is too short');
 assert.deepEqual(met('abcdefghij'),['10자 이상']);
 assert.deepEqual(met('ygmhelper2'),['10자 이상','숫자 포함']);
 assert.deepEqual(met('ygm!2'),['숫자 포함','기호 포함'],'each rule ticks on its own');
 assert.deepEqual(met('가나다라마바사아자차'),['10자 이상'],'Korean counts as letters, by characters');
 assert.deepEqual(met('abc def ghij'),['10자 이상'],'a space is not a symbol');
});
