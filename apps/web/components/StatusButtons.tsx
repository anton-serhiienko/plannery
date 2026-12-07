'use client';

import type { ApprovalStatus } from '@plannery/db';
import { useState, useTransition } from 'react';
import type { ActionState } from '@/lib/errors';

const LABEL: Record<ApprovalStatus, string> = {
  pending: 'Ожидает',
  approved: 'Одобрен',
  blocked: 'Заблокирован',
};

/** Approve / block controls for a user or an OAuth app on the admin screen. */
export function StatusButtons({
  status,
  onChange,
  disabled,
}: {
  status: ApprovalStatus;
  onChange: (status: ApprovalStatus) => Promise<ActionState>;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function set(next: ApprovalStatus) {
    setError(null);
    startTransition(async () => {
      const r = await onChange(next);
      if (r && 'error' in r) setError(r.error);
    });
  }

  const tone =
    status === 'approved' ? 'text-accent' : status === 'blocked' ? 'text-danger' : 'text-yellow-300';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`text-xs font-semibold ${tone}`}>{LABEL[status]}</span>
      {disabled ? null : (
        <>
          {status !== 'approved' ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => set('approved')}
              className="h-8 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-fg disabled:opacity-60"
            >
              Одобрить
            </button>
          ) : null}
          {status !== 'blocked' ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => set('blocked')}
              className="h-8 rounded-lg border border-danger/40 px-3 text-xs text-danger disabled:opacity-60"
            >
              Заблокировать
            </button>
          ) : null}
        </>
      )}
      {error ? (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
