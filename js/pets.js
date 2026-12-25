/*
 * NEAN — Phase 4 pets: shared chat pets in direct chats.
 *
 * Every person can adopt up to 2 pets (cat / dog / butterfly). They sit in a
 * dock between the messages and the composer of every DM (both people's pets,
 * never covering messages). Your own messages and post likes feed your
 * hungriest pet (server-side triggers); a friend or DM partner can play with
 * a pet and give it one treat per pet per local day. Playdate drops a 🐾
 * message when both of you have a pet and the other person is online.
 *
 * Everything here is presentation + RPC calls; pass6.sql owns the rules.
 */
import { state, on } from './state.js';
import { icon } from './icons.js';
import { esc, clamp } from './utils.js';
import { toast, showModal } from './ui.js';
import { prefersReducedMotion, getPrefs, fxEnabled } from './prefs.js';

export const PET_KINDS = ['cat', 'dog', 'butterfly'];
export const PET_STAGE_NAMES = {
  cat: ['Kitten', 'Bigger kitten', 'Cat'],
  dog: ['Puppy', 'Bigger puppy', 'Dog'],
  butterfly: ['Caterpillar', 'Cocoon', 'Butterfly']
};
export const PET_KIND_LABELS = { cat: 'Cat', dog: 'Dog', butterfly: 'Butterfly' };
export const PET_FOOD_STEPS = [0, 15, 30];
export const PET_TREATS = { cat: '🐟', dog: '🦴', butterfly: '🌸' };
const MOOD_LABELS = { playful: 'Playful', content: 'Content', hungry: 'Hungry', sleepy: 'Sleepy' };

let active = null;
let uidSeq = 0;

/** Debug snapshot of the pets controller in the open chat (or null). */
export function petSnapshot() {
  return active ? active.snapshot() : null;
}

export function petSpriteHtml(pet, { size = 56, extraClass = '' } = {}) {
  const kind = PET_KINDS.includes(pet.kind) ? pet.kind : 'cat';
  const stage = Number.isFinite(Number(pet.stage)) ? clamp(Number(pet.stage), 0, 2) : stageForFood(pet.food);
  const mood = pet.mood || 'content';
  const hat = pet.party_hat ? true : false;
  const inner = kind === 'cat' ? catSvg(stage, mood, hat)
    : kind === 'dog' ? dogSvg(stage, mood, hat)
      : butterflySvg(stage, mood, hat);
  return `<svg class="pet-sprite pet-sprite-${kind} ${extraClass}" width="${size}" height="${size}" viewBox="0 0 64 64" role="img" aria-label="${esc(escAttr(petLabel(kind, stage, mood)))}" data-art-stage="${stage}">${inner}</svg>`;
}

function escAttr(s) { return String(s).replace(/"/g, '&quot;'); }
function stageForFood(food) { const n = Number(food) || 0; return n >= PET_FOOD_STEPS[2] ? 2 : n >= PET_FOOD_STEPS[1] ? 1 : 0; }
function petLabel(kind, stage, mood) { return `${PET_STAGE_NAMES[kind][stage]} — ${mood}`; }
function petArtId() { uidSeq += 1; return 'pet-grad-' + uidSeq; }

/* ------------------------------------------------------------------ */
/* Smooth SVG art (less pixelated than the ground characters)          */
/* ------------------------------------------------------------------ */
function eyes(mood, lx, rx, y, scale = 1) {
  if (mood === 'sleepy') {
    return `<path d="M${lx - 3 * scale} ${y} q${3 * scale} ${3.2 * scale} ${6 * scale} 0" stroke="#3B2418" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M${rx - 3 * scale} ${y} q${3 * scale} ${3.2 * scale} ${6 * scale} 0" stroke="#3B2418" stroke-width="1.8" stroke-linecap="round" fill="none"/>`;
  }
  if (mood === 'playful') {
    return `<path d="M${lx - 3 * scale} ${y + 1 * scale} q${3 * scale} ${-4 * scale} ${6 * scale} 0" stroke="#3B2418" stroke-width="1.9" stroke-linecap="round" fill="none"/>
      <path d="M${rx - 3 * scale} ${y + 1 * scale} q${3 * scale} ${-4 * scale} ${6 * scale} 0" stroke="#3B2418" stroke-width="1.9" stroke-linecap="round" fill="none"/>`;
  }
  const r = (mood === 'hungry' ? 2.6 : 2.2) * scale;
  return `<circle cx="${lx}" cy="${y}" r="${r}" fill="#3B2418"/><circle cx="${rx}" cy="${y}" r="${r}" fill="#3B2418"/>
    <circle cx="${lx + r * 0.35}" cy="${y - r * 0.35}" r="${r * 0.38}" fill="#FFF9F1"/><circle cx="${rx + r * 0.35}" cy="${y - r * 0.35}" r="${r * 0.38}" fill="#FFF9F1"/>`;
}
function hatSvg(x, y, scale = 1) {
  return `<g class="pet-hat" transform="translate(${x} ${y}) scale(${scale})">
    <path d="M-8 0 L0 -14 L8 0 Z" fill="#B58AD9" stroke="#4B2067" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M-8 0 Q0 4 8 0" stroke="#4B2067" stroke-width="2" fill="none"/>
    <circle cx="0" cy="-15" r="2.7" fill="#FFE9A8" stroke="#C49A6C" stroke-width=".8"/>
    <circle cx="-2.6" cy="-6" r="1.3" fill="#FFE9A8"/><circle cx="3" cy="-4.5" r="1.3" fill="#FFE9A8"/>
  </g>`;
}
function moodExtras(mood, x = 52, y = 13) {
  if (mood === 'sleepy') {
    return `<g class="pet-zzz" fill="#7C5E8E" font-family="ui-rounded, Arial, sans-serif" font-weight="700">
      <text x="${x}" y="${y}" font-size="9">z</text><text x="${x + 5}" y="${y - 5}" font-size="6.5" opacity=".8">z</text>
    </g>`;
  }
  if (mood === 'hungry') {
    return `<g class="pet-grumble" stroke="#8A5A3C" stroke-width="1.5" stroke-linecap="round" fill="none" opacity=".75">
      <path d="M${x - 9} ${y + 8} q2 -2.4 4 0 t4 0"/><path d="M${x - 8} ${y + 12} q2 -2.4 4 0 t4 0" opacity=".6"/>
    </g>`;
  }
  if (mood === 'playful') {
    return `<g class="pet-heart" fill="#E89BB5">
      <path d="M${x} ${y + 2} c-2.2 -2.8 -6 -1.4 -6 1.8 0 2.6 3.6 4.6 6 6.4 2.4 -1.8 6 -3.8 6 -6.4 0 -3.2 -3.8 -4.6 -6 -1.8z" transform="translate(0 -4)"/>
    </g>`;
  }
  return '';
}

function catSvg(stage, mood, hat) {
  const g = petArtId();
  const spec = [
    { hy: 29.5, hr: 11.6, hry: 10.6, by: 48.5, brx: 10, bry: 8.4, tail: 'M23 51 Q15 55 14 44', yaw: 1 },
    { hy: 28.5, hr: 12.4, hry: 11.4, by: 47.5, brx: 11.8, bry: 9.6, tail: 'M21.5 51 Q11 57 11 42', yaw: 1.2 },
    { hy: 27, hr: 13.2, hry: 12.2, by: 46.5, brx: 13.2, bry: 10.8, tail: 'M20 51 Q6 58 8 38', yaw: 1.4 }
  ][stage];
  const { hy, hr, hry, by, brx, bry, tail } = spec;
  const lx = 32 - hr * 0.36, rx = 32 + hr * 0.36;
  const ey = hy - 1.2;
  const stripes = stage === 2
    ? `<path d="M27 ${hy - hry + 1.5} l2.6 4 M32 ${hy - hry + 0.5} v4.4 M37 ${hy - hry + 1.5} l-2.6 4" stroke="#8A5A3C" stroke-width="1.6" stroke-linecap="round" fill="none" opacity=".85"/>`
    : '';
  return `<defs><radialGradient id="${g}" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#F0C28B"/><stop offset="1" stop-color="#D3965D"/></radialGradient></defs>
    <ellipse class="pet-shadow" cx="32" cy="58.5" rx="${brx + 4}" ry="3.2" fill="rgba(59,36,24,.16)"/>
    <g class="pet-body">
      <path class="pet-tail" d="${tail}" stroke="#8A5A3C" stroke-width="${stage === 0 ? 4.2 : 5}" stroke-linecap="round" fill="none"/>
      <ellipse cx="32" cy="${by}" rx="${brx}" ry="${bry}" fill="url(#${g})"/>
      <ellipse cx="32" cy="${by + 2.2}" rx="${brx * 0.58}" ry="${bry * 0.56}" fill="#F8E7CE" opacity=".88"/>
      <ellipse cx="${32 - brx * 0.55}" cy="${by + bry * 0.86}" rx="4.4" ry="2.5" fill="#F8E7CE"/>
      <ellipse cx="${32 + brx * 0.55}" cy="${by + bry * 0.86}" rx="4.4" ry="2.5" fill="#F8E7CE"/>
    </g>
    <g class="pet-head">
      <path d="M${32 - hr * 0.86} ${hy - hry * 0.42} L${32 - hr * 1.02} ${hy - hry * 1.72} L${32 - hr * 0.28} ${hy - hry * 0.94} Z" fill="#D3965D" stroke="#B77C4C" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M${32 + hr * 0.86} ${hy - hry * 0.42} L${32 + hr * 1.02} ${hy - hry * 1.72} L${32 + hr * 0.28} ${hy - hry * 0.94} Z" fill="#D3965D" stroke="#B77C4C" stroke-width=".7" stroke-linejoin="round"/>
      <path d="M${32 - hr * 0.76} ${hy - hry * 0.66} L${32 - hr * 0.84} ${hy - hry * 1.38} L${32 - hr * 0.44} ${hy - hry * 0.98} Z" fill="#F2A6B8"/>
      <path d="M${32 + hr * 0.76} ${hy - hry * 0.66} L${32 + hr * 0.84} ${hy - hry * 1.38} L${32 + hr * 0.44} ${hy - hry * 0.98} Z" fill="#F2A6B8"/>
      <ellipse cx="32" cy="${hy}" rx="${hr}" ry="${hry}" fill="url(#${g})"/>
      ${stripes}
      ${eyes(mood, lx, rx, ey, hr / 12.4)}
      <ellipse cx="${32 - hr * 0.68}" cy="${hy + 2.6}" rx="2.4" ry="1.5" fill="#F2A6B8" opacity=".7"/>
      <ellipse cx="${32 + hr * 0.68}" cy="${hy + 2.6}" rx="2.4" ry="1.5" fill="#F2A6B8" opacity=".7"/>
      <ellipse cx="32" cy="${hy + 4.4}" rx="${hr * 0.46}" ry="${hry * 0.38}" fill="#F8E7CE"/>
      <path d="M30.2 ${hy + 3.1} h3.6 l-1.8 1.8 Z" fill="#B76E79"/>
      <path d="M32 ${hy + 5} q-1.6 1.7 -3.1 .4 M32 ${hy + 5} q1.6 1.7 3.1 .4" stroke="#7A4A3B" stroke-width="1" stroke-linecap="round" fill="none"/>
      <path d="M${32 - hr * 0.92} ${hy + 4} h-6 M${32 - hr * 0.9} ${hy + 6} h-5.4 M${32 + hr * 0.92} ${hy + 4} h6 M${32 + hr * 0.9} ${hy + 6} h5.4" stroke="#7A4A3B" stroke-width=".8" stroke-linecap="round" opacity=".7"/>
      ${hat ? hatSvg(32, hy - hry - 0.5, 0.92) : ''}
    </g>
    ${moodExtras(mood, 52, hy - hry - 4)}`;
}

function dogSvg(stage, mood, hat) {
  const g = petArtId();
  const spec = [
    { hy: 29.5, hr: 11.4, hry: 10.4, by: 48.5, brx: 10, bry: 8.4, tail: 'M24 50 Q17 54 15 45' },
    { hy: 28.5, hr: 12.2, hry: 11.2, by: 47.5, brx: 11.8, bry: 9.6, tail: 'M23 51 Q13 57 11 43' },
    { hy: 27, hr: 13, hry: 12, by: 46.5, brx: 13.2, bry: 10.8, tail: 'M22 51 Q7 58 8 39' }
  ][stage];
  const { hy, hr, hry, by, brx, bry, tail } = spec;
  const lx = 32 - hr * 0.36, rx = 32 + hr * 0.36;
  const ey = hy - 1.4;
  const spot = stage >= 1 ? `<ellipse cx="${32 + brx * 0.35}" cy="${by - bry * 0.35}" rx="${brx * 0.34}" ry="${bry * 0.3}" fill="#B77C4C" opacity=".55"/>` : '';
  return `<defs><radialGradient id="${g}" cx="40%" cy="28%" r="82%"><stop offset="0" stop-color="#F2CE96"/><stop offset="1" stop-color="#DFA96A"/></radialGradient></defs>
    <ellipse class="pet-shadow" cx="32" cy="58.5" rx="${brx + 4}" ry="3.2" fill="rgba(59,36,24,.16)"/>
    <g class="pet-body">
      <path class="pet-tail" d="${tail}" stroke="#C9955A" stroke-width="${stage === 0 ? 4.2 : 5}" stroke-linecap="round" fill="none"/>
      <ellipse cx="32" cy="${by}" rx="${brx}" ry="${bry}" fill="url(#${g})"/>
      ${spot}
      <ellipse cx="32" cy="${by + 2.4}" rx="${brx * 0.54}" ry="${bry * 0.52}" fill="#FCF0DC" opacity=".9"/>
      <ellipse cx="${32 - brx * 0.55}" cy="${by + bry * 0.86}" rx="4.4" ry="2.5" fill="#FCF0DC"/>
      <ellipse cx="${32 + brx * 0.55}" cy="${by + bry * 0.86}" rx="4.4" ry="2.5" fill="#FCF0DC"/>
    </g>
    <g class="pet-head">
      <ellipse cx="${32 - hr * 0.98}" cy="${hy + 2}" rx="${hr * 0.36}" ry="${hry * 0.72}" transform="rotate(18 ${32 - hr * 0.98} ${hy + 2})" fill="#A8703F"/>
      <ellipse cx="${32 + hr * 0.98}" cy="${hy + 2}" rx="${hr * 0.36}" ry="${hry * 0.72}" transform="rotate(-18 ${32 + hr * 0.98} ${hy + 2})" fill="#A8703F"/>
      <ellipse cx="32" cy="${hy}" rx="${hr}" ry="${hry}" fill="url(#${g})"/>
      <ellipse cx="${32 - hr * 0.34}" cy="${hy - hry * 0.55}" rx="${hr * 0.38}" ry="${hry * 0.24}" fill="#FCF0DC" opacity=".8"/>
      ${eyes(mood, lx, rx, ey, hr / 12.2)}
      <ellipse cx="32" cy="${hy + 4.2}" rx="${hr * 0.52}" ry="${hry * 0.42}" fill="#FCF0DC"/>
      <ellipse cx="32" cy="${hy + 2.9}" rx="2.9" ry="2" fill="#4B3226"/>
      <path d="M32 ${hy + 4.8} q-1.8 1.9 -3.3 .5 M32 ${hy + 4.8} q1.8 1.9 3.3 .5" stroke="#7A4A3B" stroke-width="1" stroke-linecap="round" fill="none"/>
      ${mood === 'playful' ? `<path d="M30 ${hy + 6.6} q2 3.4 4 0 z" fill="#F28B9B"/>` : ''}
      ${mood === 'hungry' ? `<path d="M30.2 ${hy + 6.5} q1.8 2.2 3.6 0" stroke="#8A5A3C" stroke-width="1.1" fill="none" stroke-linecap="round"/>` : ''}
      ${hat ? hatSvg(32, hy - hry - 0.5, 0.92) : ''}
    </g>
    ${moodExtras(mood, 52, hy - hry - 4)}`;
}

function butterflySvg(stage, mood, hat) {
  const g = petArtId();
  if (stage === 0) {
    // Caterpillar: five smooth segments with a smiling face.
    const segs = [[17, 49, 5], [24, 48, 5.4], [31, 47, 5.8], [38, 46, 5.8], [45, 44, 6.4]];
    return `<defs><radialGradient id="${g}" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#D9B6F0"/><stop offset="1" stop-color="#A879D6"/></radialGradient></defs>
      <ellipse class="pet-shadow" cx="32" cy="57" rx="18" ry="3" fill="rgba(59,36,24,.14)"/>
      <g class="pet-body">
        ${segs.map(([x, y, r], i) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${i % 2 ? '#B58AD9' : '#C9A4E8'}" stroke="#7C4DBE" stroke-width=".7"/>`).join('')}
        <circle cx="45" cy="44" r="6.4" fill="url(#${g})"/>
        <path d="M46 ${38.5} q2 -4 5 -5 M43 ${38.5} q-1 -4 -4 -5" stroke="#7C4DBE" stroke-width="1.3" fill="none" stroke-linecap="round"/>
        <circle cx="49.7" cy="33.6" r="1.4" fill="#FFE9A8"/><circle cx="38.2" cy="33.6" r="1.4" fill="#FFE9A8"/>
        ${mood === 'playful'
    ? `<path d="M43 43.5 q2 -2.2 4 0 M48 44.5 q2 -2.2 4 0" stroke="#3B2418" stroke-width="1.5" fill="none" stroke-linecap="round"/><path d="M45 47.6 q2 1.8 4 0" stroke="#3B2418" stroke-width="1.2" fill="none" stroke-linecap="round"/>`
    : `<circle cx="43" cy="44" r="1.6" fill="#3B2418"/><circle cx="48.2" cy="44" r="1.6" fill="#3B2418"/><circle cx="43.5" cy="43.5" r=".5" fill="#fff"/><circle cx="48.7" cy="43.5" r=".5" fill="#fff"/><path d="M44 47.8 q2 1.6 3.6 0" stroke="#3B2418" stroke-width="1.1" fill="none" stroke-linecap="round"/>`}
        ${hat ? hatSvg(45, 36.5, 0.62) : ''}
      </g>
      ${moodExtras(mood, 55, 14)}`;
  }
  if (stage === 1) {
    // Cocoon / chrysalis hanging from a little twig.
    return `<defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E7D2F5"/><stop offset="1" stop-color="#B58AD9"/></linearGradient></defs>
      <ellipse class="pet-shadow" cx="32" cy="59.5" rx="9" ry="2.6" fill="rgba(59,36,24,.13)"/>
      <g class="pet-body">
        <path d="M6 12 Q32 7 58 12" stroke="#8A5A3C" stroke-width="2.4" stroke-linecap="round" fill="none"/>
        <path d="M32 10 V21" stroke="#C49A6C" stroke-width="1.5" stroke-linecap="round"/>
        <ellipse cx="32" cy="38" rx="11.5" ry="16" fill="url(#${g})" stroke="#7C4DBE" stroke-width="1.2"/>
        <path d="M22.5 31 Q32 35 41.5 31 M21.5 38 Q32 42 42.5 38 M23 45 Q32 49 41 45" stroke="#7C4DBE" stroke-width="1" fill="none" opacity=".45"/>
        <path d="M26.5 36 q2.6 2.6 5.2 0 M32.3 36 q2.6 2.6 5.2 0" stroke="#4B2067" stroke-width="1.5" fill="none" stroke-linecap="round" transform="translate(0 4)"/>
        ${hat ? hatSvg(32, 23.6, 0.7) : ''}
      </g>
      ${mood === 'playful' ? `<g class="pet-heart" fill="#E89BB5"><path d="M52 10 c-2 -2.6 -5.6 -1.3 -5.6 1.6 0 2.4 3.4 4.3 5.6 6 2.2 -1.7 5.6 -3.6 5.6 -6 0 -2.9 -3.6 -4.2 -5.6 -1.6z"/></g>` : ''}`;
  }
  // Butterfly: four smooth wings + body + antennae.
  return `<defs>
      <linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#D9B6F0"/><stop offset="1" stop-color="#B58AD9"/></linearGradient>
    </defs>
    <g class="pet-body">
      <g class="pet-wings">
        <path d="M30 32 C18 12 4 14 7 27 C9 37 20 38 30 36 Z" fill="url(#${g})" stroke="#7C4DBE" stroke-width="1.1"/>
        <path d="M34 32 C46 12 60 14 57 27 C55 37 44 38 34 36 Z" fill="url(#${g})" stroke="#7C4DBE" stroke-width="1.1"/>
        <path d="M30 37 C21 40 12 46 16 52 C20 58 28 50 32 41 Z" fill="#E89BB5" stroke="#B85C7A" stroke-width="1"/>
        <path d="M34 37 C43 40 52 46 48 52 C44 58 36 50 32 41 Z" fill="#E89BB5" stroke="#B85C7A" stroke-width="1"/>
        <circle cx="15" cy="26" r="3.1" fill="#FFE9A8" opacity=".95"/><circle cx="49" cy="26" r="3.1" fill="#FFE9A8" opacity=".95"/>
        <circle cx="20" cy="49" r="2.1" fill="#FFE9A8" opacity=".9"/><circle cx="44" cy="49" r="2.1" fill="#FFE9A8" opacity=".9"/>
        <circle cx="24" cy="31" r="1.3" fill="#fff" opacity=".7"/><circle cx="40" cy="31" r="1.3" fill="#fff" opacity=".7"/>
      </g>
      <ellipse cx="32" cy="40" rx="3.4" ry="11" fill="#4B2067"/>
      <circle cx="32" cy="27.5" r="4.6" fill="#4B2067"/>
      <path d="M29.6 24 q-2.6 -5 -6 -6.6 M34.4 24 q2.6 -5 6 -6.6" stroke="#4B2067" stroke-width="1.4" fill="none" stroke-linecap="round"/>
      <circle cx="23.2" cy="17" r="1.6" fill="#FFE9A8"/><circle cx="40.8" cy="17" r="1.6" fill="#FFE9A8"/>
      ${mood === 'playful'
    ? `<path d="M29.8 28 q2.2 -2.4 4.4 0" stroke="#FFF9F1" stroke-width="1.3" fill="none" stroke-linecap="round"/>`
    : `<circle cx="30.4" cy="27.6" r="1.1" fill="#FFF9F1"/><circle cx="33.6" cy="27.6" r="1.1" fill="#FFF9F1"/>`}
      ${hat ? hatSvg(32, 22, 0.62) : ''}
    </g>
    ${moodExtras(mood, 54, 13)}`;
}

/* ------------------------------------------------------------------ */
/* Chat controller                                                     */
/* ------------------------------------------------------------------ */
export function initChatPets({ sb, me, conv, pageEl, composerEl, onPlaydate }) {
  if (!sb || !me || !conv || !pageEl || !composerEl) return null;
  const isDirect = conv.kind === 'direct';
  const otherMember = isDirect ? (conv.members || []).find((m) => m.user_id !== me.id) : null;
  const otherId = otherMember ? otherMember.user_id : null;

  const ctl = {
    closed: false,
    panel: null,
    panelEl: null,
    panelClose: null,
    busyPlaydate: false,
    treats: 0,
    plays: 0,
    playdates: 0,
    lastAction: null,
    timers: new Set(),
    unsubs: []
  };

  const dockEl = document.createElement('div');
  dockEl.className = 'chat-pets';
  dockEl.dataset.petDock = '';
  dockEl.hidden = true;
  if (!isDirect) {
    // Pets live in direct chats only; group chats keep their scrapbook instead.
    return makeNoop();
  }
  composerEl.parentNode.insertBefore(dockEl, composerEl);

  function later(fn, ms) {
    const t = setTimeout(() => { ctl.timers.delete(t); try { fn(); } catch { /* ignore */ } }, ms);
    ctl.timers.add(t);
    return t;
  }
  function motionOn() {
    if (prefersReducedMotion()) return false;
    return fxEnabled(getPrefs(), 'celebrate');
  }
  function myPets() { return (ctl.panel?.pets || []).filter((p) => p.owner_id === me.id); }
  function theirPets() { return (ctl.panel?.pets || []).filter((p) => p.owner_id !== me.id); }
  function playdateEligible() {
    if (!ctl.panel || ctl.panel.kind !== 'direct') return false;
    const bothHavePets = myPets().length > 0 && theirPets().length > 0;
    if (!bothHavePets) return false;
    return Boolean(ctl.panel.can_playdate || (otherId && state.online && state.online.has(otherId)));
  }

  function dockSlotHtml(pet) {
    const stage = Number(pet.stage) || 0;
    const stageName = PET_STAGE_NAMES[pet.kind]?.[stage] || '';
    const ownerLabel = pet.owner_id === me.id ? 'Your' : `${pet.owner_name || 'Friend'}’s`;
    return `<button class="pet-slot" type="button" data-pet-id="${esc(pet.id)}" data-pet-owner="${esc(pet.owner_id)}" data-pet-kind="${esc(pet.kind)}" data-pet-stage="${stage}" data-pet-mood="${esc(pet.mood || 'content')}" aria-label="${esc(`${ownerLabel} ${stageName}, ${MOOD_LABELS[pet.mood] || 'content'}. Open pets`)}" title="${esc(`${ownerLabel} ${stageName} · ${MOOD_LABELS[pet.mood] || 'Content'}`)}">
      ${petSpriteHtml(pet, { size: 52 })}
      <span class="pet-slot-name">${esc(pet.owner_id === me.id ? stageName : `${pet.owner_name?.split(' ')[0] || 'Friend'}’s ${pet.kind === 'butterfly' ? 'flutter' : pet.kind}`)}</span>
    </button>`;
  }

  function renderDock() {
    if (ctl.closed) return;
    if (!ctl.panel || !ctl.panel.ok) {
      dockEl.hidden = true;
      dockEl.innerHTML = '';
      return;
    }
    const panel = ctl.panel;
    const theirs = theirPets();
    const mine = myPets();
    const eligible = playdateEligible();
    const showPlaydate = mine.length > 0 && theirs.length > 0;
    dockEl.hidden = false;
    dockEl.innerHTML = `
      <div class="chat-pets-side chat-pets-theirs" data-pet-side="theirs">
        ${theirs.map(dockSlotHtml).join('')}
      </div>
      <div class="chat-pets-controls">
        <button class="pet-chip pet-chip-pets" type="button" data-pet-open aria-label="Open the pet panel">${icon('paw', 15)}<span>Pets</span></button>
        ${panel.can_adopt ? `<button class="pet-chip pet-chip-adopt" type="button" data-pet-adopt-chip>${icon('plus', 14)}<span>Adopt a pet</span></button>` : ''}
        ${showPlaydate ? `<button class="pet-chip pet-chip-playdate" type="button" data-pet-playdate ${eligible ? '' : 'disabled'} title="${eligible ? 'Start a pet playdate' : 'Both of you need to be online with a pet'}">${icon('sparkles', 14)}<span>Playdate</span></button>` : ''}
      </div>
      <div class="chat-pets-side chat-pets-mine" data-pet-side="mine">
        ${mine.map(dockSlotHtml).join('')}
      </div>`;
  }

  function paintPanel() {
    if (!ctl.panelEl || !ctl.panelEl.isConnected) return;
    const body = ctl.panelEl.querySelector('[data-pet-panel-body]');
    if (!body) return;
    const panel = ctl.panel;
    if (!panel || !panel.ok) {
      body.innerHTML = `<div class="pet-panel-loading">Loading your pets…</div>`;
      return;
    }
    const food = panel.food_today || { messages: 0, message_cap: 20, likes: 0, like_cap: 30 };
    const cards = (panel.pets || []).map((pet) => {
      const stage = Number(pet.stage) || 0;
      const next = pet.next_food;
      const pct = next ? clamp(Math.round((Number(pet.food) / next) * 100), 0, 100) : 100;
      const treatLabel = pet.treated_today ? 'Treated today' : `Give a treat ${PET_TREATS[pet.kind] || '🍪'} +1`;
      const hungerHtml = pet.has_hunger
        ? `<div class="pet-hunger" data-pet-hunger>${['Well fed', 'Hungry', 'Sleepy — needs a snack'][Number(pet.hunger) || 0] || 'Well fed'}</div>`
        : '';
      return `<div class="pet-card ${pet.owner_id === me.id ? 'is-mine' : 'is-theirs'}" data-pet-id="${esc(pet.id)}" data-pet-owner="${esc(pet.owner_id)}" data-pet-kind="${esc(pet.kind)}" data-pet-stage="${stage}" data-pet-mood="${esc(pet.mood || 'content')}">
        <div class="pet-card-art">${petSpriteHtml(pet, { size: 78 })}</div>
        <div class="pet-card-info">
          <div class="pet-card-title">
            <b class="pet-stage-name">${esc(pet.stage_name || '')}</b>
            <span class="pet-kind-label">${esc(PET_KIND_LABELS[pet.kind] || 'Pet')}</span>
            <span class="pet-owner-pill">${pet.owner_id === me.id ? 'Yours' : esc(`${pet.owner_name || 'Friend'}’s`)}</span>
          </div>
          <div class="pet-mood-row">
            <span class="pet-mood" data-pet-mood="${esc(pet.mood || 'content')}">${esc(MOOD_LABELS[pet.mood] || 'Content')}</span>
            ${pet.party_hat ? `<span class="pet-mini-chip">🎉 Birthday hat</span>` : ''}
            ${hungerHtml}
          </div>
          <div class="pet-food-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
          <div class="pet-food-label">${esc(String(pet.food))} food${next ? ` · next stage at ${esc(String(next))}` : ' · fully grown'}</div>
          <div class="pet-card-actions">
            <button class="btn btn-soft btn-sm" type="button" data-pet-play="${esc(pet.id)}">${icon('play', 13)} Play</button>
            ${pet.owner_id === me.id ? '' : `<button class="btn btn-primary btn-sm" type="button" data-pet-treat="${esc(pet.id)}" ${pet.can_treat ? '' : 'disabled'}>${esc(treatLabel)}</button>`}
          </div>
        </div>
      </div>`;
    }).join('');

    const adoptHtml = panel.can_adopt
      ? `<div class="pet-adopt-box" data-pet-adopt-box>
          <div class="pet-adopt-title">Adopt a pet <small>${Math.max(0, 2 - (panel.my_pet_count || 0))} of 2 slots free</small></div>
          <div class="pet-adopt-options">
            ${PET_KINDS.map((k) => `<button class="pet-adopt-btn" type="button" data-pet-adopt-kind="${k}">
              <span class="pet-adopt-glyph">${k === 'cat' ? '🐱' : k === 'dog' ? '🐶' : '🦋'}</span>
              <b>${PET_KIND_LABELS[k]}</b><small>starts as a ${PET_STAGE_NAMES[k][0]}</small>
            </button>`).join('')}
          </div>
        </div>`
      : `<div class="pet-limit-note" data-pet-limit-note>${icon('paw', 15)} Your hands are full — 2 pets is the limit. You can still play with and treat everyone’s pets.</div>`;

    body.innerHTML = `
      <p class="pet-panel-sub">Messages you send and posts you like feed your <b>hungriest</b> pet. Friends can give one treat per pet each day. Pets never die — they just get sleepy.</p>
      <div class="pet-food-today">
        <span class="pet-food-today-label">Food earned today</span>
        <span class="pet-food-pill">${icon('chat', 13)} <b data-pet-food-messages>${esc(String(food.messages))} / ${esc(String(food.message_cap))}</b> messages</span>
        <span class="pet-food-pill">${icon('sparkles', 13)} <b data-pet-food-likes>${esc(String(food.likes))} / ${esc(String(food.like_cap))}</b> likes</span>
      </div>
      <div class="pet-cards">${cards || `<div class="pet-panel-empty">No pets here yet — adopt one below!</div>`}</div>
      ${adoptHtml}
      <p class="pet-panel-foot">${icon('info', 13)} Treats: one per friend per pet per local day. Playdates appear in the dock when both of you have a pet and are online.</p>`;
  }

  async function load() {
    if (ctl.closed) return;
    try {
      const { data, error } = await sb.rpc('get_pet_panel', { p_conversation: conv.id });
      if (ctl.closed) return;
      if (error || !data || data.ok === false) {
        ctl.panel = null;
        renderDock();
        paintPanel();
        return;
      }
      ctl.panel = data;
      renderDock();
      paintPanel();
    } catch (err) {
      console.warn('[pets] load failed', err);
    }
  }

  function openPanel() {
    if (ctl.closed || ctl.panelEl) return;
    showModal(
      `<div class="pet-panel" data-pet-panel>
        <div class="sheet-head"><span class="sheet-title">${icon('paw', 19)} Pets</span><button class="icon-btn sm" type="button" data-close aria-label="Close">${icon('x', 20)}</button></div>
        <div class="pet-panel-body" data-pet-panel-body><div class="pet-panel-loading">Loading your pets…</div></div>
      </div>`,
      {
        className: 'pet-modal',
        onMount: ({ el, close }) => {
          ctl.panelEl = el;
          ctl.panelClose = close;
          el.addEventListener('click', (e) => {
            if (!(e.target instanceof Element)) return;
            if (e.target.closest('[data-close]')) { close(null); return; }
            const adoptBtn = e.target.closest('[data-pet-adopt-kind]');
            if (adoptBtn) { adopt(adoptBtn.dataset.petAdoptKind); return; }
            const treatBtn = e.target.closest('[data-pet-treat]');
            if (treatBtn) { if (!treatBtn.disabled) treat(treatBtn.dataset.petTreat); return; }
            const playBtn = e.target.closest('[data-pet-play]');
            if (playBtn) { play(playBtn.dataset.petPlay); }
          });
          paintPanel();
          load();
        },
        onClose: () => {
          ctl.panelEl = null;
          ctl.panelClose = null;
        }
      }
    );
  }

  async function adopt(kind) {
    try {
      const { data, error } = await sb.rpc('adopt_pet', { p_kind: kind });
      if (error) throw error;
      if (!data || data.ok === false) {
        toast(data?.message || 'Could not adopt a pet right now.', 'error');
        return;
      }
      ctl.lastAction = { type: 'adopt', kind, ok: true, id: data.id };
      toast(data.message || 'You adopted a pet!', 'success', 2600);
      await load();
    } catch (err) {
      console.warn('[pets] adopt failed', err);
      toast(err?.message || 'Could not adopt a pet right now.', 'error');
    }
  }

  async function treat(petId) {
    try {
      const { data, error } = await sb.rpc('treat_pet', { p_pet: petId });
      if (error) throw error;
      if (!data || data.ok === false) {
        toast(data?.message || 'Could not give a treat right now.', 'error');
        await load();
        return;
      }
      ctl.treats += 1;
      ctl.lastAction = { type: 'treat', petId, ok: true };
      toast(data.message || 'Treat shared — +1 food!', 'success', 2200);
      floatPlusOne(petId);
      await load();
    } catch (err) {
      console.warn('[pets] treat failed', err);
      toast(err?.message || 'Could not give a treat right now.', 'error');
    }
  }

  function floatPlusOne(petId) {
    const host = ctl.panelEl?.querySelector(`.pet-card[data-pet-id="${cssEsc(petId)}"] .pet-card-art`) || dockEl.querySelector(`[data-pet-id="${cssEsc(petId)}"]`);
    if (!host) return;
    const span = document.createElement('span');
    span.className = 'pet-float';
    span.textContent = '+1';
    host.appendChild(span);
    later(() => span.remove(), 1100);
  }

  function play(petId) {
    ctl.plays += 1;
    ctl.lastAction = { type: 'play', petId };
    const card = ctl.panelEl?.querySelector(`.pet-card[data-pet-id="${cssEsc(petId)}"]`);
    const slot = dockEl.querySelector(`[data-pet-id="${cssEsc(petId)}"]`);
    for (const el of [card, slot]) {
      if (!el) continue;
      el.classList.add('is-playing');
      later(() => el.classList.remove('is-playing'), 950);
    }
  }

  function spawnPlaydateAnim() {
    const pets = ctl.panel?.pets || [];
    const anim = document.createElement('div');
    anim.className = 'chat-pet-playdate';
    anim.dataset.petPlaydateAnim = '';
    anim.setAttribute('role', 'status');
    anim.innerHTML = `<div class="playdate-bubble">🐾 Pet playdate!</div><div class="playdate-pets">${pets.slice(0, 4).map((pet) => `<span class="playdate-pet">${petSpriteHtml(pet, { size: 58 })}</span>`).join('')}</div><div class="playdate-hearts" aria-hidden="true">💜 ✨ 💜</div>`;
    pageEl.appendChild(anim);
    later(() => anim.remove(), 2400);
  }

  async function doPlaydate() {
    if (ctl.busyPlaydate) return;
    ctl.busyPlaydate = true;
    try {
      const { data, error } = await sb.rpc('pet_playdate', { p_conversation: conv.id });
      if (error) throw error;
      if (!data || data.ok === false) {
        toast(data?.message || 'Could not start a playdate right now.', 'error');
        await load();
        return;
      }
      ctl.playdates += 1;
      ctl.lastAction = { type: 'playdate', ok: true, messageId: data.message_id };
      toast(data.message || '🐾 Pet playdate!', 'success', 2200);
      spawnPlaydateAnim();
      try { await onPlaydate?.(data); } catch (err) { console.warn('[pets] playdate message refresh failed', err); }
      await load();
    } catch (err) {
      console.warn('[pets] playdate failed', err);
      toast(err?.message || 'Could not start a playdate right now.', 'error');
    } finally {
      ctl.busyPlaydate = false;
    }
  }

  dockEl.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const playBtn = e.target.closest('[data-pet-playdate]');
    if (playBtn) { if (!playBtn.disabled) doPlaydate(); return; }
    if (e.target.closest('[data-pet-open], [data-pet-adopt-chip], [data-pet-id]')) openPanel();
  });

  ctl.unsubs.push(
    on('rt:pets', () => { load(); }),
    on('rt:pet_treats', () => { load(); }),
    on('presence:changed', () => { if (!ctl.closed) renderDock(); })
  );

  ctl.snapshot = () => ({
    dock: !dockEl.hidden,
    panelOpen: !!ctl.panelEl,
    otherId,
    pets: (ctl.panel?.pets || []).map((p) => ({ id: p.id, owner_id: p.owner_id, kind: p.kind, stage: p.stage, stage_name: p.stage_name, mood: p.mood, food: p.food, treated_today: p.treated_today, can_treat: p.can_treat })),
    canAdopt: !!ctl.panel?.can_adopt,
    canPlaydate: playdateEligible(),
    foodToday: ctl.panel?.food_today || null,
    treats: ctl.treats,
    plays: ctl.plays,
    playdates: ctl.playdates,
    lastAction: ctl.lastAction
  });
  ctl.destroy = () => {
    if (ctl.closed) return;
    ctl.closed = true;
    ctl.unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
    ctl.timers.forEach((t) => clearTimeout(t));
    ctl.timers.clear();
    try { ctl.panelClose?.(null); } catch { /* ignore */ }
    for (const el of [...pageEl.querySelectorAll('[data-pet-playdate-anim]')]) el.remove();
    dockEl.remove();
    if (active === ctl) active = null;
  };
  ctl.refresh = load;

  active = ctl;
  load();
  return ctl;

  function makeNoop() {
    return {
      closed: true,
      snapshot: () => ({ dock: false, panelOpen: false, otherId: null, pets: [], canAdopt: false, canPlaydate: false, foodToday: null, treats: 0, plays: 0, playdates: 0, lastAction: null }),
      destroy() {},
      refresh() {}
    };
  }
}

function cssEsc(s) {
  return String(s).replace(/["\\]/g, '\\$&');
}
