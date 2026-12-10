import assert from 'node:assert/strict';
import test from 'node:test';
import { loginCode, loginCodePattern } from '../auth.mjs';

test('login codes are eight case-sensitive letters and digits', () => {
  const codes = Array.from({ length: 500 }, () => loginCode());
  for (const code of codes) assert.match(code, loginCodePattern);
  const all = codes.join('');
  assert.match(all, /[a-z]/);
  assert.match(all, /[A-Z]/);
  assert.match(all, /[0-9]/);
  assert.equal(new Set(codes).size, codes.length);
});

test('the sign-in route only accepts the login code format', () => {
  assert.ok(loginCodePattern.test('aB3kX9mQ'));
  for (const code of ['123456', 'aB3kX9m', 'aB3kX9mQz', 'aB3kX9m-', ' aB3kX9m'])
    assert.equal(loginCodePattern.test(code), false, code);
});
