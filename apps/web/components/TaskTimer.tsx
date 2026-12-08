'use client';

import { useEffect, useOptimistic, useState, useTransition } from 'react';
import { startTimerAction, stopTimerAction } from '@/app/actions';
import { formatMinutes } from '@/lib/format';

interface TimerState {
  startedAt: string | null;
  elapsedSec: number;
}

interface TaskTimerProps {
  taskId: string;
  title: string;
  limitMin: number;
  startedAt: string | null;
  elapsedSec: number;
  done: boolean;
}

function elapsedOf(state: TimerState, now: number): number {
  const running = state.startedAt ? Math.max(0, (now - Date.parse(state.startedAt)) / 1000) : 0;
  return state.elapsedSec + running;
}

/** Today's time on a task with a daily limit; the server sends the "take a break" push. */
export function TaskTimer({ taskId, title, limitMin, startedAt, elapsedSec, done }: TaskTimerProps) {
  const [timer, setTimer] = useOptimistic<TimerState>({ startedAt, elapsedSec });
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const running = timer.startedAt !== null;

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [running]);

  const spentMin = Math.floor(elapsedOf(timer, now) / 60);
  const reached = spentMin >= limitMin;

  function toggle() {
    setError(null);
    startTransition(async () => {
      const at = Date.now();
      setTimer(
        running
          ? { startedAt: null, elapsedSec: elapsedOf(timer, at) }
          : { startedAt: new Date(at).toISOString(), elapsedSec: timer.elapsedSec },
      );
      const result = await (running ? stopTimerAction(taskId) : startTimerAction(taskId));
      if (result && 'error' in result) setError(result.error);
    });
  }

  if (done) {
    return spentMin > 0 ? (
      <p className="mt-1 text-xs text-faint">Потрачено {formatMinutes(spentMin)}</p>
    ) : null;
  }

  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          aria-label={running ? `Остановить таймер: ${title}` : `Запустить таймер: ${title}`}
          className={`-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-sm font-medium transition disabled:opacity-60 ${
            running ? 'text-accent hover:brightness-110' : 'text-muted hover:text-fg'
          }`}
        >
          <span aria-hidden="true">{running ? '■' : '▶'}</span>
          {running ? 'Стоп' : spentMin > 0 ? 'Продолжить' : 'Начать'}
        </button>
        <span className={`text-sm tabular-nums ${reached ? 'text-warn' : 'text-muted'}`}>
          {running ? 'идёт · ' : ''}
          {formatMinutes(spentMin)} из {formatMinutes(limitMin)}
          {reached ? ' — пора передохнуть' : ''}
        </span>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
