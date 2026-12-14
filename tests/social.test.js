import test from 'node:test';
import assert from 'node:assert/strict';
import { nickError, normalizeLink, hasContacts, portfolioStats, computeBadges, timeAgo, initialOf } from '../js/logic/social.js';

test('ник: длина, символы, казахские буквы', () => {
  assert.equal(nickError('Ақбота_17'), null);
  assert.equal(nickError('ab'), 'short');
  assert.equal(nickError('a'.repeat(25)), 'long');
  assert.equal(nickError('ник с пробелом'), 'chars');
  assert.equal(nickError('me@mail'), 'chars');
  assert.equal(nickError('87011234567'), 'chars');
});

test('ссылки: только https, без мессенджеров', () => {
  assert.deepEqual(normalizeLink(''), { url: null });
  assert.equal(normalizeLink('example.com/курс').url.startsWith('https://example.com/'), true);
  assert.equal(normalizeLink('http://site.kz').url, 'https://site.kz/');
  assert.deepEqual(normalizeLink('t.me/someone'), { error: 'contacts' });
  assert.deepEqual(normalizeLink('не ссылка'), { error: 'invalid' });
});

test('контакты в тексте', () => {
  assert.equal(hasContacts('пиши на a@b.kz'), true);
  assert.equal(hasContacts('звони +7 701 123 45 67'), true);
  assert.equal(hasContacts('wa.me/77011234567'), true);
  assert.equal(hasContacts('Кто знает хороший курс по Python? В 2025-2026 году'), false);
});

test('портфолио и достижения', () => {
  const items = [
    { interest: 'it', step: 'try' },
    { interest: 'medicine', step: 'feedback' },
    { interest: 'mining', step: 'visit' }
  ];
  assert.deepEqual(portfolioStats(items), { trials: 3, feedback: 2, visits: 1, spheres: 3 });
  const badges = computeBadges(items, 2, false);
  assert.equal(badges.find((b) => b.id === 'explorer').earned, true);
  assert.equal(badges.find((b) => b.id === 'helper').earned, false);
  assert.equal(computeBadges([], 0, true).find((b) => b.id === 'mentor').earned, true);
});

test('время назад и буква аватара', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.deepEqual(timeAgo('2026-12-14T11:59:30Z', now), { key: 'now', n: 0 });
  assert.deepEqual(timeAgo('2026-12-14T11:55:00Z', now), { key: 'min', n: 5 });
  assert.deepEqual(timeAgo('2026-12-14T09:00:00Z', now), { key: 'hour', n: 3 });
  assert.deepEqual(timeAgo('2026-12-10T12:00:00Z', now), { key: 'day', n: 4 });
  assert.equal(initialOf('_ақбота'), 'А');
  assert.equal(initialOf('dana'), 'D');
});
