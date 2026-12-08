/**
 * Web Push on WebCrypto: payload encryption (RFC 8291, `aes128gcm`) and VAPID (RFC 8292).
 * Runs on Workers and Node 20+; no dependency besides `jose` for the ES256 JWT.
 */
import { importJWK, SignJWT } from 'jose';

export interface PushTarget {
  endpoint: string;
  /** Browser's P-256 public key, base64url (65 bytes, uncompressed). */
  p256dh: string;
  /** Browser's auth secret, base64url (16 bytes). */
  auth: string;
}

export interface VapidKeys {
  /** Private P-256 JWK (`d`, `x`, `y`). */
  privateJwk: JsonWebKey;
  /** `https:` URL or `mailto:` the push service may contact. */
  subject: string;
}

export interface PushRequestInit {
  headers: Record<string, string>;
  body: Uint8Array;
}

const RECORD_SIZE = 4096;
const enc = new TextEncoder();

export function b64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/** ECDH params. Workers types name the field `$public` (a generator quirk); the runtime reads `public`. */
export function ecdh(publicKey: CryptoKey): SubtleCryptoDeriveKeyAlgorithm {
  return { name: 'ECDH', public: publicKey } as SubtleCryptoDeriveKeyAlgorithm;
}

/** HKDF-SHA-256 (extract + expand) to `length` bytes. */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** Content-encryption key and nonce shared by the sender and the browser (RFC 8291 §3.4). */
export async function deriveKeys(
  ecdhSecret: Uint8Array,
  authSecret: Uint8Array,
  uaPublic: Uint8Array,
  asPublic: Uint8Array,
  salt: Uint8Array,
): Promise<{ cek: Uint8Array; nonce: Uint8Array }> {
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  return { cek, nonce };
}

/** Encrypts one payload for one subscription: header (salt, rs, keyid) + a single record. */
export async function encryptPayload(target: PushTarget, payload: Uint8Array): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(target.p256dh);
  const authSecret = b64urlDecode(target.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('invalid subscription keys');
  if (payload.length > RECORD_SIZE - 17 - 86) throw new Error('payload too large');

  const local = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', local.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh(uaKey), local.privateKey, 256));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { cek, nonce } = await deriveKeys(ecdhSecret, authSecret, uaPublic, asPublic, salt);
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02: padding delimiter of the last (and only) record.
  const plaintext = concat(payload, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

/** `Authorization: vapid t=<JWT>, k=<public key>` for the push service of `endpoint`. */
export async function vapidAuthorization(endpoint: string, vapid: VapidKeys): Promise<string> {
  const { x, y } = vapid.privateJwk;
  if (!x || !y) throw new Error('invalid VAPID key');
  const publicKey = b64urlEncode(concat(new Uint8Array([4]), b64urlDecode(x), b64urlDecode(y)));
  const key = await importJWK({ ...vapid.privateJwk, alg: 'ES256' }, 'ES256');
  const jwt = await new SignJWT({})
    .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
    .setAudience(new URL(endpoint).origin)
    .setSubject(vapid.subject)
    // Push services reject tokens valid for more than 24 h.
    .setExpirationTime('12h')
    .sign(key);
  return `vapid t=${jwt}, k=${publicKey}`;
}

/** Everything `fetch(endpoint, { method: 'POST', ...init })` needs. */
export async function buildPushRequest(
  target: PushTarget,
  payload: unknown,
  vapid: VapidKeys,
  options: { ttl: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' },
): Promise<PushRequestInit> {
  const body = await encryptPayload(target, enc.encode(JSON.stringify(payload)));
  return {
    headers: {
      Authorization: await vapidAuthorization(target.endpoint, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(options.ttl),
      Urgency: options.urgency ?? 'normal',
    },
    body,
  };
}
