// FOMO — экраны школьника. Одностраничный сайт на hash-роутинге:
// #/home, #/search, #/saved, #/my, #/profile, #/org/:id, #/task/:id, #/city, #/lang, #/age,
// #/login, #/signup, #/forgot, #/newpass, #/team, #/privacy, #/settings.
// Профиль-портфолио и сообщества — в community-ui.js: #/setup, #/u/:id, #/community, #/c/:id, #/mentor, #/new-community.

import { CONFIG } from '../config.js';
import { loadLang, t, getLang, pick } from './i18n.js';
import { el, icon, ladderView, audioPlayer, notice, toast, formatDate, copyText, initials } from './ui.js';
import * as api from './api.js';
import { generateNick } from './logic/nick.js';
import { generateToken, isValidToken } from './logic/token.js';
import { findPersonalData } from './logic/pii.js';
import { getLadderState, pickSubmission } from './logic/ladder.js';
import { emptyProfile, updateProfile, recommend, hasRatings } from './logic/recommend.js';
import { formatSalary, formatNumber, buildContextLine, compareStayLeave, factsForCity, costsForCity } from './logic/money.js';
import { searchOrgs, sortOrgs, isNewOrg } from './logic/search.js';
import { studentEvents, upcoming } from './logic/calendar.js';
import { calendarView, eventRow, icsButton, dateOf, timeOf } from './calendar-ui.js';
import { getItem, setItem, removeItem } from './store.js';
import * as auth from './auth.js';
import { setupCommunity, renderSetup, renderPortfolio, renderPublicProfile, renderCommunities, renderCommunity, renderMentor, renderNewCommunity } from './community-ui.js';
import { setupAccount, applyTheme, currentThemeMode, syncAccount, renderProfile, renderLogin, renderSignup, renderForgot, renderNewPassword } from './account-ui.js';

// 12 сфер: от горного дела и энергетики (основа экономики области Ұлытау) до IT и творчества.
const INTERESTS = ['medicine', 'mining', 'tech', 'energy', 'construction', 'transport', 'education', 'it', 'service', 'agro', 'creative', 'public'];
const REFLECTIONS = ['more', 'not_mine', 'study_here', 'leave_maybe_return', 'unsure'];
const TAG_ICONS = { people: 'a-people', tech: 'a-tech', info: 'a-info', hands: 'a-hands', head: 'a-head', inside: 'a-inside', outside: 'a-outside' };

// Данные текущей сессии.
let orgs = null;
let orgsOffline = false;
let mySubs = [];
let myOffline = false;
let myLoaded = false;
const loggedThisSession = new Set();

// Выдаёт ник и токен, если их ещё нет. Регистрации нет: всё создаётся само.
function ensureIdentity() {
  if (!getItem('bk_nick', null)) setItem('bk_nick', generateNick(getLang()));
  if (!isValidToken(getItem('bk_token', null))) setItem('bk_token', generateToken());
  return { nick: getItem('bk_nick'), token: getItem('bk_token') };
}

// Текущий город (объект из CONFIG.cities).
function currentCity() {
  const id = getItem('bk_city', CONFIG.defaultCity);
  return CONFIG.cities.find((city) => city.id === id) || CONFIG.cities[0];
}

function cityName(id) {
  const city = CONFIG.cities.find((item) => item.id === id);
  return city ? city[getLang()] : '';
}

// Избранное: список id организаций.
function isFavorite(id) {
  return getItem('bk_favorites', []).includes(id);
}

function toggleFavorite(id) {
  const list = getItem('bk_favorites', []);
  const index = list.indexOf(id);
  if (index >= 0) list.splice(index, 1);
  else list.push(id);
  setItem('bk_favorites', list);
  toast(index >= 0 ? t('fav.removed') : t('fav.added'));
  return index < 0;
}

function favButton(org) {
  const button = el('button', {
    class: 'fav-btn', type: 'button', 'aria-pressed': isFavorite(org.id) ? 'true' : 'false', 'aria-label': t('fav.toggle'),
    onclick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      button.setAttribute('aria-pressed', toggleFavorite(org.id) ? 'true' : 'false');
    }
  }, icon('bookmark'));
  return button;
}

// Профиль весов для подбора. Если в памяти что-то неполное (например, пустой {} из аккаунта) — начинаем с нуля.
function getProfile() {
  const profile = getItem('bk_profile', null);
  if (!profile || !profile.weights || !profile.rated) return emptyProfile();
  return profile;
}

// Событие воронки — не чаще одного раза за сессию (чтобы перерисовка не накручивала цифры).
function logOnce(step, key) {
  const id = step + ':' + (key || '');
  if (loggedThisSession.has(id)) return;
  loggedThisSession.add(id);
  api.logEvent(step);
}

// ---------- Загрузка данных ----------
async function ensureOrgs() {
  if (orgs) return;
  const result = await api.loadOrgs();
  orgs = result.orgs;
  orgsOffline = result.offline;
}

// Мои ответы. Запрашиваем сервер, только если школьник уже что-то сдавал (экономим трафик).
async function ensureMy(force) {
  if (myLoaded && !force) return;
  if (!getItem('bk_has_subs', false)) { mySubs = []; myLoaded = true; return; }
  try {
    const result = await api.loadMySubmissions(ensureIdentity().token);
    mySubs = result.list || [];
    myOffline = result.offline;
  } catch (error) {
    mySubs = [];
  }
  myLoaded = true;
}

// Организации, где школьник ещё не сдавал ответ: только их и предлагаем в подборе.
function untriedOrgs() {
  return (orgs || []).filter((org) => !mySubs.some((sub) => sub.org_id === org.id));
}

function findOrg(id) {
  return (orgs || []).find((org) => org.id === id) || null;
}

function ladderStateFor(org) {
  const listened = getItem('bk_listened', []);
  return getLadderState({
    hasVoice: Boolean(org.voice_intro_path && org.voice_consent),
    listened: listened.includes(org.id),
    submission: pickSubmission(mySubs, org.id)
  });
}

// Текст из базы на текущем языке + пометка, если показан русский вместо казахского.
function localized(row, field) {
  const value = pick(row, field);
  if (!value.text) return null;
  const parts = [value.text];
  if (value.isFallback) parts.push(' ', el('span', { class: 'badge badge-lang' }, t('common.ru_fallback')));
  return parts;
}

function demoBadge(org) {
  return org.is_demo ? el('span', { class: 'badge badge-demo' }, t('common.demo')) : null;
}

function backLink(href) {
  return el('a', { href, class: 'btn btn-quiet btn-sm' }, icon('back', null, 'icon-sm'), t('common.back'));
}

// ---------- Экран: выбор языка (приветствие) ----------
function renderLang() {
  const choose = async (lang) => {
    setItem('bk_lang', lang);
    await loadLang(lang);
    ensureIdentity();
    updateHeader();
    location.hash = CONFIG.cities.length > 1 ? '#/city' : (getItem('bk_age', null) ? '#/home' : '#/age');
  };
  const steps = el('ol', { class: 'facts' });
  for (const step of ['listen', 'try', 'feedback', 'visit']) {
    steps.append(el('li', {}, icon('s-' + step), el('span', {}, el('strong', {}, t('step.' + step)), ' — ', t('welcome.' + step))));
  }
  return el('section', {},
    el('img', { src: '/icons/logo.svg', alt: '', width: 64, height: 64 }),
    el('h1', {}, t('welcome.title')),
    el('p', {}, t('welcome.text', { city: t('welcome.region') })),
    steps,
    el('p', { class: 'muted small' }, t('welcome.no_pressure')),
    el('h2', {}, t('lang.choose')),
    el('div', { class: 'tiles' },
      el('button', { class: 'tile tile-big', lang: 'kk', onclick: () => choose('kk') }, icon('lang'), 'Қазақша'),
      el('button', { class: 'tile tile-big', lang: 'ru', onclick: () => choose('ru') }, icon('lang'), 'Русский')
    )
  );
}

// ---------- Экран: возрастная группа ----------
function renderAge() {
  const { nick } = ensureIdentity();
  const choose = (group) => {
    setItem('bk_age', group);
    location.hash = '#/home';
  };
  return el('section', {},
    el('div', { class: 'card' },
      el('p', { class: 'row' }, icon('person'), el('span', {}, t('age.your_nick'), ' ', el('strong', {}, nick))),
      el('p', { class: 'muted small' }, t('age.nick_hint'))
    ),
    el('h1', {}, t('age.title')),
    el('div', { class: 'tiles' },
      el('button', { class: 'tile tile-big', onclick: () => choose('14-15') }, '14–15'),
      el('button', { class: 'tile tile-big', onclick: () => choose('16-17') }, '16–17')
    )
  );
}

// ---------- Экран: выбор города ----------
function renderCity() {
  const current = getItem('bk_city', null);
  const tiles = el('div', { class: 'tiles' });
  for (const city of CONFIG.cities) {
    const count = (orgs || []).filter((org) => org.city === city.id).length;
    tiles.append(el('button', {
      class: 'tile', 'aria-current': current === city.id ? 'true' : null,
      onclick: () => {
        setItem('bk_city', city.id);
        updateHeader();
        location.hash = getItem('bk_age', null) ? '#/home' : '#/age';
      }
    }, icon('pin'), city[getLang()], el('span', { class: 'small muted', style: 'font-weight:400' }, city['region_' + getLang()] + (orgs ? ' · ' + t('city.count', { n: count }) : ''))));
  }
  return el('section', {}, el('h1', {}, t('city.title')), el('p', { class: 'muted' }, t('city.hint')), tiles);
}

function reasonText(reason) {
  if (reason.type === 'liked') return t('reason.liked', { tag: t('tagw.' + reason.tag) });
  if (reason.type === 'opposite') return t('reason.opposite', { tag: t('tagw.' + reason.tag) });
  if (reason.type === 'interest') return t('reason.interest');
  return t('reason.new');
}

// Карточка организации в списках. Вся карточка кликабельна (ссылка растянута на карточку).
function orgCard(org, reason) {
  const salary = formatSalary(org.salary_min, org.salary_max);
  return el('article', { class: 'card linked' },
    el('div', { class: 'card-head' },
      el('h3', {}, el('a', { href: '#/org/' + org.id }, localized(org, 'name'))),
      el('span', { class: 'row', style: 'flex-wrap:nowrap' }, isNewOrg(org) ? el('span', { class: 'badge badge-new' }, t('search.new_badge')) : null, demoBadge(org), favButton(org))),
    el('p', { class: 'card-meta' },
      el('span', {}, icon('i-' + org.interest), t('interest.' + org.interest)),
      el('span', {}, icon('pin'), cityName(org.city)),
      el('span', {}, icon('clock'), t('task.duration', { min: org.duration_min })),
      org.voice_intro_path && org.voice_consent ? el('span', {}, icon('s-listen'), t('search.voice')) : null),
    el('p', { class: 'small muted', style: 'margin:0' }, localized(org, 'worker')),
    salary ? el('p', { class: 'small', style: 'margin:4px 0 0' }, t('salary.from_worker'), ' ', el('strong', {}, salary)) : null,
    reason ? el('p', { class: 'small row', style: 'color: var(--copper-text);margin:6px 0 0' }, icon('ladder', null, 'icon-sm'), reasonText(reason)) : null,
    ladderView(ladderStateFor(org), true)
  );
}

// ---------- Экран: главная ----------
async function renderHome() {
  await ensureOrgs();
  await ensureMy(false);
  const lang = getLang();
  const city = currentCity();
  const inCity = orgs.filter((org) => org.city === city.id);
  const profile = getProfile();

  const query = el('input', { type: 'search', id: 'home-q', placeholder: t('search.placeholder'), 'aria-label': t('search.placeholder'), enterkeyhint: 'search' });
  const hero = el('div', { class: 'hero' },
    CONFIG.cities.length > 1
      ? el('a', { class: 'city-chip', href: '#/city' }, icon('pin', null, 'icon-sm'), city[lang], icon('next', null, 'icon-sm'))
      : el('span', { class: 'city-chip' }, icon('pin', null, 'icon-sm'), city[lang]),
    el('h1', { style: 'margin-top:12px' }, t('home.title')),
    el('p', { class: 'muted', style: 'margin:0' }, t('home.subtitle')),
    el('form', { class: 'search-box', role: 'search', onsubmit: (event) => {
      event.preventDefault();
      location.hash = '#/search?q=' + encodeURIComponent(query.value.trim());
    } }, query, el('button', { class: 'btn', type: 'submit', 'aria-label': t('search.button') }, icon('search'))));

  const section = el('section', {}, hero);
  if (orgsOffline) section.append(notice('offline', t('net.cached')));

  // «Продолжить»: напоминание о готовом отзыве или ожидании.
  const ready = mySubs.filter((sub) => sub.status === 'feedback_ready' && !sub.rating).length;
  const waiting = mySubs.filter((sub) => sub.status !== 'feedback_ready').length;
  if (ready > 0) section.append(el('a', { class: 'card', href: '#/my', style: 'border-color:var(--copper)' }, el('p', { class: 'row', style: 'margin:0;font-weight:700' }, icon('s-feedback'), t('home.feedback_ready', { n: ready }))));
  else if (waiting > 0) section.append(el('a', { class: 'card', href: '#/my' }, el('p', { class: 'row', style: 'margin:0' }, icon('clock'), t('home.waiting', { n: waiting }))));
  const nextMeeting = mySubs.filter((sub) => sub.meeting_at && new Date(sub.meeting_at) >= Date.now()).sort((a, b) => new Date(a.meeting_at) - new Date(b.meeting_at))[0];
  if (nextMeeting) section.append(meetingNotice(nextMeeting));

  // Новые пробы — первым рядом, чтобы их сразу было видно.
  const newest = sortOrgs(inCity, 'new').slice(0, 3);
  if (newest.length) {
    section.append(el('div', { class: 'section-head' }, el('h2', {}, t('home.new_title')), el('a', { href: '#/search?sort=new' }, t('home.all'))));
    for (const org of newest) section.append(orgCard(org, null));
  }

  const voices = inCity.filter((org) => org.voice_intro_path && org.voice_consent).length;
  const spheresInCity = new Set(inCity.map((org) => org.interest)).size;
  section.append(el('div', { class: 'stats' },
    el('div', { class: 'stat' }, el('strong', {}, String(inCity.length)), t('home.stat_orgs')),
    el('div', { class: 'stat' }, el('strong', {}, String(spheresInCity)), t('home.stat_spheres')),
    el('div', { class: 'stat' }, el('strong', {}, String(voices)), t('home.stat_voices'))));

  section.append(el('div', { class: 'section-head' }, el('h2', {}, t('home.spheres')), el('a', { href: '#/search' }, t('home.all'))));
  const spheres = el('div', { class: 'spheres' });
  for (const interest of INTERESTS) {
    spheres.append(el('a', { class: 'sphere', href: '#/search?sphere=' + interest, onclick: () => { setItem('bk_interest', interest); api.logEvent('chose_interest'); } },
      icon('i-' + interest), t('interest.' + interest)));
  }
  section.append(spheres);

  if (hasRatings(profile)) {
    section.append(el('div', { class: 'section-head' }, el('h2', {}, t('rec.title'))));
    for (const item of recommend(profile, untriedOrgs(), getItem('bk_interest', null), 3)) section.append(orgCard(item.org, item.reason));
  } else {
    section.append(el('div', { class: 'section-head' }, el('h2', {}, t('home.popular', { city: city[lang] })), el('a', { href: '#/search?city=' + city.id }, t('home.all'))));
    const popular = inCity.slice().sort((a, b) => Number(Boolean(b.voice_intro_path)) - Number(Boolean(a.voice_intro_path))).slice(0, 3);
    if (popular.length === 0) section.append(el('p', { class: 'muted' }, t('home.empty_city')));
    for (const org of popular) section.append(orgCard(org, null));
    section.append(el('p', { class: 'small muted' }, t('rec.empty')));
  }

  const steps = el('ol', { class: 'facts' });
  for (const step of ['listen', 'try', 'feedback', 'visit']) {
    steps.append(el('li', {}, icon('s-' + step), el('span', {}, el('strong', {}, t('step.' + step)), ' — ', t('welcome.' + step))));
  }
  section.append(el('div', { class: 'card' }, el('h2', { style: 'margin-top:0' }, t('home.how')), steps, el('p', { class: 'small muted', style: 'margin:0' }, t('welcome.no_pressure'))));

  section.append(el('a', { class: 'card linked-row', href: '#/community' },
    icon('chat'), el('span', {}, el('strong', { style: 'display:block' }, t('home.community_title')), el('span', { class: 'small muted' }, t('home.community_text'))),
    el('span', { class: 'end' }, icon('next', null, 'icon-sm'))));

  if (!auth.currentUser()) {
    section.append(el('div', { class: 'card' },
      el('h2', { class: 'row', style: 'margin-top:0' }, icon('mail'), t('home.account_title')),
      el('p', { class: 'small' }, t('acc.why')),
      el('div', { class: 'row' }, el('a', { class: 'btn', href: '#/signup' }, t('acc.sign_up')), el('a', { class: 'btn btn-ghost', href: '#/login' }, t('acc.sign_in')))));
  }
  return section;
}

// ---------- Экран: поиск ----------
async function renderSearch(params) {
  await ensureOrgs();
  await ensureMy(false);
  const lang = getLang();
  const filters = {
    query: params.get('q') || '',
    interest: params.get('sphere') || '',
    city: params.has('city') ? params.get('city') : currentCity().id,
    taskType: params.get('type') || '',
    tag: params.get('tag') || '',
    withVoice: params.get('voice') === '1',
    sort: params.get('sort') || 'new'
  };
  if (filters.city === 'all') filters.city = '';

  const input = el('input', { type: 'search', id: 'search-q', value: filters.query, placeholder: t('search.placeholder'), 'aria-label': t('search.placeholder'), enterkeyhint: 'search' });
  const chipsBox = el('div', {});
  const results = el('div', { 'aria-live': 'polite' });

  // Ряд кнопок-фильтров. options: [[значение, подпись]].
  const chipRow = (label, options, current, onPick) => {
    const row = el('div', { class: 'filters', role: 'group', 'aria-label': label });
    for (const [value, text] of options) {
      row.append(el('button', { class: 'chip-btn', type: 'button', 'aria-pressed': value === current ? 'true' : 'false', onclick: () => { onPick(value); update(); } }, text));
    }
    return row;
  };

  // Адрес страницы повторяет фильтры — ссылкой на поиск можно поделиться.
  function saveUrl() {
    const query = new URLSearchParams();
    if (filters.query) query.set('q', filters.query);
    if (filters.interest) query.set('sphere', filters.interest);
    query.set('city', filters.city || 'all');
    if (filters.taskType) query.set('type', filters.taskType);
    if (filters.tag) query.set('tag', filters.tag);
    if (filters.withVoice) query.set('voice', '1');
    if (filters.sort !== 'new') query.set('sort', filters.sort);
    history.replaceState(null, '', '#/search?' + query.toString());
  }

  function update() {
    chipsBox.replaceChildren(...[
      chipRow(t('search.sort'), [['new', t('search.sort_new')], ['old', t('search.sort_old')], ['short', t('search.sort_short')], ['voice', t('search.sort_voice')]], filters.sort, (value) => { filters.sort = value; }),
      CONFIG.cities.length > 1 ? chipRow(t('search.city'), [['', t('search.all_cities')]].concat(CONFIG.cities.map((city) => [city.id, city[lang]])), filters.city, (value) => { filters.city = value; }) : null,
      chipRow(t('search.sphere'), [['', t('search.all_spheres')]].concat(INTERESTS.map((id) => [id, t('interest.' + id)])), filters.interest, (value) => { filters.interest = value; }),
      chipRow(t('search.more'), [['', t('search.any')], ['voice', t('search.voice')], ['questions', t('task.type.questions')], ['case', t('task.type.case')],
        ['people', t('tag.people')], ['tech', t('tag.tech')], ['info', t('tag.info')], ['hands', t('tag.hands')], ['head', t('tag.head')], ['outside', t('tag.outside')]],
      filters.withVoice ? 'voice' : (filters.taskType || filters.tag), (value) => {
        filters.withVoice = value === 'voice';
        filters.taskType = value === 'questions' || value === 'case' ? value : '';
        filters.tag = !filters.withVoice && !filters.taskType ? value : '';
      })].filter(Boolean));
    // С поисковым запросом — сначала самые подходящие; без запроса — по выбранной сортировке.
    let found = searchOrgs(orgs, filters, (org) => t('interest.' + org.interest));
    if (!filters.query.trim() || params.has('sort') || filters.sort !== 'new') found = sortOrgs(found, filters.sort);
    results.replaceChildren(el('p', { class: 'small muted' }, t('search.count', { n: found.length })));
    if (found.length === 0) {
      results.append(el('div', { class: 'card' }, el('p', {}, t('search.empty')),
        el('button', { class: 'btn btn-ghost', onclick: () => { Object.assign(filters, { query: '', interest: '', city: '', taskType: '', tag: '', withVoice: false, sort: 'new' }); input.value = ''; update(); } }, t('search.reset'))));
    }
    for (const org of found) results.append(orgCard(org, null));
    saveUrl();
  }

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { filters.query = input.value; update(); }, 250);
  });
  update();
  return el('section', {},
    el('h1', {}, t('search.title')),
    el('form', { class: 'search-box', role: 'search', onsubmit: (event) => { event.preventDefault(); filters.query = input.value; update(); } },
      input, el('button', { class: 'btn', type: 'submit', 'aria-label': t('search.button') }, icon('search'))),
    orgsOffline ? notice('offline', t('net.cached')) : null,
    chipsBox, results);
}

// ---------- Экран: избранное ----------
async function renderSaved() {
  await ensureOrgs();
  await ensureMy(false);
  const ids = getItem('bk_favorites', []);
  const list = orgs.filter((org) => ids.includes(org.id));
  const section = el('section', {}, el('h1', {}, t('fav.title')));
  if (list.length === 0) {
    section.append(el('div', { class: 'card' }, el('p', { class: 'row' }, icon('bookmark'), t('fav.empty')), el('a', { class: 'btn', href: '#/search' }, icon('search'), t('search.title'))));
  }
  for (const org of list) section.append(orgCard(org, null));
  return section;
}

// ---------- Экран: карточка организации ----------
function coordinatorContact() {
  const lang = getLang();
  const box = el('div', { class: 'stack' }, el('p', { class: 'row' }, icon('group'), el('strong', {}, CONFIG.coordinator['name_' + lang])));
  if (CONFIG.coordinator.whatsapp) {
    const digits = CONFIG.coordinator.whatsapp.replace(/\D/g, '');
    box.append(el('a', { class: 'btn', href: 'https://wa.me/' + digits + '?text=' + encodeURIComponent(t('visit.message')), target: '_blank', rel: 'noopener' },
      icon('message'), t('visit.write')));
  } else {
    box.append(el('p', { class: 'muted small' }, t('visit.no_contact')));
  }
  if (CONFIG.coordinator['hours_' + lang]) box.append(el('p', { class: 'small row' }, icon('clock', null, 'icon-sm'), CONFIG.coordinator['hours_' + lang]));
  return box;
}

function visitBlock() {
  return el('div', { class: 'card' },
    el('h2', { class: 'row', style: 'margin-top:0' }, icon('s-visit'), t('visit.title')),
    el('p', {}, t('visit.text')),
    coordinatorContact(),
    el('p', { class: 'hint' }, t('visit.parents'))
  );
}

function nextStepBlock(org, state) {
  if (state.next === 'listen') {
    return el('button', { class: 'btn btn-wide', onclick: () => {
      const audio = document.querySelector('#voice audio');
      if (audio) { audio.scrollIntoView({ block: 'center' }); audio.focus(); audio.play().catch(() => {}); }
    } }, icon('play'), t('next.listen'));
  }
  if (state.next === 'try') {
    return el('a', { class: 'btn btn-wide', href: '#/task/' + org.id }, icon('s-try'), t('next.try'));
  }
  if (state.waiting) {
    return notice('offline', t('next.waiting'));
  }
  if (state.next === 'visit') return visitBlock();
  return notice('ok', t('next.all_done'));
}

function compareView(org) {
  const costs = costsForCity(CONFIG.costs, org.city);
  const result = compareStayLeave(org, costs);
  if (result.stay.salary === null) return null;
  const column = (title, data, costs) => {
    const box = el('div', {}, el('strong', {}, title));
    if (data.salary === null) {
      box.append(el('p', { class: 'muted' }, t('calc.no_data')));
      return box;
    }
    box.append(el('p', { style: 'margin:4px 0' }, t('calc.salary'), ' ~', formatNumber(data.salary), ' ₸'));
    if (data.rent !== null) box.append(el('p', { style: 'margin:0' }, t('calc.rent', { place: costs.rent.geography }), ' −', formatNumber(data.rent), ' ₸'));
    if (data.transport !== null) box.append(el('p', { style: 'margin:0' }, t('calc.transport'), ' −', formatNumber(data.transport), ' ₸'));
    if (data.left === null) box.append(el('p', { class: 'muted' }, t('calc.no_data')));
    else box.append(el('p', { style: 'margin:4px 0 0' }, t('calc.left'), ' ', el('strong', { style: 'display:inline' }, '~' + formatNumber(data.left) + ' ₸')));
    if (data.missing.includes('transport')) box.append(el('p', { class: 'hint' }, t('calc.no_transport')));
    return box;
  };
  const sources = [];
  for (const side of ['stay', 'leave']) {
    for (const item of ['rent', 'transport']) {
      const fact = costs[side][item];
      if (fact && fact.source && !sources.includes(fact.source + ', ' + fact.date)) sources.push(fact.source + ', ' + fact.date);
    }
  }
  return el('div', { class: 'card' },
    el('h2', { style: 'margin-top:0' }, t('calc.title')),
    el('div', { class: 'compare' },
      column(t('calc.stay', { city: cityName(org.city) }), result.stay, costs.stay),
      column(t('calc.leave'), result.leave, costs.leave)
    ),
    el('p', { class: 'context' }, t('calc.note')),
    sources.length ? el('p', { class: 'context' }, t('common.sources'), ' ', sources.join('; ')) : null
  );
}

async function renderOrg(id) {
  await ensureOrgs();
  await ensureMy(false);
  const org = findOrg(id);
  if (!org) return renderNotFound();
  logOnce('opened_card', id);

  // Лестница и кнопка следующего шага обновляются на месте (чтобы не прерывать аудио).
  const ladderBox = el('div', { 'aria-live': 'polite' });
  const refreshLadder = () => {
    const state = ladderStateFor(org);
    ladderBox.replaceChildren(ladderView(state, false), nextStepBlock(org, state));
  };
  refreshLadder();

  const markListened = () => {
    const listened = getItem('bk_listened', []);
    if (!listened.includes(org.id)) {
      listened.push(org.id);
      setItem('bk_listened', listened);
      api.logEvent('listened_voice');
      refreshLadder();
    }
  };

  const chips = el('ul', { class: 'chips', 'aria-label': t('tag.title') });
  for (const tag of [org.tag_with, org.tag_how, org.tag_where]) {
    chips.append(el('li', {}, icon(TAG_ICONS[tag]), t('tag.' + tag)));
  }

  // «Поделиться» — ссылка на эту пробу (удобно отправить другу в WhatsApp).
  const share = async () => {
    const url = location.origin + '/#/org/' + org.id;
    if (navigator.share) {
      try { await navigator.share({ title: pick(org, 'name').text, text: t('org.share_text'), url }); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    toast(await copyText(url) ? t('org.link_copied') : t('common.copy_failed'));
  };

  const section = el('section', {},
    el('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:nowrap' },
      backLink('#/search'),
      el('span', { class: 'row', style: 'flex-wrap:nowrap' },
        el('button', { class: 'fav-btn', type: 'button', 'aria-label': t('org.share'), onclick: share }, icon('share')),
        favButton(org))),
    el('div', { class: 'card-head', style: 'margin-top:12px' }, el('h1', {}, localized(org, 'name')), demoBadge(org)),
    el('p', { class: 'card-meta' },
      el('span', {}, icon('i-' + org.interest), t('interest.' + org.interest)),
      el('span', {}, icon('pin'), cityName(org.city))),
    chips,
    ladderBox
  );
  if (orgsOffline) section.append(notice('offline', t('net.cached')));

  if (org.voice_intro_path && org.voice_consent) {
    section.append(el('div', { class: 'card voice', id: 'voice' },
      el('h2', {}, icon('s-listen'), t('voice.title')),
      el('p', { class: 'small muted' }, t('voice.text')),
      audioPlayer(api.audioUrl(org.voice_intro_path, 'voice-intro'), markListened)
    ));
  }

  const salary = formatSalary(org.salary_min, org.salary_max);
  const context = buildContextLine(factsForCity(CONFIG.facts, org.city), getLang());
  const facts = el('ul', { class: 'facts' },
    el('li', {}, icon('person'), el('span', {}, el('strong', {}, t('org.who')), ' ', localized(org, 'worker'))),
    el('li', {}, icon('ladder'), el('span', {}, el('strong', {}, t('org.path')), ' ', localized(org, 'path')))
  );
  if (salary) {
    facts.append(el('li', {}, icon('coin'), el('span', {},
      el('strong', {}, t('salary.from_worker')), ' ', salary,
      context ? el('span', { class: 'context', style: 'display:block' }, context.text, ' ', t('common.sources'), ' ', context.sources.join(', ') + '.') : null
    )));
  }
  section.append(el('div', { class: 'card' }, facts));
  const compare = compareView(org);
  if (compare) section.append(compare);

  section.append(el('div', { class: 'card' },
    el('h2', { style: 'margin-top:0' }, t('task.title')),
    el('p', { class: 'small muted row' }, icon('clock', null, 'icon-sm'), t('task.type.' + org.task_type), ' · ', t('task.duration', { min: org.duration_min })),
    el('p', { class: 'task-text' }, localized(org, 'task')),
    el('a', { class: 'btn btn-ghost', href: '#/task/' + org.id }, icon('s-try'), t('next.try'))
  ));
  return section;
}

// ---------- Экран: задача и сдача ответа ----------
async function renderTask(id) {
  await ensureOrgs();
  const org = findOrg(id);
  if (!org) return renderNotFound();
  logOnce('took_task', id);

  const draftKey = 'bk_draft_' + id;
  const draft = getItem(draftKey, { question: '', answer: '' });
  const message = el('div', { 'aria-live': 'assertive' });
  const question = el('input', { type: 'text', id: 'q', maxlength: 200, value: draft.question });
  const answer = el('textarea', { id: 'a', maxlength: 3000, required: true });
  answer.value = draft.answer;
  const counter = el('p', { class: 'counter', 'aria-live': 'off' }, answer.value.length + ' / 3000');
  const consent = el('input', { type: 'checkbox', id: 'consent', required: true });
  const button = el('button', { class: 'btn btn-wide', type: 'submit' }, icon('next'), t('task.submit'));

  // Черновик сохраняется на телефоне, чтобы не потерять ответ за 1–2 часа работы.
  const saveDraft = () => {
    setItem(draftKey, { question: question.value, answer: answer.value });
    counter.textContent = answer.value.length + ' / 3000';
  };
  question.addEventListener('input', saveDraft);
  answer.addEventListener('input', saveDraft);

  const onSubmit = async (event) => {
    event.preventDefault();
    message.replaceChildren();
    const answerText = answer.value.trim();
    const questionText = question.value.trim();
    if (!answerText) { message.append(notice('error', t('task.empty'))); answer.focus(); return; }
    if (!consent.checked) { message.append(notice('error', t('consent.required'))); consent.focus(); return; }
    const found = findPersonalData(answerText + '\n' + questionText);
    if (found.length > 0) {
      const what = found.map((kind) => t('pii.' + kind)).join(', ');
      message.append(notice('error', t('pii.found', { what })));
      answer.focus();
      return;
    }
    const identity = ensureIdentity();
    button.disabled = true;
    button.lastChild.textContent = t('task.sending');
    try {
      const result = await api.submitAnswer({
        p_nick: identity.nick,
        p_age_group: getItem('bk_age', '14-15'),
        p_lang: getLang(),
        p_org_id: org.id,
        p_answer: answerText,
        p_token: identity.token,
        p_question: questionText || null
      });
      setItem('bk_has_subs', true);
      removeItem(draftKey);
      myLoaded = false;
      if (result.queued) {
        toast(t('task.queued'));
      } else {
        api.logEvent('submitted');
        toast(t('task.sent'));
      }
      location.hash = '#/my';
    } catch (error) {
      message.append(notice('error', t('error.' + error.code)));
      button.disabled = false;
      button.lastChild.textContent = t('task.submit');
    }
  };

  return el('section', {},
    backLink('#/org/' + org.id),
    el('h1', { style: 'margin-top:12px' }, localized(org, 'name')),
    el('p', { class: 'small muted row' }, icon('clock', null, 'icon-sm'), t('task.type.' + org.task_type), ' · ', t('task.duration', { min: org.duration_min })),
    el('div', { class: 'card' }, el('h2', { style: 'margin-top:0' }, t('task.title')), el('p', { class: 'task-text' }, localized(org, 'task'))),
    el('form', { onsubmit: onSubmit, novalidate: true },
      el('label', { for: 'q' }, t('task.question_label'), el('span', { class: 'hint', style: 'display:block' }, t('task.question_hint'))),
      question,
      el('label', { for: 'a' }, t('task.answer_label'), el('span', { class: 'hint', style: 'display:block' }, t('task.answer_hint'))),
      answer,
      counter,
      el('div', { class: 'consent' },
        el('p', { class: 'row' }, icon('lock'), el('strong', {}, t('consent.title'))),
        el('p', {}, t('consent.text')),
        el('p', { style: 'margin:0' }, t('consent.visit')),
        el('label', { class: 'check', for: 'consent' }, consent, el('span', {}, t('consent.check')))
      ),
      message,
      button
    )
  );
}

// ---------- Экран: мои пробы ----------
const STATUS_ORDER = ['sent', 'forwarded', 'feedback_ready'];

function submissionCard(sub) {
  const box = el('article', { class: 'card' });
  const org = findOrg(sub.org_id);
  const lang = getLang();

  const rate = async (rating) => {
    try {
      await api.rateSubmission(getItem('bk_token'), sub.id, rating);
      sub.rating = rating;
      if (org) setItem('bk_profile', updateProfile(getProfile(), org, rating));
      toast(t('rate.saved'));
      draw();
    } catch (error) {
      toast(t('error.' + error.code));
    }
  };

  const reflect = async (value) => {
    try {
      if (value) await api.setReflection(getItem('bk_token'), sub.id, value);
      sub.reflection = value;
      const skipped = getItem('bk_reflect_done', []);
      skipped.push(sub.id);
      setItem('bk_reflect_done', skipped);
      toast(t('reflect.thanks'));
      draw();
    } catch (error) {
      toast(t('error.' + error.code));
    }
  };

  function draw() {
    const name = sub['org_name_' + lang] || sub.org_name_ru;
    const state = getLadderState({ hasVoice: false, listened: true, submission: sub });
    const statusLine = el('ol', { class: 'status-line', 'aria-label': t('status.title') });
    const reached = STATUS_ORDER.indexOf(sub.status);
    STATUS_ORDER.forEach((status, index) => {
      statusLine.append(el('li', { class: index <= reached ? 'on' : '' }, t('status.' + status)));
    });

    const parts = [
      el('div', { class: 'card-head' }, el('h3', {}, name), el('span', { class: 'small muted' }, formatDate(sub.created_at))),
      ladderView(state, false),
      statusLine,
      el('details', {}, el('summary', {}, t('my.your_answer')),
        sub.question ? el('p', { class: 'small' }, el('strong', {}, t('task.question_label') + ': '), sub.question) : null,
        el('p', { class: 'answer-text' }, sub.answer))
    ];

    if (sub.status !== 'feedback_ready') {
      parts.push(el('p', { class: 'small muted row' }, icon('clock', null, 'icon-sm'), t('my.waiting_note')));
      parts.push(el('a', { class: 'btn btn-quiet btn-sm', href: '#/inbox?s=' + sub.id }, icon('mail', null, 'icon-sm'), t('inbox.write')));
      box.replaceChildren(...parts);
      return;
    }

    // Отзыв готов: аудио, текст, совет.
    parts.push(el('h3', { class: 'row', style: 'margin-top:12px' }, icon('s-feedback'), t('my.feedback_title')));
    if (sub.audio_path) parts.push(audioPlayer(api.audioUrl(sub.audio_path, 'feedback-audio')));
    if (sub.feedback_text) parts.push(el('p', { class: 'answer-text' }, sub.feedback_text));
    if (sub.advice_quote) parts.push(el('p', { class: 'row', style: 'color:var(--copper-text);font-weight:600' }, icon('useful'), '«' + sub.advice_quote + '»'));

    // «Было полезно?» — одно нажатие.
    parts.push(el('p', { style: 'margin:12px 0 6px;font-weight:600' }, t('rate.question')));
    parts.push(el('div', { class: 'row' },
      el('button', { class: 'btn btn-quiet', 'aria-pressed': sub.rating === 1 ? 'true' : 'false', onclick: () => rate(1) }, icon('useful'), t('rate.useful')),
      el('button', { class: 'btn btn-quiet', 'aria-pressed': sub.rating === -1 ? 'true' : 'false', onclick: () => rate(-1) }, icon('not-mine'), t('rate.not_mine'))
    ));
    if (sub.rating === -1) parts.push(el('p', { class: 'hint' }, t('rate.not_mine_note')));

    // «Что изменилось?» — после оценки, один раз, можно пропустить.
    const reflectDone = sub.reflection || getItem('bk_reflect_done', []).includes(sub.id);
    if (sub.rating && !reflectDone) {
      const options = el('div', { class: 'stack' });
      for (const value of REFLECTIONS) {
        options.append(el('button', { class: 'btn btn-quiet btn-wide', style: 'justify-content:flex-start', onclick: () => reflect(value) }, t('reflect.' + value)));
      }
      options.append(el('button', { class: 'btn btn-ghost btn-sm', onclick: () => reflect(null) }, t('reflect.skip')));
      parts.push(el('fieldset', {}, el('legend', {}, t('reflect.question')), options));
    }

    // Новая рекомендация с объяснением.
    if (sub.rating && orgs) {
      const top = recommend(getProfile(), untriedOrgs(), getItem('bk_interest', null), 1)[0];
      if (top) {
        parts.push(el('a', { class: 'card', href: '#/org/' + top.org.id, style: 'border-color:var(--sage)' },
          el('p', { class: 'small muted', style: 'margin:0' }, t('rec.next')),
          el('h3', {}, localized(top.org, 'name')),
          el('p', { class: 'small', style: 'margin:0;color:var(--copper-text)' }, reasonText(top.reason))));
      }
    }

    if (sub.visited) parts.push(notice('ok', t('my.visited')));
    else parts.push(visitBlock());
    parts.push(el('a', { class: 'btn btn-quiet btn-sm', href: '#/inbox?s=' + sub.id }, icon('mail', null, 'icon-sm'), t('inbox.write')));
    box.replaceChildren(...parts);
  }

  draw();
  return box;
}

async function sharePassport() {
  try {
    const module = await import('./passport-draw.js');
    await module.sharePassport(getItem('bk_nick'), mySubs, getLang());
  } catch (error) {
    toast(t('passport.error'));
  }
}

async function renderMy() {
  const { nick } = ensureIdentity();
  await ensureOrgs().catch(() => {});
  await ensureMy(true);
  const section = el('section', {},
    el('h1', {}, t('my.title')),
    el('p', { class: 'row' }, icon('person'), el('span', {}, t('age.your_nick'), ' ', el('strong', {}, nick)))
  );
  if (myOffline) section.append(notice('offline', t('net.cached')));

  for (const item of api.getQueue()) {
    const org = findOrg(item.payload.p_org_id);
    section.append(el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', {}, org ? localized(org, 'name') : ''), el('span', { class: 'badge badge-wait' }, icon('offline', null, 'icon-sm'), t('my.queued_badge'))),
      el('p', { class: 'small muted' }, t('task.queued'))
    ));
  }

  if (mySubs.length === 0 && api.getQueue().length === 0) {
    section.append(el('div', { class: 'card' }, el('p', {}, t('my.empty')), el('a', { class: 'btn', href: '#/search' }, icon('next'), t('my.go_list'))));
  }
  section.append(el('a', { class: 'card linked-row', href: '#/calendar' }, icon('clock'),
    el('span', {}, el('strong', { style: 'display:block' }, t('cal.title')), el('span', { class: 'small muted' }, t('cal.subtitle'))),
    el('span', { class: 'end' }, icon('next', null, 'icon-sm'))));
  for (const sub of mySubs) {
    const meeting = meetingNotice(sub);
    if (meeting && new Date(sub.meeting_at) >= Date.now() - 86400000) section.append(meeting);
    section.append(submissionCard(sub));
  }

  if (mySubs.length > 0) {
    section.append(el('div', { class: 'card' },
      el('h2', { style: 'margin-top:0' }, t('passport.title')),
      el('p', { class: 'small' }, t('passport.text')),
      el('button', { class: 'btn', onclick: sharePassport }, icon('share'), t('passport.button'))
    ));
  }
  section.append(el('a', { class: 'card row', href: '#/profile', style: 'flex-wrap:nowrap' }, icon('key'), el('span', {}, t('my.code_hint'))));
  return section;
}

// ---------- Экран: календарь (встречи и сроки отзывов) ----------
function subName(sub) {
  return getLang() === 'kk' ? sub.org_name_kk : sub.org_name_ru;
}

function meetingExtra(event) {
  return event.type === 'meeting' ? icsButton(event) : null;
}

async function renderCalendar() {
  ensureIdentity();
  await ensureMy(true);
  const events = studentEvents(mySubs, subName);
  const next = upcoming(events);
  return el('section', {},
    el('h1', { class: 'row' }, icon('clock'), t('cal.title')),
    el('p', { class: 'muted' }, t('cal.subtitle')),
    next.length
      ? el('div', { class: 'card' }, el('h2', { style: 'margin-top:0' }, t('cal.upcoming')),
        el('ul', { class: 'cal-list' }, ...next.map((event) => eventRow(event, meetingExtra, true))))
      : el('div', { class: 'card' }, el('p', {}, t('cal.empty')), el('a', { class: 'btn', href: '#/search' }, icon('search'), t('my.go_list'))),
    el('div', { class: 'card' }, calendarView(events, meetingExtra)));
}

// Встреча в карточке ответа и на главной.
function meetingNotice(sub) {
  if (!sub.meeting_at) return null;
  const event = { type: 'meeting', at: sub.meeting_at, title: subName(sub), format: sub.meeting_format, place: sub.meeting_place, id: sub.id };
  return el('div', { class: 'card meeting-card' },
    el('p', { class: 'row', style: 'margin:0;font-weight:700' }, icon('group'), t('cal.meeting_set')),
    el('p', { style: 'margin:4px 0' }, dateOf(sub.meeting_at), ', ', timeOf(sub.meeting_at), ' · ', t('cal.format_' + (sub.meeting_format || 'offline'))),
    sub.meeting_place ? el('p', { class: 'small', style: 'margin:0' }, sub.meeting_place) : null,
    icsButton(event));
}

// ---------- Экран: сообщения (внутренняя почта с координатором) ----------
let unreadTimer = null;

// Счётчик непрочитанных на значке в шапке. Спрашиваем сервер, только если ученик уже что-то сдавал.
async function refreshUnread() {
  const badge = document.getElementById('unread');
  if (!badge) return;
  let count = 0;
  if (getItem('bk_has_subs', false)) {
    try { count = await api.myUnread(ensureIdentity().token); } catch (error) { count = 0; }
  }
  badge.hidden = !count;
  badge.textContent = count > 9 ? '9+' : String(count);
}

function messageBubble(message) {
  if (message.kind !== 'text') {
    const href = message.kind === 'meeting' ? '#/calendar' : '#/my';
    return el('a', { class: 'msg msg-system', href },
      icon(message.kind === 'meeting' ? 'group' : 's-feedback', null, 'icon-sm'),
      el('span', {}, t('inbox.sys_' + message.kind)), el('time', {}, formatDate(message.created_at)));
  }
  return el('div', { class: 'msg msg-' + message.sender },
    el('span', { class: 'msg-who' }, message.sender === 'student' ? t('inbox.me') : t('inbox.coordinator')),
    el('p', {}, message.body),
    el('time', {}, formatDate(message.created_at) + ' ' + timeOf(message.created_at)));
}

async function renderInbox(param, params) {
  const { token } = ensureIdentity();
  await ensureMy(true);
  let messages = [];
  if (mySubs.length) {
    try { messages = await api.myMessages(token); } catch (error) { messages = []; }
    api.readMyMessages(token).then(refreshUnread).catch(() => {});
  }
  const section = el('section', {},
    el('h1', { class: 'row' }, icon('mail'), t('inbox.title')),
    el('p', { class: 'muted' }, t('inbox.subtitle')));
  if (mySubs.length === 0) {
    section.append(el('div', { class: 'card' }, el('p', {}, t('inbox.empty')), el('a', { class: 'btn', href: '#/search' }, icon('search'), t('my.go_list'))));
    return section;
  }
  const focus = params.get('s');
  // Сначала переписки с новыми сообщениями.
  const lastAt = (sub) => Math.max(new Date(sub.created_at).getTime(), ...messages.filter((m) => m.submission_id === sub.id).map((m) => new Date(m.created_at).getTime()));
  const threads = mySubs.slice().sort((a, b) => lastAt(b) - lastAt(a));
  for (const sub of threads) {
    const own = messages.filter((m) => m.submission_id === sub.id);
    const unread = own.filter((m) => m.sender === 'coordinator' && !m.read_at).length;
    const list = el('div', { class: 'msg-list' },
      el('div', { class: 'msg msg-student msg-answer' }, el('span', { class: 'msg-who' }, t('inbox.my_answer')), el('p', {}, sub.answer.length > 240 ? sub.answer.slice(0, 240) + '…' : sub.answer), el('time', {}, formatDate(sub.created_at))),
      ...own.map(messageBubble));
    const area = el('textarea', { rows: 2, maxlength: 2000, placeholder: t('inbox.write_ph'), 'aria-label': t('inbox.write_ph') });
    const message = el('div', { 'aria-live': 'assertive' });
    const send = el('button', { type: 'submit', class: 'btn btn-sm' }, icon('message', null, 'icon-sm'), t('cm.send'));
    const form = el('form', { class: 'msg-form', novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      message.replaceChildren();
      const text = area.value.trim();
      if (!text) return;
      if (findPersonalData(text).length) { message.append(notice('error', t('inbox.no_contacts'))); return; }
      send.disabled = true;
      try {
        await api.sendMessage(token, sub.id, text);
        list.append(messageBubble({ kind: 'text', sender: 'student', body: text, created_at: new Date().toISOString() }));
        area.value = '';
        toast(t('inbox.sent'));
      } catch (error) {
        message.append(notice('error', t('error.' + error.code)));
      }
      send.disabled = false;
    } }, message, area, el('div', { class: 'row', style: 'justify-content:flex-end' }, send));
    section.append(el('details', { class: 'card thread', id: 'thread-' + sub.id, open: focus ? focus === sub.id : unread > 0 || threads[0] === sub },
      el('summary', {},
        el('strong', {}, subName(sub)),
        unread ? el('span', { class: 'badge badge-new' }, t('inbox.new', { n: unread })) : el('span', { class: 'small muted' }, t('inbox.count', { n: own.length }))),
      list, form));
  }
  return section;
}

// ---------- Экран: команда ----------
function renderTeam() {
  const list = el('ul', { class: 'team' });
  for (const member of CONFIG.team) {
    const role = pick(member, 'role').text;
    list.append(el('li', {},
      el('span', { class: 'monogram', 'aria-hidden': 'true' }, initials(member.name)),
      el('span', {}, el('strong', { style: 'display:block' }, member.name), role ? el('span', { class: 'small muted' }, role) : null)
    ));
  }
  return el('section', {},
    el('h1', {}, t('team.title')),
    el('p', { class: 'muted' }, t('team.subtitle')),
    list,
    el('h2', {}, t('team.why_title')),
    el('p', {}, t('team.why_text')),
    el('p', { style: 'font-weight:700;color:var(--copper-text)' }, t('team.motto')),
    CONFIG.teamContact ? el('p', { class: 'small' }, t('team.contact'), ' ', CONFIG.teamContact) : null
  );
}

// ---------- Экран: какие данные мы храним ----------
function renderPrivacy() {
  const list = el('ul', {});
  for (const key of ['keep', 'never', 'account', 'community', 'where', 'delete', 'visit']) list.append(el('li', {}, t('privacy.' + key)));
  return el('section', {}, el('h1', {}, t('privacy.title')), list);
}

function renderNotFound() {
  return el('section', {}, el('h1', {}, t('common.not_found')), el('a', { class: 'btn', href: '#/home' }, t('common.home')));
}

// ---------- Роутер ----------
const SCREENS = {
  home: renderHome,
  search: (param, params) => renderSearch(params),
  list: (param, params) => renderSearch(params),       // старые ссылки
  interest: (param, params) => renderSearch(params),   // старые ссылки
  saved: renderSaved,
  city: renderCity,
  lang: renderLang,
  age: renderAge,
  org: renderOrg,
  task: renderTask,
  my: renderMy,
  profile: () => (auth.currentUser() ? renderPortfolio() : renderProfile()),
  settings: renderProfile,
  setup: renderSetup,
  u: renderPublicProfile,
  community: (param, params) => renderCommunities(params),
  c: renderCommunity,
  mentor: renderMentor,
  'new-community': renderNewCommunity,
  calendar: renderCalendar,
  inbox: renderInbox,
  login: renderLogin,
  signup: renderSignup,
  forgot: renderForgot,
  newpass: renderNewPassword,
  team: renderTeam,
  privacy: renderPrivacy
};

// Какая вкладка нижней панели подсвечена для каждого экрана.
const TAB_OF = { home: 'home', search: 'search', list: 'search', interest: 'search', org: 'search', task: 'search', saved: 'profile', my: 'my',
  calendar: 'my', inbox: 'my', community: 'community', c: 'community', mentor: 'community', 'new-community': 'community',
  settings: 'profile', setup: 'profile', u: 'profile', profile: 'profile', login: 'profile', signup: 'profile', forgot: 'profile', newpass: 'profile', team: 'profile', privacy: 'profile', city: 'home' };

// Куда вести, если адрес пустой: на первый незаполненный шаг знакомства.
function defaultScreen() {
  if (!getItem('bk_lang', null)) return 'lang';
  if (!getItem('bk_city', null)) return 'city';
  if (!getItem('bk_age', null)) return 'age';
  return 'home';
}

async function route() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/');
  const name = parts[0] || defaultScreen();
  const param = parts[1] ? decodeURIComponent(parts[1]) : null;
  const params = new URLSearchParams(query || '');
  const main = document.getElementById('main');
  for (const link of document.querySelectorAll('.tabbar a')) {
    link.setAttribute('aria-current', link.dataset.tab === TAB_OF[name] ? 'page' : 'false');
  }
  document.querySelector('.tabbar').hidden = ['lang', 'city', 'age'].includes(name) && !getItem('bk_age', null);
  main.replaceChildren(el('p', { class: 'loading', role: 'status' }, t('common.loading')));
  try {
    const screen = SCREENS[name] || renderNotFound;
    main.replaceChildren(await screen(param, params));
  } catch (error) {
    main.replaceChildren(
      notice('error', t('error.' + (error.code || 'server'))),
      el('button', { class: 'btn', onclick: () => { orgs = null; route(); } }, t('common.retry'))
    );
  }
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
  if (['home', 'my'].includes(name)) refreshUnread();
}

// ---------- Шапка ----------
function updateHeader() {
  const lang = getLang();
  document.getElementById('city').textContent = currentCity()[lang];
  const switcher = document.getElementById('lang-switch');
  switcher.lastChild.textContent = lang === 'kk' ? 'Рус' : 'Қаз';
  switcher.setAttribute('aria-label', t('lang.switch'));
  const theme = document.getElementById('theme-switch');
  const dark = currentThemeMode() === 'dark';
  theme.replaceChildren(icon(dark ? 'sun' : 'moon', null, 'icon-sm'));
  theme.setAttribute('aria-label', dark ? t('set.to_light') : t('set.to_dark'));
}

// Кнопка в шапке: быстро переключить светлую / тёмную тему.
function switchTheme() {
  const next = currentThemeMode() === 'dark' ? 'light' : 'dark';
  setItem('bk_theme', next);
  applyTheme(next);
  updateHeader();
}

async function switchLanguage() {
  const next = getLang() === 'kk' ? 'ru' : 'kk';
  setItem('bk_lang', next);
  await loadLang(next);
  updateHeader();
  route();
}

// Когда появилась сеть — отправляем ответы из очереди.
async function onOnline() {
  if (api.getQueue().length === 0) return;
  const result = await api.flushQueue();
  if (result.sent > 0) {
    setItem('bk_has_subs', true);
    for (let i = 0; i < result.sent; i++) api.logEvent('submitted');
    toast(t('queue.sent', { n: result.sent }));
    myLoaded = false;
    if (location.hash.startsWith('#/my')) route();
  }
  if (result.failed > 0) toast(t('queue.failed'));
}

// «Открыли сайт» — не чаще раза в день с одного телефона, без идентификаторов.
function logOpened() {
  const today = new Date().toISOString().slice(0, 10);
  if (getItem('bk_opened_day', '') !== today) {
    setItem('bk_opened_day', today);
    api.logEvent('opened');
  }
}

async function start() {
  applyTheme(getItem('bk_theme', 'auto'));
  await loadLang(getItem('bk_lang', 'ru'));
  ensureIdentity();
  // Сейчас работаем в одном городе (Актобе): выбираем его сами, экран выбора города не нужен.
  if (CONFIG.cities.length === 1 && getItem('bk_city', null) !== CONFIG.cities[0].id) setItem('bk_city', CONFIG.cities[0].id);
  setupAccount({ route, updateHeader, resetMy: () => { mySubs = []; myLoaded = false; } });
  setupCommunity({ route, sharePassport: async () => { await ensureMy(true); return sharePassport(); } });
  // Возврат по ссылке из письма (подтверждение почты или сброс пароля).
  const redirectType = await auth.consumeRedirect().catch(() => null);
  if (redirectType === 'recovery') location.hash = '#/newpass';
  if (auth.currentUser()) await syncAccount();
  if (redirectType === 'signup') { toast(t('acc.confirmed')); location.hash = '#/home'; }
  updateHeader();
  document.getElementById('lang-switch').addEventListener('click', switchLanguage);
  document.getElementById('theme-switch').addEventListener('click', switchTheme);
  window.addEventListener('hashchange', route);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', () => toast(t('net.offline')));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  logOpened();
  await route();
  refreshUnread();
  clearInterval(unreadTimer);
  unreadTimer = setInterval(() => { if (!document.hidden) refreshUnread(); }, 60000);
  onOnline();
}

start();
