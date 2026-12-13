import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfile, updateProfile, recommend, explain, hasRatings } from '../js/logic/recommend.js';

const nurse = { id: 'n', interest: 'medicine', tag_with: 'people', tag_how: 'hands', tag_where: 'inside' };
const electric = { id: 'e', interest: 'tech', tag_with: 'tech', tag_how: 'hands', tag_where: 'outside' };
const teacher = { id: 't', interest: 'education', tag_with: 'people', tag_how: 'head', tag_where: 'inside' };
const coder = { id: 'c', interest: 'it', tag_with: 'info', tag_how: 'head', tag_where: 'inside' };
const all = [nurse, electric, teacher, coder];

test('«Полезно» усиливает теги, «Не моё» ослабляет', () => {
  let profile = updateProfile(emptyProfile(), nurse, 1);
  assert.equal(profile.weights.people, 1);
  assert.equal(profile.weights.hands, 1);
  profile = updateProfile(profile, electric, -1);
  assert.equal(profile.weights.tech, -1);
  assert.equal(profile.weights.hands, 0);
  assert.ok(hasRatings(profile));
});

test('повторная оценка заменяет прошлую, а не складывается', () => {
  let profile = updateProfile(emptyProfile(), nurse, 1);
  profile = updateProfile(profile, nurse, -1);
  assert.equal(profile.weights.people, -1);
});

test('после «Полезно» у медсестры первым идёт учитель (тоже с людьми)', () => {
  const profile = updateProfile(emptyProfile(), nurse, 1);
  const list = recommend(profile, all, null);
  assert.equal(list[0].org.id, 't');
  assert.deepEqual(list[0].reason, { type: 'liked', tag: 'people' });
  assert.ok(!list.some((item) => item.org.id === 'n'), 'оценённую не предлагаем');
});

test('после «Не моё» про технику — объяснение «попробуй противоположное»', () => {
  const profile = updateProfile(emptyProfile(), electric, -1);
  const reason = explain(profile, coder, null);
  assert.equal(reason.type, 'opposite');
  assert.equal(reason.tag, 'tech');
});

test('без оценок — по интересу', () => {
  const list = recommend(emptyProfile(), all, 'it');
  assert.equal(list[0].org.id, 'c');
  assert.equal(list[0].reason.type, 'interest');
});
