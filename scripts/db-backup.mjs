#!/usr/bin/env node
// Dumps the cloud database into <out>/{roles,schema,data}.sql (the layout Supabase's
// restore guide expects).
//
//   pnpm db:backup                      # linked project (supabase link), no password needed
//   SUPABASE_DB_URL=... node scripts/db-backup.mjs --out backup   # CI: session pooler URL
//
// Env:
//   SUPABASE_DB_URL  Postgres URL (session pooler). Never printed.
//   SUPABASE_CLI     Command to run the CLI (default: "pnpm exec supabase"; CI: "supabase").
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = resolve(outFlag >= 0 && args[outFlag + 1] ? args[outFlag + 1] : join('backups', stamp));
mkdirSync(outDir, { recursive: true });

const cli = (process.env.SUPABASE_CLI ?? 'pnpm exec supabase').split(' ');
const dbUrl = process.env.SUPABASE_DB_URL;
const isWindows = process.platform === 'win32';
if (dbUrl && isWindows) {
  // Windows needs a shell to run pnpm.cmd, and a shell would mangle special characters in the URL.
  console.error('SUPABASE_DB_URL is not supported on Windows; run without it to use the linked project.');
  process.exit(1);
}
const target = dbUrl ? `--remote=${dbUrl}` : '--remote';

const dumps = [
  // Cluster roles (custom roles only; Supabase-managed ones are skipped by the CLI).
  { file: 'roles.sql', flags: ['--role-only'] },
  // Our schemas: tables, RLS policies, functions, grants.
  { file: 'schema.sql', flags: ['--schema', 'public,private'] },
  // Data incl. auth users/identities and OAuth clients (needed by our foreign keys).
  // Live credentials (sessions, refresh tokens, one-time tokens, in-flight OAuth/MFA
  // state) and the audit log are skipped: not needed to restore, dangerous if leaked.
  {
    file: 'data.sql',
    flags: [
      '--data-only',
      '--use-copy',
      '--schema',
      'public,auth',
      '-x',
      [
        'auth.sessions',
        'auth.refresh_tokens',
        'auth.one_time_tokens',
        'auth.flow_state',
        'auth.audit_log_entries',
        'auth.mfa_challenges',
        'auth.mfa_amr_claims',
        'auth.oauth_authorizations',
        'auth.oauth_client_states',
        'auth.saml_relay_states',
        'auth.webauthn_challenges',
        // Push endpoints + keys let anyone message the device; users re-subscribe after a restore.
        'public.push_subscriptions',
      ].join(','),
    ],
  },
];

for (const { file, flags } of dumps) {
  const path = join(outDir, file);
  const argv = [...cli, 'db', 'dump', target, ...flags, '-f', path];
  const options = { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' };
  // On Windows all parts are fixed strings (no URL), so a quoted command line is safe.
  const result = isWindows
    ? spawnSync(argv.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '), { ...options, shell: true })
    : spawnSync(argv[0], argv.slice(1), options);
  if (result.status !== 0) {
    // stderr may echo the target; strip anything that looks like a connection string.
    const stderr = (result.stderr ?? '').replace(/postgres(?:ql)?:\/\/\S+/g, '<db-url>');
    console.error(`db dump failed for ${file}:\n${stderr.slice(-2000)}`);
    process.exit(1);
  }
  console.log(`wrote ${file} (${statSync(path).size} bytes)`);
}
console.log(`backup directory: ${outDir}`);
