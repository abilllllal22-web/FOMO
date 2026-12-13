import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateNick, isValidNick } from '../js/logic/nick.js';
import { generateToken, isValidToken, formatRecoveryCode, parseRecoveryCode } from '../js/logic/token.js';

test('ник собирается из прилагательного, животного и числа', () => {
  const nick = generateNick('kk', () => 0);
  assert.equal(nick, 'Көк-Түлкі-10');
  assert.equal(generateNick('ru', () => 1), 'Быстрый-Беркут-11');
});

test('случайные ники всегда проходят проверку формата (как в базе)', () => {
  for (let i = 0; i < 200; i++) {
    assert.ok(isValidNick(generateNick(i % 2 ? 'kk' : 'ru')));
  }
  assert.equal(isValidNick('Айгерим 87011234567'), false);
});

test('токен — 32 hex-символа, каждый раз разный', () => {
  const a = generateToken();
  const b = generateToken();
  assert.ok(isValidToken(a));
  assert.notEqual(a, b);
});

test('код восстановления: 8 групп по 4 и обратное преобразование', () => {
  const token = '0123456789abcdef0123456789abcdef';
  const code = formatRecoveryCode(token);
  assert.equal(code, '0123-4567-89AB-CDEF-0123-4567-89AB-CDEF');
  assert.equal(parseRecoveryCode(code), token);
  assert.equal(parseRecoveryCode(' 0123 4567 89ab cdef 0123 4567 89ab cdef '), token);
  assert.equal(parseRecoveryCode('1234-5678'), null);
});
