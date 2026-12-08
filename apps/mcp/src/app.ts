import type { AuthInfo } from '@modelcontextprotocol/server';
import { createServiceClient, createUserTokenClient } from '@plannery/db';
import { createMcpHandler } from 'agents/mcp/server';
import { bearerToken, createTokenVerifier, type TokenVerifier } from './auth';
import type { ServerConfig } from './config';
import { handlePush, PUSH_PATH } from './push';
import { authorizeSecretPath } from './route';
import { createPlanneryServer } from './server';
import type { ToolDeps } from './tools/shared';

const MCP_PATH = '/mcp';
const METADATA_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  `/.well-known/oauth-protected-resource${MCP_PATH}`,
]);

type AuthExtra = { mode: 'user'; userId: string } | { mode: 'legacy' };

const PUBLIC_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
};

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...PUBLIC_CORS, ...init.headers },
  });
}

export interface AppOptions {
  /** Overridable for tests. */
  verifyToken?: TokenVerifier;
  /** Outgoing requests to push services. */
  fetch?: typeof fetch;
}

export function createApp(config: ServerConfig, options: AppOptions = {}) {
  const verifyToken = options.verifyToken ?? createTokenVerifier(config.supabaseUrl);
  const authorizationServer = `${config.supabaseUrl}/auth/v1`;

  function depsFor(authInfo: AuthInfo | undefined): ToolDeps {
    const extra = authInfo?.extra as AuthExtra | undefined;
    if (authInfo && extra?.mode === 'user') {
      return {
        client: createUserTokenClient(config.supabaseUrl, config.publishableKey, authInfo.token),
        userId: extra.userId,
      };
    }
    if (extra?.mode === 'legacy' && config.legacy) {
      return {
        client: createServiceClient(config.supabaseUrl, config.legacy.secretKey),
        userId: config.legacy.ownerUserId,
      };
    }
    // Unreachable: every request is authenticated before it reaches the handler.
    throw new Error('Unauthenticated request reached the MCP server');
  }

  // One handler per isolate; it builds a fresh McpServer per request from authInfo.
  const mcpHandler = createMcpHandler((ctx) => createPlanneryServer(depsFor(ctx.authInfo)));

  function metadataUrl(origin: string): string {
    return `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`;
  }

  function unauthorized(origin: string, invalidToken: boolean): Response {
    const params = [`resource_metadata="${metadataUrl(origin)}"`];
    if (invalidToken) params.push('error="invalid_token"');
    return json(
      { error: invalidToken ? 'invalid_token' : 'unauthorized' },
      { status: 401, headers: { 'WWW-Authenticate': `Bearer ${params.join(', ')}` } },
    );
  }

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);

      // RFC 9728: tells MCP clients where to sign in.
      if (METADATA_PATHS.has(url.pathname)) {
        if (request.method === 'OPTIONS') return new Response(null, { headers: PUBLIC_CORS });
        return json({
          resource: `${url.origin}${MCP_PATH}`,
          authorization_servers: [authorizationServer],
          bearer_methods_supported: ['header'],
          resource_name: 'Plannery',
        });
      }

      if (url.pathname === MCP_PATH) {
        if (request.method === 'OPTIONS') return mcpHandler.fetch(request);
        const token = bearerToken(request);
        const verified = token ? await verifyToken(token) : null;
        if (!token || !verified) return unauthorized(url.origin, token !== null);
        return mcpHandler.fetch(request, {
          authInfo: {
            token,
            clientId: verified.clientId,
            scopes: [],
            ...(verified.expiresAt !== undefined ? { expiresAt: verified.expiresAt } : {}),
            extra: { mode: 'user', userId: verified.userId } satisfies AuthExtra,
          },
        });
      }

      // Web push sender, called by the database cron job (pg_net) with a shared secret.
      if (url.pathname === PUSH_PATH && config.push) {
        return handlePush(request, config.push, options.fetch ?? fetch);
      }

      if (config.legacy) {
        const authorized = await authorizeSecretPath(request, config.legacy.pathSecret);
        if (authorized) {
          return mcpHandler.fetch(authorized, {
            authInfo: {
              token: 'legacy-secret-path',
              clientId: 'legacy-secret-path',
              scopes: [],
              extra: { mode: 'legacy' } satisfies AuthExtra,
            },
          });
        }
      }

      return new Response('Not found', { status: 404 });
    },
  };
}
