'use server';

import {
  adminSetOAuthClientStatus,
  adminSetUserStatus,
  applyStepOps,
  createTask,
  DbError,
  deletePushSubscription,
  deleteTask,
  effortSchema,
  endPause,
  isIsoDate,
  markDone,
  oauthClientStatus,
  noteSchema,
  requestTestPush,
  savePushSubscription,
  setNotificationSettings,
  setPause,
  setPlan,
  setTimezone,
  skipDay,
  skipReasonSchema,
  startTimer,
  stepDescriptionSchema,
  stepStatusSchema,
  stopTimer,
  taskTitleSchema,
  timeOfDaySchema,
  timesPerWeekSchema,
  updatePlan,
  updateTask,
  type ApprovalStatus,
  type DayEffort,
  type SkipReason,
  type StepOp,
} from '@plannery/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireAdmin, requireSession, requireSignedIn } from '@/lib/auth';
import { toUserMessage, type ActionState } from '@/lib/errors';
import { parseScheduleDays, parseStepLines } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

const uuid = z.uuid();
const isoDate = z.string().refine(isIsoDate);

function revalidateTask(taskId: string): void {
  revalidatePath('/');
  revalidatePath('/tasks');
  revalidatePath(`/tasks/${taskId}`);
}

function optionalDate(value: FormDataEntryValue | null): string | null {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) return null;
  if (!isIsoDate(s)) throw new DbError('invalid_input', 'Bad date');
  return s;
}

function optionalDuration(value: FormDataEntryValue | null): number | null {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) return null;
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 1440) throw new DbError('invalid_input', 'Bad duration');
  return n;
}

// ---------------------------------------------------------------- auth

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  const next = String(formData.get('next') ?? '/');
  if (!email || !password) return { error: 'Введи email и пароль.' };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return {
      error: error.code === 'invalid_credentials' ? 'Неверный email или пароль.' : 'Не удалось войти.',
    };
  }
  // Only allow local paths to avoid open redirects.
  redirect(safeNext(next));
}

function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === 'string' ? value : '/';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export async function signUpAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  if (!z.email().safeParse(email).success) return { error: 'Проверь email.' };
  if (password.length < 10) return { error: 'Пароль: минимум 10 символов.' };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) {
    if (error.code === 'user_already_exists') return { error: 'Такой пользователь уже есть. Войди.' };
    if (error.code === 'weak_password') return { error: 'Пароль слишком простой.' };
    return { error: 'Не удалось зарегистрироваться. Попробуй позже.' };
  }
  if (!data.session) {
    return { ok: true, message: 'Проверь почту и подтверди email, затем войди.' };
  }
  // New accounts wait for the admin; /pending explains that.
  redirect(`/pending?next=${encodeURIComponent(safeNext(formData.get('next')))}`);
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect('/login');
}

// ---------------------------------------------------------------- day

export async function setDoneAction(taskId: string, date: string, done: boolean): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await markDone(supabase, userId, { taskId: uuid.parse(taskId), date: isoDate.parse(date), done });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

/** `reason: null` takes the skip back. */
export async function skipDayAction(taskId: string, date: string, reason: SkipReason | null): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await skipDay(supabase, userId, {
      taskId: uuid.parse(taskId),
      date: isoDate.parse(date),
      reason: skipReasonSchema.nullable().parse(reason),
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

/** `effort: null` clears it. A direct update (under RLS), like the note: mark_done cannot clear a value. */
export async function saveEffortAction(taskId: string, date: string, effort: DayEffort | null): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  const { error } = await supabase
    .from('day_entries')
    .update({ effort: effortSchema.nullable().parse(effort) })
    .eq('user_id', userId)
    .eq('task_id', uuid.parse(taskId))
    .eq('date', isoDate.parse(date))
    .eq('done', true);
  if (error) return { error: 'Не удалось сохранить оценку.' };
  revalidateTask(taskId);
  return { ok: true };
}

export async function saveNoteAction(taskId: string, date: string, note: string): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  const parsed = noteSchema.safeParse(note);
  if (!parsed.success) return { error: 'Заметка слишком длинная.' };
  const { error } = await supabase
    .from('day_entries')
    .update({ note: parsed.data || null })
    .eq('user_id', userId)
    .eq('task_id', uuid.parse(taskId))
    .eq('date', isoDate.parse(date));
  if (error) return { error: 'Не удалось сохранить заметку.' };
  revalidateTask(taskId);
  return { ok: true };
}

export async function startTimerAction(taskId: string): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await startTimer(supabase, userId, uuid.parse(taskId));
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/');
  return { ok: true };
}

export async function stopTimerAction(taskId: string): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await stopTimer(supabase, userId, uuid.parse(taskId));
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/');
  return { ok: true };
}

// ---------------------------------------------------------------- notifications

const pushSubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

/** Saves the browser's PushSubscription (its toJSON()) for the signed-in user. */
export async function savePushSubscriptionAction(subscription: unknown): Promise<ActionState> {
  const { supabase } = await requireSession();
  const parsed = pushSubscriptionSchema.safeParse(subscription);
  if (!parsed.success) return { error: 'Браузер вернул неверную подписку.' };
  try {
    await savePushSubscription(supabase, {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/settings');
  return { ok: true };
}

export async function deletePushSubscriptionAction(endpoint: string): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await deletePushSubscription(supabase, userId, z.string().max(2048).parse(endpoint));
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/settings');
  return { ok: true };
}

export async function requestTestPushAction(): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await requestTestPush(supabase, userId);
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  return { ok: true, message: 'Отправлено. Уведомление придёт в течение минуты.' };
}

export async function saveNotificationSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  const time = timeOfDaySchema.safeParse(formData.get('daily_time'));
  if (!time.success) return { error: 'Укажи время в формате ЧЧ:ММ.' };
  try {
    await setNotificationSettings(supabase, userId, {
      daily_enabled: formData.get('daily_enabled') === 'on',
      daily_time: time.data,
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/settings');
  return { ok: true, message: 'Сохранено.' };
}

export async function setTimezoneAction(timezone: string): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await setTimezone(supabase, userId, z.string().min(1).max(64).parse(timezone));
  } catch (error) {
    if (error instanceof z.ZodError) return { error: 'Неизвестный часовой пояс.' };
    const message = toUserMessage(error);
    return { error: message === 'Проверь введённые данные.' ? 'Неизвестный часовой пояс.' : message };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

// ---------------------------------------------------------------- pause

export async function setPauseAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    const from = optionalDate(formData.get('from'));
    const until = optionalDate(formData.get('until'));
    await setPause(supabase, userId, { ...(from ? { from } : {}), ...(until ? { until } : {}) });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function endPauseAction(): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await endPause(supabase, userId);
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}

// ---------------------------------------------------------------- tasks

/** "" = no weekly goal. */
function optionalTimesPerWeek(value: FormDataEntryValue | null): number | null {
  if (!value) return null;
  const parsed = timesPerWeekSchema.safeParse(Number(value));
  if (!parsed.success) throw new DbError('invalid_input', 'Bad times_per_week');
  return parsed.data;
}

/** "" = no reminder. */
function optionalTime(value: FormDataEntryValue | null): string | null {
  if (!value) return null;
  const parsed = timeOfDaySchema.safeParse(value);
  if (!parsed.success) throw new DbError('invalid_input', 'Bad time');
  return parsed.data;
}

export async function createTaskAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  let taskId: string;
  try {
    const title = taskTitleSchema.safeParse(formData.get('title'));
    if (!title.success) return { error: 'Название: от 1 до 200 символов.' };
    const days = parseScheduleDays(formData);
    if (days.length === 0) return { error: 'Выбери хотя бы один день.' };
    const task = await createTask(supabase, userId, {
      title: title.data,
      duration_min: optionalDuration(formData.get('duration_min')),
      limit_min: optionalDuration(formData.get('limit_min')),
      schedule: days,
      times_per_week: optionalTimesPerWeek(formData.get('times_per_week')),
      remind_at: optionalTime(formData.get('remind_at')),
    });
    taskId = task.id;
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/');
  revalidatePath('/tasks');
  redirect(`/tasks/${taskId}`);
}

export async function updateTaskAction(
  taskId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    const title = taskTitleSchema.safeParse(formData.get('title'));
    if (!title.success) return { error: 'Название: от 1 до 200 символов.' };
    const days = parseScheduleDays(formData);
    if (days.length === 0) return { error: 'Выбери хотя бы один день.' };
    await updateTask(supabase, userId, uuid.parse(taskId), {
      title: title.data,
      duration_min: optionalDuration(formData.get('duration_min')),
      limit_min: optionalDuration(formData.get('limit_min')),
      schedule: days,
      times_per_week: optionalTimesPerWeek(formData.get('times_per_week')),
      remind_at: optionalTime(formData.get('remind_at')),
      is_active: formData.get('is_active') === 'on',
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

export async function deleteTaskAction(taskId: string): Promise<void> {
  const { supabase, userId } = await requireSession();
  await deleteTask(supabase, userId, uuid.parse(taskId));
  revalidatePath('/');
  revalidatePath('/tasks');
  redirect('/tasks');
}

// ---------------------------------------------------------------- plan

export async function createPlanAction(
  taskId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    const steps = parseStepLines(String(formData.get('steps') ?? ''));
    if (steps.length === 0) return { error: 'Добавь хотя бы один шаг (по одному на строку).' };
    if (steps.some((s) => !stepDescriptionSchema.safeParse(s).success)) {
      return { error: 'Каждый шаг: до 2000 символов.' };
    }
    await setPlan(supabase, userId, {
      taskId: uuid.parse(taskId),
      goal: String(formData.get('goal') ?? ''),
      steps,
      startsOn: optionalDate(formData.get('starts_on')),
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

export async function updatePlanMetaAction(
  taskId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  try {
    await updatePlan(supabase, userId, uuid.parse(taskId), {
      goal: String(formData.get('goal') ?? ''),
      startsOn: optionalDate(formData.get('starts_on')),
    });
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

const stepOpFormSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update'), step_id: uuid, description: stepDescriptionSchema }),
  z.object({ op: z.literal('status'), step_id: uuid, status: stepStatusSchema }),
  z.object({ op: z.literal('delete'), step_id: uuid }),
  z.object({ op: z.literal('move'), step_id: uuid, to: z.coerce.number().int().min(1) }),
  z.object({ op: z.literal('insert'), description: stepDescriptionSchema }),
]);

export async function stepOpAction(
  taskId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, userId } = await requireSession();
  const parsed = stepOpFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'Проверь текст шага (1–2000 символов).' };
  const input = parsed.data;
  const op: StepOp =
    input.op === 'status'
      ? { op: 'update', step_id: input.step_id, status: input.status }
      : input.op === 'update'
        ? { op: 'update', step_id: input.step_id, description: input.description }
        : input;
  try {
    await applyStepOps(supabase, userId, uuid.parse(taskId), [op]);
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidateTask(taskId);
  return { ok: true };
}

// ---------------------------------------------------------------- admin

const approvalStatus = z.enum(['pending', 'approved', 'blocked']);

export async function adminSetUserStatusAction(userId: string, status: ApprovalStatus): Promise<ActionState> {
  const { supabase } = await requireAdmin();
  try {
    await adminSetUserStatus(supabase, uuid.parse(userId), approvalStatus.parse(status));
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/admin');
  return { ok: true };
}

export async function adminSetClientStatusAction(clientId: string, status: ApprovalStatus): Promise<ActionState> {
  const { supabase } = await requireAdmin();
  try {
    await adminSetOAuthClientStatus(supabase, uuid.parse(clientId), approvalStatus.parse(status));
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  revalidatePath('/admin');
  return { ok: true };
}

// ---------------------------------------------------------------- OAuth consent

/**
 * Grants an OAuth app access to the user's data. The app must be approved by the
 * admin; the admin may approve it here in the same step. RLS enforces the same
 * rule on every request, so this check is about a clear message, not security.
 */
export async function approveConsentAction(
  authorizationId: string,
  clientId: string,
  approveApp: boolean,
): Promise<ActionState> {
  const { supabase, profile } = await requireSession();
  let redirectUrl: string;
  try {
    const id = uuid.parse(clientId);
    if (approveApp) {
      if (!profile.is_admin) return { error: 'Одобрять приложения может только администратор.' };
      await adminSetOAuthClientStatus(supabase, id, 'approved');
    }
    if ((await oauthClientStatus(supabase, id)) !== 'approved') {
      return { error: 'Приложение ещё не одобрено администратором.' };
    }
    const { data, error } = await supabase.auth.oauth.approveAuthorization(authorizationId);
    if (error || !data) return { error: 'Запрос на доступ устарел. Начни подключение заново.' };
    redirectUrl = data.redirect_url;
  } catch (error) {
    return { error: toUserMessage(error) };
  }
  redirect(redirectUrl);
}

export async function denyConsentAction(authorizationId: string): Promise<ActionState> {
  const { supabase } = await requireSignedIn();
  const { data, error } = await supabase.auth.oauth.denyAuthorization(authorizationId);
  if (error || !data) return { error: 'Запрос на доступ устарел.' };
  redirect(data.redirect_url);
}
