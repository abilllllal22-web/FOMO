import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPersonalData } from '../js/logic/pii.js';

test('обычный ответ проходит', () => {
  assert.deepEqual(findPersonalData('Сначала проверю автомат на щитке. Смена 12 часов, 2 перерыва.'), []);
  assert.deepEqual(findPersonalData('В 2024 году я был на экскурсии'), []);
});

test('телефон в разных записях', () => {
  assert.deepEqual(findPersonalData('звони +7 701 123 45 67'), ['phone']);
  assert.deepEqual(findPersonalData('8 (747) 123-45-67'), ['phone']);
  assert.deepEqual(findPersonalData('мой 87011234567'), ['phone']);
});

test('email', () => {
  assert.deepEqual(findPersonalData('пиши на aigerim15@mail.ru'), ['email']);
});

test('ИИН — 12 цифр', () => {
  assert.deepEqual(findPersonalData('ИИН 080512600123'), ['iin']);
});

test('ссылки на соцсети и ники', () => {
  assert.deepEqual(findPersonalData('мой инст instagram.com/aigerim'), ['social']);
  assert.deepEqual(findPersonalData('пиши в t.me/aigerim'), ['social']);
  assert.deepEqual(findPersonalData('мой ник @aigerim_15'), ['social']);
});
