-- =============================================================================
-- Access control
--   * Users: sign-up is open, but a new account stays 'pending' until the admin
--     approves it. Pending/blocked users see no data and cannot call RPCs.
--   * Admin: a single user (profiles.is_admin), never settable through the API.
--   * OAuth apps (dynamic client registration): a token issued to an app only
--     works once the admin approved that app. Enforced in RLS via the JWT
--     client_id claim, so it holds even if the consent page is bypassed
--     (Supabase skips consent for apps the user approved before).
-- =============================================================================

create type public.approval_status as enum ('pending', 'approved', 'blocked');

alter table public.profiles
  add column status      public.approval_status not null default 'pending',
  add column is_admin    boolean not null default false,
  add column decided_at  timestamptz;

-- Users that existed before sign-up was opened were created by the owner: trust them.
update public.profiles set status = 'approved', decided_at = now();

-- Exactly one admin at most.
create unique index profiles_single_admin_idx on public.profiles ((true)) where is_admin;

-- Bootstrap: the earliest user becomes the admin if there is none yet
-- (in the cloud project that is the owner; locally the seed sets it).
update public.profiles p
set is_admin = true
where p.user_id = (select u.id from auth.users u order by u.created_at, u.id limit 1)
  and not exists (select 1 from public.profiles a where a.is_admin);

-- Users may change their timezone, never their status or admin flag.
revoke update on public.profiles from authenticated;
grant update (timezone) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- OAuth app approvals (one row per auth.oauth_clients entry that was decided)
-- ---------------------------------------------------------------------------
create table public.oauth_client_approvals (
  client_id  uuid primary key references auth.oauth_clients (id) on delete cascade,
  status     public.approval_status not null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz not null default now()
);

alter table public.oauth_client_approvals enable row level security;
-- No policies: only security-definer functions below touch this table.
revoke all on public.oauth_client_approvals from anon, authenticated;
grant all on public.oauth_client_approvals to service_role;

-- ---------------------------------------------------------------------------
-- Gate used by RLS and RPCs
-- ---------------------------------------------------------------------------

create function private.client_approved(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.oauth_client_approvals a
    where a.client_id::text = p_client_id and a.status = 'approved'
  );
$$;

-- True when the signed-in user is approved and, for tokens issued to an OAuth
-- app, that app is approved too. Regular app sessions carry no client_id.
create function private.request_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
      (select p.status = 'approved' from public.profiles p where p.user_id = auth.uid()),
      false
    )
    and (
      nullif(auth.jwt() ->> 'client_id', '') is null
      or private.client_approved(auth.jwt() ->> 'client_id')
    );
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_admin and p.status = 'approved' from public.profiles p where p.user_id = auth.uid()),
    false
  )
  -- Admin actions are not available to OAuth apps, only to the admin's own session.
  and nullif(auth.jwt() ->> 'client_id', '') is null;
$$;

-- Authenticated callers must pass the gate; service-role calls (no auth.uid()) keep
-- the explicit p_user_id contract.
create or replace function private.resolve_uid(p_user_id uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
begin
  if v_auth is not null then
    if p_user_id is not null and p_user_id <> v_auth then
      raise exception 'p_user_id does not match the signed-in user' using errcode = '42501';
    end if;
    if not private.request_allowed() then
      raise exception 'Access not approved yet (account or app is pending approval)' using errcode = '42501';
    end if;
    return v_auth;
  end if;
  if p_user_id is null then
    raise exception 'p_user_id is required for service calls' using errcode = '22023';
  end if;
  return p_user_id;
end;
$$;

-- Owner-only policies now also require the gate. Evaluated once per statement.
do $$
declare
  t text;
begin
  foreach t in array array['tasks', 'plans', 'plan_steps', 'day_entries'] loop
    execute format('drop policy %I on public.%I', t || ': read own', t);
    execute format('drop policy %I on public.%I', t || ': insert own', t);
    execute format('drop policy %I on public.%I', t || ': update own', t);
    execute format('drop policy %I on public.%I', t || ': delete own', t);

    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()) and (select private.request_allowed()))',
      t || ': read own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()) and (select private.request_allowed()))',
      t || ': insert own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid()) and (select private.request_allowed())) with check (user_id = (select auth.uid()) and (select private.request_allowed()))',
      t || ': update own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()) and (select private.request_allowed()))',
      t || ': delete own', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Functions for the app
-- ---------------------------------------------------------------------------

-- Status of an OAuth app, for the consent page. 'pending' when never decided.
create function public.oauth_client_status(p_client_id uuid)
returns public.approval_status
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select a.status from public.oauth_client_approvals a where a.client_id = p_client_id),
    'pending'::public.approval_status
  )
  where auth.uid() is not null;
$$;

create function public.admin_list_users()
returns table (
  user_id    uuid,
  email      text,
  status     public.approval_status,
  is_admin   boolean,
  created_at timestamptz,
  decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
  select u.id, u.email::text, p.status, p.is_admin, u.created_at, p.decided_at
  from auth.users u
  join public.profiles p on p.user_id = u.id
  order by (p.status = 'pending') desc, u.created_at desc;
end;
$$;

create function public.admin_set_user_status(p_user_id uuid, p_status public.approval_status)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'The admin cannot change their own status' using errcode = '22023';
  end if;
  update public.profiles p set status = p_status, decided_at = now() where p.user_id = p_user_id;
  if not found then
    raise exception 'User % not found', p_user_id using errcode = 'P0002';
  end if;
end;
$$;

create function public.admin_list_oauth_clients()
returns table (
  client_id         uuid,
  client_name       text,
  client_uri        text,
  redirect_uris     text,
  registration_type text,
  created_at        timestamptz,
  status            public.approval_status,
  decided_at        timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return query
  select c.id, c.client_name, c.client_uri, c.redirect_uris, c.registration_type::text, c.created_at,
         coalesce(a.status, 'pending'::public.approval_status), a.decided_at
  from auth.oauth_clients c
  left join public.oauth_client_approvals a on a.client_id = c.id
  where c.deleted_at is null
  order by (coalesce(a.status, 'pending') = 'pending') desc, c.created_at desc;
end;
$$;

create function public.admin_set_oauth_client_status(p_client_id uuid, p_status public.approval_status)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.oauth_clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'OAuth client % not found', p_client_id using errcode = 'P0002';
  end if;
  insert into public.oauth_client_approvals (client_id, status, decided_by, decided_at)
  values (p_client_id, p_status, auth.uid(), now())
  on conflict (client_id) do update
    set status = excluded.status, decided_by = excluded.decided_by, decided_at = excluded.decided_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function
  public.oauth_client_status(uuid),
  public.admin_list_users(),
  public.admin_set_user_status(uuid, public.approval_status),
  public.admin_list_oauth_clients(),
  public.admin_set_oauth_client_status(uuid, public.approval_status)
from public, anon;

grant execute on function
  public.oauth_client_status(uuid),
  public.admin_list_users(),
  public.admin_set_user_status(uuid, public.approval_status),
  public.admin_list_oauth_clients(),
  public.admin_set_oauth_client_status(uuid, public.approval_status)
to authenticated;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
