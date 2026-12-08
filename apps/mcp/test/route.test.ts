import { describe, expect, it } from 'vitest';
import { authorizeSecretPath, secretsEqual } from '../src/route';
import { parseConfig } from '../src/config';

const SECRET = 'a'.repeat(16) + 'B9_-'.repeat(8);
const req = (path: string) => new Request(`https://plannery.workers.dev${path}`, { method: 'POST' });

describe('authorizeSecretPath', () => {
  it('accepts /mcp/<secret> and re-addresses it to /mcp', async () => {
    const out = await authorizeSecretPath(req(`/mcp/${SECRET}?x=1`), SECRET);
    expect(out?.url).toBe('https://plannery.workers.dev/mcp?x=1');
    expect(out?.method).toBe('POST');
    expect(await authorizeSecretPath(req(`/mcp/${SECRET}/`), SECRET)).not.toBeNull();
  });

  it('rejects a wrong, missing or partial secret and other paths', async () => {
    for (const path of ['/mcp', '/mcp/', `/mcp/${SECRET}x`, `/mcp/${SECRET.slice(1)}`, `/mcp/${SECRET}/extra`, `/${SECRET}`, '/']) {
      expect(await authorizeSecretPath(req(path), SECRET), path).toBeNull();
    }
  });

  it('compares secrets by value', async () => {
    expect(await secretsEqual('abc', 'abc')).toBe(true);
    expect(await secretsEqual('abc', 'abd')).toBe(false);
    expect(await secretsEqual('', 'abc')).toBe(false);
  });
});

describe('parseConfig', () => {
  const oauthOnly = {
    SUPABASE_URL: 'http://127.0.0.1:54321/',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_0123456789abcdef',
  };
  const legacy = {
    MCP_PATH_SECRET: SECRET,
    SUPABASE_SECRET_KEY: 'sb_secret_0123456789abcdef',
    OWNER_USER_ID: '00000000-0000-4000-8000-000000000001',
  };

  it('accepts an OAuth-only config and trims the URL', () => {
    expect(parseConfig(oauthOnly)).toEqual({
      supabaseUrl: 'http://127.0.0.1:54321',
      publishableKey: oauthOnly.SUPABASE_PUBLISHABLE_KEY,
      legacy: null,
      push: null,
    });
  });

  it('enables web push only with both secrets and a valid private JWK', () => {
    const jwk = { kty: 'EC', crv: 'P-256', d: 'd'.repeat(43), x: 'x'.repeat(43), y: 'y'.repeat(43) };
    const push = {
      PUSH_HOOK_SECRET: SECRET,
      VAPID_PRIVATE_KEY: JSON.stringify(jwk),
      VAPID_SUBJECT: 'https://plannery.example',
    };
    expect(parseConfig({ ...oauthOnly, ...push }).push).toEqual({
      hookSecret: SECRET,
      vapidPrivateJwk: jwk,
      vapidSubject: 'https://plannery.example',
    });
    expect(() => parseConfig({ ...oauthOnly, PUSH_HOOK_SECRET: SECRET })).toThrow(/set together/);
    const bad = () => parseConfig({ ...oauthOnly, ...push, VAPID_PRIVATE_KEY: 'not-a-json-web-key-value' });
    expect(bad).toThrow(/VAPID_PRIVATE_KEY/);
    expect(bad).not.toThrow(/not-a-json/);
  });

  it('enables the legacy secret path only when all three legacy vars are set', () => {
    expect(parseConfig({ ...oauthOnly, ...legacy }).legacy?.ownerUserId).toBe(legacy.OWNER_USER_ID);
    expect(() => parseConfig({ ...oauthOnly, MCP_PATH_SECRET: SECRET })).toThrow(/set together/);
  });

  it('names invalid variables without echoing their values', () => {
    const run = () => parseConfig({ ...oauthOnly, ...legacy, MCP_PATH_SECRET: 'short-secret-value' });
    expect(run).toThrow(/MCP_PATH_SECRET/);
    expect(run).not.toThrow(/short-secret-value/);
  });
});
