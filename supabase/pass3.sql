-- ============================================================================
-- NEAN 🦋 — pass 3 migration (run AFTER supabase/schema.sql + pass2.sql)
-- Adds: butterfly collection book (16 species, unlock rules), phrase unlocks,
--       server-checked moment unlocks (voice / full moon / golden hour /
--       early bird), secret-code claims, time-capsule storage (posts &
--       messages sealed until a date), birthday + timezone on profiles.
-- Safe to run more than once.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columns
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists birthday_month smallint;
alter table public.profiles add column if not exists birthday_day smallint;
alter table public.profiles add column if not exists timezone text;
alter table public.profiles add column if not exists birthday_asked boolean not null default false;

do $pc$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_birthday_check') then
    alter table public.profiles
      add constraint profiles_birthday_check check (
        (birthday_month is null and birthday_day is null)
        or (birthday_month between 1 and 12 and birthday_day between 1 and 31)
      );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_timezone_len') then
    alter table public.profiles
      add constraint profiles_timezone_len check (timezone is null or char_length(timezone) <= 64);
  end if;
end $pc$;

alter table public.posts add column if not exists is_sealed boolean not null default false;
alter table public.posts add column if not exists sealed_until timestamptz;

alter table public.messages add column if not exists sealed_until timestamptz;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------
-- The 16 butterflies of the collection book. Table-driven so more species can
-- be added later by pasting an INSERT (existing rows are never overwritten).
create table if not exists public.butterfly_species (
  key text primary key,
  name text not null,
  tier text not null default 'common',          -- common | rare | legendary
  unlock_kind text not null,                    -- code | moment | phrase
  hint text not null default '',                -- shown while locked
  palette text[] not null default '{}',         -- 3 Nean-theme colours
  sort integer not null default 0,
  constraint butterfly_tier_check check (tier in ('common', 'rare', 'legendary')),
  constraint butterfly_kind_check check (unlock_kind in ('code', 'moment', 'phrase')),
  constraint butterfly_name_len check (char_length(name) between 1 and 40),
  constraint butterfly_hint_len check (char_length(hint) <= 200)
);

-- Configurable unlock phrases: send the phrase to a friend, get the butterfly.
-- You fill this in later with plain INSERTs; the message trigger reads it.
create table if not exists public.unlock_phrases (
  phrase text primary key,                      -- normalized (lowercase, single spaces)
  butterfly_key text not null references public.butterfly_species(key) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- One row = one thing a user owns in their collection (butterflies now,
-- flowers in pass 4). Written only by triggers / security-definer RPCs.
create table if not exists public.collection_unlocks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_kind text not null,                      -- butterfly | flower
  item_key text not null,
  source text not null default '',
  granted_at timestamptz not null default now(),
  primary key (user_id, item_kind, item_key),
  constraint collection_kind_check check (item_kind in ('butterfly', 'flower'))
);
create index if not exists collection_unlocks_user_idx on public.collection_unlocks (user_id, item_kind);

-- Sealed content lives here until its date. RLS only lets the creator read it
-- early — everyone else gets it once sealed_until has passed (or via
-- open_capsule(), which materializes it into posts / messages).
create table if not exists public.capsule_contents (
  id uuid primary key default gen_random_uuid(),
  subject_kind text not null,                   -- post | message
  post_id uuid references public.posts(id) on delete cascade,
  message_id uuid references public.messages(id) on delete cascade,
  body text not null default '',
  media jsonb not null default '[]'::jsonb,      -- [{path,kind,position,filter,width,height}]
  sealed_until timestamptz not null,
  opened_at timestamptz,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint capsule_kind_check check (subject_kind in ('post', 'message')),
  constraint capsule_subject_check check (
    ((post_id is not null) or (message_id is not null))
    and ((post_id is not null) = (subject_kind = 'post'))
    and ((message_id is not null) = (subject_kind = 'message'))
    and jsonb_typeof(media) = 'array'
    and sealed_until > created_at
  )
);
create unique index if not exists capsule_post_uidx on public.capsule_contents (post_id) where post_id is not null;
create unique index if not exists capsule_message_uidx on public.capsule_contents (message_id) where message_id is not null;

-- Approximate local sunset (minutes past local midnight) per calendar month.
-- Month + timezone only — no location data is ever collected, by design.
create table if not exists public.sunset_times (
  month integer primary key check (month between 1 and 12),
  sunset_minutes integer not null
);

-- ----------------------------------------------------------------------------
-- 3. Seeds (idempotent, never overwrite user edits)
-- ----------------------------------------------------------------------------
insert into public.butterfly_species (key, name, tier, unlock_kind, hint, palette, sort) values
  -- 6 secret codes
  ('frog_choir',   'Choirwing',     'rare',      'code',   'The frog knows a song — tap it three times in a row.',      array['#4B2067','#8FBF7A','#C49A6C'], 1),
  ('bunny_hop',    'Hopwing',       'rare',      'code',   'Double-tap a bunny, then swipe it upward.',                  array['#B58AD9','#F2D9E7','#4B2067'], 2),
  ('cat_nap',      'Dozewing',      'rare',      'code',   'Gently wake the sleeping cat.',                              array['#4B2067','#C49A6C','#B58AD9'], 3),
  ('mushroom_ring','Ringwing',      'legendary', 'code',   'Tap the mushrooms back in the order they flash.',            array['#B58AD9','#E8C86A','#4B2067'], 4),
  ('time_travel',  'Clockwing',     'legendary', 'code',   'Give the pixel clock a spin.',                               array['#2B1B4A','#9C8BE0','#C9A27A'], 5),
  ('star_wish',    'Wishwing',      'legendary', 'code',   'Catch the morphing star before it changes.',                 array['#4B2067','#FFE9A8','#B58AD9'], 6),
  -- 5 moments
  ('first_voice',  'Voicewing',     'common',    'moment', 'Send your first voice note.',                                array['#4B2067','#B58AD9','#C49A6C'], 7),
  ('golden_hour',  'Glowwing',      'rare',      'moment', 'Post within 45 minutes of your local sunset.',              array['#C49A6C','#F2B25C','#4B2067'], 8),
  ('early_bird',   'Dawnwing',      'rare',      'moment', 'Open Nean between 6 and 10 in the morning.',                array['#9C8BE0','#F7E7C8','#C49A6C'], 9),
  ('full_moon',    'Moonwing',      'legendary', 'moment', 'Post at night during a full moon.',                          array['#2B1B4A','#EDE8FF','#9C8BE0'], 10),
  ('midnight_bloom','Midnightwing', 'rare',      'moment', 'Visit your garden between midnight and 3 am.',              array['#1F1440','#B58AD9','#8FBF7A'], 11),
  -- 5 phrases (you configure the actual phrases later — one INSERT each)
  ('phrase_1',     'Whisperwing',   'common',    'phrase', 'Send a soft phrase to a friend.',                            array['#4B2067','#D9C8F2','#C49A6C'], 12),
  ('phrase_2',     'Honeywing',     'common',    'phrase', 'A friend may know a sweet phrase.',                          array['#C49A6C','#F2D9A8','#4B2067'], 13),
  ('phrase_3',     'Petalwing',     'common',    'phrase', 'Flower words unlock butterflies.',                           array['#B58AD9','#F2C9DC','#8FBF7A'], 14),
  ('phrase_4',     'Stardustwing',  'common',    'phrase', 'Whisper something kind to a friend.',                        array['#2B1B4A','#FFE9A8','#9C8BE0'], 15),
  ('phrase_5',     'Ribbonwing',    'common',    'phrase', 'Tie a phrase to a butterfly.',                               array['#4B2067','#E89BB5','#C49A6C'], 16)
on conflict (key) do nothing;

insert into public.sunset_times (month, sunset_minutes) values
  (1, 1065), (2, 1085), (3, 1105), (4, 1125), (5, 1145), (6, 1160),
  (7, 1155), (8, 1130), (9, 1095), (10, 1060), (11, 1040), (12, 1035)
on conflict (month) do nothing;

-- Example phrases (uncomment and edit later, then run):
-- insert into public.unlock_phrases (phrase, butterfly_key) values
--   ('your phrase here', 'phrase_1')
-- on conflict (phrase) do nothing;

-- ----------------------------------------------------------------------------
-- 4. Helpers (time windows, phrase matching, unlock granting)
-- ----------------------------------------------------------------------------
create or replace function public.normalize_phrase(p_text text)
returns text language sql immutable as $fn$
  select lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')))
$fn$;

create or replace function public.local_hour(p_ts timestamptz, p_tz text)
returns integer language sql stable as $fn$
  select extract(hour from (p_ts at time zone coalesce(nullif(p_tz, ''), 'UTC')))::integer
$fn$;

-- Approximate golden hour: within ±45 minutes of the month's sunset time.
create or replace function public.is_golden_hour_local(p_ts timestamptz, p_tz text)
returns boolean language plpgsql stable as $fn$
declare
  v_local timestamp;
  v_sunset integer;
  v_minutes integer;
begin
  v_local := p_ts at time zone coalesce(nullif(p_tz, ''), 'UTC');
  select s.sunset_minutes into v_sunset from public.sunset_times s
    where s.month = extract(month from v_local)::integer;
  if v_sunset is null then
    return false;
  end if;
  v_minutes := (extract(hour from v_local) * 60 + extract(minute from v_local))::integer;
  return abs(v_minutes - v_sunset) <= 45;
end;
$fn$;

-- Full moon: within ±1 day of the true full moon AND local night (18:00–06:00).
-- Epoch = known new moon 2000-01-06 18:14 UTC, synodic month 29.530588853 d.
create or replace function public.is_full_moon_local(p_ts timestamptz, p_tz text)
returns boolean language plpgsql stable as $fn$
declare
  v_age numeric;
  v_local timestamp;
  v_hour integer;
begin
  v_age := (extract(epoch from (p_ts - timestamptz '2000-01-06 18:14:00+00')) / 86400.0)
           % 29.530588853;
  if v_age < 0 then
    v_age := v_age + 29.530588853;
  end if;
  if abs(v_age - 14.7652944) > 1.0 then
    return false;
  end if;
  v_local := p_ts at time zone coalesce(nullif(p_tz, ''), 'UTC');
  v_hour := extract(hour from v_local)::integer;
  return v_hour >= 18 or v_hour < 6;
end;
$fn$;

-- Single write path for every unlock. Returns true only when newly granted.
create or replace function public.grant_collection_unlock(
  p_user uuid, p_kind text, p_key text, p_source text
) returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_n integer;
begin
  if p_user is null or p_kind is null or p_key is null then
    return false;
  end if;
  insert into public.collection_unlocks (user_id, item_kind, item_key, source)
  values (p_user, p_kind, p_key, coalesce(p_source, ''))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 5. Capsules: hide sealed storage media + open after the date
-- ----------------------------------------------------------------------------
-- Sealed post media is only readable by its author until the open date
-- (paths live in the 'posts' bucket as {userId}/{postId}/{file}).
create or replace function public.can_view_post_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $fn$
declare
  pid uuid;
begin
  begin
    pid := split_part(p_name, '/', 2)::uuid;
  exception when others then
    return false;
  end;
  if not public.can_view_post(pid) then
    return false;
  end if;
  return exists (
    select 1 from public.posts p
    where p.id = pid
      and (not p.is_sealed or p.author_id = auth.uid() or p.sealed_until <= now())
  );
end;
$fn$;

-- Materialize a capsule into its post/message once its date has passed.
-- Idempotent: returns true when already open, false when still sealed or
-- when the caller cannot see the subject at all.
create or replace function public.open_capsule(p_subject_kind text, p_subject_id uuid)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_caps public.capsule_contents;
  v_updated boolean := false;
begin
  if auth.uid() is null or p_subject_id is null
     or p_subject_kind not in ('post', 'message') then
    return false;
  end if;
  select * into v_caps from public.capsule_contents c
   where c.subject_kind = p_subject_kind
     and ((p_subject_kind = 'post' and c.post_id = p_subject_id)
       or (p_subject_kind = 'message' and c.message_id = p_subject_id));
  if not found then
    return false;
  end if;
  -- Visibility first: outsiders learn nothing, open or not.
  if p_subject_kind = 'post' then
    if not public.can_view_post(p_subject_id) then
      return false;
    end if;
  else
    if not exists (
      select 1 from public.messages m
      where m.id = p_subject_id and public.is_conversation_member(m.conversation_id)
    ) then
      return false;
    end if;
  end if;
  if v_caps.opened_at is not null then
    return true;                                   -- already open
  end if;
  if v_caps.sealed_until > now() then
    return false;                                  -- not its date yet
  end if;

  if p_subject_kind = 'post' then
    update public.posts
       set caption = v_caps.body, is_sealed = false, sealed_until = null, updated_at = now()
     where id = p_subject_id and is_sealed;
    get diagnostics v_updated = row_count;
    if v_updated and jsonb_array_length(v_caps.media) > 0 then
      insert into public.post_media (post_id, position, kind, storage_path, external_url, filter, width, height, duration_ms)
      select p_subject_id,
             coalesce((m->>'position')::integer, 0),
             coalesce(m->>'kind', 'image'),
             m->>'path',
             m->>'url',
             coalesce(m->>'filter', 'none'),
             (m->>'width')::integer,
             (m->>'height')::integer,
             (m->>'duration_ms')::integer
      from jsonb_array_elements(v_caps.media) m;
    end if;
  else
    update public.messages set body = v_caps.body
     where id = p_subject_id and body <> v_caps.body;
    get diagnostics v_updated = row_count;
  end if;

  update public.capsule_contents set opened_at = coalesce(opened_at, now()) where id = v_caps.id;
  return true;
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 6. Claims (server-side reward validation)
-- ----------------------------------------------------------------------------
-- Secret codes: one claim per code per account, forever. The gesture itself is
-- client-observed (honestly documented) — the server's job is dedupe + limits.
create or replace function public.claim_secret_code(p_code text)
returns boolean language plpgsql security definer set search_path = public as $fn$
begin
  if auth.uid() is null or p_code is null then
    return false;
  end if;
  if not exists (
    select 1 from public.butterfly_species s
    where s.key = p_code and s.unlock_kind = 'code'
  ) then
    return false;
  end if;
  return public.grant_collection_unlock(auth.uid(), 'butterfly', p_code, 'code:' || p_code);
end;
$fn$;

-- Early bird: open Nean between 06:00–10:00 in YOUR local time, once ever.
-- The _at variant exists for tests; it is never executable by clients.
create or replace function public.claim_early_bird_at(p_ts timestamptz)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_tz text;
  v_hour integer;
begin
  if auth.uid() is null then
    return false;
  end if;
  select coalesce(timezone, 'UTC') into v_tz from public.profiles where id = auth.uid();
  v_hour := public.local_hour(p_ts, v_tz);
  if v_hour < 6 or v_hour >= 10 then
    return false;
  end if;
  return public.grant_collection_unlock(auth.uid(), 'butterfly', 'early_bird', 'moment:early_bird');
end;
$fn$;

create or replace function public.claim_early_bird()
returns boolean language sql security definer set search_path = public as $fn$
  select public.claim_early_bird_at(now())
$fn$;

-- ----------------------------------------------------------------------------
-- 7. Triggers
-- ----------------------------------------------------------------------------
-- New auth user -> profile (extended: birthday + timezone from signup data)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  base text;
  uname text;
  n integer := 0;
  dname text;
  v_month integer;
  v_day integer;
  v_tz text;
begin
  base := lower(regexp_replace(coalesce(new.raw_user_meta_data->>'username', ''), '[^a-zA-Z0-9_.]', '', 'g'));
  if char_length(base) < 3 then
    base := 'user_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  base := left(base, 18);
  uname := base;
  while exists (select 1 from public.profiles p where p.username = uname) loop
    n := n + 1;
    uname := left(base, 18) || '_' || n::text;
  end loop;
  dname := left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), uname), 60);

  begin
    v_month := (new.raw_user_meta_data->>'birthday_month')::integer;
  exception when others then
    v_month := null;
  end;
  begin
    v_day := (new.raw_user_meta_data->>'birthday_day')::integer;
  exception when others then
    v_day := null;
  end;
  if v_month is null or v_month not between 1 and 12
     or v_day is null or v_day not between 1 and 31 then
    v_month := null;
    v_day := null;
  end if;
  v_tz := left(nullif(coalesce(new.raw_user_meta_data->>'timezone', ''), ''), 64);

  insert into public.profiles (id, auth_user_id, username, display_name, birthday_month, birthday_day, timezone, birthday_asked)
  values (new.id, new.id, uname, dname, v_month, v_day, v_tz, v_month is not null)
  on conflict (id) do nothing;
  return new;
end;
$fn$;

-- Sealed posts must carry a future open date.
create or replace function public.validate_post_seal()
returns trigger language plpgsql as $fn$
begin
  if NEW.is_sealed then
    if NEW.sealed_until is null or NEW.sealed_until <= now() then
      raise exception 'Sealed posts need a future open date';
    end if;
  else
    NEW.sealed_until := null;
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists posts_seal_trg on public.posts;
create trigger posts_seal_trg
  before insert or update on public.posts
  for each row execute function public.validate_post_seal();

-- Messages: voice notes + configured phrases unlock butterflies (server-side).
create or replace function public.on_message_unlock()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_norm text;
  v_key text;
begin
  if NEW.is_demo or NEW.deleted_at is not null then
    return NEW;
  end if;
  if NEW.kind = 'voice' then
    perform public.grant_collection_unlock(NEW.sender_id, 'butterfly', 'first_voice', 'moment:first_voice');
  end if;
  if NEW.kind = 'text' then
    v_norm := public.normalize_phrase(NEW.body);
    select p.butterfly_key into v_key
      from public.unlock_phrases p
     where p.enabled and p.phrase = v_norm
     limit 1;
    if v_key is not null then
      perform public.grant_collection_unlock(NEW.sender_id, 'butterfly', v_key, 'phrase');
    end if;
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists messages_unlock_trg on public.messages;
create trigger messages_unlock_trg
  after insert on public.messages
  for each row execute function public.on_message_unlock();

-- Posts: golden-hour and full-moon unlocks, validated from the poster's
-- own timezone (approximation: month + timezone, no location data).
create or replace function public.on_post_unlock()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_tz text;
begin
  if NEW.is_demo then
    return NEW;
  end if;
  select coalesce(timezone, 'UTC') into v_tz from public.profiles where id = NEW.author_id;
  if public.is_golden_hour_local(now(), v_tz) then
    perform public.grant_collection_unlock(NEW.author_id, 'butterfly', 'golden_hour', 'moment:golden_hour');
  end if;
  if public.is_full_moon_local(now(), v_tz) then
    perform public.grant_collection_unlock(NEW.author_id, 'butterfly', 'full_moon', 'moment:full_moon');
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists posts_unlock_trg on public.posts;
create trigger posts_unlock_trg
  after insert on public.posts
  for each row execute function public.on_post_unlock();

-- ----------------------------------------------------------------------------
-- 8. Notifications: allow the new types
-- ----------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like', 'comment', 'reply', 'follow', 'follow_request', 'follow_accepted',
                  'message', 'unlock', 'water', 'note', 'candle', 'capsule'));

-- ----------------------------------------------------------------------------
-- 9. Row level security
-- ----------------------------------------------------------------------------
alter table public.butterfly_species enable row level security;
alter table public.unlock_phrases enable row level security;
alter table public.collection_unlocks enable row level security;
alter table public.capsule_contents enable row level security;
alter table public.sunset_times enable row level security;

drop policy if exists butterfly_species_select on public.butterfly_species;
create policy butterfly_species_select on public.butterfly_species for select to authenticated
  using (true);

drop policy if exists sunset_times_select on public.sunset_times;
create policy sunset_times_select on public.sunset_times for select to authenticated
  using (true);

-- unlock_phrases: no policies on purpose — only the security-definer trigger
-- ever reads it. Users configure it by pasting INSERTs as the SQL editor.

drop policy if exists collection_unlocks_select_own on public.collection_unlocks;
create policy collection_unlocks_select_own on public.collection_unlocks for select to authenticated
  using (user_id = auth.uid());
-- No insert/update/delete policies: unlocks are granted by triggers and
-- security-definer RPCs only, so rewards cannot be forged from the client.

drop policy if exists capsule_contents_select on public.capsule_contents;
create policy capsule_contents_select on public.capsule_contents for select to authenticated
  using (
    created_by = auth.uid()
    or (
      sealed_until <= now()
      and (
        (subject_kind = 'post' and public.can_view_post(post_id))
        or (subject_kind = 'message' and public.is_message_visible(message_id))
      )
    )
  );

drop policy if exists capsule_contents_insert_own on public.capsule_contents;
create policy capsule_contents_insert_own on public.capsule_contents for insert to authenticated
  with check (
    created_by = auth.uid()
    and sealed_until > now()
    and (
      (subject_kind = 'post' and exists (
        select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()
      ))
      or (subject_kind = 'message' and exists (
        select 1 from public.messages m where m.id = message_id and m.sender_id = auth.uid()
      ))
    )
  );

drop policy if exists capsule_contents_delete_own on public.capsule_contents;
create policy capsule_contents_delete_own on public.capsule_contents for delete to authenticated
  using (created_by = auth.uid());
-- No update policy: opened_at is set by open_capsule() (security definer).

-- ----------------------------------------------------------------------------
-- 10. Realtime
-- ----------------------------------------------------------------------------
do $rt$
declare
  t text;
begin
  foreach t in array array['collection_unlocks', 'capsule_contents'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $rt$;

alter table public.collection_unlocks replica identity full;
alter table public.capsule_contents replica identity full;

-- ----------------------------------------------------------------------------
-- 11. Privileges
-- ----------------------------------------------------------------------------
revoke all on public.butterfly_species, public.unlock_phrases, public.collection_unlocks,
  public.capsule_contents, public.sunset_times from anon, authenticated;

grant select on public.butterfly_species, public.sunset_times,
  public.collection_unlocks, public.capsule_contents to authenticated;

grant insert (id, subject_kind, post_id, message_id, body, media, sealed_until, created_by)
  on public.capsule_contents to authenticated;
grant delete on public.capsule_contents to authenticated;

grant update (birthday_month, birthday_day, timezone, birthday_asked)
  on public.profiles to authenticated;

grant insert (is_sealed, sealed_until) on public.posts to authenticated;
grant insert (sealed_until) on public.messages to authenticated;

-- Functions: clients get the claims + read-only time helpers. They never get
-- grant_collection_unlock (forging) or claim_early_bird_at (time travel).
revoke execute on function public.normalize_phrase(text) from public, anon;
revoke execute on function public.local_hour(timestamptz, text) from public, anon;
revoke execute on function public.is_golden_hour_local(timestamptz, text) from public, anon;
revoke execute on function public.is_full_moon_local(timestamptz, text) from public, anon;
revoke execute on function public.grant_collection_unlock(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.claim_early_bird_at(timestamptz) from public, anon, authenticated;
revoke execute on function public.claim_secret_code(text) from public, anon;
revoke execute on function public.claim_early_bird() from public, anon;
revoke execute on function public.open_capsule(text, uuid) from public, anon;

grant execute on function public.normalize_phrase(text) to authenticated;
grant execute on function public.local_hour(timestamptz, text) to authenticated;
grant execute on function public.is_golden_hour_local(timestamptz, text) to authenticated;
grant execute on function public.is_full_moon_local(timestamptz, text) to authenticated;
grant execute on function public.claim_secret_code(text) to authenticated;
grant execute on function public.claim_early_bird() to authenticated;
grant execute on function public.open_capsule(text, uuid) to authenticated;
