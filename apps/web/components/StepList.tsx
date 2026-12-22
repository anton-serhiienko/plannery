'use client';

import type { PlanStep } from '@plannery/db';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { ActionState } from '@/lib/errors';
import { LinkText } from './LinkText';
import { inputClass } from './ui';

type StepAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const DONE_VISIBLE = 2;
const PENDING_VISIBLE = 10;

const textButtonClass = 'min-h-11 text-sm text-muted hover:text-fg';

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
        <button type="button" onClick={() => setExpanded(true)} className={`mb-1 ${textButtonClass}`}>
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
        <button type="button" onClick={() => setExpanded(true)} className={`mt-1 ${textButtonClass}`}>
          Показать ещё {hiddenAfter}
        </button>
      ) : expanded && steps.length > DONE_VISIBLE + PENDING_VISIBLE ? (
        <button type="button" onClick={() => setExpanded(false)} className={`mt-1 ${textButtonClass}`}>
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
  const actionsRef = useRef<HTMLElement>(null);
  const wasEditing = useRef(false);

  // Leaving the editor unmounts the focused textarea: return focus to the row's actions.
  useEffect(() => {
    if (wasEditing.current && !editing) actionsRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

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
              {/* autoFocus: the user just pressed "Изменить". */}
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
                <button
                  type="submit"
                  disabled={pending}
                  className="h-11 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-fg disabled:opacity-60"
                >
                  {pending ? 'Сохраняю…' : 'Сохранить'}
                </button>
                <button type="button" onClick={() => setEditing(false)} className="h-11 px-3 text-sm text-muted">
                  Отмена
                </button>
              </div>
            </form>
          ) : (
            <p className={`text-sm leading-snug wrap-break-word ${tone}`}>
              {isCurrent ? <span className="mr-1 text-xs font-semibold text-accent">Сейчас ·</span> : null}
              <LinkText text={step.description} />
            </p>
          )}

          {editing ? null : (
            <details className="group">
              <summary
                ref={actionsRef}
                className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-xs text-faint hover:text-muted [&::-webkit-details-marker]:hidden"
              >
                Действия
                <span aria-hidden="true" className="transition-transform group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <div className="flex flex-wrap gap-1.5 pb-1">
                <MenuButton disabled={pending} onClick={() => setEditing(true)}>
                  Изменить
                </MenuButton>
                {step.status === 'pending' ? (
                  <MenuButton disabled={pending} onClick={() => run({ op: 'status', status: 'skipped' })}>
                    Пропустить
                  </MenuButton>
                ) : (
                  <MenuButton disabled={pending} onClick={() => run({ op: 'status', status: 'pending' })}>
                    Вернуть в план
                  </MenuButton>
                )}
                {step.status !== 'done' ? (
                  <MenuButton disabled={pending} onClick={() => run({ op: 'status', status: 'done' })}>
                    Выполнен
                  </MenuButton>
                ) : null}
                {isFirst ? null : (
                  <MenuButton disabled={pending} onClick={() => run({ op: 'move', to: String(step.position - 1) })}>
                    Выше
                  </MenuButton>
                )}
                {isLast ? null : (
                  <MenuButton disabled={pending} onClick={() => run({ op: 'move', to: String(step.position + 1) })}>
                    Ниже
                  </MenuButton>
                )}
                <MenuButton
                  danger
                  disabled={pending}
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

function MenuButton({
  children,
  onClick,
  danger,
  disabled,
}: {
  children: string;
  onClick: () => void;
  danger?: boolean;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`h-11 rounded-lg px-3 text-sm disabled:opacity-60 ${danger ? 'text-danger hover:bg-danger/10' : 'bg-surface-2 text-muted hover:text-fg'}`}
    >
      {children}
    </button>
  );
}
