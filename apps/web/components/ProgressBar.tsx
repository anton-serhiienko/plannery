export function ProgressBar({ done, total, className = '' }: { done: number; total: number; className?: string }) {
  // Every step skipped: nothing to measure.
  if (total <= 0) return null;
  const percent = Math.min(100, Math.round((done / total) * 100));
  return (
    <div className={className}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-label={`Выполнено шагов: ${done} из ${total}`}
        className="h-1.5 overflow-hidden rounded-full bg-surface-2"
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1 text-xs text-faint tabular-nums">
        {done} из {total} · {percent}%
      </p>
    </div>
  );
}
