import { listTasks } from '@plannery/db';
import type { Metadata } from 'next';
import Link from 'next/link';
import { createTaskAction, signOutAction } from '@/app/actions';
import { ActionForm } from '@/components/ActionForm';
import { ProgressBar } from '@/components/ProgressBar';
import { SubmitButton } from '@/components/SubmitButton';
import { TaskFields } from '@/components/TaskFields';
import { cardClass } from '@/components/ui';
import { requireSession } from '@/lib/auth';
import { formatDayShort, scheduleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Задачи' };

export default async function TasksPage() {
  const { supabase, userId } = await requireSession();
  const tasks = await listTasks(supabase, userId, { includeInactive: true });
  const active = tasks.filter((t) => t.is_active);
  const inactive = tasks.filter((t) => !t.is_active);

  return (
    <>
      <header className="flex items-center justify-between pt-6 pb-4">
        <h1 className="text-2xl font-bold">Задачи</h1>
        <form action={signOutAction}>
          <button type="submit" className="-mr-2 min-h-11 px-2 text-sm text-muted hover:text-fg">
            Выйти
          </button>
        </form>
      </header>

      {tasks.length === 0 ? (
        <p className="mb-4 text-muted">
          Задач пока нет. Создай первую здесь или попроси Claude через коннектор Plannery.
        </p>
      ) : null}

      <ul className="space-y-3">
        {[...active, ...inactive].map((t) => (
          <li key={t.id}>
            <Link
              href={`/tasks/${t.id}`}
              className={`${cardClass} block p-4 hover:border-faint ${t.is_active ? '' : 'opacity-60'}`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 font-semibold wrap-anywhere">{t.title}</span>
                <span className="shrink-0 text-xs text-muted">
                  {t.is_active ? scheduleLabel(t.schedule_days, t.times_per_week) : 'Выключена'}
                  {t.duration_min ? ` · ${t.duration_min} мин` : ''}
                  {t.is_active && t.remind_at ? ` · в ${t.remind_at}` : ''}
                </span>
              </div>
              {t.plan ? (
                <>
                  <p className="mt-1 line-clamp-2 text-sm text-muted">
                    {t.plan.starts_on && t.current_step?.position === 1
                      ? `Старт ${formatDayShort(t.plan.starts_on)}: `
                      : ''}
                    {t.current_step?.description ?? 'План выполнен'}
                  </p>
                  <ProgressBar done={t.progress.done} total={t.progress.total - t.progress.skipped} className="mt-3" />
                </>
              ) : (
                <p className="mt-1 text-sm text-faint">Без плана</p>
              )}
            </Link>
          </li>
        ))}
      </ul>

      <details className={`${cardClass} mt-6 p-4`} open={tasks.length === 0}>
        <summary className="cursor-pointer font-medium">Новая задача</summary>
        <ActionForm action={createTaskAction} className="mt-4 space-y-4">
          <TaskFields />
          <SubmitButton pendingLabel="Создаю…">Создать</SubmitButton>
        </ActionForm>
      </details>
    </>
  );
}
