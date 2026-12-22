-- =============================================================================
-- Skipped days, effort of a done day, and a review of a period.
--
--   * skip_reason: the user deliberately skips a day (sick, rest, other). The plan
--     does not move, the streak neither breaks nor grows, reminders ignore the task.
--   * effort: how hard a done day felt; feedback for adjusting the plan.
--   * get_review(from, to): every task of the period, including days for which no
--     entry exists because the app was not opened (entries are created lazily).
-- =============================================================================

create type public.skip_reason as enum ('sick', 'rest', 'other');
create type public.day_effort as enum ('easy', 'normal', 'hard');

alter table public.day_entries
  add column skip_reason public.skip_reason,
  add column effort      public.day_effort,
  add constraint day_entries_skip_not_done check (skip_reason is null or not done),
  add constraint day_entries_effort_done check (effort is null or done);

comment on column public.day_entries.skip_reason is
  'Set when the day was skipped on purpose; null = not skipped. Never set on a done day.';
comment on column public.day_entries.effort is
  'How hard the done day felt; optional.';

-- ---------------------------------------------------------------------------
-- get_day: + skip_reason, effort (return type changes -> drop + create).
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
  effort            public.day_effort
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
    de.effort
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
-- mark_done: + p_effort. Marking clears a skip; un-marking clears the effort.
-- ---------------------------------------------------------------------------
drop function public.mark_done(uuid, date, boolean, text, uuid);

create function public.mark_done(
  p_task_id uuid,
  p_date    date    default null,
  p_done    boolean default true,
  p_note    text    default null,
  p_effort  public.day_effort default null,
  p_user_id uuid    default null
)
returns table (
  entry_id              uuid,
  date                  date,
  done                  boolean,
  note                  text,
  description           text,
  changed               boolean,
  step_id               uuid,
  step_position         integer,
  step_consumed         boolean,
  step_reverted         boolean,
  next_step_position    integer,
  next_step_description text,
  effort                public.day_effort
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid        uuid := private.resolve_uid(p_user_id);
  v_today      date := private.user_today(v_uid);
  v_date       date := coalesce(p_date, v_today);
  v_task       public.tasks;
  v_starts_on  date;
  v_entry      public.day_entries;
  v_has_entry  boolean;
  v_step       public.plan_steps;
  v_has_step   boolean := false;
  v_consumed   boolean := false;
  v_reverted   boolean := false;
  v_changed    boolean := false;
  v_desc       text;
  v_note       text := nullif(btrim(p_note), '');
begin
  if v_date > v_today then
    raise exception 'Cannot change a future date (% > today %)', v_date, v_today using errcode = '22023';
  end if;

  v_task := private.lock_task(v_uid, p_task_id);

  select p.starts_on into v_starts_on from public.plans p where p.task_id = p_task_id;
  if p_done and v_starts_on is not null and v_date < v_starts_on then
    raise exception 'The plan starts on %; cannot mark % as done. Move the start date with update_plan to begin earlier.',
      v_starts_on, v_date using errcode = '22023';
  end if;

  select de.* into v_entry
  from public.day_entries de
  where de.task_id = p_task_id and de.date = v_date
  for update;
  v_has_entry := found;

  if p_done then
    if v_has_entry and v_entry.done then
      if (v_note is not null and v_note is distinct from v_entry.note)
        or (p_effort is not null and p_effort is distinct from v_entry.effort) then
        update public.day_entries de
        set note = coalesce(v_note, de.note),
            effort = coalesce(p_effort, de.effort)
        where de.id = v_entry.id
        returning de.* into v_entry;
        v_changed := true;
      end if;
    else
      if not exists (
        select 1 from public.day_entries de
        where de.task_id = p_task_id and de.date > v_date and de.done
      ) then
        select s.* into v_step
        from public.plans p
        join public.plan_steps s on s.plan_id = p.id
        where p.task_id = p_task_id and s.status = 'pending'
        order by s.position
        limit 1
        for update of s;
        v_has_step := found;
      end if;

      if v_has_step then
        update public.plan_steps s
        set status = 'done', done_at = now()
        where s.id = v_step.id
        returning s.* into v_step;
        v_consumed := true;
        v_desc := v_step.description;
      elsif v_has_entry then
        v_desc := v_entry.description_snapshot;
      else
        v_desc := v_task.title;
      end if;

      if v_has_entry then
        update public.day_entries de
        set done = true,
            done_at = now(),
            skip_reason = null, -- doing the task overrides an earlier skip
            effort = p_effort,
            note = coalesce(v_note, de.note),
            plan_step_id = case when v_consumed then v_step.id else de.plan_step_id end,
            description_snapshot = v_desc
        where de.id = v_entry.id
        returning de.* into v_entry;
      else
        insert into public.day_entries (user_id, task_id, date, plan_step_id, description_snapshot, done, done_at, note, effort)
        values (v_uid, p_task_id, v_date, case when v_consumed then v_step.id end, v_desc, true, now(), v_note, p_effort)
        returning * into v_entry;
        v_has_entry := true;
      end if;
      v_changed := true;
    end if;
  else
    if v_has_entry and v_entry.done then
      if v_entry.plan_step_id is not null then
        update public.plan_steps s
        set status = 'pending', done_at = null
        where s.id = v_entry.plan_step_id and s.status = 'done'
        returning s.* into v_step;
        v_reverted := found;
        v_has_step := v_reverted;
      end if;

      update public.day_entries de
      set done = false,
          done_at = null,
          effort = null,
          note = coalesce(v_note, de.note)
      where de.id = v_entry.id
      returning de.* into v_entry;
      v_changed := true;
    elsif v_has_entry and v_note is not null and v_note is distinct from v_entry.note then
      update public.day_entries de set note = v_note where de.id = v_entry.id
      returning de.* into v_entry;
      v_changed := true;
    end if;
  end if;

  return query
  select
    case when v_has_entry then v_entry.id end,
    v_date,
    coalesce(v_entry.done, false),
    v_entry.note,
    coalesce(v_entry.description_snapshot, v_task.title),
    v_changed,
    case when v_has_step then v_step.id end,
    case when v_has_step then v_step.position end,
    v_consumed,
    v_reverted,
    ns.position,
    ns.description,
    v_entry.effort
  from (select 1) as one
  left join lateral (
    select s.position, s.description
    from public.plans p
    join public.plan_steps s on s.plan_id = p.id
    where p.task_id = p_task_id and s.status = 'pending'
    order by s.position
    limit 1
  ) ns on true;
end;
$$;

-- ---------------------------------------------------------------------------
-- skip_day: skip a day on purpose, or take the skip back (p_skip = false).
-- Past days are allowed: that repairs a streak after the fact.
-- ---------------------------------------------------------------------------
create function public.skip_day(
  p_task_id uuid,
  p_date    date default null,
  p_skip    boolean default true,
  p_reason  public.skip_reason default 'other',
  p_note    text default null,
  p_user_id uuid default null
)
returns table (
  entry_id    uuid,
  date        date,
  skip_reason public.skip_reason,
  note        text,
  description text,
  changed     boolean
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid     uuid := private.resolve_uid(p_user_id);
  v_today   date := private.user_today(v_uid);
  v_date    date := coalesce(p_date, v_today);
  v_reason  public.skip_reason := case when p_skip then coalesce(p_reason, 'other') end;
  v_note    text := nullif(btrim(p_note), '');
  v_entry   public.day_entries;
  v_changed boolean := false;
begin
  if v_date > v_today then
    raise exception 'Cannot change a future date (% > today %)', v_date, v_today using errcode = '22023';
  end if;

  perform private.lock_task(v_uid, p_task_id);
  -- Creates the entries of the day with the same rules as the day view.
  if not exists (select 1 from public.get_day(v_date, v_uid) g where g.task_id = p_task_id) then
    raise exception 'Task % is not part of %', p_task_id, v_date using errcode = '22023';
  end if;

  select de.* into strict v_entry
  from public.day_entries de
  where de.task_id = p_task_id and de.date = v_date
  for update;

  if p_skip and v_entry.done then
    raise exception 'Task % is done on %; un-mark it before skipping', p_task_id, v_date using errcode = '22023';
  end if;

  if v_entry.skip_reason is distinct from v_reason
    or (v_note is not null and v_note is distinct from v_entry.note) then
    update public.day_entries de
    set skip_reason = v_reason,
        note = coalesce(v_note, de.note),
        -- Skipping stops a running timer; the time spent is kept.
        timer_elapsed_sec = case when p_skip then private.timer_elapsed(de, now()) else de.timer_elapsed_sec end,
        timer_started_at = case when p_skip then null else de.timer_started_at end
    where de.id = v_entry.id
    returning de.* into v_entry;
    v_changed := true;
  end if;

  return query select
    v_entry.id, v_entry.date, v_entry.skip_reason, v_entry.note, v_entry.description_snapshot, v_changed;
end;
$$;

-- ---------------------------------------------------------------------------
-- start_timer: a skipped day has no timer.
-- ---------------------------------------------------------------------------
create or replace function public.start_timer(p_task_id uuid, p_user_id uuid default null)
returns table (
  entry_id          uuid,
  timer_started_at  timestamptz,
  timer_elapsed_sec integer,
  limit_min         integer
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid   uuid := private.resolve_uid(p_user_id);
  v_today date := private.user_today(v_uid);
  v_task  public.tasks;
  v_entry public.day_entries;
begin
  v_task := private.lock_task(v_uid, p_task_id);
  -- Creates today's entries with the same rules as the day view.
  perform 1 from public.get_day(v_today, v_uid);

  select de.* into v_entry
  from public.day_entries de
  where de.task_id = p_task_id and de.date = v_today
  for update;
  if not found then
    raise exception 'Task % is not part of today', p_task_id using errcode = '22023';
  end if;
  if v_entry.done then
    raise exception 'Task % is already done today', p_task_id using errcode = '22023';
  end if;

  if v_entry.skip_reason is not null then
    raise exception 'Task % is skipped today', p_task_id using errcode = '22023';
  end if;

  if v_entry.timer_started_at is null then
    update public.day_entries de
    set timer_started_at = now(),
        -- Restarting under the limit re-arms the push; past the limit it was sent already.
        timer_notified_at = case
          when v_task.limit_min is not null and de.timer_elapsed_sec >= v_task.limit_min * 60
            then de.timer_notified_at
        end
    where de.id = v_entry.id
    returning de.* into v_entry;
  end if;

  return query select v_entry.id, v_entry.timer_started_at, v_entry.timer_elapsed_sec, v_task.limit_min;
end;
$$;

-- ---------------------------------------------------------------------------
-- collect_due_pushes: skipped tasks are not "not done".
-- ---------------------------------------------------------------------------
create or replace function public.collect_due_pushes(p_now timestamptz default now())
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_daily jsonb;
  v_limit jsonb;
  v_test  jsonb;
begin
  -- One collector at a time (overlapping cron runs, manual calls).
  perform pg_advisory_xact_lock(hashtext('plannery.collect_due_pushes'));

  with candidates as (
    select
      p.user_id,
      p.timezone as tz,
      (p_now at time zone p.timezone) as local_ts,
      (p_now at time zone p.timezone)::date as local_date,
      coalesce(ns.daily_time, time '17:00') as daily_time
    from public.profiles p
    left join public.notification_settings ns on ns.user_id = p.user_id
    where p.status = 'approved'
      and coalesce(ns.daily_enabled, true)
      and exists (select 1 from public.push_subscriptions s where s.user_id = p.user_id)
      and (ns.last_daily_sent_on is null
        or ns.last_daily_sent_on < (p_now at time zone p.timezone)::date)
  ),
  due as (
    select c.*
    from candidates c
    where c.local_ts >= c.local_date + c.daily_time
      and c.local_ts < c.local_date + c.daily_time + interval '3 hours'
  ),
  marked as (
    insert into public.notification_settings as ns (user_id, last_daily_sent_on)
    select d.user_id, d.local_date from due d
    on conflict (user_id) do update set last_daily_sent_on = excluded.last_daily_sent_on
    returning ns.user_id
  ),
  open_tasks as (
    select d.user_id, array_agg(t.title order by t.created_at, t.id) as titles
    from due d
    join public.tasks t on t.user_id = d.user_id
    left join public.plans pl on pl.task_id = t.id
    left join public.day_entries de on de.task_id = t.id and de.date = d.local_date
    where private.task_on_day(t, pl.starts_on, d.local_date, d.tz)
      and not coalesce(de.done, false)
      and de.skip_reason is null
    group by d.user_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'endpoint', s.endpoint,
      'p256dh', s.p256dh,
      'auth', s.auth,
      'payload', jsonb_build_object(
        'title', 'Задачи на сегодня',
        'body', 'Не выполнено: ' || case
          when cardinality(o.titles) <= 3 then array_to_string(o.titles, ', ')
          else array_to_string(o.titles[1:2], ', ') || ' и ещё ' || (cardinality(o.titles) - 2)
        end,
        'tag', 'daily',
        'url', '/'
      )
    ) order by s.created_at
  ), '[]'::jsonb)
  into v_daily
  from open_tasks o
  join public.push_subscriptions s on s.user_id = o.user_id;

  with due as (
    select de.id as entry_id, de.user_id, de.task_id, t.title, t.limit_min
    from public.day_entries de
    join public.tasks t on t.id = de.task_id
    join public.profiles p on p.user_id = de.user_id
    where de.timer_notified_at is null
      and (de.timer_started_at is not null or de.timer_elapsed_sec > 0)
      and not de.done
      and de.skip_reason is null
      and t.limit_min is not null
      and p.status = 'approved'
      and private.timer_elapsed(de, p_now) >= t.limit_min * 60
    for update of de
  ),
  marked as (
    update public.day_entries de
    set timer_notified_at = p_now
    from due
    where de.id = due.entry_id
    returning de.id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'endpoint', s.endpoint,
      'p256dh', s.p256dh,
      'auth', s.auth,
      'payload', jsonb_build_object(
        'title', d.title || ': время вышло',
        'body', private.format_minutes(d.limit_min) || ' — пора передохнуть',
        'tag', 'limit:' || d.task_id,
        'url', '/'
      )
    ) order by s.created_at
  ), '[]'::jsonb)
  into v_limit
  from due d
  join public.push_subscriptions s on s.user_id = d.user_id;

  with due as (
    update public.notification_settings ns
    set test_requested_at = null
    from public.profiles p
    where p.user_id = ns.user_id
      and p.status = 'approved'
      and ns.test_requested_at is not null
      and ns.test_requested_at > p_now - interval '10 minutes'
    returning ns.user_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'endpoint', s.endpoint,
      'p256dh', s.p256dh,
      'auth', s.auth,
      'payload', jsonb_build_object(
        'title', 'Plannery',
        'body', 'Уведомления работают',
        'tag', 'test',
        'url', '/settings'
      )
    ) order by s.created_at
  ), '[]'::jsonb)
  into v_test
  from due d
  join public.push_subscriptions s on s.user_id = d.user_id;

  return v_daily || v_limit || v_test;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_review: what happened between two dates (inclusive), per task.
-- The day filter is private.task_on_day(), i.e. the CURRENT schedule: earlier
-- schedules are not stored. Read-only: creates no entries.
-- Day status: done | skipped | missed | open (today, not done yet).
-- ---------------------------------------------------------------------------
create function public.get_review(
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
  v_uid   uuid := private.resolve_uid(p_user_id);
  v_tz    text := private.user_timezone(v_uid);
  v_today date := private.user_today(v_uid);
  v_to    date := least(coalesce(p_to, v_today), v_today);
  v_from  date := coalesce(p_from, v_to - 6);
  v_tasks jsonb;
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
      t.title,
      t.created_at,
      d.date,
      case
        when coalesce(de.done, false) then 'done'
        when de.skip_reason is not null then 'skipped'
        when d.date = v_today then 'open'
        else 'missed'
      end as status,
      de.description_snapshot,
      de.skip_reason,
      de.effort,
      de.note,
      case when de.id is null then 0 else private.timer_elapsed(de, now()) end as spent_sec
    from public.tasks t
    cross join lateral (
      select g::date as date from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') as g
    ) d
    left join public.plans pl on pl.task_id = t.id
    left join public.day_entries de on de.task_id = t.id and de.date = d.date
    where t.user_id = v_uid
      and (coalesce(de.done, false) or private.task_on_day(t, pl.starts_on, d.date, v_tz))
  ),
  per_task as (
    select
      x.task_id,
      x.created_at,
      jsonb_build_object(
        'task_id', x.task_id,
        'title', x.title,
        'done', count(*) filter (where x.status = 'done'),
        'skipped', count(*) filter (where x.status = 'skipped'),
        'missed', count(*) filter (where x.status = 'missed'),
        'open', count(*) filter (where x.status = 'open'),
        'effort', jsonb_build_object(
          'easy', count(*) filter (where x.effort = 'easy'),
          'normal', count(*) filter (where x.effort = 'normal'),
          'hard', count(*) filter (where x.effort = 'hard')
        ),
        'spent_min', sum(x.spent_sec) / 60,
        'days', jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'date', x.date,
            'status', x.status,
            'description', case when x.status = 'done' then x.description_snapshot end,
            'skip_reason', x.skip_reason,
            'effort', x.effort,
            'note', x.note
          )) order by x.date
        )
      ) as item
    from days x
    group by x.task_id, x.title, x.created_at
  )
  select coalesce(jsonb_agg(p.item order by p.created_at, p.task_id), '[]'::jsonb)
  into v_tasks
  from per_task p;

  return jsonb_build_object('from', v_from, 'to', v_to, 'tasks', v_tasks);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (start_timer and collect_due_pushes keep theirs: create or replace).
-- ---------------------------------------------------------------------------
revoke execute on function
  public.get_day(date, uuid),
  public.mark_done(uuid, date, boolean, text, public.day_effort, uuid),
  public.skip_day(uuid, date, boolean, public.skip_reason, text, uuid),
  public.get_review(date, date, uuid)
from public, anon;

grant execute on function
  public.get_day(date, uuid),
  public.mark_done(uuid, date, boolean, text, public.day_effort, uuid),
  public.skip_day(uuid, date, boolean, public.skip_reason, text, uuid),
  public.get_review(date, date, uuid)
to authenticated, service_role;
