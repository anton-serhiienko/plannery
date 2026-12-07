import { z } from 'zod';

const configSchema = z.object({
  SUPABASE_URL: z.url(),
  // Public key: requests carry the user's OAuth token, so RLS applies.
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  // Legacy secret-URL mode, kept only while migrating to OAuth: all three or none.
  MCP_PATH_SECRET: z
    .string()
    .regex(/^[A-Za-z0-9_-]{32,}$/, 'MCP_PATH_SECRET must be 32+ URL-safe chars')
    .optional(),
  SUPABASE_SECRET_KEY: z.string().min(20).optional(),
  OWNER_USER_ID: z.uuid().optional(),
});

export interface LegacyConfig {
  pathSecret: string;
  secretKey: string;
  ownerUserId: string;
}

export interface ServerConfig {
  supabaseUrl: string;
  publishableKey: string;
  /** Secret-URL access (/mcp/<secret>); null once the migration to OAuth is done. */
  legacy: LegacyConfig | null;
}

/** Validates the Worker environment. Throws with the names of invalid vars (never their values). */
export function parseConfig(env: Record<string, unknown>): ServerConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new Error(`Invalid server configuration: ${names}`);
  }
  const e = result.data;
  const legacyParts = [e.MCP_PATH_SECRET, e.SUPABASE_SECRET_KEY, e.OWNER_USER_ID];
  const legacyCount = legacyParts.filter((v) => v !== undefined).length;
  if (legacyCount !== 0 && legacyCount !== 3) {
    throw new Error(
      'Invalid server configuration: MCP_PATH_SECRET, SUPABASE_SECRET_KEY and OWNER_USER_ID must be set together',
    );
  }
  return {
    supabaseUrl: e.SUPABASE_URL.replace(/\/+$/, ''),
    publishableKey: e.SUPABASE_PUBLISHABLE_KEY,
    legacy:
      e.MCP_PATH_SECRET && e.SUPABASE_SECRET_KEY && e.OWNER_USER_ID
        ? { pathSecret: e.MCP_PATH_SECRET, secretKey: e.SUPABASE_SECRET_KEY, ownerUserId: e.OWNER_USER_ID }
        : null,
  };
}
