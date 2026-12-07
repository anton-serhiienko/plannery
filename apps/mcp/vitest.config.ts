import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Reuses packages/db's setup: reads local Supabase URL/keys via `supabase status`.
    globalSetup: ['../../packages/db/test/integration/global-setup.ts'],
    testTimeout: 20_000,
    fileParallelism: false,
  },
});
