import { getSupabase } from './supabase.js';
import { state, emit } from './state.js';
import { butterfly } from './icons.js';
import { toast, confirmDialog } from './ui.js';

/** Banner shown at the top of the feed while sample content exists. */
export function demoBannerHtml() {
  return `<span class="demo-banner-ic">${butterfly(20)}</span>
    <span class="demo-banner-text"><b>Sample content</b> — people and posts marked <span class="badge-demo">Demo</span> are here so you can explore Nean. They aren’t real users.</span>
    <button class="btn btn-outline btn-sm" type="button" data-remove-demo>Remove demo data</button>`;
}

/** Ask for confirmation, then delete every demo row for everyone. */
export async function removeDemoData() {
  const ok = await confirmDialog({
    title: 'Remove all demo data?',
    message: 'This deletes the sample people, posts, comments and the demo group chat. Your own posts, chats and account stay exactly as they are.',
    confirmText: 'Remove demo data',
    danger: true
  });
  if (!ok) return false;
  try {
    const { error } = await getSupabase().rpc('demo_clear');
    if (error) throw error;
    state.demoPresent = false;
    emit('demo:changed');
    toast('Demo content removed. This space is all yours now 🦋', 'success', 3600);
    return true;
  } catch (err) {
    console.warn('[demo] clear failed', err);
    toast('Could not remove demo data. Please try again.', 'error');
    return false;
  }
}

/** Wire the [data-remove-demo] button inside `root` (event delegation). */
export function bindDemoBanner(root) {
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-remove-demo]')) removeDemoData();
  });
}
