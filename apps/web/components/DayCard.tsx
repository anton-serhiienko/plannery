'use client';

import type { DayEffort, DayItem, SkipReason } from '@plannery/db';
import Link from 'next/link';
import { useOptimistic, useState, useTransition } from 'react';
import { saveEffortAction, saveNoteAction, setDoneAction, skipDayAction } from '@/app/actions';
import type { ActionState } from '@/lib/errors';
import { EFFORT_LABELS, SKIP_LABELS } from '@/lib/format';
import { LinkText } from './LinkText';
import { TaskTimer } from './TaskTimer';
import { cardClass, inputClass } from './ui';

const SKIP_REASONS: readonly SkipReason[] = ['sick', 'rest', 'other'];
const EFFORTS: readonly DayEffort[] = ['easy', 'normal', 'hard'];

const chipClass = 'h-11 rounded-xl px-3 text-sm transition disabled:opacity-60';

interface DayCardProps {
  item: DayItem;
  date: string;
  /** Future dates are a preview: no checkbox, no note. */
  readOnly: boolean;
  /** The timer exists only for today. */
  isToday: boolean;
}

export function DayCard({ item, date, readOnly, isToday }: DayCardProps) {
  const [optimisticDone, setOptimisticDone] = useOptimistic(item.done);
  const [pending, startTransition] = useTransition();
  const [optimisticEffort, setOptimisticEffort] = useOptimistic(item.effort);
  const [skipOpen, setSkipOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteOpen, setNoteOpen] = useState(Boolean(item.note));
  const [note, setNote] = useState(item.note ?? '');
  const [noteStatus, setNoteStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  function toggle() {
    const next = !optimisticDone;
    setError(null);
    startTransition(async () => {
      setOptimisticDone(next);
      const result = await setDoneAction(item.task_id, date, next);
      if (result && 'error' in result) setError(result.error);
    });
  }

  function run(action: () => Promise<ActionState>) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result && 'error' in result) setError(result.error);
        else setSkipOpen(false);
      } catch {
        setError('Не удалось сохранить. Проверь соединение.');
      }
    });
  }

  function setEffort(value: DayEffort) {
    const next = optimisticEffort === value ? null : value;
    run(() => {
      setOptimisticEffort(next);
      return saveEffortAction(item.task_id, date, next);
    });
  }

  async function saveNote() {
    if (note.trim() === (item.note ?? '')) return;
    setNoteStatus('saving');
    setError(null);
    try {
      const result = await saveNoteAction(item.task_id, date, note);
      if (result && 'error' in result) {
        setError(result.error);
        setNoteStatus('idle');
      } else {
        setNoteStatus('saved');
      }
    } catch {
      setError('Не удалось сохранить заметку. Проверь соединение.');
      setNoteStatus('idle');
    }
  }

  // Marking a skipped day done removes the skip.
  const skipReason = optimisticDone ? null : item.skip_reason;

  const step =
    item.step_position !== null && item.steps_total > 0
      ? `Шаг ${item.step_position} из ${item.steps_total}`
      : null;

  const week = item.times_per_week !== null ? `${item.week_done ?? 0} из ${item.times_per_week} за неделю` : null;

  return (
    <article
      className={`${cardClass} p-4 transition ${optimisticDone ? 'border-accent/40 bg-accent-soft' : ''}`}
    >
      <div className="flex gap-3">
        {readOnly ? null : (
          <button
            type="button"
            role="checkbox"
            aria-checked={optimisticDone}
            aria-label={optimisticDone ? `Снять отметку: ${item.title}` : `Выполнено: ${item.title}`}
            onClick={toggle}
            disabled={pending}
            className="group -mt-1 -ml-1.5 grid size-11 shrink-0 place-items-center rounded-full"
          >
            {/* 32px circle inside a 44px hit area. */}
            <span
              className={`grid size-8 place-items-center rounded-full border-2 transition ${
                optimisticDone ? 'border-accent bg-accent text-accent-fg' : 'border-faint group-hover:border-accent'
              }`}
            >
              {optimisticDone ? (
                <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4 fill-current">
                  <path d="M7.6 13.4 4.2 10l-1.4 1.4 4.8 4.8 10-10-1.4-1.4z" />
                </svg>
              ) : null}
            </span>
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <Link href={`/tasks/${item.task_id}`} className="min-w-0 font-semibold wrap-anywhere hover:underline">
              {item.title}
            </Link>
            {item.duration_min ? (
              <span className="shrink-0 text-sm text-muted">{item.duration_min} мин</span>
            ) : null}
          </div>
          <p className={`mt-1 leading-snug wrap-break-word ${optimisticDone || skipReason ? 'text-muted' : ''}`}>
            <LinkText text={item.description} />
          </p>
          {step || week ? <p className="mt-1 text-xs text-faint">{[step, week].filter(Boolean).join(' · ')}</p> : null}
          {skipReason ? (
            <div className="mt-1 flex items-center gap-2 text-sm text-muted">
              <span>Пропущено · {SKIP_LABELS[skipReason].toLowerCase()}</span>
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => skipDayAction(item.task_id, date, null))}
                className="min-h-11 px-2 text-accent disabled:opacity-60"
              >
                Вернуть
              </button>
            </div>
          ) : null}
          {optimisticDone && !readOnly ? (
            <div role="group" aria-label={`Как прошло: ${item.title}`} className="mt-3 flex flex-wrap gap-1.5">
              {EFFORTS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={optimisticEffort === value}
                  disabled={pending}
                  onClick={() => setEffort(value)}
                  className={`${chipClass} ${
                    optimisticEffort === value ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-muted hover:text-fg'
                  }`}
                >
                  {EFFORT_LABELS[value]}
                </button>
              ))}
            </div>
          ) : null}
          {item.limit_min && isToday && !skipReason ? (
            <TaskTimer
              taskId={item.task_id}
              title={item.title}
              limitMin={item.limit_min}
              startedAt={item.timer_started_at}
              elapsedSec={item.timer_elapsed_sec}
              done={optimisticDone}
            />
          ) : null}

          {readOnly ? null : noteOpen ? (
            <div className="mt-3">
              <textarea
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteStatus('idle');
                }}
                onBlur={saveNote}
                rows={2}
                maxLength={4000}
                placeholder="Заметка: как прошло?"
                aria-label={`Заметка к задаче ${item.title}`}
                className={`${inputClass} resize-y text-sm`}
              />
              <p className="mt-1 h-4 text-xs text-faint" aria-live="polite">
                {noteStatus === 'saving' ? 'Сохраняю…' : noteStatus === 'saved' ? 'Сохранено' : ''}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setNoteOpen(true)}
              className="-ml-2 mt-1 min-h-11 px-2 text-sm text-muted hover:text-fg"
            >
              + Заметка
            </button>
          )}

          {readOnly || optimisticDone || skipReason ? null : skipOpen ? (
            <div role="group" aria-label={`Причина пропуска: ${item.title}`} className="mt-1 flex flex-wrap gap-1.5">
              {SKIP_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => skipDayAction(item.task_id, date, reason))}
                  className={`${chipClass} bg-surface-2 text-muted hover:text-fg`}
                >
                  {SKIP_LABELS[reason]}
                </button>
              ))}
              <button type="button" onClick={() => setSkipOpen(false)} className={`${chipClass} text-faint hover:text-fg`}>
                Отмена
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSkipOpen(true)}
              className="-ml-2 min-h-11 px-2 text-sm text-muted hover:text-fg"
            >
              Пропустить день
            </button>
          )}

          {error ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </article>
  );
}
