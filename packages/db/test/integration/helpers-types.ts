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
