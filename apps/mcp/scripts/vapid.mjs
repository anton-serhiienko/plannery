// Generates a VAPID key pair for web push.
//   VAPID_PRIVATE_KEY            -> Worker secret (`wrangler secret put VAPID_PRIVATE_KEY`) / .dev.vars
//   NEXT_PUBLIC_VAPID_PUBLIC_KEY -> web env (public, safe to expose)
// The output contains a secret: redirect it to a file you delete afterwards, do not paste it anywhere.
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
  'sign',
  'verify',
]);
const { kty, crv, d, x, y } = await crypto.subtle.exportKey('jwk', privateKey);
const raw = Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url');

console.log(`VAPID_PRIVATE_KEY=${JSON.stringify({ kty, crv, d, x, y })}`);
console.log(`NEXT_PUBLIC_VAPID_PUBLIC_KEY=${raw}`);
