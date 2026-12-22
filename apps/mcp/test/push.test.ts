import { importJWK, jwtVerify } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { PushConfig } from '../src/config';
import { isPushServiceUrl, MAX_BATCH } from '../src/push';
import { b64urlDecode, deriveKeys, ecdh } from '../src/webpush';

// Workers types return unions here; these are the shapes for the arguments used.
const keyPair = async (alg: { name: string; namedCurve: string }, usages: string[]) =>
  (await crypto.subtle.generateKey(alg, true, usages)) as CryptoKeyPair;
const exportJwk = async (key: CryptoKey) => (await crypto.subtle.exportKey('jwk', key)) as JsonWebKey;
const exportRaw = async (key: CryptoKey) => new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer);

const ORIGIN = 'https://plannery-mcp.example';
const SECRET = 'push-hook-secret-0123456789abcdef0123456789';

const b64url = (buf: ArrayBuffer | Uint8Array): string =>
  Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).toString('base64url');

let push: PushConfig;
let vapidPublic: CryptoKey;
let keys: { p256dh: string; auth: string };
let browserPrivate: CryptoKey;

beforeAll(async () => {
  // A VAPID key pair (server) and a browser subscription key pair, as real as they get.
  const vapid = await keyPair({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign', 'verify']);
  vapidPublic = vapid.publicKey;
  push = {
    hookSecret: SECRET,
    vapidPrivateJwk: await exportJwk(vapid.privateKey),
    vapidSubject: 'https://plannery.example',
  };
  const browser = await keyPair({ name: 'ECDH', namedCurve: 'P-256' }, ['deriveBits']);
  browserPrivate = browser.privateKey;
  keys = {
    p256dh: b64url(await exportRaw(browser.publicKey)),
    auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
  };
});

interface Sent {
  url: string;
  headers: Headers;
  body: Uint8Array;
}

/** What the browser does on receipt (RFC 8291): parse the header, derive the key, decrypt. */
async function decrypt(body: Uint8Array): Promise<unknown> {
  const salt = body.slice(0, 16);
  const idLen = body[20] ?? 0;
  const asPublic = body.slice(21, 21 + idLen);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits(ecdh(asKey), browserPrivate, 256));
  const { cek, nonce } = await deriveKeys(secret, b64urlDecode(keys.auth), b64urlDecode(keys.p256dh), asPublic, salt);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, body.slice(21 + idLen)));
  expect(plain.at(-1)).toBe(2); // last-record delimiter
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

/** App with a fake network: each push service answers with the status given for its endpoint. */
function setup(statuses: Record<string, number> = {}) {
  const sent: Sent[] = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    sent.push({ url, headers: new Headers(init?.headers), body: init?.body as Uint8Array });
    return new Response(null, { status: statuses[url] ?? 201 });
  }) as typeof fetch;
  const app = createApp(
    { supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'sb_publishable_test', legacy: null, push },
    { fetch: fakeFetch },
  );
  return { app, sent };
}

const message = (endpoint: string) => ({
  endpoint,
  ...keys,
  payload: {
    title: 'Задачи на сегодня',
    body: 'Не выполнено: Испанский',
    tag: 'daily',
    url: '/',
    open: 1,
    done: { task_id: '11111111-1111-4111-8111-111111111111', date: '2026-12-23' },
  },
});

const call = (app: ReturnType<typeof createApp>, body: unknown, auth: string | null = SECRET, method = 'POST') =>
  app.fetch(
    new Request(`${ORIGIN}/internal/push`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
      ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    }),
  );

describe('POST /internal/push', () => {
  it('requires the shared secret', async () => {
    const { app, sent } = setup();
    const body = { messages: [message('https://fcm.googleapis.com/fcm/send/a')] };
    expect((await call(app, body, null)).status).toBe(401);
    expect((await call(app, body, `${SECRET}x`)).status).toBe(401);
    expect((await call(app, body, SECRET, 'GET')).status).toBe(405);
    expect(sent).toEqual([]);
  });

  it('encrypts and sends each message, reporting gone subscriptions', async () => {
    const ok = 'https://fcm.googleapis.com/fcm/send/ok';
    const gone = 'https://updates.push.services.mozilla.com/wpush/v2/gone';
    const broken = 'https://web.push.apple.com/broken';
    const { app, sent } = setup({ [gone]: 410, [broken]: 500 });

    const res = await call(app, { messages: [ok, gone, broken].map(message) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 1, failed: 1, gone: [gone] });

    expect(sent.map((s) => s.url).sort()).toEqual([broken, ok, gone].sort());
    const first = sent.find((s) => s.url === ok);
    if (!first) throw new Error('not sent');
    expect(first.headers.get('content-encoding')).toBe('aes128gcm');
    expect(first.headers.get('ttl')).toBe(String(4 * 60 * 60));
    expect(await decrypt(first.body)).toEqual(message(ok).payload);

    // VAPID: a JWT for the push service's origin, signed by our key.
    const [, jwt] = /^vapid t=([^,]+), k=[\w-]{87}$/.exec(first.headers.get('authorization') ?? '') ?? [];
    const pub = await importJWK(await exportJwk(vapidPublic), 'ES256');
    const { payload } = await jwtVerify(jwt ?? '', pub, { audience: 'https://fcm.googleapis.com' });
    expect(payload.sub).toBe('https://plannery.example');
    expect((payload.exp ?? 0) - Date.now() / 1000).toBeLessThanOrEqual(24 * 3600);
  });

  it('never sends to hosts that are not push services', async () => {
    const { app, sent } = setup();
    const res = await call(app, {
      messages: ['https://evil.example/hook', 'http://fcm.googleapis.com/x', 'not a url'].map(message),
    });
    expect(await res.json()).toEqual({ sent: 0, failed: 3, gone: [] });
    expect(sent).toEqual([]);
  });

  it('rejects malformed or oversized batches', async () => {
    const { app } = setup();
    expect((await call(app, '{')).status).toBe(400);
    expect((await call(app, { messages: [{ endpoint: 'x' }] })).status).toBe(400);
    const many = Array.from({ length: MAX_BATCH + 1 }, () => message('https://fcm.googleapis.com/fcm/send/a'));
    expect((await call(app, { messages: many })).status).toBe(400);
  });

  it('is not served when push is not configured', async () => {
    const app = createApp({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: 'x', legacy: null, push: null });
    expect((await call(app, { messages: [] })).status).toBe(404);
  });
});

describe('isPushServiceUrl', () => {
  it('knows the browser push services', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isPushServiceUrl(url), url).toBe(true);
    }
    for (const url of ['https://push.apple.com.evil.example/x', 'https://evilfcm.googleapis.com.example/x']) {
      expect(isPushServiceUrl(url), url).toBe(false);
    }
  });
});
