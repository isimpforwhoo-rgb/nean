const STORAGE_KEY = 'papillon.config.v1';

/** Effective configuration: deploy-time config.js merged with browser overrides. */
export function getConfig() {
  const base = (typeof window !== 'undefined' && window.PAPILLON_CONFIG) || {};
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    stored = {};
  }
  const url = String(stored.url || base.supabaseUrl || '').trim().replace(/\/+$/, '');
  const key = String(stored.key || base.supabaseAnonKey || '').trim();
  const vapid = String(stored.vapid !== undefined ? stored.vapid : (base.vapidPublicKey || '')).trim();
  return { url, key, vapid };
}

export function saveConfig({ url, key, vapid }) {
  const next = {
    url: String(url || '').trim().replace(/\/+$/, ''),
    key: String(key || '').trim(),
    vapid: String(vapid !== undefined ? vapid : getConfig().vapid).trim()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function clearStoredConfig() {
  localStorage.removeItem(STORAGE_KEY);
}

export function isConfigured() {
  const c = getConfig();
  return Boolean(c.url && c.key);
}
