-- =============================================================================
-- Notifications: web push subscriptions, a daily reminder, and an optional
-- daily time limit per task with a start/stop timer.
--
-- Delivery path (no secret key anywhere):
--   pg_cron, every minute -> private.dispatch_pushes() (runs as postgres, so it can
--   see every user's rows) -> picks what is due and marks it as sent in one
--   transaction -> if anything is due, pg_net POSTs the messages to the Worker's
--   /internal/push with a shared secret -> the Worker encrypts (Web Push, VAPID)
--   and forwards them to the push services. The Worker has no database access.
--
-- The hook URL and secret live in Vault (push_hook_url, push_hook_secret) and are
-- set by hand per environment, never in migrations (the repository is public).
-- Without them dispatch_pushes() does nothing: nothing is collected or marked.
-- =============================================================================

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column limit_min integer,
  add constraint tasks_limit_range check (limit_min is null or limit_min between 1 and 1440);

comment on column public.tasks.limit_min is
  'Optional daily time cap in minutes. When the day''s timer reaches it, a "take a break" push is sent.';

alter table public.day_entries
  add column timer_started_at  timestamptz,
  add column timer_elapsed_sec integer not null default 0,
  add column timer_notified_at timestamptz,
  add constraint day_entries_timer_elapsed_nonneg check (timer_elapsed_sec >= 0);

comment on column public.day_entries.timer_started_at is
  'Set while the timer runs. Elapsed time = timer_elapsed_sec + (now - timer_started_at).';
comment on column public.day_entries.timer_notified_at is
  'When the limit push was queued; at most one per entry.';

create index day_entries_running_timer_idx on public.day_entries (timer_started_at)
  where timer_started_at is not null and timer_notified_at is null;

-- ---------------------------------------------------------------------------
-- push_subscriptions: one row per browser/device (PushSubscription.toJSON()).
-- Written only through save_push_subscription(): an endpoint belongs to the user
-- who subscribed on that device last.
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint   text not null,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_key unique (endpoint),
  constraint push_subscriptions_endpoint_valid
    check (endpoint ~ '^https://' and char_length(endpoint) <= 2048),
  constraint push_subscriptions_keys_len
    check (char_length(p256dh) between 1 and 200 and char_length(auth) between 1 and 100)
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

create trigger push_subscriptions_updated_at before update on public.push_subscriptions
  for each row execute function private.set_updated_at();

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

create policy "push_subscriptions: read own" on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "push_subscriptions: delete own" on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()));

-- ---------------------------------------------------------------------------
-- notification_settings: no row = defaults (daily reminder on, 17:00).
-- last_daily_sent_on is written only by the dispatcher; test_requested_at by
-- request_test_push() and the dispatcher.
-- ---------------------------------------------------------------------------
create table public.notification_settings (
  user_id            uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  daily_enabled      boolean not null default true,
  daily_time         time not null default '17:00',
  last_daily_sent_on date,
  test_requested_at  timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create trigger notification_settings_updated_at before update on public.notification_settings
  for each row execute function private.set_updated_at();

alter table public.notification_settings enable row level security;
revoke all on public.notification_settings from anon, authenticated;
grant select on public.notification_settings to authenticated;
grant insert (user_id, daily_enabled, daily_time, test_requested_at) on public.notification_settings to authenticated;
grant update (daily_enabled, daily_time, test_requested_at) on public.notification_settings to authenticated;
grant all on public.notification_settings to service_role;

create policy "notification_settings: read own" on public.notification_settings
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "notification_settings: insert own" on public.notification_settings
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.request_allowed()));
create policy "notification_settings: update own" on public.notification_settings
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.request_allowed()))
  with check (user_id = (select auth.uid()) and (select private.request_allowed()));

-- ---------------------------------------------------------------------------
-- Ids of pg_net requests whose responses are still to be read (dead endpoints).
-- ---------------------------------------------------------------------------
create table private.push_requests (
  id         bigint primary key,
  created_at timestamptz not null default now()
);
alter table private.push_requests enable row level security;
revoke all on private.push_requests from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Is the task part of the given local date? The single definition used by the
-- day view and by the daily reminder.
create function private.task_on_day(p_task public.tasks, p_starts_on date, p_date date, p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_task.is_active
    and extract(isodow from p_date)::smallint = any (p_task.schedule_days)
    and (p_task.created_at at time zone p_tz)::date <= p_date
    and (p_starts_on is null or p_starts_on <= p_date);
$$;

-- Seconds on the entry's timer at p_now (accumulated + the running interval).
create function private.timer_elapsed(p_entry public.day_entries, p_now timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select p_entry.timer_elapsed_sec
    + case
        when p_entry.timer_started_at is null then 0
        else greatest(0, floor(extract(epoch from p_now - p_entry.timer_started_at)))::integer
      end;
$$;

-- "1 ч 30 мин", "45 мин", "2 ч"
create function private.format_minutes(p_min integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select concat_ws(' ',
    case when p_min >= 60 then (p_min / 60) || ' ч' end,
    case when p_min % 60 > 0 or p_min < 60 then (p_min % 60) || ' мин' end);
$$;

-- Marking a day done stops its timer (the time spent is kept).
create function private.stop_timer_on_done()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.done and not old.done and new.timer_started_at is not null then
    new.timer_elapsed_sec := private.timer_elapsed(new, now());
    new.timer_started_at := null;
  end if;
  return new;
end;
$$;

create trigger day_entries_stop_timer before update of done on public.day_entries
  for each row execute function private.stop_timer_on_done();

-- ---------------------------------------------------------------------------
-- get_day: + limit_min and the timer (return type changes -> drop + create).
-- Same rules as before; the day filter now comes from private.task_on_day().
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
  timer_elapsed_sec integer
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
    coalesce(de.timer_elapsed_sec, 0)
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
-- Timer: today only. Elapsed time accumulates across start/stop.
-- ---------------------------------------------------------------------------
create function public.start_timer(p_task_id uuid, p_user_id uuid default null)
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

create function public.stop_timer(p_task_id uuid, p_user_id uuid default null)
returns table (
  entry_id          uuid,
  timer_elapsed_sec integer,
  stopped           boolean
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
  v_entry   public.day_entries;
  v_stopped boolean := false;
begin
  perform private.lock_task(v_uid, p_task_id);

  select de.* into v_entry
  from public.day_entries de
  where de.task_id = p_task_id and de.date = v_today
  for update;

  if found and v_entry.timer_started_at is not null then
    update public.day_entries de
    set timer_elapsed_sec = private.timer_elapsed(de, now()),
        timer_started_at = null
    where de.id = v_entry.id
    returning de.* into v_entry;
    v_stopped := true;
  end if;

  return query select v_entry.id, coalesce(v_entry.timer_elapsed_sec, 0), v_stopped;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settings and subscriptions (the app's own session only, not OAuth apps).
-- ---------------------------------------------------------------------------
create function public.set_notification_settings(
  p_daily_enabled boolean,
  p_daily_time    time,
  p_user_id       uuid default null
)
returns public.notification_settings
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := private.resolve_uid(p_user_id);
  v_row public.notification_settings;
begin
  insert into public.notification_settings as ns (user_id, daily_enabled, daily_time)
  values (v_uid, p_daily_enabled, p_daily_time)
  on conflict (user_id) do update
    set daily_enabled = excluded.daily_enabled,
        daily_time = excluded.daily_time
  returning ns.* into v_row;
  return v_row;
end;
$$;

-- Security definer: an endpoint may already belong to another account that used
-- this device before; it moves to the user who subscribes now.
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null
    or not private.request_allowed()
    or nullif(auth.jwt() ->> 'client_id', '') is not null then
    raise exception 'Only the signed-in app session can subscribe to notifications' using errcode = '42501';
  end if;

  insert into public.push_subscriptions as s (user_id, endpoint, p256dh, auth)
  values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict on constraint push_subscriptions_endpoint_key do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth
  returning s.id into v_id;
  return v_id;
end;
$$;

-- "Send a test": the next dispatcher run (within a minute) pushes to every
-- device of the user. Proves the whole chain: cron -> Worker -> push service.
create function public.request_test_push(p_user_id uuid default null)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := private.resolve_uid(p_user_id);
begin
  insert into public.notification_settings as ns (user_id, test_requested_at)
  values (v_uid, now())
  on conflict (user_id) do update set test_requested_at = excluded.test_requested_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- collect_due_pushes: what is due at p_now, marked as sent in the same
-- transaction (so nothing goes out twice). Returns
--   [{endpoint, p256dh, auth, payload: {title, body, tag, url}}]
-- one item per subscription. Service role / dispatcher only; p_now exists for tests.
--
--   * Daily reminder: users with a subscription, the reminder on, local time in
--     [daily_time, daily_time + 3 h), not sent today. Sent only if some of
--     today's tasks are not done; marked as handled either way.
--   * Limit: running or stopped timers that reached tasks.limit_min, not done,
--     not notified yet.
--   * Test: requested in the last 10 minutes via request_test_push().
-- ---------------------------------------------------------------------------
create function public.collect_due_pushes(p_now timestamptz default now())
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
-- dispatch_pushes: the cron job.
-- ---------------------------------------------------------------------------
create function private.dispatch_pushes()
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_url      text;
  v_secret   text;
  v_messages jsonb;
  v_request  bigint;
  r          record;
begin
  -- 1. Responses of earlier requests: drop subscriptions the push services
  --    reported as gone (404/410), forget handled requests.
  for r in
    select q.id, resp.status_code, resp.content
    from private.push_requests q
    join net._http_response resp on resp.id = q.id
  loop
    if r.status_code = 200 then
      begin
        delete from public.push_subscriptions s
        where s.endpoint in (
          select jsonb_array_elements_text(coalesce(r.content::jsonb -> 'gone', '[]'::jsonb))
        );
      exception when others then
        null; -- not JSON: nothing to clean up
      end;
    end if;
    delete from private.push_requests q where q.id = r.id;
  end loop;
  delete from private.push_requests q where q.created_at < now() - interval '1 day';

  -- 2. Not configured in this environment: do nothing (and mark nothing as sent).
  select ds.decrypted_secret into v_url from vault.decrypted_secrets ds where ds.name = 'push_hook_url';
  select ds.decrypted_secret into v_secret from vault.decrypted_secrets ds where ds.name = 'push_hook_secret';
  if v_url is null or v_secret is null then
    return;
  end if;

  -- 3. Collect and send.
  v_messages := public.collect_due_pushes(now());
  if jsonb_array_length(v_messages) = 0 then
    return;
  end if;

  -- Batches of 40: a Workers Free invocation may make at most 50 subrequests.
  for r in
    select jsonb_agg(m.value order by m.ord) as batch
    from jsonb_array_elements(v_messages) with ordinality as m(value, ord)
    group by (m.ord - 1) / 40
  loop
    select net.http_post(
      url := v_url,
      body := jsonb_build_object('messages', r.batch),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      timeout_milliseconds := 15000
    ) into v_request;
    insert into private.push_requests (id) values (v_request);
  end loop;
end;
$$;

select cron.schedule('plannery-dispatch-pushes', '* * * * *', 'select private.dispatch_pushes()');

-- A run per minute adds 1440 rows a day to the cron log: keep a week.
select cron.schedule(
  'plannery-cron-log-cleanup',
  '17 3 * * *',
  'delete from cron.job_run_details where end_time < now() - interval ''7 days'''
);

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function
  public.get_day(date, uuid),
  public.start_timer(uuid, uuid),
  public.stop_timer(uuid, uuid),
  public.set_notification_settings(boolean, time, uuid),
  public.request_test_push(uuid),
  public.save_push_subscription(text, text, text),
  public.collect_due_pushes(timestamptz)
from public, anon, authenticated;

grant execute on function
  public.get_day(date, uuid),
  public.start_timer(uuid, uuid),
  public.stop_timer(uuid, uuid),
  public.set_notification_settings(boolean, time, uuid),
  public.request_test_push(uuid)
to authenticated, service_role;

grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- Reads every user's data: the dispatcher (postgres) and tests (service role) only.
grant execute on function public.collect_due_pushes(timestamptz) to service_role;

-- Helpers created in this migration (the earlier blanket grant ran before them).
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.dispatch_pushes() from authenticated, service_role;
