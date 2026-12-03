import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rate} from '../public/js/password-strength.js';

test('password strength follows the 10-character server minimum and stays reachable without capitals',()=>{
 assert.equal(rate(''),0);
 assert.equal(rate('abcdefghi'),0,'9 characters is too short');
 assert.equal(rate('abcdefghij'),1);
 assert.equal(rate('ygmhelper2'),2,'letters and digits');
 assert.equal(rate('ygmhelper!2'),3,'letters, digits and a symbol');
 assert.equal(rate('ygmhelper2026!'),4,'14 characters with letters, digits and a symbol fills every bar');
 assert.equal(rate('YgmHelper2026'),3,'13 characters stops one bar short');
 assert.equal(rate('YgmHelper20261'),4,'mixed case counts like a symbol');
 assert.equal(rate('가나다라마바사아자차'),1,'Korean counts by characters, not bytes, and as letters');
 assert.equal(rate('a'.repeat(16)),2,'length alone adds one bar');
});
