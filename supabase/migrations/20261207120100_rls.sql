-- =============================================================================
-- Row Level Security + explicit grants.
-- * authenticated: own rows only (user_id = auth.uid()).
-- * anon: nothing.
-- * service_role (secret key, used by the MCP server): bypasses RLS by design;
--   the server must scope every query by its OWNER_USER_ID.
-- =============================================================================

alter table public.profiles    enable row level security;
alter table public.tasks       enable row level security;
alter table public.plans       enable row level security;
alter table public.plan_steps  enable row level security;
alter table public.day_entries enable row level security;

revoke all on public.profiles, public.tasks, public.plans, public.plan_steps, public.day_entries
  from anon, authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete
  on public.tasks, public.plans, public.plan_steps, public.day_entries
  to authenticated;
grant all on public.profiles, public.tasks, public.plans, public.plan_steps, public.day_entries
  to service_role;

-- profiles -------------------------------------------------------------------
create policy "profiles: read own" on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- tasks / plans / plan_steps / day_entries: identical owner-only policies ----
do $$
declare
  t text;
begin
  foreach t in array array['tasks', 'plans', 'plan_steps', 'day_entries'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))',
      t || ': read own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))',
      t || ': insert own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t || ': update own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))',
      t || ': delete own', t);
  end loop;
end;
$$;

-- private schema: callable from public RPCs (security invoker), not from the API.
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
