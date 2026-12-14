-- =====================================================================
-- FOMO — схема базы данных (Supabase / Postgres)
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

-- =====================================================================
-- ВЕРСИЯ 4: регистрация без письма, профиль-портфолио, сообщества, менторы
-- =====================================================================

-- ---------- 1. Регистрация без подтверждения почты ----------
-- Встроенная почта Supabase отправляет лишь несколько писем в час, и регистрация «застревала».
-- Аккаунт создаём сами, сразу подтверждённым. Защита от ботов: не больше 5 регистраций в час с одного IP
-- (храним только хэш IP и только сутки).
create table if not exists public.signup_log (
  ip_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists signup_log_ip on public.signup_log (ip_hash, created_at);
alter table public.signup_log enable row level security;
revoke all on public.signup_log from anon, authenticated;

create or replace function public.register_account(p_email text, p_password text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid := gen_random_uuid();
  v_ip text;
begin
  if v_email is null or length(v_email) > 254 or v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
    raise exception 'invalid_email';
  end if;
  if p_password is null or length(p_password) < 8 or length(p_password) > 72 then
    raise exception 'weak_password';
  end if;
  v_ip := encode(extensions.digest(coalesce(nullif(split_part(
    current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1), ''), 'none'), 'sha256'), 'hex');
  if (select count(*) from public.signup_log where ip_hash = v_ip and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited';
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'user_already_exists';
  end if;
  insert into public.signup_log (ip_hash) values (v_ip);
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
  insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id::text, v_id,
      jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
      'email', now(), now(), now());
end $$;
revoke all on function public.register_account(text, text) from public;
grant execute on function public.register_account(text, text) to anon, authenticated;

-- Контакты в сообществах запрещены: почта, телефоны, мессенджеры (чтобы взрослые не уводили детей в личку).
create or replace function public.has_contacts(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select p_text is not null and (
    p_text ~* '[^\s@/]+@[^\s@]+\.[a-zа-я]{2,}'
    or regexp_replace(p_text, '[\s().+-]', '', 'g') ~ '\d{10,}'
    or p_text ~* '(t\.me/|telegram\.(me|org)/|wa\.me|whatsapp\.com|instagram\.com|instagr\.am|snapchat\.com|vk\.com/(im|write))')
$$;
revoke execute on function public.has_contacts(text) from public, anon, authenticated;

-- ---------- 2. Профиль: ник, аватар, «о себе», интересы ----------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nick text not null check (nick ~ '^[A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі0-9_.-]{3,24}$'),
  avatar_path text check (avatar_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webp|jpg|png)$'),
  avatar_color smallint not null default 0 check (avatar_color between 0 and 7),
  bio text not null default '' check (char_length(bio) <= 300),
  goal text not null default '' check (char_length(goal) <= 120),
  city text check (city ~ '^[a-z_-]{2,30}$'),
  interests text[] not null default '{}' check (interests <@ array['medicine','mining','tech','energy','construction',
    'transport','education','it','service','agro','creative','public']),
  show_portfolio boolean not null default true,
  mentor_status text not null default 'none' check (mentor_status in ('none','pending','approved','rejected')),
  mentor_org text not null default '' check (char_length(mentor_org) <= 120),
  mentor_position text not null default '' check (char_length(mentor_position) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_nick_unique on public.profiles (lower(nick));
alter table public.profiles enable row level security;
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (true);
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
-- статус ментора сам себе не поставишь: эти колонки меняют только функции ниже
grant insert (user_id, nick, avatar_path, avatar_color, bio, goal, city, interests, show_portfolio) on public.profiles to authenticated;
grant update (nick, avatar_path, avatar_color, bio, goal, city, interests, show_portfolio) on public.profiles to authenticated;

create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.has_personal_data(new.nick) or public.has_personal_data(new.bio) or public.has_personal_data(new.goal) then
    raise exception 'personal_data';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles for each row execute function public.profiles_guard();
revoke execute on function public.profiles_guard() from public, anon, authenticated;

create or replace function public.is_mentor(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where user_id = p_user and mentor_status = 'approved');
$$;
revoke execute on function public.is_mentor(uuid) from public, anon;
grant execute on function public.is_mentor(uuid) to authenticated;

-- Заявка «Я работаю в организации и хочу быть наставником». Проверяет координатор.
create or replace function public.request_mentor(p_org text, p_position text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if char_length(trim(coalesce(p_org, ''))) not between 2 and 120
     or char_length(trim(coalesce(p_position, ''))) not between 2 and 80 then
    raise exception 'invalid';
  end if;
  if public.has_contacts(p_org) or public.has_contacts(p_position) then raise exception 'contacts'; end if;
  update public.profiles set mentor_status = 'pending', mentor_org = trim(p_org), mentor_position = trim(p_position)
  where user_id = auth.uid();
  if not found then raise exception 'no_profile'; end if;
end $$;
revoke execute on function public.request_mentor(text, text) from public, anon;
grant execute on function public.request_mentor(text, text) to authenticated;

-- Координатор одобряет / отклоняет наставника или убирает аватар.
create or replace function public.set_mentor_status(p_user uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_coordinator() then raise exception 'forbidden'; end if;
  if p_status not in ('none','pending','approved','rejected') then raise exception 'invalid'; end if;
  update public.profiles set mentor_status = p_status where user_id = p_user;
end $$;
create or replace function public.clear_avatar(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_coordinator() then raise exception 'forbidden'; end if;
  update public.profiles set avatar_path = null where user_id = p_user;
end $$;
revoke execute on function public.set_mentor_status(uuid, text) from public, anon;
revoke execute on function public.clear_avatar(uuid) from public, anon;
grant execute on function public.set_mentor_status(uuid, text) to authenticated;
grant execute on function public.clear_avatar(uuid) to authenticated;

-- ---------- 3. Портфолио ----------
-- Ответы удаляются через 30 дней, а портфолио должно жить, пока его не удалит сам владелец.
-- Поэтому итог каждой пробы копируется сюда (без текста ответа: только что за проба и чем закончилась).
create table if not exists public.portfolio_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  submission_id uuid not null,
  org_id uuid references public.orgs (id) on delete set null,
  interest text not null,
  org_name_kk text not null,
  org_name_ru text not null,
  step text not null check (step in ('try','feedback','visit')),
  advice_quote text check (char_length(advice_quote) <= 160),
  reflection text,
  rating smallint,
  done_at timestamptz not null,
  primary key (user_id, submission_id)
);
alter table public.portfolio_items enable row level security;
drop policy if exists portfolio_own on public.portfolio_items;
create policy portfolio_own on public.portfolio_items for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists portfolio_delete on public.portfolio_items;
create policy portfolio_delete on public.portfolio_items for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.portfolio_items from anon, authenticated;
grant select, delete on public.portfolio_items to authenticated;

-- Переносит свежие итоги проб (по токену аккаунта) в портфолио. Вызывается при входе и открытии профиля.
create or replace function public.sync_portfolio()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_token text; v_count integer;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select token into v_token from public.accounts where user_id = auth.uid();
  if v_token is null then return 0; end if;
  insert into public.portfolio_items (user_id, submission_id, org_id, interest, org_name_kk, org_name_ru, step,
      advice_quote, reflection, rating, done_at)
  select auth.uid(), s.id, s.org_id, o.interest, o.name_kk, o.name_ru,
      case when s.visited then 'visit' when s.status = 'feedback_ready' then 'feedback' else 'try' end,
      s.advice_quote, s.reflection, s.rating, s.created_at
  from public.submissions s join public.orgs o on o.id = s.org_id
  where s.token_hash = public.token_hash(v_token)
  on conflict (user_id, submission_id) do update set step = excluded.step, advice_quote = excluded.advice_quote,
      reflection = excluded.reflection, rating = excluded.rating;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke execute on function public.sync_portfolio() from public, anon;
grant execute on function public.sync_portfolio() to authenticated;

-- ---------- 4. Сообщества ----------
-- sphere — 12 официальных сообществ по сферам; mentor — сообщество, которое создал одобренный наставник.
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('sphere','mentor')),
  interest text not null check (interest in ('medicine','mining','tech','energy','construction','transport',
    'education','it','service','agro','creative','public')),
  city text check (city ~ '^[a-z_-]{2,30}$'),
  title text check (char_length(title) between 3 and 80),
  description text not null default '' check (char_length(description) <= 500),
  owner_id uuid references public.profiles (user_id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists communities_sphere_unique on public.communities (interest) where kind = 'sphere';

create table if not exists public.community_members (
  community_id uuid not null references public.communities (id) on delete cascade,
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index if not exists community_members_user on public.community_members (user_id);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  author_id uuid not null references public.profiles (user_id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  link_url text check (char_length(link_url) between 12 and 500 and link_url ~ '^https://[^\s<>"]+$'),
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists posts_feed on public.posts (community_id, created_at desc);
create index if not exists posts_author on public.posts (author_id, created_at desc);

create table if not exists public.post_reports (
  post_id uuid not null references public.posts (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (reason in ('spam','rude','contacts','danger','other')),
  created_at timestamptz not null default now(),
  primary key (post_id, reporter_id)
);

alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.posts enable row level security;
alter table public.post_reports enable row level security;
revoke all on public.communities, public.community_members, public.posts, public.post_reports from anon, authenticated;

drop policy if exists communities_read on public.communities;
create policy communities_read on public.communities for select to authenticated using (true);
drop policy if exists communities_create on public.communities;
create policy communities_create on public.communities for insert to authenticated
  with check (kind = 'mentor' and owner_id = (select auth.uid()) and public.is_mentor((select auth.uid()))
    and (select count(*) from public.communities c where c.owner_id = (select auth.uid())) < 3);
drop policy if exists communities_edit on public.communities;
create policy communities_edit on public.communities for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists communities_delete on public.communities;
create policy communities_delete on public.communities for delete to authenticated
  using (kind = 'mentor' and (owner_id = (select auth.uid()) or public.is_coordinator()));
grant select, delete on public.communities to authenticated;
grant insert (kind, interest, city, title, description, owner_id) on public.communities to authenticated;
grant update (title, description, city) on public.communities to authenticated;

drop policy if exists members_read on public.community_members;
create policy members_read on public.community_members for select to authenticated using (true);
drop policy if exists members_join on public.community_members;
create policy members_join on public.community_members for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists members_leave on public.community_members;
create policy members_leave on public.community_members for delete to authenticated using (user_id = (select auth.uid()));
grant select, insert, delete on public.community_members to authenticated;

drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select to authenticated using (true);
drop policy if exists posts_write on public.posts;
create policy posts_write on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (select 1 from public.community_members m
    where m.community_id = posts.community_id and m.user_id = (select auth.uid())));
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated
  using (author_id = (select auth.uid()) or public.is_coordinator()
    or exists (select 1 from public.communities c where c.id = posts.community_id and c.owner_id = (select auth.uid())));
grant select, delete on public.posts to authenticated;
grant insert (community_id, author_id, body, link_url) on public.posts to authenticated;

drop policy if exists reports_create on public.post_reports;
create policy reports_create on public.post_reports for insert to authenticated with check (reporter_id = (select auth.uid()));
drop policy if exists reports_coord on public.post_reports;
create policy reports_coord on public.post_reports for select to authenticated using (public.is_coordinator());
drop policy if exists reports_coord_delete on public.post_reports;
create policy reports_coord_delete on public.post_reports for delete to authenticated using (public.is_coordinator());
grant select, insert, delete on public.post_reports to authenticated;

-- Сообщения: без контактов, не чаще 15 за 10 минут, закреп ставит только владелец через функцию.
create or replace function public.posts_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.created_at := now();
  new.pinned := false;
  if public.has_contacts(new.body) or public.has_contacts(new.link_url) then raise exception 'contacts'; end if;
  if (select count(*) from public.posts where author_id = new.author_id and created_at > now() - interval '10 minutes') >= 15 then
    raise exception 'rate_limited';
  end if;
  return new;
end $$;
drop trigger if exists posts_guard on public.posts;
create trigger posts_guard before insert on public.posts for each row execute function public.posts_guard();
revoke execute on function public.posts_guard() from public, anon, authenticated;

create or replace function public.communities_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.has_contacts(new.title) or public.has_contacts(new.description) then raise exception 'contacts'; end if;
  return new;
end $$;
drop trigger if exists communities_guard on public.communities;
create trigger communities_guard before insert or update on public.communities for each row execute function public.communities_guard();
revoke execute on function public.communities_guard() from public, anon, authenticated;

create or replace function public.toggle_pin(p_post uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_pinned boolean;
begin
  if not (public.is_coordinator() or exists (select 1 from public.posts p join public.communities c on c.id = p.community_id
      where p.id = p_post and c.owner_id = auth.uid())) then
    raise exception 'forbidden';
  end if;
  update public.posts set pinned = not pinned where id = p_post returning pinned into v_pinned;
  return v_pinned;
end $$;
revoke execute on function public.toggle_pin(uuid) from public, anon;
grant execute on function public.toggle_pin(uuid) to authenticated;

-- Список сообществ с числом участников и активностью.
create or replace function public.list_communities()
returns table (id uuid, kind text, interest text, city text, title text, description text, owner_id uuid,
  owner_nick text, owner_org text, members bigint, posts_week bigint, last_post_at timestamptz, is_member boolean)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.kind, c.interest, c.city, c.title, c.description, c.owner_id, p.nick, p.mentor_org,
    (select count(*) from public.community_members m where m.community_id = c.id),
    (select count(*) from public.posts x where x.community_id = c.id and x.created_at > now() - interval '7 days'),
    (select max(x.created_at) from public.posts x where x.community_id = c.id),
    exists (select 1 from public.community_members m where m.community_id = c.id and m.user_id = auth.uid())
  from public.communities c left join public.profiles p on p.user_id = c.owner_id
  order by c.kind desc, c.created_at;
$$;
revoke execute on function public.list_communities() from public, anon;
grant execute on function public.list_communities() to authenticated;

-- Публичная страница профиля: ник, аватар, «о себе», и — если владелец разрешил — пробы.
create or replace function public.public_profile(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.profiles; v_items jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into v from public.profiles where user_id = p_user;
  if not found then return null; end if;
  if v.show_portfolio or p_user = auth.uid() then
    select coalesce(jsonb_agg(jsonb_build_object('interest', i.interest, 'org_name_kk', i.org_name_kk,
        'org_name_ru', i.org_name_ru, 'step', i.step, 'advice_quote', i.advice_quote, 'done_at', i.done_at)
        order by i.done_at desc), '[]'::jsonb)
      into v_items from public.portfolio_items i where i.user_id = p_user;
  end if;
  return jsonb_build_object('user_id', v.user_id, 'nick', v.nick, 'avatar_path', v.avatar_path,
    'avatar_color', v.avatar_color, 'bio', v.bio, 'goal', v.goal, 'city', v.city, 'interests', v.interests,
    'mentor', v.mentor_status = 'approved', 'mentor_org', case when v.mentor_status = 'approved' then v.mentor_org end,
    'mentor_position', case when v.mentor_status = 'approved' then v.mentor_position end,
    'show_portfolio', v.show_portfolio, 'items', v_items, 'since', v.created_at,
    'posts', (select count(*) from public.posts where author_id = p_user));
end $$;
revoke execute on function public.public_profile(uuid) from public, anon;
grant execute on function public.public_profile(uuid) to authenticated;

-- 12 официальных сообществ по сферам.
insert into public.communities (kind, interest)
select 'sphere', unnest(array['medicine','mining','tech','energy','construction','transport','education','it',
  'service','agro','creative','public'])
on conflict do nothing;

-- ---------- 5. Аватары ----------
-- Публичное хранилище: файл читается по прямой ссылке, списка файлов нет. Загрузить можно только в свою папку.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp','image/jpeg','image/png'])
on conflict (id) do nothing;
drop policy if exists fomo_avatar_select on storage.objects;
create policy fomo_avatar_select on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists fomo_avatar_insert on storage.objects;
create policy fomo_avatar_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists fomo_avatar_delete on storage.objects;
create policy fomo_avatar_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.is_coordinator()));

-- ---------- 6. Чистка ----------
create or replace function public.purge_old_submissions()
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  delete from submissions where updated_at < now() - interval '30 days';
  get diagnostics v_count = row_count;
  delete from signup_log where created_at < now() - interval '1 day';
  return v_count;
end $$;
revoke execute on function public.purge_old_submissions() from public, anon, authenticated;

-- =====================================================================
-- ВЕРСИЯ 5: только Актобе, встречи и календарь, почта для уведомлений координатора
-- =====================================================================

-- Сейчас работаем только в Актобе: пробы других городов скрываем (не удаляем).
update public.orgs set is_active = false where city <> 'aktobe';

-- Встреча по заявке: координатор назначает дату, формат (онлайн/офлайн) и место или ссылку.
alter table public.submissions add column if not exists meeting_at timestamptz;
alter table public.submissions add column if not exists meeting_format text check (meeting_format in ('online','offline'));
alter table public.submissions add column if not exists meeting_place text check (char_length(meeting_place) <= 200);
alter table public.submissions add column if not exists notified_at timestamptz;

drop function if exists public.my_submissions(text);
create or replace function public.my_submissions(p_token text)
returns table (
  id uuid, org_id uuid, nick text, org_name_kk text, org_name_ru text,
  question text, answer text, status text, audio_path text, feedback_text text,
  advice_quote text, rating smallint, reflection text, visited boolean,
  created_at timestamptz, feedback_at timestamptz,
  meeting_at timestamptz, meeting_format text, meeting_place text
)
language sql stable security definer set search_path = public as $$
  select s.id, s.org_id, s.nick, o.name_kk, o.name_ru, s.question, s.answer, s.status,
         case when s.status = 'feedback_ready' then s.audio_path end,
         case when s.status = 'feedback_ready' then s.feedback_text end,
         case when s.status = 'feedback_ready' then s.advice_quote end,
         s.rating, s.reflection, s.visited, s.created_at, s.feedback_at,
         s.meeting_at, s.meeting_format, s.meeting_place
  from submissions s join orgs o on o.id = s.org_id
  where s.token_hash = public.token_hash(p_token)
  order by s.created_at desc;
$$;
grant execute on function public.my_submissions(text) to anon, authenticated;

-- Настройки координатора: почта, куда приходят новые ответы школьников и заявки наставников.
create table if not exists public.coord_settings (
  id boolean primary key default true check (id),
  notify_email text check (notify_email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  notify_answers boolean not null default true,
  notify_mentors boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.coord_settings (id) values (true) on conflict do nothing;
alter table public.coord_settings enable row level security;
revoke all on public.coord_settings from anon, authenticated;
grant select, update on public.coord_settings to authenticated;
drop policy if exists coord_settings_rw on public.coord_settings;
create policy coord_settings_rw on public.coord_settings for all to authenticated
  using (public.is_coordinator()) with check (public.is_coordinator());

-- Письмо отправляет функция notify (supabase/functions/notify) через Resend.
-- База лишь «стучится» в неё с id записи; функция сама читает данные и отправляет письмо один раз.
create extension if not exists pg_net with schema extensions;

create or replace function public.notify_coordinator()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if tg_argv[0] = 'mentor' then v_id := new.user_id; else v_id := new.id; end if;
  perform net.http_post(
    url := 'https://tthkbnijfivtzicupqmm.supabase.co/functions/v1/notify',
    body := jsonb_build_object('type', tg_argv[0], 'id', v_id),
    headers := '{"Content-Type":"application/json"}'::jsonb);
  return new;
exception when others then
  return new;  -- уведомление не должно ломать сохранение ответа
end $$;
revoke execute on function public.notify_coordinator() from public, anon, authenticated;

drop trigger if exists submissions_notify on public.submissions;
create trigger submissions_notify after insert on public.submissions
  for each row execute function public.notify_coordinator('answer');
drop trigger if exists profiles_mentor_notify on public.profiles;
create trigger profiles_mentor_notify after update of mentor_status on public.profiles
  for each row when (new.mentor_status = 'pending' and old.mentor_status is distinct from 'pending')
  execute function public.notify_coordinator('mentor');

-- =====================================================================
-- ВЕРСИЯ 6: внутренняя почта «ученик ↔ координатор» (без внешних сервисов)
-- =====================================================================
-- Переписка привязана к ответу ученика (submission). Ученик пишет по своему секретному токену,
-- координатор — из кабинета. Системные сообщения: «назначена встреча», «отзыв готов».
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  sender text not null check (sender in ('student','coordinator')),
  kind text not null default 'text' check (kind in ('text','meeting','feedback')),
  body text not null default '' check (char_length(body) <= 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists messages_thread on public.messages (submission_id, created_at);
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert, update on public.messages to authenticated;
drop policy if exists messages_coord_read on public.messages;
create policy messages_coord_read on public.messages for select to authenticated using (public.is_coordinator());
drop policy if exists messages_coord_write on public.messages;
create policy messages_coord_write on public.messages for insert to authenticated
  with check (public.is_coordinator() and sender = 'coordinator');
drop policy if exists messages_coord_mark on public.messages;
create policy messages_coord_mark on public.messages for update to authenticated
  using (public.is_coordinator()) with check (public.is_coordinator());

-- Ученик: прочитать свою переписку.
create or replace function public.my_messages(p_token text)
returns table (id uuid, submission_id uuid, sender text, kind text, body text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.submission_id, m.sender, m.kind, m.body, m.created_at, m.read_at
  from messages m join submissions s on s.id = m.submission_id
  where s.token_hash = public.token_hash(p_token)
  order by m.created_at;
$$;

-- Ученик: сколько непрочитанных сообщений от координатора.
create or replace function public.my_unread(p_token text)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from messages m join submissions s on s.id = m.submission_id
  where s.token_hash = public.token_hash(p_token) and m.sender = 'coordinator' and m.read_at is null;
$$;

-- Ученик: отметить сообщения прочитанными.
create or replace function public.read_my_messages(p_token text)
returns void language sql security definer set search_path = public as $$
  update messages set read_at = now()
  where read_at is null and sender = 'coordinator'
    and submission_id in (select id from submissions where token_hash = public.token_hash(p_token));
$$;

-- Ученик: написать координатору по своей пробе. Без личных данных, не больше 30 сообщений в сутки.
create or replace function public.send_message(p_token text, p_submission_id uuid, p_body text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_hash text := public.token_hash(p_token);
begin
  if char_length(trim(coalesce(p_body, ''))) not between 1 and 2000 then raise exception 'invalid'; end if;
  if public.has_personal_data(p_body) then raise exception 'personal_data'; end if;
  if not exists (select 1 from submissions where id = p_submission_id and token_hash = v_hash) then
    raise exception 'not_found';
  end if;
  if (select count(*) from messages m join submissions s on s.id = m.submission_id
      where s.token_hash = v_hash and m.sender = 'student' and m.created_at > now() - interval '1 day') >= 30 then
    raise exception 'too_many';
  end if;
  insert into messages (submission_id, sender, body) values (p_submission_id, 'student', trim(p_body)) returning id into v_id;
  update submissions set updated_at = now() where id = p_submission_id;   -- активная переписка не удаляется через 30 дней
  return v_id;
end $$;

revoke execute on function public.my_messages(text), public.my_unread(text), public.read_my_messages(text),
  public.send_message(text, uuid, text) from public;
grant execute on function public.my_messages(text), public.my_unread(text), public.read_my_messages(text),
  public.send_message(text, uuid, text) to anon, authenticated;

-- Системные сообщения ученику: встреча назначена / отзыв готов.
create or replace function public.submissions_system_messages()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.meeting_at is not null and new.meeting_at is distinct from old.meeting_at then
    insert into messages (submission_id, sender, kind) values (new.id, 'coordinator', 'meeting');
  end if;
  if new.status = 'feedback_ready' and old.status is distinct from 'feedback_ready' then
    insert into messages (submission_id, sender, kind) values (new.id, 'coordinator', 'feedback');
  end if;
  return new;
end $$;
revoke execute on function public.submissions_system_messages() from public, anon, authenticated;
drop trigger if exists submissions_system_messages on public.submissions;
create trigger submissions_system_messages after update on public.submissions
  for each row execute function public.submissions_system_messages();
