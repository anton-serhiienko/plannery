import { z } from 'zod';
import { bearerToken } from './auth';
import type { PushConfig } from './config';
import { secretsEqual } from './route';
import { buildPushRequest } from './webpush';

export const PUSH_PATH = '/internal/push';

/** One batch from `private.dispatch_pushes()`: at most 40 (Workers Free allows 50 subrequests). */
export const MAX_BATCH = 40;

/** Push services of the browsers we support; anything else is not sent to (no open relay). */
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge (Android), Opera
  'updates.push.services.mozilla.com', // Firefox
  '.push.apple.com', // Safari, iOS PWA (web.push.apple.com)
  '.notify.windows.com', // Edge (Windows)
];

export function isPushServiceUrl(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return PUSH_HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h));
}

const messageSchema = z.object({
  endpoint: z.string().max(2048),
  p256dh: z.string().min(1).max(200),
  auth: z.string().min(1).max(100),
  payload: z.object({
    title: z.string().max(200),
    body: z.string().max(1000),
    tag: z.string().max(100),
    url: z.string().max(200),
    // For the service worker: the number on the app icon and what "Done" marks.
    open: z.number().int().min(0).optional(),
    done: z.object({ task_id: z.uuid(), date: z.iso.date() }).optional(),
  }),
});

const batchSchema = z.object({ messages: z.array(messageSchema).max(MAX_BATCH) });

export interface PushResult {
  sent: number;
  failed: number;
  /** Subscriptions the push service no longer knows (404/410): the database deletes them. */
  gone: string[];
}

/** Daily reminder and limit pushes lose their point after a few hours. */
const TTL_SECONDS = 4 * 60 * 60;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/**
 * POST /internal/push, called by `pg_net` from the database cron job.
 * Authorized by a shared secret; encrypts each message for its subscription and sends it.
 */
export async function handlePush(request: Request, config: PushConfig, fetchImpl: typeof fetch): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const token = bearerToken(request);
  if (!token || !(await secretsEqual(token, config.hookSecret))) return json({ error: 'unauthorized' }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const parsed = batchSchema.safeParse(body);
  if (!parsed.success) return json({ error: 'invalid_body' }, 400);

  const result: PushResult = { sent: 0, failed: 0, gone: [] };
  await Promise.all(
    parsed.data.messages.map(async (m) => {
      if (!isPushServiceUrl(m.endpoint)) {
        result.failed += 1;
        return;
      }
      try {
        const req = await buildPushRequest(
          m,
          m.payload,
          { privateJwk: config.vapidPrivateJwk, subject: config.vapidSubject },
          { ttl: TTL_SECONDS },
        );
        const res = await fetchImpl(m.endpoint, { method: 'POST', headers: req.headers, body: req.body });
        if (res.ok) {
          result.sent += 1;
        } else if (res.status === 404 || res.status === 410) {
          result.gone.push(m.endpoint);
        } else {
          result.failed += 1;
          // Host and status only: the endpoint path identifies the device.
          console.warn(`push failed: ${new URL(m.endpoint).hostname} ${res.status}`);
        }
      } catch (err) {
        result.failed += 1;
        console.warn(`push error: ${err instanceof Error ? err.name : 'unknown'}`);
      }
    }),
  );
  return json(result);
}
