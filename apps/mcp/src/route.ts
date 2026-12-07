/** The only path served: /mcp/<secret>. Everything else is a plain 404. */
const SECRET_PATH_RE = /^\/mcp\/([^/]+)\/?$/;

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Compares fixed-length digests in constant time, so timing does not leak the secret. */
export async function secretsEqual(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * If the request targets /mcp/<secret> with the right secret, returns the same
 * request re-addressed to /mcp (the path the MCP handler serves). Otherwise null.
 */
export async function authorizeSecretPath(request: Request, secret: string): Promise<Request | null> {
  const url = new URL(request.url);
  const match = SECRET_PATH_RE.exec(url.pathname);
  const given = match?.[1];
  if (given === undefined || !(await secretsEqual(given, secret))) return null;
  url.pathname = '/mcp';
  return new Request(url, request);
}
