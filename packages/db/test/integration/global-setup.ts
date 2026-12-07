import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

export interface SupabaseTestEnv {
  url: string;
  publishableKey: string;
  secretKey: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    supabase: SupabaseTestEnv;
  }
}

/**
 * Uses SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY when set,
 * otherwise reads them from the running local stack (`supabase status`).
 */
export default function setup(project: TestProject): void {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY } = process.env;
  if (SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && SUPABASE_SECRET_KEY) {
    project.provide('supabase', {
      url: SUPABASE_URL,
      publishableKey: SUPABASE_PUBLISHABLE_KEY,
      secretKey: SUPABASE_SECRET_KEY,
    });
    return;
  }

  const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
  let raw: string;
  try {
    raw = execSync('pnpm exec supabase status -o json', {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error('Local Supabase is not running. Start it with `pnpm db:start`.');
  }
  const status = JSON.parse(raw) as Record<string, string | undefined>;
  const url = status['API_URL'];
  const publishableKey = status['PUBLISHABLE_KEY'];
  const secretKey = status['SECRET_KEY'];
  if (!url || !publishableKey || !secretKey) {
    throw new Error('`supabase status` did not return API_URL / PUBLISHABLE_KEY / SECRET_KEY');
  }
  project.provide('supabase', { url, publishableKey, secretKey });
}
