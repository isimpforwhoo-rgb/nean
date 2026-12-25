-- ============================================================================
-- NEAN 🦋 — pass 2 migration (run AFTER supabase/schema.sql)
-- Adds: stories (24h, followers-only), story highlights + archive,
--       pinned conversations, per-account appearance settings.
-- Safe to run more than once.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columns
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists settings jsonb not null default '{}'::jsonb;
grant update (settings) on public.profiles to authenticated;

alter table public.conversation_members add column if not exists pinned_at timestamptz;
grant update (pinned_at) on public.conversation_members to authenticated;

-- ----------------------------------------------------------------------------
-- 2. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  media_path text not null,
  media_mime text,
  caption text not null default '',
  duration_ms integer,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  constraint stories_kind_check check (kind in ('image', 'video')),
  constraint stories_caption_len check (char_length(caption) <= 300),
  constraint stories_duration_check check (duration_ms is null or (duration_ms > 0 and duration_ms <= 60000))
);
create index if not exists stories_author_created_idx on public.stories (author_id, created_at desc);
create index if not exists stories_expires_idx on public.stories (expires_at);

create table if not exists public.story_highlights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  cover_story_id uuid references public.stories(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint story_highlights_title_len check (char_length(title) between 1 and 40)
);
create index if not exists story_highlights_owner_idx on public.story_highlights (owner_id, created_at desc);

create table if not exists public.highlight_items (
  highlight_id uuid not null references public.story_highlights(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (highlight_id, story_id)
);

-- ----------------------------------------------------------------------------
-- 3. Visibility helpers (security definer → no RLS recursion)
-- ----------------------------------------------------------------------------
-- A story is visible to its author; to accepted followers while it is < 24h old;
-- and to accepted followers forever once it is saved into one of the author's highlights.
create or replace function public.can_view_story(p_story uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.stories s
    where s.id = p_story
      and not public.is_blocked_pair(auth.uid(), s.author_id)
      and (
        s.author_id = auth.uid()
        or (s.expires_at > now() and public.is_following(auth.uid(), s.author_id))
        or (
          public.is_following(auth.uid(), s.author_id)
          and exists (
            select 1 from public.highlight_items hi
            join public.story_highlights h on h.id = hi.highlight_id
            where hi.story_id = s.id and h.owner_id = s.author_id
          )
        )
      )
  );
$fn$;

create or replace function public.can_view_highlight(p_highlight uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.story_highlights h
    where h.id = p_highlight
      and not public.is_blocked_pair(auth.uid(), h.owner_id)
      and (h.owner_id = auth.uid() or public.is_following(auth.uid(), h.owner_id))
  );
$fn$;

create or replace function public.can_view_story_path(p_name text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.stories s
    where s.media_path = p_name and public.can_view_story(s.id)
  );
$fn$;

-- ----------------------------------------------------------------------------
-- 4. Row level security
-- ----------------------------------------------------------------------------
alter table public.stories enable row level security;
alter table public.story_highlights enable row level security;
alter table public.highlight_items enable row level security;

drop policy if exists stories_select on public.stories;
create policy stories_select on public.stories for select to authenticated
  using (public.can_view_story(id));

drop policy if exists stories_insert_own on public.stories;
create policy stories_insert_own on public.stories for insert to authenticated
  with check (author_id = auth.uid() and not is_demo);

drop policy if exists stories_delete_own on public.stories;
create policy stories_delete_own on public.stories for delete to authenticated
  using (author_id = auth.uid());

drop policy if exists story_highlights_select on public.story_highlights;
create policy story_highlights_select on public.story_highlights for select to authenticated
  using (public.can_view_highlight(id));

drop policy if exists story_highlights_insert_own on public.story_highlights;
create policy story_highlights_insert_own on public.story_highlights for insert to authenticated
  with check (owner_id = auth.uid());

drop policy if exists story_highlights_update_own on public.story_highlights;
create policy story_highlights_update_own on public.story_highlights for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists story_highlights_delete_own on public.story_highlights;
create policy story_highlights_delete_own on public.story_highlights for delete to authenticated
  using (owner_id = auth.uid());

drop policy if exists highlight_items_select on public.highlight_items;
create policy highlight_items_select on public.highlight_items for select to authenticated
  using (public.can_view_highlight(highlight_id));

drop policy if exists highlight_items_insert_own on public.highlight_items;
create policy highlight_items_insert_own on public.highlight_items for insert to authenticated
  with check (
    exists (select 1 from public.story_highlights h where h.id = highlight_id and h.owner_id = auth.uid())
    and exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid())
  );

drop policy if exists highlight_items_delete_own on public.highlight_items;
create policy highlight_items_delete_own on public.highlight_items for delete to authenticated
  using (exists (select 1 from public.story_highlights h where h.id = highlight_id and h.owner_id = auth.uid()));

-- ----------------------------------------------------------------------------
-- 5. Storage bucket for story media
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('stories', 'stories', false, 26214400,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'])
on conflict (id) do nothing;

drop policy if exists nean_stories_read on storage.objects;
create policy nean_stories_read on storage.objects for select to authenticated
  using (bucket_id = 'stories' and public.can_view_story_path(name));

drop policy if exists nean_stories_insert on storage.objects;
create policy nean_stories_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'stories' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists nean_stories_delete on storage.objects;
create policy nean_stories_delete on storage.objects for delete to authenticated
  using (bucket_id = 'stories' and (storage.foldername(name))[1] = auth.uid()::text);

-- ----------------------------------------------------------------------------
-- 6. Realtime
-- ----------------------------------------------------------------------------
do $rt$
declare
  t text;
begin
  foreach t in array array['stories', 'story_highlights', 'highlight_items'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $rt$;

alter table public.stories replica identity full;
alter table public.story_highlights replica identity full;
alter table public.highlight_items replica identity full;

-- ----------------------------------------------------------------------------
-- 7. Privileges
-- ----------------------------------------------------------------------------
revoke all on public.stories, public.story_highlights, public.highlight_items from anon, authenticated;
grant select on public.stories, public.story_highlights, public.highlight_items to authenticated;

grant insert (id, author_id, kind, media_path, media_mime, caption, duration_ms, created_at, expires_at)
  on public.stories to authenticated;
grant delete on public.stories to authenticated;

grant insert (id, owner_id, title, cover_story_id) on public.story_highlights to authenticated;
grant update (title, cover_story_id) on public.story_highlights to authenticated;
grant delete on public.story_highlights to authenticated;

grant insert (highlight_id, story_id) on public.highlight_items to authenticated;
grant delete on public.highlight_items to authenticated;

revoke execute on function public.can_view_story(uuid) from public, anon;
revoke execute on function public.can_view_highlight(uuid) from public, anon;
revoke execute on function public.can_view_story_path(text) from public, anon;
grant execute on function public.can_view_story(uuid) to authenticated;
grant execute on function public.can_view_highlight(uuid) to authenticated;
grant execute on function public.can_view_story_path(text) to authenticated;
