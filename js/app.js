// Bir Kun — экраны школьника. Одностраничный сайт на hash-роутинге:
// #/lang, #/age, #/interest, #/list, #/org/:id, #/task/:id, #/my, #/team, #/privacy.

import { CONFIG } from '../config.js';
import { loadLang, t, getLang, pick } from './i18n.js';
import { el, icon, ladderView, audioPlayer, notice, toast, formatDate, copyText, initials } from './ui.js';
import * as api from './api.js';
import { generateNick } from './logic/nick.js';
import { generateToken, isValidToken, formatRecoveryCode, parseRecoveryCode } from './logic/token.js';
import { findPersonalData } from './logic/pii.js';
import { getLadderState, pickSubmission } from './logic/ladder.js';
import { emptyProfile, updateProfile, recommend, hasRatings } from './logic/recommend.js';
import { formatSalary, formatNumber, buildContextLine, compareStayLeave } from './logic/money.js';

const INTERESTS = ['medicine', 'tech', 'education', 'it', 'service'];
const REFLECTIONS = ['more', 'not_mine', 'study_here', 'leave_maybe_return', 'unsure'];
const TAG_ICONS = { people: 'a-people', tech: 'a-tech', info: 'a-info', hands: 'a-hands', head: 'a-head', inside: 'a-inside', outside: 'a-outside' };

// ---------- Хранилище на телефоне (localStorage) ----------
// Здесь лежит всё «личное» школьника: ник, токен, профиль весов. На сервер уходит только ник и ответ.
function getItem(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}
function setItem(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) { /* нет места — не критично */ }
}
function removeItem(key) {
  try { localStorage.removeItem(key); } catch (error) { /* ничего */ }
}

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

function getProfile() {
  return getItem('bk_profile', emptyProfile());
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
    location.hash = '#/age';
  };
  const steps = el('ol', { class: 'facts' });
  for (const step of ['listen', 'try', 'feedback', 'visit']) {
    steps.append(el('li', {}, icon('s-' + step), el('span', {}, el('strong', {}, t('step.' + step)), ' — ', t('welcome.' + step))));
  }
  return el('section', {},
    el('img', { src: '/icons/logo.svg', alt: '', width: 64, height: 64 }),
    el('h1', {}, t('welcome.title')),
    el('p', {}, t('welcome.text', { city: CONFIG.city[getLang()] })),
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
    location.hash = '#/interest';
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

// ---------- Экран: интерес ----------
function renderInterest() {
  const current = getItem('bk_interest', null);
  const tiles = el('div', { class: 'tiles' });
  for (const interest of INTERESTS) {
    tiles.append(el('button', {
      class: 'tile',
      'aria-current': current === interest ? 'true' : null,
      onclick: () => {
        setItem('bk_interest', interest);
        api.logEvent('chose_interest');
        location.hash = '#/list';
      }
    }, icon('i-' + interest), t('interest.' + interest)));
  }
  return el('section', {}, el('h1', {}, t('interest.title')), el('p', { class: 'muted' }, t('interest.hint')), tiles);
}

// ---------- Экран: список организаций ----------
function reasonText(reason) {
  if (reason.type === 'liked') return t('reason.liked', { tag: t('tagw.' + reason.tag) });
  if (reason.type === 'opposite') return t('reason.opposite', { tag: t('tagw.' + reason.tag) });
  if (reason.type === 'interest') return t('reason.interest');
  return t('reason.new');
}

function orgCard(org, reason) {
  const salary = formatSalary(org.salary_min, org.salary_max);
  return el('a', { class: 'card', href: '#/org/' + org.id },
    el('div', { class: 'card-head' }, el('h3', {}, localized(org, 'name')), demoBadge(org)),
    el('p', { class: 'small muted' }, localized(org, 'worker')),
    salary ? el('p', { class: 'small' }, t('salary.from_worker'), ' ', el('strong', {}, salary)) : null,
    reason ? el('p', { class: 'small row', style: 'color: var(--copper-text)' }, icon('ladder', null, 'icon-sm'), reasonText(reason)) : null,
    ladderView(ladderStateFor(org), true)
  );
}

async function renderList() {
  await ensureOrgs();
  await ensureMy(false);
  const interest = getItem('bk_interest', null);
  if (!interest) { location.hash = '#/interest'; return el('div'); }
  const profile = getProfile();
  const section = el('section', {},
    el('h1', {}, t('list.title', { interest: t('interest.' + interest) })),
    el('p', { class: 'row' }, icon('i-' + interest), el('a', { href: '#/interest' }, t('list.change_interest')))
  );
  if (orgsOffline) section.append(notice('offline', t('net.cached')));

  // «Тебе может подойти» — появляется после первой оценки.
  section.append(el('h2', {}, t('rec.title')));
  if (hasRatings(profile)) {
    for (const item of recommend(profile, untriedOrgs(), interest, 3)) section.append(orgCard(item.org, item.reason));
  } else {
    section.append(el('p', { class: 'muted' }, t('rec.empty')));
  }

  const matching = orgs.filter((org) => org.interest === interest);
  const others = orgs.filter((org) => org.interest !== interest);
  section.append(el('h2', {}, t('list.by_interest')));
  if (matching.length === 0) section.append(el('p', { class: 'muted' }, t('list.none')));
  for (const org of matching) section.append(orgCard(org, null));
  if (others.length > 0) {
    section.append(el('h2', {}, t('list.others')));
    for (const org of others) section.append(orgCard(org, null));
  }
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
  const result = compareStayLeave(org, CONFIG.costs);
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
      const fact = CONFIG.costs[side][item];
      if (fact && fact.source && !sources.includes(fact.source + ', ' + fact.date)) sources.push(fact.source + ', ' + fact.date);
    }
  }
  return el('div', { class: 'card' },
    el('h2', { style: 'margin-top:0' }, t('calc.title')),
    el('div', { class: 'compare' },
      column(t('calc.stay', { city: CONFIG.city[getLang()] }), result.stay, CONFIG.costs.stay),
      column(t('calc.leave'), result.leave, CONFIG.costs.leave)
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

  const section = el('section', {},
    backLink('#/list'),
    el('div', { class: 'card-head', style: 'margin-top:12px' }, el('h1', {}, localized(org, 'name')), demoBadge(org)),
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
  const context = buildContextLine(CONFIG.facts, getLang());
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
    el('p', {}, localized(org, 'task')),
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
    el('div', { class: 'card' }, el('h2', { style: 'margin-top:0' }, t('task.title')), el('p', {}, localized(org, 'task'))),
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
    box.replaceChildren(...parts);
  }

  draw();
  return box;
}

function recoveryBlock() {
  const token = ensureIdentity().token;
  const code = formatRecoveryCode(token);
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
      updateHeader();
      toast(t('my.code_restored'));
      route();
    } catch (error) {
      message.append(notice('error', t('error.' + error.code)));
    }
  };
  return el('div', { class: 'card' },
    el('h2', { class: 'row', style: 'margin-top:0' }, icon('key'), t('my.code_title')),
    el('p', { class: 'small' }, t('my.code_text')),
    el('p', { class: 'code', 'aria-label': t('my.code_title') }, code),
    el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => toast(await copyText(code) ? t('common.copied') : t('common.copy_failed')) }, icon('copy', null, 'icon-sm'), t('common.copy')),
    el('details', { style: 'margin-top:12px' },
      el('summary', {}, t('my.code_other')),
      el('label', { for: 'restore' }, t('my.code_enter')),
      input,
      el('button', { class: 'btn btn-sm', style: 'margin-top:8px', onclick: restore }, t('my.code_open')),
      message
    )
  );
}

function deleteBlock() {
  const remove = async () => {
    if (!confirm(t('my.delete_confirm'))) return;
    try {
      await api.deleteMyData(ensureIdentity().token);
      for (const key of ['bk_token', 'bk_nick', 'bk_profile', 'bk_listened', 'bk_queue', 'bk_my_cache', 'bk_has_subs', 'bk_reflect_done']) removeItem(key);
      mySubs = [];
      myLoaded = false;
      ensureIdentity();
      updateHeader();
      toast(t('my.deleted'));
      route();
    } catch (error) {
      toast(t('error.' + error.code));
    }
  };
  return el('div', { class: 'card' },
    el('h2', { style: 'margin-top:0' }, t('my.delete_title')),
    el('p', { class: 'small' }, t('my.delete_text')),
    el('button', { class: 'btn btn-danger', onclick: remove }, icon('delete'), t('my.delete'))
  );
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
    section.append(el('div', { class: 'card' }, el('p', {}, t('my.empty')), el('a', { class: 'btn', href: '#/list' }, icon('next'), t('my.go_list'))));
  }
  for (const sub of mySubs) section.append(submissionCard(sub));

  if (mySubs.length > 0) {
    section.append(el('div', { class: 'card' },
      el('h2', { style: 'margin-top:0' }, t('passport.title')),
      el('p', { class: 'small' }, t('passport.text')),
      el('button', { class: 'btn', onclick: sharePassport }, icon('share'), t('passport.button'))
    ));
  }
  section.append(recoveryBlock(), deleteBlock());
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
  for (const key of ['keep', 'never', 'where', 'delete', 'visit']) list.append(el('li', {}, t('privacy.' + key)));
  return el('section', {}, el('h1', {}, t('privacy.title')), list);
}

function renderNotFound() {
  return el('section', {}, el('h1', {}, t('common.not_found')), el('a', { class: 'btn', href: '#/list' }, t('common.home')));
}

// ---------- Роутер ----------
const SCREENS = {
  lang: renderLang,
  age: renderAge,
  interest: renderInterest,
  list: renderList,
  org: renderOrg,
  task: renderTask,
  my: renderMy,
  team: renderTeam,
  privacy: renderPrivacy
};

// Куда вести, если адрес пустой: на первый незаполненный шаг.
function defaultScreen() {
  if (!getItem('bk_lang', null)) return 'lang';
  if (!getItem('bk_age', null)) return 'age';
  if (!getItem('bk_interest', null)) return 'interest';
  return 'list';
}

async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const name = parts[0] || defaultScreen();
  const param = parts[1] ? decodeURIComponent(parts[1]) : null;
  const main = document.getElementById('main');
  main.replaceChildren(el('p', { class: 'loading', role: 'status' }, t('common.loading')));
  try {
    const screen = SCREENS[name] || renderNotFound;
    main.replaceChildren(await screen(param));
  } catch (error) {
    main.replaceChildren(
      notice('error', t('error.' + (error.code || 'server'))),
      el('button', { class: 'btn', onclick: () => { orgs = null; route(); } }, t('common.retry'))
    );
  }
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

// ---------- Шапка ----------
function updateHeader() {
  const lang = getLang();
  document.getElementById('city').textContent = CONFIG.city[lang];
  const switcher = document.getElementById('lang-switch');
  switcher.lastChild.textContent = lang === 'kk' ? 'Рус' : 'Қаз';
  switcher.setAttribute('aria-label', t('lang.switch'));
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
  await loadLang(getItem('bk_lang', 'ru'));
  updateHeader();
  document.getElementById('lang-switch').addEventListener('click', switchLanguage);
  window.addEventListener('hashchange', route);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', () => toast(t('net.offline')));
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  logOpened();
  await route();
  onOnline();
}

start();
