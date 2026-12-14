// Аккаунты через Supabase Auth: регистрация и вход по почте и паролю.
// Без библиотеки — обычные fetch-запросы к /auth/v1, чтобы сайт оставался лёгким.
// Аккаунт НЕОБЯЗАТЕЛЕН: без него всё работает по секретному токену на телефоне.

import { CONFIG } from '../config.js';

const SESSION_KEY = 'bk_session';

function authError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function readSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch (error) { return null; }
}

// Сохраняет сессию: токен доступа (живёт ~1 час), токен обновления, пользователь.
function saveSession(data) {
  const session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
    user: { id: data.user.id, email: data.user.email }
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

// Текущий пользователь или null.
export function currentUser() {
  const session = readSession();
  return session ? session.user : null;
}

// Запрос к /auth/v1. Ошибки превращаем в понятные коды для i18n.
async function authRequest(path, body, method, accessToken) {
  let response;
  try {
    const headers = { apikey: CONFIG.supabaseKey, 'Content-Type': 'application/json' };
    if (accessToken) headers.Authorization = 'Bearer ' + accessToken;
    response = await fetch(CONFIG.supabaseUrl + '/auth/v1/' + path, {
      method: method || 'POST', headers, body: body ? JSON.stringify(body) : undefined
    });
  } catch (error) {
    throw authError('network');
  }
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const code = data.error_code || data.error || 'server';
    const known = ['invalid_credentials', 'email_not_confirmed', 'user_already_exists', 'email_exists',
      'weak_password', 'over_email_send_rate_limit', 'over_request_rate_limit', 'validation_failed', 'invalid_grant'];
    throw authError(known.includes(code) ? code : 'server');
  }
  return data;
}

// Куда Supabase вернёт пользователя после письма (подтверждение / сброс пароля).
function redirectUrl() {
  return encodeURIComponent(location.origin + '/');
}

// Регистрация без письма: аккаунт создаёт функция базы register_account (сразу подтверждённым),
// затем обычный вход. Встроенная почта Supabase слишком медленная и с лимитом писем в час.
export async function signUp(email, password) {
  let response;
  try {
    response = await fetch(CONFIG.supabaseUrl + '/rest/v1/rpc/register_account', {
      method: 'POST',
      headers: { apikey: CONFIG.supabaseKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_email: email, p_password: password })
    });
  } catch (error) {
    throw authError('network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const known = ['invalid_email', 'weak_password', 'rate_limited', 'user_already_exists'];
    throw authError(known.includes(data.message) ? data.message : 'server');
  }
  await signIn(email, password);
  return { needsConfirm: false };
}

export async function signIn(email, password) {
  const data = await authRequest('token?grant_type=password', { email, password });
  return saveSession(data);
}

export async function sendPasswordReset(email) {
  await authRequest('recover?redirect_to=' + redirectUrl(), { email });
}

// Новый пароль (после перехода по ссылке «сбросить пароль»).
export async function updatePassword(password) {
  const token = await accessToken();
  if (!token) throw authError('invalid_grant');
  await authRequest('user', { password }, 'PUT', token);
}

export async function signOut() {
  const session = readSession();
  clearSession();
  if (session) authRequest('logout', null, 'POST', session.access_token).catch(() => {});
}

// Возвращает действующий токен доступа, при необходимости обновляет его.
export async function accessToken() {
  const session = readSession();
  if (!session) return null;
  if (session.expires_at * 1000 - 60000 > Date.now()) return session.access_token;
  try {
    const data = await authRequest('token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    return saveSession(data).access_token;
  } catch (error) {
    if (error.code !== 'network') clearSession();
    return null;
  }
}

// После перехода по ссылке из письма Supabase кладёт токены в адрес: #access_token=…&type=…
// Забираем их, сохраняем сессию и возвращаем тип ссылки (signup / recovery) или null.
export async function consumeRedirect() {
  if (!location.hash.includes('access_token=')) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get('access_token');
  const user = await authRequest('user', null, 'GET', token);
  saveSession({
    access_token: token,
    refresh_token: params.get('refresh_token'),
    expires_in: Number(params.get('expires_in')) || 3600,
    user
  });
  history.replaceState(null, '', location.pathname);
  return params.get('type');
}

// Коды ошибок базы, которые показываем человеку понятным текстом.
const DB_ERRORS = ['personal_data', 'contacts', 'rate_limited', 'forbidden', 'invalid', 'no_profile', 'not_signed_in'];

// Запрос к таблицам/функциям от имени вошедшего пользователя.
export async function userRest(path, options = {}) {
  const token = await accessToken();
  if (!token) throw authError('invalid_grant');
  const headers = { apikey: CONFIG.supabaseKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (options.prefer) headers.Prefer = options.prefer;
  if (options.contentType) headers['Content-Type'] = options.contentType;
  const body = options.raw || (options.body ? JSON.stringify(options.body) : undefined);
  let response;
  try {
    response = await fetch(CONFIG.supabaseUrl + path, { method: options.method || 'GET', headers, body });
  } catch (error) {
    throw authError('network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (data.code === '23505') throw authError('nick_taken');          // такой ник уже есть
    if (data.code === '23514' || data.code === '22P02') throw authError('invalid');
    throw authError(DB_ERRORS.includes(data.message) ? data.message : 'server');
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

// Данные аккаунта (настройки, избранное, профиль подсказок, токен ответов).
export async function loadAccount() {
  const rows = await userRest('/rest/v1/accounts?select=*', {});
  return rows && rows.length ? rows[0] : null;
}

export async function saveAccount(state) {
  const user = currentUser();
  if (!user) return;
  await userRest('/rest/v1/accounts', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: { ...state, user_id: user.id, updated_at: new Date().toISOString() }
  });
}

export function mergeTokens(fromToken, toToken) {
  return userRest('/rest/v1/rpc/merge_tokens', { method: 'POST', body: { p_from_token: fromToken, p_to_token: toToken } });
}

export async function deleteAccount() {
  await userRest('/rest/v1/rpc/delete_my_account', { method: 'POST', body: {} });
  clearSession();
}
