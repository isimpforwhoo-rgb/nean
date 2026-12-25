-- ============================================================================
-- NEAN — pass 5: secrets & togetherness (roadmap Phase 3)
-- ============================================================================
-- Paste this whole file into Supabase → SQL Editor → Run (after pass4.sql).
-- It is idempotent: running it twice (or more) changes nothing the second time.
--
-- What it adds:
--   1. Golden-hour sparkle frames: a server-set `golden_hour` flag on posts
--      (true when the post was made within ±45 minutes of the author's local
--      sunset). Clients can never write it themselves.
--   2. Star-wish capsules (`wishes`): a wish written after catching the
--      morphing star, sealed until the date its owner picked (default 1 week).
--      The body column is not selectable by clients — it is only revealed by
--      `open_wish()` once the date has passed.
--   3. Firefly jars (`firefly_jars`, `firefly_taps`): one shared jar per
--      mutual-follow pair. When both friends are online, each taps a firefly;
--      two taps within 60 seconds add +1 firefly. At 20 the jar glows.
--
-- Gesture secret codes (frog choir, bunny hop, cat nap, mushroom ring, time
-- travel, star wish) are client-observed and use the existing
-- `claim_secret_code()` RPC from pass3.sql — one butterfly per code, forever.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Golden-hour flag on posts (set by trigger, never by clients)
-- ----------------------------------------------------------------------------
alter table public.posts add column if not exists golden_hour boolean not null default false;

create or replace function public.posts_set_golden_hour()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_tz text;
begin
  -- The flag is pinned after insert: edits can never flip it.
  if TG_OP = 'UPDATE' then
    NEW.golden_hour := OLD.golden_hour;
    return NEW;
  end if;
  if NEW.is_demo then
    NEW.golden_hour := false;
    return NEW;
  end if;
  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = NEW.author_id;
  NEW.golden_hour := public.is_golden_hour_local(now(), v_tz);
  return NEW;
end;
$fn$;

drop trigger if exists posts_golden_hour_trg on public.posts;
create trigger posts_golden_hour_trg
  before insert or update on public.posts
  for each row execute function public.posts_set_golden_hour();

create index if not exists posts_golden_hour_idx on public.posts (golden_hour) where golden_hour;

-- ----------------------------------------------------------------------------
-- 2. Star-wish capsules
-- ----------------------------------------------------------------------------
create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  opens_at timestamptz not null,
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  constraint wishes_body_len check (char_length(body) between 1 and 300)
);
create index if not exists wishes_user_created_idx on public.wishes (user_id, created_at desc);

-- Save a wish. p_opens_at must be in the future; at most 30 unopened wishes.
create or replace function public.make_wish(p_body text, p_opens_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_body text;
  v_pending integer;
  v_id uuid;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  v_body := btrim(coalesce(p_body, ''));
  if char_length(v_body) < 1 then
    return jsonb_build_object('ok', false, 'error', 'empty', 'message', 'Write a little wish first.');
  end if;
  if char_length(v_body) > 300 then
    return jsonb_build_object('ok', false, 'error', 'too_long', 'message', 'A wish can be at most 300 characters.');
  end if;
  if p_opens_at is null then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', 'Pick a date for your wish to open.');
  end if;
  if p_opens_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'past_date', 'message', 'Your wish needs to open in the future.');
  end if;
  select count(*) into v_pending from public.wishes where user_id = v_me and opened_at is null;
  if v_pending >= 30 then
    return jsonb_build_object('ok', false, 'error', 'limit', 'message', 'You already have 30 wishes waiting to open.');
  end if;
  insert into public.wishes (user_id, body, opens_at) values (v_me, v_body, p_opens_at) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'opens_at', p_opens_at, 'message', 'Your wish is sealed. It will open on the date you chose.');
end;
$fn$;

-- My wishes, newest first. The body is only included once the wish was opened.
create or replace function public.list_my_wishes()
returns jsonb language sql security definer set search_path = public as $fn$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id,
    'opens_at', w.opens_at,
    'opened_at', w.opened_at,
    'created_at', w.created_at,
    'ready', (w.opens_at <= now()),
    'opened', (w.opened_at is not null),
    'body', case when w.opened_at is not null then w.body else null end
  ) order by w.created_at desc), '[]'::jsonb)
  from (
    select * from public.wishes
    where user_id = auth.uid()
    order by created_at desc
    limit 30
  ) w;
$fn$;

-- Open a due wish: only its owner, only once its date has passed, then the body is revealed.
create or replace function public.open_wish(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_w public.wishes%rowtype;
  v_opened timestamptz;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_w from public.wishes where id = p_id and user_id = v_me for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That wish is not available.');
  end if;
  if v_w.opens_at > now() then
    return jsonb_build_object('ok', false, 'error', 'not_ready', 'message', 'This wish has not opened yet.');
  end if;
  v_opened := coalesce(v_w.opened_at, now());
  if v_w.opened_at is null then
    update public.wishes set opened_at = v_opened where id = v_w.id;
  end if;
  return jsonb_build_object('ok', true, 'id', v_w.id, 'body', v_w.body, 'opens_at', v_w.opens_at, 'opened_at', v_opened);
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 3. Firefly jars (one shared jar per mutual-follow pair)
-- ----------------------------------------------------------------------------
create table if not exists public.firefly_jars (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  count integer not null default 0,
  glow_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint firefly_jars_pair_check check (user_a < user_b),
  constraint firefly_jars_count_check check (count between 0 and 20),
  constraint firefly_jars_pair_key unique (user_a, user_b)
);
create index if not exists firefly_jars_user_b_idx on public.firefly_jars (user_b);

create table if not exists public.firefly_taps (
  jar_id uuid not null references public.firefly_jars(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  tapped_at timestamptz not null default now(),
  primary key (jar_id, user_id)
);

-- Tap a firefly for the jar you share with p_other.
-- p_ts is a parameter so the SQL tests can travel in time; the client-callable
-- wrapper `tap_firefly(p_other)` always uses now().
create or replace function public.tap_firefly_at(p_other uuid, p_ts timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_ts timestamptz := coalesce(p_ts, now());
  v_other public.profiles%rowtype;
  v_a uuid;
  v_b uuid;
  v_jar public.firefly_jars%rowtype;
  v_theirs timestamptz;
  v_count integer;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  if p_other is null then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That friend is not available.');
  end if;
  if p_other = v_me then
    return jsonb_build_object('ok', false, 'error', 'self', 'message', 'Fireflies need two people.');
  end if;
  select * into v_other from public.profiles where id = p_other;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That friend is not available.');
  end if;
  if public.is_blocked_pair(v_me, p_other) then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'message', 'That friend is not available.');
  end if;
  if not (public.is_following(v_me, p_other) and public.is_following(p_other, v_me)) then
    return jsonb_build_object('ok', false, 'error', 'not_mutual', 'message', 'Firefly jars are shared between mutual friends — follow each other first.');
  end if;
  -- Both people need to be online: last_seen_at is refreshed by the app's
  -- heartbeat every minute, so more than 2 minutes ago means offline.
  if v_other.last_seen_at is null or v_other.last_seen_at < v_ts - interval '2 minutes' then
    return jsonb_build_object('ok', false, 'error', 'not_online', 'message', 'They need to be online at the same time as you.');
  end if;

  v_a := least(v_me, p_other);
  v_b := greatest(v_me, p_other);
  insert into public.firefly_jars (user_a, user_b) values (v_a, v_b)
    on conflict (user_a, user_b) do nothing;
  select * into v_jar from public.firefly_jars where user_a = v_a and user_b = v_b for update;

  if v_jar.count >= 20 then
    return jsonb_build_object('ok', true, 'matched', false, 'full', true, 'waiting', false,
      'count', v_jar.count, 'jar_id', v_jar.id, 'message', 'The firefly jar is already glowing.');
  end if;

  insert into public.firefly_taps (jar_id, user_id, tapped_at) values (v_jar.id, v_me, v_ts)
    on conflict (jar_id, user_id) do update set tapped_at = excluded.tapped_at;

  select tapped_at into v_theirs from public.firefly_taps where jar_id = v_jar.id and user_id = p_other;
  if v_theirs is not null and v_ts >= v_theirs and v_ts - v_theirs <= interval '60 seconds' then
    delete from public.firefly_taps where jar_id = v_jar.id;
    v_count := least(v_jar.count + 1, 20);
    update public.firefly_jars
      set count = v_count,
          updated_at = v_ts,
          glow_at = case when v_count >= 20 then coalesce(glow_at, v_ts) else glow_at end
      where id = v_jar.id;
    return jsonb_build_object('ok', true, 'matched', true, 'full', (v_count >= 20), 'waiting', false,
      'count', v_count, 'jar_id', v_jar.id,
      'message', case when v_count >= 20 then 'The firefly jar is glowing!' else 'Fireflies danced together — +1' end);
  end if;

  return jsonb_build_object('ok', true, 'matched', false, 'full', false, 'waiting', true,
    'count', v_jar.count, 'jar_id', v_jar.id,
    'message', 'Your firefly is waiting — tap together within 60 seconds.');
end;
$fn$;

create or replace function public.tap_firefly(p_other uuid)
returns jsonb language sql security definer set search_path = public as $fn$
  select public.tap_firefly_at(p_other, now())
$fn$;

-- ----------------------------------------------------------------------------
-- 4. Row level security
-- ----------------------------------------------------------------------------
alter table public.wishes enable row level security;
drop policy if exists wishes_select_own on public.wishes;
create policy wishes_select_own on public.wishes for select to authenticated
  using (user_id = auth.uid());

alter table public.firefly_jars enable row level security;
drop policy if exists firefly_jars_select on public.firefly_jars;
create policy firefly_jars_select on public.firefly_jars for select to authenticated
  using (user_a = auth.uid() or user_b = auth.uid());

alter table public.firefly_taps enable row level security;
drop policy if exists firefly_taps_select on public.firefly_taps;
create policy firefly_taps_select on public.firefly_taps for select to authenticated
  using (exists (
    select 1 from public.firefly_jars j
    where j.id = firefly_taps.jar_id and (j.user_a = auth.uid() or j.user_b = auth.uid())
  ));

-- ----------------------------------------------------------------------------
-- 5. Realtime publication
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['firefly_jars', 'firefly_taps'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
alter table public.firefly_jars replica identity full;
alter table public.firefly_taps replica identity full;

-- ----------------------------------------------------------------------------
-- 6. Privileges
-- ----------------------------------------------------------------------------
-- wishes: clients may read only the metadata columns (never `body`); all
-- writes go through the guarded RPCs above.
revoke all on public.wishes from public, anon, authenticated;
grant select (id, user_id, opens_at, opened_at, created_at) on public.wishes to authenticated;

-- firefly tables: read-only for participants (RLS); writes only via tap_firefly.
revoke all on public.firefly_jars, public.firefly_taps from public, anon, authenticated;
grant select on public.firefly_jars, public.firefly_taps to authenticated;

-- Function privileges.
revoke execute on function public.posts_set_golden_hour() from public, anon, authenticated;
revoke execute on function public.make_wish(text, timestamptz) from public, anon;
revoke execute on function public.list_my_wishes() from public, anon;
revoke execute on function public.open_wish(uuid) from public, anon;
revoke execute on function public.tap_firefly_at(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.tap_firefly(uuid) from public, anon;

grant execute on function public.make_wish(text, timestamptz) to authenticated;
grant execute on function public.list_my_wishes() to authenticated;
grant execute on function public.open_wish(uuid) to authenticated;
grant execute on function public.tap_firefly(uuid) to authenticated;
