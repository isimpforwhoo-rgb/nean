/*
 * Papillon 🦋 — in-memory Supabase stand-in for the browser end-to-end tests.
 *
 * Injected before the app boots (window.__PAPILLON_TEST_CLIENT__). It mirrors the
 * parts of Postgres/PostgREST/Realtime/Storage/Auth that the frontend uses:
 *   - tiny query builder (.from().select().eq().order().limit().maybeSingle() ...)
 *   - PostgREST-style embeds (author:profiles!posts_author_fkey(...), media:post_media(*))
 *   - triggers from supabase/schema.sql (counters, notifications, conversation previews)
 *   - RPCs (get_unread_counts, direct/group chats, demo_seed, demo_clear)
 *   - light RLS read filtering (blocked pairs, private accounts, conversation members)
 *   - auth, storage and a single realtime transport
 * State is persisted in localStorage so page reloads keep their data.
 */
(function () {
  'use strict';

  const DB_KEY = 'papillon.mock.db.v4';
  const TABLES = [
    'profiles', 'follows', 'blocks', 'posts', 'post_media', 'post_likes', 'comments', 'comment_likes',
    'saved_posts', 'conversations', 'conversation_members', 'messages', 'message_reactions',
    'notifications', 'push_subscriptions', 'reports',
    'butterfly_species', 'collection_unlocks', 'capsule_contents',
    'stories', 'story_highlights', 'highlight_items',
    'flower_species', 'garden_pots', 'garden_waterings', 'garden_seed_claims',
    'birthday_candles', 'close_garden_friends', 'butterfly_notes',
    'wishes', 'firefly_jars', 'firefly_taps',
    'pets', 'pet_food_days', 'pet_treats',
    'scrapbook_stickers', 'scrapbook_items'
  ];
  // Mirrors the 8 preset sticker rows from supabase/pass6.sql.
  const STICKERS = [
    { key: 'heart', name: 'Heart', sort: 1 },
    { key: 'star', name: 'Star', sort: 2 },
    { key: 'flower', name: 'Flower', sort: 3 },
    { key: 'butterfly', name: 'Butterfly', sort: 4 },
    { key: 'paw', name: 'Paw print', sort: 5 },
    { key: 'moon', name: 'Moon', sort: 6 },
    { key: 'mushroom', name: 'Mushroom', sort: 7 },
    { key: 'rainbow', name: 'Rainbow', sort: 8 }
  ];
  // Mirrors the 16 seeded rows from supabase/pass3.sql.
  const SPECIES = [
    { key: 'frog_choir', name: 'Choirwing', tier: 'rare', unlock_kind: 'code', hint: 'The frog knows a song — tap it three times in a row.', palette: ['#4B2067', '#8FBF7A', '#C49A6C'], sort: 1 },
    { key: 'bunny_hop', name: 'Hopwing', tier: 'rare', unlock_kind: 'code', hint: 'Double-tap a bunny, then swipe it upward.', palette: ['#B58AD9', '#F2D9E7', '#4B2067'], sort: 2 },
    { key: 'cat_nap', name: 'Dozewing', tier: 'rare', unlock_kind: 'code', hint: 'Gently wake the sleeping cat.', palette: ['#4B2067', '#C49A6C', '#B58AD9'], sort: 3 },
    { key: 'mushroom_ring', name: 'Ringwing', tier: 'legendary', unlock_kind: 'code', hint: 'Tap the mushrooms back in the order they flash.', palette: ['#B58AD9', '#E8C86A', '#4B2067'], sort: 4 },
    { key: 'time_travel', name: 'Clockwing', tier: 'legendary', unlock_kind: 'code', hint: 'Give the pixel clock a spin.', palette: ['#2B1B4A', '#9C8BE0', '#C9A27A'], sort: 5 },
    { key: 'star_wish', name: 'Wishwing', tier: 'legendary', unlock_kind: 'code', hint: 'Catch the morphing star before it changes.', palette: ['#4B2067', '#FFE9A8', '#B58AD9'], sort: 6 },
    { key: 'first_voice', name: 'Voicewing', tier: 'common', unlock_kind: 'moment', hint: 'Send your first voice note.', palette: ['#4B2067', '#B58AD9', '#C49A6C'], sort: 7 },
    { key: 'golden_hour', name: 'Glowwing', tier: 'rare', unlock_kind: 'moment', hint: 'Post within 45 minutes of your local sunset.', palette: ['#C49A6C', '#F2B25C', '#4B2067'], sort: 8 },
    { key: 'early_bird', name: 'Dawnwing', tier: 'rare', unlock_kind: 'moment', hint: 'Open Nean between 6 and 10 in the morning.', palette: ['#9C8BE0', '#F7E7C8', '#C49A6C'], sort: 9 },
    { key: 'full_moon', name: 'Moonwing', tier: 'legendary', unlock_kind: 'moment', hint: 'Post at night during a full moon.', palette: ['#2B1B4A', '#EDE8FF', '#9C8BE0'], sort: 10 },
    { key: 'midnight_bloom', name: 'Midnightwing', tier: 'rare', unlock_kind: 'moment', hint: 'Visit your garden between midnight and 3 am.', palette: ['#1F1440', '#B58AD9', '#8FBF7A'], sort: 11 },
    { key: 'phrase_1', name: 'Whisperwing', tier: 'common', unlock_kind: 'phrase', hint: 'Send a soft phrase to a friend.', palette: ['#4B2067', '#D9C8F2', '#C49A6C'], sort: 12 },
    { key: 'phrase_2', name: 'Honeywing', tier: 'common', unlock_kind: 'phrase', hint: 'A friend may know a sweet phrase.', palette: ['#C49A6C', '#F2D9A8', '#4B2067'], sort: 13 },
    { key: 'phrase_3', name: 'Petalwing', tier: 'common', unlock_kind: 'phrase', hint: 'Flower words unlock butterflies.', palette: ['#B58AD9', '#F2C9DC', '#8FBF7A'], sort: 14 },
    { key: 'phrase_4', name: 'Stardustwing', tier: 'common', unlock_kind: 'phrase', hint: 'Whisper something kind to a friend.', palette: ['#2B1B4A', '#FFE9A8', '#9C8BE0'], sort: 15 },
    { key: 'phrase_5', name: 'Ribbonwing', tier: 'common', unlock_kind: 'phrase', hint: 'Tie a phrase to a butterfly.', palette: ['#4B2067', '#E89BB5', '#C49A6C'], sort: 16 }
  ];
  // Mirrors the 5 seeded rows from supabase/pass4.sql.
  const FLOWERS = [
    { key: 'black_rose', name: 'Black rose', palette: ['#2B1B4A', '#5B3E86', '#8FBF7A'], sort: 1 },
    { key: 'purple_tulip', name: 'Purple tulip', palette: ['#7C4DBE', '#B58AD9', '#8FBF7A'], sort: 2 },
    { key: 'brown_rose', name: 'Brown rose', palette: ['#7A4A2B', '#C49A6C', '#A9C98A'], sort: 3 },
    { key: 'pink_tulip', name: 'Pink tulip', palette: ['#E89BB5', '#F2C9DC', '#8FBF7A'], sort: 4 },
    { key: 'red_rose', name: 'Red rose', palette: ['#C0392B', '#E8705F', '#8FBF7A'], sort: 5 }
  ];
  let mockNow = null;
  function nowDate() { return mockNow ? new Date(mockNow) : new Date(); }
  const nowIso = () => nowDate().toISOString();
  let lastTs = 0;
  function nextTs() {
    let t = Date.now();
    if (t <= lastTs) t = lastTs + 1;
    lastTs = t;
    return new Date(t).toISOString();
  }
  function uuid() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) { /* ignore */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  function clone(v) {
    if (v === undefined) return undefined;
    try { return structuredClone(v); } catch (e) { return JSON.parse(JSON.stringify(v)); }
  }
  function err(message, code) {
    return { message: String(message || 'Error'), code: code || 'P0001', details: null, hint: null };
  }

  /* ------------------------------------------------------------------ */
  /* Store                                                               */
  /* ------------------------------------------------------------------ */
  function emptyDb() {
    const tables = {};
    for (const t of TABLES) tables[t] = [];
    return { tables, authUsers: [], storage: {}, sessionUserId: null };
  }
  function loadDb() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && d.tables) {
          for (const t of TABLES) if (!Array.isArray(d.tables[t])) d.tables[t] = [];
          if (!Array.isArray(d.authUsers)) d.authUsers = [];
          if (!d.storage) d.storage = {};
          return d;
        }
      }
    } catch (e) { console.warn('[mock] load failed', e); }
    return emptyDb();
  }
  let db = loadDb();
  function save() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { console.warn('[mock] save failed', e && e.message); }
  }
  const rows = (t) => db.tables[t];
  const find = (t, pred) => rows(t).find(pred);
  const findById = (t, id) => (id == null ? null : rows(t).find((r) => r.id === id) || null);
  const authId = () => db.sessionUserId;

  // Static species seed (same rows as supabase/pass3.sql).
  if (!rows('butterfly_species').length) {
    for (const s of SPECIES) rows('butterfly_species').push(Object.assign({}, s, { palette: s.palette.slice() }));
    save();
  }
  if (!rows('flower_species').length) {
    for (const f of FLOWERS) rows('flower_species').push(Object.assign({}, f, { palette: f.palette.slice(), created_at: nowIso() }));
    save();
  }
  if (!rows('scrapbook_stickers').length) {
    for (const s of STICKERS) rows('scrapbook_stickers').push(Object.assign({}, s));
    save();
  }

  /* ------------------------------------------------------------------ */
  /* RLS-lite read visibility                                            */
  /* ------------------------------------------------------------------ */
  function blockedPair(a, b) {
    if (!a || !b) return false;
    return rows('blocks').some((x) => (x.blocker_id === a && x.blocked_id === b) || (x.blocker_id === b && x.blocked_id === a));
  }
  function followsAccepted(a, b) {
    return rows('follows').some((x) => x.follower_id === a && x.following_id === b && x.status === 'accepted');
  }
  function isCloseGardenMember(ownerId, friendId) {
    return rows('close_garden_friends').some((x) => x.owner_id === ownerId && x.friend_id === friendId);
  }
  function isHighlightedStory(storyId) {
    return rows('highlight_items').some((x) => x.story_id === storyId);
  }
  function canViewStoryRow(story, me) {
    if (!me || !story) return false;
    if (story.author_id === me) return true;
    if (blockedPair(me, story.author_id)) return false;
    if (!followsAccepted(me, story.author_id)) return false;
    const live = new Date(story.expires_at).getTime() > nowDate().getTime();
    if (!live && !isHighlightedStory(story.id)) return false;
    if (story.audience === 'close') return isCloseGardenMember(story.author_id, me);
    return true;
  }
  function canViewProfileContent(authorId, me) {
    if (!me || !authorId) return false;
    if (authorId === me) return true;
    const p = find('profiles', (x) => x.id === authorId);
    if (!p) return false;
    if (blockedPair(me, p.id)) return false;
    return !p.is_private || followsAccepted(me, p.id);
  }
  function isMember(convId, me) {
    return !!me && rows('conversation_members').some((m) => m.conversation_id === convId && m.user_id === me);
  }
  function isGroupAdmin(convId, me) {
    return !!me && rows('conversation_members').some((m) => m.conversation_id === convId && m.user_id === me && m.role === 'admin');
  }
  function shareDirectConversation(a, b) {
    if (!a || !b) return false;
    return rows('conversations').some((c) => c.kind === 'direct'
      && rows('conversation_members').some((m) => m.conversation_id === c.id && m.user_id === a)
      && rows('conversation_members').some((m) => m.conversation_id === c.id && m.user_id === b));
  }
  // Mirrors pass6.sql pet_can_visit(): friends (accepted follow either way) or
  // people who share a direct chat, never blocked pairs.
  function petCanVisit(ownerId, viewerId) {
    if (!ownerId || !viewerId || ownerId === viewerId) return false;
    if (blockedPair(ownerId, viewerId)) return false;
    return followsAccepted(viewerId, ownerId) || followsAccepted(ownerId, viewerId) || shareDirectConversation(ownerId, viewerId);
  }
  function petStage(food) {
    return Number(food) >= 180 ? 2 : Number(food) >= 60 ? 1 : 0;
  }
  function petStageName(kind, stage) {
    if (kind === 'cat') return ['Kitten', 'Bigger kitten', 'Cat'][stage];
    if (kind === 'dog') return ['Puppy', 'Bigger puppy', 'Dog'][stage];
    return ['Caterpillar', 'Cocoon', 'Butterfly'][stage];
  }
  // Mirrors pass6.sql pet_view().
  function petView(pet, viewerId) {
    const owner = findById('profiles', pet.owner_id) || {};
    const now = nowDate();
    const stage = petStage(pet.food);
    const last = new Date(pet.last_fed_at || pet.adopted_at || nowIso()).getTime();
    const hours = (now.getTime() - last) / 3600000;
    const hasHunger = pet.kind !== 'butterfly';
    let mood, hunger;
    if (!hasHunger) {
      hunger = null;
      mood = hours < 24 ? 'playful' : 'content';
    } else if (hours < 6) { mood = 'playful'; hunger = 0; }
    else if (hours < 24) { mood = 'content'; hunger = 0; }
    else if (hours < 48) { mood = 'hungry'; hunger = 1; }
    else { mood = 'sleepy'; hunger = 2; }
    const ownerTz = owner.timezone || 'UTC';
    const viewer = viewerId ? findById('profiles', viewerId) : null;
    const isMine = !!viewerId && viewerId === pet.owner_id;
    let treated = false;
    if (viewerId) {
      const day = localDay(now, (viewer && viewer.timezone) || 'UTC');
      treated = rows('pet_treats').some((t) => t.pet_id === pet.id && t.giver_id === viewerId && t.treat_day === day);
    }
    const party = isBirthdayLocal(now, owner.birthday_month, owner.birthday_day, ownerTz);
    return {
      id: pet.id, owner_id: pet.owner_id,
      owner_name: owner.display_name || owner.username || 'Friend',
      owner_username: owner.username || null,
      kind: pet.kind, food: pet.food, stage,
      stage_name: petStageName(pet.kind, stage),
      next_food: stage === 0 ? 60 : stage === 1 ? 180 : null,
      mood, hunger, has_hunger: hasHunger, is_mine: isMine, can_play: true,
      can_treat: !isMine && !treated && petCanVisit(pet.owner_id, viewerId),
      treated_today: treated, party_hat: party,
      adopted_at: pet.adopted_at, last_fed_at: pet.last_fed_at
    };
  }
  // Mirrors pass6.sql pet_feed(): feed the hungriest pet (lowest food, then
  // oldest adopted), +1 per source up to the per-local-day cap.
  function petFeed(userId, source, cap) {
    if (!userId || !source) return false;
    const owned = rows('pets').filter((p) => p.owner_id === userId);
    if (!owned.length) return false;
    const owner = findById('profiles', userId);
    const day = localDay(nowDate(), (owner && owner.timezone) || 'UTC');
    let counter = rows('pet_food_days').find((r) => r.user_id === userId && r.source === source && r.food_day === day);
    if (!counter) counter = insertRow('pet_food_days', { user_id: userId, source, food_day: day, amount: 0 });
    if (counter.amount >= cap) return false;
    updateRow('pet_food_days', counter, { amount: counter.amount + 1 });
    const sorted = owned.slice().sort((a, b) => (a.food - b.food)
      || (String(a.adopted_at).localeCompare(String(b.adopted_at)))
      || (String(a.id).localeCompare(String(b.id))));
    const pet = sorted[0];
    updateRow('pets', pet, { food: pet.food + 1, last_fed_at: nowIso() });
    return true;
  }
  function visibleRows(table, me) {
    const all = rows(table);
    switch (table) {
      case 'profiles': return all.filter((r) => !me || r.id === me || !blockedPair(me, r.id));
      case 'follows': return all.filter((r) => r.status === 'accepted' || r.follower_id === me || r.following_id === me);
      case 'blocks': return all.filter((r) => r.blocker_id === me || r.blocked_id === me);
      case 'posts': return all.filter((r) => canViewProfileContent(r.author_id, me));
      case 'post_media': return all.filter((r) => { const p = findById('posts', r.post_id); return !!p && canViewProfileContent(p.author_id, me); });
      case 'post_likes': return all.filter((r) => { const p = findById('posts', r.post_id); return !!p && canViewProfileContent(p.author_id, me); });
      case 'comments': return all.filter((r) => { const p = findById('posts', r.post_id); return !!p && canViewProfileContent(p.author_id, me); });
      case 'comment_likes': return all.filter((r) => { const c = findById('comments', r.comment_id); const p = c && findById('posts', c.post_id); return !!p && canViewProfileContent(p.author_id, me); });
      case 'saved_posts': return all.filter((r) => r.user_id === me);
      case 'conversations': return all.filter((r) => isMember(r.id, me));
      case 'conversation_members': return all.filter((r) => isMember(r.conversation_id, me));
      case 'messages': return all.filter((r) => isMember(r.conversation_id, me));
      case 'message_reactions': return all.filter((r) => { const m = findById('messages', r.message_id); return !!m && isMember(m.conversation_id, me); });
      case 'notifications': return all.filter((r) => r.user_id === me);
      case 'push_subscriptions': return all.filter((r) => r.user_id === me);
      case 'reports': return all.filter((r) => r.reporter_id === me);
      case 'butterfly_species': return all;
      case 'collection_unlocks': return all.filter((r) => r.user_id === me);
      case 'stories': return all.filter((r) => canViewStoryRow(r, me));
      case 'story_highlights': return all.filter((r) => canViewProfileContent(r.owner_id, me));
      case 'highlight_items': return all.filter((r) => { const s = findById('stories', r.story_id); return !!s && canViewStoryRow(s, me); });
      case 'flower_species': return all;
      case 'garden_pots': return all.filter((r) => canViewProfileContent(r.owner_id, me));
      case 'garden_waterings': return all.filter((r) => {
        if (r.user_id === me) return true;
        const pot = findById('garden_pots', r.pot_id);
        return !!pot && canViewProfileContent(pot.owner_id, me);
      });
      case 'garden_seed_claims': return all.filter((r) => r.user_id === me);
      case 'birthday_candles': return all.filter((r) => canViewProfileContent(r.owner_id, me));
      case 'close_garden_friends': return all.filter((r) => r.owner_id === me);
      case 'butterfly_notes': return all.filter((r) => r.sender_id === me || r.recipient_id === me);
      case 'wishes': return all.filter((r) => r.user_id === me);
      case 'firefly_jars': return all.filter((r) => r.user_a === me || r.user_b === me);
      case 'firefly_taps': return all.filter((r) => {
        const jar = findById('firefly_jars', r.jar_id);
        return !!jar && (jar.user_a === me || jar.user_b === me);
      });
      case 'pets': return all.filter((r) => r.owner_id === me || petCanVisit(r.owner_id, me));
      case 'pet_food_days': return all.filter((r) => r.user_id === me);
      case 'pet_treats': return all.filter((r) => r.giver_id === me || (findById('pets', r.pet_id)?.owner_id === me));
      case 'scrapbook_stickers': return all;
      case 'scrapbook_items': return all.filter((r) => isMember(r.conversation_id, me));
      case 'capsule_contents': return all.filter((r) => {
        if (r.created_by === me) return true;
        if (!r.sealed_until || new Date(r.sealed_until).getTime() > Date.now()) return false;
        if (r.subject_kind === 'post') return canViewPostId(r.post_id, me);
        if (r.subject_kind === 'message') {
          const m = findById('messages', r.message_id);
          return !!m && isMember(m.conversation_id, me);
        }
        return false;
      });
      default: return all;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Realtime transport                                                  */
  /* ------------------------------------------------------------------ */
  const channels = [];
  function emit(table, eventType, newRow, oldRow) {
    for (const ch of [...channels]) {
      if (!ch.subscribed) continue;
      for (const h of ch.pgHandlers) {
        if (h.table !== table) continue;
        if (h.event !== '*' && h.event !== eventType) continue;
        const payload = {
          schema: 'public', table, eventType,
          new: newRow ? clone(newRow) : null,
          old: oldRow ? clone(oldRow) : null,
          commit_timestamp: nowIso()
        };
        setTimeout(() => { try { h.cb(payload); } catch (e) { console.error('[mock] realtime handler failed', e); } }, 0);
      }
    }
  }
  function firePresence(ch, event) {
    for (const h of [...ch.presHandlers]) {
      setTimeout(() => { try { h.cb({ event }); } catch (e) { console.error(e); } }, 0);
    }
  }
  function broadcast(event, payload) {
    for (const ch of [...channels]) {
      if (!ch.subscribed) continue;
      for (const h of [...ch.bcHandlers]) {
        if (h.event !== event) continue;
        setTimeout(() => { try { h.cb({ type: 'broadcast', event, payload: clone(payload) }); } catch (e) { console.error(e); } }, 0);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Row defaults + primary keys                                         */
  /* ------------------------------------------------------------------ */
  function pkOf(table, row) {
    switch (table) {
      case 'follows': return row.follower_id + '|' + row.following_id;
      case 'blocks': return row.blocker_id + '|' + row.blocked_id;
      case 'post_likes': return row.post_id + '|' + row.user_id;
      case 'comment_likes': return row.comment_id + '|' + row.user_id;
      case 'saved_posts': return row.user_id + '|' + row.post_id;
      case 'conversation_members': return row.conversation_id + '|' + row.user_id;
      case 'message_reactions': return row.message_id + '|' + row.user_id;
      case 'butterfly_species': return row.key;
      case 'flower_species': return row.key;
      case 'collection_unlocks': return row.user_id + '|' + row.item_kind + '|' + row.item_key;
      case 'highlight_items': return row.highlight_id + '|' + row.story_id;
      case 'garden_waterings': return row.pot_id + '|' + row.user_id + '|' + row.water_day;
      case 'garden_seed_claims': return row.user_id + '|' + row.claim_day;
      case 'birthday_candles': return row.owner_id + '|' + row.giver_id + '|' + row.year;
      case 'close_garden_friends': return row.owner_id + '|' + row.friend_id;
      case 'firefly_taps': return row.jar_id + '|' + row.user_id;
      case 'pet_food_days': return row.user_id + '|' + row.source + '|' + row.food_day;
      case 'pet_treats': return row.pet_id + '|' + row.giver_id + '|' + row.treat_day;
      case 'scrapbook_stickers': return row.key;
      default: return row.id;
    }
  }
  function normalizeRow(table, input) {
    const t = nextTs();
    const r = Object.assign({}, input);
    switch (table) {
      case 'profiles':
        r.id = r.id || uuid();
        r.auth_user_id = r.auth_user_id === undefined ? null : r.auth_user_id;
        r.username = String(r.username || ('user_' + r.id.slice(0, 8))).toLowerCase();
        r.display_name = r.display_name === undefined ? '' : r.display_name;
        r.bio = r.bio === undefined ? '' : r.bio;
        r.avatar_url = r.avatar_url === undefined ? null : r.avatar_url;
        r.is_private = !!r.is_private;
        r.is_demo = !!r.is_demo;
        r.demo_seeded = !!r.demo_seeded;
        r.last_seen_at = r.last_seen_at === undefined ? null : r.last_seen_at;
        r.followers_count = r.followers_count || 0;
        r.following_count = r.following_count || 0;
        r.posts_count = r.posts_count || 0;
        r.birthday_month = r.birthday_month === undefined || r.birthday_month === null || r.birthday_month === '' ? null : Number(r.birthday_month);
        r.birthday_day = r.birthday_day === undefined || r.birthday_day === null || r.birthday_day === '' ? null : Number(r.birthday_day);
        r.timezone = r.timezone === undefined || r.timezone === null || r.timezone === '' ? null : String(r.timezone).slice(0, 64);
        r.birthday_asked = !!r.birthday_asked;
        r.created_at = r.created_at || t;
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'follows':
        r.status = r.status || 'accepted';
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || t;
        break;
      case 'blocks':
        r.created_at = r.created_at || t;
        break;
      case 'posts':
        r.id = r.id || uuid();
        r.caption = r.caption === undefined ? '' : r.caption;
        r.is_demo = !!r.is_demo;
        r.is_sealed = !!r.is_sealed;
        r.golden_hour = !!r.golden_hour;
        r.sealed_until = r.sealed_until === undefined ? null : r.sealed_until;
        r.likes_count = r.likes_count || 0;
        r.comments_count = r.comments_count || 0;
        r.created_at = r.created_at || t;
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'post_media':
        r.id = r.id || uuid();
        r.position = r.position || 0;
        r.storage_path = r.storage_path === undefined ? null : r.storage_path;
        r.external_url = r.external_url === undefined ? null : r.external_url;
        r.filter = r.filter || 'none';
        r.width = r.width === undefined ? null : r.width;
        r.height = r.height === undefined ? null : r.height;
        r.duration_ms = r.duration_ms === undefined ? null : r.duration_ms;
        r.created_at = r.created_at || t;
        break;
      case 'post_likes':
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || t;
        break;
      case 'comments':
        r.id = r.id || uuid();
        r.parent_id = r.parent_id === undefined ? null : r.parent_id;
        r.is_demo = !!r.is_demo;
        r.likes_count = r.likes_count || 0;
        r.replies_count = r.replies_count || 0;
        r.created_at = r.created_at || t;
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'comment_likes':
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || t;
        break;
      case 'saved_posts':
        r.created_at = r.created_at || t;
        break;
      case 'conversations':
        r.id = r.id || uuid();
        r.kind = r.kind || 'direct';
        r.title = r.title === undefined ? null : r.title;
        r.created_by = r.created_by === undefined ? null : r.created_by;
        r.is_demo = !!r.is_demo;
        r.last_message_at = r.last_message_at === undefined ? null : r.last_message_at;
        r.last_message_preview = r.last_message_preview === undefined ? null : r.last_message_preview;
        r.last_message_sender_id = r.last_message_sender_id === undefined ? null : r.last_message_sender_id;
        r.created_at = r.created_at || t;
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'conversation_members':
        r.role = r.role || 'member';
        r.joined_at = r.joined_at || t;
        r.last_read_at = r.last_read_at || r.joined_at;
        break;
      case 'messages':
        r.id = r.id || uuid();
        r.kind = r.kind || 'text';
        r.body = r.body === undefined ? '' : r.body;
        r.media_path = r.media_path === undefined ? null : r.media_path;
        r.media_url = r.media_url === undefined ? null : r.media_url;
        r.media_mime = r.media_mime === undefined ? null : r.media_mime;
        r.duration_ms = r.duration_ms === undefined ? null : r.duration_ms;
        r.waveform = r.waveform === undefined ? null : r.waveform;
        r.shared_post_id = r.shared_post_id === undefined ? null : r.shared_post_id;
        r.reply_to_id = r.reply_to_id === undefined ? null : r.reply_to_id;
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || nextTs();
        r.sealed_until = r.sealed_until === undefined ? null : r.sealed_until;
        r.edited_at = r.edited_at === undefined ? null : r.edited_at;
        r.deleted_at = r.deleted_at === undefined ? null : r.deleted_at;
        break;
      case 'message_reactions':
        r.created_at = r.created_at || t;
        break;
      case 'notifications':
        r.id = r.id || uuid();
        r.actor_id = r.actor_id === undefined ? null : r.actor_id;
        r.post_id = r.post_id === undefined ? null : r.post_id;
        r.comment_id = r.comment_id === undefined ? null : r.comment_id;
        r.message_id = r.message_id === undefined ? null : r.message_id;
        r.conversation_id = r.conversation_id === undefined ? null : r.conversation_id;
        r.note_id = r.note_id === undefined ? null : r.note_id;
        r.body = r.body === undefined ? '' : r.body;
        r.read = !!r.read;
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || t;
        break;
      case 'push_subscriptions':
        r.id = r.id || uuid();
        r.user_agent = r.user_agent === undefined ? null : r.user_agent;
        r.created_at = r.created_at || t;
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'reports':
        r.id = r.id || uuid();
        r.details = r.details === undefined ? '' : r.details;
        r.status = r.status || 'open';
        r.created_at = r.created_at || t;
        break;
      case 'butterfly_species':
        r.tier = r.tier || 'common';
        r.unlock_kind = r.unlock_kind || 'code';
        r.hint = r.hint === undefined ? '' : r.hint;
        r.palette = Array.isArray(r.palette) ? r.palette : [];
        r.sort = r.sort || 0;
        break;
      case 'collection_unlocks':
        r.source = r.source === undefined ? '' : r.source;
        r.granted_at = r.granted_at || t;
        break;
      case 'capsule_contents':
        r.id = r.id || uuid();
        r.subject_kind = r.subject_kind || 'post';
        r.post_id = r.post_id === undefined ? null : r.post_id;
        r.message_id = r.message_id === undefined ? null : r.message_id;
        r.body = r.body === undefined ? '' : r.body;
        r.media = Array.isArray(r.media) ? clone(r.media) : [];
        r.sealed_until = r.sealed_until || null;
        r.opened_at = r.opened_at === undefined ? null : r.opened_at;
        r.created_by = r.created_by || null;
        r.created_at = r.created_at || t;
        break;
      case 'stories':
        r.id = r.id || uuid();
        r.kind = r.kind || 'image';
        r.media_path = r.media_path || '';
        r.media_mime = r.media_mime === undefined ? null : r.media_mime;
        r.caption = r.caption === undefined ? '' : r.caption;
        r.duration_ms = r.duration_ms === undefined ? null : r.duration_ms;
        r.audience = r.audience || 'followers';
        r.is_demo = !!r.is_demo;
        r.created_at = r.created_at || nowIso();
        r.expires_at = r.expires_at || new Date(nowDate().getTime() + 86400000).toISOString();
        break;
      case 'story_highlights':
        r.id = r.id || uuid();
        r.title = r.title || 'Highlight';
        r.cover_story_id = r.cover_story_id === undefined ? null : r.cover_story_id;
        r.created_at = r.created_at || nowIso();
        break;
      case 'highlight_items':
        r.added_at = r.added_at || nowIso();
        break;
      case 'flower_species':
        r.palette = Array.isArray(r.palette) ? r.palette : [];
        r.sort = r.sort || 0;
        r.created_at = r.created_at || nowIso();
        break;
      case 'garden_pots':
        r.id = r.id || uuid();
        r.flower_key = r.flower_key === undefined ? null : r.flower_key;
        r.waters = Number(r.waters) || 0;
        r.bloomed_at = r.bloomed_at === undefined ? null : r.bloomed_at;
        r.created_at = r.created_at || nowIso();
        break;
      case 'garden_waterings':
        r.created_at = r.created_at || nowIso();
        break;
      case 'garden_seed_claims':
        r.created_at = r.created_at || nowIso();
        break;
      case 'birthday_candles':
        r.year = Number(r.year);
        r.created_at = r.created_at || nowIso();
        break;
      case 'close_garden_friends':
        r.created_at = r.created_at || nowIso();
        break;
      case 'butterfly_notes':
        r.id = r.id || uuid();
        r.body = String(r.body == null ? '' : r.body);
        r.created_at = r.created_at || nowIso();
        r.read_at = r.read_at === undefined ? null : r.read_at;
        break;
      case 'wishes':
        r.id = r.id || uuid();
        r.body = String(r.body == null ? '' : r.body);
        r.opens_at = r.opens_at || nowIso();
        r.opened_at = r.opened_at === undefined ? null : r.opened_at;
        r.created_at = r.created_at || nowIso();
        break;
      case 'firefly_jars':
        r.id = r.id || uuid();
        r.count = Number(r.count) || 0;
        r.glow_at = r.glow_at === undefined ? null : r.glow_at;
        r.created_at = r.created_at || nowIso();
        r.updated_at = r.updated_at || r.created_at;
        break;
      case 'firefly_taps':
        r.tapped_at = r.tapped_at || nowIso();
        break;
      case 'pets':
        r.id = r.id || uuid();
        r.kind = String(r.kind || 'cat');
        r.food = Number(r.food) || 0;
        r.adopted_at = r.adopted_at || nowIso();
        r.last_fed_at = r.last_fed_at || r.adopted_at;
        break;
      case 'pet_food_days':
        r.amount = Number(r.amount) || 0;
        break;
      case 'pet_treats':
        r.created_at = r.created_at || nowIso();
        break;
      case 'scrapbook_stickers':
        r.sort = Number(r.sort) || 0;
        break;
      case 'scrapbook_items':
        r.id = r.id || uuid();
        r.position = Number(r.position) || 0;
        r.media_path = r.media_path === undefined ? null : r.media_path;
        r.sticker_key = r.sticker_key === undefined ? null : r.sticker_key;
        r.x = r.x === undefined ? 50 : Number(r.x);
        r.y = r.y === undefined ? 50 : Number(r.y);
        r.rotation = r.rotation === undefined ? 0 : Number(r.rotation);
        r.size = r.size === undefined ? 1 : Number(r.size);
        r.created_at = r.created_at || nextTs();
        break;
      default: break;
    }
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* Trigger side effects (mirrors supabase/schema.sql)                  */
  /* ------------------------------------------------------------------ */
  function previewOf(kind, body, deleted) {
    if (deleted) return 'Message unsent';
    if (kind === 'text') return String(body || '').slice(0, 140);
    if (kind === 'image') return '📷 Photo';
    if (kind === 'video') return '🎬 Video';
    if (kind === 'voice') return '🎤 Voice note';
    if (kind === 'post') return '🔗 Shared a post';
    return 'Message';
  }
  function actorName(userId) {
    const p = findById('profiles', userId);
    return p ? (p.display_name || p.username) : 'Someone';
  }
  function bumpProfile(id, patch) {
    const p = findById('profiles', id);
    if (p) updateRow('profiles', p, patch);
  }
  function dec(n) { return Math.max(0, (Number(n) || 0) - 1); }

  /* ---- Pass 3 helpers (mirror supabase/pass3.sql) ---- */
  const SUNSET_MINUTES = {
    1: 1065, 2: 1085, 3: 1105, 4: 1125, 5: 1145, 6: 1160,
    7: 1155, 8: 1130, 9: 1095, 10: 1060, 11: 1040, 12: 1035
  };
  function localParts(date, tz) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz || 'UTC', hour12: false, hour: '2-digit', minute: '2-digit',
        year: 'numeric', month: 'numeric', day: 'numeric'
      }).formatToParts(date);
      const get = (type) => Number((parts.find((p) => p.type === type) || {}).value);
      let hour = get('hour');
      if (hour === 24) hour = 0;
      return { hour, minute: get('minute'), month: get('month'), day: get('day'), year: get('year') };
    } catch (e) {
      return { hour: date.getUTCHours(), minute: date.getUTCMinutes(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), year: date.getUTCFullYear() };
    }
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function localDay(date, tz) {
    const p = localParts(date, tz);
    return p.year + '-' + pad2(p.month) + '-' + pad2(p.day);
  }
  function isBirthdayLocal(date, month, day, tz) {
    if (month == null || day == null) return false;
    const p = localParts(date, tz);
    return p.month === Number(month) && p.day === Number(day);
  }
  function isGoldenHourLocal(date, tz) {
    const { hour, minute, month } = localParts(date, tz);
    const sunset = SUNSET_MINUTES[month];
    if (sunset == null) return false;
    return Math.abs(hour * 60 + minute - sunset) <= 45;
  }
  function isFullMoonLocal(date, tz) {
    const synodic = 29.530588853;
    const epoch = Date.UTC(2000, 0, 6, 18, 14, 0);
    let age = ((date.getTime() - epoch) / 86400000) % synodic;
    if (age < 0) age += synodic;
    if (Math.abs(age - 14.7652944) > 1.0) return false;
    const { hour } = localParts(date, tz);
    return hour >= 18 || hour < 6;
  }
  function localHourAt(date, tz) {
    return localParts(date, tz).hour;
  }
  function grantUnlock(userId, itemKind, itemKey, source) {
    if (!userId || !itemKind || !itemKey) return false;
    const made = insertRow('collection_unlocks', {
      user_id: userId, item_kind: itemKind, item_key: itemKey, source: source || ''
    }, { onConflict: 'ignore' });
    return !!made;
  }
  function applyPostSealTrigger(row) {
    if (row.is_sealed) {
      const until = row.sealed_until ? new Date(row.sealed_until).getTime() : NaN;
      if (!Number.isFinite(until) || until <= Date.now()) {
        throw err('Sealed posts need a future open date', 'P0001');
      }
    } else {
      row.sealed_until = null;
    }
  }

  function afterInsert(table, row, opts) {
    if (opts && opts.skipTriggers) return;
    if (table === 'posts') {
      bumpProfile(row.author_id, { posts_count: (findById('profiles', row.author_id)?.posts_count || 0) + 1 });
      // Mirrors pass5.sql: the server (never the client) decides golden_hour.
      const authorP = findById('profiles', row.author_id);
      const authorTz = (authorP && authorP.timezone) || 'UTC';
      row.golden_hour = row.is_demo ? false : isGoldenHourLocal(nowDate(), authorTz);
      if (!row.is_demo) {
        const tz = authorTz;
        const now = nowDate();
        if (isGoldenHourLocal(now, tz)) grantUnlock(row.author_id, 'butterfly', 'golden_hour', 'moment:golden_hour');
        if (isFullMoonLocal(now, tz)) grantUnlock(row.author_id, 'butterfly', 'full_moon', 'moment:full_moon');
      }
    } else if (table === 'collection_unlocks') {
      // Nothing else to do — the INSERT itself is the unlock.
    } else if (table === 'post_likes') {
      const post = findById('posts', row.post_id);
      if (!post) return;
      updateRow('posts', post, { likes_count: (post.likes_count || 0) + 1 });
      if (!row.is_demo && post.author_id !== row.user_id) {
        const author = findById('profiles', post.author_id);
        if (author && author.auth_user_id) {
          insertRow('notifications', { user_id: post.author_id, actor_id: row.user_id, type: 'like', post_id: row.post_id, body: actorName(row.user_id) + ' liked your post' });
        }
      }
      if (!row.is_demo) petFeed(row.user_id, 'like', 30);
    } else if (table === 'comments') {
      const post = findById('posts', row.post_id);
      if (post) updateRow('posts', post, { comments_count: (post.comments_count || 0) + 1 });
      const parent = row.parent_id ? findById('comments', row.parent_id) : null;
      if (parent) updateRow('comments', parent, { replies_count: (parent.replies_count || 0) + 1 });
      if (!row.is_demo) {
        const name = actorName(row.author_id);
        if (post && post.author_id !== row.author_id) {
          const a = findById('profiles', post.author_id);
          if (a && a.auth_user_id) {
            insertRow('notifications', { user_id: post.author_id, actor_id: row.author_id, type: 'comment', post_id: row.post_id, comment_id: row.id, body: name + ' commented: ' + String(row.body || '').slice(0, 120) });
          }
        }
        if (parent && post && parent.author_id !== row.author_id && parent.author_id !== post.author_id) {
          const pa = findById('profiles', parent.author_id);
          if (pa && pa.auth_user_id) {
            insertRow('notifications', { user_id: parent.author_id, actor_id: row.author_id, type: 'reply', post_id: row.post_id, comment_id: row.id, body: name + ' replied: ' + String(row.body || '').slice(0, 120) });
          }
        }
      }
    } else if (table === 'comment_likes') {
      const c = findById('comments', row.comment_id);
      if (!c) return;
      updateRow('comments', c, { likes_count: (c.likes_count || 0) + 1 });
      if (!row.is_demo && c.author_id !== row.user_id) {
        const author = findById('profiles', c.author_id);
        if (author && author.auth_user_id) {
          insertRow('notifications', { user_id: c.author_id, actor_id: row.user_id, type: 'like', post_id: c.post_id, comment_id: c.id, body: actorName(row.user_id) + ' liked your comment' });
        }
      }
    } else if (table === 'follows') {
      if (row.status === 'accepted') {
        bumpProfile(row.follower_id, { following_count: (findById('profiles', row.follower_id)?.following_count || 0) + 1 });
        bumpProfile(row.following_id, { followers_count: (findById('profiles', row.following_id)?.followers_count || 0) + 1 });
      }
      if (!row.is_demo) {
        const target = findById('profiles', row.following_id);
        if (target && target.auth_user_id) {
          insertRow('notifications', {
            user_id: row.following_id, actor_id: row.follower_id,
            type: row.status === 'accepted' ? 'follow' : 'follow_request',
            body: actorName(row.follower_id) + (row.status === 'accepted' ? ' started following you' : ' requested to follow you')
          });
        }
      }
    } else if (table === 'blocks') {
      for (const f of rows('follows').filter((x) => (x.follower_id === row.blocker_id && x.following_id === row.blocked_id) || (x.follower_id === row.blocked_id && x.following_id === row.blocker_id))) {
        deleteRow('follows', f);
      }
    } else if (table === 'messages') {
      if (!row.is_demo && !row.deleted_at && row.kind === 'voice') {
        grantUnlock(row.sender_id, 'butterfly', 'first_voice', 'moment:first_voice');
      }
      if (!row.is_demo) petFeed(row.sender_id, 'message', 20);
      const conv = findById('conversations', row.conversation_id);
      const preview = previewOf(row.kind, row.body, !!row.deleted_at);
      if (conv) {
        updateRow('conversations', conv, {
          last_message_at: row.created_at,
          last_message_preview: preview,
          last_message_sender_id: row.sender_id,
          updated_at: nextTs()
        });
      }
      if (!row.is_demo && conv) {
        const name = actorName(row.sender_id);
        for (const m of rows('conversation_members').filter((x) => x.conversation_id === row.conversation_id && x.user_id !== row.sender_id)) {
          const p = findById('profiles', m.user_id);
          if (p && p.auth_user_id) {
            insertRow('notifications', { user_id: p.id, actor_id: row.sender_id, type: 'message', conversation_id: row.conversation_id, message_id: row.id, body: name + ': ' + preview });
          }
        }
      }
    }
  }

  function afterUpdate(table, row, old, opts) {
    if (opts && opts.skipTriggers) return;
    if (table === 'follows') {
      if (old.status === 'pending' && row.status === 'accepted') {
        bumpProfile(row.follower_id, { following_count: (findById('profiles', row.follower_id)?.following_count || 0) + 1 });
        bumpProfile(row.following_id, { followers_count: (findById('profiles', row.following_id)?.followers_count || 0) + 1 });
        if (!row.is_demo) {
          const follower = findById('profiles', row.follower_id);
          if (follower && follower.auth_user_id) {
            insertRow('notifications', { user_id: row.follower_id, actor_id: row.following_id, type: 'follow_accepted', body: 'Your follow request was accepted' });
          }
        }
      }
    } else if (table === 'messages') {
      const conv = findById('conversations', row.conversation_id);
      if (conv && !(opts && opts.noConvTouch)) {
        const newer = rows('messages').some((m) => m.conversation_id === row.conversation_id && (m.created_at > row.created_at || (m.created_at === row.created_at && m.id > row.id)));
        if (!newer) {
          const patch = { last_message_preview: previewOf(row.kind, row.body, !!row.deleted_at) };
          if ((!!row.deleted_at) !== (!!old.deleted_at)) patch.updated_at = nextTs();
          updateRow('conversations', conv, patch);
        }
      }
      if (row.deleted_at) {
        for (const n of rows('notifications').filter((x) => x.type === 'message' && x.message_id === row.id)) deleteRow('notifications', n);
      }
    }
  }

  function afterDelete(table, row, opts) {
    if (opts && opts.skipTriggers) return;
    if (table === 'posts') {
      bumpProfile(row.author_id, { posts_count: dec(findById('profiles', row.author_id)?.posts_count) });
    } else if (table === 'post_likes') {
      const post = findById('posts', row.post_id);
      if (post) updateRow('posts', post, { likes_count: dec(post.likes_count) });
      for (const n of rows('notifications').filter((x) => x.type === 'like' && x.post_id === row.post_id && x.comment_id == null && x.actor_id === row.user_id)) deleteRow('notifications', n);
    } else if (table === 'comments') {
      const post = findById('posts', row.post_id);
      if (post) updateRow('posts', post, { comments_count: dec(post.comments_count) });
      if (row.parent_id) {
        const parent = findById('comments', row.parent_id);
        if (parent) updateRow('comments', parent, { replies_count: dec(parent.replies_count) });
      }
      for (const cl of rows('comment_likes').filter((x) => x.comment_id === row.id)) removeRaw('comment_likes', cl);
      for (const n of rows('notifications').filter((x) => x.comment_id === row.id)) deleteRow('notifications', n);
      for (const child of rows('comments').filter((x) => x.parent_id === row.id)) deleteRow('comments', child);
    } else if (table === 'comment_likes') {
      const c = findById('comments', row.comment_id);
      if (c) updateRow('comments', c, { likes_count: dec(c.likes_count) });
      for (const n of rows('notifications').filter((x) => x.type === 'like' && x.comment_id === row.comment_id && x.actor_id === row.user_id)) deleteRow('notifications', n);
    } else if (table === 'follows') {
      if (row.status === 'accepted') {
        bumpProfile(row.follower_id, { following_count: dec(findById('profiles', row.follower_id)?.following_count) });
        bumpProfile(row.following_id, { followers_count: dec(findById('profiles', row.following_id)?.followers_count) });
      }
      for (const n of rows('notifications').filter((x) => (x.type === 'follow' || x.type === 'follow_request') && x.actor_id === row.follower_id && x.user_id === row.following_id)) deleteRow('notifications', n);
    } else if (table === 'messages') {
      const conv = findById('conversations', row.conversation_id);
      if (conv && !(opts && opts.noConvTouch)) {
        const rest = rows('messages').filter((m) => m.conversation_id === row.conversation_id).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : (a.id < b.id ? 1 : -1)));
        const last = rest[0];
        updateRow('conversations', conv, { last_message_preview: last ? previewOf(last.kind, last.body, !!last.deleted_at) : '', last_message_at: last ? last.created_at : null, updated_at: nextTs() });
      }
      for (const n of rows('notifications').filter((x) => x.message_id === row.id)) deleteRow('notifications', n);
      for (const r of rows('message_reactions').filter((x) => x.message_id === row.id)) removeRaw('message_reactions', r);
      for (const cap of rows('capsule_contents').filter((x) => x.message_id === row.id)) deleteRow('capsule_contents', cap);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Core mutations                                                      */
  /* ------------------------------------------------------------------ */
  function removeRaw(table, row) {
    const list = rows(table);
    const i = list.indexOf(row);
    if (i >= 0) list.splice(i, 1);
  }
  function insertRow(table, input, opts) {
    opts = opts || {};
    const row = normalizeRow(table, input);
    if (table === 'posts') applyPostSealTrigger(row);
    if (table === 'capsule_contents') {
      row.created_at = row.created_at || nextTs();
    }
    const list = rows(table);
    const pk = pkOf(table, row);
    if (list.some((r) => pkOf(table, r) === pk)) {
      if (opts.onConflict === 'ignore') return null;
      throw err('duplicate key value violates unique constraint "' + table + '_pkey"', '23505');
    }
    if (table === 'profiles') {
      if (list.some((r) => r.username === row.username)) {
        if (opts.onConflict === 'ignore') return null;
        throw err('duplicate key value violates unique constraint "profiles_username_key"', '23505');
      }
    }
    if (table === 'push_subscriptions' && list.some((r) => r.endpoint === row.endpoint)) {
      throw err('duplicate key value violates unique constraint "push_subscriptions_endpoint_key"', '23505');
    }
    list.push(row);
    afterInsert(table, row, opts);
    if (!opts.noEmit) emit(table, 'INSERT', row, null);
    save();
    return row;
  }
  function updateRow(table, row, patch, opts) {
    opts = opts || {};
    const old = clone(row);
    Object.assign(row, patch);
    if (table === 'posts' && (patch.is_sealed !== undefined || patch.sealed_until !== undefined)) applyPostSealTrigger(row);
    if (table === 'profiles' && patch.username && rows('profiles').some((r) => r !== row && r.username === row.username)) {
      Object.assign(row, old);
      throw err('duplicate key value violates unique constraint "profiles_username_key"', '23505');
    }
    afterUpdate(table, row, old, opts);
    if (!opts.noEmit) emit(table, 'UPDATE', row, old);
    save();
    return row;
  }
  function deleteRow(table, row, opts) {
    opts = opts || {};
    removeRaw(table, row);
    afterDelete(table, row, opts);
    if (!opts.noEmit) emit(table, 'DELETE', null, row);
    save();
    return row;
  }
  function deleteWhere(table, pred, opts) {
    const targets = rows(table).filter(pred);
    for (const r of targets) deleteRow(table, r, opts);
    return targets.length;
  }

  function cascadeDeleteConversation(conv) {
    const msgs = rows('messages').filter((m) => m.conversation_id === conv.id);
    for (const m of msgs) {
      for (const cap of rows('capsule_contents').filter((x) => x.message_id === m.id)) deleteRow('capsule_contents', cap);
      deleteRow('messages', m, { noConvTouch: true });
    }
    for (const cm of rows('conversation_members').filter((x) => x.conversation_id === conv.id)) deleteRow('conversation_members', cm);
    for (const n of rows('notifications').filter((x) => x.conversation_id === conv.id)) deleteRow('notifications', n);
    for (const it of rows('scrapbook_items').filter((x) => x.conversation_id === conv.id)) deleteRow('scrapbook_items', it);
    deleteRow('conversations', conv);
  }
  function deletePostCascade(post) {
    for (const m of rows('post_media').filter((x) => x.post_id === post.id)) deleteRow('post_media', m);
    for (const cap of rows('capsule_contents').filter((x) => x.post_id === post.id)) deleteRow('capsule_contents', cap);
    for (const l of rows('post_likes').filter((x) => x.post_id === post.id)) deleteRow('post_likes', l);
    for (const c of rows('comments').filter((x) => x.post_id === post.id && !x.parent_id)) deleteRow('comments', c);
    for (const c of rows('comments').filter((x) => x.post_id === post.id)) deleteRow('comments', c);
    for (const s of rows('saved_posts').filter((x) => x.post_id === post.id)) deleteRow('saved_posts', s);
    for (const n of rows('notifications').filter((x) => x.post_id === post.id)) deleteRow('notifications', n);
    for (const m of rows('messages').filter((x) => x.shared_post_id === post.id)) updateRow('messages', m, { shared_post_id: null });
    if (findById('posts', post.id)) deleteRow('posts', post);
  }

  /* ------------------------------------------------------------------ */
  /* Foreign keys (for PostgREST-style embeds)                           */
  /* ------------------------------------------------------------------ */
  const FK = {
    profiles: {},
    follows: { follower_id: { table: 'profiles', name: 'follows_follower_fkey' }, following_id: { table: 'profiles', name: 'follows_following_fkey' } },
    blocks: { blocker_id: { table: 'profiles', name: 'blocks_blocker_fkey' }, blocked_id: { table: 'profiles', name: 'blocks_blocked_fkey' } },
    posts: { author_id: { table: 'profiles', name: 'posts_author_fkey' } },
    post_media: { post_id: { table: 'posts', name: 'post_media_post_fkey' } },
    post_likes: { post_id: { table: 'posts', name: 'post_likes_post_fkey' }, user_id: { table: 'profiles', name: 'post_likes_user_fkey' } },
    comments: { post_id: { table: 'posts', name: 'comments_post_fkey' }, author_id: { table: 'profiles', name: 'comments_author_fkey' }, parent_id: { table: 'comments', name: 'comments_parent_fkey' } },
    comment_likes: { comment_id: { table: 'comments', name: 'comment_likes_comment_fkey' }, user_id: { table: 'profiles', name: 'comment_likes_user_fkey' } },
    saved_posts: { user_id: { table: 'profiles', name: 'saved_posts_user_fkey' }, post_id: { table: 'posts', name: 'saved_posts_post_fkey' } },
    conversations: { created_by: { table: 'profiles', name: 'conversations_created_by_fkey' } },
    conversation_members: { conversation_id: { table: 'conversations', name: 'conversation_members_conversation_fkey' }, user_id: { table: 'profiles', name: 'conversation_members_user_fkey' } },
    messages: { conversation_id: { table: 'conversations', name: 'messages_conversation_fkey' }, sender_id: { table: 'profiles', name: 'messages_sender_fkey' }, shared_post_id: { table: 'posts', name: 'messages_shared_post_fkey' }, reply_to_id: { table: 'messages', name: 'messages_reply_fkey' } },
    message_reactions: { message_id: { table: 'messages', name: 'message_reactions_message_fkey' }, user_id: { table: 'profiles', name: 'message_reactions_user_fkey' } },
    notifications: { user_id: { table: 'profiles', name: 'notifications_user_fkey' }, actor_id: { table: 'profiles', name: 'notifications_actor_fkey' }, post_id: { table: 'posts', name: 'notifications_post_fkey' }, comment_id: { table: 'comments', name: 'notifications_comment_fkey' }, message_id: { table: 'messages', name: 'notifications_message_fkey' }, conversation_id: { table: 'conversations', name: 'notifications_conversation_fkey' }, note_id: { table: 'butterfly_notes', name: 'notifications_note_fkey' } },
    push_subscriptions: { user_id: { table: 'profiles', name: 'push_subscriptions_user_fkey' } },
    reports: { reporter_id: { table: 'profiles', name: 'reports_reporter_fkey' } },
    stories: { author_id: { table: 'profiles', name: 'stories_author_id_fkey' } },
    story_highlights: { owner_id: { table: 'profiles', name: 'story_highlights_owner_id_fkey' }, cover_story_id: { table: 'stories', name: 'story_highlights_cover_story_id_fkey' } },
    highlight_items: { highlight_id: { table: 'story_highlights', name: 'highlight_items_highlight_id_fkey' }, story_id: { table: 'stories', name: 'highlight_items_story_id_fkey' } },
    garden_pots: { owner_id: { table: 'profiles', name: 'garden_pots_owner_id_fkey' }, post_id: { table: 'posts', name: 'garden_pots_post_id_fkey' }, flower_key: { table: 'flower_species', name: 'garden_pots_flower_key_fkey' } },
    garden_waterings: { pot_id: { table: 'garden_pots', name: 'garden_waterings_pot_id_fkey' }, user_id: { table: 'profiles', name: 'garden_waterings_user_id_fkey' } },
    garden_seed_claims: { user_id: { table: 'profiles', name: 'garden_seed_claims_user_id_fkey' } },
    birthday_candles: { owner_id: { table: 'profiles', name: 'birthday_candles_owner_id_fkey' }, giver_id: { table: 'profiles', name: 'birthday_candles_giver_id_fkey' } },
    close_garden_friends: { owner_id: { table: 'profiles', name: 'close_garden_friends_owner_id_fkey' }, friend_id: { table: 'profiles', name: 'close_garden_friends_friend_id_fkey' } },
    butterfly_notes: { sender_id: { table: 'profiles', name: 'butterfly_notes_sender_id_fkey' }, recipient_id: { table: 'profiles', name: 'butterfly_notes_recipient_id_fkey' } }
  };

  /* ------------------------------------------------------------------ */
  /* Select parsing + embed resolution                                   */
  /* ------------------------------------------------------------------ */
  const selectCache = new Map();
  function splitTopLevel(s) {
    const out = [];
    let depth = 0, cur = '';
    for (const ch of String(s || '')) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }
  function parseSelect(str) {
    const key = String(str || '*');
    if (selectCache.has(key)) return selectCache.get(key);
    const items = [];
    for (const raw of splitTopLevel(key)) {
      const s = raw.trim();
      if (!s) continue;
      const paren = s.indexOf('(');
      if (paren !== -1 && s.endsWith(')')) {
        const head = s.slice(0, paren).trim();
        const inner = s.slice(paren + 1, -1);
        let alias = null, rest = head, fk = null;
        const colon = head.indexOf(':');
        if (colon !== -1) { alias = head.slice(0, colon).trim(); rest = head.slice(colon + 1).trim(); }
        const bang = rest.indexOf('!');
        if (bang !== -1) { fk = rest.slice(bang + 1).trim(); rest = rest.slice(0, bang).trim(); }
        items.push({ type: 'embed', alias: alias || rest, target: rest, fk, inner });
      } else if (s === '*') {
        items.push({ type: 'star' });
      } else {
        const colon = s.indexOf(':');
        if (colon !== -1) items.push({ type: 'col', col: s.slice(colon + 1).trim(), alias: s.slice(0, colon).trim() });
        else items.push({ type: 'col', col: s, alias: s });
      }
    }
    selectCache.set(key, items);
    return items;
  }
  function fkByCol(table, col) {
    return (FK[table] && FK[table][col]) || null;
  }
  function fkOnBaseByName(table, fkName) {
    for (const [col, info] of Object.entries(FK[table] || {})) if (info.name === fkName) return { col, table: info.table };
    return null;
  }
  function fkOnTableByName(table, fkName) {
    for (const [col, info] of Object.entries(FK[table] || {})) if (info.name === fkName) return { col, table: info.table };
    return null;
  }
  function visibleOne(table, row, me) {
    return !!row && visibleRows(table, me).includes(row);
  }
  function projectRow(table, row, selectStr, me) {
    const items = parseSelect(selectStr);
    const out = {};
    for (const it of items) {
      if (it.type === 'star') {
        for (const k of Object.keys(row)) out[k] = clone(row[k]);
      } else if (it.type === 'col') {
        out[it.alias] = clone(row[it.col]);
      } else if (it.type === 'embed') {
        out[it.alias] = resolveEmbed(table, row, it, me);
      }
    }
    return out;
  }
  function resolveEmbed(baseTable, baseRow, spec, me) {
    const target = spec.target, fk = spec.fk;
    // `shared_post:shared_post_id(...)`: the embed name is an FK column on the base table.
    if (!TABLES.includes(target)) {
      const info = fkByCol(baseTable, target);
      if (!info) return null;
      const rel = baseRow[target] ? findById(info.table, baseRow[target]) : null;
      return visibleOne(info.table, rel, me) ? projectRow(info.table, rel, spec.inner, me) : null;
    }
    if (fk) {
      const onBase = fkOnBaseByName(baseTable, fk);
      if (onBase) {
        const rel = baseRow[onBase.col] ? findById(onBase.table, baseRow[onBase.col]) : null;
        return visibleOne(onBase.table, rel, me) ? projectRow(onBase.table, rel, spec.inner, me) : null;
      }
      const onTarget = fkOnTableByName(target, fk);
      if (onTarget) {
        return visibleRows(target, me).filter((r) => r[onTarget.col] === baseRow.id).map((r) => projectRow(target, r, spec.inner, me));
      }
      return null;
    }
    const childFks = Object.entries(FK[target] || {}).filter(([, info]) => info.table === baseTable);
    if (childFks.length === 1) {
      const col = childFks[0][0];
      return visibleRows(target, me).filter((r) => r[col] === baseRow.id).map((r) => projectRow(target, r, spec.inner, me));
    }
    const baseFks = Object.entries(FK[baseTable] || {}).filter(([, info]) => info.table === target);
    if (baseFks.length === 1) {
      const col = baseFks[0][0];
      const rel = baseRow[col] ? findById(target, baseRow[col]) : null;
      return visibleOne(target, rel, me) ? projectRow(target, rel, spec.inner, me) : null;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Filters, ordering, write permissions, validation                    */
  /* ------------------------------------------------------------------ */
  function likeToRegex(pattern) {
    let out = '^';
    for (const ch of String(pattern == null ? '' : pattern)) {
      if (ch === '%') out += '.*';
      else if (ch === '_') out += '.';
      else out += /[.*+?^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch;
    }
    return new RegExp(out + '$', 'is');
  }
  function matchFilter(r, f) {
    if (f.op === 'eq') return r[f.col] === f.val;
    if (f.op === 'neq') return r[f.col] !== f.val;
    if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(r[f.col]);
    if (f.op === 'ilike') return r[f.col] != null && likeToRegex(f.val).test(String(r[f.col]));
    if (f.op === 'gt') return r[f.col] != null && cmpVal(r[f.col], f.val) > 0;
    if (f.op === 'gte') return r[f.col] != null && cmpVal(r[f.col], f.val) >= 0;
    if (f.op === 'lt') return r[f.col] != null && cmpVal(r[f.col], f.val) < 0;
    if (f.op === 'lte') return r[f.col] != null && cmpVal(r[f.col], f.val) <= 0;
    if (f.op === 'is') return f.val == null ? r[f.col] == null : r[f.col] === f.val;
    if (f.op === 'or') {
      return String(f.expr || '').split(',').some((term) => {
        const m = term.trim().match(/^([A-Za-z_][\w]*)\.([A-Za-z_][\w]*)\.(.*)$/s);
        if (!m) return false;
        return matchFilter(r, { col: m[1], op: m[2], val: m[3] });
      });
    }
    return true;
  }
  function applyFilters(list, filters) {
    if (!filters || !filters.length) return list.slice();
    return list.filter((r) => filters.every((f) => matchFilter(r, f)));
  }
  function cmpVal(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    const sa = String(a), sb = String(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  function sortRows(list, orders) {
    return list.slice().sort((a, b) => {
      for (const o of orders) {
        const c = cmpVal(a[o.col], b[o.col]);
        if (c !== 0) return o.ascending ? c : -c;
      }
      return 0;
    });
  }
  function canViewPostId(postId, me) {
    const p = findById('posts', postId);
    return !!p && canViewProfileContent(p.author_id, me);
  }
  function canUpdate(table, row, me) {
    if (!me) return false;
    switch (table) {
      case 'profiles': return row.auth_user_id === me && row.id === me && !row.is_demo;
      case 'follows': return row.following_id === me && row.status === 'pending';
      case 'posts': return row.author_id === me;
      case 'post_media': { const p = findById('posts', row.post_id); return !!p && p.author_id === me; }
      case 'comments': return row.author_id === me;
      case 'conversations': return row.kind === 'group' && isMember(row.id, me);
      case 'conversation_members': return row.user_id === me;
      case 'messages': return row.sender_id === me;
      case 'message_reactions': return row.user_id === me;
      case 'notifications': return row.user_id === me;
      case 'push_subscriptions': return row.user_id === me;
      case 'stories': return row.author_id === me;
      case 'story_highlights': return row.owner_id === me;
      case 'scrapbook_items': return isMember(row.conversation_id, me) && (row.author_id === me || isGroupAdmin(row.conversation_id, me));
      default: return false;
    }
  }
  function validateScrapbookItem(row) {
    // Defaults are applied before NOT NULL / CHECK constraints in Postgres.
    const kind = row.kind;
    if (!['photo', 'sticker', 'doodle'].includes(kind)) throw err('violates check constraint "scrapbook_items_kind_check"', '23514');
    const x = row.x === undefined || row.x === null ? 50 : Number(row.x);
    const y = row.y === undefined || row.y === null ? 50 : Number(row.y);
    const size = row.size === undefined || row.size === null ? 1 : Number(row.size);
    if (!(x >= 0 && x <= 100)) throw err('violates check constraint "scrapbook_items_x_check"', '23514');
    if (!(y >= 0 && y <= 100)) throw err('violates check constraint "scrapbook_items_y_check"', '23514');
    if (!(size > 0.2 && size <= 4)) throw err('violates check constraint "scrapbook_items_size_check"', '23514');
    const mediaPath = row.media_path === undefined ? null : row.media_path;
    const stickerKey = row.sticker_key === undefined ? null : row.sticker_key;
    const stickerOk = kind === 'sticker' && !!stickerKey && mediaPath == null;
    const mediaOk = (kind === 'photo' || kind === 'doodle') && !!mediaPath && stickerKey == null;
    if (!stickerOk && !mediaOk) throw err('violates check constraint "scrapbook_items_shape_check"', '23514');
    if (kind === 'sticker' && !rows('scrapbook_stickers').some((s) => s.key === stickerKey)) throw err('violates foreign key constraint "scrapbook_items_sticker_key_fkey"', '23503');
  }
  function canDelete(table, row, me) {
    if (!me) return false;
    switch (table) {
      case 'follows': return row.follower_id === me || row.following_id === me;
      case 'blocks': return row.blocker_id === me;
      case 'posts': return row.author_id === me;
      case 'post_media': { const p = findById('posts', row.post_id); return !!p && p.author_id === me; }
      case 'post_likes': return row.user_id === me;
      case 'comment_likes': return row.user_id === me;
      case 'comments': return row.author_id === me;
      case 'saved_posts': return row.user_id === me;
      case 'message_reactions': return row.user_id === me;
      case 'notifications': return row.user_id === me;
      case 'push_subscriptions': return row.user_id === me;
      case 'capsule_contents': return row.created_by === me;
      case 'stories': return row.author_id === me;
      case 'story_highlights': return row.owner_id === me;
      case 'highlight_items': { const h = findById('story_highlights', row.highlight_id); return !!h && h.owner_id === me; }
      case 'close_garden_friends': return row.owner_id === me;
      case 'scrapbook_items': return isMember(row.conversation_id, me) && (row.author_id === me || isGroupAdmin(row.conversation_id, me));
      default: return false;
    }
  }
  function validateInsert(table, row, me) {
    if (!me) throw err('permission denied for table ' + table, '42501');
    switch (table) {
      case 'follows': {
        if (row.follower_id !== me) throw err('new row violates row-level security policy for table "follows"', '42501');
        if (row.follower_id === row.following_id) throw err('violates check constraint "follows_not_self"', '23514');
        const target = findById('profiles', row.following_id);
        if (!target) throw err('violates foreign key constraint "follows_following_fkey"', '23503');
        if (blockedPair(row.follower_id, row.following_id)) throw err('new row violates row-level security policy for table "follows"', '42501');
        const want = target.is_private ? 'pending' : 'accepted';
        if ((row.status || 'accepted') !== want) throw err('new row violates row-level security policy for table "follows"', '42501');
        break;
      }
      case 'blocks':
        if (row.blocker_id !== me || row.blocker_id === row.blocked_id) throw err('new row violates row-level security policy for table "blocks"', '42501');
        break;
      case 'posts':
        if (row.author_id !== me) throw err('new row violates row-level security policy for table "posts"', '42501');
        if (String(row.caption || '').length > 2200) throw err('violates check constraint "posts_caption_len"', '23514');
        break;
      case 'post_media': {
        const p = findById('posts', row.post_id);
        if (!p || p.author_id !== me) throw err('new row violates row-level security policy for table "post_media"', '42501');
        if (!['image', 'video'].includes(row.kind)) throw err('violates check constraint "post_media_kind_check"', '23514');
        break;
      }
      case 'post_likes':
        if (row.user_id !== me || !canViewPostId(row.post_id, me)) throw err('new row violates row-level security policy for table "post_likes"', '42501');
        break;
      case 'comments': {
        if (row.author_id !== me || !canViewPostId(row.post_id, me)) throw err('new row violates row-level security policy for table "comments"', '42501');
        const body = String(row.body || '');
        if (body.length < 1 || body.length > 1000) throw err('violates check constraint "comments_body_len"', '23514');
        if (row.parent_id) {
          const parent = findById('comments', row.parent_id);
          if (!parent || parent.post_id !== row.post_id || parent.parent_id) throw err('Replies can only target a top-level comment on the same post');
        }
        break;
      }
      case 'comment_likes': {
        const c = findById('comments', row.comment_id);
        if (row.user_id !== me || !c || !canViewPostId(c.post_id, me)) throw err('new row violates row-level security policy for table "comment_likes"', '42501');
        break;
      }
      case 'saved_posts':
        if (row.user_id !== me || !canViewPostId(row.post_id, me)) throw err('new row violates row-level security policy for table "saved_posts"', '42501');
        break;
      case 'messages': {
        if (row.sender_id !== me) throw err('new row violates row-level security policy for table "messages"', '42501');
        if (!isMember(row.conversation_id, me)) throw err('new row violates row-level security policy for table "messages"', '42501');
        if (rows('conversation_members').some((m) => m.conversation_id === row.conversation_id && m.user_id !== me && blockedPair(me, m.user_id))) {
          throw err('new row violates row-level security policy for table "messages"', '42501');
        }
        const kind = row.kind || 'text';
        if (!['text', 'image', 'video', 'voice', 'post'].includes(kind)) throw err('violates check constraint "messages_kind_check"', '23514');
        if (kind === 'text' && !String(row.body || '').trim()) throw err('Message cannot be empty');
        if (String(row.body || '').length > 4000) throw err('violates check constraint "messages_body_len"', '23514');
        if (row.reply_to_id) {
          const rep = findById('messages', row.reply_to_id);
          if (!rep || rep.conversation_id !== row.conversation_id) throw err('Reply must belong to the same conversation');
        }
        if (row.shared_post_id && !canViewPostId(row.shared_post_id, me)) throw err('You cannot share a post you cannot view');
        break;
      }
      case 'message_reactions': {
        const m = findById('messages', row.message_id);
        if (row.user_id !== me || !m || !isMember(m.conversation_id, me)) throw err('new row violates row-level security policy for table "message_reactions"', '42501');
        if (String(row.emoji || '').length < 1 || String(row.emoji || '').length > 16) throw err('violates check constraint "message_reactions_emoji_len"', '23514');
        break;
      }
      case 'push_subscriptions':
        if (row.user_id !== me) throw err('new row violates row-level security policy for table "push_subscriptions"', '42501');
        break;
      case 'reports':
        if (row.reporter_id !== me) throw err('new row violates row-level security policy for table "reports"', '42501');
        break;
      case 'capsule_contents': {
        const until = row.sealed_until ? new Date(row.sealed_until).getTime() : NaN;
        const okSubject = row.subject_kind === 'post'
          ? (() => { const p = row.post_id ? findById('posts', row.post_id) : null; return !!p && p.author_id === me; })()
          : row.subject_kind === 'message'
            ? (() => { const m = row.message_id ? findById('messages', row.message_id) : null; return !!m && m.sender_id === me; })()
            : false;
        const hasSubject = row.subject_kind === 'post'
          ? !!row.post_id && !row.message_id
          : row.subject_kind === 'message' ? !!row.message_id && !row.post_id : false;
        if (row.created_by !== me || !Number.isFinite(until) || until <= Date.now() || !okSubject || !hasSubject || !Array.isArray(row.media ?? [])) {
          throw err('new row violates row-level security policy for table "capsule_contents"', '42501');
        }
        break;
      }
      case 'stories': {
        if (row.author_id !== me) throw err('new row violates row-level security policy for table "stories"', '42501');
        if (!['image', 'video'].includes(row.kind || 'image')) throw err('violates check constraint "stories_kind_check"', '23514');
        const aud = row.audience || 'followers';
        if (!['followers', 'close'].includes(aud)) throw err('violates check constraint "stories_audience_check"', '23514');
        if (String(row.caption || '').length > 300) throw err('violates check constraint "stories_caption_len"', '23514');
        break;
      }
      case 'story_highlights':
        if (row.owner_id !== me) throw err('new row violates row-level security policy for table "story_highlights"', '42501');
        break;
      case 'highlight_items': {
        const h = findById('story_highlights', row.highlight_id);
        if (!h || h.owner_id !== me) throw err('new row violates row-level security policy for table "highlight_items"', '42501');
        break;
      }
      case 'close_garden_friends': {
        if (row.owner_id !== me || row.friend_id === me) throw err('new row violates row-level security policy for table "close_garden_friends"', '42501');
        if (!followsAccepted(row.friend_id, row.owner_id) || blockedPair(row.owner_id, row.friend_id)) {
          throw err('new row violates row-level security policy for table "close_garden_friends"', '42501');
        }
        break;
      }
      case 'scrapbook_items': {
        const conv = findById('conversations', row.conversation_id);
        if (row.author_id !== me || !isMember(row.conversation_id, me) || !conv || conv.kind !== 'group') {
          throw err('new row violates row-level security policy for table "scrapbook_items"', '42501');
        }
        if (rows('conversation_members').some((m) => m.conversation_id === row.conversation_id && m.user_id !== me && blockedPair(me, m.user_id))) {
          throw err('new row violates row-level security policy for table "scrapbook_items"', '42501');
        }
        validateScrapbookItem(row);
        break;
      }
      default:
        throw err('permission denied for table ' + table, '42501');
    }
  }
  function validateProfilePatch(patch) {
    if (patch.username !== undefined && !/^[a-z0-9_.]{3,24}$/.test(String(patch.username))) {
      throw err('violates check constraint "profiles_username_format"', '23514');
    }
    if (patch.display_name !== undefined && String(patch.display_name).length > 60) throw err('violates check constraint "profiles_display_name_len"', '23514');
    if (patch.bio !== undefined && String(patch.bio).length > 200) throw err('violates check constraint "profiles_bio_len"', '23514');
    if (patch.timezone !== undefined && patch.timezone !== null && String(patch.timezone).length > 64) {
      throw err('violates check constraint "profiles_timezone_len"', '23514');
    }
    if (patch.birthday_month !== undefined || patch.birthday_day !== undefined) {
      const m = patch.birthday_month, d = patch.birthday_day;
      const bothNull = (m === null || m === undefined) && (d === null || d === undefined);
      const valid = bothNull || (Number.isInteger(Number(m)) && Number(m) >= 1 && Number(m) <= 12 && Number.isInteger(Number(d)) && Number(d) >= 1 && Number(d) <= 31 && m !== null && d !== null);
      if (!valid) throw err('violates check constraint "profiles_birthday_check"', '23514');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Query builder                                                       */
  /* ------------------------------------------------------------------ */
  function makeQuery(table) {
    const q = {
      _table: table, _action: 'select', _select: '*', _head: false, _count: null,
      _filters: [], _orders: [], _limit: null, _single: null, _payload: null, _onConflict: null, _returning: false,
      select(cols, opts) {
        this._select = cols || '*';
        if (this._action !== 'select') this._returning = true;
        if (opts) {
          if (opts.head) this._head = true;
          if (opts.count) this._count = opts.count;
        }
        return this;
      },
      insert(payload) { this._action = 'insert'; this._payload = payload; return this; },
      update(patch) { this._action = 'update'; this._payload = patch; return this; },
      delete() { this._action = 'delete'; return this; },
      upsert(payload, opts) { this._action = 'upsert'; this._payload = payload; this._onConflict = opts && opts.onConflict; return this; },
      eq(col, val) { this._filters.push({ col, op: 'eq', val }); return this; },
      neq(col, val) { this._filters.push({ col, op: 'neq', val }); return this; },
      in(col, vals) { this._filters.push({ col, op: 'in', val: vals }); return this; },
      ilike(col, pattern) { this._filters.push({ col, op: 'ilike', val: pattern }); return this; },
      gt(col, val) { this._filters.push({ col, op: 'gt', val }); return this; },
      gte(col, val) { this._filters.push({ col, op: 'gte', val }); return this; },
      lt(col, val) { this._filters.push({ col, op: 'lt', val }); return this; },
      lte(col, val) { this._filters.push({ col, op: 'lte', val }); return this; },
      is(col, val) { this._filters.push({ col, op: 'is', val }); return this; },
      or(expr) { this._filters.push({ op: 'or', expr }); return this; },
      order(col, opts) { this._orders.push({ col, ascending: !(opts && opts.ascending === false) }); return this; },
      limit(n) { this._limit = n; return this; },
      maybeSingle() { this._single = 'maybe'; return this; },
      single() { this._single = 'single'; return this; },
      then(resolve, reject) {
        return new Promise((res) => { setTimeout(() => res(execute(this)), 0); }).then(resolve, reject);
      }
    };
    return q;
  }
  function execute(q) {
    const table = q._table, me = authId();
    try {
      if (q._action === 'select') return runSelect(q, table, me);
      if (q._action === 'insert') return runInsert(q, table, me);
      if (q._action === 'update') return runUpdate(q, table, me);
      if (q._action === 'delete') return runDelete(q, table, me);
      if (q._action === 'upsert') return runUpsert(q, table, me);
    } catch (e) {
      return { data: null, error: e && e.code ? e : err(e && e.message ? e.message : e), count: null };
    }
    return { data: null, error: err('Unsupported action'), count: null };
  }
  function runSelect(q, table, me) {
    if (!me) return { data: null, error: err('permission denied for table ' + table, '42501'), count: null };
    let list = applyFilters(visibleRows(table, me), q._filters);
    if (q._orders.length) list = sortRows(list, q._orders);
    const count = q._count === 'exact' ? list.length : null;
    if (q._limit != null) list = list.slice(0, q._limit);
    if (q._head) return { data: null, error: null, count };
    let out = list.map((r) => projectRow(table, r, q._select, me));
    if (q._single === 'maybe') {
      if (out.length > 1) return { data: null, error: err('JSON object requested, multiple (or no) rows returned', 'PGRST116'), count };
      out = out[0] || null;
    } else if (q._single === 'single') {
      if (out.length !== 1) return { data: null, error: err('JSON object requested, multiple (or no) rows returned', 'PGRST116'), count };
      out = out[0];
    }
    return { data: out, error: null, count };
  }
  function finalizeReturning(q, table, list, me) {
    if (!q._returning) return null;
    let out = list.map((r) => projectRow(table, r, q._select, me));
    if (q._single === 'maybe') out = out[0] || null;
    else if (q._single === 'single') {
      if (out.length !== 1) throw err('JSON object requested, multiple (or no) rows returned', 'PGRST116');
      out = out[0];
    }
    return out;
  }
  function runInsert(q, table, me) {
    const items = Array.isArray(q._payload) ? q._payload : [q._payload];
    const created = [];
    for (const item of items) {
      const row = Object.assign({}, item);
      validateInsert(table, row, me);
      const made = insertRow(table, row, { onConflict: q._onConflict === 'ignore' ? 'ignore' : undefined });
      if (made) created.push(made);
    }
    return { data: finalizeReturning(q, table, created, me), error: null };
  }
  function runUpdate(q, table, me) {
    if (!me) return { data: null, error: err('permission denied for table ' + table, '42501') };
    const matched = applyFilters(visibleRows(table, me), q._filters).filter((r) => canUpdate(table, r, me));
    const updated = [];
    for (const r of matched) {
      const patch = Object.assign({}, q._payload);
      if (table === 'profiles') validateProfilePatch(patch);
      if (table === 'follows' && patch.status !== undefined && !['pending', 'accepted'].includes(patch.status)) {
        throw err('violates check constraint "follows_status_check"', '23514');
      }
      if (table === 'scrapbook_items') {
        const allowed = new Set(['x', 'y', 'rotation', 'size']);
        if (Object.keys(patch).some((k) => !allowed.has(k))) throw err('permission denied for table scrapbook_items', '42501');
        validateScrapbookItem(Object.assign({}, r, patch));
      }
      updateRow(table, r, patch);
      updated.push(r);
    }
    return { data: finalizeReturning(q, table, updated, me), error: null };
  }
  function runDelete(q, table, me) {
    if (!me) return { data: null, error: err('permission denied for table ' + table, '42501') };
    const matched = applyFilters(visibleRows(table, me), q._filters).filter((r) => canDelete(table, r, me));
    for (const r of matched) {
      if (table === 'posts') { if (rows('posts').includes(r)) deletePostCascade(r); }
      else if (table === 'conversations') { if (rows('conversations').includes(r)) cascadeDeleteConversation(r); }
      else if (rows(table).includes(r)) deleteRow(table, r);
    }
    return { data: null, error: null };
  }
  function runUpsert(q, table, me) {
    const items = Array.isArray(q._payload) ? q._payload : [q._payload];
    const cols = String(q._onConflict || 'id').split(',').map((s) => s.trim());
    const out = [];
    for (const item of items) {
      const existing = rows(table).find((r) => cols.every((c) => r[c] === item[c]));
      if (existing) {
        if (!canUpdate(table, existing, me)) throw err('new row violates row-level security policy for table "' + table + '"', '42501');
        updateRow(table, existing, Object.assign({ updated_at: nextTs() }, item));
        out.push(existing);
      } else {
        validateInsert(table, item, me);
        out.push(insertRow(table, item));
      }
    }
    return { data: finalizeReturning(q, table, out, me), error: null };
  }

  /* ------------------------------------------------------------------ */
  /* RPCs (mirrors supabase/schema.sql)                                  */
  /* ------------------------------------------------------------------ */
  const DEMO_IDS = {
    mia: 'd0000000-0000-4000-8000-000000000001',
    noah: 'd0000000-0000-4000-8000-000000000002',
    iris: 'd0000000-0000-4000-8000-000000000003',
    theo: 'd0000000-0000-4000-8000-000000000004'
  };
  function ago(ms) { return new Date(Date.now() - ms).toISOString(); }

  function rpcDemoSeed() {
    const me = authId();
    if (!me) throw err('Not authenticated');
    const cMia = DEMO_IDS.mia, cNoah = DEMO_IDS.noah, cIris = DEMO_IDS.iris, cTheo = DEMO_IDS.theo;
    const ins = (table, row) => insertRow(table, row, { onConflict: 'ignore' });

    ins('profiles', { id: cMia, username: 'demo.mia', display_name: 'Mia Luna', bio: 'Chasing sunsets & butterflies 🦋  |  demo account', avatar_url: 'demo:avatar/mia', is_demo: true, created_at: ago(90 * 86400000) });
    ins('profiles', { id: cNoah, username: 'demo.noah', display_name: 'Noah Wren', bio: 'Film photos and slow mornings  |  demo account', avatar_url: 'demo:avatar/noah', is_demo: true, created_at: ago(80 * 86400000) });
    ins('profiles', { id: cIris, username: 'demo.iris', display_name: 'Iris Bloom', bio: 'Ceramics, coffee, cats  |  demo account', avatar_url: 'demo:avatar/iris', is_demo: true, created_at: ago(70 * 86400000) });
    ins('profiles', { id: cTheo, username: 'demo.theo', display_name: 'Theo Kite', bio: 'Skateboards and synth waves  |  demo account', avatar_url: 'demo:avatar/theo', is_demo: true, created_at: ago(60 * 86400000) });

    const posts = [
      ['d1000000-0000-4000-8000-000000000001', cMia, 'Golden hour on the ridge. The sky really said 🦋✨', 2 * 3600000],
      ['d1000000-0000-4000-8000-000000000002', cNoah, 'Slow morning, film grain, oat latte. ☕', 5 * 3600000],
      ['d1000000-0000-4000-8000-000000000003', cIris, 'New glaze batch out of the kiln — lavender dream.', 8 * 3600000],
      ['d1000000-0000-4000-8000-000000000004', cTheo, 'Night session downtown. Kickflip almost landed.', 12 * 3600000],
      ['d1000000-0000-4000-8000-000000000005', cMia, 'Found this little butterfly garden behind the old library.', 24 * 3600000],
      ['d1000000-0000-4000-8000-000000000006', cNoah, 'Mountains were moody today. Worth the cold.', 28 * 3600000]
    ];
    for (const [id, author, caption, agoMs] of posts) {
      ins('posts', { id, author_id: author, caption, is_demo: true, created_at: ago(agoMs), updated_at: ago(agoMs) });
    }
    const media = [
      ['d1100000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'demo:art/sunset', 'none'],
      ['d1100000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 'demo:art/coffee', 'warm'],
      ['d1100000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', 'demo:art/ceramics', 'none'],
      ['d1100000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000004', 'demo:art/skate', 'cool'],
      ['d1100000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000005', 'demo:art/garden', 'none'],
      ['d1100000-0000-4000-8000-000000000006', 'd1000000-0000-4000-8000-000000000006', 'demo:art/mountains', 'vintage']
    ];
    for (const [id, postId, url, filter] of media) {
      ins('post_media', { id, post_id: postId, position: 0, kind: 'image', external_url: url, filter });
    }

    const follows = [
      [cMia, cNoah], [cMia, cIris], [cNoah, cTheo], [cIris, cMia], [cTheo, cMia], [cNoah, cIris]
    ];
    for (const [a, b] of follows) ins('follows', { follower_id: a, following_id: b, status: 'accepted', is_demo: true });

    const p1 = 'd1000000-0000-4000-8000-000000000001';
    const p2 = 'd1000000-0000-4000-8000-000000000002';
    const p3 = 'd1000000-0000-4000-8000-000000000003';
    const p4 = 'd1000000-0000-4000-8000-000000000004';
    const p5 = 'd1000000-0000-4000-8000-000000000005';
    const p6 = 'd1000000-0000-4000-8000-000000000006';
    const likes = [
      [p1, cNoah], [p1, cIris], [p1, cTheo],
      [p2, cMia], [p2, cIris],
      [p3, cMia], [p3, cTheo], [p3, cNoah],
      [p4, cNoah],
      [p5, cIris], [p5, cTheo], [p5, cNoah],
      [p6, cMia]
    ];
    for (const [postId, userId] of likes) ins('post_likes', { post_id: postId, user_id: userId, is_demo: true });

    const c1 = 'd2000000-0000-4000-8000-000000000001';
    const c2 = 'd2000000-0000-4000-8000-000000000002';
    const c3 = 'd2000000-0000-4000-8000-000000000003';
    const c4 = 'd2000000-0000-4000-8000-000000000004';
    const c5 = 'd2000000-0000-4000-8000-000000000005';
    const c6 = 'd2000000-0000-4000-8000-000000000006';
    const c7 = 'd2000000-0000-4000-8000-000000000007';
    const c8 = 'd2000000-0000-4000-8000-000000000008';
    const c9 = 'd2000000-0000-4000-8000-000000000009';
    const comments = [
      [c1, p1, cIris, null, 'This palette is unreal 😍', 100 * 60000],
      [c2, p1, cNoah, c1, 'Right? Need the camera settings!', 95 * 60000],
      [c3, p1, cTheo, null, 'Take me next time 🥾', 80 * 60000],
      [c4, p2, cMia, null, 'A whole mood ☕', 4 * 3600000],
      [c5, p3, cTheo, null, 'The glaze 😍', 7 * 3600000],
      [c6, p3, cIris, c5, 'Thank you!! 🥹', 6 * 3600000],
      [c7, p4, cNoah, null, 'Next try you got it', 11 * 3600000],
      [c8, p5, cIris, null, 'Saving this spot 📌', 22 * 3600000],
      [c9, p6, cMia, null, 'Breathtaking 🏔️', 26 * 3600000]
    ];
    for (const [id, postId, author, parent, body, agoMs] of comments) {
      ins('comments', { id, post_id: postId, author_id: author, parent_id: parent, body, is_demo: true, created_at: ago(agoMs), updated_at: ago(agoMs) });
    }
    ins('comment_likes', { comment_id: c1, user_id: cMia, is_demo: true });
    ins('comment_likes', { comment_id: c1, user_id: cTheo, is_demo: true });
    ins('comment_likes', { comment_id: c4, user_id: cNoah, is_demo: true });
    ins('comment_likes', { comment_id: c5, user_id: cIris, is_demo: true });

    ins('follows', { follower_id: cMia, following_id: me, status: 'accepted', is_demo: true });
    ins('follows', { follower_id: cNoah, following_id: me, status: 'accepted', is_demo: true });

    if (!rows('notifications').some((n) => n.user_id === me && n.is_demo)) {
      insertRow('notifications', { user_id: me, actor_id: cMia, type: 'follow', body: 'Mia Luna started following you', is_demo: true, created_at: ago(34 * 60000) });
      insertRow('notifications', { user_id: me, actor_id: cNoah, type: 'follow', body: 'Noah Wren started following you', is_demo: true, created_at: ago(12 * 60000) });
    }

    let conv = rows('conversations').find((c) => c.kind === 'group' && c.is_demo && c.created_by === me);
    if (!conv) {
      conv = insertRow('conversations', { kind: 'group', title: 'Papillon Lounge 🦋', created_by: me, is_demo: true, created_at: ago(3600000), updated_at: ago(3600000) });
      insertRow('conversation_members', { conversation_id: conv.id, user_id: me, role: 'admin', joined_at: ago(3600000), last_read_at: nowIso() });
      insertRow('conversation_members', { conversation_id: conv.id, user_id: cMia, role: 'member', joined_at: ago(3600000), last_read_at: ago(3600000) });
      insertRow('conversation_members', { conversation_id: conv.id, user_id: cNoah, role: 'member', joined_at: ago(3600000), last_read_at: ago(3600000) });
      insertRow('conversation_members', { conversation_id: conv.id, user_id: cIris, role: 'member', joined_at: ago(3600000), last_read_at: ago(3600000) });
      insertRow('messages', { conversation_id: conv.id, sender_id: cMia, kind: 'text', body: 'Welcome to Papillon! 🦋 This is a demo group chat so you can try everything out.', is_demo: true, created_at: ago(56 * 60000) });
      insertRow('messages', { conversation_id: conv.id, sender_id: cNoah, kind: 'text', body: 'Send a message, react with 🦋, or hold the mic to record a voice note.', is_demo: true, created_at: ago(54 * 60000) });
      insertRow('messages', { conversation_id: conv.id, sender_id: cIris, kind: 'text', body: 'Anything marked Demo is sample content — remove it all from Settings → Demo data.', is_demo: true, created_at: ago(52 * 60000) });
      insertRow('messages', { conversation_id: conv.id, sender_id: cMia, kind: 'post', body: '', shared_post_id: p2, is_demo: true, created_at: ago(50 * 60000) });
      insertRow('messages', { conversation_id: conv.id, sender_id: cTheo, kind: 'text', body: 'Enjoy! ✨', is_demo: true, created_at: ago(48 * 60000) });
    }
    const mine = findById('profiles', me);
    if (mine && !mine.demo_seeded) updateRow('profiles', mine, { demo_seeded: true });
  }

  function rpcDemoClear() {
    const me = authId();
    if (!me) throw err('Not authenticated');
    const demoIds = rows('profiles').filter((p) => p.is_demo).map((p) => p.id);
    const demoSet = new Set(demoIds);

    for (const c of rows('conversations').filter((x) => x.is_demo)) cascadeDeleteConversation(c);
    if (demoIds.length) {
      for (const m of rows('conversation_members').filter((x) => demoSet.has(x.user_id))) deleteRow('conversation_members', m);
      for (const c of [...rows('conversations')]) {
        if (!rows('conversation_members').some((m) => m.conversation_id === c.id)) cascadeDeleteConversation(c);
      }
    }
    for (const n of rows('notifications').filter((x) => x.is_demo || (x.actor_id && demoSet.has(x.actor_id)))) deleteRow('notifications', n);
    for (const p of rows('posts').filter((x) => x.is_demo)) deletePostCascade(p);
    for (const c of rows('comments').filter((x) => x.is_demo && !x.parent_id)) deleteRow('comments', c);
    for (const c of rows('comments').filter((x) => x.is_demo)) { if (rows('comments').includes(c)) deleteRow('comments', c); }
    if (demoIds.length) {
      for (const f of rows('follows').filter((x) => demoSet.has(x.follower_id) || demoSet.has(x.following_id))) deleteRow('follows', f);
      for (const b of rows('blocks').filter((x) => demoSet.has(x.blocker_id) || demoSet.has(x.blocked_id))) deleteRow('blocks', b);
      for (const p of rows('profiles').filter((x) => demoSet.has(x.id))) deleteRow('profiles', p);
    }
  }

  function rpcUnreadCounts() {
    const me = authId();
    if (!me) return [];
    const out = [];
    for (const cm of rows('conversation_members').filter((m) => m.user_id === me)) {
      const unread = rows('messages').filter((msg) =>
        msg.conversation_id === cm.conversation_id &&
        msg.sender_id !== me &&
        !msg.deleted_at &&
        (!cm.last_read_at || msg.created_at > cm.last_read_at)
      ).length;
      if (unread > 0) out.push({ conversation_id: cm.conversation_id, unread });
    }
    return out;
  }

  function rpcGetOrCreateDirect(pOther) {
    const me = authId();
    if (!me) throw err('Not authenticated');
    if (!pOther || pOther === me) throw err('Pick someone else to chat with');
    const other = findById('profiles', pOther);
    if (!other || !other.auth_user_id) throw err('User not found');
    if (blockedPair(me, pOther)) throw err('You cannot message this user');
    const existing = rows('conversations')
      .filter((c) => c.kind === 'direct' && !c.is_demo)
      .filter((c) => {
        const ms = rows('conversation_members').filter((m) => m.conversation_id === c.id);
        return ms.length === 2 && ms.some((m) => m.user_id === me) && ms.some((m) => m.user_id === pOther);
      })
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))[0];
    if (existing) return existing.id;
    const conv = insertRow('conversations', { kind: 'direct', created_by: me });
    insertRow('conversation_members', { conversation_id: conv.id, user_id: me, role: 'admin' });
    insertRow('conversation_members', { conversation_id: conv.id, user_id: pOther, role: 'member' });
    return conv.id;
  }

  function rpcCreateGroup(pTitle, pMemberIds) {
    const me = authId();
    if (!me) throw err('Not authenticated');
    let title = String(pTitle == null ? '' : pTitle).trim().slice(0, 80);
    if (title.length < 1) title = 'New group';
    const conv = insertRow('conversations', { kind: 'group', title, created_by: me });
    insertRow('conversation_members', { conversation_id: conv.id, user_id: me, role: 'admin' });
    for (const id of [...new Set(pMemberIds || [])]) {
      if (id === me) continue;
      const p = findById('profiles', id);
      if (p && p.auth_user_id && !blockedPair(me, id)) {
        if (!rows('conversation_members').some((m) => m.conversation_id === conv.id && m.user_id === id)) {
          insertRow('conversation_members', { conversation_id: conv.id, user_id: id, role: 'member' });
        }
      }
    }
    if (rows('conversation_members').filter((m) => m.conversation_id === conv.id).length < 2) {
      cascadeDeleteConversation(conv);
      throw err('Pick at least one person to start a group');
    }
    return conv.id;
  }

  function rpcAddGroupMembers(pConversation, pMemberIds) {
    const me = authId();
    if (!me || !isMember(pConversation, me)) throw err('Not a member of this chat');
    const conv = findById('conversations', pConversation);
    if (!conv || conv.kind !== 'group') throw err('You can only add people to group chats');
    for (const id of [...new Set(pMemberIds || [])]) {
      if (id === me) continue;
      const p = findById('profiles', id);
      if (p && p.auth_user_id && !blockedPair(me, id)) {
        if (!rows('conversation_members').some((m) => m.conversation_id === pConversation && m.user_id === id)) {
          insertRow('conversation_members', { conversation_id: pConversation, user_id: id, role: 'member' });
        }
      }
    }
  }

  function rpcLeaveConversation(pConversation) {
    const me = authId();
    if (!me || !isMember(pConversation, me)) throw err('Not a member of this chat');
    const conv = findById('conversations', pConversation);
    if (!conv) throw err('Not a member of this chat');
    if (conv.kind === 'direct') { cascadeDeleteConversation(conv); return; }
    deleteRow('conversation_members', rows('conversation_members').find((m) => m.conversation_id === pConversation && m.user_id === me));
    const members = rows('conversation_members').filter((m) => m.conversation_id === pConversation);
    if (members.length && !members.some((m) => m.role === 'admin')) {
      const next = members.slice().sort((a, b) => (a.joined_at < b.joined_at ? -1 : a.joined_at > b.joined_at ? 1 : 0))[0];
      updateRow('conversation_members', next, { role: 'admin' });
    }
    if (!rows('conversation_members').some((m) => m.conversation_id === pConversation)) cascadeDeleteConversation(conv);
  }

  function rpcOpenCapsule(pSubjectKind, pSubjectId) {
    const me = authId();
    if (!me || !pSubjectId || (pSubjectKind !== 'post' && pSubjectKind !== 'message')) return false;
    const cap = rows('capsule_contents').find((c) => c.subject_kind === pSubjectKind && (pSubjectKind === 'post' ? c.post_id === pSubjectId : c.message_id === pSubjectId));
    if (!cap) return false;
    if (pSubjectKind === 'post') {
      if (!canViewPostId(pSubjectId, me)) return false;
    } else {
      const m = findById('messages', pSubjectId);
      if (!m || !isMember(m.conversation_id, me)) return false;
    }
    if (cap.opened_at) return true;
    if (new Date(cap.sealed_until).getTime() > Date.now()) return false;
    if (pSubjectKind === 'post') {
      const post = findById('posts', pSubjectId);
      if (post && post.is_sealed) {
        updateRow('posts', post, { caption: cap.body, is_sealed: false, sealed_until: null, updated_at: nowIso() });
        if (Array.isArray(cap.media) && cap.media.length) {
          for (const item of cap.media) {
            insertRow('post_media', {
              id: uuid(), post_id: pSubjectId,
              position: item.position == null ? 0 : item.position,
              kind: item.kind || 'image',
              storage_path: item.path || item.storage_path || null,
              external_url: item.url || null,
              filter: item.filter || 'none',
              width: item.width == null ? null : item.width,
              height: item.height == null ? null : item.height,
              duration_ms: item.duration_ms == null ? null : item.duration_ms
            });
          }
        }
      }
    } else {
      const m = findById('messages', pSubjectId);
      if (m && m.body !== cap.body) updateRow('messages', m, { body: cap.body });
    }
    updateRow('capsule_contents', cap, { opened_at: cap.opened_at || nowIso() });
    return true;
  }

  function rpcClaimSecretCode(pCode) {
    const me = authId();
    if (!me || pCode == null) return false;
    const code = String(pCode);
    const species = rows('butterfly_species').find((s) => s.key === code && s.unlock_kind === 'code');
    if (!species) return false;
    return grantUnlock(me, 'butterfly', code, 'code:' + code);
  }

  function rpcClaimEarlyBirdAt(pTs) {
    const me = authId();
    if (!me) return false;
    const profile = findById('profiles', me);
    const tz = (profile && profile.timezone) || 'UTC';
    const when = pTs ? new Date(pTs) : nowDate();
    if (Number.isNaN(when.getTime())) return false;
    const hour = localHourAt(when, tz);
    if (hour < 6 || hour >= 10) return false;
    return grantUnlock(me, 'butterfly', 'early_bird', 'moment:early_bird');
  }

  /* ---- Pass 4 helpers (mirror supabase/pass4.sql) ---- */
  function gardenStage(w) {
    return w >= 10 ? 4 : w >= 6 ? 3 : w >= 3 ? 2 : w >= 1 ? 1 : 0;
  }
  function ensureGarden(ownerId) {
    if (!ownerId || !findById('profiles', ownerId)) return;
    const active = rows('garden_pots').filter((g) => g.owner_id === ownerId && !g.bloomed_at);
    if (active.length >= 3) return;
    const owned = new Set(rows('collection_unlocks').filter((u) => u.user_id === ownerId && u.item_kind === 'flower').map((u) => u.item_key));
    const now = nowDate();
    const candidates = rows('posts')
      .filter((p) => p.author_id === ownerId && !p.is_demo
        && (!p.is_sealed || (p.sealed_until && new Date(p.sealed_until).getTime() <= now.getTime()))
        && !rows('garden_pots').some((g) => g.post_id === p.id))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)))
      .slice(0, 3 - active.length);
    const flowers = rows('flower_species').slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
    for (const post of candidates) {
      const used = new Set(rows('garden_pots').filter((g) => g.owner_id === ownerId && !g.bloomed_at && g.flower_key).map((g) => g.flower_key));
      const pick = flowers.find((f) => !owned.has(f.key) && !used.has(f.key))
        || flowers.find((f) => !owned.has(f.key))
        || flowers.find((f) => !used.has(f.key))
        || flowers[0];
      insertRow('garden_pots', { owner_id: ownerId, post_id: post.id, flower_key: pick ? pick.key : null });
    }
  }
  function rpcGetGarden(ownerId) {
    const me = authId();
    if (!me || !ownerId) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const owner = findById('profiles', ownerId);
    if (!owner) return { ok: false, error: 'not_found', message: 'That profile is not available.' };
    if (!canViewProfileContent(ownerId, me)) return { ok: false, error: 'not_visible', message: 'This garden is private.' };
    const total = rows('flower_species').length;
    if (owner.is_demo) {
      return {
        ok: true, owner_id: ownerId, is_owner: false, pots: [],
        flowers_owned: 0, flowers_total: total,
        birthday: { is_today: false, candles: 0, dropped: false, can_drop: false },
        moonflower: false, midnight_owned: false, seed_available: false
      };
    }
    ensureGarden(ownerId);
    const now = nowDate();
    const tz = owner.timezone || 'UTC';
    const today = localDay(now, tz);
    const hour = localParts(now, tz).hour;
    const isOwner = me === ownerId;
    const canWater = isOwner || (followsAccepted(me, ownerId) && !blockedPair(me, ownerId));
    const meP = findById('profiles', me);
    const meTz = (meP && meP.timezone) || 'UTC';
    const meToday = localDay(now, meTz);
    const owned = rows('collection_unlocks').filter((u) => u.user_id === ownerId && u.item_kind === 'flower').length;
    const pots = rows('garden_pots')
      .filter((g) => g.owner_id === ownerId && !g.bloomed_at)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .slice(0, 3)
      .map((g) => {
        const f = rows('flower_species').find((x) => x.key === g.flower_key);
        return {
          id: g.id, post_id: g.post_id, flower_key: g.flower_key,
          flower_name: f ? f.name : 'Mystery flower',
          palette: f ? clone(f.palette) : ['#B58AD9', '#F2C9DC', '#8FBF7A'],
          waters: g.waters, stage: gardenStage(g.waters),
          watered_today: rows('garden_waterings').some((w) => w.pot_id === g.id && w.user_id === me && w.water_day === meToday),
          can_water: canWater, planted_at: g.created_at
        };
      });
    const bdayToday = isBirthdayLocal(now, owner.birthday_month, owner.birthday_day, tz);
    let candles = 0, dropped = false, canDrop = false;
    if (bdayToday) {
      const year = localParts(now, tz).year;
      candles = rows('birthday_candles').filter((c) => c.owner_id === ownerId && c.year === year).length;
      dropped = rows('birthday_candles').some((c) => c.owner_id === ownerId && c.giver_id === me && c.year === year);
      canDrop = !isOwner && !dropped && followsAccepted(me, ownerId) && !blockedPair(me, ownerId);
    }
    let moonflower = false, midnightOwned = false, seedAvailable = false;
    if (isOwner) {
      moonflower = hour >= 0 && hour < 3;
      midnightOwned = rows('collection_unlocks').some((u) => u.user_id === me && u.item_kind === 'butterfly' && u.item_key === 'midnight_bloom');
      seedAvailable = hour >= 6 && hour < 10 && !rows('garden_seed_claims').some((c) => c.user_id === me && c.claim_day === meToday);
    }
    return {
      ok: true, owner_id: ownerId, is_owner: isOwner, pots,
      flowers_owned: owned, flowers_total: total,
      birthday: { is_today: bdayToday, candles, dropped, can_drop: canDrop },
      moonflower, midnight_owned: midnightOwned, seed_available: seedAvailable
    };
  }
  function rpcWaterPot(potId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const pot = findById('garden_pots', potId);
    if (!pot) return { ok: false, error: 'not_found', message: 'That pot no longer exists.' };
    if (pot.bloomed_at) return { ok: false, error: 'bloomed', message: 'This flower has already bloomed.' };
    if (!(me === pot.owner_id || (followsAccepted(me, pot.owner_id) && !blockedPair(me, pot.owner_id)))) {
      return { ok: false, error: 'not_allowed', message: 'Only the owner and accepted followers can water this garden.' };
    }
    const meP = findById('profiles', me);
    const tz = (meP && meP.timezone) || 'UTC';
    const today = localDay(nowDate(), tz);
    const made = insertRow('garden_waterings', { pot_id: potId, user_id: me, water_day: today }, { onConflict: 'ignore' });
    if (!made) return { ok: false, error: 'already_watered', message: 'You already watered this flower today.', waters: pot.waters };
    const next = Math.min((Number(pot.waters) || 0) + 1, 10);
    updateRow('garden_pots', pot, { waters: next });
    const flower = rows('flower_species').find((f) => f.key === pot.flower_key);
    const name = flower ? flower.name : '';
    let bloomed = false, unlocked = false;
    if (next >= 10) {
      updateRow('garden_pots', pot, { bloomed_at: nowIso() });
      bloomed = true;
      if (pot.flower_key) unlocked = grantUnlock(pot.owner_id, 'flower', pot.flower_key, 'garden:bloom');
    }
    if (me !== pot.owner_id) {
      insertRow('notifications', {
        user_id: pot.owner_id, actor_id: me, type: 'water', post_id: pot.post_id,
        body: (actorName(me) + ' watered your ' + (name || 'flower') + '.' + (bloomed ? ' It is in full bloom!' : '')).slice(0, 240)
      });
    }
    return {
      ok: true, waters: next, stage: gardenStage(next), bloomed,
      flower_key: pot.flower_key, flower_name: name || 'Mystery flower', unlocked,
      message: bloomed && unlocked ? 'Your ' + (name || 'flower') + ' bloomed! Unlocked in your Collection book.'
        : bloomed ? 'Your ' + (name || 'flower') + ' is in full bloom!'
          : 'Watered — ' + next + ' of 10.'
    };
  }
  function rpcClaimEarlySeed() {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const meP = findById('profiles', me);
    const tz = (meP && meP.timezone) || 'UTC';
    const now = nowDate();
    const hour = localParts(now, tz).hour;
    const day = localDay(now, tz);
    if (hour < 6 || hour >= 10) return { ok: false, error: 'outside_window', message: 'Dawn seeds only appear between 6 and 10 in the morning.' };
    const claim = insertRow('garden_seed_claims', { user_id: me, claim_day: day }, { onConflict: 'ignore' });
    if (!claim) return { ok: false, error: 'already_claimed', message: 'The dawn bird already visited you today.' };
    ensureGarden(me);
    const pot = rows('garden_pots')
      .filter((g) => g.owner_id === me && !g.bloomed_at)
      .sort((a, b) => (a.waters - b.waters) || (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))[0];
    if (!pot) {
      deleteRow('garden_seed_claims', claim);
      return { ok: false, error: 'no_pots', message: 'Share a post first — the bird needs a flower to nudge.' };
    }
    const next = pot.waters < 1 ? 1 : pot.waters < 3 ? 3 : pot.waters < 6 ? 6 : 10;
    updateRow('garden_pots', pot, { waters: next });
    const flower = rows('flower_species').find((f) => f.key === pot.flower_key);
    const name = flower ? flower.name : '';
    let bloomed = false, unlocked = false;
    if (next >= 10) {
      updateRow('garden_pots', pot, { bloomed_at: nowIso() });
      bloomed = true;
      if (pot.flower_key) unlocked = grantUnlock(me, 'flower', pot.flower_key, 'garden:bloom');
    }
    return {
      ok: true, pot_id: pot.id, waters: next, stage: gardenStage(next), bloomed,
      flower_key: pot.flower_key, flower_name: name || 'flower', unlocked,
      message: bloomed && unlocked ? 'The seed made your ' + (name || 'flower') + ' bloom! Unlocked in your Collection book.'
        : bloomed ? 'The seed made your ' + (name || 'flower') + ' bloom!'
          : 'A dawn seed nudged your ' + (name || 'flower') + ' to ' + next + ' of 10.'
    };
  }
  function rpcClaimMidnightBloom() {
    const me = authId();
    if (!me) return false;
    const meP = findById('profiles', me);
    const tz = (meP && meP.timezone) || 'UTC';
    const hour = localParts(nowDate(), tz).hour;
    if (hour < 0 || hour >= 3) return false;
    return grantUnlock(me, 'butterfly', 'midnight_bloom', 'moment:midnight_bloom');
  }
  function rpcDropBirthdayCandle(ownerId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    if (ownerId === me) return { ok: false, error: 'self', message: 'Friends drop candles on your cake — not you.' };
    const owner = findById('profiles', ownerId);
    if (!owner) return { ok: false, error: 'not_found', message: 'That profile is not available.' };
    if (blockedPair(me, ownerId)) return { ok: false, error: 'blocked', message: 'That profile is not available.' };
    if (!followsAccepted(me, ownerId)) return { ok: false, error: 'not_allowed', message: 'Only accepted followers can drop a birthday candle.' };
    const tz = owner.timezone || 'UTC';
    const now = nowDate();
    const year = localParts(now, tz).year;
    if (!isBirthdayLocal(now, owner.birthday_month, owner.birthday_day, tz)) {
      return { ok: false, error: 'not_birthday', message: 'It is not their birthday today.' };
    }
    const made = insertRow('birthday_candles', { owner_id: ownerId, giver_id: me, year }, { onConflict: 'ignore' });
    if (!made) return { ok: false, error: 'already', message: 'You already dropped a candle this year.' };
    const count = rows('birthday_candles').filter((c) => c.owner_id === ownerId && c.year === year).length;
    insertRow('notifications', {
      user_id: ownerId, actor_id: me, type: 'candle',
      body: (actorName(me) + ' dropped a birthday candle on your garden.').slice(0, 240)
    });
    return { ok: true, candles: count, message: 'A candle is glowing on the birthday cake.' };
  }
  function rpcSendButterflyNote(recipientId, rawBody) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    if (!recipientId) return { ok: false, error: 'not_found', message: 'That friend is not available.' };
    if (recipientId === me) return { ok: false, error: 'self', message: 'You cannot send a butterfly note to yourself.' };
    const recipient = findById('profiles', recipientId);
    if (!recipient) return { ok: false, error: 'not_found', message: 'That friend is not available.' };
    if (blockedPair(me, recipientId)) return { ok: false, error: 'blocked', message: 'That friend is not available.' };
    if (!(followsAccepted(me, recipientId) || followsAccepted(recipientId, me))) {
      return { ok: false, error: 'not_friends', message: 'Butterfly notes are only for friends — follow each other first.' };
    }
    const body = String(rawBody == null ? '' : rawBody).trim();
    if (body.length < 1) return { ok: false, error: 'empty', message: 'Write a little note first.' };
    if (body.length > 200) return { ok: false, error: 'too_long', message: 'Butterfly notes can be at most 200 characters.' };
    const meP = findById('profiles', me);
    const tz = (meP && meP.timezone) || 'UTC';
    const now = nowDate();
    const day = localDay(now, tz);
    const sent = rows('butterfly_notes').filter((n) => n.sender_id === me && localDay(new Date(n.created_at), tz) === day).length;
    const limit = 30;
    if (sent >= limit) {
      return { ok: false, error: 'limit', message: 'You have sent 30 butterfly notes today — the butterflies need rest. Try again tomorrow.', remaining: 0 };
    }
    const note = insertRow('butterfly_notes', { sender_id: me, recipient_id: recipientId, body, created_at: nowIso() });
    insertRow('notifications', {
      user_id: recipientId, actor_id: me, type: 'note', note_id: note.id,
      body: (actorName(me) + ' sent you a butterfly note: ' + body).slice(0, 300)
    });
    return { ok: true, id: note.id, remaining: Math.max(0, limit - (sent + 1)), message: 'Your butterfly is on its way!' };
  }
  function rpcReadButterflyNote(noteId) {
    const me = authId();
    if (!me || !noteId) return false;
    const note = findById('butterfly_notes', noteId);
    if (!note || note.recipient_id !== me) return false;
    if (!note.read_at) updateRow('butterfly_notes', note, { read_at: nowIso() });
    return true;
  }

  /* ---- Pass 5 helpers (mirror supabase/pass5.sql) ---- */
  function rpcMakeWish(rawBody, rawOpensAt) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const body = String(rawBody == null ? '' : rawBody).trim();
    if (body.length < 1) return { ok: false, error: 'empty', message: 'Write a little wish first.' };
    if (body.length > 300) return { ok: false, error: 'too_long', message: 'A wish can be at most 300 characters.' };
    if (rawOpensAt == null) return { ok: false, error: 'bad_date', message: 'Pick a date for your wish to open.' };
    const when = new Date(rawOpensAt);
    if (Number.isNaN(when.getTime())) return { ok: false, error: 'bad_date', message: 'Pick a date for your wish to open.' };
    const now = nowDate();
    if (when.getTime() <= now.getTime()) return { ok: false, error: 'past_date', message: 'Your wish needs to open in the future.' };
    const pending = rows('wishes').filter((w) => w.user_id === me && !w.opened_at).length;
    if (pending >= 30) return { ok: false, error: 'limit', message: 'You already have 30 wishes waiting to open.' };
    const wish = insertRow('wishes', { user_id: me, body, opens_at: when.toISOString(), created_at: now.toISOString() });
    return { ok: true, id: wish.id, opens_at: wish.opens_at, message: 'Your wish is sealed. It will open on the date you chose.' };
  }
  function rpcListMyWishes() {
    const me = authId();
    if (!me) return [];
    const now = nowDate().getTime();
    return rows('wishes').filter((w) => w.user_id === me)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .slice(0, 30)
      .map((w) => ({
        id: w.id, opens_at: w.opens_at, opened_at: w.opened_at, created_at: w.created_at,
        ready: new Date(w.opens_at).getTime() <= now, opened: !!w.opened_at,
        body: w.opened_at ? w.body : null
      }));
  }
  function rpcOpenWish(wishId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const w = rows('wishes').find((x) => x.id === wishId && x.user_id === me);
    if (!w) return { ok: false, error: 'not_found', message: 'That wish is not available.' };
    if (new Date(w.opens_at).getTime() > nowDate().getTime()) return { ok: false, error: 'not_ready', message: 'This wish has not opened yet.' };
    if (!w.opened_at) updateRow('wishes', w, { opened_at: nowIso() });
    return { ok: true, id: w.id, body: w.body, opens_at: w.opens_at, opened_at: w.opened_at };
  }
  function rpcTapFireflyAt(otherId, pTs) {
    const me = authId();
    const parsed = pTs ? new Date(pTs) : nowDate();
    const now = Number.isNaN(parsed.getTime()) ? nowDate() : parsed;
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    if (!otherId) return { ok: false, error: 'not_found', message: 'That friend is not available.' };
    if (otherId === me) return { ok: false, error: 'self', message: 'Fireflies need two people.' };
    const other = findById('profiles', otherId);
    if (!other) return { ok: false, error: 'not_found', message: 'That friend is not available.' };
    if (blockedPair(me, otherId)) return { ok: false, error: 'blocked', message: 'That friend is not available.' };
    if (!(followsAccepted(me, otherId) && followsAccepted(otherId, me))) {
      return { ok: false, error: 'not_mutual', message: 'Firefly jars are shared between mutual friends — follow each other first.' };
    }
    if (!other.last_seen_at || new Date(other.last_seen_at).getTime() < now.getTime() - 120000) {
      return { ok: false, error: 'not_online', message: 'They need to be online at the same time as you.' };
    }
    const a = me < otherId ? me : otherId;
    const b = me < otherId ? otherId : me;
    let jar = rows('firefly_jars').find((j) => j.user_a === a && j.user_b === b);
    if (!jar) jar = insertRow('firefly_jars', { user_a: a, user_b: b });
    if (jar.count >= 20) {
      return { ok: true, matched: false, full: true, waiting: false, count: jar.count, jar_id: jar.id, message: 'The firefly jar is already glowing.' };
    }
    const mine = rows('firefly_taps').find((t) => t.jar_id === jar.id && t.user_id === me);
    if (mine) updateRow('firefly_taps', mine, { tapped_at: now.toISOString() });
    else insertRow('firefly_taps', { jar_id: jar.id, user_id: me, tapped_at: now.toISOString() });
    const theirs = rows('firefly_taps').find((t) => t.jar_id === jar.id && t.user_id === otherId);
    const tTheir = theirs ? new Date(theirs.tapped_at).getTime() : NaN;
    if (theirs && now.getTime() >= tTheir && now.getTime() - tTheir <= 60000) {
      for (const t of rows('firefly_taps').filter((x) => x.jar_id === jar.id)) deleteRow('firefly_taps', t);
      const count = Math.min(jar.count + 1, 20);
      updateRow('firefly_jars', jar, {
        count,
        updated_at: now.toISOString(),
        glow_at: count >= 20 ? (jar.glow_at || now.toISOString()) : jar.glow_at
      });
      return { ok: true, matched: true, full: count >= 20, waiting: false, count, jar_id: jar.id, message: count >= 20 ? 'The firefly jar is glowing!' : 'Fireflies danced together — +1' };
    }
    return { ok: true, matched: false, full: false, waiting: true, count: jar.count, jar_id: jar.id, message: 'Your firefly is waiting — tap together within 60 seconds.' };
  }

  /* ---- Pass 6 helpers (mirror supabase/pass6.sql) ---- */
  function rpcGetPetPanel(conversationId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const conv = findById('conversations', conversationId);
    if (!conv || !isMember(conversationId, me)) return { ok: false, error: 'not_found', message: 'That chat is not available.' };
    const now = nowDate();
    let other = null;
    let pets = [];
    if (conv.kind === 'direct') {
      const memberIds = rows('conversation_members').filter((m) => m.conversation_id === conversationId).map((m) => m.user_id);
      other = memberIds.find((id) => id !== me) || null;
      pets = rows('pets').filter((p) => p.owner_id === me || (memberIds.includes(p.owner_id) && !blockedPair(p.owner_id, me)))
        .sort((a, b) => ((a.owner_id === me ? 0 : 1) - (b.owner_id === me ? 0 : 1))
          || String(a.adopted_at).localeCompare(String(b.adopted_at))
          || String(a.id).localeCompare(String(b.id)));
    } else {
      pets = rows('pets').filter((p) => p.owner_id === me)
        .sort((a, b) => String(a.adopted_at).localeCompare(String(b.adopted_at)) || String(a.id).localeCompare(String(b.id)));
    }
    const myCount = rows('pets').filter((p) => p.owner_id === me).length;
    const otherProfile = other ? findById('profiles', other) : null;
    const otherOnline = !!(otherProfile && otherProfile.last_seen_at
      && new Date(otherProfile.last_seen_at).getTime() >= now.getTime() - 120000 && !blockedPair(me, other));
    const myHas = rows('pets').some((p) => p.owner_id === me);
    const otherHas = !!other && rows('pets').some((p) => p.owner_id === other);
    const canPlaydate = conv.kind === 'direct' && otherOnline && myHas && otherHas;
    const myP = findById('profiles', me);
    const day = localDay(now, (myP && myP.timezone) || 'UTC');
    const counter = (source) => {
      const row = rows('pet_food_days').find((r) => r.user_id === me && r.source === source && r.food_day === day);
      return row ? row.amount : 0;
    };
    return {
      ok: true, conversation_id: conversationId, kind: conv.kind,
      pets: pets.map((p) => petView(p, me)),
      my_pet_count: myCount, can_adopt: myCount < 2,
      other_id: other, other_online: otherOnline, can_playdate: canPlaydate,
      food_today: { messages: counter('message'), message_cap: 20, likes: counter('like'), like_cap: 30 }
    };
  }
  function rpcAdoptPet(rawKind) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const kind = String(rawKind == null ? '' : rawKind).trim().toLowerCase();
    if (!['cat', 'dog', 'butterfly'].includes(kind)) return { ok: false, error: 'bad_kind', message: 'Pick a cat, a dog or a butterfly.' };
    const count = rows('pets').filter((p) => p.owner_id === me).length;
    if (count >= 2) return { ok: false, error: 'limit', message: 'You can adopt up to 2 pets.' };
    const pet = insertRow('pets', { owner_id: me, kind });
    const stage = petStageName(kind, 0);
    return { ok: true, id: pet.id, pet: petView(pet, me), message: 'You adopted a ' + stage + '!' };
  }
  function rpcTreatPet(petId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const pet = findById('pets', petId);
    if (!pet) return { ok: false, error: 'not_found', message: 'That pet is not available.' };
    if (pet.owner_id === me) return { ok: false, error: 'self', message: 'Treats are for friends\u2019 pets.' };
    if (blockedPair(me, pet.owner_id)) return { ok: false, error: 'blocked', message: 'That pet is not available.' };
    if (!petCanVisit(pet.owner_id, me)) return { ok: false, error: 'not_allowed', message: 'You can only treat pets of friends or people you chat with.' };
    const myP = findById('profiles', me);
    const day = localDay(nowDate(), (myP && myP.timezone) || 'UTC');
    if (rows('pet_treats').some((t) => t.pet_id === pet.id && t.giver_id === me && t.treat_day === day)) {
      return { ok: false, error: 'already_treated', message: 'You already gave this pet a treat today.' };
    }
    insertRow('pet_treats', { pet_id: pet.id, giver_id: me, treat_day: day });
    updateRow('pets', pet, { food: pet.food + 1, last_fed_at: nowIso() });
    return { ok: true, pet_id: pet.id, food: pet.food, pet: petView(pet, me), message: 'Treat shared — +1 food!' };
  }
  function rpcPetPlaydate(conversationId) {
    const me = authId();
    if (!me) return { ok: false, error: 'not_signed_in', message: 'Sign in first.' };
    const conv = findById('conversations', conversationId);
    if (!conv || !isMember(conversationId, me)) return { ok: false, error: 'not_found', message: 'That chat is not available.' };
    if (conv.kind !== 'direct') return { ok: false, error: 'not_direct', message: 'Playdates happen in direct chats.' };
    const other = rows('conversation_members').find((m) => m.conversation_id === conversationId && m.user_id !== me);
    if (!other) return { ok: false, error: 'not_found', message: 'That chat is not available.' };
    const otherId = other.user_id;
    if (blockedPair(me, otherId)) return { ok: false, error: 'blocked', message: 'That chat is not available.' };
    const myCount = rows('pets').filter((p) => p.owner_id === me).length;
    const otherCount = rows('pets').filter((p) => p.owner_id === otherId).length;
    if (myCount < 1 || otherCount < 1) return { ok: false, error: 'no_pets', message: 'Both of you need a pet for a playdate.' };
    const otherProfile = findById('profiles', otherId);
    const now = nowDate();
    if (!otherProfile || !otherProfile.last_seen_at || new Date(otherProfile.last_seen_at).getTime() < now.getTime() - 120000) {
      return { ok: false, error: 'not_online', message: 'They need to be online for a playdate.' };
    }
    const myName = actorName(me);
    const otherName = otherProfile.display_name || otherProfile.username || 'Friend';
    const body = ('🐾 Pet playdate! ' + myName + "'s pets and " + otherName + "'s pets played together.").slice(0, 300);
    const msg = insertRow('messages', { conversation_id: conversationId, sender_id: me, kind: 'text', body });
    return {
      ok: true, message_id: msg.id, conversation_id: conversationId, sender_id: me,
      body: msg.body, created_at: msg.created_at, message: msg.body
    };
  }

  async function rpc(name, args) {
    args = args || {};
    await new Promise((r) => setTimeout(r, 0));
    try {
      let data = null;
      if (name === 'demo_seed') rpcDemoSeed();
      else if (name === 'demo_clear') rpcDemoClear();
      else if (name === 'get_unread_counts') data = rpcUnreadCounts();
      else if (name === 'get_or_create_direct_conversation') data = rpcGetOrCreateDirect(args.p_other);
      else if (name === 'create_group_conversation') data = rpcCreateGroup(args.p_title, args.p_member_ids);
      else if (name === 'add_group_members') rpcAddGroupMembers(args.p_conversation, args.p_member_ids);
      else if (name === 'leave_conversation') rpcLeaveConversation(args.p_conversation);
      else if (name === 'claim_secret_code') data = rpcClaimSecretCode(args.p_code);
      else if (name === 'open_capsule') data = rpcOpenCapsule(args.p_subject_kind, args.p_subject_id);
      else if (name === 'claim_early_bird') data = rpcClaimEarlyBirdAt();
      else if (name === 'claim_early_bird_at') data = rpcClaimEarlyBirdAt(args.p_ts);
      else if (name === 'get_garden') data = rpcGetGarden(args.p_owner);
      else if (name === 'water_pot') data = rpcWaterPot(args.p_pot);
      else if (name === 'claim_early_seed') data = rpcClaimEarlySeed();
      else if (name === 'claim_midnight_bloom') data = rpcClaimMidnightBloom();
      else if (name === 'drop_birthday_candle') data = rpcDropBirthdayCandle(args.p_owner);
      else if (name === 'send_butterfly_note') data = rpcSendButterflyNote(args.p_recipient, args.p_body);
      else if (name === 'read_butterfly_note') data = rpcReadButterflyNote(args.p_note);
      else if (name === 'make_wish') data = rpcMakeWish(args.p_body, args.p_opens_at);
      else if (name === 'list_my_wishes') data = rpcListMyWishes();
      else if (name === 'open_wish') data = rpcOpenWish(args.p_id);
      else if (name === 'tap_firefly') data = rpcTapFireflyAt(args.p_other);
      else if (name === 'tap_firefly_at') data = rpcTapFireflyAt(args.p_other, args.p_ts);
      else if (name === 'get_pet_panel') data = rpcGetPetPanel(args.p_conversation);
      else if (name === 'adopt_pet') data = rpcAdoptPet(args.p_kind);
      else if (name === 'treat_pet') data = rpcTreatPet(args.p_pet);
      else if (name === 'pet_playdate') data = rpcPetPlaydate(args.p_conversation);
      else throw err('Could not find the function public.' + name, 'PGRST202');
      save();
      return { data: data === undefined ? null : data, error: null };
    } catch (e) {
      save();
      return { data: null, error: e && e.code ? e : err(e && e.message ? e.message : e) };
    }
  }

  /* ------------------------------------------------------------------ */
  /* Auth                                                                */
  /* ------------------------------------------------------------------ */
  const authListeners = [];
  function delay(ms) { return new Promise((r) => setTimeout(r, ms || 0)); }
  function currentAuthUser() {
    return db.authUsers.find((u) => u.id === db.sessionUserId) || null;
  }
  function makeSession(user) {
    return {
      access_token: 'mock-access-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'mock-refresh-token',
      user: {
        id: user.id,
        email: user.email,
        aud: 'authenticated',
        role: 'authenticated',
        user_metadata: clone(user.user_metadata || {}),
        app_metadata: { provider: 'email', providers: ['email'] },
        created_at: user.created_at || nowIso()
      }
    };
  }
  function emitAuth(event, session) {
    for (const cb of [...authListeners]) {
      setTimeout(() => { try { cb(event, session); } catch (e) { console.error('[mock] auth listener failed', e); } }, 0);
    }
  }
  async function authGetSession() {
    await delay(0);
    const u = currentAuthUser();
    return { data: { session: u ? makeSession(u) : null }, error: null };
  }
  function authOnAuthStateChange(cb) {
    authListeners.push(cb);
    return {
      data: {
        subscription: {
          unsubscribe() {
            const i = authListeners.indexOf(cb);
            if (i >= 0) authListeners.splice(i, 1);
          }
        }
      }
    };
  }
  async function authSignUp({ email, password, options } = {}) {
    await delay(0);
    const em = String(email || '').trim().toLowerCase();
    const fail = (message, code) => ({ data: { user: null, session: null }, error: err(message, code) });
    if (!/^\S+@\S+\.\S+$/.test(em)) return fail('Unable to validate email address: invalid format', 'email_address_invalid');
    if (String(password || '').length < 6) return fail('Password should be at least 6 characters.', 'weak_password');
    if (db.authUsers.some((u) => u.email === em)) return fail('User already registered', 'user_already_exists');
    const id = uuid();
    const meta = Object.assign({}, (options && options.data) || {});
    const user = { id, email: em, password: String(password), user_metadata: meta, created_at: nowIso() };
    db.authUsers.push(user);

    // handle_new_user trigger
    let base = String(meta.username || '').toLowerCase().replace(/[^a-z0-9_.]/g, '');
    if (base.length < 3) base = 'user_' + id.replace(/-/g, '').slice(0, 8);
    base = base.slice(0, 18);
    let uname = base, n = 0;
    while (rows('profiles').some((p) => p.username === uname)) { n += 1; uname = base + '_' + n; }
    const dname = (String(meta.display_name || '').trim() || uname).slice(0, 60);
    let bMonth = parseInt(meta.birthday_month, 10);
    let bDay = parseInt(meta.birthday_day, 10);
    if (!Number.isInteger(bMonth) || bMonth < 1 || bMonth > 12 || !Number.isInteger(bDay) || bDay < 1 || bDay > 31) {
      bMonth = null; bDay = null;
    }
    const tz = meta.timezone ? String(meta.timezone).slice(0, 64) : null;
    insertRow('profiles', {
      id, auth_user_id: id, username: uname, display_name: dname,
      birthday_month: bMonth, birthday_day: bDay, timezone: tz,
      birthday_asked: bMonth !== null && bDay !== null
    });

    db.sessionUserId = id;
    save();
    const session = makeSession(user);
    emitAuth('SIGNED_IN', session);
    return { data: { user: session.user, session }, error: null };
  }
  async function authSignIn({ email, password } = {}) {
    await delay(0);
    const em = String(email || '').trim().toLowerCase();
    const user = db.authUsers.find((u) => u.email === em);
    if (!user || user.password !== String(password || '')) {
      return { data: { user: null, session: null }, error: err('Invalid login credentials', 'invalid_credentials') };
    }
    db.sessionUserId = user.id;
    save();
    const session = makeSession(user);
    emitAuth('SIGNED_IN', session);
    return { data: { user: session.user, session }, error: null };
  }
  async function authSignOut() {
    await delay(0);
    db.sessionUserId = null;
    save();
    emitAuth('SIGNED_OUT', null);
    return { error: null };
  }
  async function authResetPassword(email) {
    await delay(0);
    return { data: {}, error: null };
  }
  async function authUpdateUser(patch) {
    await delay(0);
    const u = currentAuthUser();
    if (!u) return { data: { user: null }, error: err('Not authenticated') };
    if (patch && patch.password !== undefined) {
      if (String(patch.password).length < 6) return { data: { user: null }, error: err('Password should be at least 6 characters.', 'weak_password') };
      u.password = String(patch.password);
    }
    if (patch && patch.data) u.user_metadata = Object.assign({}, u.user_metadata || {}, patch.data);
    save();
    const session = makeSession(u);
    emitAuth('USER_UPDATED', session);
    return { data: { user: session.user }, error: null };
  }

  /* ------------------------------------------------------------------ */
  /* Storage                                                             */
  /* ------------------------------------------------------------------ */
  function blobToDataUrl(file) {
    return new Promise((resolve, reject) => {
      try {
        if (typeof file === 'string') { resolve(file); return; }
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(fr.error || new Error('read failed'));
        fr.readAsDataURL(file);
      } catch (e) { reject(e); }
    });
  }
  function storageBucket(bucket) {
    return {
      async upload(path, file, opts) {
        opts = opts || {};
        await delay(0);
        const b = (db.storage[bucket] = db.storage[bucket] || {});
        if (b[path] && !opts.upsert) return { data: null, error: err('The resource already exists', '409') };
        let dataUrl = '';
        try { dataUrl = await blobToDataUrl(file); } catch (e) { dataUrl = ''; }
        b[path] = { dataUrl, type: opts.contentType || (file && file.type) || 'application/octet-stream', size: (file && file.size) || 0 };
        save();
        return { data: { path, id: uuid(), fullPath: bucket + '/' + path }, error: null };
      },
      async createSignedUrls(paths, expiresIn) {
        await delay(0);
        const b = db.storage[bucket] || {};
        const data = (paths || []).map((p) => {
          const o = b[p];
          return o && o.dataUrl ? { path: p, signedUrl: o.dataUrl, error: null } : { path: p, signedUrl: '', error: 'Object not found' };
        });
        return { data, error: null };
      },
      async remove(paths) {
        await delay(0);
        const b = db.storage[bucket] || {};
        for (const p of paths || []) delete b[p];
        save();
        return { data: (paths || []).map((p) => ({ name: p })), error: null };
      },
      getPublicUrl(path) {
        const o = (db.storage[bucket] || {})[path];
        return { data: { publicUrl: o && o.dataUrl ? o.dataUrl : '' } };
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Realtime channel                                                    */
  /* ------------------------------------------------------------------ */
  let extraPresence = {};
  function makeChannel(name, opts) {
    const ch = {
      name,
      opts: opts || {},
      subscribed: false,
      pgHandlers: [],
      bcHandlers: [],
      presHandlers: [],
      presState: {},
      presKey: (opts && opts.config && opts.config.presence && opts.config.presence.key) || uuid(),
      on(type, filter, cb) {
        if (type === 'postgres_changes') ch.pgHandlers.push({ table: filter && filter.table, event: (filter && filter.event) || '*', cb });
        else if (type === 'broadcast') ch.bcHandlers.push({ event: filter && filter.event, cb });
        else if (type === 'presence') ch.presHandlers.push({ event: (filter && filter.event) || 'sync', cb });
        return ch;
      },
      subscribe(cb) {
        if (!ch.subscribed) { ch.subscribed = true; channels.push(ch); }
        setTimeout(() => {
          if (cb) { try { cb('SUBSCRIBED'); } catch (e) { console.error('[mock] subscribe callback failed', e); } }
          firePresence(ch, 'sync');
        }, 0);
        return ch;
      },
      track(stateObj) {
        ch.presState[ch.presKey] = [Object.assign({}, stateObj)];
        for (const c of [...channels]) if (c.subscribed) firePresence(c, 'sync');
        return Promise.resolve('ok');
      },
      untrack() {
        delete ch.presState[ch.presKey];
        for (const c of [...channels]) if (c.subscribed) firePresence(c, 'sync');
        return Promise.resolve('ok');
      },
      send(msg) {
        if (msg && msg.type === 'broadcast') {
          const event = msg.event, payload = msg.payload;
          setTimeout(() => broadcast(event, payload), 0);
        }
        return Promise.resolve('ok');
      },
      presenceState() {
        const out = {};
        for (const c of channels) {
          if (!c.subscribed) continue;
          for (const k of Object.keys(c.presState)) out[k] = clone(c.presState[k]);
        }
        for (const k of Object.keys(extraPresence)) if (!out[k]) out[k] = clone(extraPresence[k]);
        return out;
      },
      unsubscribe() {
        ch.subscribed = false;
        const i = channels.indexOf(ch);
        if (i >= 0) channels.splice(i, 1);
        return Promise.resolve('ok');
      }
    };
    return ch;
  }

  /* ------------------------------------------------------------------ */
  /* Client + test helpers                                               */
  /* ------------------------------------------------------------------ */
  const client = {
    from(table) { return makeQuery(table); },
    rpc,
    auth: {
      getSession: authGetSession,
      onAuthStateChange: authOnAuthStateChange,
      signUp: authSignUp,
      signInWithPassword: authSignIn,
      signOut: authSignOut,
      resetPasswordForEmail: authResetPassword,
      updateUser: authUpdateUser
    },
    storage: { from(bucket) { return storageBucket(bucket); } },
    channel(name, opts) { return makeChannel(name, opts); },
    removeChannel(ch) {
      try { if (ch && ch.unsubscribe) ch.unsubscribe(); } catch (e) { /* ignore */ }
      return Promise.resolve('ok');
    }
  };

  window.__PAPILLON_TEST_CLIENT__ = client;
  window.__papillonMock = {
    client,
    db() { return clone(db); },
    tables() { return clone(db.tables); },
    me() { return authId(); },
    emitChange(table, eventType, newRow, oldRow) { emit(table, eventType, newRow, oldRow); },
    insertRow(table, row, opts) {
      const made = insertRow(table, row, opts || {});
      save();
      return clone(made);
    },
    updateRowById(table, id, patch) {
      const r = findById(table, id);
      if (!r) return null;
      updateRow(table, r, patch);
      save();
      return clone(r);
    },
    // conversation_members has a composite key, so it needs its own lookup.
    markRead(conversationId, userId, when) {
      const r = rows('conversation_members').find((m) => m.conversation_id === conversationId && m.user_id === userId);
      if (!r) return null;
      updateRow('conversation_members', r, { last_read_at: when ? new Date(when).toISOString() : nowIso() });
      save();
      return clone(r);
    },
    removeRow(table, pred) {
      const r = rows(table).find(pred);
      if (!r) return false;
      deleteRow(table, r);
      save();
      return true;
    },
    injectTyping(conversationId, userId, name) {
      broadcast('typing', { conversation_id: conversationId, user_id: userId, name });
    },
    injectBroadcast(event, payload) {
      broadcast(event, payload);
    },
    injectPresence(userId, online) {
      if (online === false) delete extraPresence[userId];
      else extraPresence[userId] = [{ user_id: userId, online_at: nowIso() }];
      for (const c of [...channels]) if (c.subscribed) firePresence(c, 'sync');
    },
    rpc(name, args) { return rpc(name, args); },
    // Test-only multi-user helpers (single-page mock world).
    // authUsers() lists every signed-up account; switchUser() swaps the stored
    // session (reload the page afterwards to boot as that account).
    authUsers() { return db.authUsers.map((u) => ({ id: u.id, email: u.email, username: (rows('profiles').find((p) => p.auth_user_id === u.id) || {}).username || null })); },
    switchUser(idOrEmail) {
      const key = String(idOrEmail || '').toLowerCase();
      const u = db.authUsers.find((x) => x.id === idOrEmail || String(x.email || '').toLowerCase() === key);
      if (!u) return false;
      db.sessionUserId = u.id;
      save();
      return u.id;
    },
    // Run an RPC as another account without switching the signed-in page user.
    async rpcAs(userId, name, args) {
      const prev = db.sessionUserId;
      db.sessionUserId = userId;
      try { return clone(await rpc(name, args)); }
      finally { db.sessionUserId = prev; save(); }
    },
    // Test-only clock for the mock server's RPCs (garden windows, note caps,
    // birthdays). Pass null/omit to go back to the real clock.
    setNow(iso) {
      if (iso == null) { mockNow = null; return null; }
      const d = new Date(iso);
      mockNow = Number.isNaN(d.getTime()) ? null : d.toISOString();
      return mockNow;
    },
    clearNow() { mockNow = null; },
    // Test-only time travel: backdate a sealed post + its capsule so it is due
    // when the next screen loads. Bypasses the "future open date" trigger.
    makeCapsuleDue(postId, when) {
      const post = findById('posts', postId);
      if (!post) return false;
      const iso = when ? new Date(when).toISOString() : new Date(Date.now() - 60000).toISOString();
      post.sealed_until = iso;
      for (const cap of rows('capsule_contents').filter((c) => c.post_id === postId)) cap.sealed_until = iso;
      save();
      return true;
    },
    simulateRecovery(email) {
      const u = db.authUsers.find((x) => x.email === String(email || '').trim().toLowerCase());
      if (!u) return false;
      db.sessionUserId = u.id;
      save();
      emitAuth('PASSWORD_RECOVERY', makeSession(u));
      return true;
    },
    reset() {
      for (const c of [...channels]) { try { c.unsubscribe(); } catch (e) { /* ignore */ } }
      extraPresence = {};
      mockNow = null;
      db = emptyDb();
      save();
    }
  };
})();
