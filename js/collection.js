/*
 * NEAN — butterfly & flower collection book (Phase 1 + Phase 2).
 * Reads butterfly_species + flower_species and the signed-in user's
 * collection_unlocks. Butterflies can also be unlocked with a secret code.
 * Safe to open even before pass3.sql / pass4.sql are pasted: it shows a
 * friendly message instead of a fake empty book.
 */
import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { icon, butterfly } from './icons.js';
import { esc, fmtCount } from './utils.js';
import { toast, showModal, spinner } from './ui.js';
import { flowerSvg } from './garden.js';

const SAFE_COLOR = /^#[0-9a-fA-F]{3,8}$/;

function paletteDots(palette) {
  const colors = Array.isArray(palette) ? palette.slice(0, 3) : [];
  return colors.map((c) => {
    const color = SAFE_COLOR.test(String(c || '')) ? c : 'var(--accent)';
    return `<i style="background:${esc(color)}"></i>`;
  }).join('');
}

function kindLabel(kind) {
  if (kind === 'code') return 'secret code';
  if (kind === 'moment') return 'lucky moment';
  if (kind === 'phrase') return 'kind phrase';
  return 'mystery';
}

export async function loadCollection() {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) throw new Error('Not signed in');
  const [speciesRes, unlockRes, flowerRes, flowerUnlockRes] = await Promise.all([
    sb.from('butterfly_species').select('key, name, tier, unlock_kind, hint, palette, sort').order('sort', { ascending: true }),
    sb.from('collection_unlocks').select('item_key').eq('user_id', me.id).eq('item_kind', 'butterfly'),
    sb.from('flower_species').select('key, name, palette, sort').order('sort', { ascending: true }),
    sb.from('collection_unlocks').select('item_key').eq('user_id', me.id).eq('item_kind', 'flower')
  ]);
  if (speciesRes.error) throw speciesRes.error;
  if (unlockRes.error) throw unlockRes.error;
  const species = Array.isArray(speciesRes.data) ? speciesRes.data : [];
  const owned = new Set((unlockRes.data || []).map((r) => r.item_key));
  const flowersAvailable = !flowerRes.error;
  const flowers = flowersAvailable && Array.isArray(flowerRes.data) ? flowerRes.data : [];
  const flowersOwned = new Set(flowerUnlockRes.error ? [] : (flowerUnlockRes.data || []).map((r) => r.item_key));
  return { species, owned, flowers, flowersOwned, flowersAvailable };
}

function tabsHtml(tab) {
  return `<div class="seg-tabs collection-tabs" role="tablist" aria-label="Collection">
    <button class="seg-tab ${tab === 'butterflies' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'butterflies'}" data-collection-tab="butterflies">${butterfly(16)} Butterflies</button>
    <button class="seg-tab ${tab === 'flowers' ? 'active' : ''}" type="button" role="tab" aria-selected="${tab === 'flowers'}" data-collection-tab="flowers">${icon('petal', 16)} Flowers</button>
  </div>`;
}

function butterfliesHtml(species, owned) {
  const ownedCount = species.filter((s) => owned.has(s.key)).length;
  const total = species.length;
  const pct = total ? Math.round((ownedCount / total) * 100) : 0;
  const cards = species.map((s) => {
    const has = owned.has(s.key);
    return `<article class="collection-card ${has ? 'is-owned' : 'is-locked'}" data-species="${esc(s.key)}" data-owned="${has}">
      <div class="collection-art" aria-hidden="true">${has ? butterfly(36) : icon('lock', 20)}</div>
      <div class="collection-body">
        <div class="collection-name">${esc(s.name || s.key)}</div>
        <div class="collection-meta">
          <span class="collection-rarity rarity-${esc(s.tier || 'common')}">${esc(s.tier || 'common')}</span>
          <span class="collection-kind">${esc(kindLabel(s.unlock_kind))}</span>
        </div>
        <div class="collection-swatch" aria-hidden="true">${paletteDots(s.palette)}</div>
        <p class="collection-hint">${has ? 'Discovered — fluttering in your book.' : esc(s.hint || 'Still hiding somewhere in Nean.')}</p>
      </div>
    </article>`;
  }).join('');

  return `<div class="collection-progress" data-collection-progress>
      <div class="collection-progress-bar"><span style="width:${pct}%"></span></div>
      <b data-collection-count>${fmtCount(ownedCount)} of ${fmtCount(total)} discovered</b>
    </div>
    <div class="collection-grid">${cards || '<p class="muted">No butterflies are listed yet.</p>'}</div>
    <form class="collection-redeem" data-collection-form novalidate>
      <div class="field" style="flex:1;margin:0">
        <label class="field-label" for="collection-code">Have a secret code?</label>
        <input class="input" id="collection-code" data-collection-code type="text" maxlength="60" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Type the code here" />
      </div>
      <button class="btn btn-primary" type="submit">${icon('sparkles', 17)} Claim</button>
    </form>
    <p class="field-hint" data-collection-msg role="status"></p>
    <p class="settings-note">${icon('info', 14)} Every butterfly is unlocked by real activity — voice notes, kind phrases, local-time moments (dawn, sunset, full moon) and secret codes hidden around Nean. Month and timezone are only used to check those local-time windows.</p>`;
}

function flowersHtml(flowers, flowersOwned, flowersAvailable) {
  if (!flowersAvailable) {
    return `<div class="empty" style="padding:22px 12px">
      <div class="empty-ic">${icon('info', 30)}</div>
      <h3>Flowers aren’t switched on yet</h3>
      <p>Run <code>supabase/pass4.sql</code> in your Supabase project’s SQL Editor (after schema.sql, pass2.sql and pass3.sql), then reopen this book.</p>
    </div>`;
  }
  const ownedCount = flowers.filter((f) => flowersOwned.has(f.key)).length;
  const total = flowers.length;
  const pct = total ? Math.round((ownedCount / total) * 100) : 0;
  const cards = flowers.map((f) => {
    const has = flowersOwned.has(f.key);
    return `<article class="collection-card flower-card ${has ? 'is-owned' : 'is-locked'}" data-flower="${esc(f.key)}" data-owned="${has}">
      <div class="collection-art flower-art" aria-hidden="true">${has ? flowerSvg(f.palette, 4, 46) : icon('lock', 20)}</div>
      <div class="collection-body">
        <div class="collection-name">${esc(f.name || f.key)}</div>
        <div class="collection-meta">
          <span class="collection-rarity rarity-rare">flower</span>
          <span class="collection-kind">garden bloom</span>
        </div>
        <div class="collection-swatch" aria-hidden="true">${paletteDots(f.palette)}</div>
        <p class="collection-hint">${has ? 'Grown in your garden — a keeper for your book.' : 'Water a garden pot to full bloom to grow this flower.'}</p>
      </div>
    </article>`;
  }).join('');
  return `<div class="collection-progress" data-collection-progress>
      <div class="collection-progress-bar"><span style="width:${pct}%"></span></div>
      <b data-collection-count>${fmtCount(ownedCount)} of ${fmtCount(total)} grown</b>
    </div>
    <div class="collection-grid">${cards || '<p class="muted">No flowers are listed yet.</p>'}</div>
    <p class="settings-note">${icon('info', 14)} Flowers grow in the three garden pots on your profile — one for each of your latest posts. Water them daily (accepted followers can help) until they reach full bloom at 10 waters. Each flower type joins your collection once.</p>`;
}

function bookHtml(state, tab) {
  const { species, owned, flowers, flowersOwned, flowersAvailable } = state;
  return `${tabsHtml(tab)}
    <div data-collection-panel="${tab}">
      ${tab === 'flowers' ? flowersHtml(flowers, flowersOwned, flowersAvailable) : butterfliesHtml(species, owned)}
    </div>`;
}

/** Open the collection book modal. */
export function openCollectionBook() {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) return;

  let collection = { species: [], owned: new Set(), flowers: [], flowersOwned: new Set(), flowersAvailable: true };
  let tab = 'butterflies';
  let unsub = null;
  // Kept outside the rendered markup so a live refresh (e.g. the realtime row
  // for our own claim) does not wipe the message the claim just produced.
  let lastMsg = { text: '', ok: false };

  const modal = showModal(
    `<div class="dialog-body collection-book" data-collection-book>
       <div class="collection-head">
         <div>
           <h3 class="dialog-title">Butterfly collection</h3>
           <p class="dialog-text">Sixteen little butterflies and five garden flowers to discover. Locked ones show a clue — owned ones flutter in colour.</p>
         </div>
         <button class="icon-btn sm" type="button" data-collection-close aria-label="Close">${icon('x', 20)}</button>
       </div>
       <div data-collection-body><div class="loading-block">${spinner('Opening your book…')}</div></div>
     </div>`,
    {
      className: 'modal-lg',
      onClose: () => { if (unsub) { try { unsub(); } catch { /* ignore */ } unsub = null; } },
      onMount: ({ el, close }) => {
        const bodyEl = el.querySelector('[data-collection-body]');
        el.querySelector('[data-collection-close]').onclick = () => close();

        const renderBook = () => {
          bodyEl.innerHTML = bookHtml(collection, tab);
          bodyEl.querySelectorAll('[data-collection-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const next = btn.dataset.collectionTab === 'flowers' ? 'flowers' : 'butterflies';
              if (next === tab) return;
              tab = next;
              renderBook();
            });
          });
          const form = bodyEl.querySelector('[data-collection-form]');
          const msgEl = bodyEl.querySelector('[data-collection-msg]');
          const input = bodyEl.querySelector('[data-collection-code]');
          if (msgEl && lastMsg.text) {
            msgEl.textContent = lastMsg.text;
            msgEl.classList.toggle('is-ok', lastMsg.ok);
          }
          const setMsg = (text, ok = false) => {
            lastMsg = { text: text || '', ok: !!ok };
            if (!msgEl) return;
            msgEl.textContent = text || '';
            msgEl.classList.toggle('is-ok', !!ok);
          };
          form?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const code = String(input?.value || '').trim().toLowerCase();
            if (!code) {
              setMsg('Type a secret code first.');
              input?.focus();
              return;
            }
            const btn = form.querySelector('button[type="submit"]');
            if (btn) btn.disabled = true;
            try {
              const { data, error } = await sb.rpc('claim_secret_code', { p_code: code });
              if (error) throw error;
              if (data === true) {
                const fresh = await loadCollection();
                collection = fresh;
                renderBook();
                const name = collection.species.find((s) => s.key === code)?.name || 'A new butterfly';
                toast(`${name} joined your collection 🦋`, 'success', 3000);
                setMsg(`${name} unlocked!`, true);
              } else {
                setMsg(collection.owned.has(code)
                  ? 'That butterfly is already in your collection.'
                  : 'That code didn’t unlock a new butterfly — check the spelling or look for another clue.');
                if (btn) btn.disabled = false;
              }
            } catch (err) {
              console.warn('[collection] claim failed', err);
              setMsg('Secret codes aren’t available right now — make sure supabase/pass3.sql has been run on this project.');
              if (btn) btn.disabled = false;
            }
          });
        };

        const refresh = async () => {
          try {
            const fresh = await loadCollection();
            collection = fresh;
            renderBook();
          } catch (err) {
            console.warn('[collection] load failed', err);
            bodyEl.innerHTML = `<div class="empty" style="padding:22px 12px">
              <div class="empty-ic">${icon('info', 30)}</div>
              <h3>Collection book isn’t switched on yet</h3>
              <p>Run <code>supabase/pass3.sql</code> in your Supabase project’s SQL Editor (after schema.sql and pass2.sql), then reopen this book.</p>
            </div>`;
          }
        };

        unsub = on('rt:collection_unlocks', (p) => {
          const row = p?.eventType === 'DELETE' ? p.old : p.new;
          if (row && row.user_id === me.id) refresh();
        });

        refresh();
      }
    }
  );
  return modal;
}
