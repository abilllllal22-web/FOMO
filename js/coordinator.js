// FOMO — страница координатора: вход, ответы школьников, организации, воронка, модерация сообществ.
// Здесь используем библиотеку supabase-js: она нужна для входа (Auth) и загрузки файлов (Storage).
// Права координатора проверяет база (таблица coordinators + RLS), а не этот код.

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { CONFIG } from '../config.js';
import { loadLang, t, getLang } from './i18n.js';
import { el, icon, notice, toast, formatDate, copyText, audioPlayer } from './ui.js';
import { audioUrl } from './api.js';
import { sortForCoordinator, isOverdue, findGroupVisits, buildForwardMessage, buildWhatsAppLink } from './logic/coord.js';
import { coordinatorEvents, upcoming, deadlineOf } from './logic/calendar.js';
import { calendarView, eventRow, dateOf, timeOf } from './calendar-ui.js';
import { computeFunnel, countReflections, averageFeedbackHours, toCsv, filterSince, REFLECTIONS } from './logic/funnel.js';

const db = createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey);
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const AUDIO_TYPES = { ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', aac: 'audio/aac', wav: 'audio/wav' };
const INTERESTS = ['medicine', 'mining', 'tech', 'energy', 'construction', 'transport', 'education', 'it', 'service', 'agro', 'creative', 'public'];

let orgs = [];
let subs = [];
let messages = [];
let tab = 'inbox';
let statusFilter = 'all';
let period = '7d';

const main = () => document.getElementById('main');

// Показывает ошибку Supabase понятным текстом.
function showError(error) {
  console.warn(error);
  toast(t('c.error') + (error && error.message ? ': ' + error.message : ''));
}

function cityName(id) {
  const city = CONFIG.cities.find((item) => item.id === id);
  return city ? city[getLang()] : '';
}

// Тема берётся из настроек сайта (светлая / тёмная / как в системе).
function applyTheme() {
  let mode = 'auto';
  try { mode = JSON.parse(localStorage.getItem('bk_theme')) || 'auto'; } catch (error) { mode = 'auto'; }
  if (mode !== 'light' && mode !== 'dark') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
}

function orgName(orgId) {
  const org = orgs.find((item) => item.id === orgId);
  if (!org) return '—';
  return (getLang() === 'kk' && org.name_kk) || org.name_ru;
}

// ---------- Вход ----------
function renderLogin(message) {
  const email = el('input', { type: 'email', id: 'email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true });
  const box = el('div', { 'aria-live': 'assertive' }, message ? notice('error', message) : null);
  const button = el('button', { class: 'btn btn-wide', type: 'submit', style: 'margin-top:16px' }, icon('lock'), t('c.login'));
  const onSubmit = async (event) => {
    event.preventDefault();
    box.replaceChildren();
    button.disabled = true;
    const { error } = await db.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
    button.disabled = false;
    if (error) {
      box.append(notice('error', t('c.login_error')));
      return;
    }
    afterLogin();
  };
  main().replaceChildren(el('section', {},
    el('h1', {}, t('c.title')),
    el('p', { class: 'muted' }, t('c.login_hint')),
    el('form', { onsubmit: onSubmit },
      el('label', { for: 'email' }, t('c.email')), email,
      el('label', { for: 'password' }, t('c.password')), password,
      box, button)
  ));
}

async function afterLogin() {
  main().replaceChildren(el('p', { class: 'loading', role: 'status' }, t('common.loading')));
  const { data: isCoordinator, error } = await db.rpc('is_coordinator');
  if (error || !isCoordinator) {
    await db.auth.signOut();
    renderLogin(t('c.no_access'));
    return;
  }
  await cleanAudioTrash();
  await loadAll();
  renderPanel();
}

// Удаляет аудиофайлы удалённых ответов (их пути складывает в audio_trash триггер базы).
async function cleanAudioTrash() {
  const { data, error } = await db.from('audio_trash').select('path,bucket');
  if (error || !data || data.length === 0) return;
  for (const bucket of ['feedback-audio', 'voice-intro']) {
    const paths = data.filter((row) => row.bucket === bucket).map((row) => row.path);
    if (paths.length === 0) continue;
    const removed = await db.storage.from(bucket).remove(paths);
    if (!removed.error) await db.from('audio_trash').delete().in('path', paths);
  }
}

async function loadAll() {
  const orgResult = await db.from('orgs').select('*').order('created_at');
  if (orgResult.error) showError(orgResult.error);
  orgs = orgResult.data || [];
  const subResult = await db.from('submissions').select('*').order('created_at', { ascending: false }).limit(1000);
  if (subResult.error) showError(subResult.error);
  subs = subResult.data || [];
  const msgResult = await db.from('messages').select('*').order('created_at').limit(5000);
  if (msgResult.error) showError(msgResult.error);
  messages = msgResult.data || [];
}

// ---------- Панель с вкладками ----------
function renderPanel() {
  const tabs = el('div', { class: 'tabs', role: 'tablist' });
  for (const name of ['inbox', 'answers', 'calendar', 'orgs', 'funnel', 'moderation', 'settings']) {
    tabs.append(el('button', {
      role: 'tab',
      'aria-selected': tab === name ? 'true' : 'false',
      onclick: () => { tab = name; renderPanel(); }
    }, t('c.tab.' + name), name === 'inbox' && inboxCount() ? el('span', { class: 'tab-count' }, String(inboxCount())) : null));
  }
  const content = el('div', { role: 'tabpanel' });
  main().replaceChildren(el('section', {},
    el('div', { class: 'card-head' },
      el('h1', {}, t('c.title')),
      el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => { await db.auth.signOut(); renderLogin(); } }, icon('logout', null, 'icon-sm'), t('c.logout'))),
    tabs, content));
  if (tab === 'answers') renderAnswers(content);
  if (tab === 'orgs') renderOrgs(content);
  if (tab === 'funnel') renderFunnel(content);
  if (tab === 'moderation') renderModeration(content);
  if (tab === 'calendar') renderCalendarTab(content);
  if (tab === 'inbox') renderInboxTab(content);
  if (tab === 'settings') renderSettings(content);
}

// ---------- Вкладка «Ответы» ----------
function renderAnswers(container) {
  const select = el('select', { id: 'status-filter', onchange: (event) => { statusFilter = event.target.value; renderPanel(); } });
  for (const value of ['all', 'sent', 'forwarded', 'feedback_ready']) {
    select.append(el('option', { value, selected: statusFilter === value }, t('c.filter.' + value)));
  }
  container.append(el('label', { for: 'status-filter' }, t('c.filter')), select);

  // «Собери группу».
  for (const group of findGroupVisits(subs)) {
    container.append(el('div', { class: 'card group-hint' },
      el('p', { class: 'row', style: 'font-weight:700' }, icon('group'), t('c.group_hint', { n: group.nicks.length, org: orgName(group.orgId) })),
      el('p', { class: 'small' }, group.nicks.join(', '))));
  }

  const filtered = subs.filter((sub) => statusFilter === 'all' || sub.status === statusFilter);
  const overdue = filtered.filter((sub) => isOverdue(sub)).length;
  if (overdue > 0) container.append(notice('error', t('c.overdue_count', { n: overdue })));
  if (filtered.length === 0) container.append(el('p', { class: 'muted' }, t('c.no_answers')));
  for (const sub of sortForCoordinator(filtered)) container.append(answerCard(sub));
}

async function updateSubmission(sub, changes) {
  // .select() возвращает строку из базы: так мы получаем и поля, которые поставил триггер (feedback_at).
  const { data, error } = await db.from('submissions').update(changes).eq('id', sub.id).select().single();
  if (error) { showError(error); return false; }
  Object.assign(sub, data);
  return true;
}

function answerCard(sub) {
  const org = orgs.find((item) => item.id === sub.org_id);
  const late = isOverdue(sub);
  const task = org ? ((sub.lang === 'kk' && org.task_kk) || org.task_ru) : '';
  const forwardText = buildForwardMessage(
    { nick: sub.nick, task, question: sub.question, answer: sub.answer },
    { greeting: t('c.fwd.greeting'), task: t('c.fwd.task'), question: t('c.fwd.question'), answer: t('c.fwd.answer'), tips: t('c.fwd.tips') }
  );
  const link = org ? buildWhatsAppLink(org.worker_whatsapp, forwardText) : null;

  // После копирования/пересылки ставим статус «передано сотруднику».
  const markForwarded = async () => {
    if (sub.status === 'sent' && await updateSubmission(sub, { status: 'forwarded' })) renderPanel();
  };

  const card = el('article', { class: 'card' + (late ? ' late' : '') },
    el('div', { class: 'card-head' },
      el('h3', {}, orgName(sub.org_id)),
      el('span', { class: 'badge ' + (sub.status === 'feedback_ready' ? 'badge-ok' : 'badge-wait') }, t('status.' + sub.status))),
    late ? el('p', { class: 'badge badge-late', style: 'margin:6px 0' }, icon('clock', null, 'icon-sm'), t('c.overdue')) : null,
    sub.status !== 'feedback_ready' ? el('p', { class: 'small row' }, icon('clock', null, 'icon-sm'), t('c.deadline', { date: dateOf(deadlineOf(sub)) + ', ' + timeOf(deadlineOf(sub)) })) : null,
    el('p', { class: 'small muted' }, (org && cityName(org.city) ? cityName(org.city) + ' · ' : '') + sub.nick + ' · ' + sub.age_group + ' · ' + sub.lang.toUpperCase() + ' · ' + formatDate(sub.created_at)),
    sub.question ? el('p', { class: 'small' }, el('strong', {}, t('c.fwd.question') + ': '), sub.question) : null,
    el('p', { class: 'answer-text' }, sub.answer),
    el('div', { class: 'row' },
      el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
        toast(await copyText(forwardText) ? t('common.copied') : t('common.copy_failed'));
        markForwarded();
      } }, icon('copy', null, 'icon-sm'), t('common.copy')),
      link
        ? el('a', { class: 'btn btn-sm', href: link, target: '_blank', rel: 'noopener', onclick: markForwarded }, icon('message', null, 'icon-sm'), t('c.forward'))
        : el('span', { class: 'hint' }, t('c.no_whatsapp')))
  );

  card.append(meetingForm(sub));
  if (sub.status === 'feedback_ready') {
    card.append(el('h3', { class: 'row', style: 'margin-top:12px' }, icon('s-feedback'), t('my.feedback_title')));
    if (sub.audio_path) card.append(audioPlayer(audioUrl(sub.audio_path, 'feedback-audio')));
    if (sub.feedback_text) card.append(el('p', { class: 'answer-text' }, sub.feedback_text));
    const visited = el('input', { type: 'checkbox', id: 'v-' + sub.id, checked: sub.visited, onchange: async (event) => {
      if (await updateSubmission(sub, { visited: event.target.checked })) toast(t('c.saved'));
    } });
    card.append(el('label', { class: 'check', for: 'v-' + sub.id }, visited, el('span', {}, t('c.visited'))));
    const meta = [];
    if (sub.rating) meta.push(t('c.rating') + ': ' + (sub.rating === 1 ? t('rate.useful') : t('rate.not_mine')));
    if (sub.reflection) meta.push(t('reflect.' + sub.reflection));
    if (meta.length) card.append(el('p', { class: 'small muted' }, meta.join(' · ')));
  } else {
    card.append(feedbackForm(sub));
  }
  return card;
}

// Встреча с учеником: дата и время, онлайн или офлайн, адрес или ссылка. Ученик увидит её в своём календаре.
function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function meetingForm(sub) {
  const when = el('input', { type: 'datetime-local', id: 'm-at-' + sub.id, value: toLocalInput(sub.meeting_at) });
  const format = el('select', { id: 'm-f-' + sub.id },
    el('option', { value: 'offline', selected: sub.meeting_format !== 'online' }, t('cal.format_offline')),
    el('option', { value: 'online', selected: sub.meeting_format === 'online' }, t('cal.format_online')));
  const place = el('input', { type: 'text', id: 'm-p-' + sub.id, maxlength: 200, value: sub.meeting_place || '', placeholder: t('c.meeting_place_ph') });
  const save = async (clear) => {
    if (!clear && !when.value) { toast(t('c.meeting_need_date')); return; }
    const changes = clear ? { meeting_at: null, meeting_format: null, meeting_place: null }
      : { meeting_at: new Date(when.value).toISOString(), meeting_format: format.value, meeting_place: place.value.trim() || null };
    if (await updateSubmission(sub, changes)) { toast(t('c.saved')); renderPanel(); }
  };
  return el('details', { class: 'meeting-form', open: Boolean(sub.meeting_at) },
    el('summary', {}, icon('group', null, 'icon-sm'), sub.meeting_at
      ? t('c.meeting_is', { date: dateOf(sub.meeting_at) + ', ' + timeOf(sub.meeting_at) })
      : t('c.meeting_add')),
    el('div', { class: 'grid2' },
      el('div', {}, el('label', { for: when.id }, t('c.meeting_when')), when),
      el('div', {}, el('label', { for: format.id }, t('c.meeting_format')), format)),
    el('label', { for: place.id }, t('c.meeting_place')), place,
    el('div', { class: 'row', style: 'margin-top:8px' },
      el('button', { type: 'button', class: 'btn btn-sm', onclick: () => save(false) }, icon('check', null, 'icon-sm'), t('c.save')),
      sub.meeting_at ? el('button', { type: 'button', class: 'btn btn-quiet btn-sm', onclick: () => save(true) }, t('c.meeting_cancel')) : null));
}

// ---------- Вкладка «Входящие»: переписка с учениками по каждой заявке ----------
// Новое: ответы, на которые ещё никто не отреагировал, и непрочитанные сообщения учеников.
function threadState(sub) {
  const own = messages.filter((m) => m.submission_id === sub.id);
  const unread = own.filter((m) => m.sender === 'student' && !m.read_at).length;
  const last = own.length ? own[own.length - 1].created_at : sub.created_at;
  return { own, unread, last, fresh: sub.status === 'sent' };
}

function inboxCount() {
  return subs.reduce((sum, sub) => { const state = threadState(sub); return sum + state.unread + (state.fresh ? 1 : 0); }, 0);
}

function bubble(message) {
  if (message.kind !== 'text') {
    return el('p', { class: 'msg msg-system' }, icon(message.kind === 'meeting' ? 'group' : 's-feedback', null, 'icon-sm'), t('c.inbox.sys_' + message.kind), ' · ', formatDate(message.created_at));
  }
  return el('div', { class: 'msg msg-' + (message.sender === 'coordinator' ? 'student' : 'coordinator') },
    el('span', { class: 'msg-who' }, message.sender === 'coordinator' ? t('c.inbox.you') : t('c.inbox.student')),
    el('p', {}, message.body), el('time', {}, formatDate(message.created_at) + ' ' + timeOf(message.created_at)));
}

let inboxFilter = 'new';
function renderInboxTab(container) {
  const filters = el('div', { class: 'filters' });
  for (const id of ['new', 'all']) {
    filters.append(el('button', { type: 'button', class: 'chip-btn', 'aria-pressed': inboxFilter === id ? 'true' : 'false', onclick: () => { inboxFilter = id; renderInboxTab(container); } }, t('c.inbox.f_' + id)));
  }
  const list = subs.map((sub) => ({ sub, state: threadState(sub) }))
    .filter((item) => inboxFilter === 'all' || item.state.unread || item.state.fresh)
    .sort((a, b) => new Date(b.state.last) - new Date(a.state.last));
  container.replaceChildren(
    el('div', { class: 'card-head' }, el('p', { class: 'small muted', style: 'margin:0' }, t('c.inbox.hint')),
      el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => { await loadAll(); renderPanel(); } }, t('c.inbox.refresh'))),
    filters);
  if (list.length === 0) container.append(el('p', { class: 'muted' }, t('c.inbox.empty')));
  for (const { sub, state } of list) {
    const thread = el('div', { class: 'msg-list' },
      el('div', { class: 'msg msg-coordinator msg-answer' }, el('span', { class: 'msg-who' }, t('c.inbox.answer')),
        sub.question ? el('p', { class: 'small' }, t('c.fwd.question') + ': ' + sub.question) : null,
        el('p', {}, sub.answer), el('time', {}, formatDate(sub.created_at))),
      ...state.own.map(bubble));
    const area = el('textarea', { rows: 2, maxlength: 2000, placeholder: t('c.inbox.write_ph'), 'aria-label': t('c.inbox.write_ph') });
    const form = el('form', { class: 'msg-form', onsubmit: async (event) => {
      event.preventDefault();
      const text = area.value.trim();
      if (!text) return;
      const { data, error } = await db.from('messages').insert({ submission_id: sub.id, sender: 'coordinator', body: text }).select().single();
      if (error) { showError(error); return; }
      messages.push(data);
      thread.append(bubble(data));
      area.value = '';
      if (sub.status === 'sent') await updateSubmission(sub, { status: 'forwarded' });
      toast(t('inbox.sent'));
    } }, area, el('div', { class: 'row', style: 'justify-content:flex-end' }, el('button', { class: 'btn btn-sm', type: 'submit' }, icon('message', null, 'icon-sm'), t('cm.send'))));
    const card = el('details', { class: 'card thread' + (state.unread ? ' unread' : '') },
      el('summary', {},
        el('strong', {}, orgName(sub.org_id) + ' · ' + sub.nick),
        state.unread ? el('span', { class: 'badge badge-new' }, t('c.inbox.unread', { n: state.unread })) : null,
        state.fresh ? el('span', { class: 'badge badge-wait' }, t('c.inbox.fresh')) : null,
        sub.status !== 'feedback_ready' ? el('span', { class: 'small muted', style: 'display:block' }, t('c.deadline', { date: dateOf(deadlineOf(sub)) + ', ' + timeOf(deadlineOf(sub)) })) : null),
      thread, form);
    card.addEventListener('toggle', async () => {
      if (!card.open || !state.unread) return;
      const now = new Date().toISOString();
      const { error } = await db.from('messages').update({ read_at: now }).eq('submission_id', sub.id).eq('sender', 'student').is('read_at', null);
      if (!error) for (const m of state.own) if (m.sender === 'student' && !m.read_at) m.read_at = now;
    });
    container.append(card);
  }
}

// ---------- Вкладка «Календарь»: до какого числа ответить и какие встречи назначены ----------
function renderCalendarTab(container) {
  const events = coordinatorEvents(subs, (sub) => orgName(sub.org_id));
  const overdue = events.filter((event) => event.type === 'overdue').length;
  const next = upcoming(events, Date.now(), 8);
  container.replaceChildren(
    el('p', { class: 'small muted' }, t('c.cal_hint')),
    overdue ? el('p', { class: 'badge badge-late', style: 'margin:0 0 12px' }, icon('clock', null, 'icon-sm'), t('c.cal_overdue', { n: overdue })) : null,
    next.length ? el('div', { class: 'card' }, el('h2', { style: 'margin-top:0' }, t('cal.upcoming')), el('ul', { class: 'cal-list' }, ...next.map((event) => eventRow(event, null, true)))) : null,
    el('div', { class: 'card' }, calendarView(events)));
}

// ---------- Вкладка «Настройки»: почта для уведомлений ----------
async function renderSettings(container) {
  container.replaceChildren(el('p', { class: 'loading' }, t('common.loading')));
  const { data, error } = await db.from('coord_settings').select('*').eq('id', true).maybeSingle();
  if (error) { showError(error); return; }
  const settings = data || {};
  const email = el('input', { type: 'email', id: 'notify-email', value: settings.notify_email || '', autocomplete: 'email', placeholder: 'name@example.com' });
  const answers = el('input', { type: 'checkbox', id: 'notify-answers', checked: settings.notify_answers !== false });
  const mentors = el('input', { type: 'checkbox', id: 'notify-mentors', checked: settings.notify_mentors !== false });
  container.replaceChildren(el('div', { class: 'card' },
    el('h2', { class: 'row', style: 'margin-top:0' }, icon('mail'), t('c.set.title')),
    el('p', { class: 'small' }, t('c.set.text')),
    el('label', { for: 'notify-email' }, t('c.set.email')), email,
    el('label', { class: 'check', for: 'notify-answers' }, answers, el('span', {}, t('c.set.answers'))),
    el('label', { class: 'check', for: 'notify-mentors' }, mentors, el('span', {}, t('c.set.mentors'))),
    el('button', { class: 'btn', onclick: async () => {
      const value = email.value.trim();
      if (value && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(value)) { toast(t('auth.error.invalid_email')); return; }
      const result = await db.from('coord_settings').update({ notify_email: value || null, notify_answers: answers.checked, notify_mentors: mentors.checked, updated_at: new Date().toISOString() }).eq('id', true);
      if (result.error) { showError(result.error); return; }
      toast(t('c.saved'));
    } }, icon('check', null, 'icon-sm'), t('c.save')),
    el('p', { class: 'hint' }, t('c.set.hint'))));
}

// Форма «Загрузить отзыв»: аудио из WhatsApp и/или текст, затем «Отзыв получен».
function feedbackForm(sub) {
  const id = sub.id;
  const file = el('input', { type: 'file', id: 'f-' + id, accept: '.ogg,.opus,.m4a,.mp3,.aac,audio/*' });
  const text = el('textarea', { id: 't-' + id, maxlength: 3000, style: 'min-height:96px' });
  const quote = el('input', { type: 'text', id: 'q-' + id, maxlength: 160 });
  const box = el('div', { 'aria-live': 'assertive' });
  const button = el('button', { class: 'btn', type: 'submit' }, icon('check'), t('c.feedback_done'));

  const onSubmit = async (event) => {
    event.preventDefault();
    box.replaceChildren();
    const chosen = file.files[0];
    if (!chosen && !text.value.trim()) { box.append(notice('error', t('c.feedback_empty'))); return; }
    const changes = { status: 'feedback_ready', feedback_text: text.value.trim() || null, advice_quote: quote.value.trim() || null };
    button.disabled = true;
    if (chosen) {
      const path = await uploadAudio(chosen, 'feedback-audio', box);
      if (!path) { button.disabled = false; return; }
      changes.audio_path = path;
    }
    if (await updateSubmission(sub, changes)) {
      toast(t('c.feedback_saved'));
      renderPanel();
    } else {
      button.disabled = false;
    }
  };

  return el('details', { style: 'margin-top:12px' },
    el('summary', {}, t('c.feedback_upload')),
    el('form', { onsubmit: onSubmit },
      el('label', { for: 'f-' + id }, t('c.audio'), el('span', { class: 'hint', style: 'display:block' }, t('c.audio_hint'))), file,
      el('label', { for: 't-' + id }, t('c.feedback_text')), text,
      el('label', { for: 'q-' + id }, t('c.advice'), el('span', { class: 'hint', style: 'display:block' }, t('c.advice_hint'))), quote,
      box, el('div', { style: 'margin-top:12px' }, button)));
}

// Загружает аудио со случайным именем-UUID. Возвращает путь или null при ошибке.
async function uploadAudio(file, bucket, messageBox) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (!AUDIO_TYPES[extension]) { messageBox.append(notice('error', t('c.audio_type'))); return null; }
  if (file.size > MAX_AUDIO_BYTES) { messageBox.append(notice('error', t('c.audio_size'))); return null; }
  const path = crypto.randomUUID() + '.' + extension;
  const { error } = await db.storage.from(bucket).upload(path, file, { contentType: AUDIO_TYPES[extension], upsert: false });
  if (error) { messageBox.append(notice('error', t('c.upload_error') + ' ' + error.message)); return null; }
  return path;
}

// ---------- Вкладка «Организации» ----------
function renderOrgs(container) {
  container.append(el('button', { class: 'btn', onclick: () => renderOrgForm(container, null) }, icon('edit'), t('c.org_add')));
  for (const org of orgs) {
    container.append(el('div', { class: 'card' },
      el('div', { class: 'card-head' },
        el('h3', {}, org.name_ru),
        el('span', { class: 'row' },
          org.is_demo ? el('span', { class: 'badge badge-demo' }, t('common.demo')) : null,
          el('span', { class: 'badge ' + (org.is_active ? 'badge-ok' : 'badge-wait') }, org.is_active ? t('c.active') : t('c.hidden')))),
      el('p', { class: 'small muted' }, (cityName(org.city) ? cityName(org.city) + ' · ' : '') + t('interest.' + org.interest) + ' · ' + t('tag.' + org.tag_with) + ' · ' + t('tag.' + org.tag_how) + ' · ' + t('tag.' + org.tag_where)),
      el('div', { class: 'row' },
        el('button', { class: 'btn btn-quiet btn-sm', onclick: () => renderOrgForm(container, org) }, icon('edit', null, 'icon-sm'), t('c.edit')),
        el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
          const { error } = await db.from('orgs').update({ is_active: !org.is_active }).eq('id', org.id);
          if (error) return showError(error);
          org.is_active = !org.is_active;
          renderPanel();
        } }, icon('hide', null, 'icon-sm'), org.is_active ? t('c.hide') : t('c.show')))));
  }
}

// Поле формы с подписью.
function field(id, label, input, hint) {
  input.id = id;
  return el('div', {}, el('label', { for: id }, label, hint ? el('span', { class: 'hint', style: 'display:block' }, hint) : null), input);
}

function selectInput(options, value, labelPrefix) {
  const select = el('select', {});
  for (const option of options) select.append(el('option', { value: option, selected: option === value }, t(labelPrefix + option)));
  return select;
}

function renderOrgForm(container, org) {
  const data = org || { city: CONFIG.defaultCity, interest: 'medicine', tag_with: 'people', tag_how: 'hands', tag_where: 'inside', task_type: 'questions', duration_min: 90, is_active: true };
  const inputs = {
    interest: selectInput(INTERESTS, data.interest, 'interest.'),
    city: el('select', {}, ...CONFIG.cities.map((city) => el('option', { value: city.id, selected: city.id === data.city }, city[getLang()]))),
    tag_with: selectInput(['people', 'tech', 'info'], data.tag_with, 'tag.'),
    tag_how: selectInput(['hands', 'head'], data.tag_how, 'tag.'),
    tag_where: selectInput(['inside', 'outside'], data.tag_where, 'tag.'),
    task_type: selectInput(['questions', 'case'], data.task_type, 'task.type.'),
    duration_min: el('input', { type: 'number', min: 15, max: 240, value: data.duration_min }),
    salary_min: el('input', { type: 'number', min: 0, step: 1000, value: data.salary_min || '' }),
    salary_max: el('input', { type: 'number', min: 0, step: 1000, value: data.salary_max || '' }),
    worker_whatsapp: el('input', { type: 'tel', value: data.worker_whatsapp || '' })
  };
  for (const name of ['name', 'worker', 'path']) {
    inputs[name + '_ru'] = el('input', { type: 'text', value: data[name + '_ru'] || '' });
    inputs[name + '_kk'] = el('input', { type: 'text', value: data[name + '_kk'] || '' });
  }
  inputs.task_ru = el('textarea', {}, data.task_ru || '');
  inputs.task_kk = el('textarea', {}, data.task_kk || '');
  const voice = el('input', { type: 'file', accept: '.ogg,.opus,.m4a,.mp3,.aac,audio/*' });
  const consent = el('input', { type: 'checkbox', id: 'voice-consent', checked: data.voice_consent });
  const active = el('input', { type: 'checkbox', id: 'org-active', checked: data.is_active });
  const box = el('div', { 'aria-live': 'assertive' });

  const onSubmit = async (event) => {
    event.preventDefault();
    box.replaceChildren();
    const record = {};
    for (const name of Object.keys(inputs)) record[name] = inputs[name].value.trim() || null;
    for (const name of ['duration_min', 'salary_min', 'salary_max']) record[name] = record[name] ? Number(record[name]) : null;
    record.duration_min = record.duration_min || 90;
    record.is_active = active.checked;
    if (!record.name_ru || !record.task_ru) { box.append(notice('error', t('c.org_required'))); return; }
    const chosen = voice.files[0];
    if (chosen && !consent.checked) { box.append(notice('error', t('c.voice_consent_required'))); return; }
    if (chosen) {
      const path = await uploadAudio(chosen, 'voice-intro', box);
      if (!path) return;
      record.voice_intro_path = path;
      record.voice_consent = true;
    } else if (!consent.checked) {
      // Без согласия голос не публикуем: убираем ссылку, файл уйдёт в корзину.
      if (data.voice_intro_path && !data.voice_intro_path.startsWith('/')) {
        await db.from('audio_trash').insert({ path: data.voice_intro_path, bucket: 'voice-intro' });
      }
      record.voice_intro_path = null;
      record.voice_consent = false;
    }
    const query = org ? db.from('orgs').update(record).eq('id', org.id) : db.from('orgs').insert(record);
    const { error } = await query;
    if (error) { box.append(notice('error', t('c.error') + ': ' + error.message)); return; }
    toast(t('c.saved'));
    await loadAll();
    renderPanel();
  };

  container.replaceChildren(el('form', { class: 'card', onsubmit: onSubmit },
    el('h2', { style: 'margin-top:0' }, org ? t('c.org_edit') : t('c.org_add')),
    el('div', { class: 'grid2' }, field('o-city', t('c.f.city'), inputs.city), field('o-interest', t('c.f.interest'), inputs.interest)),
    el('div', { class: 'grid2' }, field('o-with', t('c.f.with'), inputs.tag_with), field('o-how', t('c.f.how'), inputs.tag_how)),
    field('o-where', t('c.f.where'), inputs.tag_where),
    field('o-name-ru', t('c.f.name') + ' (RU) *', inputs.name_ru),
    field('o-name-kk', t('c.f.name') + ' (KK)', inputs.name_kk),
    field('o-worker-ru', t('c.f.worker') + ' (RU)', inputs.worker_ru, t('c.f.worker_hint')),
    field('o-worker-kk', t('c.f.worker') + ' (KK)', inputs.worker_kk),
    field('o-path-ru', t('c.f.path') + ' (RU)', inputs.path_ru),
    field('o-path-kk', t('c.f.path') + ' (KK)', inputs.path_kk),
    el('div', { class: 'grid2' }, field('o-smin', t('c.f.salary_min'), inputs.salary_min), field('o-smax', t('c.f.salary_max'), inputs.salary_max)),
    field('o-task-ru', t('c.f.task') + ' (RU) *', inputs.task_ru),
    field('o-task-kk', t('c.f.task') + ' (KK)', inputs.task_kk),
    el('div', { class: 'grid2' }, field('o-type', t('c.f.task_type'), inputs.task_type), field('o-dur', t('c.f.duration'), inputs.duration_min)),
    field('o-wa', t('c.f.whatsapp'), inputs.worker_whatsapp, t('c.f.whatsapp_hint')),
    field('o-voice', t('c.f.voice'), voice, data.voice_intro_path ? t('c.f.voice_has') : t('c.audio_hint')),
    el('label', { class: 'check', for: 'voice-consent' }, consent, el('span', {}, t('c.f.voice_consent'))),
    el('label', { class: 'check', for: 'org-active' }, active, el('span', {}, t('c.f.active'))),
    box,
    el('div', { class: 'row' },
      el('button', { class: 'btn', type: 'submit' }, icon('check'), t('c.save')),
      el('button', { class: 'btn btn-quiet', type: 'button', onclick: () => renderPanel() }, t('c.cancel')))));
  container.querySelector('select').focus();
}

// ---------- Вкладка «Воронка» ----------
async function renderFunnel(container) {
  const since = period === '7d' ? new Date(Date.now() - 7 * 24 * 3600 * 1000) : null;
  container.append(el('div', { class: 'row' },
    el('button', { class: 'btn btn-quiet btn-sm', 'aria-pressed': period === '7d' ? 'true' : 'false', onclick: () => { period = '7d'; renderPanel(); } }, t('c.period.7d')),
    el('button', { class: 'btn btn-quiet btn-sm', 'aria-pressed': period === 'all' ? 'true' : 'false', onclick: () => { period = 'all'; renderPanel(); } }, t('c.period.all'))));
  const placeholder = el('p', { class: 'loading', role: 'status' }, t('common.loading'));
  container.append(placeholder);

  const { data, error } = await db.rpc('event_counts', { p_since: since ? since.toISOString() : null });
  if (error) { placeholder.replaceWith(notice('error', t('c.error'))); return; }
  const counts = {};
  for (const row of data || []) counts[row.step] = Number(row.n);
  const periodSubs = filterSince(subs, since);
  const funnel = computeFunnel(counts, periodSubs);
  const reflections = countReflections(periodSubs);
  const avgHours = averageFeedbackHours(periodSubs);

  const table = el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, t('c.step')), el('th', {}, t('c.count')), el('th', {}, '%'))));
  const body = el('tbody', {});
  for (const step of funnel.steps) {
    body.append(el('tr', {},
      el('td', {}, t('c.funnel.' + step.key), el('div', { class: 'bar', style: 'width:' + Math.min(100, step.percent) + '%' })),
      el('td', { class: 'num' }, String(step.value)),
      el('td', { class: 'num' }, step.percent + '%')));
  }
  table.append(body);

  const reflectList = el('table', {}, el('tbody', {}));
  for (const key of REFLECTIONS.concat(['skipped'])) {
    reflectList.firstChild.append(el('tr', {}, el('td', {}, key === 'skipped' ? t('c.skipped') : t('reflect.' + key)), el('td', { class: 'num' }, String(reflections[key]))));
  }

  const downloadCsv = () => {
    const csv = toCsv(funnel, reflections, avgHours, period);
    const link = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'fomo-metrics-' + period + '.csv' });
    link.click();
  };

  placeholder.replaceWith(el('div', {},
    el('div', { class: 'card' },
      el('p', { class: 'small muted', style: 'margin:0' }, t('c.main_metric')),
      el('p', { class: 'metric-big' }, String(funnel.contactsPer100)),
      el('p', { class: 'small muted' }, t('c.main_metric_hint'))),
    el('h2', {}, t('c.funnel_title')), table,
    el('h2', {}, t('reflect.question')), reflectList,
    el('h2', {}, t('c.avg_title')),
    el('p', { class: 'row' }, icon('clock'), avgHours === null ? t('c.avg_none') : t('c.avg_value', { h: avgHours })),
    el('button', { class: 'btn btn-quiet', onclick: downloadCsv }, icon('download'), t('c.csv'))));
}

// ---------- Запуск ----------
// ---------- Вкладка «Модерация»: наставники и жалобы ----------
async function renderModeration(container) {
  container.replaceChildren(el('p', { class: 'loading' }, t('common.loading')));
  const [mentors, reports] = await Promise.all([
    db.from('profiles').select('user_id,nick,mentor_status,mentor_org,mentor_position,updated_at').in('mentor_status', ['pending', 'approved']).order('updated_at', { ascending: false }),
    db.from('post_reports').select('post_id,reason,created_at,post:posts(id,body,link_url,author_id,community_id,author:profiles(nick,avatar_path))').order('created_at', { ascending: false }).limit(200)
  ]);
  if (mentors.error) showError(mentors.error);
  if (reports.error) showError(reports.error);
  container.replaceChildren();

  const setStatus = async (profile, status) => {
    const result = await db.rpc('set_mentor_status', { p_user: profile.user_id, p_status: status });
    if (result.error) { showError(result.error); return; }
    toast(t('c.saved'));
    renderModeration(container);
  };
  container.append(el('h2', {}, t('c.mod.mentors')), el('p', { class: 'small muted' }, t('c.mod.mentors_hint')));
  const mentorList = mentors.data || [];
  if (mentorList.length === 0) container.append(el('p', { class: 'muted' }, t('c.mod.none')));
  for (const profile of mentorList) {
    const pending = profile.mentor_status === 'pending';
    container.append(el('div', { class: 'card' + (pending ? ' late' : '') },
      el('div', { class: 'card-head' }, el('h3', {}, profile.nick), el('span', { class: 'badge ' + (pending ? 'badge-wait' : 'badge-ok') }, t('c.mod.' + profile.mentor_status))),
      el('p', {}, el('strong', {}, profile.mentor_org), ' · ', profile.mentor_position),
      el('p', { class: 'small muted' }, formatDate(profile.updated_at)),
      el('div', { class: 'row', style: 'flex-wrap:wrap' },
        pending ? el('button', { class: 'btn btn-sm', onclick: () => setStatus(profile, 'approved') }, icon('check', null, 'icon-sm'), t('c.mod.approve')) : null,
        el('button', { class: 'btn btn-quiet btn-sm', onclick: () => setStatus(profile, pending ? 'rejected' : 'none') }, t(pending ? 'c.mod.reject' : 'c.mod.revoke')))));
  }

  container.append(el('h2', {}, t('c.mod.reports')), el('p', { class: 'small muted' }, t('c.mod.reports_hint')));
  const grouped = new Map();
  for (const report of reports.data || []) {
    if (!report.post) continue;
    const item = grouped.get(report.post_id) || { post: report.post, reasons: [] };
    item.reasons.push(report.reason);
    grouped.set(report.post_id, item);
  }
  if (grouped.size === 0) container.append(el('p', { class: 'muted' }, t('c.mod.none')));
  for (const [postId, item] of grouped) {
    const author = item.post.author || {};
    container.append(el('div', { class: 'card late' },
      el('div', { class: 'card-head' }, el('h3', {}, author.nick || '—'), el('span', { class: 'badge badge-late' }, t('c.mod.complaints', { n: item.reasons.length }))),
      el('p', { style: 'white-space:pre-wrap' }, item.post.body),
      item.post.link_url ? el('p', { class: 'small' }, item.post.link_url) : null,
      el('p', { class: 'small muted' }, item.reasons.map((reason) => t('cm.reason_' + reason)).join(', ')),
      el('div', { class: 'row', style: 'flex-wrap:wrap' },
        el('button', { class: 'btn btn-danger btn-sm', onclick: async () => {
          const result = await db.from('posts').delete().eq('id', postId);
          if (result.error) { showError(result.error); return; }
          toast(t('c.mod.deleted')); renderModeration(container);
        } }, icon('delete', null, 'icon-sm'), t('c.mod.delete_post')),
        author.avatar_path ? el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
          await db.storage.from('avatars').remove([author.avatar_path]);
          const result = await db.rpc('clear_avatar', { p_user: item.post.author_id });
          if (result.error) { showError(result.error); return; }
          toast(t('c.saved')); renderModeration(container);
        } }, t('c.mod.clear_avatar')) : null,
        el('button', { class: 'btn btn-quiet btn-sm', onclick: async () => {
          const result = await db.from('post_reports').delete().eq('post_id', postId);
          if (result.error) { showError(result.error); return; }
          toast(t('c.mod.dismissed')); renderModeration(container);
        } }, t('c.mod.dismiss')))));
  }
}

async function start() {
  applyTheme();
  let lang = 'ru';
  try { lang = JSON.parse(localStorage.getItem('bk_lang')) || 'ru'; } catch (error) { lang = 'ru'; }
  await loadLang(lang);
  const switcher = document.getElementById('lang-switch');
  switcher.lastChild.textContent = getLang() === 'kk' ? 'Рус' : 'Қаз';
  switcher.addEventListener('click', async () => {
    const next = getLang() === 'kk' ? 'ru' : 'kk';
    localStorage.setItem('bk_lang', JSON.stringify(next));
    await loadLang(next);
    switcher.lastChild.textContent = next === 'kk' ? 'Рус' : 'Қаз';
    const { data } = await db.auth.getSession();
    if (data.session) renderPanel(); else renderLogin();
  });
  const { data } = await db.auth.getSession();
  if (data.session) afterLogin(); else renderLogin();
}

start();
