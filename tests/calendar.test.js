import test from 'node:test';
import assert from 'node:assert/strict';
import { monthMatrix, groupByDay, studentEvents, coordinatorEvents, upcoming, toICS, deadlineOf } from '../js/logic/calendar.js';

test('сетка месяца: с понедельника, декабрь 2026', () => {
  const weeks = monthMatrix(2026, 11);
  assert.equal(weeks[0][0].key, '2026-11-30');      // 1 декабря 2026 — вторник
  assert.equal(weeks[0][1].key, '2026-12-01');
  assert.ok(weeks.every((week) => week.length === 7));
  assert.ok(weeks.flat().filter((cell) => cell.inMonth).length === 31);
});

test('события ученика и координатора', () => {
  const subs = [
    { id: '1', nick: 'Кулан-7', status: 'sent', created_at: '2026-12-10T10:00:00Z' },
    { id: '2', nick: 'Барс-3', status: 'feedback_ready', created_at: '2026-12-11T10:00:00Z', meeting_at: '2026-12-20T09:00:00Z', meeting_format: 'offline', meeting_place: 'ул. Абая, 1' }
  ];
  const name = (sub) => 'Проба ' + sub.id;
  const student = studentEvents(subs, name);
  assert.deepEqual(student.map((e) => e.type).sort(), ['feedback_due', 'meeting']);
  assert.equal(deadlineOf(subs[0]), '2026-12-12T10:00:00.000Z');
  const coord = coordinatorEvents(subs, name, Date.parse('2026-12-14T00:00:00Z'));
  assert.equal(coord.find((e) => e.id === '1').type, 'overdue');
  assert.equal(groupByDay(coord).size, 2);
  assert.equal(upcoming(coord, Date.parse('2026-12-14T00:00:00Z')).length, 1);
});

test('файл .ics для календаря телефона', () => {
  const ics = toICS({ id: 'x', at: '2026-12-20T09:00:00Z', title: 'Встреча, проба', place: 'ул. Абая; 1' });
  assert.match(ics, /DTSTART:20261220T090000Z/);
  assert.match(ics, /DTEND:20261220T100000Z/);
  assert.match(ics, /SUMMARY:Встреча\\, проба/);
  assert.match(ics, /LOCATION:ул\. Абая\\; 1/);
});
