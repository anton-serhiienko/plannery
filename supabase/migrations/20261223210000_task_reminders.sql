-- =============================================================================
-- Per-task reminders, "Done" in a notification, number on the app icon.
--
--   * tasks.remind_at: a push about this task at a local time of its own. The general
--     evening reminder stays and still lists the task while it is not done.
--   * Push payloads get two optional fields:
--       open - how many tasks of the day are not done (the badge on the app icon);
--       done - {task_id, date}, only when the notification is about ONE task: the
--              service worker shows a "Done" button that marks exactly that day.
-- =============================================================================

alter table public.tasks
  add column remind_at time,
  add column last_reminded_on date;

comment on column public.tasks.remind_at is
  'Local time of the reminder about this task, on the days it is part of. Null = only the evening reminder.';
comment on column public.tasks.last_reminded_on is
  'Local date of the last reminder; written by the dispatcher and private.rearm_task_reminder().';

-- A new time counts from its next occurrence: today if it is still ahead, otherwise
-- tomorrow (no push right after saving a time that has already passed).
create function private.rearm_task_reminder()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_local timestamp;
begin
  if tg_op = 'UPDATE' and new.remind_at is not distinct from old.remind_at then
    return new;
  end if;
  v_local := now() at time zone private.user_timezone(new.user_id);
  new.last_reminded_on := case when v_local::time >= new.remind_at then v_local::date end;
  return new;
end;
$$;

create trigger tasks_rearm_reminder before insert or update of remind_at on public.tasks
  for each row execute function private.rearm_task_reminder();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Tasks of the day that are neither done nor skipped, with the current step.
create function private.open_tasks(p_uid uuid, p_date date, p_tz text)
returns table (task_id uuid, title text, step text, created_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select t.id, t.title, cs.description, t.created_at
  from public.tasks t
  left join public.plans pl on pl.task_id = t.id
  left join public.day_entries de on de.task_id = t.id and de.date = p_date
  left join lateral (
    select s.description
    from public.plan_steps s
    where s.plan_id = pl.id and s.status = 'pending'
    order by s.position
    limit 1
  ) cs on true
  where t.user_id = p_uid
    and private.task_on_day(t, pl.starts_on, p_date, p_tz)
    and not coalesce(de.done, false)
    and de.skip_reason is null;
$$;

create function private.open_count(p_uid uuid, p_date date, p_tz text)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer from private.open_tasks(p_uid, p_date, p_tz);
$$;

-- One message for one device. p_task_id + p_date add the "Done" button.
-- Titles are cut: the Worker rejects a whole batch with a title over 200 characters.
create function private.push_message(
  p_sub     public.push_subscriptions,
  p_title   text,
  p_body    text,
  p_tag     text,
  p_url     text,
  p_open    integer default null,
  p_task_id uuid default null,
  p_date    date default null
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'endpoint', p_sub.endpoint,
    'p256dh', p_sub.p256dh,
    'auth', p_sub.auth,
    'payload', jsonb_strip_nulls(jsonb_build_object(
      'title', left(p_title, 200),
      'body', p_body,
      'tag', p_tag,
      'url', p_url,
      'open', p_open,
      'done', case when p_task_id is not null and p_date is not null
        then jsonb_build_object('task_id', p_task_id, 'date', p_date) end
    ))
  );
$$;

-- ---------------------------------------------------------------------------
-- collect_due_pushes: + task reminders, open and done in the payload.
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
  v_task  jsonb;
  v_limit jsonb;
  v_test  jsonb;
begin
  -- One collector at a time (overlapping cron runs, manual calls).
  perform pg_advisory_xact_lock(hashtext('plannery.collect_due_pushes'));

  -- 1. The evening reminder about everything that is not done.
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
    select
      d.user_id,
      d.local_date,
      array_agg(o.title order by o.created_at, o.task_id) as titles,
      array_agg(o.task_id) as ids
    from due d
    cross join lateral private.open_tasks(d.user_id, d.local_date, d.tz) o
    group by d.user_id, d.local_date
  )
  select coalesce(jsonb_agg(
    private.push_message(
      s,
      'Задачи на сегодня',
      'Не выполнено: ' || case
        when cardinality(o.titles) <= 3 then array_to_string(o.titles, ', ')
        else array_to_string(o.titles[1:2], ', ') || ' и ещё ' || (cardinality(o.titles) - 2)
      end,
      'daily',
      '/',
      cardinality(o.titles),
      case when cardinality(o.ids) = 1 then o.ids[1] end,
      o.local_date
    ) order by s.created_at
  ), '[]'::jsonb)
  into v_daily
  from open_tasks o
  join public.push_subscriptions s on s.user_id = o.user_id;

  -- 2. Reminders of single tasks at their own time (same 3-hour window).
  with candidates as (
    select
      t.id as task_id,
      t.user_id,
      t.remind_at,
      t.last_reminded_on,
      p.timezone as tz,
      (p_now at time zone p.timezone) as local_ts,
      (p_now at time zone p.timezone)::date as local_date
    from public.tasks t
    join public.profiles p on p.user_id = t.user_id
    where t.remind_at is not null
      and t.is_active
      and p.status = 'approved'
      and exists (select 1 from public.push_subscriptions s where s.user_id = t.user_id)
  ),
  due as (
    select c.*
    from candidates c
    where (c.last_reminded_on is null or c.last_reminded_on < c.local_date)
      and c.local_ts >= c.local_date + c.remind_at
      and c.local_ts < c.local_date + c.remind_at + interval '3 hours'
  ),
  marked as (
    update public.tasks t
    set last_reminded_on = d.local_date
    from due d
    where t.id = d.task_id
    returning t.id
  )
  select coalesce(jsonb_agg(
    private.push_message(
      s,
      o.title,
      coalesce(left(o.step, 300), 'Пора заняться'),
      'task:' || o.task_id,
      '/',
      private.open_count(d.user_id, d.local_date, d.tz),
      o.task_id,
      d.local_date
    ) order by d.remind_at, o.created_at, s.created_at
  ), '[]'::jsonb)
  into v_task
  from due d
  cross join lateral private.open_tasks(d.user_id, d.local_date, d.tz) o
  join public.push_subscriptions s on s.user_id = d.user_id
  where o.task_id = d.task_id;

  -- 3. Timers that reached the daily limit.
  with due as (
    select de.id as entry_id, de.user_id, de.task_id, de.date, t.title, t.limit_min, p.timezone as tz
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
    private.push_message(
      s,
      left(d.title, 180) || ': время вышло',
      private.format_minutes(d.limit_min) || ' — пора передохнуть',
      'limit:' || d.task_id,
      '/',
      private.open_count(d.user_id, (p_now at time zone d.tz)::date, d.tz),
      d.task_id,
      d.date
    ) order by s.created_at
  ), '[]'::jsonb)
  into v_limit
  from due d
  join public.push_subscriptions s on s.user_id = d.user_id;

  -- 4. Test messages requested from the settings.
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
    private.push_message(s, 'Plannery', 'Уведомления работают', 'test', '/settings') order by s.created_at
  ), '[]'::jsonb)
  into v_test
  from due d
  join public.push_subscriptions s on s.user_id = d.user_id;

  return v_daily || v_task || v_limit || v_test;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (collect_due_pushes keeps its own: create or replace).
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.dispatch_pushes() from authenticated, service_role;
