import { getSupabase } from './supabase.js';
import { getConfig } from './config.js';
import { state } from './state.js';
import { isTestClient } from './supabase.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported() {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    !isTestClient()
  );
}

let updateBannerShown = false;
let reloadRequested = false;

function showUpdateBanner(worker) {
  if (updateBannerShown || document.querySelector('.nean-update')) return;
  updateBannerShown = true;
  const bar = document.createElement('div');
  bar.className = 'nean-update';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>A new version of Nean is ready.</span><button class="btn btn-sm" type="button">Refresh</button>';
  bar.querySelector('button').addEventListener('click', () => {
    reloadRequested = true;
    try { worker.postMessage({ type: 'skip-waiting' }); } catch { /* ignore */ }
    setTimeout(() => location.reload(), 900);
  });
  document.body.appendChild(bar);
}

export async function registerServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (isTestClient()) return null;
  try {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadRequested) location.reload();
    });
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const watch = (worker) => {
      if (!worker) return;
      const check = () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(worker);
      };
      check();
      worker.addEventListener('statechange', check);
    };
    if (reg.waiting) showUpdateBanner(reg.waiting);
    if (reg.installing) watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    const checkUpdate = () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    };
    window.addEventListener('focus', checkUpdate);
    setInterval(checkUpdate, 60000);
    return reg;
  } catch (err) {
    console.warn('[push] service worker registration failed', err);
    return null;
  }
}

export function notificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

/** True when this browser already has an active push subscription for Nean. */
export async function hasPushSubscription() {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}

/**
 * Ask for notification permission and register a Web Push subscription.
 * Returns { ok, reason }.
 */
export async function enablePush() {
  if (!pushSupported()) {
    return { ok: false, reason: 'This browser doesn’t support push notifications here. In-app notifications still work.' };
  }
  const vapid = getConfig().vapid;
  if (!vapid) {
    return { ok: false, reason: 'Push isn’t configured yet — add a VAPID public key in config.js to turn it on.' };
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, reason: permission === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Permission was dismissed — you can turn notifications on any time.' };
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid)
      });
    }
    const json = sub.toJSON();
    const p256dh = json.keys?.p256dh || '';
    const auth = json.keys?.auth || '';
    if (!p256dh || !auth) return { ok: false, reason: 'Could not read the push subscription keys. Please try again.' };
    const sb = getSupabase();
    const { error } = await sb.from('push_subscriptions').upsert(
      {
        user_id: state.me.id,
        endpoint: sub.endpoint,
        p256dh,
        auth,
        user_agent: navigator.userAgent.slice(0, 300)
      },
      { onConflict: 'endpoint' }
    );
    if (error) throw error;
    state.pushActive = true;
    return { ok: true };
  } catch (err) {
    console.warn('[push] enable failed', err);
    return { ok: false, reason: err?.message || 'Could not turn on push notifications.' };
  }
}

/** Remove this browser's push subscription from the browser and the database. */
export async function disablePush() {
  if (!pushSupported()) return { ok: true };
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      try {
        await getSupabase().from('push_subscriptions').delete().eq('endpoint', endpoint).eq('user_id', state.me.id);
      } catch (err) {
        console.warn('[push] delete row failed', err);
      }
      await sub.unsubscribe();
    }
    state.pushActive = false;
    return { ok: true };
  } catch (err) {
    console.warn('[push] disable failed', err);
    return { ok: false, reason: 'Could not turn off push notifications.' };
  }
}

/**
 * Best-effort local notification while the tab is open (used when the tab is
 * hidden and push isn't available). No-ops when unsupported or not permitted.
 */
export function showLocalNotification(title, body, opts = {}) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible' && !opts.force) return;
    const n = new Notification(title, { body, icon: './assets/icon-192.png', badge: './assets/icon-192.png', tag: opts.tag, data: opts.data || {} });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* ignore */
  }
}
