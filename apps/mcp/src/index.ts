import { env } from 'cloudflare:workers';
import { createServiceClient } from '@plannery/db';
import { createMcpHandler } from 'agents/mcp/server';
import { parseConfig } from './config';
import { authorizeSecretPath } from './route';
import { createPlanneryServer } from './server';

const config = parseConfig(env as unknown as Record<string, unknown>);

// One handler per isolate; it builds a fresh McpServer for every request.
const mcpHandler = createMcpHandler(() =>
  createPlanneryServer({
    client: createServiceClient(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY),
    userId: config.OWNER_USER_ID,
  }),
);

export default {
  async fetch(request, workerEnv, ctx): Promise<Response> {
    const authorized = await authorizeSecretPath(request, config.MCP_PATH_SECRET);
    if (!authorized) return new Response('Not found', { status: 404 });
    return mcpHandler(authorized, workerEnv, ctx);
  },
} satisfies ExportedHandler<Env>;
