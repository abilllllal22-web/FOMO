// Календарь на экране: сетка месяца с отметками событий и список дел выбранного дня.
// Используется и школьником (#/calendar), и координатором (вкладка «Календарь»).

import { t, getLang } from './i18n.js';
import { el, icon } from './ui.js';
import { monthMatrix, groupByDay, dayKey, toICS } from './logic/calendar.js';

const TYPE_ICONS = { meeting: 'group', feedback_due: 's-feedback', deadline: 'clock', overdue: 'clock' };

function locale() {
  return getLang() === 'kk' ? 'kk-KZ' : 'ru-RU';
}

export function timeOf(value) {
  return new Date(value).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

export function dateOf(value) {
  return new Date(value).toLocaleDateString(locale(), { day: 'numeric', month: 'long', weekday: 'short' });
}

// Кнопка «Добавить в календарь телефона»: скачивает файл .ics.
export function icsButton(event) {
  return el('button', { type: 'button', class: 'btn btn-quiet btn-sm', onclick: () => {
    const url = URL.createObjectURL(new Blob([toICS(event)], { type: 'text/calendar' }));
    const link = el('a', { href: url, download: 'fomo-' + dayKey(event.at) + '.ics' });
    document.body.append(link);
    link.click();
    link.remove();
  } }, icon('download', null, 'icon-sm'), t('cal.add_phone'));
}

// Одна строка события.
export function eventRow(event, extra, withDate) {
  const details = [];
  if (event.format) details.push(t('cal.format_' + event.format));
  if (event.place) details.push(event.place);
  return el('li', { class: 'cal-event cal-' + event.type },
    icon(TYPE_ICONS[event.type] || 'clock'),
    el('div', {},
      el('strong', {}, withDate ? dateOf(event.at) + ', ' : '', timeOf(event.at), ' · ', t('cal.type_' + event.type)),
      el('span', { class: 'small', style: 'display:block' }, event.title),
      details.length ? el('span', { class: 'small muted', style: 'display:block' }, details.join(' · ')) : null,
      extra ? extra(event) : null));
}

// events: [{ type, at, title, … }]. extra(event) — дополнительная кнопка под событием.
export function calendarView(events, extra) {
  const byDay = groupByDay(events);
  const today = new Date();
  let year = today.getFullYear();
  let month = today.getMonth();
  let selected = dayKey(today);
  const box = el('div', { class: 'calendar' });

  const draw = () => {
    const monthName = new Date(year, month, 1).toLocaleDateString(locale(), { month: 'long' });
    const title = monthName.charAt(0).toUpperCase() + monthName.slice(1) + ' ' + year;
    const grid = el('div', { class: 'cal-grid', role: 'grid', 'aria-label': title });
    const weekStart = new Date(2026, 10, 30);   // понедельник — для подписей дней недели
    for (let i = 0; i < 7; i++) {
      grid.append(el('span', { class: 'cal-wd', 'aria-hidden': 'true' },
        new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i).toLocaleDateString(locale(), { weekday: 'short' })));
    }
    for (const cell of monthMatrix(year, month).flat()) {
      const list = byDay.get(cell.key) || [];
      const types = [...new Set(list.map((event) => event.type))];
      grid.append(el('button', {
        type: 'button',
        class: 'cal-day' + (cell.inMonth ? '' : ' out') + (cell.key === dayKey(today) ? ' today' : '') + (cell.key === selected ? ' selected' : ''),
        'aria-pressed': cell.key === selected ? 'true' : 'false',
        'aria-label': cell.day + (list.length ? ' — ' + t('cal.events', { n: list.length }) : ''),
        onclick: () => { selected = cell.key; draw(); }
      }, el('span', {}, String(cell.day)), el('span', { class: 'cal-dots' }, ...types.map((type) => el('i', { class: 'dot-' + type })))));
    }
    const dayEvents = byDay.get(selected) || [];
    box.replaceChildren(
      el('div', { class: 'cal-head' },
        el('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'aria-label': t('cal.prev'), onclick: () => { month--; if (month < 0) { month = 11; year--; } draw(); } }, icon('back', null, 'icon-sm')),
        el('strong', { class: 'cal-title' }, title),
        el('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'aria-label': t('cal.next'), onclick: () => { month++; if (month > 11) { month = 0; year++; } draw(); } }, icon('next', null, 'icon-sm'))),
      grid,
      el('h3', {}, dateOf(selected + 'T12:00:00')),
      dayEvents.length ? el('ul', { class: 'cal-list' }, ...dayEvents.map((event) => eventRow(event, extra))) : el('p', { class: 'small muted' }, t('cal.day_empty')));
  };
  draw();
  return box;
}
