// Календарь: сетка месяца, события ученика и координатора, файл .ics для календаря телефона.
// Без интерфейса — проверяется тестами (tests/calendar.test.js).

export const ANSWER_HOURS = 48;   // координатор отвечает на заявку ученика за 48 часов

// Ключ дня по местному времени: «2026-12-14».
export function dayKey(value) {
  const date = new Date(value);
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

// Сетка месяца: недели с понедельника. month — 0…11.
export function monthMatrix(year, month) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const week = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      week.push({ key: dayKey(date), day: date.getDate(), inMonth: date.getMonth() === month });
    }
    if (w >= 4 && !week.some((cell) => cell.inMonth)) break;
    weeks.push(week);
  }
  return weeks;
}

export function groupByDay(events) {
  const map = new Map();
  for (const event of events) {
    const key = dayKey(event.at);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(event);
  }
  for (const list of map.values()) list.sort((a, b) => new Date(a.at) - new Date(b.at));
  return map;
}

export function deadlineOf(submission) {
  return new Date(new Date(submission.created_at).getTime() + ANSWER_HOURS * 3600000).toISOString();
}

// События ученика: назначенные встречи и «отзыв придёт до…».
export function studentEvents(subs, nameOf) {
  const events = [];
  for (const sub of subs || []) {
    const title = nameOf(sub);
    if (sub.meeting_at) events.push({ type: 'meeting', at: sub.meeting_at, title, format: sub.meeting_format, place: sub.meeting_place, id: sub.id });
    if (sub.status !== 'feedback_ready') events.push({ type: 'feedback_due', at: deadlineOf(sub), title, id: sub.id });
  }
  return events;
}

// События координатора: срок ответа на каждую заявку (просрочено или нет) и встречи.
export function coordinatorEvents(subs, nameOf, now = Date.now()) {
  const events = [];
  for (const sub of subs || []) {
    const title = nameOf(sub) + ' · ' + sub.nick;
    if (sub.status !== 'feedback_ready') {
      const at = deadlineOf(sub);
      events.push({ type: new Date(at).getTime() < now ? 'overdue' : 'deadline', at, title, id: sub.id });
    }
    if (sub.meeting_at) events.push({ type: 'meeting', at: sub.meeting_at, title, format: sub.meeting_format, place: sub.meeting_place, id: sub.id });
  }
  return events;
}

// Ближайшие события (с сегодняшнего дня), по времени.
export function upcoming(events, now = Date.now(), limit = 10) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return events.filter((event) => new Date(event.at) >= today).sort((a, b) => new Date(a.at) - new Date(b.at)).slice(0, limit);
}

// Файл .ics: встреча открывается в календаре телефона (Google, Apple, Samsung).
export function toICS(event, minutes = 60) {
  const stamp = (date) => new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const clean = (text) => String(text || '').replace(/[\\,;]/g, (c) => '\\' + c).replace(/\n/g, ' ');
  const end = new Date(new Date(event.at).getTime() + minutes * 60000);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FOMO//RU', 'BEGIN:VEVENT',
    'UID:' + event.id + '@fomo', 'DTSTAMP:' + stamp(Date.now()), 'DTSTART:' + stamp(event.at), 'DTEND:' + stamp(end),
    'SUMMARY:' + clean(event.title), 'LOCATION:' + clean(event.place), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
