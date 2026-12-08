import { Client } from '@modelcontextprotocol/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { PlanneryClient } from '@plannery/db';
import {
  createBackdatedTask,
  createUser,
  deleteRegisteredClients,
  deleteUser,
  oauthToken,
  serviceClient,
  userClient,
  type TestUser,
} from '@plannery/db/testing';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createApp } from '../src/app';

const ORIGIN = 'http://localhost:8787';
const ADMIN: TestUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'dev@plannery.local',
  password: 'plannery-dev-123',
};

let service: PlanneryClient;
let user: TestUser;
let token: string;
let clientId: string;
let app: ReturnType<typeof createApp>;

/** Node's Request has no Host header (Workers always set it); the MCP handler validates it. */
function withHost(input: string | URL | Request, init?: RequestInit): Request {
  const req = new Request(input, init);
  const headers = new Headers(req.headers);
  headers.set('host', new URL(req.url).host);
  return new Request(req, { headers });
}

beforeAll(async () => {
  const { url, publishableKey } = inject('supabase');
  app = createApp({ supabaseUrl: url, publishableKey, legacy: null, push: null });
  service = serviceClient();
  user = await createUser(service);
  await createBackdatedTask(service, user.id, { title: 'Испанский' });
  ({ accessToken: token, clientId } = await oauthToken(user));
});

afterAll(async () => {
  await deleteUser(service, user.id);
  await deleteRegisteredClients(service);
});

const post = (path: string, headers: Record<string, string> = {}) =>
  app.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
  );

async function connect(accessToken: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    fetch: (input, init) => app.fetch(withHost(input, init)),
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

async function callText(client: Client, name: string): Promise<{ isError: boolean; text: string }> {
  const r = await client.callTool({ name, arguments: {} });
  return { isError: r.isError === true, text: (r.content as { text: string }[])[0]?.text ?? '' };
}

describe('OAuth protected resource', () => {
  it('publishes RFC 9728 metadata pointing at Supabase Auth', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await app.fetch(new Request(`${ORIGIN}${path}`));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [`${inject('supabase').url}/auth/v1`],
        bearer_methods_supported: ['header'],
        resource_name: 'Plannery',
      });
    }
  });

  it('answers 401 with a WWW-Authenticate challenge without a token', async () => {
    const res = await post('/mcp');
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`,
    );
  });

  it('rejects forged tokens and plain app sessions (no client_id)', async () => {
    const forged = await post('/mcp', { Authorization: 'Bearer abc.def.ghi' });
    expect(forged.status).toBe(401);
    expect(forged.headers.get('WWW-Authenticate')).toMatch(/error="invalid_token"/);

    const session = await userClient(user);
    const { data } = await session.auth.getSession();
    const plain = await post('/mcp', { Authorization: `Bearer ${data.session?.access_token ?? ''}` });
    expect(plain.status).toBe(401);
  });

  it('the old secret path is gone when legacy mode is off', async () => {
    expect((await post('/mcp/local-dev-secret-0123456789abcdef0123456789abcdef')).status).toBe(404);
  });
});

describe('MCP over OAuth', () => {
  it('a valid token of a not-yet-approved app connects but sees no data', async () => {
    const client = await connect(token);
    const today = await callText(client, 'get_today');
    expect(today.isError).toBe(true);
    expect(today.text).toMatch(/forbidden/);
    await client.close();
  });

  it('works as the token owner once the admin approves the app', async () => {
    const admin = await userClient(ADMIN);
    const approve = await admin.rpc('admin_set_oauth_client_status', { p_client_id: clientId, p_status: 'approved' });
    expect(approve.error).toBeNull();

    const client = await connect(token);
    const list = await callText(client, 'list_tasks');
    expect(list.isError).toBe(false);
    expect(JSON.parse(list.text).tasks.map((t: { title: string }) => t.title)).toEqual(['Испанский']);
    await client.close();
  });
});

describe('legacy secret path (migration period)', () => {
  it('still serves /mcp/<secret> with the service key when configured', async () => {
    const { url, publishableKey, secretKey } = inject('supabase');
    const secret = 'legacy-secret-0123456789abcdef0123456789abcdef';
    const legacyApp = createApp({
      supabaseUrl: url,
      publishableKey,
      legacy: { pathSecret: secret, secretKey, ownerUserId: user.id },
      push: null,
    });
    const transport = new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp/${secret}`), {
      fetch: (input, init) => legacyApp.fetch(withHost(input, init)),
    });
    const client = new Client({ name: 'legacy', version: '0.0.0' });
    await client.connect(transport);
    const list = await callText(client, 'list_tasks');
    expect(JSON.parse(list.text).tasks).toHaveLength(1);
    await client.close();
  });
});
