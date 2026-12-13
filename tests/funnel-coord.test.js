import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeFunnel, countReflections, averageFeedbackHours, toCsv, filterSince } from '../js/logic/funnel.js';
import { isOverdue, sortForCoordinator, findGroupVisits, normalizePhone, buildWhatsAppLink, buildForwardMessage } from '../js/logic/coord.js';

const now = new Date('2026-12-14T12:00:00Z');
const subs = [
  { id: 1, nick: 'A-1', org_id: 'x', status: 'feedback_ready', rating: 1, visited: false, reflection: 'more', created_at: '2026-12-10T12:00:00Z', feedback_at: '2026-12-11T00:00:00Z' },
  { id: 2, nick: 'B-2', org_id: 'x', status: 'feedback_ready', rating: -1, visited: false, reflection: null, created_at: '2026-12-12T12:00:00Z', feedback_at: '2026-12-13T00:00:00Z' },
  { id: 3, nick: 'C-3', org_id: 'x', status: 'feedback_ready', rating: null, visited: true, reflection: 'leave_maybe_return', created_at: '2026-12-13T12:00:00Z', feedback_at: '2026-12-13T18:00:00Z' },
  { id: 4, nick: 'D-4', org_id: 'y', status: 'sent', created_at: '2026-12-11T00:00:00Z' },
  { id: 5, nick: 'E-5', org_id: 'y', status: 'forwarded', created_at: '2026-12-14T10:00:00Z' }
];

test('воронка и контакт на 100 открывших', () => {
  const funnel = computeFunnel({ opened: 50, listened_voice: 20, took_task: 10, submitted: 5 }, subs);
  assert.equal(funnel.contactsPer100, 6);
  assert.equal(funnel.steps.find((s) => s.key === 'useful').value, 1);
  assert.equal(funnel.steps.find((s) => s.key === 'visited').value, 1);
  assert.equal(computeFunnel({}, []).contactsPer100, 0);
});

test('«Что изменилось?» и среднее время до отзыва', () => {
  const r = countReflections(subs);
  assert.equal(r.more, 1);
  assert.equal(r.leave_maybe_return, 1);
  assert.equal(r.skipped, 1);
  assert.equal(averageFeedbackHours(subs), 10); // (12 + 12 + 6) / 3
  assert.equal(averageFeedbackHours([]), null);
});

test('CSV без ников', () => {
  const csv = toCsv(computeFunnel({ opened: 10 }, subs), countReflections(subs), 10, '7d');
  assert.ok(csv.startsWith('metric,value'));
  assert.ok(!csv.includes('A-1'));
});

test('фильтр по дате', () => {
  assert.equal(filterSince(subs, new Date('2026-12-12T00:00:00Z')).length, 3);
});

test('48 часов: просроченные наверху', () => {
  assert.equal(isOverdue(subs[3], now), true);
  assert.equal(isOverdue(subs[4], now), false);
  assert.equal(isOverdue(subs[0], now), false);
  assert.equal(sortForCoordinator(subs, now)[0].id, 4);
  assert.equal(sortForCoordinator(subs, now)[1].id, 5);
});

test('«Собери группу» — от 3 человек без визита', () => {
  assert.deepEqual(findGroupVisits(subs), []);
  const more = subs.concat([{ nick: 'F-6', org_id: 'x', status: 'feedback_ready', visited: false }]);
  assert.deepEqual(findGroupVisits(more), [{ orgId: 'x', nicks: ['A-1', 'B-2', 'F-6'] }]);
});

test('номер и ссылка WhatsApp', () => {
  assert.equal(normalizePhone('8 (701) 123-45-67'), '77011234567');
  assert.equal(normalizePhone('+7 701 123 45 67'), '77011234567');
  assert.equal(normalizePhone('123'), null);
  assert.equal(buildWhatsAppLink('', 'x'), null);
  const text = buildForwardMessage({ nick: 'A-1', task: 'T', question: '', answer: 'Ответ' },
    { greeting: 'Здравствуйте', task: 'Задача', question: 'Вопрос', answer: 'Ответ', tips: '1) 2) 3)' });
  assert.ok(!text.includes('Вопрос:'));
  assert.ok(buildWhatsAppLink('87011234567', text).startsWith('https://wa.me/77011234567?text='));
});
