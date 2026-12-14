// Экраны «Профиль», «Вход», «Регистрация», «Забыли пароль», «Новый пароль»,
// а также тема (светлая/тёмная) и синхронизация данных с аккаунтом.

import { CONFIG } from '../config.js';
import { t, getLang, loadLang } from './i18n.js';
import { el, icon, notice, toast, copyText } from './ui.js';
import { getItem, setItem, removeItem, onChange } from './store.js';
import * as auth from './auth.js';
import * as api from './api.js';
import * as social from './social.js';
import { formatRecoveryCode, parseRecoveryCode, generateToken } from './logic/token.js';
import { generateNick } from './logic/nick.js';
import { mergeState } from './logic/account.js';

// ctx — функции из app.js: route(), updateHeader(), resetMy().
let ctx = null;
export function setupAccount(context) {
  ctx = context;
}

// ---------- Тема ----------
// value: light | dark | auto («как в системе»).
export function applyTheme(value) {
  let mode = value;
  if (mode !== 'light' && mode !== 'dark') {
    mode = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = mode === 'dark' ? '#15171A' : '#F6F1E7';
}

export function currentThemeMode() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

// ---------- Синхронизация с аккаунтом ----------
// Какие поля аккаунта соответствуют каким ключам localStorage.
const LOCAL_KEYS = {
  nick: 'bk_nick', age_group: 'bk_age', lang: 'bk_lang', city: 'bk_city', theme: 'bk_theme',
  interest: 'bk_interest', profile: 'bk_profile', favorites: 'bk_favorites', listened: 'bk_listened', token: 'bk_token'
};

function readLocal() {
  const state = {};
  for (const field of Object.keys(LOCAL_KEYS)) state[field] = getItem(LOCAL_KEYS[field], null);
  if (!Array.isArray(state.favorites)) state.favorites = [];
  if (!Array.isArray(state.listened)) state.listened = [];
  if (!state.profile) state.profile = {};
  return state;
}

// Записываем напрямую в localStorage (без onChange), чтобы не отправлять те же данные обратно.
function writeLocal(state) {
  for (const field of Object.keys(LOCAL_KEYS)) {
    if (state[field] !== null && state[field] !== undefined) localStorage.setItem(LOCAL_KEYS[field], JSON.stringify(state[field]));
  }
}

// Вход выполнен: забираем данные аккаунта, объединяем с телефоном и сохраняем обратно.
export async function syncAccount() {
  if (!auth.currentUser()) return;
  try {
    const remote = await auth.loadAccount();
    const merged = mergeState(readLocal(), remote);
    if (merged.mergeFrom) await auth.mergeTokens(merged.mergeFrom, merged.token).catch(() => {});
    delete merged.mergeFrom;
    writeLocal(merged);
    if (remote && remote.token) localStorage.setItem('bk_has_subs', 'true');
    await auth.saveAccount(readLocal());
    if (merged.lang && merged.lang !== getLang()) await loadLang(merged.lang);
    applyTheme(merged.theme || 'auto');
  } catch (error) {
    /* нет сети — синхронизируем в следующий раз */
  }
}

// Изменения на телефоне через 1,5 секунды отправляются в аккаунт.
let pushTimer = null;
onChange((key) => {
  if (!auth.currentUser() || !Object.values(LOCAL_KEYS).includes(key)) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => auth.saveAccount(readLocal()).catch(() => {}), 1500);
});

// ---------- Общие кусочки ----------
function segmented(options, current, onPick, label) {
  const box = el('div', { class: 'segmented', role: 'group', 'aria-label': label });
  for (const [value, text] of options) {
    box.append(el('button', { type: 'button', 'aria-pressed': value === current ? 'true' : 'false', onclick: () => onPick(value) }, text));
  }
  return box;
}

function authErrorText(error) {
  return t('auth.error.' + error.code) !== 'auth.error.' + error.code ? t('auth.error.' + error.code) : t('error.server');
}

// ---------- Код восстановления и удаление данных (без аккаунта) ----------
function recoveryBlock() {
  const code = formatRecoveryCode(getItem('bk_token'));
  const input = el('input', { type: 'text', id: 'restore', autocomplete: 'off', spellcheck: 'false', placeholder: '0000-0000-…' });
  const message = el('div', { 'aria-live': 'polite' });
  const restore = async () => {
    message.replaceChildren();
    const newToken = parseRecoveryCode(input.value);
    if (!newToken) { message.append(notice('error', t('my.code_invalid'))); return; }
    try {
      const result = await api.loadMySubmissions(newToken);
      if (!result.list || result.list.length === 0) { message.append(notice('error', t('my.code_empty'))); return; }
      setItem('bk_token', newToken);
      setItem('bk_has_subs', true);
      setItem('bk_nick', result.list[0].nick);
      ctx.resetMy();
      ctx.updateHeader();
      toast(t('my.code_restored'));
      location.hash = '#/my';
    } catch (error) {
      message.append(notice('error', t('error.' + error.code)));
    }
  };
  return el('div', { class: 'card' },
    el('h2', { class: 'row', style: 'margin-top:0' }, icon('key'), t('my.code_title')),
    el('p', { class: 'small' }, t('my.code_text')),
    el('p', { class: 'code' }, code),
    el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => toast(await copyText(code) ? t('common.copied') : t('common.copy_failed')) }, icon('copy', null, 'icon-sm'), t('common.copy')),
    el('details', { style: 'margin-top:12px' },
      el('summary', {}, t('my.code_other')),
      el('label', { for: 'restore' }, t('my.code_enter')), input,
      el('button', { class: 'btn btn-sm', style: 'margin-top:8px', onclick: restore }, t('my.code_open')),
      message));
}

function deleteBlock() {
  const remove = async () => {
    if (!confirm(t('my.delete_confirm'))) return;
    try {
      await api.deleteMyData(getItem('bk_token'));
      for (const key of ['bk_token', 'bk_nick', 'bk_profile', 'bk_listened', 'bk_favorites', 'bk_queue', 'bk_my_cache', 'bk_has_subs', 'bk_reflect_done']) removeItem(key);
      setItem('bk_nick', generateNick(getLang()));
      setItem('bk_token', generateToken());
      ctx.resetMy();
      ctx.updateHeader();
      toast(t('my.deleted'));
      ctx.route();
    } catch (error) {
      toast(t('error.' + error.code));
    }
  };
  return el('div', { class: 'card' },
    el('h2', { style: 'margin-top:0' }, t('my.delete_title')),
    el('p', { class: 'small' }, t('my.delete_text')),
    el('button', { class: 'btn btn-danger', onclick: remove }, icon('delete'), t('my.delete')));
}

// ---------- Профиль ----------
export function renderProfile() {
  const user = auth.currentUser();
  const lang = getLang();

  const account = el('div', { class: 'card' }, el('h2', { class: 'row', style: 'margin-top:0' }, icon('mail'), t('acc.title')));
  if (user) {
    account.append(
      el('p', {}, t('acc.signed_in'), ' ', el('strong', {}, user.email)),
      el('p', { class: 'small muted row' }, icon('check', null, 'icon-sm'), t('acc.synced')),
      el('div', { class: 'row' },
        el('button', { class: 'btn btn-quiet', onclick: async () => { await auth.signOut(); social.forgetProfile(); toast(t('acc.signed_out')); location.hash = '#/home'; } }, icon('logout'), t('acc.sign_out')),
        el('button', { class: 'btn btn-danger', onclick: async () => {
          if (!confirm(t('acc.delete_confirm'))) return;
          try {
            const profile = await social.myProfile(true).catch(() => null);
            if (profile && profile.avatar_path) await social.deleteAvatar(profile.avatar_path);
            await auth.deleteAccount();
            social.forgetProfile();
            for (const key of ['bk_token', 'bk_profile', 'bk_listened', 'bk_favorites', 'bk_my_cache', 'bk_has_subs']) removeItem(key);
            setItem('bk_token', generateToken());
            ctx.resetMy();
            toast(t('acc.deleted'));
            ctx.route();
          } catch (error) { toast(authErrorText(error)); }
        } }, icon('delete'), t('acc.delete'))));
  } else {
    account.append(
      el('p', { class: 'small' }, t('acc.why')),
      el('div', { class: 'row' },
        el('a', { class: 'btn', href: '#/login' }, t('acc.sign_in')),
        el('a', { class: 'btn btn-ghost', href: '#/signup' }, t('acc.sign_up'))));
  }

  const citySelect = el('select', { id: 'city-select', onchange: (event) => { setItem('bk_city', event.target.value); ctx.updateHeader(); toast(t('c.saved')); } });
  for (const city of CONFIG.cities) citySelect.append(el('option', { value: city.id, selected: getItem('bk_city') === city.id }, city[lang]));

  const settings = el('div', { class: 'card' },
    el('h2', { class: 'row', style: 'margin-top:0' }, icon('settings'), t('set.title')),
    el('p', { style: 'margin:12px 0 6px;font-weight:600' }, t('set.theme')),
    segmented([['light', t('set.light')], ['dark', t('set.dark')], ['auto', t('set.auto')]], getItem('bk_theme', 'auto'), (value) => {
      setItem('bk_theme', value); applyTheme(value); ctx.updateHeader(); ctx.route();
    }, t('set.theme')),
    el('p', { style: 'margin:16px 0 6px;font-weight:600' }, t('lang.choose')),
    segmented([['kk', 'Қазақша'], ['ru', 'Русский']], lang, async (value) => {
      setItem('bk_lang', value); await loadLang(value); ctx.updateHeader(); ctx.route();
    }, t('lang.choose')),
    el('label', { for: 'city-select' }, t('set.city')), citySelect,
    el('p', { style: 'margin:16px 0 6px;font-weight:600' }, t('age.title')),
    segmented([['14-15', '14–15'], ['16-17', '16–17']], getItem('bk_age'), (value) => { setItem('bk_age', value); ctx.route(); }, t('age.title')));

  const links = el('ul', { class: 'list-plain' });
  for (const [href, iconId, key] of [['#/saved', 'bookmark', 'tab.saved'], ['#/privacy', 'lock', 'nav.privacy'], ['#/team', 'group', 'nav.team'], ['/coordinator.html', 'person', 'nav.coordinator']]) {
    links.append(el('li', {}, el('a', { href }, icon(iconId), t(key), el('span', { class: 'end' }, icon('next', null, 'icon-sm')))));
  }

  return el('section', {},
    user ? el('a', { href: '#/profile', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back')) : null,
    el('h1', { style: 'margin-top:12px' }, user ? t('set.title') : t('profile.title')),
    el('p', { class: 'row' }, icon('person'), el('span', {}, t('age.your_nick'), ' ', el('strong', {}, getItem('bk_nick')))),
    account, settings, recoveryBlock(), deleteBlock(),
    el('div', { class: 'card' }, links));
}

// ---------- Вход / регистрация ----------
function authForm({ title, intro, fields, submitText, onSubmit, footer }) {
  const message = el('div', { 'aria-live': 'assertive' });
  const button = el('button', { class: 'btn btn-wide', type: 'submit', style: 'margin-top:16px' }, submitText);
  const handle = async (event) => {
    event.preventDefault();
    message.replaceChildren();
    button.disabled = true;
    try {
      await onSubmit(message);
    } catch (error) {
      message.append(notice('error', authErrorText(error)));
    }
    button.disabled = false;
  };
  return el('section', {},
    el('a', { href: '#/profile', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back')),
    el('h1', { style: 'margin-top:12px' }, title),
    intro ? el('p', { class: 'muted' }, intro) : null,
    el('form', { onsubmit: handle, novalidate: true }, ...fields, message, button),
    footer || null);
}

function emailField() {
  return el('input', { type: 'email', id: 'auth-email', autocomplete: 'email', required: true, inputmode: 'email' });
}

export function renderLogin() {
  const email = emailField();
  const password = el('input', { type: 'password', id: 'auth-pass', autocomplete: 'current-password', required: true });
  return authForm({
    title: t('acc.sign_in'),
    intro: t('acc.why'),
    fields: [el('label', { for: 'auth-email' }, t('c.email')), email, el('label', { for: 'auth-pass' }, t('c.password')), password],
    submitText: t('acc.sign_in'),
    onSubmit: async () => {
      await auth.signIn(email.value.trim(), password.value);
      social.forgetProfile();
      await syncAccount();
      ctx.resetMy();
      ctx.updateHeader();
      toast(t('acc.welcome'));
      const profile = await social.myProfile().catch(() => null);
      location.hash = profile ? '#/profile' : '#/setup';
    },
    footer: el('p', { class: 'row', style: 'margin-top:16px;flex-wrap:wrap' },
      el('a', { href: '#/signup' }, t('acc.no_account')), el('a', { href: '#/forgot' }, t('acc.forgot')))
  });
}

export function renderSignup() {
  const email = emailField();
  const password = el('input', { type: 'password', id: 'auth-pass', autocomplete: 'new-password', required: true, minlength: 8 });
  const consent = el('input', { type: 'checkbox', id: 'auth-consent' });
  return authForm({
    title: t('acc.sign_up'),
    intro: t('acc.signup_intro'),
    fields: [
      el('label', { for: 'auth-email' }, t('c.email')), email,
      el('label', { for: 'auth-pass' }, t('c.password'), el('span', { class: 'hint', style: 'display:block' }, t('acc.pass_hint'))), password,
      el('label', { class: 'check', for: 'auth-consent' }, consent, el('span', {}, t('acc.consent')))
    ],
    submitText: t('acc.sign_up'),
    onSubmit: async (message) => {
      if (!consent.checked) { message.append(notice('error', t('consent.required_acc'))); return; }
      if (password.value.length < 8) { message.append(notice('error', t('auth.error.weak_password'))); return; }
      await auth.signUp(email.value.trim(), password.value);
      social.forgetProfile();
      await syncAccount();
      ctx.resetMy();
      ctx.updateHeader();
      toast(t('acc.welcome'));
      location.hash = '#/setup';
    },
    footer: el('p', { style: 'margin-top:16px' }, el('a', { href: '#/login' }, t('acc.have_account')))
  });
}

export function renderForgot() {
  const email = emailField();
  return authForm({
    title: t('acc.forgot'),
    intro: t('acc.forgot_intro'),
    fields: [el('label', { for: 'auth-email' }, t('c.email')), email],
    submitText: t('acc.send_link'),
    onSubmit: async (message) => {
      await auth.sendPasswordReset(email.value.trim());
      message.append(notice('ok', t('acc.link_sent')));
    }
  });
}

export function renderNewPassword() {
  const password = el('input', { type: 'password', id: 'auth-pass', autocomplete: 'new-password', minlength: 8 });
  return authForm({
    title: t('acc.new_pass'),
    fields: [el('label', { for: 'auth-pass' }, t('c.password'), el('span', { class: 'hint', style: 'display:block' }, t('acc.pass_hint'))), password],
    submitText: t('c.save'),
    onSubmit: async (message) => {
      if (password.value.length < 8) { message.append(notice('error', t('auth.error.weak_password'))); return; }
      await auth.updatePassword(password.value);
      toast(t('acc.pass_changed'));
      location.hash = '#/profile';
    }
  });
}
