/*
 * NEAN — interface details (Phase 4, the "micro" effect group).
 *
 * Small motion on real controls only:
 *   - search bars widen when focused (Explore + New chat)
 *   - sheets / modals / menus spring open (CSS)
 *   - settings icons rotate slightly on row hover (CSS)
 *   - three tiny butterflies flap while someone is typing
 *   - an envelope opens over the bell when a notification arrives
 *   - chat bubbles slide up when they are new
 *   - the Save bookmark flips, the Follow button bounces
 *   - story viewer draws a circular progress ring around the author avatar
 *
 * Everything is visual only: no markup moves, nothing blocks a click, and the
 * whole group can be switched off in Settings → Effects → Interface details.
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';

let inited = false;
let envLayer = null;

function microOn() {
  if (prefersReducedMotion()) return false;
  return fxEnabled(getPrefs(), 'micro');
}

function ensureEnvLayer() {
  if (envLayer && envLayer.isConnected) return envLayer;
  envLayer = document.createElement('div');
  envLayer.className = 'fx-envelope-layer';
  envLayer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(envLayer);
  return envLayer;
}

/* ------------------------------------------------------------------ */
/* Envelope that opens over the notification bell                      */
/* ------------------------------------------------------------------ */
function envelopeSvg() {
  return `<svg class="fx-env-svg" viewBox="0 0 16 12" width="46" height="34" shape-rendering="crispEdges" aria-hidden="true">
    <rect x="1" y="2" width="14" height="9" fill="#F6EBDD" stroke="#3B2418" stroke-width="1" />
    <rect class="fx-env-letter" x="4" y="3" width="8" height="6" fill="#B58AD9" stroke="#4B2067" stroke-width="0.7" />
    <g class="fx-env-flap"><path d="M1 2 L8 7 L15 2" fill="#E8D6C0" stroke="#3B2418" stroke-width="1" /></g>
  </svg>`;
}

/** Compact open/closed envelope used on unread Activity rows. */
export function envelopeBadgeHtml() {
  return `<span class="notif-env" aria-hidden="true">
    <svg viewBox="0 0 16 12" width="23" height="18" shape-rendering="crispEdges">
      <rect class="ne-body" x="1" y="2" width="14" height="9" />
      <rect class="ne-letter" x="4" y="3" width="8" height="6" />
      <path class="ne-flap" d="M1 2 L8 7 L15 2" />
    </svg>
  </span>`;
}

/**
 * Play the "envelope opens" beat on whichever bell is visible (sidebar on
 * desktop, topbar on phones) and ring it. Returns false when micro effects are
 * off or there is no bell on screen.
 */
export function triggerEnvelope() {
  if (!microOn() || document.hidden) return false;
  const bells = [...document.querySelectorAll('.topbar a[href="#/notifications"], .sidebar a[data-nav="notifications"]')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.offsetParent !== null;
    });
  if (!bells.length) return false;
  const bell = bells[0];
  const iconEl = bell.querySelector('.ic') || bell;
  const r = iconEl.getBoundingClientRect();
  const layer = ensureEnvLayer();

  bell.classList.remove('fx-bell-ring');
  void bell.offsetWidth;
  bell.classList.add('fx-bell-ring');
  setTimeout(() => bell.classList.remove('fx-bell-ring'), 1600);

  const wrap = document.createElement('span');
  wrap.className = 'fx-envelope';
  wrap.innerHTML = `<span class="fx-env-art">${envelopeSvg()}</span>`;
  wrap.style.left = `${r.left + r.width / 2}px`;
  wrap.style.top = `${r.top + r.height / 2}px`;
  layer.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('is-open'));
  setTimeout(() => wrap.classList.add('is-out'), 1450);
  setTimeout(() => wrap.remove(), 1900);
  return true;
}

/* ------------------------------------------------------------------ */
/* Bookmark flip + follow bounce                                       */
/* ------------------------------------------------------------------ */
export function flipSaveButton(btn) {
  if (!btn || !microOn()) return false;
  btn.classList.remove('fx-flip');
  void btn.offsetWidth;
  btn.classList.add('fx-flip');
  setTimeout(() => btn.classList.remove('fx-flip'), 650);
  return true;
}

export function bounceFollowButton(btn) {
  if (!btn || !microOn()) return false;
  btn.classList.remove('fx-bounce');
  void btn.offsetWidth;
  btn.classList.add('fx-bounce');
  setTimeout(() => btn.classList.remove('fx-bounce'), 720);
  return true;
}

/* ------------------------------------------------------------------ */
/* Search bars that widen on focus                                     */
/* ------------------------------------------------------------------ */
function setExpanded(input, on) {
  const box = input?.closest?.('.explore-search, .new-chat-search');
  if (box) box.classList.toggle('is-expanded', Boolean(on) && microOn());
}

function onFocusIn(e) {
  const el = e.target;
  if (el instanceof Element && el.matches('[data-explore-search], [data-people-search]')) setExpanded(el, true);
}

function onFocusOut(e) {
  const el = e.target;
  if (el instanceof Element && el.matches('[data-explore-search], [data-people-search]')) setExpanded(el, false);
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */
export function initMicroFx() {
  if (inited || typeof document === 'undefined') return;
  inited = true;
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  window.addEventListener('nean:prefs', () => {
    if (microOn()) return;
    document.querySelectorAll('.explore-search.is-expanded, .new-chat-search.is-expanded')
      .forEach((el) => el.classList.remove('is-expanded'));
    if (envLayer) { envLayer.remove(); envLayer = null; }
  });
  // An envelope belongs to the bell on the page where the notification arrived;
  // drop it when moving to a view where that bell is hidden (e.g. a chat).
  window.addEventListener('nean:route', () => {
    if (envLayer) envLayer.innerHTML = '';
    document.querySelectorAll('.fx-bell-ring').forEach((el) => el.classList.remove('fx-bell-ring'));
  });
}

/** Called by app.js when the signed-in shell opens/closes. */
export function setMicroLive(on) {
  if (!on) {
    document.querySelectorAll('.explore-search.is-expanded, .new-chat-search.is-expanded')
      .forEach((el) => el.classList.remove('is-expanded'));
    document.querySelectorAll('.fx-bell-ring, .fx-flip, .fx-bounce')
      .forEach((el) => el.classList.remove('fx-bell-ring', 'fx-flip', 'fx-bounce'));
    if (envLayer) { envLayer.remove(); envLayer = null; }
  }
}
