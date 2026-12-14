// Все запросы школьника к Supabase в одном месте.
// Для школьника НЕ грузим библиотеку supabase-js: хватает обычного fetch к REST API.
// Так первая загрузка остаётся лёгкой на слабом телефоне и плохой сети.

import { CONFIG } from '../config.js';

const TIMEOUT_MS = 15000; // дольше 15 секунд не ждём — никаких «вечных спиннеров»
const ORG_COLUMNS = 'id,interest,city,tag_with,tag_how,tag_where,name_kk,name_ru,worker_kk,worker_ru,path_kk,path_ru,' +
  'salary_min,salary_max,task_kk,task_ru,task_type,duration_min,voice_intro_path,voice_consent,is_demo,created_at';

// Ошибка с понятным кодом: network, timeout, personal_data, too_many, not_found, server…
// Код потом превращается в текст через i18n: t('error.' + code).
function apiError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

// Заголовки запроса: публичный ключ и формат JSON.
function buildHeaders(prefer) {
  const headers = { apikey: CONFIG.supabaseKey, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  return headers;
}

// Базовый запрос: добавляет ключ, ограничивает время, превращает ответ в JSON.
async function request(path, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(CONFIG.supabaseUrl + path, {
      method: options.method || 'GET',
      headers: buildHeaders(options.prefer),
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
      keepalive: options.keepalive || false
    });
  } catch (error) {
    throw apiError(error.name === 'AbortError' ? 'timeout' : 'network');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    let body = {};
    try { body = await response.json(); } catch (error) { body = {}; }
    const known = ['personal_data', 'too_many', 'not_found', 'bad_token', 'bad_nick', 'invalid'];
    throw apiError(known.includes(body.message) ? body.message : 'server');
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

// Вызов функции Postgres (submit_answer, my_submissions…).
function rpc(name, params) {
  return request('/rest/v1/rpc/' + name, { method: 'POST', body: params });
}

// ---------- Кэш в localStorage ----------
function readJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    return fallback;
  }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* память переполнена — не страшно */ }
}

// Список активных организаций. Последний удачный список сохраняется,
// чтобы сайт открывался и без сети. Возвращает { orgs, offline }.
export async function loadOrgs() {
  try {
    const orgs = await request('/rest/v1/orgs?select=' + ORG_COLUMNS + '&order=created_at.asc', {});
    writeJson('bk_orgs_cache', orgs);
    return { orgs, offline: false };
  } catch (error) {
    const cached = readJson('bk_orgs_cache', null);
    if (cached) return { orgs: cached, offline: true };
    throw error;
  }
}

// Мои ответы по токену. Тоже кэшируем для офлайна.
export async function loadMySubmissions(token) {
  try {
    const list = await rpc('my_submissions', { p_token: token });
    writeJson('bk_my_cache', list);
    return { list, offline: false };
  } catch (error) {
    if (error.code === 'network' || error.code === 'timeout') {
      return { list: readJson('bk_my_cache', []), offline: true };
    }
    throw error;
  }
}

// Отправка ответа. Если нет сети — кладём в очередь и вернём { queued: true }.
export async function submitAnswer(payload) {
  try {
    const id = await rpc('submit_answer', payload);
    return { id, queued: false };
  } catch (error) {
    if (error.code === 'network' || error.code === 'timeout') {
      const queue = readJson('bk_queue', []);
      queue.push({ payload, savedAt: new Date().toISOString() });
      writeJson('bk_queue', queue);
      return { queued: true };
    }
    throw error;
  }
}

// Ответы, которые ждут интернета.
export function getQueue() {
  return readJson('bk_queue', []);
}

// Пытается отправить очередь. Возвращает { sent, failed } — сколько ушло и сколько отклонено сервером.
export async function flushQueue() {
  const queue = getQueue();
  const left = [];
  let sent = 0;
  let failed = 0;
  for (const item of queue) {
    try {
      await rpc('submit_answer', item.payload);
      sent += 1;
    } catch (error) {
      if (error.code === 'network' || error.code === 'timeout') left.push(item);
      else failed += 1; // сервер отказал (например, лимит) — повторять бессмысленно
    }
  }
  writeJson('bk_queue', left);
  return { sent, failed };
}

export function rateSubmission(token, id, rating) {
  return rpc('rate_submission', { p_token: token, p_submission_id: id, p_rating: rating });
}

export function setReflection(token, id, reflection) {
  return rpc('set_reflection', { p_token: token, p_submission_id: id, p_reflection: reflection });
}

export function deleteMyData(token) {
  return rpc('delete_my_data', { p_token: token });
}

// Обезличенное событие воронки. Ошибки не показываем — метрика не должна мешать школьнику.
export function logEvent(step) {
  request('/rest/v1/events', { method: 'POST', body: { step }, prefer: 'return=minimal', keepalive: true })
    .catch(() => {});
}

// Ссылка на аудио. Пути, начинающиеся с «/», — демо-файлы самого сайта.
export function audioUrl(path, bucket) {
  if (!path) return null;
  if (path.startsWith('/')) return path;
  return CONFIG.supabaseUrl + '/storage/v1/object/public/' + bucket + '/' + encodeURIComponent(path);
}

// ---------- Внутренняя почта «ученик ↔ координатор» (по секретному токену) ----------
export function myMessages(token) {
  return rpc('my_messages', { p_token: token });
}

export function myUnread(token) {
  return rpc('my_unread', { p_token: token });
}

export function readMyMessages(token) {
  return rpc('read_my_messages', { p_token: token });
}

export function sendMessage(token, submissionId, body) {
  return rpc('send_message', { p_token: token, p_submission_id: submissionId, p_body: body });
}
