import { createClient } from '../vendor/supabase.js';
import { getConfig } from './config.js';

let client = null;

/**
 * Returns the shared Supabase client, or null when no project is configured yet.
 * (Tests inject an in-memory client through window.__PAPILLON_TEST_CLIENT__.)
 */
export function getSupabase() {
  if (typeof window !== 'undefined' && window.__PAPILLON_TEST_CLIENT__) return window.__PAPILLON_TEST_CLIENT__;
  if (client) return client;
  const cfg = getConfig();
  if (!cfg.url || !cfg.key) return null;
  client = createClient(cfg.url, cfg.key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce'
    }
  });
  return client;
}

export function resetSupabase() {
  client = null;
}

export function isTestClient() {
  return typeof window !== 'undefined' && Boolean(window.__PAPILLON_TEST_CLIENT__);
}
