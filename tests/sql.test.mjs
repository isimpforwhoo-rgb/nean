// Validates supabase/schema.sql (tables, triggers, RPCs, storage policies and
// the RLS security model) against a real PostgreSQL engine running in WASM
// (PGlite). Supabase-only schemas (auth, storage) are stubbed below.
//
// Run with:  npm run test:sql

import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = readFileSync(path.join(here, '..', 'supabase', 'schema.sql'), 'utf8');
const pass2 = readFileSync(path.join(here, '..', 'supabase', 'pass2.sql'), 'utf8');
const pass3 = readFileSync(path.join(here, '..', 'supabase', 'pass3.sql'), 'utf8');
const pass4 = readFileSync(path.join(here, '..', 'supabase', 'pass4.sql'), 'utf8');
const pass5 = readFileSync(path.join(here, '..', 'supabase', 'pass5.sql'), 'utf8');
const pass6 = readFileSync(path.join(here, '..', 'supabase', 'pass6.sql'), 'utf8');

const A = '11111111-1111-4111-8111-111111111111'; // alice
const B = '22222222-2222-4222-8222-222222222222'; // bob
const C = '33333333-3333-4333-8333-333333333333'; // carol
const D = '44444444-4444-4444-8444-444444444444'; // dave
const E = '55555555-5555-4555-8555-555555555555'; // eve

const P1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const P2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const P3 = 'aaaaaaaa-0000-4000-8000-000000000003';
const M1 = 'bbbbbbbb-0000-4000-8000-000000000001';
const M2 = 'bbbbbbbb-0000-4000-8000-000000000002';
const C1 = 'cccccccc-0000-4000-8000-000000000001';
const C2 = 'cccccccc-0000-4000-8000-000000000002';
const DEMO_MIA = 'd0000000-0000-4000-8000-000000000001';

const db = new PGlite();
let passed = 0;
const failures = [];

function ok(cond, msg) {
  if (cond) passed++;
  else {
    failures.push(msg);
    console.error('    ✗ ' + msg);
  }
}

async function expectError(fn, pattern, msg) {
  await db.exec('savepoint sp_expect');
  try {
    await fn();
    await db.exec('release savepoint sp_expect');
    failures.push(msg + ' — expected an error but none was thrown');
    console.error('    ✗ ' + msg + ' (no error)');
  } catch (e) {
    await db.exec('rollback to savepoint sp_expect');
    await db.exec('release savepoint sp_expect');
    if (pattern && !pattern.test(e.message)) {
      failures.push(`${msg} — wrong error: ${e.message}`);
      console.error('    ✗ ' + msg + ' wrong error: ' + e.message);
    } else passed++;
  }
}

let lastSql = '';
const q = (text, params) => { lastSql = text; return db.query(text, params); };

async function as(uid, fn) {
  await db.exec('savepoint sp_user');
  await db.exec('set local role authenticated');
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', true)`);
  try {
    const r = await fn();
    await db.exec('reset role');
    await db.exec(`select set_config('request.jwt.claim.sub', '', true)`);
    await db.exec('release savepoint sp_user');
    return r;
  } catch (e) {
    await db.exec('rollback to savepoint sp_user');
    await db.exec('release savepoint sp_user');
    throw e;
  }
}

async function addUsers(...ids) {
  const names = { [A]: 'alice', [B]: 'bob', [C]: 'carol', [D]: 'dave', [E]: 'eve' };
  for (const id of ids) {
    await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
      id, `${names[id]}@test.dev`, JSON.stringify({ username: names[id], display_name: names[id][0].toUpperCase() + names[id].slice(1) }),
    ]);
  }
}

async function scenario(name, fn) {
  await db.exec('begin');
  let threw = null;
  try {
    await fn();
    console.log('• ' + name);
  } catch (e) {
    threw = e;
    failures.push(`${name} — threw: ${e.message}`);
    console.error(`  ✗ ${name} threw: ${e.message}\n    last SQL: ${lastSql}`);
  } finally {
    await db.exec('rollback');
  }
  return !threw;
}

// ---------------------------------------------------------------------------
console.log('Bootstrapping Supabase stubs + schema…');
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;

  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now());
  alter table storage.objects enable row level security;
  create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
    select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
  $$;
  grant usage on schema storage to authenticated, anon;
  grant select, insert, update, delete on storage.objects to authenticated, anon;
  grant select on storage.buckets to authenticated, anon;

  create publication supabase_realtime;
`);

try {
  await db.exec(schema);
  // Run the schema a second time to prove it is re-runnable.
  await db.exec(schema);
  // Pass 2 migration (stories, highlights, pins, settings) must also be re-runnable.
  await db.exec(pass2);
  await db.exec(pass2);
  // Pass 3 migration (collection book, unlocks, capsules, birthday) must be re-runnable too.
  await db.exec(pass3);
  await db.exec(pass3);
  // Pass 4 migration (garden, close garden, butterfly messenger) must be re-runnable too.
  await db.exec(pass4);
  await db.exec(pass4);
  // Pass 5 migration (golden-hour frame flag, star-wish capsules, firefly jars) must be re-runnable too.
  await db.exec(pass5);
  await db.exec(pass5);
  // Pass 6 migration (chat pets, pet playdates, group scrapbooks) must be re-runnable too.
  await db.exec(pass6);
  await db.exec(pass6);
  console.log('Schema + pass 2 + pass 3 + pass 4 + pass 5 + pass 6 applied twice without errors.');
} catch (e) {
  console.error('SCHEMA FAILED TO APPLY:', e.message);
  process.exit(1);
}

// ---------------------------------------------------------------------------
await scenario('signup trigger creates unique profiles', async () => {
  await addUsers(A, B);
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'dup@test.dev', $2)`, [C, JSON.stringify({ username: 'alice' })]);
  const { rows } = await q(`select id, username, display_name, auth_user_id from profiles order by username`);
  ok(rows.length === 3, 'three profiles created');
  ok(rows.find((r) => r.id === A)?.username === 'alice', 'alice keeps her username');
  ok(rows.find((r) => r.id === C)?.username === 'alice_1', 'duplicate username is suffixed');
  ok(rows.every((r) => r.auth_user_id === r.id), 'auth_user_id matches id');
  // fallback username when none supplied
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'd@test.dev', '{}'::jsonb)`, [D]);
  const d = (await q(`select username from profiles where id = $1`, [D])).rows[0];
  ok(/^user_[0-9a-f]{8}$/.test(d.username), 'fallback username generated, got ' + d.username);
});

// ---------------------------------------------------------------------------
await scenario('profile RLS + column privileges', async () => {
  await addUsers(A, B, C);
  await as(A, async () => {
    const r = await q(`update profiles set bio = 'hello' where id = $1`, [A]);
    ok(r.affectedRows === 1, 'alice can edit her own bio');
  });
  await as(B, async () => {
    const r = await q(`update profiles set bio = 'pwned' where id = $1`, [A]);
    ok(r.affectedRows === 0, 'bob cannot edit alice bio');
  });
  await as(A, async () => {
    await expectError(() => q(`update profiles set followers_count = 999 where id = $1`, [A]), /permission denied/i, 'cannot write counter columns');
    await expectError(() => q(`insert into profiles (id, username) values (gen_random_uuid(), 'mallory')`), /permission denied/i, 'cannot insert profiles directly');
    await expectError(() => q(`delete from profiles where id = $1`, [A]), /permission denied/i, 'cannot delete profiles');
    await expectError(() => q(`update profiles set is_demo = true where id = $1`, [A]), /permission denied/i, 'cannot flip is_demo');
  });
  await as(B, async () => {
    const r = await q(`select id from profiles`);
    ok(r.rows.length === 3, 'authenticated users can view profiles');
  });
});

// ---------------------------------------------------------------------------
await scenario('posts CRUD + private accounts + follow requests', async () => {
  await addUsers(A, B, C);
  await as(A, async () => {
    const r = await q(`insert into posts (id, author_id, caption) values ($1, $2, 'first post') returning id, caption, likes_count`, [P1, A]);
    ok(r.rows[0].id === P1 && r.rows[0].likes_count === 0, 'alice creates a post');
  });
  await as(B, async () => {
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 1, 'bob sees public post');
    ok((await q(`update posts set caption = 'hacked' where id = $1`, [P1])).affectedRows === 0, 'bob cannot edit alice post');
    ok((await q(`delete from posts where id = $1`, [P1])).affectedRows === 0, 'bob cannot delete alice post');
    await expectError(() => q(`insert into posts (id, author_id, caption) values ($1, $2, 'spoof')`, [P2, A]), /row-level security/i, 'bob cannot post as alice');
    await expectError(() => q(`insert into posts (id, author_id, caption, is_demo) values ($1, $2, 'x', true)`, [P2, B]), /permission denied/i, 'bob cannot flag his post as demo');
    await expectError(() => q(`insert into posts (id, author_id, caption, likes_count) values ($1, $2, 'x', 500)`, [P2, B]), /permission denied/i, 'bob cannot set likes_count on insert');
  });
  await as(A, async () => {
    await expectError(() => q(`update posts set likes_count = 100 where id = $1`, [P1]), /permission denied/i, 'cannot forge likes_count');
    ok((await q(`update posts set caption = 'edited' where id = $1`, [P1])).affectedRows === 1, 'alice edits her post');
    await q(`update profiles set is_private = true where id = $1`, [A]);
  });
  await as(B, async () => {
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 0, 'private post hidden from non-followers');
    await expectError(() => q(`insert into follows (follower_id, following_id, status) values ($1, $2, 'accepted')`, [B, A]), /row-level security/i, 'cannot force-accept follow on private account');
    await q(`insert into follows (follower_id, following_id, status) values ($1, $2, 'pending')`, [B, A]);
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 0, 'still hidden while request is pending');
  });
  await as(C, async () => {
    ok((await q(`select follower_id from follows where following_id = $1`, [A])).rows.length === 0, 'pending requests hidden from strangers');
  });
  await as(A, async () => {
    const f = (await q(`select follower_id, status from follows where following_id = $1`, [A])).rows;
    ok(f.length === 1 && f[0].status === 'pending', 'alice sees the pending request');
    const r = await q(`update follows set status = 'accepted' where follower_id = $1 and following_id = $2`, [B, A]);
    ok(r.affectedRows === 1, 'alice accepts the request');
  });
  await as(B, async () => {
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 1, 'accepted follower sees private post');
    ok((await q(`update follows set status = 'accepted' where follower_id = $1`, [B])).affectedRows === 0, 'follow update does not touch accepted rows');
    ok((await q(`delete from follows where follower_id = $1 and following_id = $2`, [B, A])).affectedRows === 1, 'bob unfollows');
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 0, 'post hidden again after unfollow');
  });
  await as(C, async () => {
    ok((await q(`select id from posts where id = $1`, [P1])).rows.length === 0, 'carol still cannot see private post');
  });
  const counts = (await q(`select followers_count, following_count, posts_count from profiles where id = $1`, [A])).rows[0];
  ok(counts.followers_count === 0 && counts.posts_count === 1, 'counters settled correctly: ' + JSON.stringify(counts));
  await as(A, async () => {
    ok((await q(`delete from posts where id = $1`, [P1])).affectedRows === 1, 'alice deletes her post');
  });
  ok((await q(`select posts_count from profiles where id = $1`, [A])).rows[0].posts_count === 0, 'posts_count decremented');
});

// ---------------------------------------------------------------------------
await scenario('likes, comments, replies, saves and notifications', async () => {
  await addUsers(A, B, C);
  await as(A, async () => {
    await q(`insert into posts (id, author_id, caption) values ($1, $2, 'alice post')`, [P1, A]);
  });
  await as(B, async () => {
    await q(`insert into post_likes (post_id, user_id) values ($1, $2)`, [P1, B]);
    await expectError(() => q(`insert into post_likes (post_id, user_id, is_demo) values ($1, $2, true)`, [P1, B]), /permission denied|duplicate/i, 'cannot flag like as demo');
  });
  ok((await q(`select likes_count from posts where id = $1`, [P1])).rows[0].likes_count === 1, 'like count increments');
  await as(A, async () => {
    const n = (await q(`select type, body, read, actor_id from notifications where user_id = $1`, [A])).rows;
    ok(n.length === 1 && n[0].type === 'like' && n[0].read === false && n[0].actor_id === B, 'author notified of like');
    await expectError(() => q(`insert into notifications (user_id, type, body) values ($1, 'follow', 'fake')`, [A]), /permission denied/i, 'cannot forge notifications');
  });
  await as(C, async () => {
    ok((await q(`select id from notifications`)).rows.length === 0, 'notifications are private');
  });
  await as(B, async () => {
    await q(`delete from post_likes where post_id = $1 and user_id = $2`, [P1, B]);
  });
  ok((await q(`select likes_count from posts where id = $1`, [P1])).rows[0].likes_count === 0, 'unlike decrements');
  ok((await q(`select id from notifications where user_id = $1 and type = 'like'`, [A])).rows.length === 0, 'like notification removed on unlike');

  // comments + replies
  await as(B, async () => {
    await q(`insert into comments (id, post_id, author_id, body) values ($1, $2, $3, 'nice one!')`, [C1, P1, B]);
    await expectError(() => q(`insert into comments (id, post_id, author_id, body) values ($1, $2, $3, 'spoof')`, [C2, P1, A]), /row-level security/i, 'cannot comment as someone else');
    await expectError(() => q(`insert into comments (id, post_id, author_id, body, is_demo) values ($1, $2, $3, 'x', true)`, [C2, P1, B]), /permission denied/i, 'cannot flag comment as demo');
  });
  await as(A, async () => {
    await q(`insert into comments (id, post_id, author_id, parent_id, body) values ($1, $2, $3, $4, 'thanks!')`, [C2, P1, A, C1]);
    await expectError(() => q(`insert into comments (id, post_id, author_id, parent_id, body) values (gen_random_uuid(), $1, $2, $3, 'nested')`, [P1, A, C2]), /top-level/i, 'replies cannot nest deeper than one level');
  });
  await as(B, async () => {
    const n = (await q(`select type, body from notifications where user_id = $1 order by created_at`, [B])).rows;
    ok(n.length === 1 && n[0].type === 'reply', 'parent comment author notified of reply');
    const c = (await q(`select likes_count, replies_count from comments where id = $1`, [C1])).rows[0];
    ok(c.replies_count === 1, 'replies_count increments');
  });
  await as(A, async () => {
    await q(`insert into comment_likes (comment_id, user_id) values ($1, $2)`, [C1, A]);
  });
  ok((await q(`select likes_count from comments where id = $1`, [C1])).rows[0].likes_count === 1, 'comment like count increments');
  await as(B, async () => {
    const n = (await q(`select type, comment_id, post_id from notifications where user_id = $1 and type = 'like'`, [B])).rows;
    ok(n.length === 1 && n[0].comment_id === C1 && n[0].post_id === P1, 'comment author notified of comment like');
  });
  await as(C, async () => {
    ok((await q(`update comments set body = 'x' where id = $1`, [C1])).affectedRows === 0, 'stranger cannot edit comment');
    ok((await q(`delete from comments where id = $1`, [C1])).affectedRows === 0, 'stranger cannot delete comment');
  });
  await as(A, async () => {
    await q(`delete from comment_likes where comment_id = $1 and user_id = $2`, [C1, A]);
  });
  ok((await q(`select id from notifications where user_id = $1 and type = 'like' and comment_id = $2`, [B, C1])).rows.length === 0, 'comment-like notification removed');
  await as(A, async () => {
    ok((await q(`delete from comments where id = $1`, [C1])).affectedRows === 0, 'alice cannot delete bob comment');
  });
  await as(B, async () => {
    const r = await q(`delete from comments where id = $1`, [C1]);
    ok(r.affectedRows === 1, 'author deletes own comment (cascades reply)');
  });
  const post = (await q(`select comments_count from posts where id = $1`, [P1])).rows[0];
  ok(post.comments_count === 0, 'comments_count returns to 0 after cascade, got ' + post.comments_count);

  // saves
  await as(B, async () => {
    await q(`insert into saved_posts (post_id, user_id) values ($1, $2)`, [P1, B]);
    ok((await q(`select post_id from saved_posts`)).rows.length === 1, 'bob sees his saved post');
  });
  await as(A, async () => {
    ok((await q(`select post_id from saved_posts`)).rows.length === 0, 'saves are private');
  });
  await as(B, async () => {
    await q(`delete from saved_posts where post_id = $1 and user_id = $2`, [P1, B]);
  });
});

// ---------------------------------------------------------------------------
await scenario('blocks hide profiles/posts and stop messages & follows', async () => {
  await addUsers(A, B, C);
  await as(C, async () => { await q(`insert into posts (id, author_id, caption) values ($1, $2, 'carol post')`, [P1, C]); });
  await as(B, async () => {
    await q(`insert into follows (follower_id, following_id, status) values ($1, $2, 'accepted')`, [B, C]);
    const conv = (await q(`select get_or_create_direct_conversation($1) as id`, [C])).rows[0].id;
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'hi carol')`, [conv, B]);
    globalThis.__conv = conv;
  });
  await as(C, async () => {
    await q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [C, B]);
  });
  ok((await q(`select 1 from follows where follower_id = $1 and following_id = $2`, [B, C])).rows.length === 0, 'block removes follow edges');
  const cCounts = (await q(`select followers_count, following_count from profiles where id = $1`, [C])).rows[0];
  ok(cCounts.followers_count === 0, 'follower counter cleaned after block');
  await as(B, async () => {
    ok((await q(`select id from profiles where id = $1`, [C])).rows.length === 0, 'blocked user cannot see blocker profile');
    ok((await q(`select id from posts where author_id = $1`, [C])).rows.length === 0, 'blocked user cannot see blocker posts');
    await expectError(() => q(`insert into follows (follower_id, following_id, status) values ($1, $2, 'accepted')`, [B, C]), /row-level security/i, 'blocked user cannot follow');
    await expectError(() => q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'still there?')`, [globalThis.__conv, B]), /row-level security/i, 'blocked user cannot send messages');
    await expectError(() => q(`select get_or_create_direct_conversation($1)`, [C]), /cannot message/i, 'blocked user cannot start a chat');
  });
  await as(C, async () => {
    ok((await q(`select id from profiles where id = $1`, [B])).rows.length === 0, 'blocker cannot see blocked profile either');
    ok((await q(`select id from messages`)).rows.length === 1, 'blocker keeps access to her own chat history');
  });
  await as(C, async () => { await q(`delete from blocks where blocker_id = $1 and blocked_id = $2`, [C, B]); });
  await as(B, async () => {
    ok((await q(`select id from profiles where id = $1`, [C])).rows.length === 1, 'unblock restores visibility');
    ok((await q(`select id from posts where author_id = $1`, [C])).rows.length === 1, 'unblock restores posts');
  });
});

// ---------------------------------------------------------------------------
await scenario('conversations, messages, reactions, replies, unsend, groups', async () => {
  await addUsers(A, B, C, D, E);
  await as(A, async () => {
    await q(`insert into posts (id, author_id, caption) values ($1, $2, 'public')`, [P1, A]);
  });
  await as(C, async () => {
    await q(`update profiles set is_private = true where id = $1`, [C]);
    await q(`insert into posts (id, author_id, caption) values ($1, $2, 'secret')`, [P2, C]);
  });
  let conv;
  await as(A, async () => {
    conv = (await q(`select get_or_create_direct_conversation($1) as id`, [B])).rows[0].id;
    const again = (await q(`select get_or_create_direct_conversation($1) as id`, [B])).rows[0].id;
    ok(conv === again, 'direct conversation is reused');
    await expectError(() => q(`select get_or_create_direct_conversation($1)`, [A]), /someone else/i, 'cannot DM yourself');
    await q(`insert into messages (id, conversation_id, sender_id, body) values ($1, $2, $3, 'hello bob')`, [M1, conv, A]);
  });
  await as(B, async () => {
    ok((await q(`select id from conversations`)).rows.length === 1, 'bob sees the conversation');
    const c = (await q(`select last_message_preview, last_message_sender_id, last_message_at from conversations where id = $1`, [conv])).rows[0];
    ok(c.last_message_preview === 'hello bob' && c.last_message_sender_id === A && c.last_message_at, 'conversation preview updated');
    const n = (await q(`select type, body, conversation_id from notifications where user_id = $1`, [B])).rows;
    ok(n.length === 1 && n[0].type === 'message' && n[0].conversation_id === conv, 'recipient notified of message');
    const m = await q(`insert into messages (id, conversation_id, sender_id, body, reply_to_id) values ($1, $2, $3, 'hi alice', $4) returning id`, [M2, conv, B, M1]);
    ok(m.rows[0].id === M2, 'bob replies');
    await expectError(() => q(`update messages set sender_id = $1 where id = $2`, [B, M1]), /permission denied/i, 'cannot change message sender');
    await expectError(() => q(`delete from messages where id = $1`, [M2]), /permission denied/i, 'hard delete not granted');
    await q(`update conversation_members set last_read_at = now() where conversation_id = $1 and user_id = $2`, [conv, B]);
  });
  ok((await q(`select id from notifications where user_id = $1 and type = 'message'`, [A])).rows.length === 1, 'alice notified of reply');
  await as(C, async () => {
    ok((await q(`select id from conversations`)).rows.length === 0, 'non-members cannot see conversation');
    ok((await q(`select id from messages`)).rows.length === 0, 'non-members cannot read messages');
    await expectError(() => q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'intrude')`, [conv, C]), /row-level security/i, 'non-members cannot send messages');
    await expectError(() => q(`select get_or_create_direct_conversation($1)`, [C]), /someone else/i, 'cannot DM yourself');
  });
  // reactions
  await as(B, async () => {
    await q(`insert into message_reactions (message_id, user_id, emoji) values ($1, $2, '🦋')`, [M1, B]);
  });
  await as(A, async () => {
    ok((await q(`select emoji from message_reactions where message_id = $1`, [M1])).rows[0]?.emoji === '🦋', 'reaction visible to members');
  });
  await as(C, async () => {
    await expectError(() => q(`insert into message_reactions (message_id, user_id, emoji) values ($1, $2, '😂')`, [M1, C]), /row-level security/i, 'non-members cannot react');
  });
  await as(B, async () => {
    await q(`update message_reactions set emoji = '😂' where message_id = $1 and user_id = $2`, [M1, B]);
    ok((await q(`select emoji from message_reactions where message_id = $1`, [M1])).rows[0].emoji === '😂', 'reaction can be changed');
    await q(`delete from message_reactions where message_id = $1 and user_id = $2`, [M1, B]);
    ok((await q(`update messages set body = 'hacked' where id = $1`, [M1])).affectedRows === 0, 'cannot edit someone else message');
  });
  // shared posts
  await as(B, async () => {
    await q(`insert into messages (conversation_id, sender_id, kind, shared_post_id) values ($1, $2, 'post', $3)`, [conv, B, P1]);
    await expectError(() => q(`insert into messages (conversation_id, sender_id, kind, shared_post_id) values ($1, $2, 'post', $3)`, [conv, B, P2]), /cannot share/i, 'cannot share a post you cannot see');
    await expectError(() => q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, '   ')`, [conv, B]), /empty/i, 'empty text message rejected');
  });
  // unsend
  await as(B, async () => {
    await q(`update messages set deleted_at = now(), body = '' where id = $1`, [M2]);
    const c = (await q(`select last_message_preview from conversations where id = $1`, [conv])).rows[0];
    ok(c.last_message_preview === '🔗 Shared a post', 'preview refreshes to previous message after unsend, got: ' + c.last_message_preview);
  });
  ok((await q(`select id from notifications where user_id = $1 and type = 'message' and message_id = $2`, [A, M2])).rows.length === 0, 'unsent message notification removed');

  // group chat
  let g;
  await as(A, async () => {
    g = (await q(`select create_group_conversation('Crew', array[$1, $2]::uuid[]) as id`, [B, C])).rows[0].id;
    await expectError(() => q(`select create_group_conversation('Solo', array[$1]::uuid[])`, [A]), /at least one/i, 'group needs another member');
  });
  await as(B, async () => {
    ok((await q(`select id from conversations`)).rows.length === 2, 'member sees the group');
    const members = (await q(`select user_id from conversation_members where conversation_id = $1`, [g])).rows;
    ok(members.length === 3, 'group has three members');
    await q(`select add_group_members($1, array[$2]::uuid[])`, [g, D]);
  });
  await as(C, async () => {
    const members = (await q(`select user_id from conversation_members where conversation_id = $1`, [g])).rows;
    ok(members.length === 4, 'member can add people to a group');
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'hey crew')`, [g, C]);
  });
  ok((await q(`select id from notifications where user_id = $1 and type = 'message'`, [B])).rows.length === 2, 'group message notifies other members');
  await as(E, async () => {
    ok((await q(`select id from conversations`)).rows.length === 0, 'outsider does not see group');
    await expectError(() => q(`select add_group_members($1, array[$2]::uuid[])`, [g, E]), /not a member/i, 'outsider cannot add members');
    ok((await q(`update conversations set title = 'hijack' where id = $1`, [g])).affectedRows === 0, 'outsider cannot rename group');
  });
  await as(B, async () => {
    ok((await q(`update conversations set title = 'The Crew' where id = $1`, [g])).affectedRows === 1, 'member can rename group');
    await q(`select leave_conversation($1)`, [g]);
    ok((await q(`select id from conversations where id = $1`, [g])).rows.length === 0, 'after leaving, ex-member no longer sees group');
  });
  await as(A, async () => {
    ok((await q(`select user_id, role from conversation_members where conversation_id = $1 and role = 'admin'`, [g])).rows.length === 1, 'admin role handed over after admin leaves');
  });
  await as(B, async () => {
    await expectError(() => q(`select leave_conversation($1)`, [g]), /not a member/i, 'cannot leave twice');
  });
  // leaving a direct chat deletes it for both
  await as(B, async () => {
    await q(`select leave_conversation($1)`, [conv]);
  });
  await as(A, async () => {
    ok((await q(`select id from conversations where id = $1`, [conv])).rows.length === 0, 'direct chat deleted for both when one leaves');
  });
});

// ---------------------------------------------------------------------------
await scenario('storage policies: posts, chat-media, avatars', async () => {
  await addUsers(A, B, C);
  await as(A, async () => {
    await q(`insert into posts (id, author_id, caption) values ($1, $2, 'with media')`, [P1, A]);
    await q(`insert into storage.objects (bucket_id, name, owner) values ('posts', $1, $2)`, [`${A}/${P1}/one.jpg`, A]);
    await q(`insert into storage.objects (bucket_id, name) values ('posts', $1)`, [`${A}/${P1}/second.jpg`]);
  });
  await as(B, async () => {
    ok((await q(`select name from storage.objects where bucket_id = 'posts'`)).rows.length === 2, 'follower/stranger can read public post media');
    await expectError(() => q(`insert into storage.objects (bucket_id, name) values ('posts', $1)`, [`${A}/${P1}/evil.jpg`]), /row-level security/i, 'cannot upload to another user folder');
    await expectError(() => q(`insert into storage.objects (bucket_id, name) values ('posts', $1)`, [`${B}/${P1}/evil.jpg`]), /row-level security/i, 'cannot upload to a post you do not own');
  });
  await as(A, async () => { await q(`update profiles set is_private = true where id = $1`, [A]); });
  await as(C, async () => {
    ok((await q(`select name from storage.objects where bucket_id = 'posts'`)).rows.length === 0, 'private account media hidden from non-followers');
  });
  await as(A, async () => {
    ok((await q(`select name from storage.objects where bucket_id = 'posts'`)).rows.length === 2, 'owner still reads own private media');
  });

  // chat media
  let conv;
  await as(A, async () => {
    conv = (await q(`select get_or_create_direct_conversation($1) as id`, [B])).rows[0].id;
    await q(`insert into storage.objects (bucket_id, name) values ('chat-media', $1)`, [`${conv}/${A}/voice.webm`]);
  });
  await as(B, async () => {
    ok((await q(`select name from storage.objects where bucket_id = 'chat-media'`)).rows.length === 1, 'chat member reads chat media');
    await q(`insert into storage.objects (bucket_id, name) values ('chat-media', $1)`, [`${conv}/${B}/pic.jpg`]);
    ok((await q(`delete from storage.objects where name = $1`, [`${conv}/${A}/voice.webm`])).affectedRows === 0, 'cannot delete another member upload');
    ok((await q(`delete from storage.objects where name = $1`, [`${conv}/${B}/pic.jpg`])).affectedRows === 1, 'can delete own upload');
  });
  await as(C, async () => {
    ok((await q(`select name from storage.objects where bucket_id = 'chat-media'`)).rows.length === 0, 'non-member cannot list chat media');
    await expectError(() => q(`insert into storage.objects (bucket_id, name) values ('chat-media', $1)`, [`${conv}/${C}/intrude.jpg`]), /row-level security/i, 'non-member cannot upload chat media');
  });

  // avatars
  await as(A, async () => {
    await q(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${A}/avatar.jpg`]);
  });
  await as(B, async () => {
    await expectError(() => q(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${A}/avatar2.jpg`]), /row-level security/i, 'cannot write into another avatar folder');
    ok((await q(`select name from storage.objects where bucket_id = 'avatars'`)).rows.length === 1, 'avatars readable by everyone');
  });
  const buckets = (await q(`select id, public from storage.buckets order by id`)).rows;
  ok(buckets.find((b) => b.id === 'posts')?.public === false && buckets.find((b) => b.id === 'chat-media')?.public === false && buckets.find((b) => b.id === 'avatars')?.public === true, 'bucket visibility flags');
});

// ---------------------------------------------------------------------------
await scenario('demo data: seed is idempotent, marked is_demo, clear restores everything', async () => {
  await addUsers(A, B);
  await as(A, async () => {
    await q(`insert into posts (id, author_id, caption) values ($1, $2, 'real post')`, [P1, A]);
    await q(`select demo_seed()`);
  });
  const d1 = (await q(`select count(*)::int as n from profiles where is_demo`)).rows[0].n;
  ok(d1 === 4, 'four demo profiles');
  ok((await q(`select count(*)::int as n from posts where is_demo`)).rows[0].n === 6, 'six demo posts');
  const demoPost = (await q(`select likes_count, comments_count from posts where id = 'd1000000-0000-4000-8000-000000000001'`)).rows[0];
  ok(demoPost.likes_count === 3 && demoPost.comments_count === 3, 'demo post counters: ' + JSON.stringify(demoPost));
  const parent = (await q(`select replies_count, likes_count from comments where id = 'd2000000-0000-4000-8000-000000000001'`)).rows[0];
  ok(parent.replies_count === 1 && parent.likes_count === 2, 'demo comment counters: ' + JSON.stringify(parent));
  const alice = (await q(`select followers_count, following_count, posts_count, demo_seeded from profiles where id = $1`, [A])).rows[0];
  ok(alice.followers_count === 2 && alice.posts_count === 1 && alice.demo_seeded === true, 'alice has 2 demo followers: ' + JSON.stringify(alice));
  ok((await q(`select count(*)::int as n from notifications where user_id = $1 and is_demo`, [A])).rows[0].n === 2, 'two demo notifications for alice');
  const conv = (await q(`select id, title, last_message_preview from conversations where is_demo and created_by = $1`, [A])).rows[0];
  ok(!!conv && conv.title === 'Papillon Lounge 🦋', 'demo group chat exists');
  ok((await q(`select count(*)::int as n from messages where conversation_id = $1`, [conv.id])).rows[0].n === 5, 'demo chat has 5 messages');
  ok((await q(`select count(*)::int as n from conversation_members where conversation_id = $1`, [conv.id])).rows[0].n === 4, 'demo chat has 4 members');
  ok(conv.last_message_preview === 'Enjoy! ✨', 'demo chat preview: ' + conv.last_message_preview);

  // idempotent re-seed + second user
  await as(A, async () => { await q(`select demo_seed()`); });
  const aliceAgain = (await q(`select followers_count from profiles where id = $1`, [A])).rows[0];
  ok(aliceAgain.followers_count === 2, 're-seeding does not double counters');
  await as(B, async () => {
    await q(`select demo_seed()`);
    await q(`insert into post_likes (post_id, user_id) values ('d1000000-0000-4000-8000-000000000001', $1)`, [B]);
  });
  ok((await q(`select likes_count from posts where id = 'd1000000-0000-4000-8000-000000000001'`)).rows[0].likes_count === 4, 'real user can like demo posts');
  ok((await q(`select count(*)::int as n from posts where is_demo`)).rows[0].n === 6, 'demo posts are shared, not duplicated');
  ok((await q(`select count(*)::int as n from conversations where is_demo`)).rows[0].n === 2, 'each user gets their own demo group');
  ok((await q(`select count(*)::int as n from notifications where user_id = $1 and is_demo`, [B])).rows[0].n === 2, 'bob has demo notifications');

  // demo profiles cannot be used to chat
  await as(A, async () => {
    await expectError(() => q(`select get_or_create_direct_conversation('${DEMO_MIA}')`), /not found/i, 'demo profiles cannot be DMd');
    await expectError(() => q(`select create_group_conversation('x', array['${DEMO_MIA}']::uuid[])`), /at least one/i, 'demo profiles cannot join groups');
  });

  // clear from bob wipes demo data for everyone
  await as(B, async () => { await q(`select demo_clear()`); });
  ok((await q(`select count(*)::int as n from profiles where is_demo`)).rows[0].n === 0, 'demo profiles removed');
  ok((await q(`select count(*)::int as n from posts where is_demo`)).rows[0].n === 0, 'demo posts removed');
  ok((await q(`select count(*)::int as n from conversations where is_demo`)).rows[0].n === 0, 'demo conversations removed');
  ok((await q(`select count(*)::int as n from notifications where is_demo`)).rows[0].n === 0, 'demo notifications removed');
  ok((await q(`select count(*)::int as n from post_likes where post_id = 'd1000000-0000-4000-8000-000000000001'`)).rows[0].n === 0, 'real likes on demo posts removed');
  const a2 = (await q(`select followers_count, demo_seeded, posts_count from profiles where id = $1`, [A])).rows[0];
  ok(a2.followers_count === 0 && a2.demo_seeded === true && a2.posts_count === 1, 'alice counters restored, one-time seed flag kept, real post kept: ' + JSON.stringify(a2));
  const b2 = (await q(`select followers_count, demo_seeded from profiles where id = $1`, [B])).rows[0];
  ok(b2.followers_count === 0 && b2.demo_seeded === true, 'bob counters restored: ' + JSON.stringify(b2));
  ok((await q(`select count(*)::int as n from posts where id = $1`, [P1])).rows[0].n === 1, 'real content untouched by demo_clear');
  await as(A, async () => { await q(`select demo_seed()`); });
  ok((await q(`select count(*)::int as n from posts where is_demo`)).rows[0].n === 6, 'demo data can be re-seeded after clearing');

  // unread counts
  let dm;
  await as(B, async () => {
    dm = (await q(`select get_or_create_direct_conversation($1) as id`, [A])).rows[0].id;
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, 'new one')`, [dm, B]);
  });
  await as(A, async () => {
    const u = (await q(`select conversation_id, unread from get_unread_counts() where conversation_id = $1`, [dm])).rows;
    ok(u.length === 1 && u[0].unread === 1, 'unread count for new incoming message: ' + JSON.stringify(u));
    ok((await q(`select * from get_unread_counts() where conversation_id <> $1`, [dm])).rows.length === 0, 'demo chat starts fully read');
    await q(`update conversation_members set last_read_at = clock_timestamp() where conversation_id = $1 and user_id = $2`, [dm, A]);
    ok((await q(`select * from get_unread_counts()`)).rows.length === 0, 'unread cleared after reading');
  });
  await as(C, async () => {
    ok((await q(`select * from get_unread_counts()`)).rows.length === 0, 'outsiders have no unread counts for foreign chats');
  });
});

// ---------------------------------------------------------------------------
await scenario('realtime publication + replica identity', async () => {
  const tables = (await q(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  for (const t of ['messages', 'conversation_members', 'conversations', 'message_reactions', 'post_likes', 'comment_likes', 'comments', 'follows', 'notifications', 'posts', 'post_media', 'saved_posts', 'profiles']) {
    ok(tables.includes(t), `realtime publication includes ${t}`);
  }
  const ri = (await q(`select relname, relreplident from pg_class where relname in ('post_likes','follows','message_reactions','conversation_members')`)).rows;
  ok(ri.every((r) => r.relreplident === 'f'), 'replica identity full set for delete-filtered tables');
});

// ---------------------------------------------------------------------------
await scenario('pass 2: stories, highlights, pinned chats and settings', async () => {
  await addUsers(A, B, C);
  await as(B, async () => {
    await q(`insert into follows (follower_id, following_id, status) values ($1, $2, 'accepted')`, [B, A]);
  });
  const S1 = 'eeeeeeee-0000-4000-8000-000000000001';
  const S2 = 'eeeeeeee-0000-4000-8000-000000000002';
  const H1 = 'ffffffff-0000-4000-8000-000000000001';
  const path1 = `${A}/story1.jpg`;
  const path2 = `${A}/story2.jpg`;
  await as(A, async () => {
    await q(`insert into stories (id, author_id, kind, media_path, caption, expires_at) values ($1, $2, 'image', $3, 'hello', now() + interval '24 hours')`, [S1, A, path1]);
    await q(`insert into stories (id, author_id, kind, media_path, expires_at) values ($1, $2, 'image', $3, now() - interval '1 hour')`, [S2, A, path2]);
  });
  await as(B, async () => {
    const rows = (await q(`select id from stories`)).rows.map((r) => r.id);
    ok(rows.includes(S1) && !rows.includes(S2), 'follower sees the active story only: ' + JSON.stringify(rows));
  });
  await as(C, async () => {
    ok((await q(`select count(*)::int as n from stories`)).rows[0].n === 0, 'non-follower sees no stories');
  });
  await as(B, async () => {
    await expectError(() => q(`insert into stories (author_id, kind, media_path) values ($1, 'image', $2)`, [A, `${A}/x.jpg`]), /row-level security/i, 'cannot post a story for another user');
    await expectError(() => q(`insert into stories (author_id, kind, media_path, is_demo) values ($1, 'image', $2, true)`, [B, `${B}/x.jpg`]), /permission denied/i, 'cannot mark a story as demo');
  });
  await as(A, async () => {
    await q(`insert into story_highlights (id, owner_id, title, cover_story_id) values ($1, $2, 'Summer', $3)`, [H1, A, S2]);
    await q(`insert into highlight_items (highlight_id, story_id) values ($1, $2)`, [H1, S2]);
  });
  await as(B, async () => {
    const rows = (await q(`select id from stories`)).rows.map((r) => r.id);
    ok(rows.includes(S2), 'follower sees the expired story through its highlight');
    ok((await q(`select count(*)::int as n from story_highlights where id = $1`, [H1])).rows[0].n === 1, 'follower sees highlights');
    ok((await q(`select count(*)::int as n from highlight_items where highlight_id = $1`, [H1])).rows[0].n === 1, 'follower sees highlight items');
    await expectError(() => q(`insert into highlight_items (highlight_id, story_id) values ($1, $2)`, [H1, S1]), /row-level security/i, 'cannot add stories to someone else’s highlight');
    await q(`delete from stories where id = $1`, [S1]);
    ok((await q(`select count(*)::int as n from stories where id = $1`, [S1])).rows[0].n === 1, 'cannot delete someone else’s story (still there)');
  });
  await as(C, async () => {
    ok((await q(`select count(*)::int as n from story_highlights`)).rows[0].n === 0, 'non-follower cannot see highlights');
    ok((await q(`select count(*)::int as n from highlight_items`)).rows[0].n === 0, 'non-follower cannot see highlight items');
    ok((await q(`select count(*)::int as n from stories`)).rows[0].n === 0, 'non-follower still cannot see the archived story');
  });
  await q(`insert into storage.objects (bucket_id, name) values ('stories', $1), ('stories', $2)`, [path1, path2]);
  await as(B, async () => {
    const names = (await q(`select name from storage.objects where bucket_id = 'stories'`)).rows.map((r) => r.name);
    ok(names.includes(path1) && names.includes(path2), 'follower can read story media: ' + JSON.stringify(names));
  });
  await as(C, async () => {
    ok((await q(`select count(*)::int as n from storage.objects where bucket_id = 'stories'`)).rows[0].n === 0, 'non-follower cannot read story media');
  });
  ok((await q(`select count(*)::int as n from storage.buckets where id = 'stories'`)).rows[0].n === 1, 'stories bucket created');

  await as(A, async () => {
    await q(`update profiles set settings = $1 where id = $2`, [JSON.stringify({ butterflies: 6, animations: false, fontScale: 1.12 }), A]);
    ok((await q(`select settings->>'butterflies' as b from profiles where id = $1`, [A])).rows[0].b === '6', 'own appearance settings saved');
  });
  await as(B, async () => {
    await q(`update profiles set settings = '{}'::jsonb where id = $1`, [A]);
    ok((await q(`select settings->>'butterflies' as b from profiles where id = $1`, [A])).rows[0].b === '6', 'cannot change another user’s settings');
  });

  let dm;
  await as(B, async () => { dm = (await q(`select get_or_create_direct_conversation($1) as id`, [A])).rows[0].id; });
  let pinA = null;
  await as(A, async () => {
    await q(`update conversation_members set pinned_at = clock_timestamp() where conversation_id = $1 and user_id = $2`, [dm, A]);
    pinA = (await q(`select pinned_at from conversation_members where conversation_id = $1 and user_id = $2`, [dm, A])).rows[0].pinned_at;
    ok(pinA !== null, 'member can pin their own conversation');
  });
  await as(B, async () => {
    // B tries to pin their own row AND overwrite A's pin in the same statement pattern
    await q(`update conversation_members set pinned_at = clock_timestamp() where conversation_id = $1 and user_id = $2`, [dm, B]);
    await q(`update conversation_members set pinned_at = null where conversation_id = $1 and user_id = $2`, [dm, A]);
    const a = (await q(`select pinned_at from conversation_members where conversation_id = $1 and user_id = $2`, [dm, A])).rows[0].pinned_at;
    const b = (await q(`select pinned_at from conversation_members where conversation_id = $1 and user_id = $2`, [dm, B])).rows[0].pinned_at;
    ok(b !== null, 'member can pin their own conversation');
    ok(a !== null && String(a) === String(pinA), 'one member cannot overwrite the other’s pin state');
  });

  const tables = (await q(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).rows.map((r) => r.tablename);
  for (const t of ['stories', 'story_highlights', 'highlight_items']) ok(tables.includes(t), `realtime publication includes ${t}`);
});

// ---------------------------------------------------------------------------
await scenario('pass 3: butterfly species book + secret code claims', async () => {
  await addUsers(A, B);
  const species = (await q(`select key, tier, unlock_kind, hint from butterfly_species`)).rows;
  ok(species.length === 16, '16 species seeded, got ' + species.length);
  const tiers = {};
  for (const s of species) tiers[s.tier] = (tiers[s.tier] || 0) + 1;
  ok(tiers.common === 6 && tiers.rare === 6 && tiers.legendary === 4, 'tier split 6/6/4: ' + JSON.stringify(tiers));
  const kinds = {};
  for (const s of species) kinds[s.unlock_kind] = (kinds[s.unlock_kind] || 0) + 1;
  ok(kinds.code === 6 && kinds.moment === 5 && kinds.phrase === 5, 'unlock kinds 6 codes / 5 moments / 5 phrases: ' + JSON.stringify(kinds));
  ok(species.every((s) => s.hint.length > 0), 'every locked entry shows a hint');

  await as(A, async () => {
    ok((await q(`select claim_secret_code('frog_choir') as r`)).rows[0].r === true, 'first code claim grants the butterfly');
    ok((await q(`select claim_secret_code('frog_choir') as r`)).rows[0].r === false, 'second claim of the same code is a no-op');
    ok((await q(`select claim_secret_code('not_a_code') as r`)).rows[0].r === false, 'unknown code rejected');
    ok((await q(`select claim_secret_code(null) as r`)).rows[0].r === false, 'null code rejected');
    await expectError(() => q(`insert into collection_unlocks (user_id, item_kind, item_key) values ($1, 'butterfly', 'star_wish')`, [A]), /permission denied/i, 'clients cannot write unlocks directly');
    const mine = (await q(`select item_key from collection_unlocks`)).rows;
    ok(mine.length === 1 && mine[0].item_key === 'frog_choir', 'alice only sees her own unlocks: ' + JSON.stringify(mine));
  });
  await as(B, async () => {
    ok((await q(`select claim_secret_code('frog_choir') as r`)).rows[0].r === true, 'each account claims its own copy');
    ok((await q(`select item_key from collection_unlocks`)).rows.length === 1, 'bob sees only his unlock');
  });
  ok((await q(`select count(*)::int as n from collection_unlocks where item_key = 'frog_choir'`)).rows[0].n === 2, 'one row per account, no dupes');
});

// ---------------------------------------------------------------------------
await scenario('pass 3: phrase + voice-note unlocks are server-checked', async () => {
  await addUsers(A, B);
  // Configure phrases exactly like the project owner will (pasted INSERTs).
  await q(`insert into unlock_phrases (phrase, butterfly_key) values ($1, $2), ($3, $4)`,
    ['hello nean', 'phrase_1', 'see you soon', 'phrase_2']);
  await q(`update unlock_phrases set enabled = false where phrase = $1`, ['see you soon']);

  const unlocked = async (uid, key) =>
    (await q(`select count(*)::int as n from collection_unlocks where user_id = $1 and item_key = $2`, [uid, key])).rows[0].n;

  let conv;
  await as(A, async () => { conv = (await q(`select get_or_create_direct_conversation($1) as id`, [B])).rows[0].id; });

  await as(A, async () => {
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, $3)`, [conv, A, '  Hello   NEAN ']);
    ok((await unlocked(A, 'phrase_1')) === 1, 'phrase unlocks on normalized match (case + spaces)');
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, $3)`, [conv, A, 'hello nean']);
    ok((await unlocked(A, 'phrase_1')) === 1, 'repeating a phrase never dupes the unlock');
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, $3)`, [conv, A, 'see you soon']);
    ok((await unlocked(A, 'phrase_2')) === 0, 'disabled phrase does not unlock');
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, $3)`, [conv, A, 'nothing special here']);
    ok((await unlocked(A, 'phrase_1')) === 1 && (await unlocked(A, 'first_voice')) === 0, 'ordinary messages unlock nothing');
  });

  // demo voice notes must not unlock anything (superuser sets is_demo)
  await q(`insert into messages (conversation_id, sender_id, kind, is_demo) values ($1, $2, 'voice', true)`, [conv, A]);
  ok((await unlocked(A, 'first_voice')) === 0, 'demo voice note grants nothing');

  await as(A, async () => {
    await q(`insert into messages (conversation_id, sender_id, kind) values ($1, $2, 'voice')`, [conv, A]);
  });
  ok((await unlocked(A, 'first_voice')) === 1, 'first real voice note unlocks Voicewing');

  await as(B, async () => {
    await q(`insert into messages (conversation_id, sender_id, body) values ($1, $2, $3)`, [conv, B, 'Hello NEAN']);
  });
  ok((await unlocked(B, 'phrase_1')) === 1, 'phrase unlocks are per-user');
  ok((await unlocked(A, 'phrase_1')) === 1, 'bob’s phrase does not touch alice’s book');
});

// ---------------------------------------------------------------------------
await scenario('pass 3: local-time unlock windows (early bird, golden hour, full moon)', async () => {
  await addUsers(A, B);

  const lh = (await q(`select local_hour($1::timestamptz, 'Asia/Kolkata') as h`, ['2026-06-01 01:30:00+00'])).rows[0].h;
  ok(lh === 7, 'local_hour converts UTC → Asia/Kolkata (got ' + lh + ')');

  ok((await q(`select is_golden_hour_local($1::timestamptz, 'UTC') as g`, ['2026-06-01 19:10:00+00'])).rows[0].g === true, 'June 19:10 UTC is within 45 min of the June sunset');
  ok((await q(`select is_golden_hour_local($1::timestamptz, 'UTC') as g`, ['2026-06-01 12:00:00+00'])).rows[0].g === false, 'noon is not golden hour');
  ok((await q(`select is_golden_hour_local($1::timestamptz, 'UTC') as g`, ['2026-12-25 17:30:00+00'])).rows[0].g === true, 'December 17:30 UTC is golden hour');

  // Known full moon: 2024-01-25 16:57 UTC — night in Tokyo, day in UTC.
  ok((await q(`select is_full_moon_local($1::timestamptz, 'Asia/Tokyo') as f`, ['2024-01-25 16:57:00+00'])).rows[0].f === true, 'full moon at local night unlocks');
  ok((await q(`select is_full_moon_local($1::timestamptz, 'UTC') as f`, ['2024-01-25 16:57:00+00'])).rows[0].f === false, 'same full moon, daytime in UTC → no unlock');
  ok((await q(`select is_full_moon_local($1::timestamptz, 'UTC') as f`, ['2024-01-11 11:57:00+00'])).rows[0].f === false, 'new moon never unlocks');

  await q(`update profiles set timezone = 'Asia/Kolkata' where id = $1`, [A]);
  // Temporarily hand the test the internal time-travel variant (rolled back with the scenario).
  await q(`grant execute on function public.claim_early_bird_at(timestamptz) to authenticated`);
  await as(A, async () => {
    ok((await q(`select claim_early_bird_at($1::timestamptz) as r`, ['2026-06-01 06:30:00+05:30'])).rows[0].r === true, 'claim inside 06:00–10:00 local grants');
    ok((await q(`select claim_early_bird_at($1::timestamptz) as r`, ['2026-06-01 07:00:00+05:30'])).rows[0].r === false, 'early bird is once ever');
  });
  await as(B, async () => {
    ok((await q(`select claim_early_bird_at($1::timestamptz) as r`, ['2026-06-01 12:00:00+00'])).rows[0].r === false, 'noon UTC (no timezone saved → UTC) is outside the window');
  });
  await q(`revoke execute on function public.claim_early_bird_at(timestamptz) from authenticated`);
  await as(A, async () => {
    await expectError(() => q(`select claim_early_bird_at(now())`), /permission denied/i, 'time-travel variant is never client-callable');
    const r = (await q(`select claim_early_bird() as r`)).rows[0].r;
    ok(typeof r === 'boolean', 'public early-bird claim runs (real clock, got ' + r + ')');
  });
  ok((await q(`select count(*)::int as n from collection_unlocks where item_key = 'early_bird'`)).rows[0].n === 1, 'exactly one early-bird unlock exists');
});

// ---------------------------------------------------------------------------
await scenario('pass 3: sealed capsules stay sealed until their date', async () => {
  await addUsers(A, B);
  const PM = '99999999-0000-4000-8000-000000000001';
  const MM = '99999999-0000-4000-8000-000000000002';
  const storagePath = `${A}/${PM}/secret.jpg`;
  let conv;

  await as(A, async () => {
    conv = (await q(`select get_or_create_direct_conversation($1) as id`, [B])).rows[0].id;
    // Sealed post: placeholder caption in posts, real content in capsule_contents.
    await q(`insert into posts (id, author_id, caption, is_sealed, sealed_until) values ($1, $2, '', true, now() + interval '7 days')`, [PM, A]);
    await q(`insert into storage.objects (bucket_id, name) values ('posts', $1)`, [storagePath]);
    await q(`insert into capsule_contents (subject_kind, post_id, body, media, sealed_until, created_by)
      values ('post', $1, $2, $3::jsonb, now() + interval '7 days', $4)`,
      [PM, 'the birthday surprise', JSON.stringify([{ path: storagePath, kind: 'image', position: 0, filter: 'none' }]), A]);
    // Sealed message: placeholder bubble, real text in capsule_contents.
    await q(`insert into messages (id, conversation_id, sender_id, body, sealed_until) values ($1, $2, $3, $4, now() + interval '7 days')`,
      [MM, conv, A, 'Sealed capsule']);
    await q(`insert into capsule_contents (subject_kind, message_id, body, sealed_until, created_by)
      values ('message', $1, $2, now() + interval '7 days', $3)`, [MM, 'the real secret', A]);

    await expectError(() => q(`insert into posts (author_id, caption, is_sealed) values ($1, 'x', true)`, [A]), /future open date/i, 'sealed post without a future date is rejected');
    const unsealed = (await q(`insert into posts (author_id, caption, is_sealed, sealed_until) values ($1, 'x', false, now() + interval '1 day') returning sealed_until`, [A])).rows[0];
    ok(unsealed.sealed_until === null, 'an unsealed post silently drops any date');
  });

  await as(B, async () => {
    const p = (await q(`select caption, is_sealed from posts where id = $1`, [PM])).rows[0];
    ok(p && p.is_sealed === true && p.caption === '', 'bob sees the cocoon card, not the content');
    ok((await q(`select id from capsule_contents where post_id = $1`, [PM])).rows.length === 0, 'bob cannot read sealed post content');
    ok((await q(`select id from capsule_contents where message_id = $1`, [MM])).rows.length === 0, 'bob cannot read sealed message content');
    ok((await q(`select name from storage.objects where bucket_id = 'posts'`)).rows.length === 0, 'bob cannot fetch sealed media from storage');
    ok((await q(`select body from messages where id = $1`, [MM])).rows[0].body !== 'the real secret', 'recipient sees a placeholder bubble');
    const n = (await q(`select body from notifications where message_id = $1`, [MM])).rows;
    ok(n.length === 1 && !n[0].body.includes('real secret'), 'notification preview never leaks the sealed body');
    ok((await q(`select open_capsule('post', $1) as r`, [PM])).rows[0].r === false, 'cannot open the post before its date');
    ok((await q(`select open_capsule('message', $1) as r`, [MM])).rows[0].r === false, 'cannot open the message before its date');
    await expectError(() => q(`insert into capsule_contents (subject_kind, post_id, body, sealed_until, created_by) values ('post', $1, 'evil', now() + interval '1 day', $2)`, [PM, A]), /row-level security/i, 'cannot attach content to someone else’s post');
    await expectError(() => q(`insert into capsule_contents (subject_kind, post_id, body, sealed_until, created_by) values ('post', $1, 'evil', now() - interval '1 day', $2)`, [PM, A]), /row-level security|capsule_subject_check/i, 'cannot create an already-open capsule');
  });

  await as(A, async () => {
    ok((await q(`select body from capsule_contents where post_id = $1`, [PM])).rows[0].body === 'the birthday surprise', 'the author can read their own sealed content early');
    ok((await q(`select open_capsule('post', $1) as r`, [PM])).rows[0].r === false, 'even the author cannot materialize it early');
  });

  // Time passes — the owner backdates the open date (rolled back with the scenario).
  await q(`update capsule_contents set created_at = now() - interval '2 minutes', sealed_until = now() - interval '1 minute'`);

  await as(B, async () => {
    ok((await q(`select open_capsule('post', $1) as r`, [PM])).rows[0].r === true, 'at its date, anyone who can see the post can open it');
    const p = (await q(`select caption, is_sealed, sealed_until from posts where id = $1`, [PM])).rows[0];
    ok(p.caption === 'the birthday surprise' && p.is_sealed === false && p.sealed_until === null, 'content materialized into the post');
    ok((await q(`select id from post_media where post_id = $1`, [PM])).rows.length === 1, 'media rows restored from the capsule');
    ok((await q(`select name from storage.objects where bucket_id = 'posts'`)).rows.length === 1, 'media fetchable after opening');
    ok((await q(`select open_capsule('post', $1) as r`, [PM])).rows[0].r === true, 'second open is a harmless no-op');
    ok((await q(`select open_capsule('message', $1) as r`, [MM])).rows[0].r === true, 'the sealed message opens too');
    ok((await q(`select body from messages where id = $1`, [MM])).rows[0].body === 'the real secret', 'message text revealed to the recipient');
    ok((await q(`select opened_at is not null as o from capsule_contents where message_id = $1`, [MM])).rows[0].o === true, 'open timestamp recorded');
  });

  await addUsers(C);
  await as(C, async () => {
    ok((await q(`select open_capsule('message', $1) as r`, [MM])).rows[0].r === false, 'non-members cannot open chat capsules');
    const m = (await q(`select body from messages where id = $1`, [MM])).rows[0];
    ok(!m || m.body !== 'the real secret', 'non-members never see the message content');
  });
});

// ---------------------------------------------------------------------------
await scenario('pass 3: birthday + timezone on profiles', async () => {
  await addUsers(A, B);
  const F = '77777777-0000-4000-8000-000000000001';
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'zoe@test.dev', $2)`,
    [F, JSON.stringify({ username: 'zoe', display_name: 'Zoe', birthday_month: '7', birthday_day: '21', timezone: 'Europe/Paris' })]);
  const zoe = (await q(`select birthday_month, birthday_day, timezone, birthday_asked from profiles where id = $1`, [F])).rows[0];
  ok(zoe.birthday_month === 7 && zoe.birthday_day === 21, 'birthday copied from signup metadata');
  ok(zoe.timezone === 'Europe/Paris' && zoe.birthday_asked === true, 'timezone saved; new signups skip the prompt');

  const G = '77777777-0000-4000-8000-000000000002';
  await q(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'gus@test.dev', $2)`,
    [G, JSON.stringify({ username: 'gus', birthday_month: '13', birthday_day: '5' })]);
  const gus = (await q(`select birthday_month, birthday_asked from profiles where id = $1`, [G])).rows[0];
  ok(gus.birthday_month === null && gus.birthday_asked === false, 'impossible birthday ignored, prompt stays pending');

  await as(A, async () => {
    ok((await q(`update profiles set birthday_month = 3, birthday_day = 14, timezone = 'Asia/Kolkata' where id = $1`, [A])).affectedRows === 1, 'own birthday + timezone editable');
    ok((await q(`update profiles set birthday_day = 5 where id = $1`, [B])).affectedRows === 0, 'cannot set someone else’s birthday');
    await expectError(() => q(`update profiles set birthday_month = 13 where id = $1`, [A]), /profiles_birthday_check|check constraint/i, 'impossible date rejected by the constraint');
  });
});

// ---------------------------------------------------------------------------
await scenario('pass 3: notifications accept the new types', async () => {
  await addUsers(A);
  await q(`insert into notifications (user_id, type, body) values ($1, 'unlock', 'New butterfly')`, [A]);
  await q(`insert into notifications (user_id, type, body) values ($1, 'water', 'Your garden was watered')`, [A]);
  await expectError(() => q(`insert into notifications (user_id, type, body) values ($1, 'nonsense', 'x')`, [A]), /notifications_type_check|check constraint/i, 'unknown type still rejected');
  const types = (await q(`select type from notifications where user_id = $1 order by type`, [A])).rows.map((r) => r.type);
  ok(types.join(',') === 'unlock,water', 'new notification types stored: ' + types.join(','));
});

// ---------------------------------------------------------------------------
// PASS 4 — garden, close garden, butterfly messenger
// ---------------------------------------------------------------------------
const G1 = 'aaaaaaaa-1111-4000-8000-000000000001';
const G2 = 'aaaaaaaa-1111-4000-8000-000000000002';
const G3 = 'aaaaaaaa-1111-4000-8000-000000000003';
const G4 = 'aaaaaaaa-1111-4000-8000-000000000004';

await scenario('pass 4: garden plants 3 latest posts and waters once per local day', async () => {
  await addUsers(A, B, C);
  const posts = [G1, G2, G3, G4];
  for (let i = 0; i < posts.length; i++) {
    await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, $3)`, [posts[i], A, 'post ' + i]));
  }
  // Backdate: posts[0] is the newest, posts[3] the oldest (test role is superuser here).
  for (let i = 0; i < posts.length; i++) {
    await q(`update posts set created_at = now() - ($2 || ' minutes')::interval where id = $1`, [posts[i], String(i * 10)]);
  }
  // B follows A (accepted) so B is an accepted follower; C does not.
  await as(B, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [B, A]));

  const flowers = (await q(`select key, name from flower_species order by sort`)).rows;
  ok(flowers.length === 5, 'five flowers seeded (' + flowers.map((f) => f.name).join(', ') + ')');
  ok(['black_rose', 'purple_tulip', 'brown_rose', 'pink_tulip', 'red_rose'].every((k) => flowers.some((f) => f.key === k)), 'black rose, purple tulip, brown rose, pink tulip and red rose exist');

  let potA;
  const g1 = (await as(A, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(g1.ok === true && g1.is_owner === true, 'owner can open their garden');
  ok(Array.isArray(g1.pots) && g1.pots.length === 3, 'garden shows exactly 3 pots (' + (g1.pots || []).length + ')');
  ok(g1.pots.map((p) => p.post_id).sort().join(',') === [G1, G2, G3].sort().join(','), 'pots hold the 3 latest posts, not the 4th');
  ok(new Set(g1.pots.map((p) => p.flower_key)).size === 3, 'the three pots grow three different flowers');
  ok(g1.pots.every((p) => flowers.some((f) => f.key === p.flower_key)), 'each pot has a real flower type');
  ok(g1.pots.every((p) => p.waters === 0 && p.stage === 0), 'new pots start as seeds at 0 waters');
  potA = g1.pots.find((p) => p.post_id === G1);
  const flowerName = potA.flower_name;

  // A non-follower cannot water and is not told they can.
  const g1c = (await as(C, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(g1c.ok === true && g1c.is_owner === false, 'a public garden is visible to non-followers');
  ok(g1c.pots.every((p) => p.can_water === false), 'non-followers cannot water');
  const deny = (await as(C, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
  ok(deny.ok === false && deny.error === 'not_allowed', 'watering as a non-follower is rejected');

  // Accepted follower B waters: +1, notification, once per day.
  const w1 = (await as(B, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
  ok(w1.ok === true && w1.waters === 1 && w1.stage === 1 && !w1.bloomed, 'accepted follower waters the flower (waters=1, sprout)');
  const w1b = (await as(B, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
  ok(w1b.ok === false && w1b.error === 'already_watered', 'the same friend cannot water the same flower twice in one day');
  const wn = (await q(`select type, actor_id, post_id, body from notifications where user_id = $1 and type = 'water'`, [A])).rows;
  ok(wn.length === 1 && wn[0].actor_id === B && wn[0].post_id === G1 && /watered your/i.test(wn[0].body), 'watering notifies the owner in Activity');

  // Owner can water too, once per day.
  const wa = (await as(A, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
  ok(wa.ok === true && wa.waters === 2, 'owner can water their own flower');
  const wa2 = (await as(A, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
  ok(wa2.ok === false && wa2.error === 'already_watered', 'owner also limited to once per day');
  const selfNotifs = (await q(`select count(*)::int as n from notifications where user_id = $1 and actor_id = $1 and type = 'water'`, [A])).rows[0].n;
  ok(selfNotifs === 0, 'watering your own flower does not send you a notification');

  // Move the day forward until the flower blooms.
  let last = wa;
  for (let day = 0; day < 9; day++) {
    await q(`update garden_waterings set water_day = water_day - 1`);
    last = (await as(B, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r;
    if (last.bloomed) break;
  }
  ok(last.ok === true && last.waters === 10 && last.bloomed === true, '10 total waters bring the flower to full bloom');
  ok(last.unlocked === true && last.flower_key === potA.flower_key, 'blooming unlocks the flower into the collection');
  const unlocks = (await q(`select item_kind, item_key, source from collection_unlocks where user_id = $1 and item_kind = 'flower'`, [A])).rows;
  ok(unlocks.length === 1 && unlocks[0].item_key === potA.flower_key, 'exactly one flower unlock recorded (' + JSON.stringify(unlocks) + ')');

  // Bloomed pot is gone; the 4th latest post takes the freed slot with a new type.
  const g2 = (await as(A, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(g2.pots.length === 3, 'garden still shows 3 pots after a bloom');
  ok(!g2.pots.some((p) => p.post_id === G1), 'the bloomed pot is freed');
  ok(g2.pots.some((p) => p.post_id === G4), 'the next latest post (4th) moves into the freed pot');
  const newer = g2.pots.find((p) => p.post_id === G4);
  ok(newer.flower_key !== potA.flower_key, 'the newly freed pot grows a flower type the owner does not own yet');
  ok(g2.flowers_owned === 1 && g2.flowers_total === 5, 'garden progress reports 1 of 5 flowers grown');
  ok((await as(B, () => q(`select water_pot($1) as r`, [potA.id]))).rows[0].r.error === 'bloomed', 'a bloomed pot cannot be watered any more');

  // A private account's garden is only visible to accepted followers.
  await as(A, () => q(`update profiles set is_private = true where id = $1`, [A]));
  const privC = (await as(C, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(privC.ok === false && privC.error === 'not_visible', 'private garden hidden from non-followers');
  const privB = (await as(B, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(privB.ok === true && privB.is_owner === false, 'private garden still visible to accepted followers');

  // Blocking hides the garden and stops watering.
  await as(A, () => q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [A, B]));
  const blocked = (await as(B, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(blocked.ok === false, 'blocked followers cannot see the garden');
  const bw = (await as(B, () => q(`select water_pot($1) as r`, [newer.id]))).rows[0].r;
  ok(bw.ok === false && bw.error === 'not_allowed', 'blocked followers cannot water');
});

await scenario('pass 4: flowers never duplicate — only unowned types are planted', async () => {
  await addUsers(A);
  // Pretend A already owns 4 of the 5 flowers.
  await q(`insert into collection_unlocks (user_id, item_kind, item_key, source) values
    ($1, 'flower', 'black_rose', 'test'), ($1, 'flower', 'purple_tulip', 'test'),
    ($1, 'flower', 'brown_rose', 'test'), ($1, 'flower', 'pink_tulip', 'test')`, [A]);
  for (let i = 1; i <= 3; i++) {
    await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, 'p')`, [
      'aaaaaaaa-2222-4000-8000-00000000000' + i, A
    ]));
  }
  const g = (await as(A, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(g.pots.length === 3, 'three pots planted');
  ok(g.pots.every((p) => p.flower_key === 'red_rose'), 'only the one unowned flower type is planted while it is growing (' + g.pots.map((p) => p.flower_key).join(',') + ')');
  // After A owns all five, pots still plant (decoration only) and no unlock can duplicate.
  await q(`insert into collection_unlocks (user_id, item_kind, item_key, source) values ($1, 'flower', 'red_rose', 'test')`, [A]);
  ok((await q(`select grant_collection_unlock($1, 'flower', 'red_rose', 'test') as r`, [A])).rows[0].r === false, 'granting an owned flower again is a no-op');
});

await scenario('pass 4: midnight moonflower and dawn seed are local-time, once-per-day', async () => {
  await addUsers(A, B);
  await q(`update profiles set timezone = 'UTC' where id = $1`, [A]);
  await q(`grant execute on function public.claim_midnight_bloom_at(timestamptz) to authenticated`);
  await q(`grant execute on function public.claim_early_seed_at(timestamptz) to authenticated`);

  await as(A, async () => {
    ok((await q(`select claim_midnight_bloom_at($1::timestamptz) as r`, ['2026-06-01 01:30:00+00'])).rows[0].r === true, '00:00–03:00 local claims the midnight moonflower');
    ok((await q(`select claim_midnight_bloom_at($1::timestamptz) as r`, ['2026-06-01 02:59:00+00'])).rows[0].r === false, 'the moonlight butterfly is only granted once');
    ok((await q(`select claim_midnight_bloom_at($1::timestamptz) as r`, ['2026-06-01 03:00:00+00'])).rows[0].r === false, '03:00 is too late for the moonflower');
    ok((await q(`select claim_midnight_bloom_at($1::timestamptz) as r`, ['2026-06-01 23:00:00+00'])).rows[0].r === false, '23:00 is too early for the moonflower');
  });
  ok((await q(`select count(*)::int as n from collection_unlocks where user_id = $1 and item_key = 'midnight_bloom'`, [A])).rows[0].n === 1, 'midnight_bloom butterfly stored');

  // One own post -> one pot at waters 0.
  await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, 'seed post')`, [G1, A]));
  const noon = (await as(B, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-01 12:00:00+00']))).rows[0].r;
  ok(noon.ok === false && noon.error === 'outside_window', 'noon is outside the dawn-seed window');
  const noPots = (await as(B, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-01 07:00:00+00']))).rows[0].r;
  ok(noPots.ok === false && noPots.error === 'no_pots', 'the dawn seed needs a growing flower');
  const seed0 = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-01 07:00:00+00']))).rows[0].r;
  ok(seed0.ok === true && seed0.waters === 1, 'a dawn seed advances the flower from seed to sprout (0 → 1)');
  const seedDup = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-01 08:30:00+00']))).rows[0].r;
  ok(seedDup.ok === false && seedDup.error === 'already_claimed', 'only one dawn seed per local day');
  const seedNext = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-02 06:15:00+00']))).rows[0].r;
  ok(seedNext.ok === true && seedNext.waters === 3, 'next day the seed advances the next whole stage (1 → 3)');
  const seedLate = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-03 10:00:00+00']))).rows[0].r;
  ok(seedLate.ok === false && seedLate.error === 'outside_window', '10:00 is outside the dawn window');
  const seed3 = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-03 09:59:00+00']))).rows[0].r;
  ok(seed3.ok === true && seed3.waters === 6, '03 → 06 bud stage');
  const seed4 = (await as(A, () => q(`select claim_early_seed_at($1::timestamptz) as r`, ['2026-06-04 07:00:00+00']))).rows[0].r;
  ok(seed4.ok === true && seed4.waters === 10 && seed4.bloomed === true && seed4.unlocked === true, 'the final nudge blooms the flower and unlocks it');

  // Time-travel variants are not client-callable.
  await q(`revoke execute on function public.claim_midnight_bloom_at(timestamptz) from authenticated`);
  await q(`revoke execute on function public.claim_early_seed_at(timestamptz) from authenticated`);
  await as(A, async () => {
    await expectError(() => q(`select claim_midnight_bloom_at(now())`), /permission denied/i, 'claim_midnight_bloom_at is not client-callable');
    await expectError(() => q(`select claim_early_seed_at(now())`), /permission denied/i, 'claim_early_seed_at is not client-callable');
    const r = (await q(`select get_garden($1) as g`, [A])).rows[0].g;
    ok(typeof r.seed_available === 'boolean' && typeof r.moonflower === 'boolean', 'public garden snapshot exposes window flags');
  });
});

await scenario('pass 4: birthday candles — followers, once per year, only on the birthday', async () => {
  await addUsers(A, B, C);
  await q(`update profiles set timezone = 'UTC', birthday_month = extract(month from (now() at time zone 'UTC'))::int, birthday_day = extract(day from (now() at time zone 'UTC'))::int where id = $1`, [A]);
  await as(B, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [B, A]));
  await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, 'cake')`, [G1, A]));

  const gb = (await as(B, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(gb.birthday.is_today === true && gb.birthday.can_drop === true && gb.birthday.dropped === false && gb.birthday.candles === 0, 'accepted follower sees a droppable birthday cake');
  const ga = (await as(A, () => q(`select get_garden($1) as g`, [A]))).rows[0].g;
  ok(ga.birthday.is_today === true && ga.birthday.can_drop === false, 'owner sees the cake but cannot drop a candle on it');

  const d1 = (await as(B, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(d1.ok === true && d1.candles === 1, 'follower drops a candle');
  const d1b = (await as(B, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(d1b.ok === false && d1b.error === 'already', 'same friend cannot drop a second candle this year');
  const dC = (await as(C, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(dC.ok === false && dC.error === 'not_allowed', 'non-followers cannot drop candles');
  const dSelf = (await as(A, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(dSelf.ok === false && dSelf.error === 'self', 'you cannot drop a candle on your own cake');
  const gc = (await q(`select type, actor_id, user_id, body from notifications where type = 'candle'`)).rows;
  ok(gc.length === 1 && gc[0].actor_id === B && gc[0].user_id === A && /birthday candle/i.test(gc[0].body), 'candle notification lands in Activity');

  // Not their birthday -> rejected; other year allowed.
  await q(`update birthday_candles set year = year - 1`);
  await as(C, () => q(`insert into follows (follower_id, following_id) values ($1, $2) on conflict do nothing`, [C, A]));
  const dC2 = (await as(C, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(dC2.ok === true && dC2.candles === 1, 'a second friend adds a candle this year; last year’s candle does not count or block');
  await q(`update profiles set birthday_month = case when extract(month from (now() at time zone 'UTC'))::int = 1 then 2 else 1 end where id = $1`, [A]);
  const dOff = (await as(B, () => q(`select drop_birthday_candle($1) as r`, [A]))).rows[0].r;
  ok(dOff.ok === false && dOff.error === 'not_birthday', 'no candles when it is not their birthday');
});

await scenario('pass 4: butterfly messenger notes — friends, 200 chars, 30 per day', async () => {
  await addUsers(A, B, C, D);
  await as(A, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [A, B])); // A is an accepted follower of B
  await q(`update profiles set timezone = 'UTC' where id = $1`, [A]);

  const first = (await as(A, () => q(`select send_butterfly_note($1, $2) as r`, [B, '  Hello from my garden 🦋  ']))).rows[0].r;
  ok(first.ok === true && typeof first.id === 'string' && first.remaining === 29, 'friend sends a butterfly note (remaining 29)');
  const note = (await q(`select sender_id, recipient_id, body, read_at from butterfly_notes where id = $1`, [first.id])).rows[0];
  ok(note.sender_id === A && note.recipient_id === B && note.body === 'Hello from my garden 🦋' && note.read_at === null, 'note is trimmed and stored');
  const nn = (await q(`select type, actor_id, user_id, note_id, body from notifications where note_id = $1`, [first.id])).rows[0];
  ok(nn && nn.type === 'note' && nn.actor_id === A && nn.user_id === B && /butterfly note/i.test(nn.body), 'Activity fallback notification is created with the note id');

  // Only sender + recipient can read the note.
  ok((await as(A, () => q(`select count(*)::int as n from butterfly_notes where id = $1`, [first.id]))).rows[0].n === 1, 'sender can read their note');
  ok((await as(B, () => q(`select count(*)::int as n from butterfly_notes where id = $1`, [first.id]))).rows[0].n === 1, 'recipient can read their note');
  ok((await as(C, () => q(`select count(*)::int as n from butterfly_notes where id = $1`, [first.id]))).rows[0].n === 0, 'a stranger cannot read the note');

  // Read receipt only for the recipient.
  ok((await as(A, () => q(`select read_butterfly_note($1) as r`, [first.id]))).rows[0].r === false, 'sender cannot mark the note read');
  ok((await as(B, () => q(`select read_butterfly_note($1) as r`, [first.id]))).rows[0].r === true, 'recipient marks the note read');
  ok((await q(`select read_at from butterfly_notes where id = $1`, [first.id])).rows[0].read_at !== null, 'read_at persisted');

  // Validation.
  const selfNote = (await as(A, () => q(`select send_butterfly_note($1, 'me') as r`, [A]))).rows[0].r;
  ok(selfNote.ok === false && selfNote.error === 'self', 'cannot note yourself');
  const stranger = (await as(C, () => q(`select send_butterfly_note($1, 'hi') as r`, [B]))).rows[0].r;
  ok(stranger.ok === false && stranger.error === 'not_friends', 'strangers cannot send notes');
  const empty = (await as(A, () => q(`select send_butterfly_note($1, '   ') as r`, [B]))).rows[0].r;
  ok(empty.ok === false && empty.error === 'empty', 'empty notes are rejected');
  const long = (await as(A, () => q(`select send_butterfly_note($1, $2) as r`, [B, 'x'.repeat(201)]))).rows[0].r;
  ok(long.ok === false && long.error === 'too_long', '201 characters is rejected');
  const exact = (await as(A, () => q(`select send_butterfly_note($1, $2) as r`, [B, 'y'.repeat(200)]))).rows[0].r;
  ok(exact.ok === true && exact.remaining === 28, 'exactly 200 characters is allowed');
  // Direct inserts are not permitted (RPC only).
  await expectError(() => as(A, () => q(`insert into butterfly_notes (sender_id, recipient_id, body) values ($1, $2, 'raw')`, [A, B])), /permission denied/i, 'clients cannot insert notes directly');

  // Daily cap: 30 per sender per local day (2 already sent).
  let okCount = 0;
  let limitHit = null;
  for (let i = 0; i < 29; i++) {
    const r = (await as(A, () => q(`select send_butterfly_note($1, $2) as r`, [B, 'note ' + i]))).rows[0].r;
    if (r.ok) okCount++;
    else limitHit = r;
  }
  ok(okCount === 28 && limitHit && limitHit.error === 'limit', 'only 28 more notes are allowed after the first 2 (30/day cap)');
  // A blocked recipient: B blocks D, so D cannot send a note to B.
  await as(B, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [B, D]));
  await as(B, () => q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [B, D]));
  const blockedNote = (await as(D, () => q(`select send_butterfly_note($1, 'hi') as r`, [B]))).rows[0].r;
  ok(blockedNote.ok === false && blockedNote.error === 'blocked', 'blocked people cannot send notes');
  // Next local day: the cap resets.
  await q(`update butterfly_notes set created_at = created_at - interval '1 day' where sender_id = $1`, [A]);
  const nextDay = (await as(A, () => q(`select send_butterfly_note($1, 'a fresh morning') as r`, [B]))).rows[0].r;
  ok(nextDay.ok === true && nextDay.remaining === 29, 'the 30/day cap resets on the next local day');
});

await scenario('pass 4: close garden list + close-audience stories', async () => {
  await addUsers(A, B, C, D);
  // B and C follow A (accepted); D does not.
  await as(B, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [B, A]));
  await as(C, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [C, A]));
  const S_CLOSE = 'eeeeeeee-0000-4000-8000-000000000001';
  const S_NORMAL = 'eeeeeeee-0000-4000-8000-000000000002';
  const S_EXPIRED = 'eeeeeeee-0000-4000-8000-000000000003';

  // Only accepted followers can join the list; only the owner can edit it.
  await expectError(() => as(A, () => q(`insert into close_garden_friends (owner_id, friend_id) values ($1, $2)`, [A, D])),
    /row-level security|violates/i, 'a non-follower cannot join the Close garden list');
  await expectError(() => as(B, () => q(`insert into close_garden_friends (owner_id, friend_id) values ($1, $2)`, [A, B])),
    /row-level security|violates/i, 'others cannot edit someone else’s Close garden list');
  await as(A, () => q(`insert into close_garden_friends (owner_id, friend_id) values ($1, $2)`, [A, B]));
  await expectError(() => as(A, () => q(`insert into close_garden_friends (owner_id, friend_id) values ($1, $2)`, [A, D])),
    /row-level security|violates/i, 'a non-follower is rejected on insert');
  const listA = (await as(A, () => q(`select friend_id from close_garden_friends where owner_id = $1`, [A]))).rows.map((r) => r.friend_id);
  ok(listA.length === 1 && listA[0] === B, 'A’s Close garden list contains only B');
  ok((await as(B, () => q(`select count(*)::int as n from close_garden_friends`))).rows[0].n === 0, 'friends cannot read someone else’s Close garden list');
  // The friend must be a follower: D is not following A, so the second insert was rejected above.
  const listCount = (await q(`select count(*)::int as n from close_garden_friends where owner_id = $1`, [A])).rows[0].n;
  ok(listCount === 1, 'failed insert left the list untouched');

  const mk = (id, author, audience, expires) => as(author, () => q(
    `insert into stories (id, author_id, kind, media_path, media_mime, caption, expires_at, audience)
     values ($1, $2, 'image', $3, 'image/png', 'cap', ${expires}, $4)`,
    [id, author, `${author}/${id}.png`, audience]
  ));
  await mk(S_CLOSE, A, 'close', `now() + interval '12 hours'`);
  await mk(S_NORMAL, A, 'followers', `now() + interval '12 hours'`);
  await mk(S_EXPIRED, A, 'close', `now() - interval '1 hour'`);

  // B is in the close list; C is a follower but not close; D follows nobody who follows A.
  const canSee = async (uid, story) => (await as(uid, () => q(`select can_view_story($1) as v`, [story]))).rows[0].v;
  ok(await canSee(A, S_CLOSE) === true, 'author always sees their close story');
  ok(await canSee(B, S_CLOSE) === true, 'close friend sees the close story');
  ok(await canSee(C, S_CLOSE) === false, 'a follower outside the close list does not see the close story');
  ok(await canSee(C, S_NORMAL) === true, 'normal followers story still visible to all followers');
  ok(await canSee(D, S_NORMAL) === false, 'non-follower does not see followers stories');
  ok(await canSee(B, S_EXPIRED) === false, 'expired close story is hidden (not highlighted)');
  const rowsB = (await as(B, () => q(`select id from stories order by id`))).rows.map((r) => r.id);
  const rowsC = (await as(C, () => q(`select id from stories order by id`))).rows.map((r) => r.id);
  ok(rowsB.includes(S_CLOSE) && rowsB.includes(S_NORMAL), 'RLS: close friend selects both live stories');
  ok(!rowsC.includes(S_CLOSE) && rowsC.includes(S_NORMAL), 'RLS: ordinary follower only selects the normal story');

  // Removing B from the list hides the close story again.
  await as(A, () => q(`delete from close_garden_friends where owner_id = $1 and friend_id = $2`, [A, B]));
  ok(await canSee(B, S_CLOSE) === false, 'removing a friend from the Close garden hides close stories from them');
  ok((await as(B, () => q(`delete from close_garden_friends where owner_id = $1`, [A]))).affectedRows === 0, 'friends cannot remove themselves from someone else’s list');

  // Old clients that omit audience still get the safe default ('followers').
  const S_DEFAULT = 'eeeeeeee-0000-4000-8000-000000000004';
  await as(A, () => q(`insert into stories (id, author_id, kind, media_path, media_mime, caption) values ($1, $2, 'image', $3, 'image/png', 'cap')`, [S_DEFAULT, A, `${A}/${S_DEFAULT}.png`]));
  ok((await q(`select audience from stories where id = $1`, [S_DEFAULT])).rows[0].audience === 'followers', 'audience defaults to followers');
  await expectError(() => as(A, () => q(`insert into stories (id, author_id, kind, media_path, audience) values ($1, $2, 'image', $3, 'everyone')`, ['eeeeeeee-0000-4000-8000-000000000005', A, `${A}/x.png`])),
    /stories_audience_check|check constraint/i, 'unknown story audiences are rejected');
});

// ---------------------------------------------------------------------------
// PASS 5 — golden-hour sparkle frame, star-wish capsules, firefly jars
// ---------------------------------------------------------------------------
const SUNSET_MIN = { 1: 1065, 2: 1085, 3: 1105, 4: 1125, 5: 1145, 6: 1160, 7: 1155, 8: 1130, 9: 1095, 10: 1060, 11: 1040, 12: 1035 };
// Find a fixed-offset timezone in which "right now" is (or is not) inside the
// month's ±45 minute golden-hour window. Works whatever the real date is.
function tzForGolden(want) {
  const base = Date.now();
  for (let off = -12; off <= 14; off++) {
    const local = new Date(base + off * 3600000);
    const min = local.getUTCHours() * 60 + local.getUTCMinutes();
    const month = local.getUTCMonth() + 1;
    const hit = Math.abs(min - SUNSET_MIN[month]) <= 45;
    if (hit === want) {
      if (off === 0) return 'UTC';
      return 'Etc/GMT' + (off > 0 ? '-' : '+') + Math.abs(off);
    }
  }
  return null;
}

await scenario('pass 5: golden-hour frame flag is set server-side on posts', async () => {
  await addUsers(A, B);
  const goldTz = tzForGolden(true);
  const plainTz = tzForGolden(false);
  ok(!!goldTz && !!plainTz, 'test clock can find golden and non-golden timezones (' + goldTz + ' / ' + plainTz + ')');
  await q(`update profiles set timezone = $1 where id = $2`, [goldTz, A]);
  const goldId = 'f1f1f1f1-0000-4000-8000-000000000001';
  const plainId = 'f1f1f1f1-0000-4000-8000-000000000002';
  const demoId = 'f1f1f1f1-0000-4000-8000-000000000003';

  const made = await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, 'sunset light') returning golden_hour`, [goldId, A]));
  ok(made.rows[0].golden_hour === true, 'a post made inside the local golden hour is flagged golden_hour (' + goldTz + ')');
  ok((await as(B, () => q(`select golden_hour from posts where id = $1`, [goldId]))).rows[0].golden_hour === true, 'the flag is readable by other users (sparkle frame)');

  await q(`update profiles set timezone = $1 where id = $2`, [plainTz, A]);
  const plain = await as(A, () => q(`insert into posts (id, author_id, caption) values ($1, $2, 'midday') returning golden_hour`, [plainId, A]));
  ok(plain.rows[0].golden_hour === false, 'a post made outside the golden hour is not flagged (' + plainTz + ')');

  // Clients cannot forge the flag: it is not an insert/update column, and the trigger pins it on update.
  await q(`update profiles set timezone = $1 where id = $2`, ['UTC', A]);
  await as(A, async () => {
    await expectError(() => q(`insert into posts (id, author_id, caption, golden_hour) values ($1, $2, 'x', true)`, ['f1f1f1f1-0000-4000-8000-000000000004', A]), /permission denied/i, 'golden_hour cannot be supplied on insert');
    await expectError(() => q(`update posts set golden_hour = true where id = $1`, [plainId]), /permission denied/i, 'golden_hour cannot be updated by clients');
    ok((await q(`update posts set caption = 'still midday' where id = $1`, [plainId])).affectedRows === 1, 'editing the caption still works');
  });
  ok((await q(`select golden_hour from posts where id = $1`, [plainId])).rows[0].golden_hour === false, 'caption edit leaves golden_hour untouched');
  await q(`update posts set golden_hour = true where id = $1`, [plainId]);
  ok((await q(`select golden_hour from posts where id = $1`, [plainId])).rows[0].golden_hour === false, 'even a privileged update cannot flip golden_hour (trigger pins it)');

  await q(`update profiles set timezone = $1 where id = $2`, [goldTz, A]);
  await q(`insert into posts (id, author_id, caption, is_demo, golden_hour) values ($1, $2, 'demo', true, true)`, [demoId, A]);
  ok((await q(`select golden_hour from posts where id = $1`, [demoId])).rows[0].golden_hour === false, 'demo posts never get the golden-hour frame');
});

await scenario('pass 5: star-wish capsules stay sealed until their date', async () => {
  await addUsers(A, B, C);
  const w1 = (await as(A, () => q(`select make_wish($1, now() + interval '7 days') as r`, ['  I wish for gentle mornings  ']))).rows[0].r;
  ok(w1.ok === true && typeof w1.id === 'string' && !!w1.opens_at, 'a wish is saved (default one week ahead)');
  const row = (await q(`select user_id, body, opens_at, opened_at from wishes where id = $1`, [w1.id])).rows[0];
  ok(row.user_id === A && row.body === 'I wish for gentle mornings' && row.opened_at === null, 'body is trimmed and starts sealed');

  // Validation.
  const empty = (await as(A, () => q(`select make_wish('   ', now() + interval '1 day') as r`))).rows[0].r;
  ok(empty.ok === false && empty.error === 'empty', 'empty wishes are rejected');
  const long = (await as(A, () => q(`select make_wish($1, now() + interval '1 day') as r`, ['x'.repeat(301)]))).rows[0].r;
  ok(long.ok === false && long.error === 'too_long', '301 characters is rejected');
  const exact = (await as(A, () => q(`select make_wish($1, now() + interval '1 day') as r`, ['y'.repeat(300)]))).rows[0].r;
  ok(exact.ok === true, 'exactly 300 characters is allowed');
  const past = (await as(A, () => q(`select make_wish('too late', now() - interval '1 hour') as r`))).rows[0].r;
  ok(past.ok === false && past.error === 'past_date', 'a wish must open in the future');
  const bad = (await as(A, () => q(`select make_wish('no date', null) as r`))).rows[0].r;
  ok(bad.ok === false && bad.error === 'bad_date', 'a missing open date is rejected');

  // Sealed: lists say "not ready" and never leak the body; the column itself is not selectable.
  const listA = (await as(A, () => q(`select list_my_wishes() as l`))).rows[0].l;
  ok(Array.isArray(listA) && listA.length === 2, 'A lists their own two wishes');
  const sealed = listA.find((x) => x.id === w1.id);
  ok(sealed && sealed.body === null && sealed.ready === false && sealed.opened === false, 'a sealed wish exposes no body and is not ready');
  await expectError(() => as(A, () => q(`select body from wishes`)), /permission denied/i, 'the body column is not directly selectable');
  ok((await as(B, () => q(`select count(*)::int as n from wishes`))).rows[0].n === 0, 'RLS: nobody else can read my wishes');
  await as(A, () => expectError(() => q(`insert into wishes (user_id, body, opens_at) values ($1, 'raw', now() + interval '1 day')`, [A]), /permission denied/i, 'clients cannot insert wishes directly'));
  await as(A, () => expectError(() => q(`update wishes set opened_at = now() where id = $1`, [w1.id]), /permission denied/i, 'clients cannot edit wishes directly'));
  await as(A, () => expectError(() => q(`delete from wishes where id = $1`, [w1.id]), /permission denied/i, 'clients cannot delete wishes directly'));

  // Opening early fails; only the owner can open.
  const early = (await as(A, () => q(`select open_wish($1) as r`, [w1.id]))).rows[0].r;
  ok(early.ok === false && early.error === 'not_ready', 'a wish cannot be opened before its date');
  const other = (await as(B, () => q(`select open_wish($1) as r`, [w1.id]))).rows[0].r;
  ok(other.ok === false && other.error === 'not_found', 'only the owner can open a wish');

  // The date arrives: it becomes ready, still hidden until opened, then reveals exactly once with the body.
  await q(`update wishes set opens_at = now() - interval '1 minute' where id = $1`, [w1.id]);
  const due = (await as(A, () => q(`select list_my_wishes() as l`))).rows[0].l.find((x) => x.id === w1.id);
  ok(due && due.ready === true && due.opened === false && due.body === null, 'a due wish is ready but its body stays hidden until opened');
  const open = (await as(A, () => q(`select open_wish($1) as r`, [w1.id]))).rows[0].r;
  ok(open.ok === true && open.body === 'I wish for gentle mornings', 'opening a due wish returns the body');
  const openedAt = (await q(`select opened_at from wishes where id = $1`, [w1.id])).rows[0].opened_at;
  ok(openedAt !== null, 'opened_at is recorded');
  const again = (await as(A, () => q(`select open_wish($1) as r`, [w1.id]))).rows[0].r;
  ok(again.ok === true && again.body === 'I wish for gentle mornings', 're-opening returns the same wish');
  ok((await q(`select opened_at from wishes where id = $1`, [w1.id])).rows[0].opened_at.getTime() === openedAt.getTime(), 're-opening does not change opened_at');
  const afterOpen = (await as(A, () => q(`select list_my_wishes() as l`))).rows[0].l.find((x) => x.id === w1.id);
  ok(afterOpen && afterOpen.opened === true && afterOpen.body === 'I wish for gentle mornings', 'an opened wish shows its body in the list');

  // A cap on pending wishes.
  let made = 0, hit = null;
  for (let i = 0; i < 31; i++) {
    const r = (await as(C, () => q(`select make_wish($1, now() + interval '2 days') as r`, ['wish ' + i]))).rows[0].r;
    if (r.ok) made++;
    else hit = r;
  }
  ok(made === 30 && hit && hit.error === 'limit', 'at most 30 unopened wishes can be pending (' + made + ' made)');
});

await scenario('pass 5: firefly jars — mutual friends online, two taps within 60 s, cap 20', async () => {
  await addUsers(A, B, C, D);
  // A <-> B and A <-> D are mutual; C only follows A (not mutual).
  await as(A, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [A, B]));
  await as(A, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [A, D]));
  await as(B, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [B, A]));
  await as(D, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [D, A]));
  await as(C, () => q(`insert into follows (follower_id, following_id) values ($1, $2)`, [C, A]));
  const T = '2020-06-01T10:00:00Z';
  const at = (sec) => new Date(Date.parse(T) + sec * 1000).toISOString();
  await q(`update profiles set last_seen_at = $2::timestamptz where id = $1`, [A, at(0)]);
  await q(`update profiles set last_seen_at = $2::timestamptz where id = $1`, [B, at(0)]);

  await q(`grant execute on function public.tap_firefly_at(uuid, timestamptz) to authenticated`);
  // Both people are "online" at the moment of each tap (heartbeat refreshed).
  const tap = async (who, other, sec) => {
    await q(`update profiles set last_seen_at = $2::timestamptz where id = $1`, [who, at(sec)]);
    await q(`update profiles set last_seen_at = $2::timestamptz where id = $1`, [other, at(sec)]);
    return (await as(who, () => q(`select tap_firefly_at($1, $2::timestamptz) as r`, [other, at(sec)]))).rows[0].r;
  };

  // The other person must be online (last seen less than 2 minutes ago).
  await q(`update profiles set last_seen_at = $2::timestamptz where id = $1`, [A, at(5)]);
  await q(`update profiles set last_seen_at = null where id = $1`, [D]);
  const offD = (await as(A, () => q(`select tap_firefly_at($1, $2::timestamptz) as r`, [D, at(5)]))).rows[0].r;
  ok(offD.ok === false && offD.error === 'not_online', 'a mutual friend who is offline cannot share a firefly');
  const self = await tap(A, A, 5);
  ok(self.ok === false && self.error === 'self', 'cannot tap a firefly with yourself');
  const notMutual = await tap(C, A, 5);
  ok(notMutual.ok === false && notMutual.error === 'not_mutual', 'one-way followers are not mutual friends');
  const missing = await tap(A, '99999999-9999-4999-8999-999999999999', 5);
  ok(missing.ok === false && missing.error === 'not_found', 'unknown people are rejected');

  // First tap waits; the jar is created with the pair in a stable order.
  const r1 = await tap(A, B, 10);
  ok(r1.ok === true && r1.waiting === true && r1.matched === false && r1.count === 0, 'the first tap waits for the other person');
  const jar = (await q(`select id, user_a, user_b, count, glow_at from firefly_jars where user_a = $1 and user_b = $2`, [A, B])).rows[0];
  ok(jar && jar.count === 0 && jar.glow_at === null, 'one jar per pair, stored with user_a < user_b');
  ok((await q(`select count(*)::int as n from firefly_taps where jar_id = $1`, [jar.id])).rows[0].n === 1, 'the pending tap is stored');

  // Second tap within 60 s → +1 and both taps clear.
  const r2 = await tap(B, A, 30);
  ok(r2.ok === true && r2.matched === true && r2.count === 1 && r2.full === false, 'a second tap within 60 s adds one firefly');
  ok((await q(`select count from firefly_jars where id = $1`, [jar.id])).rows[0].count === 1, 'jar count is 1');
  ok((await q(`select count(*)::int as n from firefly_taps where jar_id = $1`, [jar.id])).rows[0].n === 0, 'taps are cleared after a match');

  // Taps more than 60 s apart do not count.
  const r3 = await tap(B, A, 70);
  ok(r3.matched === false && r3.waiting === true && r3.count === 1, 'a lone tap at +70 s simply waits');
  const r4 = await tap(A, B, 131); // 61 s after B's tap
  ok(r4.matched === false && r4.waiting === true && r4.count === 1, 'taps 61 s apart do not meet');
  const r5 = await tap(B, A, 140); // 9 s after A's pending tap
  ok(r5.matched === true && r5.count === 2, 'a tap within 60 s of the pending one counts (+2)');

  // Full jar: 20 is the cap and it glows.
  await q(`update firefly_jars set count = 19 where id = $1`, [jar.id]);
  const r19 = await tap(A, B, 300);
  ok(r19.waiting === true && r19.count === 19, '19 + a first tap still waits');
  const r20 = await tap(B, A, 320);
  ok(r20.matched === true && r20.count === 20 && r20.full === true, 'the 20th firefly fills the jar (full)');
  const glowAt = (await q(`select glow_at from firefly_jars where id = $1`, [jar.id])).rows[0].glow_at;
  ok(glowAt !== null, 'glow_at is stamped when the jar fills');
  const r21 = await tap(A, B, 400);
  ok(r21.ok === true && r21.full === true && r21.matched === false && r21.count === 20, 'a full jar stays at 20 and no longer needs taps');

  // Blocks stop the game.
  await as(B, () => q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [B, A]));
  const blocked = await tap(A, B, 500);
  ok(blocked.ok === false && blocked.error === 'blocked', 'blocked pairs cannot share fireflies');

  // RLS + privileges.
  ok((await as(C, () => q(`select count(*)::int as n from firefly_jars`))).rows[0].n === 0, 'RLS: strangers cannot see the jar');
  ok((await as(A, () => q(`select count(*)::int as n from firefly_jars`))).rows[0].n === 1, 'RLS: A sees their jar');
  ok((await as(B, () => q(`select count(*)::int as n from firefly_taps`))).rows[0].n === 0, 'RLS: taps of a blocked pair stay private (B sees no rows)');
  await as(A, async () => {
    await expectError(() => q(`insert into firefly_jars (user_a, user_b) values ($1, $2)`, [A, C]), /permission denied|row-level security/i, 'clients cannot create jars directly');
    await expectError(() => q(`update firefly_jars set count = 20 where id = $1`, [jar.id]), /permission denied/i, 'clients cannot edit jar counts directly');
    await expectError(() => q(`insert into firefly_taps (jar_id, user_id) values ($1, $2)`, [jar.id, A]), /permission denied|row-level security/i, 'clients cannot insert taps directly');
  });
  await q(`revoke execute on function public.tap_firefly_at(uuid, timestamptz) from authenticated`);
  await as(A, () => expectError(() => q(`select tap_firefly_at($1, now())`, [B]), /permission denied/i, 'the time-travel variant is never client-callable'));
  const wrapper = (await as(A, () => q(`select tap_firefly($1) as r`, [C]))).rows[0].r;
  ok(wrapper.ok === false && wrapper.error === 'not_mutual', 'the client-callable tap_firefly wrapper exists and enforces rules');
  const pub = (await q(`select tablename from pg_publication_tables where schemaname = 'public' and tablename in ('firefly_jars', 'firefly_taps') order by tablename`)).rows.map((r) => r.tablename);
  ok(pub.join(',') === 'firefly_jars,firefly_taps', 'both firefly tables are in the realtime publication (' + pub.join(',') + ')');
});

await scenario('pass 6: pets — adopt up to 2, stages, hunger, food from messages/likes with daily caps', async () => {
  await addUsers(A, B, C);
  await q(`update profiles set timezone = 'UTC' where id = any($1::uuid[])`, [[A, B, C]]);
  const conv = (await as(A, () => q(`select get_or_create_direct_conversation($1) as id`, [B]))).rows[0].id;
  ok(typeof conv === 'string', 'A and B share a direct chat');

  // Adoption.
  const cat = (await as(A, () => q(`select adopt_pet('cat') as r`))).rows[0].r;
  ok(cat.ok === true && cat.pet && cat.pet.kind === 'cat' && cat.pet.stage === 0 && cat.pet.stage_name === 'Kitten' && cat.pet.food === 0, 'adopting a cat starts as a food-0 kitten');
  ok(cat.pet.is_mine === true && cat.pet.mood === 'playful' && cat.pet.has_hunger === true && cat.pet.hunger === 0, 'a new pet starts playful and well fed');
  const dog = (await as(A, () => q(`select adopt_pet('dog') as r`))).rows[0].r;
  ok(dog.ok === true && dog.pet.kind === 'dog' && dog.pet.stage_name === 'Puppy', 'a second pet (dog) can be adopted');
  const third = (await as(A, () => q(`select adopt_pet('butterfly') as r`))).rows[0].r;
  ok(third.ok === false && third.error === 'limit', 'a third pet is refused (max 2)');
  const badKind = (await as(A, () => q(`select adopt_pet('dragon') as r`))).rows[0].r;
  ok(badKind.ok === false && badKind.error === 'bad_kind', 'unknown pet kinds are refused');
  ok((await q(`select count(*)::int as n from pets where owner_id = $1`, [A])).rows[0].n === 2, 'A owns exactly 2 pets');

  // Direct writes are blocked; internal feed helper is not client-callable.
  await as(A, async () => {
    await expectError(() => q(`insert into pets (owner_id, kind) values ($1, 'cat')`, [A]), /permission denied/i, 'clients cannot insert pets directly');
    await expectError(() => q(`update pets set food = 999 where owner_id = $1`, [A]), /permission denied/i, 'clients cannot edit pet food directly');
    await expectError(() => q(`insert into pet_food_days (user_id, source, food_day, amount) values ($1, 'message', current_date, 99)`, [A]), /permission denied/i, 'clients cannot write pet food counters');
    await expectError(() => q(`insert into pet_treats (pet_id, giver_id, treat_day) values ($1, $2, current_date)`, [cat.pet.id, A]), /permission denied/i, 'clients cannot insert pet treats directly');
    await expectError(() => q(`select pet_feed($1, 'message', 20, now())`, [A]), /permission denied/i, 'pet_feed is not client-callable');
  });

  // Panel + stage thresholds.
  const panelA = (await as(A, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r;
  ok(panelA.ok === true && panelA.kind === 'direct' && panelA.pets.length === 2 && panelA.can_adopt === false, 'panel lists both pets and no adoption slot');
  ok(panelA.food_today.messages === 0 && panelA.food_today.message_cap === 20 && panelA.food_today.likes === 0 && panelA.food_today.like_cap === 30, 'daily food counters start at 0 / 20 and 0 / 30');
  ok(panelA.can_playdate === false, 'playdate is unavailable until the other person has a pet and is online');

  await q(`update pets set food = 60 where id = $1`, [cat.pet.id]);
  let view = (await as(A, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r.pets.find((p) => p.id === cat.pet.id);
  ok(view.stage === 1 && view.stage_name === 'Bigger kitten' && view.next_food === 180, '60 food → bigger kitten');
  await q(`update pets set food = 180 where id = $1`, [cat.pet.id]);
  view = (await as(A, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r.pets.find((p) => p.id === cat.pet.id);
  ok(view.stage === 2 && view.stage_name === 'Cat' && view.next_food === null, '180 food → cat (fully grown)');

  // Hunger changes mood; butterflies never get hungry.
  await q(`update pets set last_fed_at = now() - interval '30 hours' where id = $1`, [cat.pet.id]);
  view = (await as(A, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r.pets.find((p) => p.id === cat.pet.id);
  ok(view.mood === 'hungry' && view.hunger === 1, '30 h without food → hungry');
  await q(`update pets set last_fed_at = now() - interval '50 hours' where id = $1`, [cat.pet.id]);
  view = (await as(A, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r.pets.find((p) => p.id === cat.pet.id);
  ok(view.mood === 'sleepy' && view.hunger === 2, '50 h without food → sleepy (never dies)');
  const bf = (await as(B, () => q(`select adopt_pet('butterfly') as r`))).rows[0].r;
  ok(bf.ok === true && bf.pet.stage_name === 'Caterpillar', 'B adopts a caterpillar');
  await q(`update pets set food = 180, last_fed_at = now() - interval '60 hours' where id = $1`, [bf.pet.id]);
  const bfView = (await as(B, () => q(`select get_pet_panel($1) as r`, [conv]))).rows[0].r.pets.find((p) => p.id === bf.pet.id);
  ok(bfView.stage_name === 'Butterfly' && bfView.has_hunger === false && bfView.hunger === null && bfView.mood !== 'sleepy' && bfView.mood !== 'hungry', 'butterflies have no hunger meter and never get sleepy');

  // RLS: B (DM partner) can see A's pets; C (no DM, no follow) cannot.
  ok((await as(B, () => q(`select count(*)::int as n from pets`))).rows[0].n === 3, 'a DM partner can see both sides\u2019 pets');
  ok((await as(C, () => q(`select count(*)::int as n from pets`))).rows[0].n === 0, 'strangers cannot see pets');
  ok((await as(B, () => q(`select count(*)::int as n from pet_food_days`))).rows[0].n === 0, 'food counters are private to their owner');

  // Reset for feeding: cat 10 food (adopted first), dog 5 food.
  await q(`update pets set food = 10, last_fed_at = now(), adopted_at = now() - interval '2 days' where id = $1`, [cat.pet.id]);
  await q(`update pets set food = 5, last_fed_at = now(), adopted_at = now() - interval '1 day' where id = $1`, [dog.pet.id]);
  await q(`delete from pet_food_days where user_id = $1`, [A]);
  const say = (i) => as(A, () => q(`insert into messages (id, conversation_id, sender_id, kind, body) values ($1::uuid, $2::uuid, $3::uuid, 'text', $4)`,
    ['e6000000-0000-4000-8000-' + String(i).padStart(12, '0'), conv, A, 'hello ' + i]));
  await say(1);
  let food = Object.fromEntries((await q(`select id, food from pets where owner_id = $1`, [A])).rows.map((r) => [r.id, r.food]));
  ok(food[cat.pet.id] === 10 && food[dog.pet.id] === 6, 'a message feeds the hungriest pet (+1 → dog 6)');
  await say(2);
  food = Object.fromEntries((await q(`select id, food from pets where owner_id = $1`, [A])).rows.map((r) => [r.id, r.food]));
  ok(food[cat.pet.id] === 10 && food[dog.pet.id] === 7, 'the next message feeds the still-hungriest pet (dog 7)');
  for (let i = 3; i <= 22; i++) await say(i);
  food = Object.fromEntries((await q(`select id, food from pets where owner_id = $1`, [A])).rows.map((r) => [r.id, r.food]));
  ok(food[cat.pet.id] === 18 && food[dog.pet.id] === 17, '20 messages balance the two pets evenly (total food 15 → 35, cat 18 / dog 17)');
  const msgDay = (await q(`select amount from pet_food_days where user_id = $1 and source = 'message'`, [A])).rows[0];
  ok(msgDay && msgDay.amount === 20, 'the message counter stops at 20/20');

  // Post likes: +1 each to the hungriest pet, capped at 30 per local day.
  await q(`update pets set food = 0 where id = $1`, [cat.pet.id]);
  await q(`update pets set food = 100 where id = $1`, [dog.pet.id]);
  for (let i = 1; i <= 32; i++) {
    await as(B, () => q(`insert into posts (id, author_id, caption) values ($1::uuid, $2::uuid, $3)`, ['e7000000-0000-4000-8000-' + String(i).padStart(12, '0'), B, 'post ' + i]));
  }
  for (let i = 1; i <= 32; i++) {
    await as(A, () => q(`insert into post_likes (post_id, user_id) values ($1::uuid, $2::uuid)`, ['e7000000-0000-4000-8000-' + String(i).padStart(12, '0'), A]));
  }
  food = Object.fromEntries((await q(`select id, food from pets where owner_id = $1`, [A])).rows.map((r) => [r.id, r.food]));
  ok(food[cat.pet.id] === 30 && food[dog.pet.id] === 100, 'likes feed the hungriest pet, capped at 30 per local day (cat 0 → 30, dog untouched)');
  const likeDay = (await q(`select amount from pet_food_days where user_id = $1 and source = 'like'`, [A])).rows[0];
  ok(likeDay && likeDay.amount === 30, 'the like counter stops at 30/30');

  // A new local day resets the cap (superuser time travel through pet_feed).
  const rolled = (await q(`select pet_feed($1, 'message', 20, now() + interval '1 day') as ok`, [A])).rows[0].ok;
  ok(rolled === true, 'a new local day allows feeding again');
  const days = (await q(`select food_day, amount from pet_food_days where user_id = $1 and source = 'message' order by food_day`, [A])).rows;
  ok(days.length === 2 && days[1].amount === 1, 'yesterday keeps 20/20 and today starts a fresh 1/20 counter');

  // Demo messages never feed pets.
  const before = (await q(`select food from pets where id = $1`, [cat.pet.id])).rows[0].food;
  await q(`insert into messages (id, conversation_id, sender_id, kind, body, is_demo) values ('e6000000-0000-4000-8000-00000000ffff', $1, $2, 'text', 'demo hello', true)`, [conv, A]);
  ok((await q(`select food from pets where id = $1`, [cat.pet.id])).rows[0].food === before, 'demo messages do not feed pets');
});

await scenario('pass 6: pet treats (once per friend per pet per day) + playdate leaves a 🐾 message', async () => {
  await addUsers(A, B, C, D);
  await q(`update profiles set timezone = 'UTC' where id = any($1::uuid[])`, [[A, B, C, D]]);
  const convAB = (await as(A, () => q(`select get_or_create_direct_conversation($1) as id`, [B]))).rows[0].id;
  const convAC = (await as(A, () => q(`select get_or_create_direct_conversation($1) as id`, [C]))).rows[0].id;
  const cat = (await as(A, () => q(`select adopt_pet('cat') as r`))).rows[0].r.pet;
  const bf = (await as(B, () => q(`select adopt_pet('butterfly') as r`))).rows[0].r.pet;

  // Treats.
  const t1 = (await as(B, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(t1.ok === true && t1.food === 1 && t1.pet.treated_today === true && t1.pet.can_treat === false, 'a friend\u2019s treat adds +1 food and shows as treated today');
  const t2 = (await as(B, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(t2.ok === false && t2.error === 'already_treated', 'only one treat per pet per local day');
  const self = (await as(A, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(self.ok === false && self.error === 'self', 'owners cannot treat their own pet');
  const stranger = (await as(D, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(stranger.ok === false && stranger.error === 'not_allowed', 'strangers (no follow, no DM) cannot treat pets');
  ok((await q(`select count(*)::int as n from pet_treats where pet_id = $1`, [cat.id])).rows[0].n === 1, 'one treat row exists');
  ok((await as(A, () => q(`select count(*)::int as n from pet_treats`))).rows[0].n === 1, 'the pet owner can see treats on their pet');
  ok((await as(D, () => q(`select count(*)::int as n from pet_treats`))).rows[0].n === 0, 'strangers cannot see treat rows');
  await q(`update pet_treats set treat_day = treat_day - 1 where giver_id = $1`, [B]);
  const t3 = (await as(B, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(t3.ok === true && t3.food === 2, 'after the local day rolls over the same friend can treat again');

  // Playdate refusals.
  await q(`update profiles set last_seen_at = null where id = $1`, [B]);
  await q(`update profiles set last_seen_at = now() where id = $1`, [A]);
  const offline = (await as(A, () => q(`select pet_playdate($1) as r`, [convAB]))).rows[0].r;
  ok(offline.ok === false && offline.error === 'not_online', 'playdate needs the other person online');
  const noPets = (await as(A, () => q(`select pet_playdate($1) as r`, [convAC]))).rows[0].r;
  ok(noPets.ok === false && noPets.error === 'no_pets', 'playdate needs a pet on both sides');
  const grp = (await as(A, () => q(`select create_group_conversation('Playdate group', array[$1]::uuid[]) as id`, [B]))).rows[0].id;
  const inGroup = (await as(A, () => q(`select pet_playdate($1) as r`, [grp]))).rows[0].r;
  ok(inGroup.ok === false && inGroup.error === 'not_direct', 'group chats never get a playdate');
  await q(`insert into conversation_members (conversation_id, user_id, role) values ($1, $2, 'member')`, [grp, C]);
  await q(`update profiles set last_seen_at = now() where id = $1`, [B]);

  // Playdate success + no cap.
  const p1 = (await as(A, () => q(`select pet_playdate($1) as r`, [convAB]))).rows[0].r;
  ok(p1.ok === true && typeof p1.message_id === 'string' && /🐾/.test(p1.body || '') && p1.sender_id === A, 'playdate leaves a 🐾 message from the caller');
  const msgRow = (await q(`select conversation_id, sender_id, kind, body from messages where id = $1`, [p1.message_id])).rows[0];
  ok(msgRow && msgRow.conversation_id === convAB && msgRow.sender_id === A && msgRow.kind === 'text' && /🐾/.test(msgRow.body), 'the paw message is stored in the direct chat');
  ok((await as(B, () => q(`select count(*)::int as n from messages where id = $1`, [p1.message_id]))).rows[0].n === 1, 'both people can see the paw message');
  ok((await as(C, () => q(`select count(*)::int as n from messages where id = $1`, [p1.message_id]))).rows[0].n === 0, 'non-members cannot see the paw message');
  const p2 = (await as(A, () => q(`select pet_playdate($1) as r`, [convAB]))).rows[0].r;
  const p3 = (await as(B, () => q(`select pet_playdate($1) as r`, [convAB]))).rows[0].r;
  ok(p2.ok === true && p3.ok === true && p2.message_id !== p1.message_id, 'playdates have no cap and either side can start one');

  // Blocked pairs are refused.
  await as(B, () => q(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [B, A]));
  const blocked = (await as(A, () => q(`select pet_playdate($1) as r`, [convAB]))).rows[0].r;
  ok(blocked.ok === false && blocked.error === 'blocked', 'blocked pairs cannot have a playdate');
  const blockedTreat = (await as(B, () => q(`select treat_pet($1) as r`, [cat.id]))).rows[0].r;
  ok(blockedTreat.ok === false && blockedTreat.error === 'blocked', 'blocked pairs cannot treat each other\u2019s pets');

  const pub = (await q(`select tablename from pg_publication_tables where schemaname = 'public' and tablename in ('pets', 'pet_treats', 'scrapbook_items', 'scrapbook_stickers') order by tablename`)).rows.map((r) => r.tablename);
  ok(pub.join(',') === 'pet_treats,pets,scrapbook_items,scrapbook_stickers', 'pet and scrapbook tables are in the realtime publication (' + pub.join(',') + ')');
});

await scenario('pass 6: scrapbooks — group only, members add, authors + admins move / peel', async () => {
  await addUsers(A, B, C, D);
  const grp = (await as(A, () => q(`select create_group_conversation('Scrapbook club', array[$1, $2]::uuid[]) as id`, [B, C]))).rows[0].id;
  const dm = (await as(A, () => q(`select get_or_create_direct_conversation($1) as id`, [B]))).rows[0].id;
  const stickers = (await as(A, () => q(`select count(*)::int as n from scrapbook_stickers`))).rows[0].n;
  ok(stickers === 8, 'eight preset stickers are seeded and readable (' + stickers + ')');

  const photoId = 'b6000000-0000-4000-8000-000000000001';
  const heartId = 'b6000000-0000-4000-8000-000000000002';
  const doodleId = 'b6000000-0000-4000-8000-000000000003';
  const starId = 'b6000000-0000-4000-8000-000000000004';
  const path = (who, name) => `${grp}/${who}/sb-${name}`;

  const photo = await as(A, () => q(`insert into scrapbook_items (id, conversation_id, author_id, kind, position, media_path) values ($1, $2, $3, 'photo', 0, $4) returning id`, [photoId, grp, A, path(A, 'p1.png')]));
  ok(photo.rows[0].id === photoId, 'a member adds a photo to the group scrapbook');
  await as(A, () => q(`insert into scrapbook_items (id, conversation_id, author_id, kind, sticker_key, x, y) values ($1, $2, $3, 'sticker', 'heart', 30, 40)`, [heartId, grp, A]));
  await as(A, () => q(`insert into scrapbook_items (id, conversation_id, author_id, kind, media_path, x, y) values ($1, $2, $3, 'doodle', $4, 60, 60)`, [doodleId, grp, A, path(A, 'd1.png')]));
  await as(B, () => q(`insert into scrapbook_items (id, conversation_id, author_id, kind, sticker_key, x, y) values ($1, $2, $3, 'sticker', 'star', 20, 20)`, [starId, grp, B]));
  ok((await as(B, () => q(`select count(*)::int as n from scrapbook_items where conversation_id = $1`, [grp]))).rows[0].n === 4, 'group members see every scrapbook item');
  ok((await as(D, () => q(`select count(*)::int as n from scrapbook_items`))).rows[0].n === 0, 'non-members see no scrapbook items');

  // Shape / bounds / kind constraints.
  await as(A, async () => {
    await expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key, x) values ($1, $2, 'sticker', 'heart', 120)`, [grp, A]), /check constraint/i, 'positions must stay within 0–100');
    await expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, media_path, sticker_key) values ($1, $2, 'sticker', '/x.png', 'heart')`, [grp, A]), /check constraint/i, 'stickers cannot carry media');
    await expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key) values ($1, $2, 'photo', 'heart')`, [grp, A]), /check constraint/i, 'photos need a media path and no sticker');
    await expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, media_path) values ($1, $2, 'video', '/x.mp4')`, [grp, A]), /check constraint/i, 'only photo / sticker / doodle items exist');
    await expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key, size) values ($1, $2, 'sticker', 'heart', 9)`, [grp, A]), /check constraint/i, 'size is bounded');
  });

  // Group-only + author-as-self.
  await as(A, () => expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key) values ($1, $2, 'sticker', 'heart')`, [dm, A]), /row-level security/i, 'direct chats have no scrapbook'));
  await as(B, () => expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key) values ($1, $2, 'sticker', 'heart')`, [grp, A]), /row-level security/i, 'members can only add items as themselves'));
  await as(D, () => expectError(() => q(`insert into scrapbook_items (conversation_id, author_id, kind, sticker_key) values ($1, $2, 'sticker', 'heart')`, [grp, D]), /row-level security/i, 'non-members cannot add items'));

  // Move (update coords): author or admin only; only x/y/rotation/size are updatable.
  ok((await as(B, () => q(`update scrapbook_items set x = 25, y = 35, rotation = 10 where id = $1`, [starId]))).affectedRows === 1, 'an author can move their own decoration');
  ok((await as(C, () => q(`update scrapbook_items set x = 80 where id = $1`, [heartId]))).affectedRows === 0, 'a plain member cannot move someone else\u2019s decoration');
  ok((await as(A, () => q(`update scrapbook_items set x = 45 where id = $1`, [starId]))).affectedRows === 1, 'a group admin can move any decoration');
  ok((await as(D, () => q(`update scrapbook_items set x = 1 where id = $1`, [heartId]))).affectedRows === 0, 'non-members cannot move decorations');
  await as(B, async () => {
    await expectError(() => q(`update scrapbook_items set sticker_key = 'moon' where id = $1`, [starId]), /permission denied/i, 'clients cannot change the sticker or kind of an item');
    await expectError(() => q(`update scrapbook_items set author_id = $2 where id = $1`, [starId, A]), /permission denied/i, 'clients cannot reassign authorship');
  });
  const starRow = (await q(`select x, y, rotation from scrapbook_items where id = $1`, [starId])).rows[0];
  ok(starRow.x === 45 && starRow.y === 35 && starRow.rotation === 10, 'coordinates persist across moves');

  // Peel (delete): author or admin only.
  const cSticker = 'b6000000-0000-4000-8000-000000000005';
  await as(C, () => q(`insert into scrapbook_items (id, conversation_id, author_id, kind, sticker_key, x, y) values ($1, $2, $3, 'sticker', 'paw', 70, 70)`, [cSticker, grp, C]));
  ok((await as(C, () => q(`delete from scrapbook_items where id = $1`, [heartId]))).affectedRows === 0, 'a plain member cannot peel someone else\u2019s sticker');
  ok((await as(B, () => q(`delete from scrapbook_items where id = $1`, [starId]))).affectedRows === 1, 'an author can peel their own sticker');
  ok((await as(A, () => q(`delete from scrapbook_items where id = $1`, [cSticker]))).affectedRows === 1, 'an admin can peel another member\u2019s sticker');
  ok((await as(C, () => q(`delete from scrapbook_items where id = $1`, [photoId]))).affectedRows === 0, 'a plain member cannot peel someone else\u2019s photo');
  ok((await as(D, () => q(`delete from scrapbook_items where id = $1`, [doodleId]))).affectedRows === 0, 'non-members cannot peel anything');
  const left = (await q(`select id, kind, author_id from scrapbook_items where conversation_id = $1`, [grp])).rows;
  ok(left.length === 3 && left.some((r) => r.id === heartId), 'three items remain after the peels (the sticker C was not allowed to peel survives)');
});

if (failures.length) {
  console.error('\nFAILURES:\n' + failures.map((f) => ' - ' + f).join('\n'));
  process.exit(1);
}
await db.close();
