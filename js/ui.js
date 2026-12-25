import { icon, butterfly } from './icons.js';
import { esc, pickInitials, profileName, profileHandle } from './utils.js';
import { avatarSrc, gradientFor } from './media.js';

/* ------------------------------------------------------------------ */
/* Avatars                                                             */
/* ------------------------------------------------------------------ */
export function avatarHtml(profile, size = 40, opts = {}) {
  const src = avatarSrc(profile);
  const name = profile ? profile.display_name || profile.username || '?' : '?';
  const bg = src ? '' : `background:${gradientFor((profile && (profile.username || profile.id)) || name)};`;
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px;${bg}`;
  const inner = src
    ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" />`
    : `<span>${esc(pickInitials(name))}</span>`;
  return `<span class="avatar ${opts.cls || ''}" style="${style}" aria-hidden="true">${inner}</span>`;
}

export function demoBadge(text = 'Demo') {
  return `<span class="badge-demo" title="Sample content — safe to remove in Settings">${esc(text)}</span>`;
}

export function emptyState(iconName, title, text = '', actionHtml = '') {
  return `<div class="empty">
    <div class="empty-ic">${icon(iconName, 34)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${actionHtml ? `<div class="empty-action">${actionHtml}</div>` : ''}
  </div>`;
}

export function spinner(label = '') {
  return `<span class="spinner-wrap"><span class="spinner" aria-hidden="true"></span>${label ? `<span>${esc(label)}</span>` : ''}</span>`;
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */
export function toast(message, type = 'info', ms = 3200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const ic = type === 'success' ? icon('checkCircle', 18) : type === 'demo' ? butterfly(18) : type === 'error' ? icon('info', 18) : icon('sparkles', 18);
  el.innerHTML = `<span class="toast-ic">${ic}</span><span class="toast-msg">${esc(message)}</span>`;
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const remove = () => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  };
  const timer = setTimeout(remove, ms);
  el.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
}

/* ------------------------------------------------------------------ */
/* Modals, sheets, dialogs                                             */
/* ------------------------------------------------------------------ */
const layerStack = [];

function syncBodyLock() {
  document.body.classList.toggle('no-scroll', layerStack.length > 0);
}

function openLayer(kind, html, opts = {}) {
  const overlay = document.createElement('div');
  overlay.className = kind === 'sheet' ? 'overlay sheet-overlay' : 'overlay';
  const panelClass = kind === 'sheet' ? 'sheet' : 'modal';
  overlay.innerHTML = `<div class="${panelClass} ${opts.className || ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  const panel = overlay.firstElementChild;
  let closed = false;
  const entry = { close: null, overlay, panel };
  const onKey = (e) => {
    if (e.key === 'Escape' && layerStack[layerStack.length - 1] === entry) {
      e.stopPropagation();
      close(null);
    }
  };
  function close(result) {
    if (closed) return;
    closed = true;
    overlay.classList.remove('open');
    const idx = layerStack.indexOf(entry);
    if (idx >= 0) layerStack.splice(idx, 1);
    syncBodyLock();
    document.removeEventListener('keydown', onKey);
    setTimeout(() => overlay.remove(), 220);
    if (opts.onClose) opts.onClose(result);
  }
  entry.close = close;
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay && !opts.persistent) close(null);
  });
  document.addEventListener('keydown', onKey);
  layerStack.push(entry);
  syncBodyLock();
  document.getElementById('layers').appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('open'));
  if (opts.onMount) opts.onMount({ el: panel, overlay, close });
  return { el: panel, overlay, close };
}

export function showModal(html, opts = {}) {
  return openLayer('modal', html, opts);
}

export function showSheet(html, opts = {}) {
  return openLayer('sheet', html, opts);
}

export function closeAllLayers() {
  [...layerStack].forEach((entry) => entry.close(null));
}

export function hasOpenLayer() {
  return layerStack.length > 0;
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', cancelText = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    showModal(
      `<div class="dialog-body">
        <h3 class="dialog-title">${esc(title)}</h3>
        ${message ? `<p class="dialog-text">${esc(message)}</p>` : ''}
        <div class="dialog-actions">
          <button class="btn btn-ghost" data-act="cancel" type="button">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok" type="button">${esc(confirmText)}</button>
        </div>
      </div>`,
      {
        className: 'modal-sm',
        onClose: () => resolve(result),
        onMount: ({ el, close }) => {
          el.querySelector('[data-act="cancel"]').onclick = () => close();
          el.querySelector('[data-act="ok"]').onclick = () => {
            result = true;
            close();
          };
          setTimeout(() => el.querySelector('[data-act="ok"]')?.focus(), 60);
        }
      }
    );
  });
}

export function promptDialog({ title = '', label = '', value = '', placeholder = '', confirmText = 'Save', cancelText = 'Cancel', maxlength = 200, multiline = false, hint = '' } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const field = multiline
      ? `<textarea class="input" data-input rows="4" maxlength="${maxlength}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input class="input" data-input type="text" maxlength="${maxlength}" placeholder="${esc(placeholder)}" value="${esc(value)}" />`;
    showModal(
      `<form class="dialog-body" novalidate>
        <h3 class="dialog-title">${esc(title)}</h3>
        ${label ? `<label class="field-label">${esc(label)}</label>` : ''}
        ${field}
        ${hint ? `<p class="field-hint">${esc(hint)}</p>` : ''}
        <div class="dialog-actions">
          <button class="btn btn-ghost" data-act="cancel" type="button">${esc(cancelText)}</button>
          <button class="btn btn-primary" data-act="ok" type="submit">${esc(confirmText)}</button>
        </div>
      </form>`,
      {
        className: 'modal-sm',
        onClose: () => resolve(result),
        onMount: ({ el, close }) => {
          const input = el.querySelector('[data-input]');
          const submit = () => {
            const v = input.value.trim();
            if (!v) {
              input.focus();
              return;
            }
            result = v;
            close();
          };
          el.addEventListener('submit', (e) => {
            e.preventDefault();
            submit();
          });
          el.querySelector('[data-act="cancel"]').onclick = () => close();
          setTimeout(() => {
            input.focus();
            if (!multiline) input.select();
          }, 80);
        }
      }
    );
  });
}

/* ------------------------------------------------------------------ */
/* Butterfly burst 🦋                                                   */
/* ------------------------------------------------------------------ */
const BURST_COLORS = ['#7c3aed', '#a855f7', '#ec4899', '#f59e0b', '#6366f1', '#db2777'];

export function butterflyBurst(x, y, { count = 9, big = false } = {}) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.createElement('div');
  layer.className = 'burst-layer';
  layer.style.left = `${x}px`;
  layer.style.top = `${y}px`;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.7;
    const dist = (big ? 110 : 64) + Math.random() * (big ? 110 : 56);
    const el = document.createElement('span');
    el.className = 'burst-bf';
    el.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    el.style.setProperty('--dy', `${Math.sin(angle) * dist - (big ? 30 : 46)}px`);
    el.style.setProperty('--rot', `${(Math.random() - 0.5) * 220}deg`);
    el.style.setProperty('--dur', `${700 + Math.random() * 420}ms`);
    el.style.setProperty('--delay', `${Math.random() * 70}ms`);
    el.style.setProperty('--sz', `${big ? 20 + Math.random() * 18 : 13 + Math.random() * 13}px`);
    el.style.color = BURST_COLORS[i % BURST_COLORS.length];
    el.innerHTML = butterfly(32);
    layer.appendChild(el);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 1300);
}

export function burstFromEl(el, opts = {}) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  butterflyBurst(r.left + r.width / 2, r.top + r.height / 2, opts);
}

/* ------------------------------------------------------------------ */
/* Lightbox                                                            */
/* ------------------------------------------------------------------ */
export function openLightbox(src, kind = 'image') {
  const overlay = document.createElement('div');
  overlay.className = 'lightbox';
  overlay.innerHTML = `
    <button class="icon-btn lightbox-close" type="button" aria-label="Close">${icon('x', 26)}</button>
    ${kind === 'video' ? `<video src="${esc(src)}" controls autoplay playsinline></video>` : `<img src="${esc(src)}" alt="" />`}`;
  const close = () => {
    overlay.classList.remove('open');
    setTimeout(() => overlay.remove(), 200);
  };
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('.lightbox-close')) close();
  });
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('transitionend', () => {
    if (!overlay.isConnected) document.removeEventListener('keydown', onKey);
  });
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('open'));
}

/* ------------------------------------------------------------------ */
/* Emoji picker                                                        */
/* ------------------------------------------------------------------ */
export const REACTION_EMOJIS = ['🦋', '❤️', '😂', '😮', '😢', '🔥', '👏'];

const EMOJI_GROUPS = [
  { id: 'smileys', label: '😊', emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😋', '😛', '😜', '🤪', '😝', '🤗', '🤭', '🤫', '🤔', '🤐', '😐', '😑', '😶', '😏', '😒', '🙄', '😬', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕', '🤢', '🥳', '🥺', '😢', '😭', '😤', '😠', '😡', '🤯', '😳', '🥵', '🥶', '😱', '🤪', '😵', '🤠', '🥸', '😎', '🤓', '🧐', '😕', '🙃', '🫠', '🫡', '🤗'] },
  { id: 'hearts', label: '❤️', emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💖', '💗', '💓', '💞', '💕', '💘', '💝', '💔', '❣️', '💟', '✨', '🌟', '⭐', '💫', '🔥', '💯', '🎉', '🎊', '🥳'] },
  { id: 'nature', label: '🦋', emojis: ['🦋', '🌸', '🌺', '🌻', '🌹', '🌷', '🌼', '💐', '🌿', '🍀', '🌱', '🌳', '🌲', '🌴', '🌵', '🍁', '🍂', '🌙', '🌛', '☀️', '🌈', '☁️', '⛅', '🌊', '🏔️', '🐝', '🐞', '🐢', '🐱', '🐶', '🦊', '🐰', '🐼', '🦄', '🐬', '🐳'] },
  { id: 'food', label: '🍕', emojis: ['☕', '🍵', '🧋', '🥤', '🍕', '🍔', '🍟', '🌮', '🍣', '🍜', '🍝', '🥗', '🍩', '🍪', '🎂', '🧁', '🍰', '🍫', '🍿', '🍓', '🍒', '🥑', '🍋', '🍉', '🥐', '🍞', '🥞', '🍳'] },
  { id: 'activity', label: '🎨', emojis: ['🎨', '🎬', '📷', '🎧', '🎵', '🎶', '🎤', '🎸', '🎹', '🥁', '🎮', '🕹️', '🏀', '⚽', '🎾', '🏓', '🏄', '🚴', '🧘', '🏔️', '🛹', '🎿', '🏆', '🥇', '🎯', '🎲'] },
  { id: 'travel', label: '✈️', emojis: ['✈️', '🚀', '🚗', '🚲', '🛵', '🚂', '⛵', '🏝️', '🏖️', '🏕️', '🗺️', '🧭', '🏠', '🏙️', '🌆', '🌃', '🌉', '🗽', '🎡', '🎢', '🚁', '🛸'] },
  { id: 'symbols', label: '💬', emojis: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '💪', '✌️', '🤞', '👋', '🫶', '👀', '💬', '💭', '✅', '❌', '❓', '❗', '💤', '💢', '💥', '💫', '🕊️', '🦋'] }
];

let openPickerClose = null;

export function closeEmojiPicker() {
  if (openPickerClose) {
    openPickerClose();
    openPickerClose = null;
  }
}

/** Floating emoji picker anchored above `anchorEl`. onPick(emoji) is called per click. */
export function openEmojiPicker(anchorEl, onPick) {
  if (openPickerClose) {
    const wasSame = openPickerClose.anchor === anchorEl;
    openPickerClose();
    if (wasSame) return;
  }
  const panel = document.createElement('div');
  panel.className = 'emoji-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Emoji picker');
  let active = 0;
  const render = () => {
    const group = EMOJI_GROUPS[active];
    panel.innerHTML = `
      <div class="emoji-grid">${group.emojis.map((e) => `<button type="button" class="emoji-btn" data-emoji="${e}" aria-label="${e}">${e}</button>`).join('')}</div>
      <div class="emoji-tabs">${EMOJI_GROUPS.map((g, i) => `<button type="button" class="emoji-tab ${i === active ? 'active' : ''}" data-tab="${i}" aria-label="Category ${i + 1}">${g.label}</button>`).join('')}</div>`;
  };
  render();
  document.getElementById('layers').appendChild(panel);

  const position = () => {
    const r = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw < 640) {
      panel.style.left = '8px';
      panel.style.right = '8px';
      panel.style.bottom = `${Math.max(8, vh - r.top + 8)}px`;
      panel.style.top = 'auto';
    } else {
      const w = 336;
      const h = panel.offsetHeight || 320;
      let left = Math.min(Math.max(8, r.left - w / 2), vw - w - 8);
      let top = r.top - h - 10;
      if (top < 8) top = Math.min(vh - h - 8, r.bottom + 10);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    }
  };
  position();

  const onDown = (e) => {
    if (!panel.contains(e.target) && !anchorEl.contains(e.target)) close();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey);
    panel.remove();
    if (openPickerClose && openPickerClose.anchor === anchorEl) openPickerClose = null;
  }
  close.anchor = anchorEl;
  openPickerClose = close;
  setTimeout(() => {
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
  }, 0);

  panel.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      active = Number(tab.dataset.tab);
      render();
      return;
    }
    const btn = e.target.closest('[data-emoji]');
    if (btn) {
      onPick(btn.dataset.emoji);
    }
  });
}

/* ------------------------------------------------------------------ */
/* Conversation display helpers (DMs + groups)                         */
/* ------------------------------------------------------------------ */
export function otherMember(conv, meId) {
  const m = (conv?.members || []).find((x) => x.user_id !== meId);
  return m ? m.profile || null : null;
}

export function conversationDisplay(conv, meId) {
  const members = conv?.members || [];
  if (conv?.kind === 'group') {
    const count = members.length;
    return { isGroup: true, title: conv.title || 'Group chat', handle: `${count} ${count === 1 ? 'member' : 'members'}`, other: null };
  }
  const other = otherMember(conv, meId);
  return {
    isGroup: false,
    title: other ? profileName(other) : 'Unavailable user',
    handle: other ? profileHandle(other) : '',
    other
  };
}

export function conversationAvatarHtml(conv, meId, size = 52, opts = {}) {
  const d = conversationDisplay(conv, meId);
  if (d.isGroup) {
    return `<span class="chat-group-avatar" style="width:${size}px;height:${size}px" aria-hidden="true">${icon('users', Math.round(size * 0.46))}</span>`;
  }
  const online = d.other && opts.online && opts.online.has(d.other.id);
  const presence = opts.showPresence ? `<span class="presence ${online ? '' : 'off'}"></span>` : '';
  return `<span class="chat-avatar">${avatarHtml(d.other, size)}${presence}</span>`;
}

export function presenceDot(profile, onlineSet) {
  const online = profile && onlineSet && onlineSet.has(profile.id);
  return `<span class="presence ${online ? '' : 'off'}" title="${online ? 'Online' : 'Offline'}"></span>`;
}
