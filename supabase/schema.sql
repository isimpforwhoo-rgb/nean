-- ============================================================================
-- Papillon 🦋 — Supabase schema, security rules, storage & realtime setup
-- ----------------------------------------------------------------------------
-- Run this entire file once in the Supabase SQL Editor (or `supabase db push`).
-- It is safe to re-run: tables, indexes, functions, triggers and policies are
-- created idempotently.
--
-- Security model (summary):
--   * Every table has Row Level Security enabled.
--   * Private-account content is only readable by the owner and accepted followers.
--   * Blocked users cannot see each other's profile, posts, or message each other.
--   * Conversations (and their messages / media / reactions) are only readable
--     by conversation members.
--   * Users can only insert/update/delete their own content. Counters and
--     notification fan-out are maintained by SECURITY DEFINER triggers, and
--     column-level privileges stop clients from writing counter columns.
--   * Storage buckets "posts" and "chat-media" are private; object policies
--     mirror the table policies. "avatars" is public-read, owner-write.
-- ============================================================================

-- gen_random_uuid() is built in on PostgreSQL 13+ (Supabase runs 15+).

-- ============================================================================
-- 1. TABLES
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  username text not null unique,
  display_name text not null default '',
  bio text not null default '',
  avatar_url text,
  is_private boolean not null default false,
  is_demo boolean not null default false,
  demo_seeded boolean not null default false,
  last_seen_at timestamptz,
  followers_count integer not null default 0,
  following_count integer not null default 0,
  posts_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username = lower(username) and username ~ '^[a-z0-9_.]{3,24}$'),
  constraint profiles_display_name_len check (char_length(display_name) <= 60),
  constraint profiles_bio_len check (char_length(bio) <= 200)
);

create table if not exists public.follows (
  follower_id uuid not null,
  following_id uuid not null,
  status text not null default 'accepted',
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_not_self check (follower_id <> following_id),
  constraint follows_status_check check (status in ('pending', 'accepted')),
  constraint follows_follower_fkey foreign key (follower_id) references public.profiles(id) on delete cascade,
  constraint follows_following_fkey foreign key (following_id) references public.profiles(id) on delete cascade
);

create table if not exists public.blocks (
  blocker_id uuid not null,
  blocked_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id),
  constraint blocks_blocker_fkey foreign key (blocker_id) references public.profiles(id) on delete cascade,
  constraint blocks_blocked_fkey foreign key (blocked_id) references public.profiles(id) on delete cascade
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null,
  caption text not null default '',
  is_demo boolean not null default false,
  likes_count integer not null default 0,
  comments_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint posts_caption_len check (char_length(caption) <= 2200),
  constraint posts_author_fkey foreign key (author_id) references public.profiles(id) on delete cascade
);

create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  position integer not null default 0,
  kind text not null,
  storage_path text,
  external_url text,
  filter text not null default 'none',
  width integer,
  height integer,
  duration_ms integer,
  created_at timestamptz not null default now(),
  constraint post_media_kind_check check (kind in ('image', 'video')),
  constraint post_media_post_fkey foreign key (post_id) references public.posts(id) on delete cascade
);

create table if not exists public.post_likes (
  post_id uuid not null,
  user_id uuid not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id),
  constraint post_likes_post_fkey foreign key (post_id) references public.posts(id) on delete cascade,
  constraint post_likes_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null,
  author_id uuid not null,
  parent_id uuid,
  body text not null,
  is_demo boolean not null default false,
  likes_count integer not null default 0,
  replies_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint comments_body_len check (char_length(body) between 1 and 1000),
  constraint comments_post_fkey foreign key (post_id) references public.posts(id) on delete cascade,
  constraint comments_author_fkey foreign key (author_id) references public.profiles(id) on delete cascade,
  constraint comments_parent_fkey foreign key (parent_id) references public.comments(id) on delete cascade
);

create table if not exists public.comment_likes (
  comment_id uuid not null,
  user_id uuid not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id),
  constraint comment_likes_comment_fkey foreign key (comment_id) references public.comments(id) on delete cascade,
  constraint comment_likes_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.saved_posts (
  user_id uuid not null,
  post_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id),
  constraint saved_posts_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade,
  constraint saved_posts_post_fkey foreign key (post_id) references public.posts(id) on delete cascade
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct',
  title text,
  created_by uuid,
  is_demo boolean not null default false,
  last_message_at timestamptz,
  last_message_preview text,
  last_message_sender_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_kind_check check (kind in ('direct', 'group')),
  constraint conversations_title_len check (title is null or char_length(title) <= 80),
  constraint conversations_created_by_fkey foreign key (created_by) references public.profiles(id) on delete set null
);

create table if not exists public.conversation_members (
  conversation_id uuid not null,
  user_id uuid not null,
  role text not null default 'member',
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id),
  constraint conversation_members_role_check check (role in ('admin', 'member')),
  constraint conversation_members_conversation_fkey foreign key (conversation_id) references public.conversations(id) on delete cascade,
  constraint conversation_members_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  sender_id uuid not null,
  kind text not null default 'text',
  body text not null default '',
  media_path text,
  media_url text,
  media_mime text,
  duration_ms integer,
  waveform jsonb,
  shared_post_id uuid,
  reply_to_id uuid,
  is_demo boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz,
  deleted_at timestamptz,
  constraint messages_kind_check check (kind in ('text', 'image', 'video', 'voice', 'post')),
  constraint messages_body_len check (char_length(body) <= 4000),
  constraint messages_conversation_fkey foreign key (conversation_id) references public.conversations(id) on delete cascade,
  constraint messages_sender_fkey foreign key (sender_id) references public.profiles(id) on delete cascade,
  constraint messages_shared_post_fkey foreign key (shared_post_id) references public.posts(id) on delete set null,
  constraint messages_reply_fkey foreign key (reply_to_id) references public.messages(id) on delete set null
);

create table if not exists public.message_reactions (
  message_id uuid not null,
  user_id uuid not null,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id),
  constraint message_reactions_emoji_len check (char_length(emoji) between 1 and 16),
  constraint message_reactions_message_fkey foreign key (message_id) references public.messages(id) on delete cascade,
  constraint message_reactions_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  actor_id uuid,
  type text not null,
  post_id uuid,
  comment_id uuid,
  message_id uuid,
  conversation_id uuid,
  body text not null default '',
  read boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  constraint notifications_type_check check (type in ('like', 'comment', 'reply', 'follow', 'follow_request', 'follow_accepted', 'message')),
  constraint notifications_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade,
  constraint notifications_actor_fkey foreign key (actor_id) references public.profiles(id) on delete cascade,
  constraint notifications_post_fkey foreign key (post_id) references public.posts(id) on delete cascade,
  constraint notifications_comment_fkey foreign key (comment_id) references public.comments(id) on delete cascade,
  constraint notifications_message_fkey foreign key (message_id) references public.messages(id) on delete cascade,
  constraint notifications_conversation_fkey foreign key (conversation_id) references public.conversations(id) on delete cascade
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_user_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null,
  target_type text not null,
  target_id uuid not null,
  reason text not null,
  details text not null default '',
  status text not null default 'open',
  created_at timestamptz not null default now(),
  constraint reports_target_type_check check (target_type in ('post', 'comment', 'message', 'user')),
  constraint reports_status_check check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  constraint reports_reporter_fkey foreign key (reporter_id) references public.profiles(id) on delete cascade
);

-- Foreign keys that depend on auth.users are added separately so the table
-- definitions above stay readable and re-runnable.
do $fk$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_auth_user_fkey') then
    alter table public.profiles
      add constraint profiles_auth_user_fkey foreign key (auth_user_id) references auth.users(id) on delete cascade;
  end if;
end $fk$;

-- ---------- indexes ----------
create index if not exists posts_author_created_idx on public.posts (author_id, created_at desc);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists post_media_post_idx on public.post_media (post_id, position);
create index if not exists post_likes_post_idx on public.post_likes (post_id);
create index if not exists comments_post_idx on public.comments (post_id, created_at);
create index if not exists comments_parent_idx on public.comments (parent_id);
create index if not exists comment_likes_comment_idx on public.comment_likes (comment_id);
create index if not exists saved_posts_user_idx on public.saved_posts (user_id, created_at desc);
create index if not exists follows_following_idx on public.follows (following_id);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id);
create index if not exists messages_conversation_created_idx on public.messages (conversation_id, created_at desc);
create index if not exists message_reactions_message_idx on public.message_reactions (message_id);
create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists reports_reporter_idx on public.reports (reporter_id);

-- ============================================================================
-- 2. ACCESS HELPERS + ROW LEVEL SECURITY
-- ============================================================================

-- These helpers are SECURITY DEFINER so policies can consult other tables
-- without recursive RLS checks. Every helper derives the caller from auth.uid().

create or replace function public.is_blocked_pair(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  );
$fn$;

create or replace function public.is_following(viewer uuid, target uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.follows
    where follower_id = viewer and following_id = target and status = 'accepted'
  );
$fn$;

-- Can the current user see posts / media of this profile?
create or replace function public.can_view_profile_content(author uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select case
    when auth.uid() is null or author is null then false
    when author = auth.uid() then true
    else exists (
      select 1 from public.profiles p
      where p.id = author
        and not public.is_blocked_pair(auth.uid(), p.id)
        and (
          not p.is_private
          or exists (
            select 1 from public.follows f
            where f.follower_id = auth.uid() and f.following_id = p.id and f.status = 'accepted'
          )
        )
    )
  end;
$fn$;

create or replace function public.can_view_post(p_post uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.posts p
    where p.id = p_post and public.can_view_profile_content(p.author_id)
  );
$fn$;

create or replace function public.can_view_comment(p_comment uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.comments c
    join public.posts p on p.id = c.post_id
    where c.id = p_comment and public.can_view_profile_content(p.author_id)
  );
$fn$;

create or replace function public.is_conversation_member(p_conversation uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation and m.user_id = auth.uid()
  );
$fn$;

create or replace function public.is_message_visible(p_message uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.messages m
    where m.id = p_message and public.is_conversation_member(m.conversation_id)
  );
$fn$;

-- Storage path helpers ------------------------------------------------------
-- posts bucket:      {userId}/{postId}/{file}
-- chat-media bucket: {conversationId}/{userId}/{file}

create or replace function public.can_view_post_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $fn$
declare pid uuid;
begin
  begin
    pid := split_part(p_name, '/', 2)::uuid;
  exception when others then
    return false;
  end;
  return public.can_view_post(pid);
end;
$fn$;

create or replace function public.owns_post_path(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $fn$
declare pid uuid;
begin
  begin
    pid := split_part(p_name, '/', 2)::uuid;
  exception when others then
    return false;
  end;
  return exists (
    select 1 from public.posts p
    where p.id = pid and p.author_id = auth.uid() and split_part(p_name, '/', 1) = auth.uid()::text
  );
end;
$fn$;

create or replace function public.is_chat_path_member(p_name text)
returns boolean language plpgsql stable security definer set search_path = public as $fn$
declare cid uuid;
begin
  begin
    cid := split_part(p_name, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.is_conversation_member(cid);
end;
$fn$;

-- ---------- enable RLS on everything ----------
alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.blocks enable row level security;
alter table public.posts enable row level security;
alter table public.post_media enable row level security;
alter table public.post_likes enable row level security;
alter table public.comments enable row level security;
alter table public.comment_likes enable row level security;
alter table public.saved_posts enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;
alter table public.notifications enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reports enable row level security;

-- ---------- profiles ----------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (auth.uid() is not null and (id = auth.uid() or not public.is_blocked_pair(auth.uid(), id)));

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (auth_user_id = auth.uid())
  with check (auth_user_id = auth.uid() and id = auth.uid() and is_demo = false);

-- ---------- follows ----------
drop policy if exists follows_select on public.follows;
create policy follows_select on public.follows for select to authenticated
  using (status = 'accepted' or follower_id = auth.uid() or following_id = auth.uid());

drop policy if exists follows_insert_own on public.follows;
create policy follows_insert_own on public.follows for insert to authenticated
  with check (
    follower_id = auth.uid()
    and follower_id <> following_id
    and not public.is_blocked_pair(follower_id, following_id)
    and status = case
      when (select p.is_private from public.profiles p where p.id = following_id) then 'pending'
      else 'accepted'
    end
  );

-- Only the person being followed can accept a pending request.
drop policy if exists follows_accept_request on public.follows;
create policy follows_accept_request on public.follows for update to authenticated
  using (following_id = auth.uid() and status = 'pending')
  with check (following_id = auth.uid() and status = 'accepted');

drop policy if exists follows_delete_own on public.follows;
create policy follows_delete_own on public.follows for delete to authenticated
  using (follower_id = auth.uid() or following_id = auth.uid());

-- ---------- blocks ----------
drop policy if exists blocks_select on public.blocks;
create policy blocks_select on public.blocks for select to authenticated
  using (blocker_id = auth.uid() or blocked_id = auth.uid());

drop policy if exists blocks_insert_own on public.blocks;
create policy blocks_insert_own on public.blocks for insert to authenticated
  with check (blocker_id = auth.uid() and blocker_id <> blocked_id);

drop policy if exists blocks_delete_own on public.blocks;
create policy blocks_delete_own on public.blocks for delete to authenticated
  using (blocker_id = auth.uid());

-- ---------- posts ----------
drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts for select to authenticated
  using (public.can_view_profile_content(author_id));

drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts for insert to authenticated
  with check (author_id = auth.uid());

drop policy if exists posts_update_own on public.posts;
create policy posts_update_own on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());

drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts for delete to authenticated
  using (author_id = auth.uid());

-- ---------- post_media ----------
drop policy if exists post_media_select on public.post_media;
create policy post_media_select on public.post_media for select to authenticated
  using (public.can_view_post(post_id));

drop policy if exists post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media for insert to authenticated
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

drop policy if exists post_media_update_own on public.post_media;
create policy post_media_update_own on public.post_media for update to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()))
  with check (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

drop policy if exists post_media_delete_own on public.post_media;
create policy post_media_delete_own on public.post_media for delete to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid()));

-- ---------- post_likes ----------
drop policy if exists post_likes_select on public.post_likes;
create policy post_likes_select on public.post_likes for select to authenticated
  using (public.can_view_post(post_id));

drop policy if exists post_likes_insert_own on public.post_likes;
create policy post_likes_insert_own on public.post_likes for insert to authenticated
  with check (user_id = auth.uid() and public.can_view_post(post_id));

drop policy if exists post_likes_delete_own on public.post_likes;
create policy post_likes_delete_own on public.post_likes for delete to authenticated
  using (user_id = auth.uid());

-- ---------- comments ----------
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments for select to authenticated
  using (public.can_view_post(post_id));

drop policy if exists comments_insert_own on public.comments;
create policy comments_insert_own on public.comments for insert to authenticated
  with check (author_id = auth.uid() and public.can_view_post(post_id));

drop policy if exists comments_update_own on public.comments;
create policy comments_update_own on public.comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());

drop policy if exists comments_delete_own on public.comments;
create policy comments_delete_own on public.comments for delete to authenticated
  using (author_id = auth.uid());

-- ---------- comment_likes ----------
drop policy if exists comment_likes_select on public.comment_likes;
create policy comment_likes_select on public.comment_likes for select to authenticated
  using (public.can_view_comment(comment_id));

drop policy if exists comment_likes_insert_own on public.comment_likes;
create policy comment_likes_insert_own on public.comment_likes for insert to authenticated
  with check (user_id = auth.uid() and public.can_view_comment(comment_id));

drop policy if exists comment_likes_delete_own on public.comment_likes;
create policy comment_likes_delete_own on public.comment_likes for delete to authenticated
  using (user_id = auth.uid());

-- ---------- saved_posts ----------
drop policy if exists saved_posts_select_own on public.saved_posts;
create policy saved_posts_select_own on public.saved_posts for select to authenticated
  using (user_id = auth.uid());

drop policy if exists saved_posts_insert_own on public.saved_posts;
create policy saved_posts_insert_own on public.saved_posts for insert to authenticated
  with check (user_id = auth.uid() and public.can_view_post(post_id));

drop policy if exists saved_posts_delete_own on public.saved_posts;
create policy saved_posts_delete_own on public.saved_posts for delete to authenticated
  using (user_id = auth.uid());

-- ---------- conversations (created through RPCs only) ----------
drop policy if exists conversations_select_member on public.conversations;
create policy conversations_select_member on public.conversations for select to authenticated
  using (public.is_conversation_member(id));

drop policy if exists conversations_update_group on public.conversations;
create policy conversations_update_group on public.conversations for update to authenticated
  using (kind = 'group' and public.is_conversation_member(id))
  with check (kind = 'group' and public.is_conversation_member(id));

-- ---------- conversation_members ----------
drop policy if exists conversation_members_select_member on public.conversation_members;
create policy conversation_members_select_member on public.conversation_members for select to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists conversation_members_update_own on public.conversation_members;
create policy conversation_members_update_own on public.conversation_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- messages ----------
drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages for select to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_conversation_member(conversation_id)
    and not exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = messages.conversation_id
        and cm.user_id <> auth.uid()
        and public.is_blocked_pair(auth.uid(), cm.user_id)
    )
  );

-- Senders can edit their own message or unsend it (deleted_at). Hard deletes
-- are not granted: unsent messages stay as tombstones so replies keep context.
drop policy if exists messages_update_own on public.messages;
create policy messages_update_own on public.messages for update to authenticated
  using (sender_id = auth.uid()) with check (sender_id = auth.uid());

-- ---------- message_reactions ----------
drop policy if exists message_reactions_select on public.message_reactions;
create policy message_reactions_select on public.message_reactions for select to authenticated
  using (public.is_message_visible(message_id));

drop policy if exists message_reactions_insert_own on public.message_reactions;
create policy message_reactions_insert_own on public.message_reactions for insert to authenticated
  with check (user_id = auth.uid() and public.is_message_visible(message_id));

drop policy if exists message_reactions_update_own on public.message_reactions;
create policy message_reactions_update_own on public.message_reactions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists message_reactions_delete_own on public.message_reactions;
create policy message_reactions_delete_own on public.message_reactions for delete to authenticated
  using (user_id = auth.uid());

-- ---------- notifications (inserted by triggers / demo seed only) ----------
drop policy if exists notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications for select to authenticated
  using (user_id = auth.uid());

drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists notifications_delete_own on public.notifications;
create policy notifications_delete_own on public.notifications for delete to authenticated
  using (user_id = auth.uid());

-- ---------- push_subscriptions ----------
drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions for select to authenticated
  using (user_id = auth.uid());

drop policy if exists push_subscriptions_insert_own on public.push_subscriptions;
create policy push_subscriptions_insert_own on public.push_subscriptions for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists push_subscriptions_update_own on public.push_subscriptions;
create policy push_subscriptions_update_own on public.push_subscriptions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own on public.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

-- ---------- reports ----------
drop policy if exists reports_select_own on public.reports;
create policy reports_select_own on public.reports for select to authenticated
  using (reporter_id = auth.uid());

drop policy if exists reports_insert_own on public.reports;
create policy reports_insert_own on public.reports for insert to authenticated
  with check (reporter_id = auth.uid());

-- ============================================================================
-- 3. TRIGGERS: profiles, counters, notifications, validation
-- ============================================================================

-- ---------- new auth user -> profile ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  base text;
  uname text;
  n integer := 0;
  dname text;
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
  insert into public.profiles (id, auth_user_id, username, display_name)
  values (new.id, new.id, uname, dname)
  on conflict (id) do nothing;
  return new;
end;
$fn$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- posts count ----------
create or replace function public.on_post_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if TG_OP = 'INSERT' then
    update public.profiles set posts_count = posts_count + 1 where id = NEW.author_id;
    return NEW;
  else
    update public.profiles set posts_count = greatest(posts_count - 1, 0) where id = OLD.author_id;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists posts_count_trg on public.posts;
create trigger posts_count_trg
  after insert or delete on public.posts
  for each row execute function public.on_post_change();

-- ---------- post likes: counter + notification ----------
create or replace function public.on_post_like_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_post public.posts;
  v_actor public.profiles;
  v_name text;
begin
  if TG_OP = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = NEW.post_id returning * into v_post;
    if not NEW.is_demo and found and v_post.author_id <> NEW.user_id
       and exists (select 1 from public.profiles a where a.id = v_post.author_id and a.auth_user_id is not null) then
      select * into v_actor from public.profiles where id = NEW.user_id;
      v_name := coalesce(nullif(v_actor.display_name, ''), v_actor.username);
      insert into public.notifications (user_id, actor_id, type, post_id, body)
      values (v_post.author_id, NEW.user_id, 'like', NEW.post_id, v_name || ' liked your post');
    end if;
    return NEW;
  else
    update public.posts set likes_count = greatest(likes_count - 1, 0) where id = OLD.post_id;
    delete from public.notifications
      where type = 'like' and post_id = OLD.post_id and comment_id is null and actor_id = OLD.user_id;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists post_likes_trg on public.post_likes;
create trigger post_likes_trg
  after insert or delete on public.post_likes
  for each row execute function public.on_post_like_change();

-- ---------- comments: validate reply target ----------
create or replace function public.validate_comment()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_parent public.comments;
begin
  if NEW.parent_id is not null then
    select * into v_parent from public.comments where id = NEW.parent_id;
    if not found or v_parent.post_id <> NEW.post_id or v_parent.parent_id is not null then
      raise exception 'Replies can only target a top-level comment on the same post';
    end if;
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists comments_validate_trg on public.comments;
create trigger comments_validate_trg
  before insert on public.comments
  for each row execute function public.validate_comment();

-- ---------- comments: counters + notifications ----------
create or replace function public.on_comment_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_post public.posts;
  v_parent public.comments;
  v_actor public.profiles;
  v_name text;
begin
  if TG_OP = 'INSERT' then
    update public.posts set comments_count = comments_count + 1 where id = NEW.post_id returning * into v_post;
    if NEW.parent_id is not null then
      update public.comments set replies_count = replies_count + 1 where id = NEW.parent_id;
    end if;
    if not NEW.is_demo then
      select * into v_actor from public.profiles where id = NEW.author_id;
      v_name := coalesce(nullif(v_actor.display_name, ''), v_actor.username);
      if v_post.author_id <> NEW.author_id
         and exists (select 1 from public.profiles a where a.id = v_post.author_id and a.auth_user_id is not null) then
        insert into public.notifications (user_id, actor_id, type, post_id, comment_id, body)
        values (v_post.author_id, NEW.author_id, 'comment', NEW.post_id, NEW.id,
                v_name || ' commented: ' || left(NEW.body, 120));
      end if;
      if NEW.parent_id is not null then
        select * into v_parent from public.comments where id = NEW.parent_id;
        if v_parent.author_id <> NEW.author_id and v_parent.author_id <> v_post.author_id
           and exists (select 1 from public.profiles a where a.id = v_parent.author_id and a.auth_user_id is not null) then
          insert into public.notifications (user_id, actor_id, type, post_id, comment_id, body)
          values (v_parent.author_id, NEW.author_id, 'reply', NEW.post_id, NEW.id,
                  v_name || ' replied: ' || left(NEW.body, 120));
        end if;
      end if;
    end if;
    return NEW;
  else
    update public.posts set comments_count = greatest(comments_count - 1, 0) where id = OLD.post_id;
    if OLD.parent_id is not null then
      update public.comments set replies_count = greatest(replies_count - 1, 0) where id = OLD.parent_id;
    end if;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists comments_change_trg on public.comments;
create trigger comments_change_trg
  after insert or delete on public.comments
  for each row execute function public.on_comment_change();

-- ---------- comment likes: counter + notification ----------
create or replace function public.on_comment_like_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_comment public.comments;
  v_actor public.profiles;
  v_name text;
begin
  if TG_OP = 'INSERT' then
    update public.comments set likes_count = likes_count + 1 where id = NEW.comment_id returning * into v_comment;
    if not NEW.is_demo and found and v_comment.author_id <> NEW.user_id
       and exists (select 1 from public.profiles a where a.id = v_comment.author_id and a.auth_user_id is not null) then
      select * into v_actor from public.profiles where id = NEW.user_id;
      v_name := coalesce(nullif(v_actor.display_name, ''), v_actor.username);
      insert into public.notifications (user_id, actor_id, type, post_id, comment_id, body)
      values (v_comment.author_id, NEW.user_id, 'like', v_comment.post_id, NEW.comment_id, v_name || ' liked your comment');
    end if;
    return NEW;
  else
    update public.comments set likes_count = greatest(likes_count - 1, 0) where id = OLD.comment_id;
    delete from public.notifications
      where type = 'like' and comment_id = OLD.comment_id and actor_id = OLD.user_id;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists comment_likes_trg on public.comment_likes;
create trigger comment_likes_trg
  after insert or delete on public.comment_likes
  for each row execute function public.on_comment_like_change();

-- ---------- follows: counters + notifications ----------
create or replace function public.on_follow_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_actor public.profiles;
  v_name text;
begin
  if TG_OP = 'INSERT' then
    if NEW.status = 'accepted' then
      update public.profiles set following_count = following_count + 1 where id = NEW.follower_id;
      update public.profiles set followers_count = followers_count + 1 where id = NEW.following_id;
    end if;
    if not NEW.is_demo then
      select * into v_actor from public.profiles where id = NEW.follower_id;
      v_name := coalesce(nullif(v_actor.display_name, ''), v_actor.username);
      if exists (select 1 from public.profiles a where a.id = NEW.following_id and a.auth_user_id is not null) then
        insert into public.notifications (user_id, actor_id, type, body)
        values (
          NEW.following_id, NEW.follower_id,
          case when NEW.status = 'accepted' then 'follow' else 'follow_request' end,
          v_name || case when NEW.status = 'accepted' then ' started following you' else ' requested to follow you' end
        );
      end if;
    end if;
    return NEW;
  elsif TG_OP = 'UPDATE' then
    if OLD.status = 'pending' and NEW.status = 'accepted' then
      update public.profiles set following_count = following_count + 1 where id = NEW.follower_id;
      update public.profiles set followers_count = followers_count + 1 where id = NEW.following_id;
      if not NEW.is_demo
         and exists (select 1 from public.profiles a where a.id = NEW.follower_id and a.auth_user_id is not null) then
        insert into public.notifications (user_id, actor_id, type, body)
        values (NEW.follower_id, NEW.following_id, 'follow_accepted', 'Your follow request was accepted');
      end if;
    end if;
    return NEW;
  else
    if OLD.status = 'accepted' then
      update public.profiles set following_count = greatest(following_count - 1, 0) where id = OLD.follower_id;
      update public.profiles set followers_count = greatest(followers_count - 1, 0) where id = OLD.following_id;
    end if;
    delete from public.notifications
      where type in ('follow', 'follow_request') and actor_id = OLD.follower_id and user_id = OLD.following_id;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists follows_change_trg on public.follows;
create trigger follows_change_trg
  after insert or update of status or delete on public.follows
  for each row execute function public.on_follow_change();

-- ---------- blocks: drop existing follow edges both ways ----------
create or replace function public.on_block_created()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  delete from public.follows
    where (follower_id = NEW.blocker_id and following_id = NEW.blocked_id)
       or (follower_id = NEW.blocked_id and following_id = NEW.blocker_id);
  return NEW;
end;
$fn$;

drop trigger if exists blocks_created_trg on public.blocks;
create trigger blocks_created_trg
  after insert on public.blocks
  for each row execute function public.on_block_created();

-- ---------- messages: validation, conversation preview, notifications ----------
create or replace function public.message_preview(p_kind text, p_body text, p_deleted boolean)
returns text language sql immutable as $fn$
  select case
    when p_deleted then 'Message unsent'
    when p_kind = 'text' then left(coalesce(p_body, ''), 140)
    when p_kind = 'image' then '📷 Photo'
    when p_kind = 'video' then '🎬 Video'
    when p_kind = 'voice' then '🎤 Voice note'
    when p_kind = 'post' then '🔗 Shared a post'
    else 'Message'
  end;
$fn$;

create or replace function public.validate_message()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_reply public.messages;
begin
  if NEW.kind = 'text' and coalesce(trim(NEW.body), '') = '' then
    raise exception 'Message cannot be empty';
  end if;
  if NEW.reply_to_id is not null then
    select * into v_reply from public.messages where id = NEW.reply_to_id;
    if not found or v_reply.conversation_id <> NEW.conversation_id then
      raise exception 'Reply must belong to the same conversation';
    end if;
  end if;
  if NEW.shared_post_id is not null and not public.can_view_post(NEW.shared_post_id) then
    raise exception 'You cannot share a post you cannot view';
  end if;
  return NEW;
end;
$fn$;

drop trigger if exists messages_validate_trg on public.messages;
create trigger messages_validate_trg
  before insert on public.messages
  for each row execute function public.validate_message();

create or replace function public.on_message_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_conv public.conversations;
  v_sender public.profiles;
  v_name text;
  v_preview text;
  v_recipient public.profiles;
begin
  if TG_OP = 'INSERT' then
    v_preview := public.message_preview(NEW.kind, NEW.body, NEW.deleted_at is not null);
    update public.conversations
      set last_message_at = NEW.created_at,
          last_message_preview = v_preview,
          last_message_sender_id = NEW.sender_id,
          updated_at = now()
      where id = NEW.conversation_id
      returning * into v_conv;
    if not NEW.is_demo and found then
      select * into v_sender from public.profiles where id = NEW.sender_id;
      v_name := coalesce(nullif(v_sender.display_name, ''), v_sender.username);
      for v_recipient in
        select p.* from public.conversation_members cm
        join public.profiles p on p.id = cm.user_id
        where cm.conversation_id = NEW.conversation_id
          and cm.user_id <> NEW.sender_id
          and p.auth_user_id is not null
      loop
        insert into public.notifications (user_id, actor_id, type, conversation_id, message_id, body)
        values (v_recipient.id, NEW.sender_id, 'message', NEW.conversation_id, NEW.id, v_name || ': ' || v_preview);
      end loop;
    end if;
    return NEW;
  elsif TG_OP = 'UPDATE' then
    update public.conversations c
      set last_message_preview = public.message_preview(NEW.kind, NEW.body, NEW.deleted_at is not null),
          updated_at = case when NEW.deleted_at is distinct from OLD.deleted_at then now() else c.updated_at end
      where c.id = NEW.conversation_id
        and not exists (
          select 1 from public.messages m
          where m.conversation_id = NEW.conversation_id
            and (m.created_at > NEW.created_at or (m.created_at = NEW.created_at and m.id > NEW.id))
        );
    if NEW.deleted_at is not null then
      delete from public.notifications where type = 'message' and message_id = NEW.id;
    end if;
    return NEW;
  else
    update public.conversations c
      set last_message_preview = coalesce((
            select public.message_preview(m.kind, m.body, m.deleted_at is not null)
            from public.messages m
            where m.conversation_id = OLD.conversation_id
            order by m.created_at desc, m.id desc limit 1
          ), ''),
          last_message_at = (
            select m.created_at from public.messages m
            where m.conversation_id = OLD.conversation_id
            order by m.created_at desc, m.id desc limit 1
          ),
          updated_at = now()
      where c.id = OLD.conversation_id;
    return OLD;
  end if;
end;
$fn$;

drop trigger if exists messages_change_trg on public.messages;
create trigger messages_change_trg
  after insert or update or delete on public.messages
  for each row execute function public.on_message_change();

-- ============================================================================
-- 4. RPC FUNCTIONS: conversations + demo data
-- ============================================================================

-- Find (or start) the 1:1 conversation between the caller and another user.
create or replace function public.get_or_create_direct_conversation(p_other uuid)
returns uuid language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_conv uuid;
begin
  if v_me is null then raise exception 'Not authenticated'; end if;
  if p_other is null or p_other = v_me then raise exception 'Pick someone else to chat with'; end if;
  if not exists (select 1 from public.profiles where id = p_other and auth_user_id is not null) then
    raise exception 'User not found';
  end if;
  if public.is_blocked_pair(v_me, p_other) then raise exception 'You cannot message this user'; end if;

  select c.id into v_conv
  from public.conversations c
  join public.conversation_members m1 on m1.conversation_id = c.id and m1.user_id = v_me
  join public.conversation_members m2 on m2.conversation_id = c.id and m2.user_id = p_other
  where c.kind = 'direct' and not c.is_demo
    and (select count(*) from public.conversation_members m where m.conversation_id = c.id) = 2
  order by c.created_at
  limit 1;
  if v_conv is not null then return v_conv; end if;

  insert into public.conversations (kind, created_by) values ('direct', v_me) returning id into v_conv;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (v_conv, v_me, 'admin'), (v_conv, p_other, 'member');
  return v_conv;
end;
$fn$;

-- Create a group chat with the caller + selected real users.
create or replace function public.create_group_conversation(p_title text, p_member_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_title text;
  v_conv uuid;
  v_member uuid;
begin
  if v_me is null then raise exception 'Not authenticated'; end if;
  v_title := left(trim(coalesce(p_title, '')), 80);
  if char_length(v_title) < 1 then v_title := 'New group'; end if;

  insert into public.conversations (kind, title, created_by) values ('group', v_title, v_me) returning id into v_conv;
  insert into public.conversation_members (conversation_id, user_id, role) values (v_conv, v_me, 'admin');

  for v_member in select distinct x from unnest(coalesce(p_member_ids, '{}'::uuid[])) as x loop
    if v_member <> v_me
       and exists (select 1 from public.profiles p where p.id = v_member and p.auth_user_id is not null)
       and not public.is_blocked_pair(v_me, v_member) then
      insert into public.conversation_members (conversation_id, user_id, role)
      values (v_conv, v_member, 'member') on conflict do nothing;
    end if;
  end loop;

  if (select count(*) from public.conversation_members where conversation_id = v_conv) < 2 then
    raise exception 'Pick at least one person to start a group';
  end if;
  return v_conv;
end;
$fn$;

create or replace function public.add_group_members(p_conversation uuid, p_member_ids uuid[])
returns void language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_kind text;
begin
  if v_me is null or not public.is_conversation_member(p_conversation) then
    raise exception 'Not a member of this chat';
  end if;
  select kind into v_kind from public.conversations where id = p_conversation;
  if v_kind is distinct from 'group' then
    raise exception 'You can only add people to group chats';
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  select p_conversation, p.id, 'member'
  from public.profiles p
  where p.id = any(coalesce(p_member_ids, '{}'::uuid[]))
    and p.id <> v_me
    and p.auth_user_id is not null
    and not public.is_blocked_pair(v_me, p.id)
  on conflict do nothing;
end;
$fn$;

-- Delete a 1:1 chat for both people, or leave a group (handing over admin if needed).
create or replace function public.leave_conversation(p_conversation uuid)
returns void language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_kind text;
  v_next uuid;
begin
  if v_me is null or not public.is_conversation_member(p_conversation) then
    raise exception 'Not a member of this chat';
  end if;
  select kind into v_kind from public.conversations where id = p_conversation;
  if v_kind = 'direct' then
    delete from public.conversations where id = p_conversation and kind = 'direct';
    return;
  end if;

  delete from public.conversation_members where conversation_id = p_conversation and user_id = v_me;

  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation and role = 'admin') then
    select user_id into v_next from public.conversation_members
      where conversation_id = p_conversation order by joined_at limit 1;
    if v_next is not null then
      update public.conversation_members set role = 'admin'
        where conversation_id = p_conversation and user_id = v_next;
    end if;
  end if;

  if not exists (select 1 from public.conversation_members where conversation_id = p_conversation) then
    delete from public.conversations where id = p_conversation;
  end if;
end;
$fn$;

-- ----------------------------------------------------------------------------
-- Demo data 🦋
-- Every row created here has is_demo = true, is badged "Demo" in the UI, and is
-- removed in one call by demo_clear(). demo_seed() is idempotent.
-- ----------------------------------------------------------------------------
create or replace function public.demo_seed()
returns void language plpgsql security definer set search_path = public as $fn$
declare
  v_me uuid := auth.uid();
  v_conv uuid;
  c_mia constant uuid := 'd0000000-0000-4000-8000-000000000001';
  c_noah constant uuid := 'd0000000-0000-4000-8000-000000000002';
  c_iris constant uuid := 'd0000000-0000-4000-8000-000000000003';
  c_theo constant uuid := 'd0000000-0000-4000-8000-000000000004';
begin
  if v_me is null then raise exception 'Not authenticated'; end if;

  -- demo profiles (no auth users, cannot log in)
  insert into public.profiles (id, username, display_name, bio, avatar_url, is_demo, created_at) values
    (c_mia,  'demo.mia',  'Mia Luna',  'Chasing sunsets & butterflies 🦋  |  demo account', 'demo:avatar/mia',  true, now() - interval '90 days'),
    (c_noah, 'demo.noah', 'Noah Wren', 'Film photos and slow mornings  |  demo account',      'demo:avatar/noah', true, now() - interval '80 days'),
    (c_iris, 'demo.iris', 'Iris Bloom', 'Ceramics, coffee, cats  |  demo account',            'demo:avatar/iris', true, now() - interval '70 days'),
    (c_theo, 'demo.theo', 'Theo Kite', 'Skateboards and synth waves  |  demo account',        'demo:avatar/theo', true, now() - interval '60 days')
  on conflict (id) do nothing;

  -- demo posts
  insert into public.posts (id, author_id, caption, is_demo, created_at, updated_at) values
    ('d1000000-0000-4000-8000-000000000001', c_mia,  'Golden hour on the ridge. The sky really said 🦋✨', true, now() - interval '2 hours', now() - interval '2 hours'),
    ('d1000000-0000-4000-8000-000000000002', c_noah, 'Slow morning, film grain, oat latte. ☕', true, now() - interval '5 hours', now() - interval '5 hours'),
    ('d1000000-0000-4000-8000-000000000003', c_iris, 'New glaze batch out of the kiln — lavender dream.', true, now() - interval '8 hours', now() - interval '8 hours'),
    ('d1000000-0000-4000-8000-000000000004', c_theo, 'Night session downtown. Kickflip almost landed.', true, now() - interval '12 hours', now() - interval '12 hours'),
    ('d1000000-0000-4000-8000-000000000005', c_mia,  'Found this little butterfly garden behind the old library.', true, now() - interval '1 day', now() - interval '1 day'),
    ('d1000000-0000-4000-8000-000000000006', c_noah, 'Mountains were moody today. Worth the cold.', true, now() - interval '28 hours', now() - interval '28 hours')
  on conflict (id) do nothing;

  insert into public.post_media (id, post_id, position, kind, external_url, filter) values
    ('d1100000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 0, 'image', 'demo:art/sunset',    'none'),
    ('d1100000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 0, 'image', 'demo:art/coffee',    'warm'),
    ('d1100000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', 0, 'image', 'demo:art/ceramics',  'none'),
    ('d1100000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000004', 0, 'image', 'demo:art/skate',     'cool'),
    ('d1100000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000005', 0, 'image', 'demo:art/garden',    'none'),
    ('d1100000-0000-4000-8000-000000000006', 'd1000000-0000-4000-8000-000000000006', 0, 'image', 'demo:art/mountains', 'vintage')
  on conflict (id) do nothing;

  -- follows between demo profiles
  insert into public.follows (follower_id, following_id, status, is_demo) values
    (c_mia, c_noah, 'accepted', true),
    (c_mia, c_iris, 'accepted', true),
    (c_noah, c_theo, 'accepted', true),
    (c_iris, c_mia, 'accepted', true),
    (c_theo, c_mia, 'accepted', true),
    (c_noah, c_iris, 'accepted', true)
  on conflict do nothing;

  -- likes on demo posts
  insert into public.post_likes (post_id, user_id, is_demo) values
    ('d1000000-0000-4000-8000-000000000001', c_noah, true),
    ('d1000000-0000-4000-8000-000000000001', c_iris, true),
    ('d1000000-0000-4000-8000-000000000001', c_theo, true),
    ('d1000000-0000-4000-8000-000000000002', c_mia,  true),
    ('d1000000-0000-4000-8000-000000000002', c_iris, true),
    ('d1000000-0000-4000-8000-000000000003', c_mia,  true),
    ('d1000000-0000-4000-8000-000000000003', c_theo, true),
    ('d1000000-0000-4000-8000-000000000003', c_noah, true),
    ('d1000000-0000-4000-8000-000000000004', c_noah, true),
    ('d1000000-0000-4000-8000-000000000005', c_iris, true),
    ('d1000000-0000-4000-8000-000000000005', c_theo, true),
    ('d1000000-0000-4000-8000-000000000005', c_noah, true),
    ('d1000000-0000-4000-8000-000000000006', c_mia,  true)
  on conflict do nothing;

  -- comments + replies
  insert into public.comments (id, post_id, author_id, parent_id, body, is_demo, created_at) values
    ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', c_iris, null, 'This palette is unreal 😍', true, now() - interval '100 minutes'),
    ('d2000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', c_noah, 'd2000000-0000-4000-8000-000000000001', 'Right? Need the camera settings!', true, now() - interval '95 minutes'),
    ('d2000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', c_theo, null, 'Take me next time 🥾', true, now() - interval '80 minutes'),
    ('d2000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000002', c_mia,  null, 'A whole mood ☕', true, now() - interval '4 hours'),
    ('d2000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000003', c_theo, null, 'The glaze 😍', true, now() - interval '7 hours'),
    ('d2000000-0000-4000-8000-000000000006', 'd1000000-0000-4000-8000-000000000003', c_iris, 'd2000000-0000-4000-8000-000000000005', 'Thank you!! 🥹', true, now() - interval '6 hours'),
    ('d2000000-0000-4000-8000-000000000007', 'd1000000-0000-4000-8000-000000000004', c_noah, null, 'Next try you got it', true, now() - interval '11 hours'),
    ('d2000000-0000-4000-8000-000000000008', 'd1000000-0000-4000-8000-000000000005', c_iris, null, 'Saving this spot 📌', true, now() - interval '22 hours'),
    ('d2000000-0000-4000-8000-000000000009', 'd1000000-0000-4000-8000-000000000006', c_mia,  null, 'Breathtaking 🏔️', true, now() - interval '26 hours')
  on conflict (id) do nothing;

  insert into public.comment_likes (comment_id, user_id, is_demo) values
    ('d2000000-0000-4000-8000-000000000001', c_mia,  true),
    ('d2000000-0000-4000-8000-000000000001', c_theo, true),
    ('d2000000-0000-4000-8000-000000000004', c_noah, true),
    ('d2000000-0000-4000-8000-000000000005', c_iris, true)
  on conflict do nothing;

  -- demo users follow the new member so the demo feels alive
  insert into public.follows (follower_id, following_id, status, is_demo) values
    (c_mia, v_me, 'accepted', true),
    (c_noah, v_me, 'accepted', true)
  on conflict do nothing;

  if not exists (select 1 from public.notifications where user_id = v_me and is_demo) then
    insert into public.notifications (user_id, actor_id, type, body, is_demo, created_at) values
      (v_me, c_mia,  'follow', 'Mia Luna started following you',  true, now() - interval '34 minutes'),
      (v_me, c_noah, 'follow', 'Noah Wren started following you', true, now() - interval '12 minutes');
  end if;

  -- demo group chat
  select id into v_conv from public.conversations
    where kind = 'group' and is_demo and created_by = v_me limit 1;
  if v_conv is null then
    insert into public.conversations (kind, title, created_by, is_demo, created_at)
    values ('group', 'Papillon Lounge 🦋', v_me, true, now() - interval '1 hour')
    returning id into v_conv;

    insert into public.conversation_members (conversation_id, user_id, role, joined_at, last_read_at) values
      (v_conv, v_me,   'admin',  now() - interval '1 hour', now()),
      (v_conv, c_mia,  'member', now() - interval '1 hour', now() - interval '1 hour'),
      (v_conv, c_noah, 'member', now() - interval '1 hour', now() - interval '1 hour'),
      (v_conv, c_iris, 'member', now() - interval '1 hour', now() - interval '1 hour');

    insert into public.messages (conversation_id, sender_id, kind, body, is_demo, created_at) values
      (v_conv, c_mia,  'text', 'Welcome to Papillon! 🦋 This is a demo group chat so you can try everything out.', true, now() - interval '56 minutes'),
      (v_conv, c_noah, 'text', 'Send a message, react with 🦋, or hold the mic to record a voice note.', true, now() - interval '54 minutes'),
      (v_conv, c_iris, 'text', 'Anything marked Demo is sample content — remove it all from Settings → Demo data.', true, now() - interval '52 minutes');
    insert into public.messages (conversation_id, sender_id, kind, body, shared_post_id, is_demo, created_at) values
      (v_conv, c_mia, 'post', '', 'd1000000-0000-4000-8000-000000000002', true, now() - interval '50 minutes');
    insert into public.messages (conversation_id, sender_id, kind, body, is_demo, created_at) values
      (v_conv, c_theo, 'text', 'Enjoy! ✨', true, now() - interval '48 minutes');
  end if;

  update public.profiles set demo_seeded = true where id = v_me;
end;
$fn$;

create or replace function public.demo_clear()
returns void language plpgsql security definer set search_path = public as $fn$
declare
  v_demo uuid[];
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;

  select coalesce(array_agg(id), '{}'::uuid[]) into v_demo from public.profiles where is_demo;

  -- demo conversations first (cascades members, messages, reactions, notifications)
  delete from public.conversations where is_demo = true;

  -- any other conversation that still contains a demo profile
  if array_length(v_demo, 1) is not null then
    delete from public.conversation_members where user_id = any(v_demo);
    delete from public.conversations c
      where not exists (select 1 from public.conversation_members m where m.conversation_id = c.id);
  end if;

  delete from public.notifications where is_demo = true or actor_id = any(v_demo);
  delete from public.posts where is_demo = true;
  delete from public.comments where is_demo = true;

  if array_length(v_demo, 1) is not null then
    delete from public.follows where follower_id = any(v_demo) or following_id = any(v_demo);
    delete from public.blocks where blocker_id = any(v_demo) or blocked_id = any(v_demo);
    delete from public.profiles where id = any(v_demo);
  end if;

  -- demo_seeded is intentionally left untouched: it records that this account
  -- already received its one-time demo seed, so clearing demo data does not
  -- cause it to reappear on the next login.
end;
$fn$;

-- Unread message counts for the caller's conversations (used by the chat list).
create or replace function public.get_unread_counts()
returns table (conversation_id uuid, unread integer)
language sql stable security definer set search_path = public as $fn$
  select m.conversation_id, count(*)::integer as unread
  from public.messages m
  join public.conversation_members cm
    on cm.conversation_id = m.conversation_id and cm.user_id = auth.uid()
  where m.sender_id <> auth.uid()
    and m.created_at > cm.last_read_at
    and m.deleted_at is null
  group by m.conversation_id;
$fn$;

-- ============================================================================
-- 5. STORAGE BUCKETS + OBJECT POLICIES
-- ============================================================================
--   avatars    (public read)   {userId}/avatar-{ts}.{ext}
--   posts      (private)       {userId}/{postId}/{mediaId}.{ext}
--   chat-media (private)       {conversationId}/{userId}/{mediaId}.{ext}
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('posts', 'posts', false, 104857600, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg']),
  ('chat-media', 'chat-media', false, 52428800, null)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- avatars: anyone can view, only the owner can write inside their own folder
drop policy if exists papillon_avatars_read on storage.objects;
create policy papillon_avatars_read on storage.objects for select to public
  using (bucket_id = 'avatars');

drop policy if exists papillon_avatars_insert on storage.objects;
create policy papillon_avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists papillon_avatars_update on storage.objects;
create policy papillon_avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists papillon_avatars_delete on storage.objects;
create policy papillon_avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- posts: readable only when the matching post is visible to the caller
drop policy if exists papillon_posts_read on storage.objects;
create policy papillon_posts_read on storage.objects for select to authenticated
  using (bucket_id = 'posts' and public.can_view_post_path(name));

drop policy if exists papillon_posts_insert on storage.objects;
create policy papillon_posts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'posts' and public.owns_post_path(name));

drop policy if exists papillon_posts_update on storage.objects;
create policy papillon_posts_update on storage.objects for update to authenticated
  using (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists papillon_posts_delete on storage.objects;
create policy papillon_posts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'posts' and (storage.foldername(name))[1] = auth.uid()::text);

-- chat-media: readable only by members of the conversation in the first folder
drop policy if exists papillon_chat_read on storage.objects;
create policy papillon_chat_read on storage.objects for select to authenticated
  using (bucket_id = 'chat-media' and public.is_chat_path_member(name));

drop policy if exists papillon_chat_insert on storage.objects;
create policy papillon_chat_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-media'
    and public.is_chat_path_member(name)
    and split_part(name, '/', 2) = auth.uid()::text
  );

drop policy if exists papillon_chat_update on storage.objects;
create policy papillon_chat_update on storage.objects for update to authenticated
  using (bucket_id = 'chat-media' and split_part(name, '/', 2) = auth.uid()::text and public.is_chat_path_member(name))
  with check (bucket_id = 'chat-media' and split_part(name, '/', 2) = auth.uid()::text and public.is_chat_path_member(name));

drop policy if exists papillon_chat_delete on storage.objects;
create policy papillon_chat_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat-media' and split_part(name, '/', 2) = auth.uid()::text and public.is_chat_path_member(name));

-- ============================================================================
-- 6. REALTIME
-- ============================================================================
-- Realtime "postgres_changes" respects RLS: clients only receive rows their
-- SELECT policies allow. REPLICA IDENTITY FULL lets DELETE events carry the
-- old row so the client can filter them (unlike, unfollow, unsave, ...).

do $rt$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'follows', 'blocks', 'posts', 'post_media', 'post_likes', 'comments',
    'comment_likes', 'saved_posts', 'conversations', 'conversation_members', 'messages',
    'message_reactions', 'notifications', 'push_subscriptions'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $rt$;

alter table public.follows replica identity full;
alter table public.blocks replica identity full;
alter table public.post_likes replica identity full;
alter table public.comment_likes replica identity full;
alter table public.saved_posts replica identity full;
alter table public.conversation_members replica identity full;
alter table public.message_reactions replica identity full;
alter table public.post_media replica identity full;

-- ============================================================================
-- 7. PRIVILEGES
-- ============================================================================
-- RLS decides WHICH rows a user can touch. Column-level privileges below decide
-- WHICH columns they can write, so counters, authorship, is_demo flags and
-- notification fan-out can never be forged from the client.

revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;

-- profiles: edit your own public fields only (no insert/delete; counters are trigger-owned)
grant update (username, display_name, bio, avatar_url, is_private, demo_seeded, last_seen_at, updated_at)
  on public.profiles to authenticated;

-- follows / blocks
grant insert (follower_id, following_id, status) on public.follows to authenticated;
grant update (status) on public.follows to authenticated;
grant delete on public.follows to authenticated;
grant insert (blocker_id, blocked_id) on public.blocks to authenticated;
grant delete on public.blocks to authenticated;

-- posts + media
grant insert (id, author_id, caption) on public.posts to authenticated;
grant update (caption, updated_at) on public.posts to authenticated;
grant delete on public.posts to authenticated;
grant insert (id, post_id, position, kind, storage_path, filter, width, height, duration_ms) on public.post_media to authenticated;
grant update (filter, position) on public.post_media to authenticated;
grant delete on public.post_media to authenticated;

-- likes, comments, saves
grant insert (post_id, user_id) on public.post_likes to authenticated;
grant delete on public.post_likes to authenticated;
grant insert (id, post_id, author_id, parent_id, body) on public.comments to authenticated;
grant update (body, updated_at) on public.comments to authenticated;
grant delete on public.comments to authenticated;
grant insert (comment_id, user_id) on public.comment_likes to authenticated;
grant delete on public.comment_likes to authenticated;
grant insert (post_id, user_id) on public.saved_posts to authenticated;
grant delete on public.saved_posts to authenticated;

-- conversations: created through RPCs; members can rename groups / mark read
grant update (title, updated_at) on public.conversations to authenticated;
grant update (last_read_at) on public.conversation_members to authenticated;

-- messages: send as yourself, edit or unsend your own
grant insert (id, conversation_id, sender_id, kind, body, media_path, media_mime, duration_ms, waveform, shared_post_id, reply_to_id)
  on public.messages to authenticated;
grant update (body, edited_at, deleted_at, media_path, media_url, waveform, duration_ms) on public.messages to authenticated;

-- reactions
grant insert (message_id, user_id, emoji) on public.message_reactions to authenticated;
grant update (emoji) on public.message_reactions to authenticated;
grant delete on public.message_reactions to authenticated;

-- notifications: read + mark read + delete your own (inserted by triggers only)
grant update (read) on public.notifications to authenticated;
grant delete on public.notifications to authenticated;

-- push subscriptions
grant insert (user_id, endpoint, p256dh, auth, user_agent) on public.push_subscriptions to authenticated;
grant update (user_id, endpoint, p256dh, auth, user_agent, updated_at) on public.push_subscriptions to authenticated;
grant delete on public.push_subscriptions to authenticated;

-- reports
grant insert (reporter_id, target_type, target_id, reason, details) on public.reports to authenticated;

-- functions: authenticated users only
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
