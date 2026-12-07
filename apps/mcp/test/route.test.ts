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
    });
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
