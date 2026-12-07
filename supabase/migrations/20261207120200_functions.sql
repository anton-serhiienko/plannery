-- =============================================================================
-- RPC functions: the single source of truth for state transitions.
--
-- All public functions are SECURITY INVOKER:
--   * called by an authenticated user (web app) -> RLS applies, user = auth.uid();
--   * called with the secret key (MCP server)   -> role service_role, RLS is
--     bypassed, so the caller MUST pass p_user_id and every query below filters
--     by it explicitly.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Private helpers
-- ---------------------------------------------------------------------------

-- Resolves the acting user. Authenticated callers may not act for someone else.
create function private.resolve_uid(p_user_id uuid)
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
    return v_auth;
  end if;
  if p_user_id is null then
    raise exception 'p_user_id is required for service calls' using errcode = '22023';
  end if;
  return p_user_id;
end;
$$;

create function private.user_timezone(p_uid uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select p.timezone from public.profiles p where p.user_id = p_uid),
    'Europe/Kyiv'
  );
$$;

create function private.user_today(p_uid uuid)
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone private.user_timezone(p_uid))::date;
$$;

-- Locks the task row (serialises concurrent writes for one task) and checks ownership.
create function private.lock_task(p_uid uuid, p_task_id uuid)
returns public.tasks
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_task public.tasks;
begin
  select t.* into v_task
  from public.tasks t
  where t.id = p_task_id and t.user_id = p_uid
  for update;

  if not found then
    raise exception 'Task % not found', p_task_id using errcode = 'P0002';
  end if;
  return v_task;
end;
$$;

-- All steps of a plan as a JSON array ordered by position.
create function private.steps_json(p_plan_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'position', s.position,
        'description', s.description,
        'status', s.status
      ) order by s.position
    ),
    '[]'::jsonb
  )
  from public.plan_steps s
  where s.plan_id = p_plan_id;
$$;

-- ---------------------------------------------------------------------------
-- get_day: tasks for a local date with the day's description and status.
--
-- * For dates <= today, day_entries rows are created lazily. Not-done entries
--   get their snapshot refreshed to the current step; done entries are frozen.
-- * For future dates nothing is written: the current step is shown as a preview
--   (a missed day never advances the plan, so the preview is the current step).
-- ---------------------------------------------------------------------------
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
  done_at         timestamptz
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
    left join lateral (
      select s.id, s.description
      from public.plans p
      join public.plan_steps s on s.plan_id = p.id
      where p.task_id = t.id and s.status = 'pending'
      order by s.position
      limit 1
    ) cs on true
    where t.user_id = v_uid
      and t.is_active
      and extract(isodow from v_date)::smallint = any (t.schedule_days)
      and (t.created_at at time zone v_tz)::date <= v_date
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
    de.done_at
  from public.tasks t
  left join public.day_entries de on de.task_id = t.id and de.date = v_date
  left join public.plan_steps es on es.id = de.plan_step_id
  left join lateral (
    select s.id, s.description, s.position
    from public.plans p
    join public.plan_steps s on s.plan_id = p.id
    where p.task_id = t.id and s.status = 'pending'
    order by s.position
    limit 1
  ) cs on true
  left join lateral (
    select count(*)::integer as total,
           (count(*) filter (where s.status = 'done'))::integer as done_count
    from public.plans p
    join public.plan_steps s on s.plan_id = p.id
    where p.task_id = t.id
  ) st on true
  where t.user_id = v_uid
    and (
      coalesce(de.done, false)
      or (
        t.is_active
        and extract(isodow from v_date)::smallint = any (t.schedule_days)
        and (t.created_at at time zone v_tz)::date <= v_date
      )
    )
  order by t.created_at, t.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_done: mark (or unmark) a task as done on a local date.
--
-- Done (p_done = true):
--   * the current step becomes 'done' and its text is frozen into the entry,
--     unless a LATER date of this task is already done (back-filling a past day
--     must not consume the step that today is about);
--   * calling it on an already-done day only updates the note.
-- Undone (p_done = false):
--   * the entry is reopened and the step it consumed goes back to 'pending'.
-- p_note = null keeps the existing note.
-- ---------------------------------------------------------------------------
create function public.mark_done(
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

  select de.* into v_entry
  from public.day_entries de
  where de.task_id = p_task_id and de.date = v_date
  for update;
  v_has_entry := found;

  if p_done then
    if v_has_entry and v_entry.done then
      -- Already done: only the note may change.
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
-- set_plan: create a plan or fully replace the existing one.
-- Returns what was replaced so destructive changes are visible to the caller.
-- ---------------------------------------------------------------------------
create function public.set_plan(
  p_task_id uuid,
  p_goal    text,
  p_steps   text[],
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
      'steps', private.steps_json(v_old.id)
    );
    -- Steps cascade; day_entries keep their snapshots (plan_step_id -> null).
    delete from public.plans p where p.id = v_old.id;
  end if;

  insert into public.plans (user_id, task_id, goal)
  values (v_uid, p_task_id, nullif(btrim(p_goal), ''))
  returning id into v_plan_id;

  insert into public.plan_steps (user_id, plan_id, position, description)
  select v_uid, v_plan_id, x.ord::integer, btrim(x.d)
  from unnest(p_steps) with ordinality as x(d, ord);

  return jsonb_build_object(
    'plan_id', v_plan_id,
    'goal', nullif(btrim(p_goal), ''),
    'created', v_replaced is null,
    'replaced', v_replaced,
    'steps', private.steps_json(v_plan_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- apply_step_ops: edit individual steps without recreating the plan.
-- p_ops is a JSON array applied in order, in one transaction:
--   {"op":"insert", "description": "...", "position"?: n}       (default: append)
--   {"op":"update", "step_id"|"position", "description"?, "status"?}
--   {"op":"delete", "step_id"|"position"}
--   {"op":"move",   "step_id"|"position", "to": n}
-- "position" always refers to the state AFTER the previous ops.
-- ---------------------------------------------------------------------------
create function public.apply_step_ops(
  p_task_id uuid,
  p_ops     jsonb,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid     uuid := private.resolve_uid(p_user_id);
  v_plan_id uuid;
  v_n       integer;
  v_op      jsonb;
  v_idx     integer := 0;
  v_kind    text;
  v_pos     integer;
  v_to      integer;
  v_desc    text;
  v_status  public.step_status;
  v_step    public.plan_steps;
  v_applied jsonb := '[]'::jsonb;
  v_deleted jsonb := '[]'::jsonb;
begin
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) = 0 then
    raise exception 'p_ops must be a non-empty JSON array' using errcode = '22023';
  end if;

  perform private.lock_task(v_uid, p_task_id);

  select p.id into v_plan_id from public.plans p where p.task_id = p_task_id and p.user_id = v_uid;
  if not found then
    raise exception 'Task % has no plan yet; create one with set_plan', p_task_id using errcode = 'P0002';
  end if;

  set constraints public.plan_steps_plan_position_key deferred;

  select count(*) into v_n from public.plan_steps s where s.plan_id = v_plan_id;

  for v_op in select value from jsonb_array_elements(p_ops) loop
    v_idx := v_idx + 1;
    v_kind := v_op ->> 'op';

    -- Resolve the target step for update/delete/move.
    if v_kind in ('update', 'delete', 'move') then
      if v_op ? 'step_id' then
        select s.* into v_step from public.plan_steps s
        where s.id = (v_op ->> 'step_id')::uuid and s.plan_id = v_plan_id;
      elsif v_op ? 'position' then
        select s.* into v_step from public.plan_steps s
        where s.position = (v_op ->> 'position')::integer and s.plan_id = v_plan_id;
      else
        raise exception 'op #%: % needs step_id or position', v_idx, v_kind using errcode = '22023';
      end if;
      if not found then
        raise exception 'op #%: step not found', v_idx using errcode = 'P0002';
      end if;
    end if;

    case v_kind
      when 'insert' then
        v_desc := nullif(btrim(v_op ->> 'description'), '');
        if v_desc is null then
          raise exception 'op #%: insert needs a description', v_idx using errcode = '22023';
        end if;
        v_pos := coalesce((v_op ->> 'position')::integer, v_n + 1);
        if v_pos < 1 or v_pos > v_n + 1 then
          raise exception 'op #%: position must be between 1 and %', v_idx, v_n + 1 using errcode = '22023';
        end if;
        update public.plan_steps s set position = s.position + 1
        where s.plan_id = v_plan_id and s.position >= v_pos;
        insert into public.plan_steps (user_id, plan_id, position, description)
        values (v_uid, v_plan_id, v_pos, v_desc)
        returning * into v_step;
        v_n := v_n + 1;

      when 'update' then
        v_desc := nullif(btrim(v_op ->> 'description'), '');
        v_status := coalesce((v_op ->> 'status')::public.step_status, v_step.status);
        if v_desc is null and not (v_op ? 'status') then
          raise exception 'op #%: update needs description and/or status', v_idx using errcode = '22023';
        end if;
        update public.plan_steps s
        set description = coalesce(v_desc, s.description),
            status = v_status,
            done_at = case when v_status = 'done' then coalesce(s.done_at, now()) end
        where s.id = v_step.id
        returning s.* into v_step;

      when 'delete' then
        delete from public.plan_steps s where s.id = v_step.id;
        update public.plan_steps s set position = s.position - 1
        where s.plan_id = v_plan_id and s.position > v_step.position;
        v_n := v_n - 1;
        v_deleted := v_deleted || jsonb_build_object(
          'id', v_step.id, 'position', v_step.position,
          'description', v_step.description, 'status', v_step.status);

      when 'move' then
        v_to := (v_op ->> 'to')::integer;
        if v_to is null or v_to < 1 or v_to > v_n then
          raise exception 'op #%: "to" must be between 1 and %', v_idx, v_n using errcode = '22023';
        end if;
        if v_to < v_step.position then
          update public.plan_steps s set position = s.position + 1
          where s.plan_id = v_plan_id and s.position >= v_to and s.position < v_step.position;
        elsif v_to > v_step.position then
          update public.plan_steps s set position = s.position - 1
          where s.plan_id = v_plan_id and s.position > v_step.position and s.position <= v_to;
        end if;
        update public.plan_steps s set position = v_to where s.id = v_step.id
        returning s.* into v_step;

      else
        raise exception 'op #%: unknown op "%"', v_idx, v_kind using errcode = '22023';
    end case;

    v_applied := v_applied || jsonb_build_object(
      'op', v_kind, 'step_id', v_step.id, 'position', v_step.position);
  end loop;

  update public.plans p set updated_at = now() where p.id = v_plan_id;

  return jsonb_build_object(
    'plan_id', v_plan_id,
    'applied', v_applied,
    'deleted', v_deleted,
    'steps', private.steps_json(v_plan_id)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: RPCs are for signed-in users and the service role only.
-- ---------------------------------------------------------------------------
revoke execute on function
  public.get_day(date, uuid),
  public.mark_done(uuid, date, boolean, text, uuid),
  public.set_plan(uuid, text, text[], uuid),
  public.apply_step_ops(uuid, jsonb, uuid)
from public, anon;

grant execute on function
  public.get_day(date, uuid),
  public.mark_done(uuid, date, boolean, text, uuid),
  public.set_plan(uuid, text, text[], uuid),
  public.apply_step_ops(uuid, jsonb, uuid)
to authenticated, service_role;

-- Helpers created in this migration (the earlier blanket grant ran before them).
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
