import { DbError, getProgress, getTask, getUserTimezone, todayIn } from '@plannery/db';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import {
  createPlanAction,
  deleteTaskAction,
  stepOpAction,
  updatePlanMetaAction,
  updateTaskAction,
} from '@/app/actions';
import { ActionForm } from '@/components/ActionForm';
import { DeleteTaskButton } from '@/components/DeleteTaskButton';
import { LinkText } from '@/components/LinkText';
import { ProgressBar } from '@/components/ProgressBar';
import { StepList } from '@/components/StepList';
import { SubmitButton } from '@/components/SubmitButton';
import { TaskFields } from '@/components/TaskFields';
import { cardClass, inputClass, labelClass } from '@/components/ui';
import { requireSession } from '@/lib/auth';
import {
  EFFORT_LABELS,
  formatDayShort,
  formatMinutes,
  pluralRu,
  relativeDayLabel,
  scheduleLabel,
  SKIP_LABELS,
} from '@/lib/format';

type Params = { params: Promise<{ id: string }> };

async function load(id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const { supabase, userId } = await requireSession();
  try {
    const [task, progress, timezone] = await Promise.all([
      getTask(supabase, userId, id),
      getProgress(supabase, userId, id, { recentLimit: 30 }),
      getUserTimezone(supabase, userId),
    ]);
    return { task, progress, today: todayIn(timezone) };
  } catch (error) {
    if (error instanceof DbError && error.kind === 'not_found') notFound();
    throw error;
  }
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const { task } = await load(id);
  return { title: task.title };
}

export default async function TaskPage({ params }: Params) {
  const { id } = await params;
  const { task, progress, today } = await load(id);
  const plan = task.plan;
  const countable = task.progress.total - task.progress.skipped;
  const startsLater = plan?.starts_on && plan.starts_on > today;

  return (
    <>
      <header className="pt-6 pb-4">
        <Link href="/tasks" className="-ml-2 inline-flex min-h-11 items-center px-2 text-sm text-muted hover:text-fg">
          ‹ Задачи
        </Link>
        <h1 className="text-2xl font-bold wrap-anywhere">{task.title}</h1>
        <p className="text-sm text-muted">
          {scheduleLabel(task.schedule_days, task.times_per_week)}
          {task.duration_min ? ` · ${task.duration_min} мин` : ''}
          {task.limit_min ? ` · не больше ${formatMinutes(task.limit_min)}` : ''}
          {task.remind_at ? ` · напоминание в ${task.remind_at}` : ''}
          {task.is_active ? '' : ' · выключена'}
        </p>
      </header>

      <section className={`${cardClass} grid grid-cols-2 gap-3 p-4`} aria-label="Статистика">
        {progress.streak_weeks !== null ? (
          <Stat
            value={`${progress.streak_weeks}`}
            label={`${pluralRu(progress.streak_weeks, 'неделя', 'недели', 'недель')} подряд`}
          />
        ) : (
          <Stat
            value={`${progress.streak_days ?? 0}`}
            label={`${pluralRu(progress.streak_days ?? 0, 'день', 'дня', 'дней')} подряд`}
          />
        )}
        <Stat value={`${progress.done_days_total}`} label={`${pluralRu(progress.done_days_total, 'день', 'дня', 'дней')} выполнено`} />
        {plan ? <ProgressBar done={task.progress.done} total={countable} className="col-span-2" /> : null}
      </section>

      <section className="mt-6" aria-labelledby="plan-heading">
        <h2 id="plan-heading" className="mb-2 text-lg font-semibold">
          План
        </h2>
        {plan ? (
          <>
            {plan.goal ? <p className="mb-2 text-sm text-muted">{plan.goal}</p> : null}
            {startsLater ? (
              <p className="mb-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                Начнётся {formatDayShort(plan.starts_on ?? today, today)}. До этого задачи нет в «Сегодня».
              </p>
            ) : null}
            <StepList steps={plan.steps} currentId={task.current_step?.id ?? null} onOp={stepOpAction.bind(null, task.id)} />

            <ActionForm action={stepOpAction.bind(null, task.id)} resetOnSuccess className="mt-3 flex gap-2">
              <input type="hidden" name="op" value="insert" />
              <input
                name="description"
                required
                maxLength={2000}
                placeholder="Новый шаг в конец плана…"
                autoComplete="off"
                aria-label="Новый шаг"
                className={inputClass}
              />
              <SubmitButton variant="secondary" className="shrink-0" pendingLabel="Добавляю…">
                Добавить
              </SubmitButton>
            </ActionForm>

            <details className={`${cardClass} mt-4 p-4`}>
              <summary className="cursor-pointer text-sm font-medium">Цель и дата старта</summary>
              <ActionForm action={updatePlanMetaAction.bind(null, task.id)} className="mt-4 space-y-4">
                <PlanMetaFields goal={plan.goal} startsOn={plan.starts_on} />
                <SubmitButton>Сохранить</SubmitButton>
              </ActionForm>
            </details>
          </>
        ) : (
          <div className={`${cardClass} p-4`}>
            <p className="mb-4 text-sm text-muted">
              Плана нет: в «Сегодня» показывается название задачи. Попроси Claude составить план или впиши шаги
              вручную, по одному на строку.
            </p>
            <ActionForm action={createPlanAction.bind(null, task.id)} className="space-y-4">
              <PlanMetaFields goal={null} startsOn={null} />
              <div>
                <label htmlFor="steps" className={labelClass}>
                  Шаги
                </label>
                <textarea
                  id="steps"
                  name="steps"
                  rows={6}
                  required
                  placeholder={'Артикли + 10 слов\nser/estar + повторить слова\nЧисла 1–100'}
                  className={inputClass}
                />
              </div>
              <SubmitButton pendingLabel="Создаю…">Создать план</SubmitButton>
            </ActionForm>
          </div>
        )}
      </section>

      <section className="mt-8" aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-2 text-lg font-semibold">
          История
        </h2>
        {progress.recent.length === 0 ? (
          <p className="text-sm text-muted">Пока пусто.</p>
        ) : (
          <ul className="space-y-1.5">
            {progress.recent.map((d) => (
              <li key={d.date} className="flex gap-3 rounded-xl bg-surface px-3 py-2.5">
                <span aria-hidden="true" className={`mt-0.5 text-sm ${d.done ? 'text-accent' : 'text-faint'}`}>
                  {d.done ? '✓' : d.skip_reason ? '–' : '·'}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-faint">
                    {relativeDayLabel(d.date, today) ?? formatDayShort(d.date, today)}
                    {d.skip_reason ? ` · пропущено: ${SKIP_LABELS[d.skip_reason].toLowerCase()}` : ''}
                    {d.effort ? ` · ${EFFORT_LABELS[d.effort].toLowerCase()}` : ''}
                    {d.skip_reason ? null : <span className="sr-only">{d.done ? ', выполнено' : ', не выполнено'}</span>}
                  </p>
                  <p className={`text-sm wrap-break-word ${d.done ? '' : 'text-muted'}`}>
                    <LinkText text={d.description} />
                  </p>
                  {d.note ? (
                    <p className="mt-1 text-sm text-muted italic wrap-break-word">
                      <LinkText text={d.note} />
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className={`${cardClass} mt-8 p-4`}>
        <summary className="cursor-pointer font-medium">Настройки задачи</summary>
        <ActionForm action={updateTaskAction.bind(null, task.id)} className="mt-4 space-y-4">
          <TaskFields
            title={task.title}
            durationMin={task.duration_min}
            limitMin={task.limit_min}
            scheduleDays={task.schedule_days}
            timesPerWeek={task.times_per_week}
            remindAt={task.remind_at}
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={task.is_active} className="size-4 accent-accent" />
            Задача активна (показывать в «Сегодня»)
          </label>
          <SubmitButton>Сохранить</SubmitButton>
        </ActionForm>
        <div className="mt-6 border-t border-line pt-4">
          <DeleteTaskButton action={deleteTaskAction.bind(null, task.id)} title={task.title} />
        </div>
      </details>
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

function PlanMetaFields({ goal, startsOn }: { goal: string | null; startsOn: string | null }) {
  return (
    <>
      <div>
        <label htmlFor="goal" className={labelClass}>
          Цель
        </label>
        <input id="goal" name="goal" defaultValue={goal ?? ''} maxLength={2000} className={inputClass} />
      </div>
      <div>
        <label htmlFor="starts_on" className={labelClass}>
          Дата старта (пусто — сразу)
        </label>
        <input id="starts_on" name="starts_on" type="date" defaultValue={startsOn ?? ''} className={`${inputClass} max-w-48`} />
      </div>
    </>
  );
}
