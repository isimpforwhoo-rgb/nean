-- ============================================================================
-- NEAN 🦋 — pass 4 migration (run AFTER supabase/schema.sql + pass2.sql + pass3.sql)
-- Adds Phase 2 "Profiles & friendships":
--   • Pixel garden: 5 flowers, 3 pots per profile (latest posts), watering once
--     per local day by owner + accepted followers, 5 growth stages, flowers
--     unlocked at full bloom (never duplicates), midnight moonflower and
--     early-bird dawn seed, birthday candles from friends.
--   • Close garden: reusable chosen-friends list + per-story audience.
--   • Butterfly messenger: standalone notes ≤ 200 chars, 30/day, Activity fallback.
-- Safe to run more than once.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columns
-- ----------------------------------------------------------------------------
alter table public.stories add column if not exists audience text not null default 'followers';
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'stories_audience_check') then
    alter table public.stories add constraint stories_audience_check check (audience in ('followers', 'close'));
  end if;
end $c$;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.flower_species (
  key text primary key,
  name text not null,
  palette text[] not null default array['#B58AD9', '#F2C9DC', '#8FBF7A'],
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  constraint flower_name_len check (char_length(name) between 1 and 40)
);

-- One row per post that sits (or sat) in a pot. Bloomed rows keep history and
-- free the slot for the next latest post.
create table if not exists public.garden_pots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  post_id uuid not null unique references public.posts(id) on delete cascade,
  flower_key text references public.flower_species(key) on delete set null,
  waters integer not null default 0,
  bloomed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint garden_pots_waters_check check (waters between 0 and 10),
  constraint garden_pots_owner_post unique (owner_id, post_id)
);
create index if not exists garden_pots_owner_idx on public.garden_pots (owner_id, bloomed_at, created_at desc);

-- One water per person per flower per local day.
create table if not exists public.garden_waterings (
  pot_id uuid not null references public.garden_pots(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  water_day date not null,
  created_at timestamptz not null default now(),
  primary key (pot_id, user_id, water_day)
);

-- One early-bird dawn seed per local day.
create table if not exists public.garden_seed_claims (
  user_id uuid not null references public.profiles(id) on delete cascade,
  claim_day date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, claim_day)
);

-- One birthday candle per friend per year.
create table if not exists public.birthday_candles (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  giver_id uuid not null references public.profiles(id) on delete cascade,
  year integer not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, giver_id, year),
  constraint birthday_candles_not_self check (owner_id <> giver_id)
);

-- Reusable "Close garden" list: chosen friends who can see close-audience stories.
create table if not exists public.close_garden_friends (
  owner_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner_id, friend_id),
  constraint close_garden_not_self check (owner_id <> friend_id)
);

-- Butterfly messenger notes: standalone, text only, ≤ 200 chars.
create table if not exists public.butterfly_notes (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint butterfly_notes_body_len check (char_length(body) between 1 and 200),
  constraint butterfly_notes_not_self check (sender_id <> recipient_id)
);
create index if not exists butterfly_notes_recipient_idx on public.butterfly_notes (recipient_id, created_at desc);
create index if not exists butterfly_notes_sender_idx on public.butterfly_notes (sender_id, created_at desc);

alter table public.notifications add column if not exists note_id uuid;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'notifications_note_fkey') then
    alter table public.notifications add constraint notifications_note_fkey
      foreign key (note_id) references public.butterfly_notes(id) on delete cascade;
  end if;
end $c$;

-- ----------------------------------------------------------------------------
-- 3. Seeds (idempotent, never overwrite user edits)
-- ----------------------------------------------------------------------------
insert into public.flower_species (key, name, palette, sort) values
  ('black_rose',   'Black rose',   array['#2B1B4A', '#5B3E86', '#8FBF7A'], 1),
  ('purple_tulip', 'Purple tulip', array['#7C4DBE', '#B58AD9', '#8FBF7A'], 2),
  ('brown_rose',   'Brown rose',   array['#7A4A2B', '#C49A6C', '#A9C98A'], 3),
  ('pink_tulip',   'Pink tulip',   array['#E89BB5', '#F2C9DC', '#8FBF7A'], 4),
  ('red_rose',     'Red rose',     array['#C0392B', '#E8705F', '#8FBF7A'], 5)
on conflict (key) do nothing;

-- ----------------------------------------------------------------------------
-- 4. Helpers
-- ----------------------------------------------------------------------------
create or replace function public.local_day(p_ts timestamptz, p_tz text)
returns date language sql stable set search_path = public as $fn$
  select (p_ts at time zone coalesce(nullif(p_tz, ''), 'UTC'))::date
$fn$;

create or replace function public.is_birthday_local(p_ts timestamptz, p_month integer, p_day integer, p_tz text)
returns boolean language sql stable set search_path = public as $fn$
  select p_month is not null and p_day is not null
     and extract(month from public.local_day(p_ts, p_tz))::integer = p_month
     and extract(day from public.local_day(p_ts, p_tz))::integer = p_day
$fn$;

-- ----------------------------------------------------------------------------
-- 5. Garden: pot assignment (3 latest eligible posts, type chosen at planting)
-- ----------------------------------------------------------------------------
create or replace function public.ensure_garden(p_owner uuid)
returns void language plpgsql security definer set search_path = public as $fn$
declare
  v_active integer;
  v_post record;
  v_key text;
  v_owned text[];
  v_used text[];
begin
  if p_owner is null then
    return;
  end if;
  -- Serialize pot assignment per owner.
  perform 1 from public.profiles where id = p_owner for update;
  if not found then
    return;
  end if;
  select count(*) into v_active
    from public.garden_pots
   where owner_id = p_owner and bloomed_at is null;
  if v_active >= 3 then
    return;
  end if;

  select coalesce(array_agg(item_key), array[]::text[]) into v_owned
    from public.collection_unlocks
   where user_id = p_owner and item_kind = 'flower';

  for v_post in
    select p.id
      from public.posts p
     where p.author_id = p_owner
       and not p.is_demo
       and (not p.is_sealed or p.sealed_until <= now())
       and not exists (select 1 from public.garden_pots g where g.post_id = p.id)
     order by p.created_at desc, p.id desc
     limit (3 - v_active)
  loop
    select coalesce(array_agg(flower_key), array[]::text[]) into v_used
      from public.garden_pots
     where owner_id = p_owner and bloomed_at is null and flower_key is not null;

    -- The type is chosen at planting from flowers the owner does not own yet.
    -- Prefer types not already growing in another pot so the garden looks
    -- varied; if every unowned type is already growing, any unowned type is
    -- fine (the unlock is still granted only once). Once all types are owned,
    -- blooms are decoration, preferring unused types first.
    select f.key into v_key
      from public.flower_species f
     where not (f.key = any(v_owned)) and not (f.key = any(v_used))
     order by random() limit 1;
    if v_key is null then
      select f.key into v_key
        from public.flower_species f
       where not (f.key = any(v_owned))
       order by random() limit 1;
    end if;
    if v_key is null then
      select f.key into v_key
        from public.flower_species f
       where not (f.key = any(v_used))
       order by random() limit 1;
    end if;
    if v_key is null then
      select f.key into v_key from public.flower_species f order by random() limit 1;
    end if;

    insert into public.garden_pots (owner_id, post_id, flower_key)
    values (p_owner, v_post.id, v_key)
    on conflict (post_id) do nothing;
  end loop;
end;
$fn$;

-- Full garden snapshot for the profile's Garden card.
create or replace function public.get_garden(p_owner uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_owner public.profiles%rowtype;
  v_tz text;
  v_today date;
  v_hour integer;
  v_is_owner boolean;
  v_can_water boolean;
  v_pots jsonb;
  v_total integer;
  v_owned integer;
  v_bday_today boolean := false;
  v_candles integer := 0;
  v_dropped boolean := false;
  v_can_drop boolean := false;
  v_midnight boolean := false;
  v_midnight_owned boolean := false;
  v_seed boolean := false;
  v_me_tz text;
  v_me_today date;
begin
  if v_me is null or p_owner is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_owner from public.profiles where id = p_owner;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That profile is not available.');
  end if;
  if not public.can_view_profile_content(p_owner) then
    return jsonb_build_object('ok', false, 'error', 'not_visible', 'message', 'This garden is private.');
  end if;

  select count(*) into v_total from public.flower_species;
  if v_owner.is_demo then
    return jsonb_build_object(
      'ok', true, 'owner_id', p_owner, 'is_owner', false, 'pots', '[]'::jsonb,
      'flowers_owned', 0, 'flowers_total', v_total,
      'birthday', jsonb_build_object('is_today', false, 'candles', 0, 'dropped', false, 'can_drop', false),
      'moonflower', false, 'midnight_owned', false, 'seed_available', false
    );
  end if;

  perform public.ensure_garden(p_owner);

  v_tz := coalesce(nullif(v_owner.timezone, ''), 'UTC');
  v_today := public.local_day(now(), v_tz);
  v_hour := public.local_hour(now(), v_tz);
  v_is_owner := (v_me = p_owner);
  v_can_water := v_is_owner or (public.is_following(v_me, p_owner) and not public.is_blocked_pair(v_me, p_owner));
  select coalesce(nullif(timezone, ''), 'UTC') into v_me_tz from public.profiles where id = v_me;
  v_me_today := public.local_day(now(), v_me_tz);

  select count(*) into v_owned
    from public.collection_unlocks
   where user_id = p_owner and item_kind = 'flower';

  select coalesce(jsonb_agg(pot order by planted_at desc), '[]'::jsonb) into v_pots
    from (
      select g.created_at as planted_at,
             jsonb_build_object(
               'id', g.id,
               'post_id', g.post_id,
               'flower_key', g.flower_key,
               'flower_name', coalesce(f.name, 'Mystery flower'),
               'palette', coalesce(to_jsonb(f.palette), '["#B58AD9", "#F2C9DC", "#8FBF7A"]'::jsonb),
               'waters', g.waters,
               'stage', case when g.waters >= 10 then 4 when g.waters >= 6 then 3 when g.waters >= 3 then 2 when g.waters >= 1 then 1 else 0 end,
               'watered_today', exists (
                 select 1 from public.garden_waterings w
                  where w.pot_id = g.id and w.user_id = v_me and w.water_day = v_me_today
               ),
               'can_water', v_can_water,
               'planted_at', g.created_at
             ) as pot
        from public.garden_pots g
        left join public.flower_species f on f.key = g.flower_key
       where g.owner_id = p_owner and g.bloomed_at is null
       order by g.created_at desc
       limit 3
    ) q;

  -- Birthday cake + candles (owner's local day).
  v_bday_today := public.is_birthday_local(now(), v_owner.birthday_month, v_owner.birthday_day, v_tz);
  if v_bday_today then
    select count(*) into v_candles
      from public.birthday_candles
     where owner_id = p_owner and year = extract(year from v_today)::integer;
    v_dropped := exists (
      select 1 from public.birthday_candles
       where owner_id = p_owner and giver_id = v_me and year = extract(year from v_today)::integer
    );
    v_can_drop := (not v_is_owner) and (not v_dropped)
      and public.is_following(v_me, p_owner) and not public.is_blocked_pair(v_me, p_owner);
  end if;

  -- Own-garden extras: midnight moonflower (00:00–03:00) and dawn seed (06:00–10:00).
  if v_is_owner then
    v_midnight := v_hour >= 0 and v_hour < 3;
    v_midnight_owned := exists (
      select 1 from public.collection_unlocks
       where user_id = v_me and item_kind = 'butterfly' and item_key = 'midnight_bloom'
    );
    v_seed := v_hour >= 6 and v_hour < 10 and not exists (
      select 1 from public.garden_seed_claims where user_id = v_me and claim_day = v_me_today
    );
  end if;

  return jsonb_build_object(
    'ok', true, 'owner_id', p_owner, 'is_owner', v_is_owner,
    'pots', v_pots, 'flowers_owned', v_owned, 'flowers_total', v_total,
    'birthday', jsonb_build_object('is_today', v_bday_today, 'candles', v_candles, 'dropped', v_dropped, 'can_drop', v_can_drop),
    'moonflower', v_midnight, 'midnight_owned', v_midnight_owned, 'seed_available', v_seed
  );
end;
$fn$;

-- Water a pot: owner or accepted follower, once per local day each.
-- At 10 total waters the flower blooms and unlocks its type into the
-- owner's collection (idempotent — never a duplicate), then the pot frees up.
create or replace function public.water_pot(p_pot uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_pot public.garden_pots%rowtype;
  v_tz text;
  v_today date;
  v_new integer;
  v_stage integer;
  v_name text;
  v_actor text;
  v_bloomed boolean := false;
  v_unlocked boolean := false;
  v_n integer := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_pot from public.garden_pots where id = p_pot for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That pot no longer exists.');
  end if;
  if v_pot.bloomed_at is not null then
    return jsonb_build_object('ok', false, 'error', 'bloomed', 'message', 'This flower has already bloomed.');
  end if;
  if not (
    v_me = v_pot.owner_id
    or (public.is_following(v_me, v_pot.owner_id) and not public.is_blocked_pair(v_me, v_pot.owner_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', 'Only the owner and accepted followers can water this garden.');
  end if;

  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = v_me;
  v_today := public.local_day(now(), v_tz);
  insert into public.garden_waterings (pot_id, user_id, water_day)
  values (p_pot, v_me, v_today)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_watered', 'message', 'You already watered this flower today.', 'waters', v_pot.waters);
  end if;

  v_new := least(v_pot.waters + 1, 10);
  update public.garden_pots set waters = v_new where id = p_pot;
  select name into v_name from public.flower_species where key = v_pot.flower_key;

  if v_new >= 10 then
    update public.garden_pots set bloomed_at = now() where id = p_pot;
    v_bloomed := true;
    if v_pot.flower_key is not null then
      v_unlocked := public.grant_collection_unlock(v_pot.owner_id, 'flower', v_pot.flower_key, 'garden:bloom');
    end if;
  end if;

  v_stage := case when v_new >= 10 then 4 when v_new >= 6 then 3 when v_new >= 3 then 2 when v_new >= 1 then 1 else 0 end;

  if v_me <> v_pot.owner_id then
    select coalesce(nullif(display_name, ''), username) into v_actor from public.profiles where id = v_me;
    insert into public.notifications (user_id, actor_id, type, post_id, body)
    values (
      v_pot.owner_id, v_me, 'water', v_pot.post_id,
      left(coalesce(v_actor, 'A friend') || ' watered your ' || coalesce(nullif(v_name, ''), 'flower') || '.'
           || case when v_bloomed then ' It is in full bloom!' else '' end, 240)
    );
  end if;

  return jsonb_build_object(
    'ok', true, 'waters', v_new, 'stage', v_stage, 'bloomed', v_bloomed,
    'flower_key', v_pot.flower_key, 'flower_name', coalesce(nullif(v_name, ''), 'Mystery flower'),
    'unlocked', v_unlocked,
    'message', case
      when v_bloomed and v_unlocked then 'Your ' || coalesce(v_name, 'flower') || ' bloomed! Unlocked in your Collection book.'
      when v_bloomed then 'Your ' || coalesce(v_name, 'flower') || ' is in full bloom!'
      else 'Watered — ' || v_new || ' of 10.'
    end
  );
end;
$fn$;

-- Early-bird dawn seed: 06:00–10:00 local, once per day, advances one of your
-- growing flowers by a whole stage (and can finish a bloom).
create or replace function public.claim_early_seed_at(p_ts timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_tz text;
  v_hour integer;
  v_day date;
  v_pot public.garden_pots%rowtype;
  v_new integer;
  v_name text;
  v_bloomed boolean := false;
  v_unlocked boolean := false;
  v_n integer := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = v_me;
  v_hour := public.local_hour(p_ts, v_tz);
  v_day := public.local_day(p_ts, v_tz);
  if v_hour < 6 or v_hour >= 10 then
    return jsonb_build_object('ok', false, 'error', 'outside_window', 'message', 'Dawn seeds only appear between 6 and 10 in the morning.');
  end if;

  insert into public.garden_seed_claims (user_id, claim_day) values (v_me, v_day)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_claimed', 'message', 'The dawn bird already visited you today.');
  end if;

  perform public.ensure_garden(v_me);
  select * into v_pot from public.garden_pots
   where owner_id = v_me and bloomed_at is null
   order by waters asc, created_at asc
   limit 1 for update;
  if not found then
    delete from public.garden_seed_claims where user_id = v_me and claim_day = v_day;
    return jsonb_build_object('ok', false, 'error', 'no_pots', 'message', 'Share a post first — the bird needs a flower to nudge.');
  end if;

  v_new := case when v_pot.waters < 1 then 1 when v_pot.waters < 3 then 3 when v_pot.waters < 6 then 6 else 10 end;
  update public.garden_pots set waters = v_new where id = v_pot.id;
  select name into v_name from public.flower_species where key = v_pot.flower_key;

  if v_new >= 10 then
    update public.garden_pots set bloomed_at = now() where id = v_pot.id;
    v_bloomed := true;
    if v_pot.flower_key is not null then
      v_unlocked := public.grant_collection_unlock(v_me, 'flower', v_pot.flower_key, 'garden:bloom');
    end if;
  end if;

  return jsonb_build_object(
    'ok', true, 'pot_id', v_pot.id, 'waters', v_new,
    'stage', case when v_new >= 10 then 4 when v_new >= 6 then 3 when v_new >= 3 then 2 when v_new >= 1 then 1 else 0 end,
    'bloomed', v_bloomed, 'flower_key', v_pot.flower_key, 'flower_name', coalesce(nullif(v_name, ''), 'flower'), 'unlocked', v_unlocked,
    'message', case
      when v_bloomed and v_unlocked then 'The seed made your ' || coalesce(v_name, 'flower') || ' bloom! Unlocked in your Collection book.'
      when v_bloomed then 'The seed made your ' || coalesce(v_name, 'flower') || ' bloom!'
      else 'A dawn seed nudged your ' || coalesce(v_name, 'flower') || ' to ' || v_new || ' of 10.'
    end
  );
end;
$fn$;

create or replace function public.claim_early_seed()
returns jsonb language sql security definer set search_path = public as $fn$
  select public.claim_early_seed_at(now())
$fn$;

-- Midnight moonflower: 00:00–03:00 local, one butterfly unlock per account.
create or replace function public.claim_midnight_bloom_at(p_ts timestamptz)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_tz text;
  v_hour integer;
begin
  if auth.uid() is null then
    return false;
  end if;
  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = auth.uid();
  v_hour := public.local_hour(p_ts, v_tz);
  if v_hour < 0 or v_hour >= 3 then
    return false;
  end if;
  return public.grant_collection_unlock(auth.uid(), 'butterfly', 'midnight_bloom', 'moment:midnight_bloom');
end;
$fn$;

create or replace function public.claim_midnight_bloom()
returns boolean language sql security definer set search_path = public as $fn$
  select public.claim_midnight_bloom_at(now())
$fn$;

-- Drop a birthday candle: accepted followers only, once per friend per year,
-- only while it is the owner's birthday in their own timezone.
create or replace function public.drop_birthday_candle(p_owner uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_owner public.profiles%rowtype;
  v_tz text;
  v_today date;
  v_year integer;
  v_count integer;
  v_actor text;
  v_n integer := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  if p_owner = v_me then
    return jsonb_build_object('ok', false, 'error', 'self', 'message', 'Friends drop candles on your cake — not you.');
  end if;
  select * into v_owner from public.profiles where id = p_owner;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That profile is not available.');
  end if;
  if public.is_blocked_pair(v_me, p_owner) then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'message', 'That profile is not available.');
  end if;
  if not public.is_following(v_me, p_owner) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', 'Only accepted followers can drop a birthday candle.');
  end if;

  v_tz := coalesce(nullif(v_owner.timezone, ''), 'UTC');
  v_today := public.local_day(now(), v_tz);
  v_year := extract(year from v_today)::integer;
  if not public.is_birthday_local(now(), v_owner.birthday_month, v_owner.birthday_day, v_tz) then
    return jsonb_build_object('ok', false, 'error', 'not_birthday', 'message', 'It is not their birthday today.');
  end if;

  insert into public.birthday_candles (owner_id, giver_id, year) values (p_owner, v_me, v_year)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'already', 'message', 'You already dropped a candle this year.');
  end if;

  select count(*) into v_count from public.birthday_candles where owner_id = p_owner and year = v_year;
  select coalesce(nullif(display_name, ''), username) into v_actor from public.profiles where id = v_me;
  insert into public.notifications (user_id, actor_id, type, body)
  values (p_owner, v_me, 'candle', left(coalesce(v_actor, 'A friend') || ' dropped a birthday candle on your garden.', 240));

  return jsonb_build_object('ok', true, 'candles', v_count, 'message', 'A candle is glowing on the birthday cake.');
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 6. Butterfly messenger
-- ----------------------------------------------------------------------------
-- Send a standalone note (text only, ≤ 200 chars, 30/day per sender in their
-- local day) to a friend (accepted follow in either direction, never blocked).
create or replace function public.send_butterfly_note(p_recipient uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_body text;
  v_tz text;
  v_day date;
  v_sent integer;
  v_note public.butterfly_notes%rowtype;
  v_actor text;
  v_recipient public.profiles%rowtype;
  c_limit constant integer := 30;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  if p_recipient is null then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That friend is not available.');
  end if;
  if p_recipient = v_me then
    return jsonb_build_object('ok', false, 'error', 'self', 'message', 'You cannot send a butterfly note to yourself.');
  end if;
  select * into v_recipient from public.profiles where id = p_recipient;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That friend is not available.');
  end if;
  if public.is_blocked_pair(v_me, p_recipient) then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'message', 'That friend is not available.');
  end if;
  if not (public.is_following(v_me, p_recipient) or public.is_following(p_recipient, v_me)) then
    return jsonb_build_object('ok', false, 'error', 'not_friends', 'message', 'Butterfly notes are only for friends — follow each other first.');
  end if;

  v_body := btrim(coalesce(p_body, ''));
  if char_length(v_body) < 1 then
    return jsonb_build_object('ok', false, 'error', 'empty', 'message', 'Write a little note first.');
  end if;
  if char_length(v_body) > 200 then
    return jsonb_build_object('ok', false, 'error', 'too_long', 'message', 'Butterfly notes can be at most 200 characters.');
  end if;

  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = v_me;
  v_day := public.local_day(now(), v_tz);
  select count(*) into v_sent
    from public.butterfly_notes
   where sender_id = v_me and public.local_day(created_at, v_tz) = v_day;
  if v_sent >= c_limit then
    return jsonb_build_object('ok', false, 'error', 'limit', 'message', 'You have sent 30 butterfly notes today — the butterflies need rest. Try again tomorrow.', 'remaining', 0);
  end if;

  insert into public.butterfly_notes (sender_id, recipient_id, body)
  values (v_me, p_recipient, v_body)
  returning * into v_note;

  select coalesce(nullif(display_name, ''), username) into v_actor from public.profiles where id = v_me;
  insert into public.notifications (user_id, actor_id, type, note_id, body)
  values (p_recipient, v_me, 'note', v_note.id, left(coalesce(v_actor, 'A friend') || ' sent you a butterfly note: ' || v_body, 300));

  return jsonb_build_object('ok', true, 'id', v_note.id, 'remaining', greatest(0, c_limit - (v_sent + 1)), 'message', 'Your butterfly is on its way!');
end;
$fn$;

-- Recipient marks a note as read (idempotent).
create or replace function public.read_butterfly_note(p_note uuid)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_n integer := 0;
begin
  if auth.uid() is null or p_note is null then
    return false;
  end if;
  update public.butterfly_notes
     set read_at = coalesce(read_at, now())
   where id = p_note and recipient_id = auth.uid();
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 7. Close garden visibility
-- ----------------------------------------------------------------------------
-- A story is visible to its author; to accepted followers while < 24h old (or
-- forever once saved into a highlight). A 'close' story is only visible to
-- accepted followers who are on the author's Close garden list. Blocks win.
create or replace function public.can_view_story(p_story uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.stories s
    where s.id = p_story
      and not public.is_blocked_pair(auth.uid(), s.author_id)
      and (
        s.author_id = auth.uid()
        or (
          public.is_following(auth.uid(), s.author_id)
          and (s.expires_at > now() or exists (
            select 1 from public.highlight_items hi
            join public.story_highlights h on h.id = hi.highlight_id
            where hi.story_id = s.id and h.owner_id = s.author_id
          ))
          and (
            s.audience = 'followers'
            or (s.audience = 'close' and exists (
              select 1 from public.close_garden_friends cg
              where cg.owner_id = s.author_id and cg.friend_id = auth.uid()
            ))
          )
        )
      )
  );
$fn$;

-- ----------------------------------------------------------------------------
-- 8. Row level security
-- ----------------------------------------------------------------------------
alter table public.flower_species enable row level security;
alter table public.garden_pots enable row level security;
alter table public.garden_waterings enable row level security;
alter table public.garden_seed_claims enable row level security;
alter table public.birthday_candles enable row level security;
alter table public.close_garden_friends enable row level security;
alter table public.butterfly_notes enable row level security;

drop policy if exists flower_species_select on public.flower_species;
create policy flower_species_select on public.flower_species for select to authenticated using (true);

-- Gardens are visible to whoever can see the profile (public profiles, or
-- accepted followers for private accounts; blocks respected). Writes go
-- through the security-definer RPCs above only.
drop policy if exists garden_pots_select on public.garden_pots;
create policy garden_pots_select on public.garden_pots for select to authenticated
  using (public.can_view_profile_content(owner_id));

drop policy if exists garden_waterings_select on public.garden_waterings;
create policy garden_waterings_select on public.garden_waterings for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.garden_pots g
      where g.id = pot_id and public.can_view_profile_content(g.owner_id)
    )
  );

drop policy if exists garden_seed_claims_select_own on public.garden_seed_claims;
create policy garden_seed_claims_select_own on public.garden_seed_claims for select to authenticated
  using (user_id = auth.uid());

drop policy if exists birthday_candles_select on public.birthday_candles;
create policy birthday_candles_select on public.birthday_candles for select to authenticated
  using (public.can_view_profile_content(owner_id));

-- Close garden: you edit only your own list, and only accepted followers
-- (never blocked) can be on it.
drop policy if exists close_garden_friends_select_own on public.close_garden_friends;
create policy close_garden_friends_select_own on public.close_garden_friends for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists close_garden_friends_insert_own on public.close_garden_friends;
create policy close_garden_friends_insert_own on public.close_garden_friends for insert to authenticated
  with check (
    owner_id = auth.uid()
    and friend_id <> owner_id
    and public.is_following(friend_id, owner_id)
    and not public.is_blocked_pair(owner_id, friend_id)
  );

drop policy if exists close_garden_friends_delete_own on public.close_garden_friends;
create policy close_garden_friends_delete_own on public.close_garden_friends for delete to authenticated
  using (owner_id = auth.uid());

-- Notes: only the sender and the recipient can read a note. Inserts and
-- read_at updates happen through the RPCs above.
drop policy if exists butterfly_notes_select_party on public.butterfly_notes;
create policy butterfly_notes_select_party on public.butterfly_notes for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 9. Realtime
-- ----------------------------------------------------------------------------
do $rt$
declare
  t text;
begin
  foreach t in array array['garden_pots', 'birthday_candles', 'close_garden_friends', 'butterfly_notes'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $rt$;

alter table public.garden_pots replica identity full;
alter table public.birthday_candles replica identity full;
alter table public.close_garden_friends replica identity full;
alter table public.butterfly_notes replica identity full;

-- ----------------------------------------------------------------------------
-- 10. Privileges
-- ----------------------------------------------------------------------------
revoke all on public.flower_species, public.garden_pots, public.garden_waterings,
  public.garden_seed_claims, public.birthday_candles, public.close_garden_friends,
  public.butterfly_notes from anon, authenticated;

grant select on public.flower_species, public.garden_pots, public.garden_waterings,
  public.garden_seed_claims, public.birthday_candles, public.close_garden_friends,
  public.butterfly_notes to authenticated;

grant insert (owner_id, friend_id) on public.close_garden_friends to authenticated;
grant delete on public.close_garden_friends to authenticated;

-- Stories: audience joins the insertable columns.
revoke insert on public.stories from authenticated;
grant insert (id, author_id, kind, media_path, media_mime, caption, duration_ms, created_at, expires_at, audience)
  on public.stories to authenticated;

-- Functions: clients get the user-facing RPCs and read-only helpers. They
-- never get pot assignment, time-travel variants or the unlock granter.
revoke execute on function public.local_day(timestamptz, text) from public, anon;
revoke execute on function public.is_birthday_local(timestamptz, integer, integer, text) from public, anon;
revoke execute on function public.ensure_garden(uuid) from public, anon, authenticated;
revoke execute on function public.claim_early_seed_at(timestamptz) from public, anon, authenticated;
revoke execute on function public.claim_midnight_bloom_at(timestamptz) from public, anon, authenticated;

revoke execute on function public.get_garden(uuid) from public, anon;
revoke execute on function public.water_pot(uuid) from public, anon;
revoke execute on function public.claim_early_seed() from public, anon;
revoke execute on function public.claim_midnight_bloom() from public, anon;
revoke execute on function public.drop_birthday_candle(uuid) from public, anon;
revoke execute on function public.send_butterfly_note(uuid, text) from public, anon;
revoke execute on function public.read_butterfly_note(uuid) from public, anon;

grant execute on function public.local_day(timestamptz, text) to authenticated;
grant execute on function public.is_birthday_local(timestamptz, integer, integer, text) to authenticated;
grant execute on function public.get_garden(uuid) to authenticated;
grant execute on function public.water_pot(uuid) to authenticated;
grant execute on function public.claim_early_seed() to authenticated;
grant execute on function public.claim_midnight_bloom() to authenticated;
grant execute on function public.drop_birthday_candle(uuid) to authenticated;
grant execute on function public.send_butterfly_note(uuid, text) to authenticated;
grant execute on function public.read_butterfly_note(uuid) to authenticated;
