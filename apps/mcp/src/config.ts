import { z } from 'zod';

const configSchema = z.object({
  SUPABASE_URL: z.url(),
  SUPABASE_SECRET_KEY: z.string().min(20),
  OWNER_USER_ID: z.uuid(),
  // 32+ chars of randomness; generate with `openssl rand -hex 32`.
  MCP_PATH_SECRET: z.string().regex(/^[A-Za-z0-9_-]{32,}$/, 'MCP_PATH_SECRET must be 32+ URL-safe chars'),
});

export type ServerConfig = z.infer<typeof configSchema>;

/** Validates the Worker environment. Throws with the names of invalid vars (never their values). */
export function parseConfig(env: Record<string, unknown>): ServerConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid server configuration: ${names}`);
  }
  return result.data;
}
