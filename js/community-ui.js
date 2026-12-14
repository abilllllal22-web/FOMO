// Экраны профиля-портфолио и сообществ:
// #/setup — создать/изменить профиль (ник, аватар, интересы), #/profile — моё портфолио,
// #/u/:id — профиль другого человека, #/community — список сообществ, #/c/:id — лента сообщества,
// #/mentor — заявка «стать наставником», #/new-community — сообщество наставника.
//
// Безопасность для подростков: сообщества только для вошедших, личных сообщений нет,
// контакты (телефон, почта, мессенджеры) запрещены и в браузере, и в базе, есть кнопка «Пожаловаться»,
// наставников проверяет координатор.

import { CONFIG } from '../config.js';
import { t, getLang } from './i18n.js';
import { el, icon, notice, toast, formatDate, copyText } from './ui.js';
import { getItem } from './store.js';
import * as auth from './auth.js';
import * as social from './social.js';
import { findPersonalData } from './logic/pii.js';
import { nickError, normalizeLink, hasContacts, portfolioStats, computeBadges, timeAgo, initialOf } from './logic/social.js';

const INTERESTS = ['medicine', 'mining', 'tech', 'energy', 'construction', 'transport', 'education', 'it', 'service', 'agro', 'creative', 'public'];
const STEP_KEYS = { try: 'step.try', feedback: 'step.feedback', visit: 'step.visit' };
const REPORT_REASONS = ['spam', 'rude', 'contacts', 'danger', 'other'];
const BADGE_ICONS = { first_try: 's-try', feedback: 's-feedback', explorer: 'search', visit: 's-visit', helper: 'chat', mentor: 'shield' };

// ctx — функции из app.js: route(), sharePassport().
let ctx = null;
export function setupCommunity(context) {
  ctx = context;
}

function errorText(error) {
  const code = error.code || 'server';
  for (const key of ['social.error.' + code, 'error.' + code, 'auth.error.' + code]) {
    const text = t(key);
    if (text !== key) return text;
  }
  return t('error.server');
}

function cityName(id) {
  const city = CONFIG.cities.find((item) => item.id === id);
  return city ? city[getLang()] : '';
}

function timeLabel(value) {
  const ago = timeAgo(value);
  return ago.key === 'date' ? formatDate(value) : t('time.' + ago.key, { n: ago.n });
}

// Аватар: фото из хранилища или цветной круг с первой буквой ника.
export function avatarView(profile, size) {
  const px = size || 40;
  const style = 'width:' + px + 'px;height:' + px + 'px;font-size:' + Math.round(px * 0.45) + 'px';
  if (profile && profile.avatar_path) {
    return el('img', { class: 'avatar', src: social.avatarUrl(profile.avatar_path), alt: '', width: px, height: px, style, loading: 'lazy' });
  }
  return el('span', { class: 'avatar avatar-c' + ((profile && profile.avatar_color) || 0), style, 'aria-hidden': 'true' }, initialOf(profile && profile.nick));
}

function mentorBadge(org) {
  return el('span', { class: 'badge badge-mentor' }, icon('shield', null, 'icon-sm'), t('mentor.badge'), org ? ' · ' + org : '');
}

function needLogin(textKey) {
  return el('section', {},
    el('div', { class: 'hero' },
      el('h1', {}, t('cm.title')),
      el('p', {}, t(textKey || 'cm.login_text')),
      el('div', { class: 'row', style: 'flex-wrap:wrap' },
        el('a', { class: 'btn', href: '#/signup' }, t('acc.sign_up')),
        el('a', { class: 'btn btn-ghost', href: '#/login' }, t('acc.sign_in')))),
    el('h2', {}, t('cm.what_inside')),
    el('ul', { class: 'facts' },
      el('li', {}, icon('group'), el('span', {}, t('cm.inside_1'))),
      el('li', {}, icon('shield'), el('span', {}, t('cm.inside_2'))),
      el('li', {}, icon('lock'), el('span', {}, t('cm.inside_3')))));
}

// Профиль обязателен для сообществ: без него — на экран настройки.
async function requireProfile() {
  if (!auth.currentUser()) return { screen: needLogin() };
  const profile = await social.myProfile();
  if (!profile) {
    location.hash = '#/setup';
    return { screen: el('p', { class: 'loading' }, t('common.loading')) };
  }
  return { profile };
}

// ---------- Картинка для аватара: обрезаем до квадрата 256×256 прямо в браузере ----------
async function shrinkImage(file) {
  if (!file.type.startsWith('image/')) throw Object.assign(new Error('image_type'), { code: 'image_type' });
  if (file.size > 15 * 1024 * 1024) throw Object.assign(new Error('image_big'), { code: 'image_big' });
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85));
  if (!blob || blob.type !== 'image/webp') blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return blob;
}

// ---------- #/setup: создать или изменить профиль ----------
export async function renderSetup() {
  if (!auth.currentUser()) { location.hash = '#/login'; return el('p', {}, ''); }
  const existing = await social.myProfile(true);
  const lang = getLang();
  const state = {
    avatar_path: existing ? existing.avatar_path : null,
    avatar_color: existing ? existing.avatar_color : Math.floor(Math.random() * 8),
    interests: new Set(existing ? existing.interests : (getItem('bk_interest') ? [getItem('bk_interest')] : [])),
    newBlob: null
  };

  const nick = el('input', { id: 'pf-nick', type: 'text', maxlength: 24, autocomplete: 'nickname', spellcheck: 'false',
    value: existing ? existing.nick : (getItem('bk_nick') || '') });
  const goal = el('input', { id: 'pf-goal', type: 'text', maxlength: 120, value: existing ? existing.goal : '', placeholder: t('pf.goal_ph') });
  const bio = el('textarea', { id: 'pf-bio', maxlength: 300, rows: 3, placeholder: t('pf.bio_ph') }, existing ? existing.bio : '');
  const city = el('select', { id: 'pf-city' });
  for (const item of CONFIG.cities) city.append(el('option', { value: item.id, selected: ((existing && existing.city) || getItem('bk_city')) === item.id }, item[lang]));
  const show = el('input', { type: 'checkbox', id: 'pf-show', checked: existing ? existing.show_portfolio : true });

  const preview = el('div', { class: 'avatar-preview' });
  const drawPreview = () => {
    const fake = { nick: nick.value, avatar_color: state.avatar_color, avatar_path: state.newBlob ? null : state.avatar_path };
    const view = state.newBlob
      ? el('img', { class: 'avatar', src: URL.createObjectURL(state.newBlob), alt: '', width: 88, height: 88, style: 'width:88px;height:88px' })
      : avatarView(fake, 88);
    preview.replaceChildren(view);
    removePhoto.hidden = !(state.newBlob || state.avatar_path);
  };
  const file = el('input', { type: 'file', id: 'pf-file', accept: 'image/*', class: 'visually-hidden', onchange: async () => {
    if (!file.files[0]) return;
    try {
      state.newBlob = await shrinkImage(file.files[0]);
      drawPreview();
    } catch (error) {
      toast(errorText(error));
    }
  } });
  const removePhoto = el('button', { type: 'button', class: 'btn btn-quiet btn-sm', onclick: () => { state.newBlob = null; state.avatar_path = null; drawPreview(); } }, icon('delete', null, 'icon-sm'), t('pf.remove_photo'));
  const colors = el('div', { class: 'swatches', role: 'group', 'aria-label': t('pf.color') });
  for (let i = 0; i < 8; i++) {
    colors.append(el('button', { type: 'button', class: 'swatch avatar-c' + i, 'aria-label': t('pf.color') + ' ' + (i + 1), 'aria-pressed': state.avatar_color === i ? 'true' : 'false', onclick: (event) => {
      state.avatar_color = i;
      for (const button of colors.children) button.setAttribute('aria-pressed', 'false');
      event.currentTarget.setAttribute('aria-pressed', 'true');
      drawPreview();
    } }));
  }
  nick.addEventListener('input', drawPreview);

  const chips = el('div', { class: 'filters wrap', role: 'group', 'aria-label': t('pf.interests') });
  for (const id of INTERESTS) {
    chips.append(el('button', { type: 'button', class: 'chip-btn', 'aria-pressed': state.interests.has(id) ? 'true' : 'false', onclick: (event) => {
      if (state.interests.has(id)) state.interests.delete(id); else state.interests.add(id);
      event.currentTarget.setAttribute('aria-pressed', state.interests.has(id) ? 'true' : 'false');
    } }, icon('i-' + id, null, 'icon-sm'), t('interest.' + id)));
  }

  const message = el('div', { 'aria-live': 'assertive' });
  const save = el('button', { class: 'btn btn-wide', type: 'submit', style: 'margin-top:16px' }, icon('check'), existing ? t('c.save') : t('pf.create'));
  const submit = async (event) => {
    event.preventDefault();
    message.replaceChildren();
    const nickProblem = nickError(nick.value);
    if (nickProblem) { message.append(notice('error', t('pf.nick_' + nickProblem))); nick.focus(); return; }
    for (const field of [goal, bio]) {
      if (findPersonalData(field.value).length || hasContacts(field.value)) { message.append(notice('error', t('social.error.personal_data'))); field.focus(); return; }
    }
    save.disabled = true;
    try {
      const oldPath = existing ? existing.avatar_path : null;
      let path = state.avatar_path;
      if (state.newBlob) path = await social.uploadAvatar(state.newBlob);
      await social.saveProfile({
        nick: nick.value.trim(), goal: goal.value.trim(), bio: bio.value.trim(), city: city.value,
        interests: [...state.interests], show_portfolio: show.checked, avatar_color: state.avatar_color, avatar_path: path
      });
      if (oldPath && oldPath !== path) social.deleteAvatar(oldPath);
      toast(existing ? t('c.saved') : t('pf.created'));
      location.hash = '#/profile';
    } catch (error) {
      message.append(notice('error', errorText(error)));
    }
    save.disabled = false;
  };

  drawPreview();
  return el('section', {},
    existing ? el('a', { href: '#/profile', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back')) : null,
    el('h1', { style: 'margin-top:12px' }, existing ? t('pf.edit') : t('pf.setup_title')),
    existing ? null : el('p', { class: 'muted' }, t('pf.setup_text')),
    el('form', { onsubmit: submit, novalidate: true },
      el('div', { class: 'card avatar-edit' },
        preview,
        el('div', {},
          el('label', { for: 'pf-file', class: 'btn btn-ghost btn-sm', style: 'margin:0' }, icon('camera', null, 'icon-sm'), t('pf.photo')), file,
          removePhoto,
          el('p', { class: 'hint' }, t('pf.photo_hint')),
          colors)),
      el('label', { for: 'pf-nick' }, t('pf.nick'), el('span', { class: 'hint', style: 'display:block' }, t('pf.nick_hint'))), nick,
      el('label', { for: 'pf-goal' }, t('pf.goal')), goal,
      el('label', { for: 'pf-bio' }, t('pf.bio')), bio,
      el('label', { for: 'pf-city' }, t('set.city')), city,
      el('p', { style: 'margin:16px 0 6px;font-weight:600' }, t('pf.interests')), chips,
      el('label', { class: 'check', for: 'pf-show' }, show, el('span', {}, t('pf.show'))),
      message, save));
}

// ---------- Портфолио (своё и чужое) ----------
function profileHeader(data, own) {
  const meta = [];
  if (data.city) meta.push(el('span', {}, icon('pin', null, 'icon-sm'), cityName(data.city)));
  if (data.since) meta.push(el('span', {}, icon('clock', null, 'icon-sm'), t('pf.since', { date: formatDate(data.since) })));
  const head = el('div', { class: 'hero profile-hero' },
    el('div', { class: 'profile-top' },
      avatarView(data, 88),
      el('div', {},
        el('h1', { style: 'margin:0' }, data.nick),
        data.mentor ? mentorBadge(data.mentor_org) : null,
        el('p', { class: 'card-meta' }, ...meta))),
    data.goal ? el('p', { class: 'profile-goal' }, icon('star', null, 'icon-sm'), el('span', {}, t('pf.goal_short'), ' ', el('strong', {}, data.goal))) : null,
    data.mentor && data.mentor_position ? el('p', { class: 'small' }, data.mentor_position) : null,
    data.bio ? el('p', { class: 'profile-bio' }, data.bio) : null);
  if (own) {
    head.append(el('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:12px' },
      el('a', { class: 'btn btn-sm', href: '#/setup' }, icon('edit', null, 'icon-sm'), t('pf.edit')),
      el('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
        const link = location.origin + '/#/u/' + data.user_id;
        if (navigator.share) navigator.share({ title: data.nick + ' — FOMO', url: link }).catch(() => {});
        else toast(await copyText(link) ? t('common.copied') : t('common.copy_failed'));
      } }, icon('share', null, 'icon-sm'), t('pf.share')),
      el('a', { class: 'btn btn-quiet btn-sm', href: '#/settings' }, icon('settings', null, 'icon-sm'), t('set.title'))));
  }
  return head;
}

function statsView(items, posts) {
  const stats = portfolioStats(items);
  const box = el('div', { class: 'stats stats-4' });
  for (const [value, key] of [[stats.trials, 'pf.stat_trials'], [stats.feedback, 'pf.stat_feedback'], [stats.spheres, 'pf.stat_spheres'], [posts || 0, 'pf.stat_posts']]) {
    box.append(el('div', { class: 'stat' }, el('strong', {}, String(value)), el('span', {}, t(key))));
  }
  return box;
}

function badgesView(items, posts, mentor) {
  const grid = el('ul', { class: 'badges' });
  for (const badge of computeBadges(items, posts, mentor)) {
    grid.append(el('li', { class: badge.earned ? 'earned' : '' },
      icon(BADGE_ICONS[badge.id]),
      el('strong', {}, t('badge.' + badge.id)),
      el('span', {}, badge.earned ? t('badge.' + badge.id + '_text') : t('badge.locked'))));
  }
  return el('div', {}, el('h2', {}, t('pf.badges')), grid);
}

function itemsView(items, own, onDelete) {
  const box = el('div', {}, el('h2', {}, t('pf.trials')));
  if (items.length === 0) {
    box.append(el('div', { class: 'card' }, el('p', {}, own ? t('pf.no_trials') : t('pf.no_trials_other')),
      own ? el('a', { class: 'btn', href: '#/search' }, icon('search'), t('my.go_list')) : null));
    return box;
  }
  const lang = getLang();
  for (const item of items) {
    const card = el('div', { class: 'card portfolio-item' },
      el('div', { class: 'card-head' },
        el('h3', { class: 'row' }, icon('i-' + item.interest), lang === 'kk' ? item.org_name_kk : item.org_name_ru),
        el('span', { class: 'badge ' + (item.step === 'try' ? 'badge-wait' : 'badge-ok') }, t(STEP_KEYS[item.step]))),
      el('p', { class: 'card-meta' }, el('span', {}, t('interest.' + item.interest)), el('span', {}, formatDate(item.done_at))),
      item.advice_quote ? el('blockquote', { class: 'quote' }, '«' + item.advice_quote + '»') : null);
    if (own) {
      card.append(el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
        if (!confirm(t('pf.delete_item'))) return;
        try { await onDelete(item); card.remove(); } catch (error) { toast(errorText(error)); }
      } }, icon('delete', null, 'icon-sm'), t('pf.hide_item')));
    }
    box.append(card);
  }
  return box;
}

function mentorBlock(profile) {
  if (profile.mentor_status === 'approved') {
    return el('div', { class: 'card' },
      el('h2', { class: 'row', style: 'margin-top:0' }, icon('shield'), t('mentor.you_are')),
      el('p', { class: 'small' }, t('mentor.you_are_text')),
      el('a', { class: 'btn', href: '#/new-community' }, icon('plus'), t('cm.create')));
  }
  if (profile.mentor_status === 'pending') {
    return notice('offline', t('mentor.pending'));
  }
  return el('a', { class: 'card linked-row', href: '#/mentor' },
    icon('shield'), el('span', {}, el('strong', { style: 'display:block' }, t('mentor.cta')), el('span', { class: 'small muted' }, t('mentor.cta_text'))),
    el('span', { class: 'end' }, icon('next', null, 'icon-sm')));
}

export async function renderPortfolio() {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  const profile = need.profile;
  await social.syncPortfolio();
  const [data, items] = await Promise.all([
    social.publicProfile(profile.user_id),
    auth.userRest('/rest/v1/portfolio_items?select=*&order=done_at.desc')
  ]);
  return el('section', {},
    profileHeader(data, true),
    statsView(items, data.posts),
    profile.interests.length ? el('div', { class: 'filters wrap', style: 'margin:8px 0' },
      ...profile.interests.map((id) => el('a', { class: 'chip-btn', href: '#/search?sphere=' + id }, icon('i-' + id, null, 'icon-sm'), t('interest.' + id)))) : null,
    badgesView(items, data.posts, data.mentor),
    itemsView(items, true, (item) => social.deletePortfolioItem(item.submission_id)),
    items.length ? el('div', { class: 'card' },
      el('h2', { style: 'margin-top:0' }, t('passport.title')),
      el('p', { class: 'small' }, t('passport.text')),
      el('button', { class: 'btn', onclick: () => ctx.sharePassport() }, icon('share'), t('passport.button'))) : null,
    mentorBlock(profile),
    profile.show_portfolio ? null : el('p', { class: 'hint row' }, icon('lock', null, 'icon-sm'), t('pf.hidden_note')));
}

export async function renderPublicProfile(userId) {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  if (userId === need.profile.user_id) return renderPortfolio();
  const data = await social.publicProfile(userId);
  if (!data) return el('section', {}, notice('error', t('pf.not_found')));
  return el('section', {},
    el('button', { class: 'btn btn-quiet btn-sm', onclick: () => history.back() }, icon('back', null, 'icon-sm'), t('common.back')),
    profileHeader(data, false),
    statsView(data.items, data.posts),
    data.interests.length ? el('div', { class: 'filters wrap', style: 'margin:8px 0' },
      ...data.interests.map((id) => el('span', { class: 'chip-btn' }, icon('i-' + id, null, 'icon-sm'), t('interest.' + id)))) : null,
    badgesView(data.items, data.posts, data.mentor),
    data.show_portfolio ? itemsView(data.items, false) : notice('offline', t('pf.private')));
}

// ---------- #/community: список сообществ ----------
function communityTitle(c) {
  return c.kind === 'sphere' ? t('interest.' + c.interest) : c.title;
}

function communityCard(c) {
  const meta = [el('span', {}, icon('group', null, 'icon-sm'), t('cm.members', { n: c.members }))];
  if (Number(c.posts_week) > 0) meta.push(el('span', {}, icon('chat', null, 'icon-sm'), t('cm.posts_week', { n: c.posts_week })));
  if (c.city) meta.push(el('span', {}, icon('pin', null, 'icon-sm'), cityName(c.city)));
  return el('article', { class: 'card linked community-card' },
    el('div', { class: 'card-head' },
      el('h3', { class: 'row' }, icon('i-' + c.interest), el('a', { href: '#/c/' + c.id }, communityTitle(c))),
      c.is_member ? el('span', { class: 'badge badge-ok' }, icon('check', null, 'icon-sm'), t('cm.joined')) : null),
    el('p', { class: 'small' }, c.kind === 'sphere' ? t('cm.sphere_desc', { sphere: t('interest.' + c.interest) }) : c.description.slice(0, 140)),
    c.kind === 'mentor' ? el('p', { class: 'small row' }, icon('shield', null, 'icon-sm'), el('span', {}, t('cm.led_by'), ' ', el('strong', {}, c.owner_nick || '—'), c.owner_org ? ' · ' + c.owner_org : '')) : null,
    el('p', { class: 'card-meta' }, ...meta));
}

export async function renderCommunities(params) {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  const profile = need.profile;
  const list = await social.listCommunities();
  let filter = params.get('f') || (list.some((c) => c.is_member) ? 'mine' : 'all');
  const results = el('div', { 'aria-live': 'polite' });
  const draw = () => {
    const shown = list.filter((c) => filter === 'all' || (filter === 'mine' && c.is_member) ||
      (filter === 'sphere' && c.kind === 'sphere') || (filter === 'mentor' && c.kind === 'mentor'));
    results.replaceChildren();
    if (shown.length === 0) results.append(el('div', { class: 'card' }, el('p', {}, t(filter === 'mine' ? 'cm.none_mine' : 'cm.none'))));
    for (const c of shown) results.append(communityCard(c));
  };
  const tabs = el('div', { class: 'filters', role: 'group', 'aria-label': t('cm.title') });
  for (const id of ['mine', 'all', 'sphere', 'mentor']) {
    tabs.append(el('button', { type: 'button', class: 'chip-btn', 'aria-pressed': filter === id ? 'true' : 'false', onclick: (event) => {
      filter = id;
      for (const button of tabs.children) button.setAttribute('aria-pressed', 'false');
      event.currentTarget.setAttribute('aria-pressed', 'true');
      history.replaceState(null, '', '#/community?f=' + id);
      draw();
    } }, t('cm.f_' + id)));
  }
  draw();
  return el('section', {},
    el('h1', { class: 'row' }, icon('chat'), t('cm.title')),
    el('p', { class: 'muted' }, t('cm.subtitle')),
    tabs, results,
    profile.mentor_status === 'approved'
      ? el('a', { class: 'btn', href: '#/new-community', style: 'margin-top:8px' }, icon('plus'), t('cm.create'))
      : mentorBlock(profile));
}

// ---------- #/c/:id: лента сообщества ----------
function linkView(url) {
  let label = url;
  try { const parsed = new URL(url); label = parsed.hostname.replace(/^www\./, '') + (parsed.pathname.length > 1 ? parsed.pathname : ''); } catch (error) { /* оставляем как есть */ }
  if (label.length > 48) label = label.slice(0, 47) + '…';
  return el('a', { class: 'post-link', href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, icon('link', null, 'icon-sm'), label);
}

function postView(post, env) {
  const author = post.author || {};
  const mine = post.author_id === env.me;
  const actions = el('div', { class: 'post-actions' });
  const node = el('article', { class: 'post' + (mine ? ' mine' : '') + (post.pinned ? ' pinned' : ''), 'data-id': post.id },
    el('a', { href: '#/u/' + post.author_id, class: 'post-avatar', 'aria-label': author.nick }, avatarView(author, 36)),
    el('div', { class: 'post-body' },
      el('p', { class: 'post-head' },
        el('a', { href: '#/u/' + post.author_id }, el('strong', {}, author.nick || '—')),
        author.mentor_status === 'approved' ? mentorBadge(author.mentor_org) : null,
        el('time', { datetime: post.created_at }, timeLabel(post.created_at)),
        post.pinned ? el('span', { class: 'badge' }, icon('bookmark', null, 'icon-sm'), t('cm.pinned')) : null),
      el('p', { class: 'post-text' }, post.body),
      post.link_url ? linkView(post.link_url) : null,
      actions));

  if (env.canWrite && !mine) {
    actions.append(el('button', { type: 'button', onclick: () => env.reply(author.nick) }, t('cm.reply')));
  }
  if (!mine) {
    actions.append(el('button', { type: 'button', onclick: () => {
      const reasons = el('div', { class: 'filters wrap', role: 'group', 'aria-label': t('cm.report') });
      for (const reason of REPORT_REASONS) {
        reasons.append(el('button', { type: 'button', class: 'chip-btn', onclick: async () => {
          try { await social.reportPost(post.id, reason); toast(t('cm.reported')); } catch (error) { toast(errorText(error)); }
          reasons.remove();
        } }, t('cm.reason_' + reason)));
      }
      actions.after(reasons);
    } }, icon('flag', null, 'icon-sm'), t('cm.report')));
  }
  if (env.isOwner) {
    actions.append(el('button', { type: 'button', onclick: async () => {
      try { await social.togglePin(post.id); env.reload(); } catch (error) { toast(errorText(error)); }
    } }, icon('bookmark', null, 'icon-sm'), post.pinned ? t('cm.unpin') : t('cm.pin')));
  }
  if (mine || env.isOwner) {
    actions.append(el('button', { type: 'button', onclick: async () => {
      if (!confirm(t('cm.delete_confirm'))) return;
      try { await social.deletePost(post.id); node.remove(); } catch (error) { toast(errorText(error)); }
    } }, icon('delete', null, 'icon-sm'), t('cm.delete')));
  }
  return node;
}

export async function renderCommunity(id) {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  const me = need.profile.user_id;
  const [community, member, pinned, latest] = await Promise.all([
    social.getCommunity(id), social.isMember(id), social.loadPinned(id), social.loadPosts(id)
  ]);
  if (!community) return el('section', {}, notice('error', t('cm.not_found')));
  const isOwner = community.owner_id === me;
  let joined = member;
  let oldest = latest.length ? latest[latest.length - 1].created_at : null;
  let newest = latest.length ? latest[0].created_at : null;

  const feed = el('div', { class: 'feed', 'aria-live': 'polite' });
  const pinnedBox = el('div', {});
  const composerBox = el('div', {});
  const section = el('section', { class: 'community' });

  const env = {
    me, isOwner, canWrite: joined,
    reply: (nick) => { const area = composerBox.querySelector('textarea'); if (area) { area.value = '@' + nick + ', ' + area.value; area.focus(); } },
    reload: () => window.dispatchEvent(new HashChangeEvent('hashchange'))
  };
  const append = (posts, atTop) => {
    for (const post of posts) {
      if (feed.querySelector('[data-id="' + post.id + '"]')) continue;
      if (atTop) feed.prepend(postView(post, env)); else feed.append(postView(post, env));
    }
  };
  for (const post of pinned) pinnedBox.append(postView(post, env));
  append([...latest].reverse());
  if (latest.length === 0) feed.append(el('p', { class: 'muted empty-feed' }, t('cm.empty')));

  const more = el('button', { class: 'btn btn-quiet btn-sm', hidden: latest.length < 30, onclick: async () => {
    const older = await social.loadPosts(id, { before: oldest });
    if (older.length) oldest = older[older.length - 1].created_at;
    append(older, true);
    if (older.length < 30) more.hidden = true;
  } }, t('cm.older'));

  // Композер: текст + необязательная ссылка.
  const drawComposer = () => {
    composerBox.replaceChildren();
    if (!joined) {
      composerBox.append(el('div', { class: 'composer' }, el('p', { class: 'small', style: 'margin:0' }, t('cm.join_to_write'))));
      return;
    }
    const area = el('textarea', { id: 'post-text', rows: 2, maxlength: 2000, placeholder: t('cm.write_ph'), 'aria-label': t('cm.write_ph') });
    const link = el('input', { id: 'post-link', type: 'url', inputmode: 'url', placeholder: 'https://…', hidden: true, 'aria-label': t('cm.link') });
    const message = el('div', { 'aria-live': 'assertive' });
    const send = el('button', { type: 'submit', class: 'btn btn-sm' }, icon('message', null, 'icon-sm'), t('cm.send'));
    const form = el('form', { class: 'composer', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      message.replaceChildren();
      const text = area.value.trim();
      if (!text) return;
      if (hasContacts(text)) { message.append(notice('error', t('social.error.contacts'))); return; }
      const parsed = normalizeLink(link.value);
      if (parsed.error) { message.append(notice('error', t('cm.link_' + parsed.error))); return; }
      send.disabled = true;
      try {
        const post = await social.sendPost(id, text, parsed.url);
        const empty = feed.querySelector('.empty-feed');
        if (empty) empty.remove();
        append([post]);
        newest = post.created_at;
        area.value = '';
        link.value = '';
        link.hidden = true;
        feed.lastChild.scrollIntoView({ block: 'nearest' });
      } catch (error) {
        message.append(notice('error', errorText(error)));
      }
      send.disabled = false;
    } },
    message, area, link,
    el('div', { class: 'row', style: 'justify-content:space-between' },
      el('button', { type: 'button', class: 'btn btn-quiet btn-sm', onclick: () => { link.hidden = !link.hidden; if (!link.hidden) link.focus(); } }, icon('link', null, 'icon-sm'), t('cm.link')),
      send));
    composerBox.append(form);
  };

  const joinButton = el('button', { class: 'btn btn-sm' + (joined ? ' btn-ghost' : ''), onclick: async () => {
    try {
      if (joined) { if (!confirm(t('cm.leave_confirm'))) return; await social.leave(id); } else await social.join(id);
      joined = !joined;
      env.canWrite = joined;
      joinButton.className = 'btn btn-sm' + (joined ? ' btn-ghost' : '');
      joinButton.replaceChildren(joined ? t('cm.leave') : t('cm.join'));
      toast(joined ? t('cm.joined_toast') : t('cm.left_toast'));
      drawComposer();
    } catch (error) { toast(errorText(error)); }
  } }, joined ? t('cm.leave') : t('cm.join'));

  const owner = community.owner;
  const header = el('div', { class: 'card community-head' },
    el('div', { class: 'card-head' },
      el('h1', { class: 'row', style: 'margin:0;font-size:22px' }, icon('i-' + community.interest), communityTitle(community)),
      isOwner ? null : joinButton),
    el('p', { class: 'small' }, community.kind === 'sphere' ? t('cm.sphere_desc', { sphere: t('interest.' + community.interest) }) : community.description),
    owner ? el('p', { class: 'small row' }, avatarView(owner, 24), el('span', {}, t('cm.led_by'), ' ', el('a', { href: '#/u/' + community.owner_id }, owner.nick), owner.mentor_org ? ' · ' + owner.mentor_org : '')) : null,
    el('details', { class: 'rules' },
      el('summary', {}, icon('shield', null, 'icon-sm'), t('cm.rules')),
      el('ul', { class: 'small' }, el('li', {}, t('cm.rule_1')), el('li', {}, t('cm.rule_2')), el('li', {}, t('cm.rule_3')), el('li', {}, t('cm.rule_4')))),
    isOwner ? el('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
      if (!confirm(t('cm.delete_community_confirm'))) return;
      try { await social.deleteCommunity(id); toast(t('cm.deleted')); location.hash = '#/community'; } catch (error) { toast(errorText(error)); }
    } }, icon('delete', null, 'icon-sm'), t('cm.delete_community')) : null);

  drawComposer();
  section.append(
    el('a', { href: '#/community', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('cm.title')),
    header, pinnedBox, more, feed, composerBox);

  // Новые сообщения: спрашиваем базу раз в 6 секунд, пока открыт этот экран и вкладка видна.
  const hash = location.hash;
  const timer = setInterval(async () => {
    if (location.hash !== hash) { clearInterval(timer); return; }
    if (document.hidden) return;
    try {
      const fresh = await social.loadPosts(id, { after: newest || new Date(0).toISOString() });
      if (fresh.length) {
        newest = fresh[0].created_at;
        const empty = feed.querySelector('.empty-feed');
        if (empty) empty.remove();
        append([...fresh].reverse());
      }
    } catch (error) { /* нет сети — попробуем позже */ }
  }, 6000);
  return section;
}

// ---------- #/mentor: заявка наставника ----------
export async function renderMentor() {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  const profile = need.profile;
  const org = el('input', { id: 'm-org', type: 'text', maxlength: 120, value: profile.mentor_org || '' });
  const position = el('input', { id: 'm-pos', type: 'text', maxlength: 80, value: profile.mentor_position || '' });
  const message = el('div', { 'aria-live': 'assertive' });
  return el('section', {},
    el('a', { href: '#/profile', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back')),
    el('h1', { style: 'margin-top:12px' }, t('mentor.title')),
    el('p', {}, t('mentor.text')),
    el('ul', { class: 'facts' },
      el('li', {}, icon('group'), el('span', {}, t('mentor.can_1'))),
      el('li', {}, icon('chat'), el('span', {}, t('mentor.can_2'))),
      el('li', {}, icon('shield'), el('span', {}, t('mentor.check')))),
    profile.mentor_status === 'pending' ? notice('offline', t('mentor.pending')) : null,
    profile.mentor_status === 'rejected' ? notice('error', t('mentor.rejected')) : null,
    el('form', { novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      message.replaceChildren();
      if (org.value.trim().length < 2 || position.value.trim().length < 2) { message.append(notice('error', t('mentor.fill'))); return; }
      try {
        await social.requestMentor(org.value.trim(), position.value.trim());
        await social.myProfile(true);
        toast(t('mentor.sent'));
        location.hash = '#/profile';
      } catch (error) { message.append(notice('error', errorText(error))); }
    } },
    el('label', { for: 'm-org' }, t('mentor.org')), org,
    el('label', { for: 'm-pos' }, t('mentor.position')), position,
    message,
    el('button', { class: 'btn btn-wide', type: 'submit', style: 'margin-top:16px' }, t('mentor.send'))));
}

// ---------- #/new-community: сообщество наставника ----------
export async function renderNewCommunity() {
  const need = await requireProfile();
  if (need.screen) return need.screen;
  if (need.profile.mentor_status !== 'approved') { location.hash = '#/mentor'; return el('p', {}, ''); }
  const lang = getLang();
  const title = el('input', { id: 'nc-title', type: 'text', maxlength: 80 });
  const description = el('textarea', { id: 'nc-desc', rows: 4, maxlength: 500, placeholder: t('cm.desc_ph') });
  const sphere = el('select', { id: 'nc-sphere' });
  for (const id of INTERESTS) sphere.append(el('option', { value: id }, t('interest.' + id)));
  const city = el('select', { id: 'nc-city' }, el('option', { value: '' }, t('search.all_cities')));
  for (const item of CONFIG.cities) city.append(el('option', { value: item.id, selected: need.profile.city === item.id }, item[lang]));
  const message = el('div', { 'aria-live': 'assertive' });
  return el('section', {},
    el('a', { href: '#/community', class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back')),
    el('h1', { style: 'margin-top:12px' }, t('cm.create')),
    el('p', { class: 'muted' }, t('cm.create_text')),
    el('form', { novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      message.replaceChildren();
      if (title.value.trim().length < 3) { message.append(notice('error', t('cm.title_short'))); return; }
      if (hasContacts(title.value) || hasContacts(description.value)) { message.append(notice('error', t('social.error.contacts'))); return; }
      try {
        const created = await social.createCommunity({ title: title.value.trim(), description: description.value.trim(), interest: sphere.value, city: city.value || null });
        toast(t('cm.created'));
        location.hash = '#/c/' + created.id;
      } catch (error) { message.append(notice('error', errorText(error))); }
    } },
    el('label', { for: 'nc-title' }, t('cm.name')), title,
    el('label', { for: 'nc-sphere' }, t('c.f.interest')), sphere,
    el('label', { for: 'nc-city' }, t('set.city')), city,
    el('label', { for: 'nc-desc' }, t('cm.desc')), description,
    message,
    el('button', { class: 'btn btn-wide', type: 'submit', style: 'margin-top:16px' }, icon('plus'), t('cm.create'))));
}
