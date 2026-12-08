'use client';

import { useEffect, useState, useTransition } from 'react';
import { setTimezoneAction } from '@/app/actions';

/** Same zone under another name (Europe/Kiev vs Europe/Kyiv): compare what Intl resolves them to. */
function sameZone(a: string, b: string): boolean {
  try {
    const canon = (tz: string) => new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone;
    return canon(a) === canon(b);
  } catch {
    return a === b;
  }
}

/** Shows the profile timezone and offers the device's one when they differ. */
export function TimezoneSetting({ timezone }: { timezone: string }) {
  const [device, setDevice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setDevice(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  function applyDevice(tz: string) {
    setError(null);
    startTransition(async () => {
      const r = await setTimezoneAction(tz);
      if (r && 'error' in r) setError(r.error);
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-sm">
        Часовой пояс: <span className="font-medium">{timezone}</span>
      </p>
      {device && !sameZone(device, timezone) ? (
        <button
          type="button"
          onClick={() => applyDevice(device)}
          disabled={pending}
          className="inline-flex min-h-11 items-center rounded-xl bg-surface-2 px-4 text-sm font-semibold text-fg transition hover:bg-line disabled:opacity-60"
        >
          {pending ? 'Сохраняю…' : `Использовать пояс устройства: ${device}`}
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
