-- =====================================================================
-- Bir Kun — схема базы данных (Supabase / Postgres)
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run.
-- Файл можно запускать повторно: он сначала удаляет старые функции/политики.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. Координаторы.
-- Почему отдельная таблица: в Supabase любой человек может создать
-- аккаунт через публичный ключ (signUp). Поэтому «вошёл в систему»
-- ещё не значит «координатор». Права есть только у тех, чей user_id
-- мы вручную добавили сюда.
-- ---------------------------------------------------------------------
create table if not exists public.coordinators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.coordinators enable row level security;
revoke all on public.coordinators from anon, authenticated;

-- Проверка «текущий пользователь — координатор?». Используется в политиках RLS.
create or replace function public.is_coordinator()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.coordinators where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------
-- 2. Организации и их задачи.
-- ---------------------------------------------------------------------
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  interest text not null check (interest in ('medicine','tech','education','it','service')),
  tag_with text not null check (tag_with in ('people','tech','info')),
  tag_how text not null check (tag_how in ('hands','head')),
  tag_where text not null check (tag_where in ('inside','outside')),
  name_kk text,
  name_ru text not null,
  worker_kk text,
  worker_ru text,
  path_kk text,
  path_ru text,
  salary_min integer check (salary_min >= 0),
  salary_max integer check (salary_max >= 0),
  task_kk text,
  task_ru text not null,
  task_type text not null default 'questions' check (task_type in ('questions','case')),
  duration_min integer not null default 90 check (duration_min between 15 and 240),
  voice_intro_path text,
  voice_consent boolean not null default false,
  worker_whatsapp text,             -- видит ТОЛЬКО координатор (см. права ниже)
  is_demo boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  -- голос нельзя опубликовать без согласия сотрудника
  constraint voice_needs_consent check (voice_intro_path is null or voice_consent)
);
alter table public.orgs enable row level security;

-- Права по колонкам: аноним может выбрать ВСЕ колонки, кроме worker_whatsapp.
-- Если аноним попросит worker_whatsapp, Postgres ответит «permission denied».
revoke all on public.orgs from anon;
grant select (id, interest, tag_with, tag_how, tag_where, name_kk, name_ru,
              worker_kk, worker_ru, path_kk, path_ru, salary_min, salary_max,
              task_kk, task_ru, task_type, duration_min, voice_intro_path,
              voice_consent, is_demo, is_active, created_at)
  on public.orgs to anon;

drop policy if exists orgs_anon_read on public.orgs;
create policy orgs_anon_read on public.orgs
  for select to anon using (is_active);

drop policy if exists orgs_coord_all on public.orgs;
create policy orgs_coord_all on public.orgs
  for all to authenticated
  using (public.is_coordinator()) with check (public.is_coordinator());

-- ---------------------------------------------------------------------
-- 3. Ответы школьников.
-- Личных данных нет: только ник, возрастная группа, язык, текст ответа.
-- Вместо токена хранится его sha256-хэш.
-- ---------------------------------------------------------------------
create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  nick text not null check (char_length(nick) between 3 and 40),
  age_group text not null check (age_group in ('14-15','16-17')),
  lang text not null check (lang in ('kk','ru')),
  org_id uuid not null references public.orgs(id) on delete cascade,
  question text check (char_length(question) <= 200),
  answer text not null check (char_length(answer) between 1 and 3000),
  status text not null default 'sent' check (status in ('sent','forwarded','feedback_ready')),
  audio_path text,
  feedback_text text check (char_length(feedback_text) <= 3000),
  advice_quote text check (char_length(advice_quote) <= 160),
  rating smallint check (rating in (-1, 1)),
  reflection text check (reflection in ('more','not_mine','study_here','leave_maybe_return','unsure')),
  visited boolean not null default false,
  token_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  feedback_at timestamptz            -- когда отзыв стал готов (для метрики «время до отзыва»)
);
create index if not exists submissions_token_idx on public.submissions(token_hash);
create index if not exists submissions_status_idx on public.submissions(status, created_at);
alter table public.submissions enable row level security;
revoke all on public.submissions from anon;

drop policy if exists submissions_coord_all on public.submissions;
create policy submissions_coord_all on public.submissions
  for all to authenticated
  using (public.is_coordinator()) with check (public.is_coordinator());

-- Автоматически обновляем updated_at и ставим feedback_at, когда отзыв готов.
create or replace function public.submissions_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if new.status = 'feedback_ready' and new.feedback_at is null then
    new.feedback_at := now();
  end if;
  return new;
end $$;

drop trigger if exists submissions_touch on public.submissions;
create trigger submissions_touch before insert or update on public.submissions
  for each row execute function public.submissions_touch();

-- ---------------------------------------------------------------------
-- 4. Обезличенные события воронки. Никаких ников и токенов.
-- ---------------------------------------------------------------------
create table if not exists public.events (
  id bigint generated always as identity primary key,
  step text not null check (step in ('opened','chose_interest','opened_card','listened_voice','took_task','submitted')),
  created_at timestamptz not null default now()
);
alter table public.events enable row level security;
revoke all on public.events from anon;
grant insert (step) on public.events to anon;   -- аноним задаёт только шаг, дату ставит база

drop policy if exists events_insert on public.events;
create policy events_insert on public.events
  for insert to anon, authenticated with check (true);

drop policy if exists events_coord_read on public.events;
create policy events_coord_read on public.events
  for select to authenticated using (public.is_coordinator());

-- Подсчёт событий по шагам (координатору не нужно скачивать тысячи строк).
-- security invoker: работает с правами вызывающего, то есть RLS тоже действует.
create or replace function public.event_counts(p_since timestamptz default null)
returns table (step text, n bigint)
language sql stable security invoker set search_path = public as $$
  select e.step, count(*) from public.events e
  where p_since is null or e.created_at >= p_since
  group by e.step;
$$;

-- ---------------------------------------------------------------------
-- 5. «Корзина» аудиофайлов.
-- Supabase не разрешает удалять файлы Storage прямо из SQL. Поэтому при
-- удалении ответа путь к его аудио попадает сюда, а страница координатора
-- при входе удаляет эти файлы через Storage API и чистит корзину.
-- ---------------------------------------------------------------------
create table if not exists public.audio_trash (
  path text primary key,
  bucket text not null,
  created_at timestamptz not null default now()
);
alter table public.audio_trash enable row level security;
revoke all on public.audio_trash from anon;
drop policy if exists audio_trash_coord on public.audio_trash;
create policy audio_trash_coord on public.audio_trash
  for all to authenticated
  using (public.is_coordinator()) with check (public.is_coordinator());

create or replace function public.submissions_trash_audio()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.audio_path is not null and old.audio_path not like '/%' then
    insert into public.audio_trash(path, bucket) values (old.audio_path, 'feedback-audio')
    on conflict do nothing;
  end if;
  return old;
end $$;

drop trigger if exists submissions_trash_audio on public.submissions;
create trigger submissions_trash_audio after delete on public.submissions
  for each row execute function public.submissions_trash_audio();

-- ---------------------------------------------------------------------
-- 6. Функции для школьника (аноним). Аноним НЕ читает submissions напрямую:
-- только через эти функции, и только по своему секретному токену.
-- ---------------------------------------------------------------------

-- Превращает токен (32 hex-символа = 128 бит) в sha256-хэш. Сам токен не храним.
create or replace function public.token_hash(p_token text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    raise exception 'bad_token';
  end if;
  return encode(extensions.digest(p_token, 'sha256'), 'hex');
end $$;
revoke execute on function public.token_hash(text) from public, anon, authenticated;

-- Серверная копия фильтра личных данных (клиенту не доверяем полностью).
-- Ищет email, телефон РК, 10–12 цифр подряд (телефон/ИИН) и ссылки на соцсети.
create or replace function public.has_personal_data(p_text text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  compact text;
begin
  if p_text is null then return false; end if;
  compact := regexp_replace(p_text, '[\s().-]', '', 'g');
  return p_text ~* '[^\s@]+@[^\s@]+\.[a-zа-я]{2,}'
      or compact ~ '\d{10,}'
      or p_text ~* '(instagram\.com|instagr\.am|t\.me/|telegram\.me|vk\.com|tiktok\.com|facebook\.com|fb\.com|wa\.me|whatsapp\.com|youtube\.com|threads\.net|snapchat\.com)';
end $$;

-- Сдать ответ. Возвращает id нового ответа.
create or replace function public.submit_answer(
  p_nick text, p_age_group text, p_lang text, p_org_id uuid,
  p_answer text, p_token text, p_question text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_hash text := public.token_hash(p_token);
  v_id uuid;
begin
  -- ник только вида «Слово-Слово-42», чтобы туда нельзя было вписать имя с телефоном
  if p_nick !~ '^[^0-9@\s]{2,30}-[0-9]{1,3}$' then raise exception 'bad_nick'; end if;
  if not exists (select 1 from orgs where id = p_org_id and is_active) then raise exception 'not_found'; end if;
  if public.has_personal_data(p_answer) or public.has_personal_data(p_question) then
    raise exception 'personal_data';
  end if;
  -- защита от спама: не больше 10 ответов с одного устройства за сутки
  if (select count(*) from submissions where token_hash = v_hash and created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many';
  end if;
  insert into submissions (nick, age_group, lang, org_id, answer, question, token_hash)
  values (p_nick, p_age_group, p_lang, p_org_id, trim(p_answer), nullif(trim(coalesce(p_question, '')), ''), v_hash)
  returning id into v_id;
  return v_id;
end $$;

-- Мои ответы. Отзыв и аудио отдаём только когда статус «отзыв готов».
create or replace function public.my_submissions(p_token text)
returns table (
  id uuid, org_id uuid, nick text, org_name_kk text, org_name_ru text,
  question text, answer text, status text, audio_path text, feedback_text text,
  advice_quote text, rating smallint, reflection text, visited boolean,
  created_at timestamptz, feedback_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select s.id, s.org_id, s.nick, o.name_kk, o.name_ru, s.question, s.answer, s.status,
         case when s.status = 'feedback_ready' then s.audio_path end,
         case when s.status = 'feedback_ready' then s.feedback_text end,
         case when s.status = 'feedback_ready' then s.advice_quote end,
         s.rating, s.reflection, s.visited, s.created_at, s.feedback_at
  from submissions s join orgs o on o.id = s.org_id
  where s.token_hash = public.token_hash(p_token)
  order by s.created_at desc;
$$;

-- Оценка «Полезно» (1) / «Не моё» (-1). Только для готового отзыва.
create or replace function public.rate_submission(p_token text, p_submission_id uuid, p_rating smallint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_rating not in (-1, 1) then raise exception 'bad_rating'; end if;
  update submissions set rating = p_rating
  where id = p_submission_id and token_hash = public.token_hash(p_token) and status = 'feedback_ready';
  if not found then raise exception 'not_found'; end if;
end $$;

-- Ответ на вопрос «Что изменилось?» (null = пропустить).
create or replace function public.set_reflection(p_token text, p_submission_id uuid, p_reflection text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_reflection is not null and p_reflection not in ('more','not_mine','study_here','leave_maybe_return','unsure') then
    raise exception 'bad_reflection';
  end if;
  update submissions set reflection = p_reflection
  where id = p_submission_id and token_hash = public.token_hash(p_token) and status = 'feedback_ready';
  if not found then raise exception 'not_found'; end if;
end $$;

-- Кнопка «Удалить мои данные». Возвращает, сколько ответов удалено.
create or replace function public.delete_my_data(p_token text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  delete from submissions where token_hash = public.token_hash(p_token);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Автоудаление: ответы, которые не менялись 30 дней.
-- Запуск по расписанию — через pg_cron (см. конец файла). Вручную: select public.purge_old_submissions();
create or replace function public.purge_old_submissions()
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  delete from submissions where updated_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Кто что может вызывать.
revoke execute on function public.purge_old_submissions() from public, anon, authenticated;
revoke execute on function public.submissions_touch() from public, anon, authenticated;
revoke execute on function public.submissions_trash_audio() from public, anon, authenticated;
revoke execute on function public.has_personal_data(text) from public, anon, authenticated;
grant execute on function public.submit_answer(text, text, text, uuid, text, text, text) to anon, authenticated;
grant execute on function public.my_submissions(text) to anon, authenticated;
grant execute on function public.rate_submission(text, uuid, smallint) to anon, authenticated;
grant execute on function public.set_reflection(text, uuid, text) to anon, authenticated;
grant execute on function public.delete_my_data(text) to anon, authenticated;
-- Postgres по умолчанию даёт EXECUTE всем (PUBLIC), поэтому отзываем и у PUBLIC.
revoke execute on function public.is_coordinator() from public, anon;
grant execute on function public.is_coordinator() to authenticated;
revoke execute on function public.event_counts(timestamptz) from public, anon;
grant execute on function public.event_counts(timestamptz) to authenticated;
revoke execute on function public.token_hash(text) from public;
-- Примечание: линтер Supabase предупреждает, что submit_answer, my_submissions,
-- rate_submission, set_reflection, delete_my_data доступны анониму. Это НАМЕРЕННО:
-- школьник без регистрации работает только через них, а каждая проверяет токен.

-- ---------------------------------------------------------------------
-- 7. Хранилище аудио.
--
-- Публичный бакет или подписанные ссылки? Наш выбор: ОБА бакета публичные,
-- но БЕЗ права просмотра списка файлов для анонима.
--  * voice-intro — «Голос профессии» и так задуман для всех; публикуем
--    только с галочкой согласия сотрудника (constraint voice_needs_consent).
--  * feedback-audio — у файлов случайные имена-UUID (122 бита случайности),
--    угадать их невозможно, а путь к файлу школьник получает только через
--    my_submissions(свой токен). Список файлов аноним получить не может
--    (нет политики SELECT на storage.objects).
-- Подписанные ссылки здесь не помогли бы: чтобы аноним мог их создавать,
-- ему пришлось бы дать SELECT на бакет — а это заодно открыло бы список
-- всех файлов. Альтернатива — серверная функция с секретным ключом, но это
-- лишняя сложность для голоса взрослого сотрудника (не данных ребёнка).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('voice-intro', 'voice-intro', true, 5242880,
   array['audio/ogg','audio/opus','audio/mpeg','audio/mp4','audio/x-m4a','audio/aac','audio/wav','audio/webm']),
  ('feedback-audio', 'feedback-audio', true, 5242880,
   array['audio/ogg','audio/opus','audio/mpeg','audio/mp4','audio/x-m4a','audio/aac','audio/wav','audio/webm'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists bk_audio_coord_select on storage.objects;
create policy bk_audio_coord_select on storage.objects for select to authenticated
  using (bucket_id in ('voice-intro','feedback-audio') and public.is_coordinator());
drop policy if exists bk_audio_coord_insert on storage.objects;
create policy bk_audio_coord_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('voice-intro','feedback-audio') and public.is_coordinator());
drop policy if exists bk_audio_coord_update on storage.objects;
create policy bk_audio_coord_update on storage.objects for update to authenticated
  using (bucket_id in ('voice-intro','feedback-audio') and public.is_coordinator());
drop policy if exists bk_audio_coord_delete on storage.objects;
create policy bk_audio_coord_delete on storage.objects for delete to authenticated
  using (bucket_id in ('voice-intro','feedback-audio') and public.is_coordinator());

-- ---------------------------------------------------------------------
-- 8. Расписание автоудаления (pg_cron). Каждый день в 03:00 UTC.
-- Если pg_cron недоступен: Database → Extensions → включить pg_cron,
-- либо раз в неделю вручную: select public.purge_old_submissions();
-- ---------------------------------------------------------------------
create extension if not exists pg_cron;
select cron.unschedule('bir-kun-purge') where exists (select 1 from cron.job where jobname = 'bir-kun-purge');
select cron.schedule('bir-kun-purge', '0 3 * * *', 'select public.purge_old_submissions()');

-- ---------------------------------------------------------------------
-- 9. Как добавить координатора (один раз, вручную):
--   1) Authentication → Users → Add user → email + пароль, «Auto confirm user».
--   2) SQL Editor:
--      insert into public.coordinators(user_id)
--      select id from auth.users where email = 'почта@координатора';
-- ---------------------------------------------------------------------

-- =====================================================================
-- ВЕРСИЯ 2: 12 сфер, города, необязательные аккаунты по почте.
-- =====================================================================

-- 12 сфер вместо 5 (горное дело и энергетика — основа экономики области Ұлытау).
alter table public.orgs drop constraint if exists orgs_interest_check;
alter table public.orgs add constraint orgs_interest_check check (interest in
  ('medicine','mining','tech','energy','construction','transport','education','it','service','agro','creative','public'));

-- Город организации: id из config.js (satpayev, jezkazgan, karazhal, ulytau, zhanaarka).
alter table public.orgs add column if not exists city text not null default 'satpayev' check (city ~ '^[a-z_-]{2,30}$');
grant select (city) on public.orgs to anon;
create index if not exists orgs_city_idx on public.orgs(city);

-- Аккаунты НЕОБЯЗАТЕЛЬНЫ. Email хранится только в auth.users (Supabase Auth).
-- Здесь — настройки и прогресс, чтобы они открывались на любом устройстве.
-- token — секретный токен ответов школьника: так ответы «привязаны» к аккаунту
-- без изменения функций submit_answer / my_submissions.
create table if not exists public.accounts (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  token text check (token ~ '^[0-9a-f]{32}$'),
  nick text check (char_length(nick) <= 40),
  age_group text check (age_group in ('14-15','16-17')),
  lang text check (lang in ('kk','ru')),
  city text check (char_length(city) <= 30),
  theme text check (theme in ('light','dark','auto')),
  interest text check (char_length(interest) <= 20),
  profile jsonb not null default '{}'::jsonb,
  favorites jsonb not null default '[]'::jsonb,
  listened jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.accounts enable row level security;
revoke all on public.accounts from anon;
drop policy if exists accounts_own on public.accounts;
-- Каждый видит и меняет ТОЛЬКО свою строку.
create policy accounts_own on public.accounts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Перенести ответы со старого токена телефона на токен аккаунта (при первом входе).
-- Разрешено, только если p_to_token — токен именно твоего аккаунта.
create or replace function public.merge_tokens(p_from_token text, p_to_token text)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from accounts where user_id = auth.uid() and token = p_to_token) then
    raise exception 'not_found';
  end if;
  update submissions set token_hash = public.token_hash(p_to_token)
  where token_hash = public.token_hash(p_from_token);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Удалить аккаунт полностью: ответы, настройки и сам вход.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public as $$
declare v_token text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select token into v_token from accounts where user_id = auth.uid();
  if v_token is not null then
    delete from submissions where token_hash = public.token_hash(v_token);
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.merge_tokens(text, text) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.merge_tokens(text, text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
