import {
  addDays,
  getDay,
  getUserTimezone,
  isIsoDate,
  isPausedOn,
  listPauses,
  listTasks,
  openCount,
  todayIn,
} from '@plannery/db';
import Link from 'next/link';
import { AppBadge } from '@/components/AppBadge';
import { DayCard } from '@/components/DayCard';
import { cardClass } from '@/components/ui';
import { requireSession } from '@/lib/auth';
import { formatDayLong, formatDayShort, pauseLabel, relativeDayLabel } from '@/lib/format';

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { supabase, userId } = await requireSession();
  const { date: dateParam } = await searchParams;
  const requested = dateParam && isIsoDate(dateParam) ? dateParam : undefined;

  const timezone = await getUserTimezone(supabase, userId);
  const today = todayIn(timezone);
  const day = requested ?? today;
  const [items, tasks, pauses] = await Promise.all([
    getDay(supabase, userId, day),
    listTasks(supabase, userId),
    listPauses(supabase, userId),
  ]);
  const pause = pauses.find((p) => isPausedOn([p], day));

  const upcoming = tasks.filter((t) => t.plan?.starts_on && t.plan.starts_on > day);
  const doneCount = items.filter((i) => i.done).length;
  const skippedCount = items.filter((i) => i.skip_reason).length;
  const relative = relativeDayLabel(day, today);
  const isFuture = day > today;

  return (
    <>
      {day === today ? <AppBadge count={openCount(items)} /> : null}
      <header className="flex items-end justify-between gap-2 pt-6 pb-4">
        <div>
          <h1 className="text-2xl font-bold">{relative ?? formatDayShort(day, today)}</h1>
          <p className="text-sm text-muted first-letter:uppercase">{formatDayLong(day)}</p>
        </div>
        <nav aria-label="Выбор дня" className="flex items-center gap-1">
          <Link
            href={`/?date=${addDays(day, -1)}`}
            aria-label="Предыдущий день"
            className="grid size-10 place-items-center rounded-xl bg-surface text-lg text-muted hover:text-fg"
          >
            ‹
          </Link>
          {day !== today ? (
            <Link href="/" className="h-10 rounded-xl bg-surface px-3 text-sm leading-10 text-accent">
              Сегодня
            </Link>
          ) : null}
          <Link
            href={`/?date=${addDays(day, 1)}`}
            aria-label="Следующий день"
            className="grid size-10 place-items-center rounded-xl bg-surface text-lg text-muted hover:text-fg"
          >
            ›
          </Link>
        </nav>
      </header>

      {pause ? (
        <div className={`${cardClass} mb-3 p-6 text-center`}>
          <p className="font-semibold">Пауза</p>
          <p className="mt-1 text-sm text-muted">{pauseLabel(pause, today)}</p>
          <Link href="/settings" className="mt-2 inline-flex min-h-11 items-center text-sm text-accent">
            Изменить
          </Link>
        </div>
      ) : null}

      {items.length > 0 ? (
        <>
          <p className="mb-3 text-sm text-muted">
            {isFuture
              ? 'Предпросмотр: текущие шаги планов'
              : skippedCount === items.length
                ? 'Все задачи дня пропущены'
                : `Выполнено ${doneCount} из ${items.length - skippedCount}${skippedCount > 0 ? ` · пропущено ${skippedCount}` : ''}`}
          </p>
          <ul className="space-y-3">
            {items.map((item) => (
              <li key={item.task_id}>
                <DayCard item={item} date={day} readOnly={isFuture} isToday={day === today} />
              </li>
            ))}
          </ul>
        </>
      ) : pause ? null : (
        <div className={`${cardClass} p-6 text-center`}>
          <p className="text-muted">На этот день задач нет.</p>
          <Link href="/tasks" className="mt-2 inline-block text-sm text-accent">
            К задачам
          </Link>
        </div>
      )}

      {upcoming.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-medium text-muted">Скоро начнутся</h2>
          <ul className="space-y-2">
            {upcoming.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/tasks/${t.id}`}
                  className={`${cardClass} flex items-center justify-between px-4 py-3 hover:border-faint`}
                >
                  <span className="min-w-0 wrap-anywhere">{t.title}</span>
                  <span className="text-sm text-muted">
                    с {formatDayShort(t.plan?.starts_on ?? day, today)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
