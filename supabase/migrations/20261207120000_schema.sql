-- =============================================================================
-- Plannery: core schema
-- Every table carries user_id so RLS stays a simple `user_id = auth.uid()`.
-- Composite foreign keys (child.parent_id, child.user_id) -> parent(id, user_id)
-- guarantee a row can never point at a parent owned by another user.
-- =============================================================================

create schema if not exists private;
comment on schema private is 'Internal helpers. Not exposed through the Data API.';

create type public.step_status as enum ('pending', 'done', 'skipped');

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- ISO weekdays 1 (Mon) .. 7 (Sun), non-empty, no duplicates.
create function private.is_valid_schedule(days smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select days is not null
    and cardinality(days) between 1 and 7
    and days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]
    and cardinality(days) = (select count(distinct d) from unnest(days) as d);
$$;

create function private.is_valid_timezone(tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from pg_catalog.pg_timezone_names where name = tz);
$$;

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles: per-user settings (one row per auth user, created by trigger)
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  timezone   text not null default 'Europe/Kyiv',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_timezone_valid check (private.is_valid_timezone(timezone))
);

-- ---------------------------------------------------------------------------
-- tasks: a recurring habit ("Spanish, 20 min")
-- ---------------------------------------------------------------------------
create table public.tasks (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title         text not null,
  duration_min  integer,
  schedule_days smallint[] not null default array[1, 2, 3, 4, 5, 6, 7]::smallint[],
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint tasks_id_user_key unique (id, user_id),
  constraint tasks_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint tasks_duration_range check (duration_min is null or duration_min between 1 and 1440),
  constraint tasks_schedule_valid check (private.is_valid_schedule(schedule_days))
);
create index tasks_user_id_idx on public.tasks (user_id, created_at);

-- ---------------------------------------------------------------------------
-- plans: at most one plan per task
-- ---------------------------------------------------------------------------
create table public.plans (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid(),
  task_id    uuid not null,
  goal       text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plans_task_key unique (task_id),
  constraint plans_id_user_key unique (id, user_id),
  constraint plans_task_fk foreign key (task_id, user_id)
    references public.tasks (id, user_id) on delete cascade,
  constraint plans_goal_len check (goal is null or char_length(goal) <= 2000)
);

-- ---------------------------------------------------------------------------
-- plan_steps: ordered steps; the current step is the first 'pending' one
-- ---------------------------------------------------------------------------
create table public.plan_steps (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid(),
  plan_id     uuid not null,
  position    integer not null,
  description text not null,
  status      public.step_status not null default 'pending',
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Deferrable so reorder operations can pass through temporary duplicates.
  constraint plan_steps_plan_position_key unique (plan_id, position) deferrable initially immediate,
  constraint plan_steps_id_user_key unique (id, user_id),
  constraint plan_steps_plan_fk foreign key (plan_id, user_id)
    references public.plans (id, user_id) on delete cascade,
  constraint plan_steps_position_positive check (position >= 1),
  constraint plan_steps_description_len check (char_length(btrim(description)) between 1 and 2000),
  constraint plan_steps_done_at_consistent check ((status = 'done') = (done_at is not null))
);
create index plan_steps_current_idx on public.plan_steps (plan_id, position) where status = 'pending';

-- ---------------------------------------------------------------------------
-- day_entries: one row per task per local date, created lazily.
-- description_snapshot is refreshed while the day is not done and frozen on done.
-- ---------------------------------------------------------------------------
create table public.day_entries (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null default auth.uid(),
  task_id              uuid not null,
  date                 date not null,
  plan_step_id         uuid,
  description_snapshot text not null,
  done                 boolean not null default false,
  note                 text,
  done_at              timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint day_entries_task_date_key unique (task_id, date),
  constraint day_entries_task_fk foreign key (task_id, user_id)
    references public.tasks (id, user_id) on delete cascade,
  -- Deleting a step keeps the history row (snapshot) and only clears the link.
  constraint day_entries_step_fk foreign key (plan_step_id, user_id)
    references public.plan_steps (id, user_id) on delete set null (plan_step_id),
  constraint day_entries_note_len check (note is null or char_length(note) <= 4000),
  constraint day_entries_done_at_consistent check (done = (done_at is not null))
);
create index day_entries_user_date_idx on public.day_entries (user_id, date);
create index day_entries_step_idx on public.day_entries (plan_step_id) where plan_step_id is not null;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger tasks_updated_at before update on public.tasks
  for each row execute function private.set_updated_at();
create trigger plans_updated_at before update on public.plans
  for each row execute function private.set_updated_at();
create trigger plan_steps_updated_at before update on public.plan_steps
  for each row execute function private.set_updated_at();
create trigger day_entries_updated_at before update on public.day_entries
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Create a profile for every new auth user
-- ---------------------------------------------------------------------------
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();
