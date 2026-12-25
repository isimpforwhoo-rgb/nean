-- ============================================================================
-- NEAN — pass 7: faster pet growth (run after pass6.sql)
-- ============================================================================
-- Paste this whole file into Supabase → SQL Editor → Run.
-- It is idempotent: running it twice changes nothing the second time.
--
-- Pets now grow at 15 food (stage 1) and 30 food (stage 2), down from 60 / 180.
-- Keep this in sync with PET_FOOD_STEPS in js/pets.js.

-- 1. Stage thresholds.
create or replace function public.pet_stage(p_food integer)
returns integer language sql immutable set search_path = public as $fn$
  select case when coalesce(p_food, 0) >= 30 then 2 when coalesce(p_food, 0) >= 15 then 1 else 0 end
$fn$;

-- 2. Pet view: same as pass6, but "next_food" shows the new thresholds.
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
  v_next_food := case v_stage when 0 then 15 when 1 then 30 else null end;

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
