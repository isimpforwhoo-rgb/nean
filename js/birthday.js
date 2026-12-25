/*
 * NEAN — birthday + local-time helper (Phase 1).
 * Asks for month + day only (never the year), stores the device timezone so
 * server-side local-time windows (early bird, golden hour, full moon) use the
 * user's real day. Never shows a birthday on profiles.
 */
import { getSupabase } from './supabase.js';
import { state, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import { esc } from './utils.js';
import { toast } from './ui.js';

export const BIRTHDAY_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Month + day <select> pair (optional; empty value = not set). */
export function birthdaySelectsHtml(prefix, month = '', day = '') {
  const m = Number(month) || 0;
  const d = Number(day) || 0;
  const months = BIRTHDAY_MONTHS.map((name, i) => `<option value="${i + 1}" ${m === i + 1 ? 'selected' : ''}>${esc(name)}</option>`).join('');
  const days = Array.from({ length: 31 }, (_, i) => i + 1)
    .map((n) => `<option value="${n}" ${d === n ? 'selected' : ''}>${n}</option>`).join('');
  return `<select class="input" id="${esc(prefix)}-month" name="birthday_month" data-birthday-month aria-label="Birthday month">
      <option value="">Month</option>${months}
    </select>
    <select class="input" id="${esc(prefix)}-day" name="birthday_day" data-birthday-day aria-label="Birthday day">
      <option value="">Day</option>${days}
    </select>`;
}

/** Validate raw select values. Returns { month, day } (nulls when empty) or { error }. */
export function readBirthday(monthRaw, dayRaw) {
  const ms = String(monthRaw ?? '').trim();
  const ds = String(dayRaw ?? '').trim();
  if (!ms && !ds) return { month: null, day: null };
  const m = Number(ms);
  const d = Number(ds);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) {
    return { error: 'Pick both a birthday month and day.' };
  }
  if (d > DAYS_IN_MONTH[m - 1]) return { error: 'That day doesn’t exist in that month.' };
  return { month: m, day: d };
}

/**
 * Inline, non-blocking birthday prompt for the Home feed. Existing users who
 * haven't been asked (birthday_asked = false) see it on their next visit.
 * Returns a cleanup function.
 */
export function mountBirthdayPrompt(host) {
  const me = state.me;
  if (!host || !me || me.id === 'preview') return () => {};
  if (me.birthday_asked || me.birthday_month) {
    host.innerHTML = '';
    return () => {};
  }
  const sb = getSupabase();
  const tz = deviceTimezone();
  host.innerHTML = `<section class="birthday-card" data-birthday-prompt aria-label="Birthday">
    <div class="birthday-art" aria-hidden="true">${butterfly(34)}</div>
    <div class="birthday-main">
      <div class="birthday-title">When’s your birthday?</div>
      <p class="birthday-sub">Month and day only — never the year, and never shown on your profile. We save your device timezone (<b>${esc(tz)}</b>) so dawn, sunset and full-moon moments use your real local time.</p>
      <form class="birthday-form" data-birthday-form novalidate>
        <div class="birthday-selects">${birthdaySelectsHtml('bp', '', '')}</div>
        <button class="btn btn-primary btn-sm" type="submit">Save birthday</button>
        <button class="btn btn-ghost btn-sm" type="button" data-birthday-skip>Not now</button>
      </form>
      <div class="field-error" data-birthday-error role="alert"></div>
    </div>
  </section>`;

  const host_el = host.querySelector('[data-birthday-prompt]');
  const errEl = host_el.querySelector('[data-birthday-error]');
  const setErr = (m) => { errEl.textContent = m || ''; errEl.classList.toggle('show', !!m); };
  let busy = false;

  const finish = () => {
    try { host.innerHTML = ''; } catch { /* ignore */ }
  };

  const save = async (patch, okMsg) => {
    if (busy) return;
    busy = true;
    setErr('');
    try {
      const { data, error } = await sb.from('profiles').update(patch).eq('id', me.id).select('*').maybeSingle();
      if (error) throw error;
      Object.assign(me, patch, data || {});
      if (state.me && state.me !== me) Object.assign(state.me, patch, data || {});
      finish();
      toast(okMsg, 'success', 2200);
      emit('me:changed');
    } catch (err) {
      console.warn('[birthday] save failed', err);
      setErr('Could not save that right now — make sure supabase/pass3.sql is installed, then try again.');
      busy = false;
    }
  };

  host_el.querySelector('[data-birthday-form]').addEventListener('submit', (e) => {
    e.preventDefault();
    const monthEl = host_el.querySelector('#bp-month');
    const dayEl = host_el.querySelector('#bp-day');
    const b = readBirthday(monthEl?.value, dayEl?.value);
    if (b.error) return setErr(b.error);
    if (b.month == null) return setErr('Pick the month and day of your birthday, or tap “Not now”.');
    save({ birthday_month: b.month, birthday_day: b.day, timezone: tz, birthday_asked: true }, `Birthday saved — ${BIRTHDAY_MONTHS[b.month - 1]} ${b.day} 🦋`);
  });

  const onSkip = () => save({ birthday_asked: true, timezone: tz }, 'No problem — you can add your birthday any time in Edit profile.');
  host_el.querySelectorAll('[data-birthday-skip]').forEach((btn) => btn.addEventListener('click', onSkip));

  return () => { try { host.innerHTML = ''; } catch { /* ignore */ } };
}
