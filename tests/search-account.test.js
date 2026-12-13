import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchOrgs, normalize } from '../js/logic/search.js';
import { mergeState, union } from '../js/logic/account.js';

const orgs = [
  { id: 1, city: 'satpayev', interest: 'medicine', task_type: 'questions', tag_with: 'people', tag_how: 'hands', tag_where: 'inside', name_ru: 'Поликлиника', worker_ru: 'медсестра Сауле', task_ru: 'Вопросы', voice_intro_path: '/a', voice_consent: true },
  { id: 2, city: 'jezkazgan', interest: 'mining', task_type: 'case', tag_with: 'tech', tag_how: 'hands', tag_where: 'outside', name_ru: 'Рудник', worker_ru: 'маркшейдер', task_ru: 'Правила безопасности на руднике', name_kk: 'Кеніш' },
  { id: 3, city: 'satpayev', interest: 'it', task_type: 'case', tag_with: 'info', tag_how: 'head', tag_where: 'inside', name_ru: 'Студия', worker_ru: 'разработчик', task_ru: 'Сайт для пекарни' }
];

test('нормализация: регистр, ё, пробелы', () => {
  assert.equal(normalize('  Ёлка   ЗЕЛЁНАЯ '), 'елка зеленая');
});

test('поиск по тексту на двух языках, название важнее задачи', () => {
  assert.deepEqual(searchOrgs(orgs, { query: 'рудник' }).map((o) => o.id), [2]);
  assert.deepEqual(searchOrgs(orgs, { query: 'кеніш' }).map((o) => o.id), [2]);
  assert.deepEqual(searchOrgs(orgs, { query: 'пекарн' }).map((o) => o.id), [3]);
  assert.deepEqual(searchOrgs(orgs, { query: 'рудник космос' }), []);
});

test('фильтры: город, сфера, тип задачи, тег, голос', () => {
  assert.deepEqual(searchOrgs(orgs, { city: 'satpayev' }).map((o) => o.id), [1, 3]);
  assert.deepEqual(searchOrgs(orgs, { interest: 'mining' }).map((o) => o.id), [2]);
  assert.deepEqual(searchOrgs(orgs, { taskType: 'case', city: 'satpayev' }).map((o) => o.id), [3]);
  assert.deepEqual(searchOrgs(orgs, { tag: 'hands' }).map((o) => o.id), [1, 2]);
  assert.deepEqual(searchOrgs(orgs, { withVoice: true }).map((o) => o.id), [1]);
});

test('поиск по названию сферы', () => {
  const label = (org) => ({ medicine: 'Медицина', mining: 'Горное дело', it: 'IT' })[org.interest];
  assert.deepEqual(searchOrgs(orgs, { query: 'медицина' }, label).map((o) => o.id), [1]);
});

test('слияние: настройки из аккаунта, списки объединяются', () => {
  const local = { nick: 'A-1', city: 'satpayev', theme: 'dark', favorites: ['x'], listened: ['a'], token: 'L', profile: { rated: { o: 1 } } };
  const remote = { nick: 'B-2', city: null, theme: 'light', favorites: ['y', 'x'], listened: [], token: 'R', profile: { rated: {} } };
  const merged = mergeState(local, remote);
  assert.equal(merged.nick, 'B-2');
  assert.equal(merged.city, 'satpayev');
  assert.deepEqual(merged.favorites, ['y', 'x']);
  assert.deepEqual(merged.profile, { rated: { o: 1 } });
  assert.equal(merged.token, 'R');
  assert.equal(merged.mergeFrom, 'L');
});

test('слияние: первый вход — аккаунта ещё нет', () => {
  const merged = mergeState({ nick: 'A-1', token: 'L' }, null);
  assert.equal(merged.token, 'L');
  assert.equal(merged.mergeFrom, null);
  assert.deepEqual(union([1, 2], [2, 3]), [1, 2, 3]);
});
