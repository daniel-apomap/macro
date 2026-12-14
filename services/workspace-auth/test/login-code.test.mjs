import assert from 'node:assert/strict';
import test from 'node:test';
import { loginCode, loginCodePattern } from '../auth.mjs';

test('emailed codes are always eight decimal digits', () => {
  for (let i = 0; i < 100; i++) assert.match(loginCode(), /^[0-9]{8}$/);
});

test('the sign-in route only accepts the login code format', () => {
  assert.ok(loginCodePattern.test('00123456'));
  for (const code of ['1234567', '123456789', 'aB3kX9mQ', '1234567a', ' 1234567', '12345678\n'])
    assert.equal(loginCodePattern.test(code), false, code);
});
