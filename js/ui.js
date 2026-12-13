// Маленькие помощники для интерфейса: создание элементов, значки, лестница, плеер, сообщения.

import { t } from './i18n.js';
import { STEPS } from './logic/ladder.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Создаёт элемент: el('p', { class: 'muted' }, 'текст', другойЭлемент).
// Текст вставляется как textContent — так невозможно случайно вставить чужой HTML (защита от XSS).
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const name of Object.keys(attrs || {})) {
    const value = attrs[name];
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, '');
    else node.setAttribute(name, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

// Значок из спрайта. Если передан label — значок «говорящий» (aria-label), иначе скрыт от скринридера.
export function icon(id, label, extraClass) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon' + (extraClass ? ' ' + extraClass : ''));
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '/icons/sprite.svg#' + id);
  svg.append(use);
  return svg;
}

const STEP_ICONS = { listen: 's-listen', try: 's-try', feedback: 's-feedback', visit: 's-visit' };

// Лестница из 4 ступеней. mini = маленькая версия для списка.
export function ladderView(state, mini) {
  const list = el('ol', { class: 'ladder' + (mini ? ' ladder-mini' : ''), 'aria-label': t('ladder.title') });
  for (const step of STEPS) {
    const done = state.done[step];
    const current = state.next === step;
    const status = done ? t('ladder.done') : current ? t('ladder.current') : t('ladder.future');
    const item = el('li', { class: done ? 'done' : current ? 'current' : '' },
      el('span', { class: 'dot' }, icon(done ? 'check' : STEP_ICONS[step])),
      el('span', {}, t('step.' + step)),
      el('span', { class: 'visually-hidden' }, ' — ' + status)
    );
    list.append(item);
  }
  return list;
}

// Плеер: встроенный <audio> (работает везде и доступен с клавиатуры) + ссылка «скачать»,
// если телефон не умеет играть формат (например, .ogg на старом iPhone).
export function audioPlayer(src, onPlay) {
  const audio = el('audio', { controls: true, preload: 'none', src });
  if (onPlay) audio.addEventListener('play', onPlay);
  const download = el('a', { href: src, download: '', class: 'small' }, icon('download', null, 'icon-sm'), ' ', t('audio.download'));
  return el('div', {}, audio, el('p', { class: 'hint' }, t('audio.hint'), ' ', download));
}

// Блок сообщения: kind = error | offline | ok.
export function notice(kind, text) {
  const iconId = kind === 'error' ? 'hide' : kind === 'offline' ? 'offline' : 'check';
  return el('div', { class: 'notice notice-' + kind, role: kind === 'error' ? 'alert' : 'status' }, icon(iconId), el('span', {}, text));
}

let toastTimer = null;
// Короткое всплывающее сообщение внизу экрана (озвучивается через aria-live).
export function toast(text) {
  const box = document.getElementById('toast');
  if (!box) return;
  box.textContent = text;
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 3500);
}

// Дата по-человечески: «14.12.2026».
export function formatDate(value) {
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return day + '.' + month + '.' + date.getFullYear();
}

// Копирует текст в буфер обмена. Возвращает true/false.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    return false;
  }
}

// Инициалы для монограммы: «Билал Абильмансур» → «БА».
export function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('');
}
