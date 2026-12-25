// Nean 🦋 — Web Push fan-out (Supabase Edge Function, Deno)
//
// Trigger: Database Webhook on `public.notifications` (INSERT) → this function,
// or call it manually with `{ "notification_id": "..." }` and the service role key.
//
// Required secrets (supabase secrets set ...):
//   VAPID_PUBLIC_KEY   – public key matching the one in config.js
//   VAPID_PRIVATE_KEY  – private key (keep secret!)
//   VAPID_SUBJECT      – e.g. mailto:you@example.com
//   WEBHOOK_SECRET     – optional shared secret; if set, requests must send it
//                        in the `x-webhook-secret` header.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') || '';
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') || '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') || 'mailto:hello@papillon.app';
const WEBHOOK_SECRET = Deno.env.get('WEBHOOK_SECRET') || '';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type NotificationRow = {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: string;
  post_id: string | null;
  conversation_id: string | null;
  message_id: string | null;
  body: string | null;
};

function linkFor(n: NotificationRow): string {
  if (n.type === 'message' && n.conversation_id) return `./index.html#/chat/${n.conversation_id}`;
  if ((n.type === 'like' || n.type === 'comment' || n.type === 'reply') && n.post_id) return `./index.html#/post/${n.post_id}`;
  if (n.type === 'follow' || n.type === 'follow_request' || n.type === 'follow_accepted') return './index.html#/notifications';
  return './index.html#/notifications';
}

function titleFor(n: NotificationRow): string {
  switch (n.type) {
    case 'like': return 'New butterfly like 🦋';
    case 'comment': return 'New comment';
    case 'reply': return 'New reply';
    case 'follow': return 'New follower';
    case 'follow_request': return 'Follow request';
    case 'follow_accepted': return 'Follow request accepted';
    case 'message': return 'New message';
    default: return 'Nean 🦋';
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (WEBHOOK_SECRET && req.headers.get('x-webhook-secret') !== WEBHOOK_SECRET) {
    return json({ error: 'Unauthorized' }, 401);
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
    return json({ error: 'VAPID keys are not configured' }, 500);
  }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // Accept either a Database Webhook payload ({ record }) or { notification_id }.
  let notification = (payload.record as NotificationRow | undefined) || null;
  if (!notification && typeof payload.notification_id === 'string') {
    const { data, error } = await admin.from('notifications').select('*').eq('id', payload.notification_id).maybeSingle();
    if (error) return json({ error: error.message }, 500);
    notification = data as NotificationRow | null;
  }
  if (!notification || !notification.user_id) return json({ error: 'No notification to deliver' }, 400);

  const { data: subs, error: subsError } = await admin
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('user_id', notification.user_id);
  if (subsError) return json({ error: subsError.message }, 500);
  if (!subs || subs.length === 0) return json({ sent: 0, reason: 'no subscriptions' });

  const body = notification.body || 'You have new activity on Nean';
  const title = titleFor(notification);
  const url = linkFor(notification);
  const stale: string[] = [];
  let sent = 0;

  await Promise.all(
    subs.map(async (s: { id: string; endpoint: string; p256dh: string; auth: string }) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title, body, url, tag: `papillon-${notification.id}` }),
          { TTL: 3600, urgency: notification.type === 'message' ? 'high' : 'normal' }
        );
        sent += 1;
      } catch (err: unknown) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) stale.push(s.endpoint);
        else console.warn('[push] send failed', status, (err as Error)?.message);
      }
    })
  );

  if (stale.length) {
    await admin.from('push_subscriptions').delete().in('endpoint', stale);
  }
  return json({ sent, removed: stale.length });
});
