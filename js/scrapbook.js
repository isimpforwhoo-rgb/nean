/*
 * NEAN — Phase 4 scrapbooks: one shared page per group chat.
 *
 * Photos flow in a grid as the base; preset stickers and freehand doodles sit
 * on top, draggable (x / y saved) and peelable (drag off the page or the ×
 * button). Anyone in the group adds; you can move / peel only your own items,
 * group admins can peel anyone's. Photos and doodles are uploaded to the
 * existing private `chat-media` bucket under the group's folder; pass6.sql
 * stores the metadata and enforces the rules with RLS.
 */
import { on } from './state.js';
import { icon } from './icons.js';
import { esc, uid, clamp, fmtBytes, normalizeMime, extFor } from './utils.js';
import { toast, showModal } from './ui.js';
import { uploadToBucket, removeFromBucket, warmSigned, cachedSigned, chatMediaSrc, LIMITS } from './media.js';

export const SCRAPBOOK_STICKERS = [
  { key: 'heart', glyph: '❤️', label: 'Heart' },
  { key: 'star', glyph: '⭐', label: 'Star' },
  { key: 'flower', glyph: '🌸', label: 'Flower' },
  { key: 'butterfly', glyph: '🦋', label: 'Butterfly' },
  { key: 'paw', glyph: '🐾', label: 'Paw print' },
  { key: 'moon', glyph: '🌙', label: 'Moon' },
  { key: 'mushroom', glyph: '🍄', label: 'Mushroom' },
  { key: 'rainbow', glyph: '🌈', label: 'Rainbow' }
];
export const DOODLE_COLORS = ['#4B2067', '#B58AD9', '#C49A6C', '#E89BB5', '#7C9A6D'];

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
const STICKER_GLYPH = Object.fromEntries(SCRAPBOOK_STICKERS.map((s) => [s.key, s.glyph]));

let active = null;

/** Debug snapshot of the open scrapbook (or null). */
export function scrapbookSnapshot() {
  return active ? active.snapshot() : null;
}

export function stickerGlyph(key) {
  return STICKER_GLYPH[key] || '✨';
}

function clampPct(n) {
  return Math.round(clamp(Number(n) || 0, 2, 98) * 10) / 10;
}

export function openScrapbook({ conversation, me, sb }) {
  if (!sb || !me || !conversation || conversation.kind !== 'group') {
    toast('Scrapbooks live in group chats.', 'info', 2400);
    return null;
  }
  const convId = conversation.id;
  const members = conversation.members || [];
  const myRole = (members.find((m) => m.user_id === me.id) || {}).role || 'member';
  const isAdmin = myRole === 'admin';

  const ctl = {
    closed: false,
    el: null,
    closeFn: null,
    items: [],
    loading: true,
    saving: false,
    doodleOpen: false,
    lastAction: null,
    unsubs: [],
    timers: new Set()
  };

  const canEdit = (item) => !!item && (item.author_id === me.id || isAdmin);

  function later(fn, ms) {
    const t = setTimeout(() => { ctl.timers.delete(t); try { fn(); } catch { /* ignore */ } }, ms);
    ctl.timers.add(t);
    return t;
  }

  function q(sel) { return ctl.el ? ctl.el.querySelector(sel) : null; }
  function mediaSrc(item) {
    if (!item?.media_path) return '';
    return cachedSigned('chat-media', item.media_path) || chatMediaSrc({ media_path: item.media_path });
  }
  function decoStyle(item) {
    const x = Number.isFinite(Number(item.x)) ? Number(item.x) : 50;
    const y = Number.isFinite(Number(item.y)) ? Number(item.y) : 50;
    const rot = Number.isFinite(Number(item.rotation)) ? Number(item.rotation) : 0;
    const scale = Number.isFinite(Number(item.size)) ? Number(item.size) : 1;
    return `left:${x}%;top:${y}%;transform:translate(-50%,-50%) rotate(${rot}deg) scale(${scale})`;
  }

  const html = `<div class="sb-modal" data-scrapbook data-conversation-id="${esc(convId)}">
    <div class="sheet-head sb-head">
      <span class="sheet-title">${icon('book', 19)} Scrapbook <small>${esc(conversation.title || 'Group chat')}</small></span>
      <button class="icon-btn sm" type="button" data-sb-close aria-label="Close scrapbook">${icon('x', 20)}</button>
    </div>
    <div class="sb-toolbar">
      <button class="btn btn-primary btn-sm" type="button" data-sb-add-photo>${icon('camera', 15)} Add photo</button>
      <button class="btn btn-soft btn-sm" type="button" data-sb-doodle-open>${icon('palette', 15)} Draw a doodle</button>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-sb-photo-input hidden />
      <span class="sb-hint">Drag a sticker or doodle to move it · drag it off the page or tap × to peel it off</span>
    </div>
    <div class="sb-sticker-tray" data-sb-stickers aria-label="Stickers">
      ${SCRAPBOOK_STICKERS.map((s) => `<button class="sb-sticker-btn" type="button" data-sb-sticker="${esc(s.key)}" title="Add ${esc(s.label)}" aria-label="Add ${esc(s.label)} sticker"><span aria-hidden="true">${s.glyph}</span></button>`).join('')}
    </div>
    <div class="sb-stage" data-sb-stage>
      <div class="sb-photo-grid" data-sb-photo-grid></div>
      <div class="sb-layer" data-sb-layer></div>
      <div class="sb-empty" data-sb-empty>
        <div class="sb-empty-art" aria-hidden="true">📖✨</div>
        <b>No memories on this page yet</b>
        <span>Add a photo, pick a sticker or draw a doodle for your group.</span>
      </div>
    </div>
    <div class="sb-doodle" data-sb-doodle hidden>
      <div class="sb-doodle-head">
        <b>${icon('palette', 15)} Doodle</b>
        <div class="sb-doodle-colors" data-sb-colors>
          ${DOODLE_COLORS.map((c, i) => `<button class="sb-color-btn${i === 0 ? ' is-active' : ''}" type="button" data-sb-color="${c}" style="background:${c}" aria-label="Colour ${i + 1}" aria-pressed="${i === 0 ? 'true' : 'false'}"></button>`).join('')}
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-sb-clear>Clear</button>
      </div>
      <canvas width="240" height="180" data-sb-canvas aria-label="Doodle canvas"></canvas>
      <div class="sb-doodle-foot">
        <span class="sb-doodle-error" data-sb-doodle-error role="alert"></span>
        <div class="row" style="gap:8px;margin-left:auto">
          <button class="btn btn-ghost btn-sm" type="button" data-sb-doodle-cancel>Cancel</button>
          <button class="btn btn-primary btn-sm" type="button" data-sb-doodle-save>${icon('check', 15)} Add to page</button>
        </div>
      </div>
    </div>
  </div>`;

  function renderPhotos() {
    const grid = q('[data-sb-photo-grid]');
    if (!grid) return;
    const photos = ctl.items.filter((i) => i.kind === 'photo').sort((a, b) => (Number(a.position) - Number(b.position)) || String(a.created_at).localeCompare(String(b.created_at)));
    grid.innerHTML = photos.map((item) => {
      const src = mediaSrc(item);
      return `<figure class="sb-photo" data-sb-photo="${esc(item.id)}">
        ${src ? `<img src="${esc(src)}" alt="Scrapbook photo" loading="lazy" decoding="async" draggable="false" />` : `<span class="sb-photo-missing">${icon('image', 24)}</span>`}
        ${canEdit(item) ? `<button class="sb-peel-btn" type="button" data-sb-peel="${esc(item.id)}" aria-label="Peel photo" title="Peel off">${icon('x', 13)}</button>` : ''}
      </figure>`;
    }).join('');
  }

  function renderLayer() {
    const layer = q('[data-sb-layer]');
    if (!layer) return;
    const decos = ctl.items.filter((i) => i.kind === 'sticker' || i.kind === 'doodle');
    layer.innerHTML = decos.map((item) => {
      const editable = canEdit(item);
      const inner = item.kind === 'sticker'
        ? `<span class="sb-sticker-art" aria-hidden="true">${stickerGlyph(item.sticker_key)}</span>`
        : `<img class="sb-doodle-img" src="${esc(mediaSrc(item))}" alt="Doodle" draggable="false" />`;
      return `<div class="sb-deco sb-deco-${esc(item.kind)}" data-sb-item="${esc(item.id)}" data-sb-kind="${esc(item.kind)}"${item.kind === 'sticker' ? ` data-sticker="${esc(item.sticker_key || '')}"` : ''} style="${decoStyle(item)}" tabindex="${editable ? '0' : '-1'}"${editable ? '' : ' data-locked="1"'}>
        ${inner}
        ${editable ? `<button class="sb-peel-btn" type="button" data-sb-peel="${esc(item.id)}" aria-label="Peel ${esc(item.kind)}" title="Peel off">${icon('x', 13)}</button>` : ''}
      </div>`;
    }).join('');
  }

  function renderAll() {
    if (ctl.closed || !ctl.el) return;
    renderPhotos();
    renderLayer();
    const empty = q('[data-sb-empty]');
    if (empty) empty.hidden = ctl.items.length > 0;
  }

  async function load() {
    if (ctl.closed) return;
    try {
      const { data, error } = await sb.from('scrapbook_items').select('*').eq('conversation_id', convId).order('created_at', { ascending: true }).order('id', { ascending: true });
      if (error) throw error;
      if (ctl.closed) return;
      ctl.items = Array.isArray(data) ? data : [];
      ctl.loading = false;
      await warmSigned('chat-media', ctl.items.filter((i) => i.media_path).map((i) => i.media_path));
      if (ctl.closed) return;
      renderAll();
    } catch (err) {
      console.warn('[scrapbook] load failed', err);
      ctl.loading = false;
      toast('Could not load this scrapbook. Try again.', 'error');
      renderAll();
    }
  }

  /* ---------------- adding things ---------------- */
  async function addSticker(key) {
    if (ctl.saving) return;
    ctl.saving = true;
    try {
      const n = ctl.items.length;
      const id = uid();
      const x = clampPct(38 + ((n * 11) % 24));
      const y = clampPct(36 + ((n * 17) % 28));
      const rotation = (n % 3 - 1) * 5;
      const row = {
        id, conversation_id: convId, author_id: me.id, kind: 'sticker',
        sticker_key: key, x, y, rotation, size: 1, position: n
      };
      const { error } = await sb.from('scrapbook_items').insert(row);
      if (error) throw error;
      ctl.lastAction = { type: 'add-sticker', key, id };
      await load();
    } catch (err) {
      console.warn('[scrapbook] add sticker failed', err);
      toast(err?.message || 'Could not add that sticker.', 'error');
    } finally {
      ctl.saving = false;
    }
  }

  async function addPhoto(file) {
    if (!file || ctl.saving) return;
    const mime = normalizeMime(file.type);
    const ext = extFor(file);
    if (!mime.startsWith('image/') && !IMAGE_EXTS.includes(ext)) {
      toast('Scrapbook photos can be JPG, PNG, WebP or GIF.', 'error', 3200);
      return;
    }
    if (file.size > LIMITS.imageChat) {
      toast(`That photo is ${fmtBytes(file.size)} — scrapbook photos need to be under ${fmtBytes(LIMITS.imageChat)}.`, 'error', 4200);
      return;
    }
    ctl.saving = true;
    const path = `${convId}/${me.id}/sb-${uid()}.${ext || 'jpg'}`;
    try {
      await uploadToBucket('chat-media', path, file);
      const id = uid();
      const { error } = await sb.from('scrapbook_items').insert({
        id, conversation_id: convId, author_id: me.id, kind: 'photo',
        media_path: path, position: ctl.items.length
      });
      if (error) throw error;
      ctl.lastAction = { type: 'add-photo', id, path };
      await load();
      toast('Photo added to the scrapbook', 'success', 1800);
    } catch (err) {
      console.warn('[scrapbook] add photo failed', err);
      removeFromBucket('chat-media', [path]);
      toast(err?.message || 'Could not add that photo.', 'error');
    } finally {
      ctl.saving = false;
    }
  }

  async function peel(id, viaDrag = false) {
    const item = ctl.items.find((i) => i.id === id);
    if (!item) return;
    if (!canEdit(item)) {
      toast('You can only peel your own items.', 'error', 2600);
      return;
    }
    try {
      const { error } = await sb.from('scrapbook_items').delete().eq('id', id);
      if (error) throw error;
      if (ctl.closed) return;
      ctl.items = ctl.items.filter((i) => i.id !== id);
      ctl.lastAction = { type: 'peel', id, viaDrag };
      renderAll();
      if (item.media_path) removeFromBucket('chat-media', [item.media_path]);
      toast('Peeled off the page.', 'info', 1600);
    } catch (err) {
      console.warn('[scrapbook] peel failed', err);
      toast(err?.message || 'Could not peel that off. Try again.', 'error');
      await load();
    }
  }

  /* ---------------- dragging / peeling by drag ---------------- */
  function onPointerDown(e) {
    if (ctl.closed || !(e.target instanceof Element)) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest('[data-sb-peel]')) return;
    const deco = e.target.closest('[data-sb-item]');
    if (!deco || !deco.closest('[data-sb-layer]')) return;
    const item = ctl.items.find((i) => i.id === deco.dataset.sbItem);
    if (!item || !canEdit(item)) return;
    const stage = q('[data-sb-stage]');
    if (!stage) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { x: Number(item.x) || 0, y: Number(item.y) || 0 };
    let last = { x: startX, y: startY };
    let moved = false;
    deco.classList.add('is-dragging');
    deco.setPointerCapture?.(e.pointerId);

    const onMove = (ev) => {
      if (ev.pointerId !== undefined && e.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      last = { x: ev.clientX, y: ev.clientY };
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = orig.x + (dx / rect.width) * 100;
      const ny = orig.y + (dy / rect.height) * 100;
      deco.style.left = nx + '%';
      deco.style.top = ny + '%';
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      deco.classList.remove('is-dragging');
    };
    const onUp = async (ev) => {
      if (ev.pointerId !== undefined && e.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      cleanup();
      const rect = stage.getBoundingClientRect();
      const px = ev.clientX != null ? ev.clientX : last.x;
      const py = ev.clientY != null ? ev.clientY : last.y;
      const outside = px < rect.left || px > rect.right || py < rect.top || py > rect.bottom;
      if (outside) {
        deco.style.left = orig.x + '%';
        deco.style.top = orig.y + '%';
        await peel(item.id, true);
        return;
      }
      if (!moved) return;
      const nx = clampPct(orig.x + ((px - startX) / rect.width) * 100);
      const ny = clampPct(orig.y + ((py - startY) / rect.height) * 100);
      ctl.lastAction = { type: 'move', id: item.id, x: nx, y: ny };
      try {
        const { error } = await sb.from('scrapbook_items').update({ x: nx, y: ny }).eq('id', item.id);
        if (error) throw error;
        item.x = nx;
        item.y = ny;
        deco.style.left = nx + '%';
        deco.style.top = ny + '%';
        renderLayer();
      } catch (err) {
        console.warn('[scrapbook] move failed', err);
        toast('Could not move that — try again.', 'error');
        await load();
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /* ---------------- doodle editor ---------------- */
  let canvas = null;
  let ctx = null;
  let drawingDoodle = false;
  let doodleDrawn = false;
  let doodleColor = DOODLE_COLORS[0];
  let lastDot = null;

  function setupCanvas() {
    canvas = q('[data-sb-canvas]');
    ctx = canvas ? canvas.getContext('2d') : null;
    if (!canvas || !ctx) return;
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      const sx = canvas.width / (r.width || 1);
      const sy = canvas.height / (r.height || 1);
      return { x: (e.clientX - r.left) * sx, y: (e.clientY - r.top) * sy };
    };
    const dot = (x, y) => {
      ctx.fillStyle = doodleColor;
      ctx.fillRect(Math.round(x / 4) * 4 - 2, Math.round(y / 4) * 4 - 2, 4, 4);
    };
    const strokeTo = (p) => {
      ctx.fillStyle = doodleColor;
      if (!lastDot) { dot(p.x, p.y); lastDot = p; return; }
      const steps = Math.max(1, Math.ceil(Math.hypot(p.x - lastDot.x, p.y - lastDot.y) / 2));
      for (let i = 1; i <= steps; i++) {
        dot(lastDot.x + ((p.x - lastDot.x) * i) / steps, lastDot.y + ((p.y - lastDot.y) * i) / steps);
      }
      lastDot = p;
    };
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      drawingDoodle = true;
      doodleDrawn = true;
      lastDot = null;
      const err = q('[data-sb-doodle-error]');
      if (err) err.textContent = '';
      try { canvas.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
      strokeTo(pos(e));
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawingDoodle) return;
      e.preventDefault();
      strokeTo(pos(e));
    });
    const end = () => { drawingDoodle = false; lastDot = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => { if (!drawingDoodle) lastDot = null; });
  }

  function resetDoodle() {
    if (!canvas || !ctx) setupCanvas();
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    doodleDrawn = false;
    drawingDoodle = false;
    lastDot = null;
    doodleColor = DOODLE_COLORS[0];
    const err = q('[data-sb-doodle-error]');
    if (err) err.textContent = '';
    if (ctl.el) {
      ctl.el.querySelectorAll('[data-sb-color]').forEach((b, i) => {
        b.classList.toggle('is-active', i === 0);
        b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
      });
    }
  }

  function openDoodle() {
    const box = q('[data-sb-doodle]');
    if (!box) return;
    box.hidden = false;
    ctl.doodleOpen = true;
    resetDoodle();
    try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* ignore */ }
  }

  function closeDoodle() {
    const box = q('[data-sb-doodle]');
    if (box) box.hidden = true;
    ctl.doodleOpen = false;
    drawingDoodle = false;
    lastDot = null;
  }

  function saveDoodle() {
    const err = q('[data-sb-doodle-error]');
    if (!canvas) setupCanvas();
    if (!canvas) return;
    if (!doodleDrawn) {
      if (err) err.textContent = 'Draw something first — pick a colour and scribble on the canvas.';
      return;
    }
    if (err) err.textContent = '';
    if (ctl.saving) return;
    ctl.saving = true;
    canvas.toBlob(async (blob) => {
      if (!blob) {
        ctl.saving = false;
        if (err) err.textContent = 'Could not save your doodle. Try again.';
        return;
      }
      const path = `${convId}/${me.id}/sb-${uid()}.png`;
      try {
        await uploadToBucket('chat-media', path, blob);
        const n = ctl.items.length;
        const id = uid();
        const x = clampPct(40 + ((n * 13) % 20));
        const y = clampPct(42 + ((n * 7) % 16));
        const { error } = await sb.from('scrapbook_items').insert({
          id, conversation_id: convId, author_id: me.id, kind: 'doodle',
          media_path: path, x, y, rotation: 0, size: 1, position: n
        });
        if (error) throw error;
        ctl.lastAction = { type: 'add-doodle', id, path };
        ctl.saving = false;
        closeDoodle();
        await load();
        toast('Doodle added to the scrapbook', 'success', 1800);
      } catch (e) {
        console.warn('[scrapbook] doodle save failed', e);
        ctl.saving = false;
        removeFromBucket('chat-media', [path]);
        if (err) err.textContent = e?.message || 'Could not save your doodle. Try again.';
      }
    }, 'image/png');
  }

  /* ---------------- events ---------------- */
  function bind() {
    const el = ctl.el;
    el.addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('[data-sb-close]')) { ctl.closeFn?.(null); return; }
      const peelBtn = e.target.closest('[data-sb-peel]');
      if (peelBtn) { e.preventDefault(); e.stopPropagation(); peel(peelBtn.dataset.sbPeel); return; }
      const sticker = e.target.closest('[data-sb-sticker]');
      if (sticker) { addSticker(sticker.dataset.sbSticker); return; }
      if (e.target.closest('[data-sb-add-photo]')) { q('[data-sb-photo-input]')?.click(); return; }
      if (e.target.closest('[data-sb-doodle-open]')) { if (ctl.doodleOpen) closeDoodle(); else openDoodle(); return; }
      if (e.target.closest('[data-sb-doodle-cancel]')) { closeDoodle(); return; }
      if (e.target.closest('[data-sb-doodle-save]')) { saveDoodle(); return; }
      if (e.target.closest('[data-sb-clear]')) { resetDoodle(); return; }
      const colorBtn = e.target.closest('[data-sb-color]');
      if (colorBtn) {
        doodleColor = colorBtn.dataset.sbColor;
        el.querySelectorAll('[data-sb-color]').forEach((b) => {
          const onNow = b === colorBtn;
          b.classList.toggle('is-active', onNow);
          b.setAttribute('aria-pressed', onNow ? 'true' : 'false');
        });
      }
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const deco = e.target instanceof Element ? e.target.closest('[data-sb-item]') : null;
      if (deco && canEdit(ctl.items.find((i) => i.id === deco.dataset.sbItem))) {
        e.preventDefault();
        peel(deco.dataset.sbItem);
      }
    });
    const input = q('[data-sb-photo-input]');
    input?.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try { await addPhoto(file); } finally { input.value = ''; }
    });
    const layer = q('[data-sb-layer]');
    layer?.addEventListener('pointerdown', onPointerDown);
    setupCanvas();
  }

  const sheet = showModal(html, {
    className: 'scrapbook-modal',
    onMount: ({ el, close }) => {
      ctl.el = el;
      ctl.closeFn = close;
      bind();
      load();
    },
    onClose: () => {
      cleanup();
    }
  });
  void sheet;

  ctl.unsubs.push(on('rt:scrapbook_items', (p) => {
    if (ctl.closed) return;
    const row = p?.eventType === 'DELETE' ? p.old : p.new;
    if (!row || row.conversation_id !== convId) return;
    load();
  }));

  function cleanup() {
    if (ctl.closed) return;
    ctl.closed = true;
    ctl.unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
    ctl.timers.forEach((t) => clearTimeout(t));
    ctl.timers.clear();
    ctl.el = null;
    ctl.closeFn = null;
    if (active === ctl) active = null;
  }

  ctl.snapshot = () => ({
    open: !!ctl.el,
    conversationId: convId,
    loading: ctl.loading,
    role: myRole,
    isAdmin,
    count: ctl.items.length,
    photos: ctl.items.filter((i) => i.kind === 'photo').length,
    decos: ctl.items.filter((i) => i.kind === 'sticker' || i.kind === 'doodle').length,
    doodleOpen: ctl.doodleOpen,
    lastAction: ctl.lastAction,
    items: ctl.items.map((i) => ({
      id: i.id, kind: i.kind, author_id: i.author_id, x: i.x, y: i.y,
      sticker_key: i.sticker_key || null, media_path: i.media_path || null,
      rotation: i.rotation, size: i.size, canEdit: canEdit(i)
    }))
  });
  ctl.refresh = load;
  active = ctl;
  return ctl;
}
