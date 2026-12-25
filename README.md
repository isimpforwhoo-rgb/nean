# Nean 🦋

A complete, mobile-first social app with a soft purple-and-brown **pixel-butterfly** look: share photos and short videos, spread **butterfly likes** 🦋, comment and reply, follow people, save posts, post 24-hour **stories** and highlights, and chat in real time — 1:1 and in groups — with text, emojis, photos, videos, shared posts, reactions, replies, unsend, typing indicators, online status, seen receipts and **voice notes**.

**Nean** is the current name, theme and motion design of the app (it was formerly called Papillon). Everything is real and multi-user: accounts, posts, likes, messages, stories and media are stored in **Supabase** (Auth + Postgres + Storage + Realtime). There is no build step and no framework — just static HTML, CSS and ES modules.

> A few internal identifiers keep the legacy `papillon` name so existing config, storage and tests keep working: `window.PAPILLON_CONFIG`, `window.__papillon`, `papillon.config.v1`, `papillon-notif`, `papillon:realtime`, `papillon:navigate`.

---

## 1. Quick start

```bash
# any static file server works — a tiny one is included:
node server.mjs            # → http://localhost:5173
# or: npm start
```

This copy of [`config.js`](config.js) is already filled in with your Supabase **Project URL** and **publishable key**, so the app opens on the sign-in screen. If `config.js` is emptied, Nean shows a setup screen asking for those two values and keeps them in this browser's `localStorage` (see [§4](#4-configure-the-app) to pre-configure a different project).

> Node 18+ is only needed for the bundled dev server, the tests and the Supabase CLI. The app itself is plain static files that can be hosted anywhere (Netlify, Vercel, Cloudflare Pages, GitHub Pages, S3, nginx…).

---

## 2. Set up your Supabase backend

1. Create a free project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. Open **SQL Editor → New query**, paste the entire contents of [`supabase/schema.sql`](supabase/schema.sql) and **Run**.
   - Then run [`supabase/pass2.sql`](supabase/pass2.sql) the same way — it adds stories, highlights, story archive, pinned chats and per-account appearance settings. **Nean needs this second script**; without it stories, highlights and settings sync will fail.
   - Then run [`supabase/pass3.sql`](supabase/pass3.sql) — it adds the Phase 1 layer: butterfly collection species/unlocks, unlock phrases, sealed time-capsule contents and storage policies, sunset/full-moon helpers, server-validated unlock RPCs, capsule opening, and the birthday/timezone columns on `profiles`. Without it the Collection Book and time capsules show a clear "not installed" state instead of pretending to work.
   - Then run [`supabase/pass4.sql`](supabase/pass4.sql) — it adds the Phase 2 layer: the five flower species, garden pots + per-day waterings, close-garden friend lists, butterfly notes, birthday candles, the `audience` column on stories (`followers` | `close`), and their RPCs, row-level security, realtime publication and grants. Without it the Garden card, Close garden audience and butterfly notes show clear "not installed" hints instead of pretending to work.
   - Then run [`supabase/pass5.sql`](supabase/pass5.sql) — it adds the "secrets & togetherness" layer: the server-set `golden_hour` flag + trigger on `posts`, star-wish capsules (`wishes` table + `make_wish` / `list_my_wishes` / `open_wish`, where the body column is never selectable by clients), and shared firefly jars (`firefly_jars`, `firefly_taps`, `tap_firefly`), with their RLS, realtime publication and grants. Without it golden-hour posts simply have no sparkle frame, the wish dialog explains it isn't switched on yet, and the firefly jar widget stays hidden — the secret-code effects themselves still play.
   - Finally run [`supabase/pass6.sql`](supabase/pass6.sql) — it adds the Phase 4 layer ("pets & scrapbooks"): personal chat pets (`pets`), daily food counters (`pet_food_days`), friend treats (`pet_treats`), food triggers on `messages` / `post_likes`, the `get_pet_panel` / `adopt_pet` / `treat_pet` / `pet_playdate` RPCs, and the group scrapbook (`scrapbook_stickers` presets + `scrapbook_items` with author/admin RLS), with realtime publication and grants. Without it the DM pet dock stays hidden and group scrapbook pages show an error toast instead of loading.
   - The scripts are idempotent — re-running them is safe.
   - It creates all tables, indexes, triggers, RPCs, row-level-security policies, storage buckets + object policies, column privileges and the realtime publication.
   - Run it in your project's `public` schema; the privilege section is written for a dedicated project (it revokes default privileges on `public` tables/functions before granting exactly what Nean needs).
3. In **Project Settings → API**, copy (already done in this copy's `config.js`):
   - **Project URL** → `supabaseUrl`
   - **anon / publishable key** → `supabaseAnonKey`
4. In **Authentication → URL Configuration**, set:
   - **Site URL**: `http://localhost:5173` for local testing (or your deployed URL).
   - **Redirect URLs**: add `http://localhost:5173` too. Email-confirmation and password-reset links redirect here; if they are missing, confirmation links open the wrong page.
5. In **Authentication → Providers → Email**, keep Email enabled. Email confirmation can be on (users get a confirmation link — confirm the address before signing in) or off (users are signed straight in); the app handles both.
6. Nothing else is required — Realtime is on by default and the script adds every Nean table to the `supabase_realtime` publication.

### What gets created

| Area | Objects |
| --- | --- |
| Tables | `profiles`, `follows`, `blocks`, `posts`, `post_media`, `post_likes`, `comments`, `comment_likes`, `saved_posts`, `conversations`, `conversation_members`, `messages`, `message_reactions`, `notifications`, `push_subscriptions`, `reports` — plus from `pass2.sql`: `stories`, `story_highlights`, `highlight_items` — from `pass3.sql`: `butterfly_species`, `unlock_phrases`, `collection_unlocks`, `capsule_contents`, `sunset_times` — from `pass4.sql`: `flower_species`, `garden_pots`, `garden_waterings`, `garden_seed_claims`, `birthday_candles`, `close_garden_friends`, `butterfly_notes` — from `pass5.sql`: `wishes`, `firefly_jars`, `firefly_taps` (plus the `posts.golden_hour` column) — and from `pass6.sql`: `pets`, `pet_food_days`, `pet_treats`, `scrapbook_stickers`, `scrapbook_items` |
| RPCs | `demo_seed()`, `demo_clear()`, `get_unread_counts()`, `get_or_create_direct_conversation(p_other)`, `create_group_conversation(p_title, p_member_ids)`, `add_group_members(p_conversation, p_member_ids)`, `leave_conversation(p_conversation)` — plus from `pass3.sql`: `claim_secret_code(p_code)`, `claim_early_bird()`, `open_capsule(p_subject_kind, p_subject_id)`, `grant_collection_unlock(...)`, `normalize_phrase(...)`, `local_hour(...)`, `is_golden_hour_local(...)`, `is_full_moon_local(...)` — from `pass4.sql`: `get_garden(p_owner)`, `water_pot(p_pot)`, `claim_early_seed()`, `claim_midnight_bloom()`, `drop_birthday_candle(p_owner)`, `send_butterfly_note(p_recipient, p_body)`, `read_butterfly_note(p_note)`, `local_day(...)`, `is_birthday_local(...)` — from `pass5.sql`: `make_wish(p_body, p_opens_at)`, `list_my_wishes()`, `open_wish(p_id)`, `tap_firefly(p_other)` — and from `pass6.sql`: `get_pet_panel(p_conversation)`, `adopt_pet(p_kind)`, `treat_pet(p_pet)`, `pet_playdate(p_conversation)` (plus the trigger-only helpers `posts_set_golden_hour()`, `tap_firefly_at(...)`, `pet_feed(...)`, `pets_feed_from_message()`, `pets_feed_from_like()`, `pets_enforce_cap()`, which clients cannot call) |
| Storage buckets | `avatars` (public read, owner write, images ≤ 5 MB), `posts` (private, ≤ 100 MB), `chat-media` (private, ≤ 50 MB), `stories` (private, followers-only read, ≤ 25 MB) |
| Realtime | all tables above, with `REPLICA IDENTITY FULL` on edge tables so DELETE events reach the client |

---

## 3. Configure the app

### Option A — setup screen (when `config.js` is empty)

Leave `config.js` empty. On first launch Nean asks for the Project URL and anon key and keeps them in `localStorage` for that browser. To switch to a different project later, sign out and choose **Use a different Supabase project** on the sign-in screen.

### Option B — ship it pre-configured

Edit [`config.js`](config.js):

```js
window.PAPILLON_CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseAnonKey: 'eyJhbGciOi...',   // anon / publishable key — safe to expose
  vapidPublicKey: ''                  // optional, only for background Web Push
};
```

The anon key is designed to be public. **Never** put the `service_role` key in `config.js` or anywhere in the browser code.

---

## 4. Using Nean

- **First sign-in** seeds a small set of clearly-labelled demo content (4 demo profiles, 6 posts, comments, likes, two demo followers and a demo group chat). Everything demo is tagged **Demo**, and you can remove it all in one tap from the **Remove demo data** button on the feed banner or **Settings → Demo data → Remove** (it never comes back for that account; to bring it back later, run `select public.demo_seed();` in the Supabase SQL Editor and reload).
- **Posting**: tap **+** → choose photos and/or a short video (or take one with the camera on mobile), apply a filter, write a caption, preview, share. You can edit the caption or delete your post later from the post's **⋯** menu.
- **Butterfly likes**: tap the butterfly under a post for a burst animation and a live count. Comments, replies and comment likes work the same way.
- **Saving / sharing**: **⋯ → Save** stores a post under **Saved**; **⋯ → Share** sends it into any chat (or starts a new one).
- **Following**: on someone's profile, **Follow** (instant for public accounts, a request for private ones — the owner approves it under Activity). A pill next to the handle shows where you stand: **Mutual** (you follow each other), **Follows you**, or **Requested** while a private-account request is waiting.
- **Followers, Following & Mutual followers**: tap the **Followers** or **Following** count on any profile to open a three-tab list — **Followers** (accepted followers of that profile), **Following** (accepted accounts they follow) and **Mutual** (people who both follow them and are followed back). Every row shows how that person relates to you — **Mutual**, **Follows you**, **Following** or **You** on your own row — and has a **Follow / Follow back / Requested / Following** button so you can follow or unfollow without leaving the list (private accounts become a pending request; pending rows are never listed as followers). Empty lists get a friendly empty state. Only accepted follows that the existing row-level security already exposes are read, so no database migration is needed.
- **Stories**: the ring row at the top of Home shows stories from people you follow (24 h lifetime). Tap your story bubble to add a photo or video and pick who can see it — **Followers** (your accepted followers) or **Close garden** (only you and the friends on your close-garden list); the composer remembers your last choice. Tap any ring to open the full-screen viewer (circular progress ring around the author's avatar; hold to pause, tap the left/right third to go back/forward, tap the middle to pause or resume). Close-garden stories wear a **Close garden** lock chip in the viewer and in your archive. Your own story can be saved to a **Highlight** from the viewer's **Highlight** button, and every story you post stays in the private **Story archive** at the bottom of your own profile where expired ones can be re-opened, highlighted or deleted.
- **Garden**: every profile has a pixel garden that grows your **latest three posts** in three pots (a pot is freed the moment its flower blooms so the next post takes its place). There are five flower types — **black rose**, **purple tulip**, **brown rose**, **pink tulip** and **red rose** — and each new pot is planted with a type its owner does not own yet, so flowers never duplicate. Growth goes seed → sprout → bud → bloom → full bloom at 0 / 1 / 3 / 6 / 10 total waters. The owner and accepted followers can each water a pot **once per local day**; every watering shows up in the owner's Activity. At 10 waters the flower blooms, joins the owner's **Collection** book and the pot is reused. Only people who can already view the profile can see its garden (private accounts and blocks are respected). Two timed extras appear in your own garden: a **moonflower** between 00:00–03:00 local time (pick it once a night to earn the *Midnightwing* butterfly) and a **dawn seed** dropped by the early bird between 06:00–10:00 local time (once per day it nudges your least-watered flower forward one whole stage). On the owner's birthday a pixel cake appears with a candle for every accepted follower who **drops a candle** that year (one per friend per year, owner-local date; each candle notifies the owner).
- **Close garden**: Settings → **Privacy & safety → Close garden** lists your accepted followers with a switch each. Ticked friends form your reusable close-garden list — exactly who can open stories you mark as **Close garden** (plus you). Anyone else still sees your normal followers stories and posts. If the list is empty the composer says so, links straight to Settings → Privacy, and refuses to post a close-garden story until you add someone.
- **Butterfly messenger**: send a standalone **butterfly note** — text only, up to **200 characters** — from a friend's profile **⋯** menu (**Send a butterfly note**) or from the **⋯** menu of a direct chat with them. Only friends can send notes (an accepted follow in either direction, never blocked), and each account can send **30 notes per local day**. If the recipient has Nean open, a pixel butterfly flies across their screen (tap it to open the note); either way the note always lands in their **Activity** so nothing is lost — even in calm mode, with reduced motion, in a hidden tab, or if they were away. Opening a note marks it read and sends the sender a read receipt. The live flight is part of the `micro` effects group; turning it off or using reduced motion simply skips the flight and keeps the Activity entry.
- **Highlights**: highlights appear as a row on your profile; tap one to play it.
- **Pinned chats**: tap the pin button on a conversation row in Messages to pin it to the top of the list (tap again to unpin).
- **Chats**: Messages → **New message** → pick one person (1:1) or several (group). In a chat you can react to a message, reply to it, edit or unsend your own messages, see typing indicators, online dots and seen ticks. Group admins can rename the group and add people; anyone can leave.
- **Voice notes**: hold the mic to record, slide left to cancel, or tap the lock to go hands-free. You get a preview before sending, and playback has a purple waveform, play/pause, duration and 1× / 1.5× / 2× speed. The microphone permission is only requested the first time you record.
- **Butterfly Collection Book**: own profile → **Collection** opens a two-tab book. **Butterflies** holds 16 pixel-butterfly cards; some species unlock from moments (first post, first voice note, early bird, time capsules, seasonal events, the midnight moonflower) and others via secret codes. **Flowers** shows the five garden flowers and your progress (**N of 5 grown**); a flower joins the book once its pot reaches full bloom. Unlocks are validated and stored server-side (`collection_unlocks`) and arrive as live toasts with a link to the book.
- **Time capsules**: in the post composer flip **Seal as a time capsule** and pick a future local date/time. The post appears as a wrapped cocoon with its open date until `open_capsule()` releases it automatically (or the app's timer reaches the date); media and caption stay hidden in `capsule_contents` until then.
- **Birthday**: asked at sign-up for new accounts (month + day only) and on the next Home visit for existing accounts, with **Not now** to skip for good. Shown as a gentle banner on your birthday using your real local timezone; editable/clearable in Edit Profile.
- **Privacy & safety**: Settings → Privacy → **Private account**; block or report people from the **⋯** menu on their profile or post; Settings → **Blocked accounts** to unblock.
- **Notifications**: Activity shows likes, comments, replies, follows, follow requests and messages, plus garden watering, birthday candles and butterfly notes (tapping a note notification opens the note; water opens the watered post; candle opens your garden). In-app toasts and the browser Notification API work out of the box; background Web Push needs the optional setup in [§6](#6-optional-background-push-notifications).
- **Secret codes (6 gestures)**: six little gestures hidden around Nean each unlock one butterfly (see the locked hints in the Collection book) — effects can be played as often as you like, the butterfly registers once. **Frog choir**: tap the frog three times in a row (two friends hop in and croak). **Bunny hop**: double-tap a bunny, then swipe it upward for a huge hop. **Cat nap**: gently click the sleeping cat (wait 30 s with no input so it dozes off) to wake it with a stretch and a purr. **Mushroom ring**: the corner mushrooms occasionally flash a three-flash order — tap them back in that order to grow a fairy circle of mushrooms. **Time travel**: scroll the mouse wheel (or trackpad) over the pixel clock to spin it and fast-forward the sky preview by an hour per notch — it is for fun only; real-time rewards always use your real clock. **Star wish**: when the morphing star appears (Ambient events), tap it before it changes into a heart or flower. Each gesture plays a tiny synthesized sound (Web Audio, no audio files) — sounds only play while the gesture's effect group is on. Gesture codes are *client-observed* and honestly labelled as such: the server enforces one unlock per code per account, but cannot prove the gesture happened.
- **Star-wish capsules**: catching the morphing star unlocks *Wishwing* and opens the **Make a wish** dialog right away. Write up to 300 characters and pick when it opens (default: one week ahead). The wish sits as a **Sealed wish** capsule on your own profile with its open date; nobody — not even you — can read the text until that moment (`list_my_wishes()` never returns the body early and the `body` column isn't selectable). When the date passes the capsule changes to **Your wish is ready to open**; tapping it reveals the wish (`open_wish()` records when it was first opened). You can have up to 30 unopened wishes; the first line of your profile shows the newest one.
- **Golden-hour sparkle frames**: posts made within ±45 minutes of your local sunset are flagged `golden_hour` by a database trigger (the same window that unlocks *Glowwing*) and wear a golden glow, twinkling corner sparkles and a **Golden hour** chip on their post card. Database demo posts never get it, clients can never set it (insert/update column privileges + a trigger that pins the flag), and the sparkles sit still in calm mode / reduced motion.
- **Firefly jars**: every mutual-follow pair shares one firefly jar (0–20 fireflies). When a mutual friend is online at the same time as you, a little jar appears in the bottom-left corner with a tappable firefly; tap it to send a pending tap. When both of you tap fireflies within **60 seconds**, the jar gains +1 (the second person's pending tap shows **Tap now!** and a pulsing jar for a minute). At **20** the jar glows — on both profiles (a glowing pill with your friend's name appears in the profile meta line) — and no longer needs taps. One-way follows, offline friends and blocked pairs are refused by the server; the jar's fireflies drift with the `ambience` group and sit still in calm mode.
- **Umbrella in the rain**: when the shared weather layer is raining in-app *(Weather group on)* and two people have the same direct chat open (both announce themselves within the last minute over a realtime broadcast), a pixel umbrella covers both of your avatars in the chat header for that visit. When the rain stops, or the Weather group is off, the umbrella folds away. Group chats never get one.
- **Campfire night**: a group chat shows a little campfire banner when **3 or more members are online** at once (presence: people who have Nean open). More online friends make the fire grow (sizes for 3, 4, 5, 6+ with a count label); if someone leaves and fewer than 3 remain it disappears. It rides the `ambience` group (off in calm mode / reduced motion; hidden when the group is off).
- **Chat pets & playdates**: direct chats show a **pet dock** between the messages and the composer (it never covers messages) — empty at first, it offers **Adopt a pet**. Pick a **cat**, **dog** or **butterfly** (up to 2 pets per account, no naming); each starts as a **kitten / puppy / caterpillar** and grows through three stages at **0 / 60 / 180 food** (kitten → bigger kitten → cat, puppy → bigger puppy → dog, caterpillar → cocoon → butterfly). The dock shows **both people's pets** in a DM (yours on the right, theirs on the left) and every pet has smooth vector art with **playful / content / hungry / sleepy** moods — hunger only changes the animation (cats and dogs get hungry after 24 h and sleepy after 48 h without food; butterflies never get hungry or sleepy; pets never die). **Food**: every message you send feeds your **hungriest** pet (+1, max 20 per local day) and every post you like feeds it too (+1, max 30 per local day), counted over all chats — the green counters in the pet panel show today's progress. A friend or DM partner can **play** with any pet and give **one treat per pet per local day** (+1 food; the button locks to *Treated today*). On the owner's birthday their pets wear a **party hat**. Tap **Pets** (or any sprite) for the pet panel with stages, food bars, moods, treat/play buttons and adoption slots. When both of you have at least one pet and the other person is **online**, the dock shows **Playdate** — it plays a short gathering animation and drops a **🐾 Pet playdate!** message into the chat that both can see (no cap; groups, missing pets, offline partners and blocked pairs are refused by the server).
- **Group scrapbooks**: every **group chat** has a **Scrapbook** — tap the book button in the group header (or *Open scrapbook* in Group info / the ⋯ menu) to open the group's shared page. Photos flow into a **grid** at the base; tap **Add photo** to upload one to the private `chat-media` bucket under the group's folder. The **sticker tray** holds 8 preset sprites (heart, star, flower, butterfly, paw, moon, mushroom, rainbow) — tap one to place it near the middle. **Draw a doodle** opens a small pixel-brush canvas (five theme colours, Clear, Cancel, Add to page); saving exports a PNG and places it on the page. Stickers and doodles can be **dragged anywhere** inside the page (their position is saved) and are **peeled off** by dragging them **off the page** (or tapping the small ×). Photos can be peeled with their × too. Anyone in the group can add; you can move or peel only **your own** items, while **group admins** can peel anyone's. Everything syncs live for members who have the scrapbook open, and direct chats never have one.
- **Appearance**: **Profile → Settings → Appearance** (or open `#/settings` directly). Pick a palette (**Classic**, **Moonlit**, **Cocoa**), flip **Dark mode**, choose the number of background butterflies, set the text size, or make the pixel clock follow your real local time instead of Nean's sky. Appearance is saved to `localStorage` and mirrored to your account (`profiles.settings`), so it follows you to other devices once `pass2.sql` is installed.

---

## 5. Look, motion & effects

Nean's look is deep purple `#4B2067`, lavender `#B58AD9`, dark brown `#3B2418`, warm tan `#C49A6C` and cream `#F6EBDD`, with stepped pixel corners, gentle glows, and five typefaces (Pixelify Sans, Silkscreen, Press Start 2P, VT323, Plus Jakarta Sans). Three palettes each have light and dark token sets; dark mode is a separate toggle.

Everything that moves is cosmetic — it never covers text and never blocks a click. **Profile → Settings → Effects** has a master switch (**Animations and effects**) and one switch per group:

| Group | `data-fx` id | What it does |
| --- | --- | --- |
| Cursor & clicks | `cursor` | Two-frame pixel butterfly cursor (self-hosted canvas sprite, desktop pointers only; text inputs keep their caret; hovered clickables glow), an idle companion butterfly that flies in after 5 s of no pointer movement, and 1–3 little flowers blooming where you click (max 8 on screen, ~1.2 s). On phones the custom cursor is off but tap flowers still work. |
| Page transitions | `transitions` | Home ↔ Messages slide + fade with pixel butterflies sweeping across and one flying offscreen; all other routes get a quick fade, a butterfly leaving the screen and star-wand sparkles. Sections fade in once as they scroll into view. Sheets/overlays get no page transition, and transitions never delay loading. |
| Background ambience | `ambience` | Slow pixel clouds, occasional floating hearts, dusk fireflies, a soft morning → evening sky tint on a **12-minute compressed day** (anchored in `localStorage` key `nean.sky.origin`, starts at 08:00) and a small pixel clock in the sidebar footer (desktop) / topbar (phone). **Pixel clock follows real time** (Settings → Appearance) makes the sky and clock follow your local time instead. Also holds the background-butterflies slider and the firefly-jar firefly drift. Scroll the mouse wheel / trackpad over the pixel clock to spin it and fast-forward the sky preview (secret code *time travel* — cosmetic only; the clock's real-time mode and server rewards are untouched). |
| Ambient events | `events` | One timed event at a time (~17–31 s apart): a few-second burst of falling hearts/stars, or a star slowly morphing into a heart or flower near a margin. While it morphs, a tappable hit target sits on the star — catching it before it changes unlocks *Wishwing* and opens the star-wish dialog (it glows slightly on hover so it can be found without blocking anything underneath). |
| Characters | `characters` | A cat walks, a bunny hops, a frog hops across from the **left edge to the right edge** of the full screen (speeds differ per animal; the ghost still floats inside the screen) along a ground line above the bottom edge (never over the tab bar or cards). At most 2 at once, arriving every 12-18 s; cat, bunny and frog stay until they finish crossing the full screen width, while the ghost visits inside the screen for 6-12 s. After 30 s with no input they look around and fall asleep (Zzz) until you move, tap, type or scroll. Off by default on phones. Cats, bunnies and frogs are now tappable where they are visible (the ground layer itself stays click-through and the ghost stays non-interactive) for their secret codes: triple-tap the frog → frog choir (two extra frogs hop in), double-tap + swipe up a bunny → big hop, click the sleeping cat → gentle wake with a purr. Each effect repeats freely and plays a tiny synth sound while this group is on. |
| Weather & seasons | `weather` | A pixel-art weather layer behind the UI (z-index 0, never blocks clicks) on a canvas beside the ambience sky. Weather is **deterministic and shared**: a 30-minute UTC slot is hashed into a precipitation roll, then the viewer's real local month picks the season's possibilities — winter: snow or clear; spring: petals, light rain or clear; summer: rain, petals or clear; autumn: petals, rain or clear. Rain falls as slanted pixel streaks, snow as drifting three-pixel flakes, petals flutter and turn in the palette colours (light and dark themes have their own tints). The layer re-evaluates every 20 s so the next slot's weather appears without a reload and pauses in hidden tabs. While precipitation is falling, a small readout chip next to the pixel clock (sidebar on desktop, topbar on phones) shows the weather and season. Off by default on phones; lighter particles on small screens. |
| Avatar butterfly | `avatars` | A resident butterfly sits on your own profile picture (sidebar chip and profile header), glowing while Profile is active and brighter on hover. Every 30–90 s a visitor lands on someone else's avatar or post for 6–10 s, then flutters away; visitors ignore clicks and leave if the pointer comes near. |
| Interface details | `micro` | Search bars expand on focus (Explore, New chat); sheets, modals and menus spring open; settings icons rotate slightly on hover; three tiny flapping butterflies appear in the chat header bubble while someone is typing; an envelope opens over the bell (and on Activity rows) when a notification arrives; chat bubbles slide up on send/receive; the Save bookmark flips; the Follow button bounces; loading spinners become flapping butterflies; the story viewer draws a circular progress ring around the author's avatar; an incoming **butterfly note** flutters across the screen (tap to read; skipped in calm mode, reduced motion and hidden tabs — the note is still in Activity). There is no music player in Nean, so no equalizer/notes effect was added. |
| Celebrations & stickers | `celebrate` | Completing your profile (avatar + display name + bio + at least one post) fires pixel confetti and a toast **once per account** (flagged as `profileCelebrated` in `profiles.settings`). Every 45–120 s a small star falls along the outer edge behind a visible post card. Decorative pixel stickers in the page gutters peel off when clicked and return a little later. Corner mushrooms glow on hover and hop with a sparkle when clicked; every ~18–30 s they also flash a random three-flash order — tap them back in that order to grow a fairy circle of mushrooms and unlock *Ringwing* (chime synth). The sidebar flower opens on hover and cycles its bloom + releases a butterfly when clicked. |

**Defaults**

- **Desktop:** all nine groups on.
- **Phones / coarse pointers:** `cursor` (no custom cursor, tap flowers only), `transitions`, `ambience`, `avatars`, `micro` and `celebrate` (gutter stickers/mushrooms hidden) are on; `events`, `characters` and `weather` are **off**.
- **OS "reduce motion" (`prefers-reduced-motion: reduce`):** forces calm mode, switches every group off and locks the switches in Settings with an explanation. This cannot be overridden from the app.

Other rules: only one timed event runs at a time; ambience, weather, events, characters and avatar butterflies only run inside the signed-in app (the auth screen and design preview get the background canvas, cursor and click flowers only); animations pause when the browser tab is hidden; the custom cursor is not applied on touch devices. Weather needs no SQL of its own — the golden-hour/sunset/full-moon helpers from `pass3.sql` remain available for later seasonal extras. Phase 2 rides the existing groups rather than adding new ones: the butterfly-note fly-in belongs to `micro`, a blooming flower fires the `celebrate` pixel confetti, and the garden progress bar is a plain CSS width transition disabled in calm mode and under reduced motion. The fly-in is skipped when `micro` is off, the tab is hidden or the device asks for reduced motion — the note is still waiting in Activity. Phones keep the same groups and get compact garden rows. The Phase 3 secret codes ride the existing groups too: frog/bunny/cat belong to `characters`, the mushroom ring to `celebrate`, catching the star to `events` and the clock spin to `ambience`; the umbrella needs the `weather` layer to actually be raining; the campfire and firefly animations follow `ambience`. No new effect groups were added. Golden-hour sparkles freeze to a static golden frame in calm mode; the star-wish capsule, firefly jar tap button and the secret-code *unlocks* are plain UI and keep working with effects off.

Preferences live in `localStorage['nean.settings']` (structure in `js/prefs.js`: `butterflies`, `animations`, `fontScale`, `palette`, `clockRealtime`, `fx: { …9 groups }`) and are mirrored to `profiles.settings` for signed-in accounts.

### Debug hooks (browser console)

`window.__papillon.fx` exposes what the animation tests use:

- `event(type?)` — fire an ambient event (`fall`, `morph`) now.
- `weather.snapshot()` — what the weather layer is doing (kind, season, intensity, source, enabled/live/on, running, frames, particles, chips); `weather.set('rain' | 'snow' | 'petals' | 'clear' | null)` to preview a kind or return to natural weather; `weather.at(date)` to read the deterministic weather for any moment.
- `spawnCharacter(kind)` — spawn `cat`, `bunny`, `frog` or `ghost`; `idle()` / `wake()` simulate inactivity; `characters()` / `clearCharacters()`.
- `visitor()` / `visitorInfo()` — trigger and inspect an avatar visitor.
- `micro.triggerEnvelope()`, `micro.flipSaveButton()`, `micro.bounceFollowButton()`, `micro.maybeCelebrateProfile()`.
- `celebrate.celebrateConfetti()`, `celebrate.spawnPostStar()`, `celebrate.peelSticker()`, `celebrate.returnStickersNow()`, `celebrate.clickFlower()`, `celebrate.hopMushroom()`, `celebrate.maybeCelebrateProfile()`, plus `celebrateSnapshot()`, `stickerSnapshot()`, `mushroomSnapshot()`, `flowerSnapshot()`.
- `secrets.snapshot()` — how many times each secret gesture completed this session and whether its butterfly was claimed (`secrets.list` has the six codes/groups, `secrets.claim(code)` asks the server directly).
- `mushroomRing()` — flash a mushroom-ring order now and return it (`[0,1,0]`; 0 = big mushroom, 1 = small).
- `spinClock(n?)` — spin the pixel clock `n` hours (secret code *time travel*); `clock()` reads `{ minutes, boost, spins, spinning }`; `sfx()` reads the synthesized-sound counters `{ played, last, kinds }`.
- `fireflies()` — firefly jar widget snapshot (online mutual partners, counts, ready/waiting/full); `raining()` — whether the live weather layer is raining right now (drives the DM umbrella).
- `pets()` — snapshot of the open DM pet controller (pets, stages, moods, canAdopt/canPlaydate, food counters, treats/plays/playdates counts, last action); `scrapbook()` — snapshot of the open group scrapbook (items, role, last action, doodle editor state).

---

## 6. (Optional) Background push notifications

Nean always shows in-app toasts, updates the Activity badge live, and can show a browser notification while the app is open. To get notifications when the app is closed, deploy the included Edge Function.

1. **Generate VAPID keys**

   ```bash
   npx web-push generate-vapid-keys
   ```

   Put the **public** key into `config.js` (`vapidPublicKey`) — or into the optional field on the setup screen — and redeploy the site.

2. **Set the function secrets** (Supabase CLI, logged in and linked to your project)

   ```bash
   supabase secrets set \
     VAPID_PUBLIC_KEY="<public key>" \
     VAPID_PRIVATE_KEY="<private key>" \
     VAPID_SUBJECT="mailto:you@example.com" \
     WEBHOOK_SECRET="<a long random string>"
   ```

   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by Supabase.

3. **Deploy the function**

   ```bash
   supabase functions deploy push-notifications --no-verify-jwt
   ```

   (`--no-verify-jwt` lets the database webhook call it without a Supabase JWT; the function instead requires the `x-webhook-secret` header.)

4. **Create the database webhook**: Dashboard → **Database → Webhooks → Create a new hook**
   - Table: `notifications`, Events: **Insert**
   - Type: **Supabase Edge Functions** (or HTTP request) → function `push-notifications`
   - Method `POST`, header `x-webhook-secret: <the secret from step 2>`

5. In the app, open **Settings → Notifications → Enable push** on each device. (On iPhone/iPad, Web Push only works after **Share → Add to Home Screen** and opening the installed app — iOS 16.4+.)

If push is not configured, the toggle simply stays off and everything else keeps working.

---

## 7. Demo content

Demo content exists so a brand-new account doesn't look empty. It is always labelled:

- Profiles have usernames starting with `demo.` and a **Demo** badge.
- Posts, comments and the demo group chat show a **Demo** badge.
- A banner at the top of the feed explains it, with a **Remove demo data** button.

**Remove it:** tap **Remove demo data** on the feed banner, or go to Settings → Demo data → **Remove** (calls `demo_clear()`). This deletes the demo profiles, their posts/comments/likes, the demo follows and notifications, and the demo group chat. Your own content is untouched. The `demo_seeded` flag stays set, so demo data is not re-created on your next sign-in. Demo media is drawn in the browser as inline SVG artwork — no demo files are stored in your buckets.

---

## 8. Security model

- **Row Level Security on every table.** Clients only see rows the policies allow:
  - Profiles, posts, comments, likes, follows and search results respect private accounts (owner + accepted followers only) and blocks (blocked pairs see nothing of each other).
  - Conversations, members, messages, reactions and shared posts are readable only by members of that conversation.
  - Stories are readable by their author and accepted followers (private accounts only share with accepted followers); highlights and archive follow the same rules.
  - Notifications, saved posts, push subscriptions and reports are private to their owner.
  - Sealed time capsules are unreadable before their open date: `posts` caption is blank and media lives in `capsule_contents` (owner-only until opened), with storage policies matching. Collection unlocks are granted only by guarded RPCs/triggers, never inserted by clients.
  - Star wishes (`wishes`) are private to their owner through RLS, and the `body` column isn't even selectable by clients — metadata only — so the text stays sealed until `open_wish()` (which refuses before the date) returns it; writes go through `make_wish()` only. Firefly jars are readable only by the two people in the pair, writes go through `tap_firefly()` (mutual follow, not blocked, friend online, one firefly per 60-second paired tap, cap 20) and there is no client write grant on `firefly_jars` / `firefly_taps`. The post `golden_hour` flag is set and pinned by a `SECURITY DEFINER` trigger; it isn't an insertable/updatable column.
  - Secret gesture codes (frog choir, bunny hop, cat nap, mushroom ring, time travel, star wish) are **client-observed**: the server can only accept one unlock per code per account (`claim_secret_code`), it cannot verify the gesture itself — the app labels this honestly rather than pretending it is cheat-proof. Effects are cosmetic and repeatable; the time-travel clock spin only changes the local sky preview.
- **Writes are owner-only.** Users can insert/update/delete only their own content (own posts, own comments, own messages as themselves, own profile fields). Messages are "unsent" via `deleted_at` rather than deleted, so replies stay coherent.
- **Counters and notifications cannot be forged.** Likes/comments/followers counts, authorship, `is_demo` and notification fan-out are maintained by `SECURITY DEFINER` triggers; column-level `GRANT`s stop clients from writing those columns directly. There are no client `INSERT` grants on `notifications` or `reports` reads.
- **Storage mirrors the tables.** `posts` and `chat-media` are private buckets; object policies check that the path's post is visible to you, or that you are a member of the conversation in the first path segment and writing inside your own user folder. `avatars` is public-read, owner-write, images only, ≤ 5 MB; `stories` is followers-only read, owner-write, ≤ 25 MB.
- **Realtime respects RLS.** Supabase only delivers `postgres_changes` for rows you are allowed to `SELECT`.
- **RPCs are `SECURITY DEFINER` with explicit checks** (membership, blocks, private accounts) and a fixed `search_path`.
- The **anon key is public by design**; the database rules above are what protect data. Keep the `service_role` key secret (it is only used by the Edge Function inside Supabase).
- All animation/theme preferences are client-side and cosmetic; they carry no data access. Storing them in `profiles.settings` only touches your own profile row.

---

## 9. Project structure

```
index.html                 app shell (single page, hash router)
config.js                  deploy-time configuration (URL, anon key, VAPID public key)
manifest.webmanifest       PWA manifest
sw.js                      service worker (push display + notification clicks)
server.mjs                 tiny zero-dependency static dev server
assets/                    app icons (SVG + PNG)
css/                       base.css · social.css · chat.css · nean.css (theme + all effects)
vendor/supabase.js         @supabase/supabase-js v2 bundled as an ES module (no build step needed)
js/
  app.js                   boot, auth lifecycle, shell, router, realtime channel, badges, debug hooks
  auth.js                  setup screen, sign in / sign up, password reset
  supabase.js              shared client
  config.js                config resolution (config.js → localStorage)
  state.js                 tiny event bus + shared state
  feed.js                  home feed (+ inline birthday banner)
  composer.js              create post (photos/video, filters, preview, seal as time capsule)
  collection.js            Collection book (Butterflies + Flowers tabs), unlock toasts, secret-code claims
  garden.js                profile pixel garden: pots, flower art by stage, watering, moonflower, dawn seed, birthday cake
  messenger.js             butterfly notes: composer, viewer, live fly-in butterfly, Activity read receipts
  secrets.js               the 6 secret gesture codes: records completed gestures, claims each butterfly once, opens the wish dialog
  wishes.js                star-wish capsules: make-a-wish dialog, sealed/ready/opened capsule on your profile, wish viewer
  together.js              firefly jar widget (online mutual friends, paired taps) + glowing-jar profile pill
  pets.js                  DM pet dock + pet panel: smooth SVG cat/dog/butterfly sprites, adoption, moods, treats, play, playdate
  scrapbook.js             group scrapbook modal: photo grid, sticker tray, freehand doodle canvas, drag-to-move / drag-away-to-peel
  sfx.js                   tiny Web Audio synth sounds for the secret codes (no audio files)
  posts.js                 post card, likes, comments, save (flip), share, report
  explore.js               people + post search with expanding search bar
  profile.js               profiles, follow (bounce), relation pills, edit profile, blocked/private states, own-profile celebration, garden mount, note menu
  connections.js           Followers / Following / Mutual followers modal with per-row relation badges + follow buttons
  chats.js                 chat list (pinned first) + new chat sheet (1:1 & group)
  birthday.js              real-local-time birthday prompt + day/month helpers
  chat.js                  conversation view: messages, reactions, replies, typing butterflies, presence, DM umbrella, group campfire, pet dock host + scrapbook launcher
  voicenote.js             hold-to-record voice notes + waveform player (1×/1.5×/2×)
  notifications.js         activity list + follow requests + envelope row badges + water / candle / butterfly-note notices
  settings.js              settings, appearance + effects, privacy + close-garden list, notifications, saved posts, single post
  stories.js               stories: composer (Followers / Close garden audience), home ring row, viewer (progress ring), highlights, archive
  prefs.js                 appearance + effect preferences (localStorage['nean.settings'] + profiles.settings)
  theme.js                 light/dark theme toggle (localStorage['nean.theme'])
  demo.js                  demo banner + one-tap demo removal
  butterflies.js           canvas background: pixel butterflies + flowers, pointer-repelled
  cursorfx.js              butterfly cursor, idle companion, click flowers, hover glow
  pagefx.js                page transitions (slide/fade + butterfly sweep, star wand) and scroll reveal
  ambience.js              sky tint + pixel clock, clouds, hearts, fireflies, ambient events (fall/morph/star catch), clock spin
  weather.js               deterministic shared rain / snow / petals by season, weather readout chips, weather debug hooks, isRainingNow
  characters.js            cat, bunny, frog, ghost on the ground line, idle → look → sleep, tappable secret gestures
  avatarfx.js              resident butterfly on your avatar + visiting butterflies on other avatars/posts
  microfx.js               Phase 4 interface details: search expand, typing, envelope, save flip, follow bounce
  celebrate.js             Phase 4 celebrations: profile confetti, post star, stickers, mushrooms (+ mushroom-ring game), sidebar flower
  push.js                  Web Push subscription helpers
  media.js                 uploads, signed URLs, demo artwork, compression
  ui.js / icons.js / utils.js  shared UI primitives (pixel butterfly spinner), icons, helpers
supabase/
  schema.sql               complete database schema, RLS, triggers, RPCs, storage & realtime setup
  pass2.sql                migration: stories, story highlights + archive, pinned chats, appearance settings
  pass3.sql                migration: collection book, unlock rules, time capsules, birthday/timezone, weather helpers
  pass4.sql                migration: garden pots + flowers, watering, close-garden list + story audience, butterfly notes, birthday candles
  pass5.sql                migration: golden-hour post flag + trigger, star-wish capsules (wishes), firefly jars + taps
  pass6.sql                migration: chat pets + food triggers + treats + playdates, preset stickers, group scrapbook items + RLS
  functions/push-notifications/index.ts   Web Push fan-out Edge Function (Deno)
tests/
  sql.test.mjs             database test suite (real Postgres via PGlite)
  e2e.test.mjs             browser end-to-end test suite (real browser, in-memory backend)
  phase1.test.mjs          browser suite for Phase 1: collection, capsules, birthday, weather toggle, characters
  phase2.test.mjs          browser suite for Phase 2: live weather visuals + followers / following / mutual followers
  phase3.test.mjs          browser suite for Phase 3 (garden, close garden, butterfly messenger) across three mock accounts
  phase4.test.mjs          browser suite for roadmap Phase 3 (secret codes, star wishes, golden-hour frames, firefly jars, umbrella, campfire)
  phase5.test.mjs          browser suite for roadmap Phase 4 (chat pets, stages, hunger, food caps, treats, playdates, group scrapbooks, doodle tool, permissions)
  animations.test.mjs      browser suite for Nean phases 1–4: theme, effects, phone defaults, reduce-motion
  smoke-nean.mjs           quick browser smoke test: brand, preview shell, theme toggle, sidebar rail, trail canvas
  mock-client.js           in-memory Supabase-compatible client used by the browser suites
```

---

## 10. Tests

```bash
node tests/sql.test.mjs         # database: RLS, triggers, counters, RPCs, demo seed/clear, storage, pass2 + pass3 + pass4 + pass5 + pass6
node tests/e2e.test.mjs         # browser: full user journeys against an in-memory backend
node tests/phase1.test.mjs      # browser: Phase 1 UI (collection, capsules, birthday, weather toggle, characters)
node tests/phase2.test.mjs      # browser: weather visuals + followers / following / mutual followers
node tests/phase3.test.mjs      # browser: Phase 3 UI (garden, close garden, butterfly messenger)
node tests/phase4.test.mjs      # browser: roadmap Phase 3 UI (secret codes, star wishes, golden hour, firefly jars, umbrella, campfire)
node tests/phase5.test.mjs      # browser: roadmap Phase 4 UI (pets, food caps, treats, playdates, scrapbooks, doodles, permissions)
node tests/animations.test.mjs  # browser: Nean motion/theme suite (desktop, phone, reduce-motion)
node tests/smoke-nean.mjs       # browser: quick Nean smoke check
```

- **SQL suite** loads `supabase/schema.sql` (then `pass2.sql`, `pass3.sql`, `pass4.sql`, `pass5.sql` and `pass6.sql` — the last four applied twice to prove they are idempotent) into [PGlite](https://pglite.dev) (real PostgreSQL compiled to WASM) with a minimal Supabase shim (`auth.uid()`, `auth.role()`, `storage.buckets/objects/foldernames`), then impersonates different users to prove the security rules and triggers behave correctly. Latest run: **all scenarios passed**, including six pass-4 scenarios (garden planting + once-per-local-day watering, bloom unlock + freed pot, private/blocked hiding; flowers never duplicate; midnight moonflower + dawn seed windows with non-callable time-travel variants; birthday candles; butterfly notes with the 30/day cap, RLS and read receipts; close-garden lists + close-audience stories), three pass-5 scenarios: **golden hour** — a post made inside the author's local ±45-minute sunset window is flagged `golden_hour` by the trigger, a post outside it isn't, demo posts never are, and clients can't insert, update or (even privileged) flip the flag; **star wishes** — validation (empty/300-char limit/future date), pending cap 30, the body column is not selectable, RLS is owner-only, `open_wish` refuses before the date and for other users, then reveals the body once due and records `opened_at` only once; **firefly jars** — mutual-follow + online only, one jar per pair with `user_a < user_b`, first tap waits, a second tap within 60 s adds +1 and clears taps, taps 61 s apart don't count, 19 → 20 stamps `glow_at` and `full`, a full jar stays at 20, blocks/self/one-way follows are rejected, RLS keeps jars private, direct writes are denied, the time-travel tap variant isn't client-callable, and both tables are in the realtime publication — and three pass-6 scenarios: **pets** — adopt cat/dog/butterfly, max 2 per account, stage names at 0/60/180 food, hunger → sleepy for cats/dogs, butterflies never hungry/sleepy, birthday party hat, panel food counters, messages (+1, 20/day) and post likes (+1, 30/day) feeding the hungriest pet with cap enforcement and a fresh counter on the next local day, demo messages ignored, RLS private to the owner + DM/friends, direct writes and `pet_feed` denied; **treats + playdates** — one treat per friend per pet per local day, owners/strangers/blocked refused, nobody but the owner/giver sees treat rows, playdate requires a direct chat + a pet on both sides + the partner online, leaves a 🐾 text message both members can read (non-members can't), no cap, blocked pairs refused, and the new pet/scrapbook tables are published for realtime; **scrapbooks** — eight seeded preset stickers, group-only insert (direct chats refused by RLS), members add as themselves, shape/x/y/size/kind constraints, author-or-admin move and peel, plain members can't touch others' items or change authorship, non-members see nothing, and author/admin deletes behave as specified.
- **E2E suite** starts `server.mjs` on a free port, launches a Chromium-based browser (Brave or Chrome) with fake media devices and injects `tests/mock-client.js` as `window.__PAPILLON_TEST_CLIENT__`, which implements the small Supabase surface the app uses (query builder with embeds, auth, storage, realtime channels, RPCs) in memory and mirrors the SQL triggers. It runs its 24 journeys sequentially and exercises sign-up, demo seeding, posting with media, likes, comments, follows, notifications, chat, typing, presence, voice notes, reactions, replies/unsend, seen receipts, privacy, blocks, post detail, sharing, profile edits, demo removal and sign-out. Latest run: **24 passed, 0 failed**.
- **Phase 1 suite** drives the mock backend through the real UI: collection registry/defaults, secret codes, live unlock toasts, sealed-composer validation, capsule rows, cocoon rendering, auto-open on load and by timer, birthday prompts, collection claims, Settings weather toggle persistence, cat/bunny/frog left-to-right crossings and ghost behaviour. Latest run: **15 passed, 0 failed**.
- **Phase 2 suite** covers the live weather layer and the follower lists. Weather: local-month seasons, deterministic 30-minute slots (Date / epoch ms / ISO input), a full year of slots hitting clear, rain, snow and petals with intensity in range, the live layer matching the pure model on sign-up, rain/snow/petals drawing actual pixels on a pointer-transparent z-index 0 canvas below `#shell` with the sidebar + topbar chips, the Settings toggle switching it off/on (the forced preview survives), hidden-tab pause + resume, reduce-motion lock (runtime + CSS), and the phone context defaulting to off with lighter particles once enabled. Followers: seeded follow graph via `window.__papillonMock`, clickable profile stats opening the modal on the right tab, Followers / Following / Mutual lists matching an independent in-page computation from the mock tables, header relation pills (**Mutual**, **Follows you**, **Requested**), per-row badges (**You**, **Mutual**, **Follows you**, **Following**, none), follow / unfollow / follow-back from the list and from the header, private-account follow requests + cancel (pending excluded from followers), empty states, and the pure `classifyRelation` / `relationLabel` / `mutualPeople` helpers. Latest run: **16 passed, 0 failed**, no console or page errors.
- **Phase 3 suite** drives one mock world across three accounts (owner, accepted follower/friend, stranger) using the mock's `switchUser` / `rpcAs` / `setNow` test helpers. It covers: three pots for the latest three posts with unowned flower types newest-first; watering increments waters/stage/progress and locks for the day (duplicate RPC → `already_watered`); an accepted follower can water and the owner gets a `water` notification while a stranger sees the garden with no water buttons and is rejected server-side; the 10th water blooms the flower, announces the unlock, adds it to the Collection **Flowers** tab (butterflies tab still 16 cards, flowers 5), frees the pot and plants the next post with the next unowned type; midnight moonflower (00–03 local) grants `midnight_bloom` and dawn seed (06–10 local) advances the least-watered flower one whole stage once per day (outside the window the server refuses); birthday cake + candle drop (followers only, once per year, Activity notices open the right place); the Settings → Privacy close-garden list and its toggles; the story composer's empty-list guard + Settings link, remembered audience, close-audience story row, archive meta and viewer **Close garden** chip; audience visibility (close story hidden from a plain follower until they follow, close friend sees both stories); the butterfly-note composer from the profile menu (maxlength 200, live counter, over-long rejection, send + Activity notification); the live fly-in butterfly (tap opens the note, read receipt + notification read, fly-in removed); the Activity fallback for both notes; the 30-per-local-day cap with the composer's friendly limit message; and the direct-chat **⋯** menu entry for friends vs non-friends. Latest run: **15 passed, 0 failed**, no console or page errors.
- **Phase 4 suite** (roadmap Phase 3 — secrets & togetherness) runs one mock world with four accounts (tester, mutual friend Fern, Sam and Rio for the group campfire) and checks: the six secret codes are registered with their existing FX groups; **frog choir** (triple-tap → `is-choir` + two extra frogs + croak synth, Choirwing granted once, effect repeats, two taps do nothing), **bunny hop** (double-tap + upward swipe → big hop + synth, Hopwing; single-tap or no-swipe does nothing), **cat nap** (sleeping cat + gentle click → wakes + purr, Dozewing), **mushroom ring** (a three-flash alternating order; wrong tap resets with no unlock; tapping the order grows a fairy circle + chime, Ringwing; snapshots record it), **time travel** (clock spin raises the sky boost, changes the clock text, spins the icon, unlocks Clockwing; wheel over the clock spins again; repeated spins don't duplicate the unlock), **star wish** (morphing star hit target → tap unlocks Wishwing, opens the wish dialog with a 300-char counter and one-week default date, rejects over-long/empty wishes, saves a sealed row, own-profile capsule shows sealed → ready → opened with the body only after `open_wish`, and another account never sees the capsule); **golden hour** (mock trigger flags a 19:00 UTC post, a noon post and a forged `golden_hour: true` insert stay unflagged; the golden card has `.is-golden`, `[data-golden-frame]` and a Golden hour chip; plain posts have none; sparkle animation is off in calm mode); **FX groups** (events off → no morph star; celebrate off → no mushrooms/ring; characters off → no spawn; ambience off → no clock spin; each restored cleanly); **firefly jar** (online mutual shows the jar; non-mutual rejected; tap → waiting; friend's tap within 60 s → +1 live; 19 + paired tap → 20 full + glowing toast; profile glow pill on both profiles; partner offline hides the jar); **umbrella** (rain forced in the Weather layer + friend's broadcast → umbrella over two avatars in the DM header; clear weather removes it; weather group off removes it; direct chats never show a campfire); **campfire** (group with 1–2 online has none; 3 online → `campfire-3`; 4 → `campfire-4` and count label; someone leaves → back to 3; ambience off hides it; back on restores it). Latest run: **13 passed, 0 failed**, no console or page errors.
- **Phase 5 suite** (roadmap Phase 4 — pets & scrapbooks) runs one mock world with tester, fern (DM partner) and sam (group member, not a DM partner). Pets: empty DM offers **Adopt a pet**, adopt cat + dog with smooth SVG sprites (5+ shapes each), third adoption / unknown kind refused, partner adoption arrives live over realtime, group chats show no pet dock (but do show the scrapbook button), stages/names at 60/180 food, hungry → sleepy by hours since last meal (butterflies never sleepy), birthday party hat + Zzz on the sprite and panel, messages/likes feed the hungriest pet with 20/day + 30/day caps and a fresh next-day counter, demo messages never feed, panel counters + treat button + play animation (`fx.pets()` snapshot), one treat per pet per day (locks to *Treated today*, next day refreshes), own/stranger refused, playdate disabled while the partner is offline → enabled when online and both have pets, click leaves a `🐾 Pet playdate!` bubble both sides see plus the gathering animation, refusals for groups / missing pets / blocks and no cap. Scrapbooks: group header opens the modal with empty state and 8 sticker buttons, photo upload to `chat-media` renders in the grid, hearts/star stickers placed, drag inside saves coordinates, drag off the page peels (toast + media removed), live sync of a partner's sticker, admin can move + peel someone else's decoration via ×, doodle tool (empty-canvas guard, colour swatches, pixel brush strokes, PNG in `chat-media`, drag, peel + media cleanup), and permissions: plain member Fern sees no peel button on tester's items, can add + peel only her own, and direct RLS attempts to delete/move tester's items or add to a DM / break shape checks are refused. Latest run: **10 passed, 0 failed**, no console or page errors.
- **Animations suite** uses the same mock client and drives the real app in a 1366×850 desktop context, a phone context and an OS reduce-motion context with `requestAnimationFrame`-independent waits, asserting on debug snapshots, DOM classes and computed styles for every effects group. Latest run: **102 passed, 0 failed**, no console or page errors. Some checks use the debug hooks above (for example firing an ambient event directly, or drawing a story ring in the viewer). Its frog check now expects tappable characters (`pointer-events: auto` on cat/bunny/frog for the secret codes; the ground layer itself stays click-through).
- **Smoke suite** is a fast pass over the branded preview: setup screen, background canvas, preview shell, NEAN brand, cursor trail, collapsing sidebar rail, hover glow, theme toggle + persistence. Latest run: **12 passed**, no console or page errors.
  - Override the browser with `PAPILLON_BROWSER=/path/to/chrome` (or `BRAVE_PATH`). The suites look for Brave and Chrome in their default install locations.
  - `tests/mock-client.js` is only loaded by the test suites; the real app never uses it.

These suites are the automated coverage. With a real Supabase project, the same UI flows run against your backend once `config.js` has your project URL and key (or you paste them on the setup screen) — remember to run `supabase/pass3.sql`, `supabase/pass4.sql`, `supabase/pass5.sql` and `supabase/pass6.sql` as well and set the Auth URL configuration first. For the browser suites the mock client can simulate different local days/windows with `window.__papillonMock.setNow(iso)`, multiple accounts with `switchUser` / `rpcAs`, and other people's presence / realtime broadcasts with `injectPresence` / `injectBroadcast` — test-only helpers that the real app never loads.

---

## 11. Deploying

Upload the static files (`index.html`, `config.js`, `manifest.webmanifest`, `sw.js`, `assets/`, `css/`, `js/`, `vendor/`) to any HTTPS static host. HTTPS is required for the microphone, camera, service worker and Web Push (localhost is exempt for local testing). Then add the site's URL to **Authentication → URL Configuration** in Supabase. The `supabase/` folder and `tests/` folder are not needed at runtime.

---

## 12. Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Could not load your profile. Make sure supabase/schema.sql has been installed" | Run `supabase/schema.sql` in the SQL Editor, then reload. |
| Stories, highlights, archive, pinned chats or settings sync fail / are missing | Run `supabase/pass2.sql` in the SQL Editor, then reload. |
| Collection Book says unavailable, or time capsules / birthday fields fail | Run `supabase/pass3.sql` in the SQL Editor, then reload. |
| Garden / close garden / butterfly notes say "isn't switched on yet", the Collection Flowers tab is missing, or close-garden stories won't post | Run `supabase/pass4.sql` in the SQL Editor (it needs `pass3.sql` first), then hard-refresh (`Ctrl+Shift+R`) and reload. |
| A butterfly note didn't fly across the screen | It only flies while Nean is open and when **Settings → Effects → Interface details** is on and the device isn't asking for reduced motion; the note is always waiting in **Activity**. |
| Wish dialog says wish capsules aren't switched on, no **Golden hour** frames appear, or the firefly jar never shows up | Run `supabase/pass5.sql` in the SQL Editor (after `pass4.sql`), then hard-refresh (`Ctrl+Shift+R`) and reload. |
| No pet dock appears in a direct chat, adopting/treating fails, or a group scrapbook won't load or save | Run `supabase/pass6.sql` in the SQL Editor (after `pass5.sql`), then hard-refresh (`Ctrl+Shift+R`) and reload. Pets only live in **direct** chats; scrapbooks only live in **group** chats. |
| Pet playdate stays greyed out | Both you and the other person need at least one pet each, and they need to be online (their app open in the last two minutes). |
| A secret-code gesture does nothing | Each gesture rides one effects group: the frog, bunny and cat need **Characters** (off by default on phones), the mushroom ring needs **Celebrations & stickers**, the morphing star needs **Ambient events**, and the clock spin needs **Background ambience** (desktop; wheel or trackpad over the pixel clock). Reduced-motion / calm mode switches all groups off. Gesture unlocks are client-observed — one butterfly per code per account. |
| Sign-up says "Check your inbox" but no email arrives | Check spam; or in Authentication → Providers → Email turn off "Confirm email" for testing. |
| Email link opens the wrong site | Add your deployed origin (and `http://localhost:5173` for local testing) to Authentication → URL Configuration (Site URL + Redirect URLs). |
| Live updates don't appear without refreshing | Make sure the schema script ran fully (it adds tables to the `supabase_realtime` publication), and that Realtime is enabled for the project. |
| Microphone button does nothing on iPhone | Microphone access requires HTTPS (or localhost) and Safari/iOS 14.5+. Permission is requested on first record. |
| Push toggle is disabled | Add `vapidPublicKey` to `config.js` (or the setup screen). On iPhone, install the app to the Home Screen first. |
| Photos or stories fail to upload | Check the `posts`, `avatars` and `stories` buckets exist (created by the schema) and the file type/size is allowed. |
| Reset password link does nothing | Add the app origin to the Redirect URLs allow-list; open the link on the same device. |
| Animations are missing | Check **Profile → Settings → Effects**: the master switch and the group switch must be on. If your OS has "reduce motion" enabled, Nean turns all effects off and locks the switches on purpose. |
| Stars, stickers, confetti or events are not shown on a phone | Ambient events and characters are off by default on phones; switch them on in Settings → Effects. |
| A celebration toast doesn't show again after completing your profile | Profile confetti is once per account (stored in `profiles.settings.profileCelebrated`); to re-test, clear that flag or use a new account. |

---

Made with 💜 — **Nean** 🦋
