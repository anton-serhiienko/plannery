-- =============================================================================
-- Pauses and weekly goals.
--
--   * pauses: a break from ALL tasks (vacation). On paused days no task is part of
--     the day, so there are no entries, reminders or misses, and streaks are kept.
--   * tasks.times_per_week: "3 times a week, any day". The task is part of every day
--     of schedule_days until the goal of the ISO week (Mon-Sun) is met, then it is
--     hidden until Monday. Its streak is counted in weeks.
--
-- Both rules live in private.task_on_day(), shared by the day view, the evening
-- reminder and the review.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- pauses
-- ---------------------------------------------------------------------------
create table public.pauses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  starts_on  date not null,
  ends_on    date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pauses_order check (ends_on is null or ends_on >= starts_on),
  constraint pauses_no_overlap exclude using gist (
    user_id extensions.gist_uuid_ops with =,
    daterange(starts_on, ends_on, '[]') with &&
  )
);

comment on table public.pauses is
  'Breaks from all tasks. Dates are local and inclusive; ends_on null = until further notice.';

create trigger pauses_updated_at before update on public.pauses
  for each row execute function private.set_updated_at();

alter table public.pauses enable row level security;
revoke all on public.pauses from anon, authenticated;
grant select, delete on public.pauses to authenticated;
grant insert (user_id, starts_on, ends_on) on public.pauses to authenticated;
grant update (starts_on, ends_on) on public.pauses to authenticated;
grant all on public.pauses to service_role;

create policy "pauses: read own" on public.pauses
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "pauses: insert own" on public.pauses
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "pauses: update own" on public.pauses
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()))
  with check (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "pauses: delete own" on public.pauses
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()));

-- ---------------------------------------------------------------------------
-- tasks.times_per_week
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column times_per_week integer,
  add constraint tasks_times_per_week_range
    check (times_per_week is null or times_per_week between 1 and cardinality(schedule_days));

comment on column public.tasks.times_per_week is
  'Weekly goal: done this many times per ISO week, on any of schedule_days. Null = every scheduled day.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function private.is_paused(p_uid uuid, p_date date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.pauses p
    where p.user_id = p_uid and p.starts_on <= p_date and (p.ends_on is null or p.ends_on >= p_date)
  );
$$;

-- Monday of the ISO week.
create function private.week_start(p_date date)
returns date
language sql
immutable
set search_path = ''
as $$
  select p_date - (extract(isodow from p_date)::integer - 1);
$$;

-- Done days of the task in the ISO week of p_date, optionally not counting one date.
create function private.week_done(p_task_id uuid, p_date date, p_except date default null)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.day_entries de
  where de.task_id = p_task_id
    and de.done
    and de.date between private.week_start(p_date) and private.week_start(p_date) + 6
    and de.date is distinct from p_except;
$$;

-- Is the task part of the given local date? + pauses and the weekly goal.
create or replace function private.task_on_day(p_task public.tasks, p_starts_on date, p_date date, p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_task.is_active
    and extract(isodow from p_date)::smallint = any (p_task.schedule_days)
    and (p_task.created_at at time zone p_tz)::date <= p_date
    and (p_starts_on is null or p_starts_on <= p_date)
    and not private.is_paused(p_task.user_id, p_date)
    and (p_task.times_per_week is null
      or private.week_done(p_task.id, p_date, p_date) < p_task.times_per_week);
$$;

-- Weeks of a weekly-goal task that overlap [p_from, p_to], since the task exists.
--   met    - the goal was reached;
--   open   - the current week, not reached yet;
--   exempt - not reached, but some scheduled day was unavailable (a pause, or the
--            task or its plan had not started): neutral for the streak;
--   missed - not reached.
create function private.task_weeks(
  p_task      public.tasks,
  p_starts_on date,
  p_from      date,
  p_to        date,
  p_today     date,
  p_tz        text
)
returns table (week_start date, done integer, status text)
language sql
stable
set search_path = ''
as $$
  select
    w.ws,
    d.done,
    case
      when d.done >= p_task.times_per_week then 'met'
      when p_today <= w.ws + 6 then 'open'
      when exists (
        select 1
        from generate_series(0, 6) as i
        where extract(isodow from w.ws + i)::smallint = any (p_task.schedule_days)
          and ((p_task.created_at at time zone p_tz)::date > w.ws + i
            or p_starts_on > w.ws + i
            or private.is_paused(p_task.user_id, w.ws + i))
      ) then 'exempt'
      else 'missed'
    end
  from generate_series(0, (private.week_start(least(p_to, p_today)) - private.week_start(p_from)) / 7) as n
  cross join lateral (select private.week_start(p_from) + n * 7 as ws) w
  cross join lateral (select private.week_done(p_task.id, w.ws) as done) d
  where p_task.times_per_week is not null
    and w.ws + 6 >= (p_task.created_at at time zone p_tz)::date;
$$;

-- ---------------------------------------------------------------------------
-- get_day: + times_per_week, week_done (return type changes -> drop + create).
-- ---------------------------------------------------------------------------
drop function public.get_day(date, uuid);

create function public.get_day(p_date date default null, p_user_id uuid default null)
returns table (
  task_id           uuid,
  title             text,
  duration_min      integer,
  schedule_days     smallint[],
  is_scheduled      boolean,
  date              date,
  entry_id          uuid,
  plan_step_id      uuid,
  step_position     integer,
  description       text,
  steps_total       integer,
  steps_done        integer,
  done              boolean,
  note              text,
  done_at           timestamptz,
  plan_starts_on    date,
  limit_min         integer,
  timer_started_at  timestamptz,
  timer_elapsed_sec integer,
  skip_reason       public.skip_reason,
  effort            public.day_effort,
  times_per_week    integer,
  week_done         integer
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid   uuid := private.resolve_uid(p_user_id);
  v_tz    text := private.user_timezone(v_uid);
  v_today date := private.user_today(v_uid);
  v_date  date := coalesce(p_date, v_today);
begin
  if v_date <= v_today then
    insert into public.day_entries as de (user_id, task_id, date, plan_step_id, description_snapshot)
    select t.user_id, t.id, v_date, cs.id, coalesce(cs.description, t.title)
    from public.tasks t
    left join public.plans pl on pl.task_id = t.id
    left join lateral (
      select s.id, s.description
      from public.plan_steps s
      where s.plan_id = pl.id and s.status = 'pending'
      order by s.position
      limit 1
    ) cs on true
    where t.user_id = v_uid
      and private.task_on_day(t, pl.starts_on, v_date, v_tz)
    on conflict on constraint day_entries_task_date_key do update
      set plan_step_id = excluded.plan_step_id,
          description_snapshot = excluded.description_snapshot
      where de.done = false
        and (de.plan_step_id is distinct from excluded.plan_step_id
          or de.description_snapshot is distinct from excluded.description_snapshot);
  end if;

  return query
  select
    t.id,
    t.title,
    t.duration_min,
    t.schedule_days,
    extract(isodow from v_date)::smallint = any (t.schedule_days),
    v_date,
    de.id,
    case when de.done then de.plan_step_id else coalesce(de.plan_step_id, cs.id) end,
    case when de.done then es.position else coalesce(es.position, cs.position) end,
    coalesce(de.description_snapshot, cs.description, t.title),
    coalesce(st.total, 0),
    coalesce(st.done_count, 0),
    coalesce(de.done, false),
    de.note,
    de.done_at,
    pl.starts_on,
    t.limit_min,
    de.timer_started_at,
    coalesce(de.timer_elapsed_sec, 0),
    de.skip_reason,
    de.effort,
    t.times_per_week,
    case when t.times_per_week is not null then private.week_done(t.id, v_date) end
  from public.tasks t
  left join public.plans pl on pl.task_id = t.id
  left join public.day_entries de on de.task_id = t.id and de.date = v_date
  left join public.plan_steps es on es.id = de.plan_step_id
  left join lateral (
    select s.id, s.description, s.position
    from public.plan_steps s
    where s.plan_id = pl.id and s.status = 'pending'
    order by s.position
    limit 1
  ) cs on true
  left join lateral (
    select count(*)::integer as total,
           (count(*) filter (where s.status = 'done'))::integer as done_count
    from public.plan_steps s
    where s.plan_id = pl.id
  ) st on true
  where t.user_id = v_uid
    and (coalesce(de.done, false) or private.task_on_day(t, pl.starts_on, v_date, v_tz))
  order by t.created_at, t.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_week_streak: consecutive weeks with the goal met. The current week counts
-- once met and does not break the streak before that. Null = no weekly goal.
-- ---------------------------------------------------------------------------
create function public.get_week_streak(p_task_id uuid, p_user_id uuid default null)
returns integer
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid    uuid := private.resolve_uid(p_user_id);
  v_tz     text := private.user_timezone(v_uid);
  v_today  date := private.user_today(v_uid);
  v_streak integer;
begin
  select case when t.times_per_week is not null then (
    with weeks as (
      select w.week_start, w.status
      from private.task_weeks(
        t, pl.starts_on,
        greatest((t.created_at at time zone v_tz)::date, v_today - 730), v_today, v_today, v_tz
      ) w
    )
    select count(*)::integer
    from weeks w
    where w.status = 'met'
      and not exists (select 1 from weeks m where m.status = 'missed' and m.week_start > w.week_start)
  ) end
  into v_streak
  from public.tasks t
  left join public.plans pl on pl.task_id = t.id
  where t.id = p_task_id and t.user_id = v_uid;

  if not found then
    raise exception 'Task % not found', p_task_id using errcode = 'P0002';
  end if;
  return v_streak;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_pause: at most one current or upcoming pause per user.
--   * p_until in the past records a past break (repairs streaks);
--   * otherwise the current or upcoming pause is replaced; without p_from a running
--     pause keeps its start ("extend it until Sunday").
-- Returns {pause: {starts_on, ends_on}, replaced: {...} | null}.
-- ---------------------------------------------------------------------------
create function public.set_pause(
  p_from    date default null,
  p_until   date default null,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid      uuid := private.resolve_uid(p_user_id);
  v_today    date := private.user_today(v_uid);
  v_cur      public.pauses;
  v_new      public.pauses;
  v_other    public.pauses;
  v_from     date;
  v_past     boolean := coalesce(p_until < v_today, false);
  v_replaced jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('plannery.pause:' || v_uid));

  select p.* into v_cur
  from public.pauses p
  where p.user_id = v_uid and (p.ends_on is null or p.ends_on >= v_today)
  order by p.starts_on
  limit 1;

  v_from := coalesce(p_from, case when v_cur.starts_on <= v_today then v_cur.starts_on end, v_today);
  if p_until < v_from then
    raise exception 'The pause ends (%) before it starts (%)', p_until, v_from using errcode = '22023';
  end if;
  if not v_past and v_cur.starts_on < v_today and v_from > v_today then
    raise exception 'A pause is active since %; end it before planning another one', v_cur.starts_on
      using errcode = '22023';
  end if;

  select p.* into v_other
  from public.pauses p
  where p.user_id = v_uid
    and (v_past or p.id is distinct from v_cur.id)
    and daterange(p.starts_on, p.ends_on, '[]') && daterange(v_from, p_until, '[]')
  limit 1;
  if found then
    raise exception 'The pause overlaps another one (% to %)', v_other.starts_on, coalesce(v_other.ends_on::text, 'open')
      using errcode = '22023';
  end if;

  if v_cur.id is not null and not v_past then
    v_replaced := jsonb_build_object('starts_on', v_cur.starts_on, 'ends_on', v_cur.ends_on);
    update public.pauses p set starts_on = v_from, ends_on = p_until where p.id = v_cur.id
    returning p.* into v_new;
  else
    insert into public.pauses (user_id, starts_on, ends_on) values (v_uid, v_from, p_until)
    returning * into v_new;
  end if;

  -- A pause that covers today stops running timers: no "take a break" push on vacation.
  if v_from <= v_today and not v_past then
    update public.day_entries de
    set timer_elapsed_sec = private.timer_elapsed(de, now()), timer_started_at = null
    where de.user_id = v_uid and de.timer_started_at is not null;
  end if;

  return jsonb_build_object(
    'pause', jsonb_build_object('starts_on', v_new.starts_on, 'ends_on', v_new.ends_on),
    'replaced', v_replaced
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- end_pause: tasks are back from today. A running pause ends yesterday; one that
-- started today or is still upcoming is deleted. Returns the pause as it was, or null.
-- ---------------------------------------------------------------------------
create function public.end_pause(p_user_id uuid default null)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid   uuid := private.resolve_uid(p_user_id);
  v_today date := private.user_today(v_uid);
  v_cur   public.pauses;
begin
  perform pg_advisory_xact_lock(hashtext('plannery.pause:' || v_uid));

  select p.* into v_cur
  from public.pauses p
  where p.user_id = v_uid and (p.ends_on is null or p.ends_on >= v_today)
  order by p.starts_on
  limit 1;
  if not found then
    return jsonb_build_object('ended', null);
  end if;

  if v_cur.starts_on >= v_today then
    delete from public.pauses p where p.id = v_cur.id;
  else
    update public.pauses p set ends_on = v_today - 1 where p.id = v_cur.id;
  end if;
  return jsonb_build_object(
    'ended', jsonb_build_object('starts_on', v_cur.starts_on, 'ends_on', v_cur.ends_on)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- get_review: + pauses of the period; weekly-goal tasks are judged by week.
-- For them a day that was not done is not a miss: such days are listed only when
-- they carry a note (status not_done), and "weeks" says whether the goal was met
-- (whole ISO weeks, even if the period starts or ends mid-week).
-- ---------------------------------------------------------------------------
create or replace function public.get_review(
  p_from    date default null,
  p_to      date default null,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid    uuid := private.resolve_uid(p_user_id);
  v_tz     text := private.user_timezone(v_uid);
  v_today  date := private.user_today(v_uid);
  v_to     date := least(coalesce(p_to, v_today), v_today);
  v_from   date := coalesce(p_from, v_to - 6);
  v_tasks  jsonb;
  v_pauses jsonb;
begin
  if v_from > v_to then
    raise exception 'The period is empty: % is after %', v_from, v_to using errcode = '22023';
  end if;
  if v_to - v_from > 91 then
    raise exception 'The period is too long: at most 92 days' using errcode = '22023';
  end if;

  with days as (
    select
      t.id as task_id,
      d.date,
      case
        when coalesce(de.done, false) then 'done'
        when de.skip_reason is not null then 'skipped'
        when d.date = v_today then 'open'
        when t.times_per_week is not null then 'not_done'
        else 'missed'
      end as status,
      de.description_snapshot,
      de.skip_reason,
      de.effort,
      de.note,
      case when de.id is null then 0 else private.timer_elapsed(de, now()) end as spent_sec
    from public.tasks t
    cross join lateral (
      select v_from + n as date from generate_series(0, v_to - v_from) as n
    ) d
    left join public.plans pl on pl.task_id = t.id
    left join public.day_entries de on de.task_id = t.id and de.date = d.date
    where t.user_id = v_uid
      and (coalesce(de.done, false) or private.task_on_day(t, pl.starts_on, d.date, v_tz))
  ),
  per_task as (
    select
      x.task_id,
      count(*) filter (where x.status = 'done') as done,
      count(*) filter (where x.status = 'skipped') as skipped,
      count(*) filter (where x.status = 'missed') as missed,
      count(*) filter (where x.status = 'open') as open,
      count(*) filter (where x.effort = 'easy') as easy,
      count(*) filter (where x.effort = 'normal') as normal,
      count(*) filter (where x.effort = 'hard') as hard,
      sum(x.spent_sec) / 60 as spent_min,
      jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'date', x.date,
          'status', x.status,
          'description', case when x.status = 'done' then x.description_snapshot end,
          'skip_reason', x.skip_reason,
          'effort', x.effort,
          'note', x.note
        )) order by x.date
      ) filter (where x.status <> 'not_done' or x.note is not null) as days
    from days x
    group by x.task_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'task_id', t.id,
      'title', t.title,
      'done', coalesce(a.done, 0),
      'skipped', coalesce(a.skipped, 0),
      'missed', coalesce(a.missed, 0),
      'open', coalesce(a.open, 0),
      'effort', jsonb_build_object(
        'easy', coalesce(a.easy, 0), 'normal', coalesce(a.normal, 0), 'hard', coalesce(a.hard, 0)
      ),
      'spent_min', coalesce(a.spent_min, 0),
      'days', coalesce(a.days, '[]'::jsonb)
    )
    || case when w.weeks is null then '{}'::jsonb
         else jsonb_build_object('times_per_week', t.times_per_week, 'weeks', w.weeks) end
    order by t.created_at, t.id
  ), '[]'::jsonb)
  into v_tasks
  from public.tasks t
  left join public.plans pl on pl.task_id = t.id
  left join per_task a on a.task_id = t.id
  left join lateral (
    select jsonb_agg(
      jsonb_build_object('week_start', tw.week_start, 'done', tw.done, 'status', tw.status) order by tw.week_start
    ) as weeks
    from private.task_weeks(t, pl.starts_on, v_from, v_to, v_today, v_tz) tw
    where t.is_active or a.task_id is not null
  ) w on true
  where t.user_id = v_uid
    and (a.task_id is not null or w.weeks is not null);

  select coalesce(jsonb_agg(
    jsonb_build_object('starts_on', p.starts_on, 'ends_on', p.ends_on) order by p.starts_on
  ), '[]'::jsonb)
  into v_pauses
  from public.pauses p
  where p.user_id = v_uid and p.starts_on <= v_to and (p.ends_on is null or p.ends_on >= v_from);

  return jsonb_build_object('from', v_from, 'to', v_to, 'tasks', v_tasks, 'pauses', v_pauses);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function
  public.get_day(date, uuid),
  public.get_week_streak(uuid, uuid),
  public.set_pause(date, date, uuid),
  public.end_pause(uuid)
from public, anon;

grant execute on function
  public.get_day(date, uuid),
  public.get_week_streak(uuid, uuid),
  public.set_pause(date, date, uuid),
  public.end_pause(uuid)
to authenticated, service_role;

-- Helpers created in this migration.
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.dispatch_pushes() from authenticated, service_role;
