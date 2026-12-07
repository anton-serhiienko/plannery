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
  const valid = {
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SECRET_KEY: 'sb_secret_0123456789abcdef',
    OWNER_USER_ID: '00000000-0000-4000-8000-000000000001',
    MCP_PATH_SECRET: SECRET,
  };

  it('accepts a complete config', () => {
    expect(parseConfig(valid).OWNER_USER_ID).toBe(valid.OWNER_USER_ID);
  });

  it('names invalid variables without echoing their values', () => {
    const run = () => parseConfig({ ...valid, MCP_PATH_SECRET: 'short-secret-value' });
    expect(run).toThrow(/MCP_PATH_SECRET/);
    expect(run).not.toThrow(/short-secret-value/);
  });
});
