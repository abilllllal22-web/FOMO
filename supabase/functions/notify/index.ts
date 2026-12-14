// Edge Function «notify»: письмо координатору о новом ответе школьника или заявке наставника.
// Вызывает её база (триггер notify_coordinator) с { type, id }. Функция сама читает данные
// по service-role ключу (он есть только на сервере Supabase) и отправляет письмо через Resend.
// Повторно одно и то же письмо не уйдёт: ответ помечается notified_at, а старые записи (старше 15 минут) игнорируются.
// Секреты: RESEND_API_KEY (обязательно), NOTIFY_FROM (необязательно, адрес отправителя).

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND = Deno.env.get('RESEND_API_KEY');
const FROM = Deno.env.get('NOTIFY_FROM') || 'FOMO <onboarding@resend.dev>';
const SITE = 'https://fomo-kz.vercel.app';
const UUID = /^[0-9a-f-]{36}$/;

const db = (path: string, init: RequestInit = {}) =>
  fetch(URL_ + '/rest/v1/' + path, {
    ...init,
    headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json', ...(init.headers || {}) }
  }).then((r) => r.json());

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const fresh = (date: string) => Date.now() - new Date(date).getTime() < 15 * 60 * 1000;
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const { type, id } = await req.json().catch(() => ({}));
  if (!UUID.test(String(id)) || !['answer', 'mentor'].includes(type)) return reply({ skipped: 'bad_request' });
  const [settings] = await db('coord_settings?select=*');
  if (!settings?.notify_email) return reply({ skipped: 'no_email' });
  if (!RESEND) return reply({ skipped: 'no_key' });

  let subject = '';
  let html = '';
  if (type === 'answer') {
    if (!settings.notify_answers) return reply({ skipped: 'off' });
    const [s] = await db('submissions?id=eq.' + id + '&select=id,nick,age_group,question,answer,created_at,notified_at,org:orgs(name_ru)');
    if (!s || s.notified_at || !fresh(s.created_at)) return reply({ skipped: 'old' });
    subject = 'FOMO: новый ответ — ' + (s.org?.name_ru || '');
    const deadline = new Date(new Date(s.created_at).getTime() + 48 * 3600 * 1000);
    html = `<h2>Новый ответ школьника</h2>
      <p><b>Проба:</b> ${esc(s.org?.name_ru)}<br><b>Ник:</b> ${esc(s.nick)} · ${esc(s.age_group)}</p>
      ${s.question ? `<p><b>Вопрос до задачи:</b> ${esc(s.question)}</p>` : ''}
      <p><b>Ответ:</b><br>${esc(s.answer).replace(/\n/g, '<br>')}</p>
      <p>Отзыв нужен до <b>${deadline.toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' })}</b> (48 часов).</p>
      <p><a href="${SITE}/coordinator.html">Открыть кабинет координатора</a></p>`;
    await db('submissions?id=eq.' + id, { method: 'PATCH', body: JSON.stringify({ notified_at: new Date().toISOString() }) });
  } else {
    if (!settings.notify_mentors) return reply({ skipped: 'off' });
    const [p] = await db('profiles?user_id=eq.' + id + '&select=nick,mentor_status,mentor_org,mentor_position,updated_at');
    if (!p || p.mentor_status !== 'pending' || !fresh(p.updated_at)) return reply({ skipped: 'old' });
    subject = 'FOMO: заявка наставника — ' + p.mentor_org;
    html = `<h2>Новая заявка наставника</h2>
      <p><b>Ник:</b> ${esc(p.nick)}<br><b>Организация:</b> ${esc(p.mentor_org)}<br><b>Должность:</b> ${esc(p.mentor_position)}</p>
      <p>Проверьте, что человек действительно работает в организации, и одобрите заявку во вкладке «Модерация».</p>
      <p><a href="${SITE}/coordinator.html">Открыть кабинет координатора</a></p>`;
  }

  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [settings.notify_email], subject, html })
  });
  return reply({ sent: sent.ok, status: sent.status });
});
