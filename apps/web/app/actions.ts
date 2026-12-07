'use server';

import {
  applyStepOps,
  createTask,
  DbError,
  deleteTask,
  isIsoDate,
  markDone,
  noteSchema,
  setPlan,
  stepDescriptionSchema,
  stepStatusSchema,
  taskTitleSchema,
  updatePlan,
  updateTask,
  type StepOp,
} from '@plannery/db';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireSession } from '@/lib/auth';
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
  redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/');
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

// ---------------------------------------------------------------- tasks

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
      schedule: days,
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
      schedule: days,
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
