-- ============================================================================
-- NEAN — pass 6: pets & scrapbooks (roadmap Phase 4)
-- ============================================================================
-- Paste this whole file into Supabase → SQL Editor → Run (after pass5.sql).
-- It is idempotent: running it twice (or more) changes nothing the second time.
--
-- What it adds:
--   1. Chat pets (`pets`): personal, up to 2 per account, kinds cat / dog /
--      butterfly. Stages at 0 / 60 / 180 food:
--        kitten → bigger kitten → cat
--        puppy  → bigger puppy  → dog
--        caterpillar → cocoon → butterfly
--      Your messages (+1 each, cap 20/day) and your post likes (+1 each, cap
--      30/day) automatically feed your hungriest pet (triggers below). A
--      friend or DM partner can give one treat per pet per local day (+1 food)
--      and play with the pet. Hunger only changes the mood (cats and dogs get
--      hungry, then sleepy; nothing ever dies). Butterflies have no hunger.
--   2. Pet playdates: in a direct chat both people have ≥1 pet and the other
--      person is online (seen in the last 2 minutes) → `pet_playdate()` drops
--      a 🐾 message into the chat both can see. No cap.
--   3. Group scrapbooks (`scrapbook_items` + preset `scrapbook_stickers`):
--      one page per group chat. Photos flow in a grid; preset stickers and
--      freehand doodles sit on top, draggable (x / y / rotation / size saved)
--      and peelable (delete). Anyone in the group adds; you peel / move only
--      your own items, group admins can peel / move anyone's. Photos and
--      doodles live in the existing private `chat-media` bucket (its storage
--      rules already allow group members to write under the group folder).
--
-- Doodles are PNG files uploaded by the client; this file only stores their
-- metadata in `scrapbook_items`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Pets: tables
-- ----------------------------------------------------------------------------
create table if not exists public.pets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  food integer not null default 0,
  adopted_at timestamptz not null default now(),
  last_fed_at timestamptz not null default now(),
  constraint pets_kind_check check (kind in ('cat', 'dog', 'butterfly')),
  constraint pets_food_check check (food >= 0)
);
create index if not exists pets_owner_idx on public.pets (owner_id, adopted_at, id);

-- Per-day food earned from your own activity (messages / post likes).
create table if not exists public.pet_food_days (
  user_id uuid not null references public.profiles(id) on delete cascade,
  source text not null,
  food_day date not null,
  amount integer not null default 0,
  constraint pet_food_days_source_check check (source in ('message', 'like')),
  constraint pet_food_days_amount_check check (amount between 0 and 1000),
  primary key (user_id, source, food_day)
);

-- One treat per giver per pet per local day.
create table if not exists public.pet_treats (
  pet_id uuid not null references public.pets(id) on delete cascade,
  giver_id uuid not null references public.profiles(id) on delete cascade,
  treat_day date not null,
  created_at timestamptz not null default now(),
  primary key (pet_id, giver_id, treat_day)
);
create index if not exists pet_treats_giver_idx on public.pet_treats (giver_id, treat_day);

-- ----------------------------------------------------------------------------
-- 2. Scrapbooks: tables + preset stickers
-- ----------------------------------------------------------------------------
create table if not exists public.scrapbook_stickers (
  key text primary key,
  name text not null,
  sort integer not null default 0
);

insert into public.scrapbook_stickers (key, name, sort) values
  ('heart',     'Heart',     1),
  ('star',      'Star',      2),
  ('flower',    'Flower',    3),
  ('butterfly', 'Butterfly', 4),
  ('paw',       'Paw print', 5),
  ('moon',      'Moon',      6),
  ('mushroom',  'Mushroom',  7),
  ('rainbow',   'Rainbow',   8)
on conflict (key) do nothing;

create table if not exists public.scrapbook_items (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  position integer not null default 0,
  media_path text,
  sticker_key text references public.scrapbook_stickers(key) on delete set null,
  x real not null default 50,
  y real not null default 50,
  rotation real not null default 0,
  size real not null default 1,
  created_at timestamptz not null default now(),
  constraint scrapbook_items_kind_check check (kind in ('photo', 'sticker', 'doodle')),
  constraint scrapbook_items_x_check check (x >= 0 and x <= 100),
  constraint scrapbook_items_y_check check (y >= 0 and y <= 100),
  constraint scrapbook_items_size_check check (size > 0.2 and size <= 4),
  constraint scrapbook_items_shape_check check (
    (kind = 'sticker' and sticker_key is not null and media_path is null)
    or (kind in ('photo', 'doodle') and media_path is not null and sticker_key is null)
  )
);
create index if not exists scrapbook_items_conv_idx on public.scrapbook_items (conversation_id, created_at, id);

-- ----------------------------------------------------------------------------
-- 3. Pet helpers
-- ----------------------------------------------------------------------------
create or replace function public.pet_stage(p_food integer)
returns integer language sql immutable set search_path = public as $fn$
  select case when coalesce(p_food, 0) >= 180 then 2 when coalesce(p_food, 0) >= 60 then 1 else 0 end
$fn$;

-- Can p_viewer see / treat / play with p_owner's pets? Friends (accepted
-- follow either way) or people who share a direct chat, never blocked pairs.
create or replace function public.pet_can_visit(p_owner uuid, p_viewer uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select p_owner is not null and p_viewer is not null and p_owner <> p_viewer
    and not public.is_blocked_pair(p_owner, p_viewer)
    and (
      public.is_following(p_viewer, p_owner)
      or public.is_following(p_owner, p_viewer)
      or exists (
        select 1
        from public.conversations c
        join public.conversation_members a on a.conversation_id = c.id and a.user_id = p_owner
        join public.conversation_members b on b.conversation_id = c.id and b.user_id = p_viewer
        where c.kind = 'direct'
      )
    )
$fn$;

-- Hard cap: at most 2 pets per account (defence in depth beside adopt_pet()).
create or replace function public.pets_enforce_cap()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  perform 1 from public.profiles where id = NEW.owner_id for update;
  if (select count(*) from public.pets where owner_id = NEW.owner_id) >= 2 then
    raise exception 'You can adopt at most 2 pets' using errcode = 'P0001';
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists pets_cap_trg on public.pets;
create trigger pets_cap_trg
  before insert on public.pets
  for each row execute function public.pets_enforce_cap();

-- Feed p_user's hungriest pet once (lowest food; oldest adopted wins ties) as
-- long as today's cap for that source has not been reached. p_ts lets tests
-- travel between local days; it is not client-callable.
create or replace function public.pet_feed(p_user uuid, p_source text, p_cap integer, p_ts timestamptz)
returns boolean language plpgsql security definer set search_path = public as $fn$
declare
  v_ts timestamptz := coalesce(p_ts, now());
  v_tz text;
  v_day date;
  v_amt integer;
  v_pet public.pets%rowtype;
begin
  if p_user is null or p_source is null then
    return false;
  end if;
  if not exists (select 1 from public.pets where owner_id = p_user) then
    return false;
  end if;
  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = p_user;
  v_day := public.local_day(v_ts, v_tz);

  insert into public.pet_food_days (user_id, source, food_day, amount)
  values (p_user, p_source, v_day, 0)
  on conflict (user_id, source, food_day) do nothing;

  select amount into v_amt
    from public.pet_food_days
   where user_id = p_user and source = p_source and food_day = v_day
   for update;
  if coalesce(v_amt, 0) >= coalesce(p_cap, 0) then
    return false;
  end if;

  update public.pet_food_days
     set amount = amount + 1
   where user_id = p_user and source = p_source and food_day = v_day;

  select * into v_pet
    from public.pets
   where owner_id = p_user
   order by food asc, adopted_at asc, id asc
   limit 1
   for update;
  if not found then
    return false;
  end if;
  update public.pets
     set food = food + 1, last_fed_at = v_ts
   where id = v_pet.id;
  return true;
end;
$fn$;

-- A pet as the panel shows it. Stage + mood are computed from food and the
-- time since the last meal; butterflies never get hungry or sleepy.
create or replace function public.pet_view(p_pet public.pets, p_me uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $fn$
declare
  v_owner public.profiles%rowtype;
  v_now timestamptz := now();
  v_hours numeric;
  v_stage integer;
  v_mood text;
  v_hunger integer;
  v_has_hunger boolean := (p_pet.kind <> 'butterfly');
  v_owner_tz text;
  v_giver_tz text;
  v_day date;
  v_is_mine boolean := (p_me is not null and p_me = p_pet.owner_id);
  v_treated boolean := false;
  v_party boolean := false;
  v_stage_name text;
  v_next_food integer;
begin
  select * into v_owner from public.profiles where id = p_pet.owner_id;
  v_stage := public.pet_stage(p_pet.food);
  v_hours := extract(epoch from (v_now - coalesce(p_pet.last_fed_at, p_pet.adopted_at, v_now))) / 3600.0;

  if not v_has_hunger then
    v_hunger := null;
    v_mood := case when v_hours < 24 then 'playful' else 'content' end;
  else
    if v_hours < 6 then
      v_mood := 'playful'; v_hunger := 0;
    elsif v_hours < 24 then
      v_mood := 'content'; v_hunger := 0;
    elsif v_hours < 48 then
      v_mood := 'hungry'; v_hunger := 1;
    else
      v_mood := 'sleepy'; v_hunger := 2;
    end if;
  end if;

  v_stage_name := case p_pet.kind
    when 'cat' then case v_stage when 0 then 'Kitten' when 1 then 'Bigger kitten' else 'Cat' end
    when 'dog' then case v_stage when 0 then 'Puppy' when 1 then 'Bigger puppy' else 'Dog' end
    else case v_stage when 0 then 'Caterpillar' when 1 then 'Cocoon' else 'Butterfly' end
  end;
  v_next_food := case v_stage when 0 then 60 when 1 then 180 else null end;

  v_owner_tz := coalesce(nullif(v_owner.timezone, ''), 'UTC');
  if p_me is not null then
    select coalesce(nullif(timezone, ''), 'UTC') into v_giver_tz from public.profiles where id = p_me;
    v_day := public.local_day(v_now, v_giver_tz);
    v_treated := exists (
      select 1 from public.pet_treats t
       where t.pet_id = p_pet.id and t.giver_id = p_me and t.treat_day = v_day
    );
  end if;
  v_party := public.is_birthday_local(v_now, v_owner.birthday_month, v_owner.birthday_day, v_owner_tz);

  return jsonb_build_object(
    'id', p_pet.id,
    'owner_id', p_pet.owner_id,
    'owner_name', coalesce(nullif(v_owner.display_name, ''), v_owner.username, 'Friend'),
    'owner_username', v_owner.username,
    'kind', p_pet.kind,
    'food', p_pet.food,
    'stage', v_stage,
    'stage_name', v_stage_name,
    'next_food', v_next_food,
    'mood', v_mood,
    'hunger', v_hunger,
    'has_hunger', v_has_hunger,
    'is_mine', v_is_mine,
    'can_play', true,
    'can_treat', (not v_is_mine and not v_treated and public.pet_can_visit(p_pet.owner_id, p_me)),
    'treated_today', v_treated,
    'party_hat', v_party,
    'adopted_at', p_pet.adopted_at,
    'last_fed_at', p_pet.last_fed_at
  );
end;
$fn$;

-- Feed triggers: messages you send (+1, max 20 per local day) and posts you
-- like (+1, max 30 per local day) automatically feed your hungriest pet.
create or replace function public.pets_feed_from_message()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if NEW.is_demo then
    return NEW;
  end if;
  perform public.pet_feed(NEW.sender_id, 'message', 20, now());
  return NEW;
end;
$fn$;

drop trigger if exists messages_feed_pet_trg on public.messages;
create trigger messages_feed_pet_trg
  after insert on public.messages
  for each row execute function public.pets_feed_from_message();

create or replace function public.pets_feed_from_like()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if NEW.is_demo then
    return NEW;
  end if;
  perform public.pet_feed(NEW.user_id, 'like', 30, now());
  return NEW;
end;
$fn$;

drop trigger if exists post_likes_feed_pet_trg on public.post_likes;
create trigger post_likes_feed_pet_trg
  after insert on public.post_likes
  for each row execute function public.pets_feed_from_like();

-- ----------------------------------------------------------------------------
-- 4. Pet RPCs
-- ----------------------------------------------------------------------------
-- Everything the DM pet dock + panel needs: pets on both sides (or just mine
-- in a group), stages, moods, treat flags, daily food counters, playdate
-- eligibility.
create or replace function public.get_pet_panel(p_conversation uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_conv public.conversations%rowtype;
  v_pets jsonb;
  v_my_count integer := 0;
  v_other uuid;
  v_other_profile public.profiles%rowtype;
  v_other_online boolean := false;
  v_can_playdate boolean := false;
  v_tz text;
  v_day date;
  v_msgs integer := 0;
  v_likes integer := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_conv from public.conversations where id = p_conversation;
  if not found or not public.is_conversation_member(p_conversation) then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That chat is not available.');
  end if;

  if v_conv.kind = 'direct' then
    select cm.user_id into v_other
      from public.conversation_members cm
     where cm.conversation_id = p_conversation and cm.user_id <> v_me
     limit 1;
    select coalesce(jsonb_agg(public.pet_view(p, v_me) order by (p.owner_id = v_me) desc, p.adopted_at asc, p.id asc), '[]'::jsonb)
      into v_pets
      from public.pets p
     where p.owner_id = v_me
        or (
          p.owner_id in (select cm.user_id from public.conversation_members cm where cm.conversation_id = p_conversation)
          and not public.is_blocked_pair(p.owner_id, v_me)
        );
  else
    select coalesce(jsonb_agg(public.pet_view(p, v_me) order by p.adopted_at asc, p.id asc), '[]'::jsonb)
      into v_pets
      from public.pets p
     where p.owner_id = v_me;
  end if;

  select count(*) into v_my_count from public.pets where owner_id = v_me;

  if v_conv.kind = 'direct' and v_other is not null then
    select * into v_other_profile from public.profiles where id = v_other;
    v_other_online := v_other_profile.last_seen_at is not null
      and v_other_profile.last_seen_at >= now() - interval '2 minutes'
      and not public.is_blocked_pair(v_me, v_other);
    v_can_playdate := v_other_online
      and exists (select 1 from public.pets where owner_id = v_me)
      and exists (select 1 from public.pets where owner_id = v_other);
  end if;

  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = v_me;
  v_day := public.local_day(now(), v_tz);
  select coalesce(max(amount), 0) into v_msgs
    from public.pet_food_days
   where user_id = v_me and source = 'message' and food_day = v_day;
  select coalesce(max(amount), 0) into v_likes
    from public.pet_food_days
   where user_id = v_me and source = 'like' and food_day = v_day;

  return jsonb_build_object(
    'ok', true,
    'conversation_id', p_conversation,
    'kind', v_conv.kind,
    'pets', v_pets,
    'my_pet_count', v_my_count,
    'can_adopt', (v_my_count < 2),
    'other_id', v_other,
    'other_online', v_other_online,
    'can_playdate', v_can_playdate,
    'food_today', jsonb_build_object(
      'messages', v_msgs, 'message_cap', 20,
      'likes', v_likes, 'like_cap', 30
    )
  );
end;
$fn$;

create or replace function public.adopt_pet(p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_count integer;
  v_pet public.pets%rowtype;
  v_stage_name text;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  if v_kind not in ('cat', 'dog', 'butterfly') then
    return jsonb_build_object('ok', false, 'error', 'bad_kind', 'message', 'Pick a cat, a dog or a butterfly.');
  end if;
  select count(*) into v_count from public.pets where owner_id = v_me;
  if v_count >= 2 then
    return jsonb_build_object('ok', false, 'error', 'limit', 'message', 'You can adopt up to 2 pets.');
  end if;
  insert into public.pets (owner_id, kind) values (v_me, v_kind) returning * into v_pet;
  v_stage_name := case v_kind when 'cat' then 'Kitten' when 'dog' then 'Puppy' else 'Caterpillar' end;
  return jsonb_build_object(
    'ok', true,
    'id', v_pet.id,
    'pet', public.pet_view(v_pet, v_me),
    'message', 'You adopted a ' || v_stage_name || '!'
  );
end;
$fn$;

-- Give one treat (+1 food) to a friend's / DM partner's pet, once per local day.
create or replace function public.treat_pet(p_pet uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_pet public.pets%rowtype;
  v_tz text;
  v_day date;
  v_n integer := 0;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_pet from public.pets where id = p_pet for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That pet is not available.');
  end if;
  if v_pet.owner_id = v_me then
    return jsonb_build_object('ok', false, 'error', 'self', 'message', 'Treats are for friends'' pets.');
  end if;
  if public.is_blocked_pair(v_me, v_pet.owner_id) then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'message', 'That pet is not available.');
  end if;
  if not public.pet_can_visit(v_pet.owner_id, v_me) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', 'You can only treat pets of friends or people you chat with.');
  end if;
  select coalesce(nullif(timezone, ''), 'UTC') into v_tz from public.profiles where id = v_me;
  v_day := public.local_day(now(), v_tz);
  insert into public.pet_treats (pet_id, giver_id, treat_day)
  values (p_pet, v_me, v_day)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'already_treated', 'message', 'You already gave this pet a treat today.');
  end if;
  update public.pets set food = food + 1, last_fed_at = now() where id = p_pet returning * into v_pet;
  return jsonb_build_object(
    'ok', true,
    'pet_id', v_pet.id,
    'food', v_pet.food,
    'pet', public.pet_view(v_pet, v_me),
    'message', 'Treat shared — +1 food!'
  );
end;
$fn$;

-- Pet playdate: in a direct chat where both people have at least one pet and
-- the other person is online, leave a 🐾 message both can see. No cap.
create or replace function public.pet_playdate(p_conversation uuid)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_conv public.conversations%rowtype;
  v_other uuid;
  v_other_profile public.profiles%rowtype;
  v_my_pets integer := 0;
  v_other_pets integer := 0;
  v_me_name text;
  v_other_name text;
  v_body text;
  v_msg public.messages%rowtype;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'not_signed_in', 'message', 'Sign in first.');
  end if;
  select * into v_conv from public.conversations where id = p_conversation;
  if not found or not public.is_conversation_member(p_conversation) then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That chat is not available.');
  end if;
  if v_conv.kind <> 'direct' then
    return jsonb_build_object('ok', false, 'error', 'not_direct', 'message', 'Playdates happen in direct chats.');
  end if;
  select cm.user_id into v_other
    from public.conversation_members cm
   where cm.conversation_id = p_conversation and cm.user_id <> v_me
   limit 1;
  if v_other is null then
    return jsonb_build_object('ok', false, 'error', 'not_found', 'message', 'That chat is not available.');
  end if;
  if public.is_blocked_pair(v_me, v_other) then
    return jsonb_build_object('ok', false, 'error', 'blocked', 'message', 'That chat is not available.');
  end if;
  select count(*) into v_my_pets from public.pets where owner_id = v_me;
  select count(*) into v_other_pets from public.pets where owner_id = v_other;
  if v_my_pets < 1 or v_other_pets < 1 then
    return jsonb_build_object('ok', false, 'error', 'no_pets', 'message', 'Both of you need a pet for a playdate.');
  end if;
  select * into v_other_profile from public.profiles where id = v_other;
  if v_other_profile.last_seen_at is null or v_other_profile.last_seen_at < now() - interval '2 minutes' then
    return jsonb_build_object('ok', false, 'error', 'not_online', 'message', 'They need to be online for a playdate.');
  end if;
  select coalesce(nullif(display_name, ''), username, 'Someone') into v_me_name from public.profiles where id = v_me;
  v_other_name := coalesce(nullif(v_other_profile.display_name, ''), v_other_profile.username, 'Friend');
  v_body := left('🐾 Pet playdate! ' || coalesce(v_me_name, 'Someone') || '''s pets and ' || coalesce(v_other_name, 'Friend') || '''s pets played together.', 300);
  insert into public.messages (conversation_id, sender_id, kind, body)
  values (p_conversation, v_me, 'text', v_body)
  returning * into v_msg;
  return jsonb_build_object(
    'ok', true,
    'message_id', v_msg.id,
    'conversation_id', p_conversation,
    'sender_id', v_me,
    'body', v_msg.body,
    'created_at', v_msg.created_at,
    'message', v_msg.body
  );
end;
$fn$;

-- ----------------------------------------------------------------------------
-- 5. Row level security
-- ----------------------------------------------------------------------------
alter table public.pets enable row level security;
alter table public.pet_food_days enable row level security;
alter table public.pet_treats enable row level security;
alter table public.scrapbook_stickers enable row level security;
alter table public.scrapbook_items enable row level security;

-- Pets are readable by their owner and by friends / DM partners (blocks win).
drop policy if exists pets_select on public.pets;
create policy pets_select on public.pets for select to authenticated
  using (owner_id = auth.uid() or public.pet_can_visit(owner_id, auth.uid()));

drop policy if exists pet_food_days_select_own on public.pet_food_days;
create policy pet_food_days_select_own on public.pet_food_days for select to authenticated
  using (user_id = auth.uid());

drop policy if exists pet_treats_select on public.pet_treats;
create policy pet_treats_select on public.pet_treats for select to authenticated
  using (
    giver_id = auth.uid()
    or exists (select 1 from public.pets p where p.id = pet_treats.pet_id and p.owner_id = auth.uid())
  );

drop policy if exists scrapbook_stickers_select on public.scrapbook_stickers;
create policy scrapbook_stickers_select on public.scrapbook_stickers for select to authenticated
  using (true);

-- One scrapbook per group: members read; members add as themselves; the
-- author or a group admin can move (update) or peel (delete) an item.
drop policy if exists scrapbook_items_select on public.scrapbook_items;
create policy scrapbook_items_select on public.scrapbook_items for select to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists scrapbook_items_insert on public.scrapbook_items;
create policy scrapbook_items_insert on public.scrapbook_items for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.is_conversation_member(conversation_id)
    and exists (
      select 1 from public.conversations c
       where c.id = scrapbook_items.conversation_id and c.kind = 'group'
    )
    and not exists (
      select 1 from public.conversation_members cm
       where cm.conversation_id = scrapbook_items.conversation_id
         and cm.user_id <> auth.uid()
         and public.is_blocked_pair(auth.uid(), cm.user_id)
    )
  );

drop policy if exists scrapbook_items_update on public.scrapbook_items;
create policy scrapbook_items_update on public.scrapbook_items for update to authenticated
  using (
    public.is_conversation_member(conversation_id)
    and (
      author_id = auth.uid()
      or exists (
        select 1 from public.conversation_members cm
         where cm.conversation_id = scrapbook_items.conversation_id
           and cm.user_id = auth.uid() and cm.role = 'admin'
      )
    )
  )
  with check (
    public.is_conversation_member(conversation_id)
    and (
      author_id = auth.uid()
      or exists (
        select 1 from public.conversation_members cm
         where cm.conversation_id = scrapbook_items.conversation_id
           and cm.user_id = auth.uid() and cm.role = 'admin'
      )
    )
  );

drop policy if exists scrapbook_items_delete on public.scrapbook_items;
create policy scrapbook_items_delete on public.scrapbook_items for delete to authenticated
  using (
    public.is_conversation_member(conversation_id)
    and (
      author_id = auth.uid()
      or exists (
        select 1 from public.conversation_members cm
         where cm.conversation_id = scrapbook_items.conversation_id
           and cm.user_id = auth.uid() and cm.role = 'admin'
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 6. Realtime publication
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['pets', 'pet_treats', 'scrapbook_items', 'scrapbook_stickers'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

alter table public.pets replica identity full;
alter table public.pet_treats replica identity full;
alter table public.scrapbook_items replica identity full;

-- ----------------------------------------------------------------------------
-- 7. Privileges
-- ----------------------------------------------------------------------------
-- Pets: read-only for clients (RLS); all writes go through the RPCs and the
-- food triggers above.
revoke all on public.pets, public.pet_food_days, public.pet_treats from public, anon, authenticated;
grant select on public.pets, public.pet_food_days, public.pet_treats to authenticated;

-- Scrapbooks: preset stickers are read-only; members add / move / peel items.
revoke all on public.scrapbook_stickers, public.scrapbook_items from public, anon, authenticated;
grant select on public.scrapbook_stickers, public.scrapbook_items to authenticated;
grant insert (id, conversation_id, author_id, kind, position, media_path, sticker_key, x, y, rotation, size)
  on public.scrapbook_items to authenticated;
grant update (x, y, rotation, size) on public.scrapbook_items to authenticated;
grant delete on public.scrapbook_items to authenticated;

-- Function privileges: policies call pet_can_visit as the signed-in user.
revoke execute on function public.pet_stage(integer) from public, anon;
revoke execute on function public.pet_can_visit(uuid, uuid) from public, anon;
revoke execute on function public.pets_enforce_cap() from public, anon, authenticated;
revoke execute on function public.pet_feed(uuid, text, integer, timestamptz) from public, anon, authenticated;
revoke execute on function public.pet_view(public.pets, uuid) from public, anon, authenticated;
revoke execute on function public.pets_feed_from_message() from public, anon, authenticated;
revoke execute on function public.pets_feed_from_like() from public, anon, authenticated;

revoke execute on function public.get_pet_panel(uuid) from public, anon;
revoke execute on function public.adopt_pet(text) from public, anon;
revoke execute on function public.treat_pet(uuid) from public, anon;
revoke execute on function public.pet_playdate(uuid) from public, anon;

grant execute on function public.pet_stage(integer) to authenticated;
grant execute on function public.pet_can_visit(uuid, uuid) to authenticated;
grant execute on function public.get_pet_panel(uuid) to authenticated;
grant execute on function public.adopt_pet(text) to authenticated;
grant execute on function public.treat_pet(uuid) to authenticated;
grant execute on function public.pet_playdate(uuid) to authenticated;
