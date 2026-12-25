import { icon } from './icons.js';

const KEY = 'nean.theme';

export function getTheme() {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'dark' || t === 'light') return t;
  } catch { /* ignore */ }
  return (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

export function refreshThemeButtons(theme = getTheme()) {
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    const label = btn.classList.contains('side-link');
    btn.innerHTML = `${icon(theme === 'dark' ? 'sun' : 'moon', label ? 23 : 21)}${label ? '<span>Theme</span>' : ''}`;
    const text = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    btn.setAttribute('aria-label', text);
    btn.setAttribute('title', text);
  });
}

export function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  refreshThemeButtons(t);
  try { window.dispatchEvent(new CustomEvent('nean:theme', { detail: { theme: t } })); } catch { /* ignore */ }
  return t;
}

export function initTheme() {
  return applyTheme(getTheme());
}

export function toggleTheme() {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  return applyTheme(next);
}
