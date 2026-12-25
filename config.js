/*
 * Nean 🦋 — deploy-time configuration.
 *
 * Fill these in to ship the app pre-configured, or leave them empty and use
 * the setup screen on first launch (values are then stored in localStorage).
 *
 *   supabaseUrl      Project URL            → Supabase dashboard → Project Settings → API
 *   supabaseAnonKey  anon / publishable key → same page (safe to expose; RLS protects data)
 *   vapidPublicKey   Optional. Public key for Web Push (Settings → API → VAPID keys, or
 *                    `npx web-push generate-vapid-keys`). Required only for background push.
 */
window.PAPILLON_CONFIG = {
  supabaseUrl: 'https://pidajfxritinsukmpddr.supabase.co',
  supabaseAnonKey: 'sb_publishable_AWJnCBG4_czZHweZ3v18vw_eDADA_GF',
  vapidPublicKey: ''
};
