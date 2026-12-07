'use client';

import type { PlanStep } from '@plannery/db';
import { useState, useTransition } from 'react';
import type { ActionState } from '@/lib/errors';
import { inputClass } from './ui';

type StepAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const DONE_VISIBLE = 2;
const PENDING_VISIBLE = 10;

/** Plan steps with the current one highlighted; long plans are folded. */
export function StepList({ steps, currentId, onOp }: { steps: PlanStep[]; currentId: string | null; onOp: StepAction }) {
  const [expanded, setExpanded] = useState(false);
  const currentIndex = Math.max(0, steps.findIndex((s) => s.id === currentId));
  const from = expanded ? 0 : Math.max(0, currentIndex - DONE_VISIBLE);
  const to = expanded ? steps.length : Math.min(steps.length, currentIndex + PENDING_VISIBLE);
  const hiddenBefore = from;
  const hiddenAfter = steps.length - to;

  return (
    <div>
      {hiddenBefore > 0 ? (
        <button type="button" onClick={() => setExpanded(true)} className="mb-2 text-sm text-muted hover:text-fg">
          Показать {hiddenBefore} предыдущих
        </button>
      ) : null}
      <ol className="space-y-1.5">
        {steps.slice(from, to).map((step) => (
          <StepRow
            key={step.id}
            step={step}
            isCurrent={step.id === currentId}
            isFirst={step.position === 1}
            isLast={step.position === steps.length}
            onOp={onOp}
          />
        ))}
      </ol>
      {hiddenAfter > 0 ? (
        <button type="button" onClick={() => setExpanded(true)} className="mt-2 text-sm text-muted hover:text-fg">
          Показать ещё {hiddenAfter}
        </button>
      ) : expanded && steps.length > DONE_VISIBLE + PENDING_VISIBLE ? (
        <button type="button" onClick={() => setExpanded(false)} className="mt-2 text-sm text-muted hover:text-fg">
          Свернуть
        </button>
      ) : null}
    </div>
  );
}

function StepRow({
  step,
  isCurrent,
  isFirst,
  isLast,
  onOp,
}: {
  step: PlanStep;
  isCurrent: boolean;
  isFirst: boolean;
  isLast: boolean;
  onOp: StepAction;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(fields: Record<string, string>, after?: () => void) {
    const fd = new FormData();
    fd.set('step_id', step.id);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    setError(null);
    startTransition(async () => {
      const result = await onOp(null, fd);
      if (result && 'error' in result) setError(result.error);
      else after?.();
    });
  }

  const tone =
    step.status === 'done'
      ? 'text-faint line-through decoration-faint/60'
      : step.status === 'skipped'
        ? 'text-faint italic'
        : '';

  return (
    <li
      className={`rounded-xl border px-3 py-2.5 ${
        isCurrent ? 'border-accent/60 bg-accent-soft' : 'border-transparent bg-surface-2/50'
      } ${pending ? 'opacity-60' : ''}`}
    >
      <div className="flex gap-3">
        <span className={`w-6 shrink-0 pt-0.5 text-right text-xs tabular-nums ${isCurrent ? 'text-accent' : 'text-faint'}`}>
          {step.position}
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const value = new FormData(e.currentTarget).get('description');
                run({ op: 'update', description: String(value ?? '') }, () => setEditing(false));
              }}
            >
              <textarea
                name="description"
                defaultValue={step.description}
                rows={3}
                maxLength={2000}
                autoFocus
                aria-label={`Текст шага ${step.position}`}
                className={`${inputClass} text-sm`}
              />
              <div className="mt-2 flex gap-2">
                <button type="submit" className="h-9 rounded-lg bg-accent px-3 text-sm font-semibold text-accent-fg">
                  Сохранить
                </button>
                <button type="button" onClick={() => setEditing(false)} className="h-9 px-3 text-sm text-muted">
                  Отмена
                </button>
              </div>
            </form>
          ) : (
            <p className={`text-sm leading-snug ${tone}`}>
              {isCurrent ? <span className="mr-1 text-xs font-semibold text-accent">Сейчас ·</span> : null}
              {step.description}
            </p>
          )}

          {editing ? null : (
            <details className="group mt-1">
              <summary className="cursor-pointer list-none text-xs text-faint hover:text-muted">Действия</summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <MenuButton onClick={() => setEditing(true)}>Изменить</MenuButton>
                {step.status === 'pending' ? (
                  <MenuButton onClick={() => run({ op: 'status', status: 'skipped' })}>Пропустить</MenuButton>
                ) : (
                  <MenuButton onClick={() => run({ op: 'status', status: 'pending' })}>Вернуть в план</MenuButton>
                )}
                {step.status !== 'done' ? (
                  <MenuButton onClick={() => run({ op: 'status', status: 'done' })}>Выполнен</MenuButton>
                ) : null}
                {isFirst ? null : (
                  <MenuButton onClick={() => run({ op: 'move', to: String(step.position - 1) })}>Выше</MenuButton>
                )}
                {isLast ? null : (
                  <MenuButton onClick={() => run({ op: 'move', to: String(step.position + 1) })}>Ниже</MenuButton>
                )}
                <MenuButton
                  danger
                  onClick={() => {
                    if (confirm(`Удалить шаг ${step.position}?`)) run({ op: 'delete' });
                  }}
                >
                  Удалить
                </MenuButton>
              </div>
            </details>
          )}
          {error ? (
            <p role="alert" className="mt-1 text-xs text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function MenuButton({ children, onClick, danger }: { children: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 rounded-lg px-2.5 text-xs ${danger ? 'text-danger hover:bg-danger/10' : 'bg-surface-2 text-muted hover:text-fg'}`}
    >
      {children}
    </button>
  );
}
