import { getSupabase } from './supabase.js';
import { state, emit } from './state.js';
import { icon } from './icons.js';
import { toast, showModal, openEmojiPicker } from './ui.js';
import { esc, uid, extFor, readImageSize, readVideoDuration, normalizeMime, fmtBytes, fmtDateTime, toLocalInputValue } from './utils.js';
import { FILTERS, filterCss, LIMITS, uploadToBucket, removeFromBucket } from './media.js';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_MIMES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];
const MAX_ITEMS = 6;

function kindOf(file) {
  const mime = normalizeMime(file.type);
  if (IMAGE_MIMES.includes(mime)) return 'image';
  if (VIDEO_MIMES.includes(mime)) return 'video';
  // Some browsers report an empty type for camera captures; fall back to extension.
  const ext = extFor(file);
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'ogv'].includes(ext)) return 'video';
  return null;
}

export function openComposer(ctx = {}) {
  const sb = getSupabase();
  const me = state.me;
  let items = [];
  let selected = 0;
  let busy = false;

  const modal = showModal(
    `<div class="modal-head">
       <span class="modal-title">New post</span>
       <button class="icon-btn sm" type="button" data-close aria-label="Close">${icon('x', 20)}</button>
     </div>
     <div class="composer-body">
       <div data-composer-media></div>
       <div data-composer-filters></div>
       <div class="composer-caption-wrap">
         <textarea class="textarea" data-caption maxlength="2200" rows="3" placeholder="Write a caption… add some emojis 🦋" aria-label="Caption"></textarea>
         <button class="icon-btn emoji-anchor" type="button" data-emoji aria-label="Add emoji">${icon('smile', 22)}</button>
       </div>
       <div class="composer-seal" data-seal-box>
         <div class="composer-seal-row">
           <span class="composer-seal-text">
             <span class="composer-seal-title">${icon('lock', 15)} Seal as a time capsule</span>
             <span class="field-hint">Hide the photos and caption until a date you pick — it opens by itself.</span>
           </span>
           <button class="switch" type="button" role="switch" aria-checked="false" aria-label="Seal as a time capsule" data-seal-switch></button>
         </div>
         <div class="field composer-seal-when" data-seal-when hidden>
           <label class="field-label" for="composer-seal-until">Open on</label>
           <input class="input" id="composer-seal-until" type="datetime-local" data-seal-until />
           <p class="field-hint">Pick a future date and time in your local time.</p>
         </div>
       </div>
       <div class="composer-bar" data-bar hidden><span></span></div>
       <div class="composer-foot">
         <span class="composer-progress" data-progress></span>
         <div class="row" style="margin-left:auto">
           <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
           <button class="btn btn-primary" type="button" data-share disabled>${icon('send', 18)} Share post</button>
         </div>
       </div>
     </div>
     <input type="file" data-file-input accept="${[...IMAGE_MIMES, ...VIDEO_MIMES].join(',')}" multiple hidden />
     <input type="file" data-camera-input accept="image/*" capture="environment" hidden />`,
    {
      className: 'composer-modal',
      onClose: () => {
        for (const it of items) URL.revokeObjectURL(it.url);
        items = [];
      }
    }
  );

  const el = modal.el;
  const mediaEl = el.querySelector('[data-composer-media]');
  const filtersEl = el.querySelector('[data-composer-filters]');
  const captionEl = el.querySelector('[data-caption]');
  const barEl = el.querySelector('[data-bar]');
  const barFill = barEl.querySelector('span');
  const progressEl = el.querySelector('[data-progress]');
  const shareBtn = el.querySelector('[data-share]');
  const fileInput = el.querySelector('[data-file-input]');
  const cameraInput = el.querySelector('[data-camera-input]');
  const sealSwitch = el.querySelector('[data-seal-switch]');
  const sealWhen = el.querySelector('[data-seal-when]');
  const sealInput = el.querySelector('[data-seal-until]');

  function sealValue() {
    if (sealSwitch.getAttribute('aria-checked') !== 'true') return { sealed: false };
    const raw = sealInput.value;
    if (!raw) return { error: 'Pick the date and time your capsule should open.' };
    const when = new Date(raw);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now() + 500) {
      return { error: 'Pick a future date and time for the capsule to open.' };
    }
    return { sealed: true, when };
  }

  sealSwitch.addEventListener('click', () => {
    if (busy) return;
    const next = sealSwitch.getAttribute('aria-checked') !== 'true';
    sealSwitch.setAttribute('aria-checked', String(next));
    sealWhen.hidden = !next;
    if (next) {
      sealInput.min = toLocalInputValue(new Date(Date.now() + 60000));
      sealInput.focus();
    }
  });

  function renderMedia() {
    if (!items.length) {
      mediaEl.innerHTML = `
        <div class="composer-drop" data-drop>
          <div class="empty-ic">${icon('image', 30)}</div>
          <h4>Share a moment 🦋</h4>
          <p>Pick photos or short videos (up to ${MAX_ITEMS}, videos up to ${LIMITS.videoPostSec}s). You can add filters and a caption before posting.</p>
          <div class="composer-pick-btns">
            <button class="btn btn-primary" type="button" data-pick>${icon('image', 18)} Choose photos / videos</button>
            <button class="btn btn-outline" type="button" data-pick-camera>${icon('camera', 18)} Take a photo</button>
          </div>
        </div>`;
      return;
    }
    const tiles = items.map((it, i) => {
      const filter = filterCss(it.filter);
      const filterName = (FILTERS.find((f) => f.id === it.filter) || FILTERS[0]).name;
      const thumb = it.kind === 'video'
        ? `<video src="${esc(it.url)}" muted playsinline preload="metadata" style="filter:${filter}"></video>`
        : `<img src="${esc(it.url)}" alt="" style="filter:${filter}" />`;
      return `<div class="composer-tile ${i === selected ? 'selected' : ''}" data-tile="${i}" role="button" tabindex="0" aria-label="Edit ${it.kind} ${i + 1}" style="${i === selected ? 'outline:3px solid var(--primary);outline-offset:-3px' : ''}">
        ${thumb}
        <button class="tile-remove" type="button" data-remove="${i}" aria-label="Remove">${icon('x', 15)}</button>
        <span class="tile-kind">${icon(it.kind === 'video' ? 'video' : 'image', 12)} ${it.kind === 'video' ? 'Video' : 'Photo'}</span>
        <span class="tile-filter">${esc(filterName)}</span>
      </div>`;
    }).join('');
    const addTile = items.length < MAX_ITEMS
      ? `<button class="composer-tile add-tile" type="button" data-pick aria-label="Add more">${icon('plus', 26)}</button>`
      : '';
    mediaEl.innerHTML = `<div class="composer-section-label"><span>${items.length} of ${MAX_ITEMS} selected</span><span class="muted" style="text-transform:none;letter-spacing:0;font-weight:600">Tap a tile to apply a filter</span></div><div class="composer-tiles">${tiles}${addTile}</div>`;
  }

  function renderFilters() {
    if (!items.length) {
      filtersEl.innerHTML = '';
      return;
    }
    const cur = items[Math.min(selected, items.length - 1)] || items[0];
    const swatch = (f) => cur.kind === 'video'
      ? `<video class="fc-swatch" src="${esc(cur.url)}" muted playsinline preload="metadata" style="filter:${f.css}"></video>`
      : `<span class="fc-swatch"><img src="${esc(cur.url)}" alt="" style="filter:${f.css}" /></span>`;
    filtersEl.innerHTML = `<div class="composer-section-label"><span>Filter</span><span class="muted" style="text-transform:none;letter-spacing:0;font-weight:600">${cur.kind === 'video' ? 'Video' : 'Photo'} ${Math.min(selected, items.length - 1) + 1}</span></div>
      <div class="composer-filters">${FILTERS.map((f) => `<button class="filter-chip ${cur.filter === f.id ? 'active' : ''}" type="button" data-filter="${f.id}" aria-pressed="${cur.filter === f.id}">${swatch(f)}${esc(f.name)}</button>`).join('')}</div>`;
  }

  function updateFoot() {
    shareBtn.disabled = busy || !items.length;
    shareBtn.innerHTML = busy ? '<span class="spinner" style="width:16px;height:16px;border-width:2px;border-top-color:#fff;border-color:rgba(255,255,255,.4)"></span> Sharing…' : `${icon('send', 18)} Share post`;
    if (!busy && !items.length) progressEl.textContent = '';
  }

  function renderAll() {
    if (selected >= items.length) selected = Math.max(0, items.length - 1);
    renderMedia();
    renderFilters();
    updateFoot();
  }

  async function addFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    const problems = [];
    for (const file of files) {
      if (items.length >= MAX_ITEMS) {
        problems.push(`You can add up to ${MAX_ITEMS} items per post.`);
        break;
      }
      const kind = kindOf(file);
      const mime = normalizeMime(file.type);
      if (kind === 'image' && /heic|heif/.test(mime)) {
        problems.push(`${file.name || 'That photo'} is HEIC — please pick a JPG, PNG or WebP version.`);
        continue;
      }
      if (!kind) {
        problems.push(`${file.name || 'That file'} isn’t a supported photo or video.`);
        continue;
      }
      if (kind === 'image' && file.size > LIMITS.imagePost) {
        problems.push(`${file.name || 'That photo'} is ${fmtBytes(file.size)} — photos need to be under ${fmtBytes(LIMITS.imagePost)}.`);
        continue;
      }
      if (kind === 'video' && file.size > LIMITS.videoPost) {
        problems.push(`${file.name || 'That video'} is ${fmtBytes(file.size)} — videos need to be under ${fmtBytes(LIMITS.videoPost)}.`);
        continue;
      }
      let width = null, height = null, durationMs = null;
      if (kind === 'image') {
        const dims = await readImageSize(file);
        width = dims.width; height = dims.height;
      } else {
        durationMs = await readVideoDuration(file);
        if (durationMs && durationMs > LIMITS.videoPostSec * 1000 + 500) {
          problems.push(`${file.name || 'That video'} is ${Math.round(durationMs / 1000)}s long — posts can be up to ${LIMITS.videoPostSec} seconds.`);
          continue;
        }
      }
      items.push({
        key: uid(),
        file,
        kind,
        mime: mime || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        url: URL.createObjectURL(file),
        width,
        height,
        durationMs,
        filter: 'none'
      });
    }
    if (problems.length) toast(problems[0], 'error', 4200);
    if (items.length) selected = Math.min(selected, items.length - 1);
    renderAll();
  }

  function setProgress(done, total, label) {
    barEl.hidden = false;
    barFill.style.width = `${Math.round((done / Math.max(1, total)) * 100)}%`;
    progressEl.textContent = label || '';
  }

  async function publish() {
    if (busy || !items.length) return;
    const seal = sealValue();
    if (seal.error) {
      toast(seal.error, 'error', 3600);
      sealWhen.hidden = false;
      sealInput.focus();
      return;
    }
    busy = true;
    updateFoot();
    const caption = captionEl.value.trim().slice(0, 2200);
    const postId = uid();
    const sealed = !!seal.sealed;
    const sealedUntilIso = sealed ? seal.when.toISOString() : null;
    let postInserted = false;
    const uploaded = [];
    const capsuleMedia = [];
    try {
      setProgress(0, items.length, sealed ? 'Wrapping your time capsule…' : 'Creating your post…');
      const postRow = sealed
        ? { id: postId, author_id: me.id, caption: '', is_sealed: true, sealed_until: sealedUntilIso }
        : { id: postId, author_id: me.id, caption };
      const { error } = await sb.from('posts').insert(postRow);
      if (error) throw error;
      postInserted = true;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const mediaId = uid();
        const ext = extFor(it.file);
        const path = `${me.id}/${postId}/${mediaId}.${ext}`;
        setProgress(i, items.length, `Uploading ${i + 1} of ${items.length}…`);
        await uploadToBucket('posts', path, it.file);
        uploaded.push(path);
        if (sealed) {
          // Media metadata waits inside the capsule until its open date.
          capsuleMedia.push({
            path, kind: it.kind, position: i, filter: it.filter,
            width: it.width ?? null, height: it.height ?? null, duration_ms: it.durationMs ?? null
          });
        } else {
          const row = {
            id: mediaId,
            post_id: postId,
            position: i,
            kind: it.kind,
            storage_path: path,
            filter: it.filter,
            width: it.width ?? null,
            height: it.height ?? null,
            duration_ms: it.durationMs ?? null
          };
          const { error: mediaErr } = await sb.from('post_media').insert(row);
          if (mediaErr) throw mediaErr;
        }
        setProgress(i + 1, items.length, `Uploaded ${i + 1} of ${items.length}`);
      }
      if (sealed) {
        setProgress(items.length, items.length, 'Sealing your capsule…');
        const { error: capErr } = await sb.from('capsule_contents').insert({
          id: uid(),
          subject_kind: 'post',
          post_id: postId,
          body: caption,
          media: capsuleMedia,
          sealed_until: sealedUntilIso,
          created_by: me.id
        });
        if (capErr) throw capErr;
      }
      busy = false;
      toast(sealed
        ? `Sealed! Your capsule opens ${fmtDateTime(sealedUntilIso)} 🦋`
        : 'Posted! Your butterflies are on their way 🦋', 'success', sealed ? 4200 : 3200);
      modal.close();
      emit('feed:refresh');
      if (ctx.onPosted) ctx.onPosted(postId);
      else if (!location.hash.startsWith('#/home')) location.hash = '#/home';
      else emit('feed:refresh');
    } catch (err) {
      console.warn('[composer] publish failed', err);
      try {
        if (uploaded.length) await removeFromBucket('posts', uploaded);
        if (postInserted) await sb.from('posts').delete().eq('id', postId);
      } catch (cleanupErr) {
        console.warn('[composer] cleanup failed', cleanupErr);
      }
      busy = false;
      barEl.hidden = true;
      barFill.style.width = '0';
      progressEl.textContent = '';
      updateFoot();
      toast(`Could not share your post: ${err?.message || 'please try again.'}`, 'error', 4500);
    }
  }

  /* ---------- events ---------- */
  const tryClose = () => {
    if (busy) {
      toast('Still uploading — hang tight for a moment.', 'info', 2000);
      return;
    }
    modal.close();
  };
  el.querySelector('[data-close]').onclick = tryClose;
  el.querySelector('[data-cancel]').onclick = tryClose;
  shareBtn.onclick = publish;

  el.querySelector('[data-emoji]').onclick = (e) => {
    openEmojiPicker(e.currentTarget, (emoji) => {
      const start = captionEl.selectionStart ?? captionEl.value.length;
      const end = captionEl.selectionEnd ?? captionEl.value.length;
      captionEl.value = (captionEl.value.slice(0, start) + emoji + captionEl.value.slice(end)).slice(0, 2200);
      captionEl.focus();
      captionEl.selectionStart = captionEl.selectionEnd = start + emoji.length;
    });
  };

  mediaEl.addEventListener('click', (e) => {
    if (busy) return;
    const remove = e.target.closest('[data-remove]');
    if (remove) {
      const idx = Number(remove.dataset.remove);
      const [gone] = items.splice(idx, 1);
      if (gone) URL.revokeObjectURL(gone.url);
      if (selected >= items.length) selected = Math.max(0, items.length - 1);
      renderAll();
      return;
    }
    if (e.target.closest('[data-pick]')) {
      fileInput.click();
      return;
    }
    if (e.target.closest('[data-pick-camera]')) {
      cameraInput.click();
      return;
    }
    const tile = e.target.closest('[data-tile]');
    if (tile) {
      selected = Number(tile.dataset.tile);
      renderAll();
    }
  });

  filtersEl.addEventListener('click', (e) => {
    if (busy) return;
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    const cur = items[Math.min(selected, items.length - 1)];
    if (!cur) return;
    cur.filter = chip.dataset.filter;
    renderAll();
  });

  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  cameraInput.addEventListener('change', () => {
    addFiles(cameraInput.files);
    cameraInput.value = '';
  });

  // Drag & drop onto the modal.
  el.addEventListener('dragover', (e) => {
    if (busy) return;
    e.preventDefault();
    el.querySelector('[data-drop]')?.classList.add('dragover');
  });
  el.addEventListener('dragleave', (e) => {
    if (e.target === el || !el.contains(e.relatedTarget)) el.querySelector('[data-drop]')?.classList.remove('dragover');
  });
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    if (busy) return;
    el.querySelector('[data-drop]')?.classList.remove('dragover');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

  renderAll();
  return modal;
}
