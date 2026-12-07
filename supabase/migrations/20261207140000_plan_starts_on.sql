-- =============================================================================
-- plans.starts_on: a plan may start on a future local date.
-- Before that date the task is not part of the day (no entry, not listed) and
-- mark_done is rejected, so no step is consumed early.
-- =============================================================================

alter table public.plans add column starts_on date;

comment on column public.plans.starts_on is
  'First local date on which the plan is active. Null = active immediately.';

-- ---------------------------------------------------------------------------
-- get_day: same as before + plan start filter + plan_starts_on column.
-- The return type changes, so the function is dropped and recreated.
-- ---------------------------------------------------------------------------
drop function public.get_day(date, uuid);

create function public.get_day(p_date date default null, p_user_id uuid default null)
returns table (
  task_id         uuid,
  title           text,
  duration_min    integer,
  schedule_days   smallint[],
  is_scheduled    boolean,
  date            date,
  entry_id        uuid,
  plan_step_id    uuid,
  step_position   integer,
  description     text,
  steps_total     integer,
  steps_done      integer,
  done            boolean,
  note            text,
  done_at         timestamptz,
  plan_starts_on  date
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
      and t.is_active
      and extract(isodow from v_date)::smallint = any (t.schedule_days)
      and (t.created_at at time zone v_tz)::date <= v_date
      and (pl.starts_on is null or pl.starts_on <= v_date)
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
    pl.starts_on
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
    and (
      coalesce(de.done, false)
      or (
        t.is_active
        and extract(isodow from v_date)::smallint = any (t.schedule_days)
        and (t.created_at at time zone v_tz)::date <= v_date
        and (pl.starts_on is null or pl.starts_on <= v_date)
      )
    )
  order by t.created_at, t.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_done: reject marking a day before the plan starts.
-- Body identical to the previous version except for the starts_on guard.
-- ---------------------------------------------------------------------------
create or replace function public.mark_done(
  p_task_id uuid,
  p_date    date    default null,
  p_done    boolean default true,
  p_note    text    default null,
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
  next_step_description text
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
      if v_note is not null and v_note is distinct from v_entry.note then
        update public.day_entries de set note = v_note where de.id = v_entry.id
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
            note = coalesce(v_note, de.note),
            plan_step_id = case when v_consumed then v_step.id else de.plan_step_id end,
            description_snapshot = v_desc
        where de.id = v_entry.id
        returning de.* into v_entry;
      else
        insert into public.day_entries (user_id, task_id, date, plan_step_id, description_snapshot, done, done_at, note)
        values (v_uid, p_task_id, v_date, case when v_consumed then v_step.id end, v_desc, true, now(), v_note)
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
    ns.description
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
-- set_plan: new optional p_starts_on (signature change -> drop + create).
-- ---------------------------------------------------------------------------
drop function public.set_plan(uuid, text, text[], uuid);

create function public.set_plan(
  p_task_id   uuid,
  p_goal      text,
  p_steps     text[],
  p_starts_on date default null,
  p_user_id   uuid default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid      uuid := private.resolve_uid(p_user_id);
  v_old      public.plans;
  v_replaced jsonb := null;
  v_plan_id  uuid;
begin
  if p_steps is null or cardinality(p_steps) = 0 then
    raise exception 'A plan needs at least one step' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_steps) as d where d is null or btrim(d) = '') then
    raise exception 'Step descriptions must not be empty' using errcode = '22023';
  end if;

  perform private.lock_task(v_uid, p_task_id);

  select p.* into v_old from public.plans p where p.task_id = p_task_id and p.user_id = v_uid;
  if found then
    v_replaced := jsonb_build_object(
      'plan_id', v_old.id,
      'goal', v_old.goal,
      'starts_on', v_old.starts_on,
      'steps', private.steps_json(v_old.id)
    );
    delete from public.plans p where p.id = v_old.id;
  end if;

  insert into public.plans (user_id, task_id, goal, starts_on)
  values (v_uid, p_task_id, nullif(btrim(p_goal), ''), p_starts_on)
  returning id into v_plan_id;

  insert into public.plan_steps (user_id, plan_id, position, description)
  select v_uid, v_plan_id, x.ord::integer, btrim(x.d)
  from unnest(p_steps) with ordinality as x(d, ord);

  return jsonb_build_object(
    'plan_id', v_plan_id,
    'goal', nullif(btrim(p_goal), ''),
    'starts_on', p_starts_on,
    'created', v_replaced is null,
    'replaced', v_replaced,
    'steps', private.steps_json(v_plan_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants for the recreated functions
-- ---------------------------------------------------------------------------
revoke execute on function
  public.get_day(date, uuid),
  public.set_plan(uuid, text, text[], date, uuid)
from public, anon;

grant execute on function
  public.get_day(date, uuid),
  public.set_plan(uuid, text, text[], date, uuid)
to authenticated, service_role;
