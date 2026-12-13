// «Паспорт проб»: какие данные попадут на картинку. Рисование — в js/passport-draw.js.
// Без имени и фото: только ник, пробы, ступени, даты и совет.

import { getLadderState } from './ladder.js';

// Собирает строки паспорта из ответов школьника.
// orgNames — функция, которая по ответу возвращает название организации на нужном языке.
export function buildPassport(nick, submissions, orgName) {
  const rows = [];
  let quote = null;
  for (const item of submissions) {
    const state = getLadderState({ hasVoice: false, listened: true, submission: item });
    const stepsDone = Object.values(state.done).filter(Boolean).length;
    rows.push({ name: orgName(item), date: String(item.created_at).slice(0, 10), stepsDone });
    if (!quote && item.advice_quote) quote = item.advice_quote;
  }
  return { nick, rows: rows.slice(0, 6), quote };
}

// Разбивает текст на строки не длиннее maxChars символов (по словам).
export function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? line + ' ' + word : word;
    if (candidate.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}
