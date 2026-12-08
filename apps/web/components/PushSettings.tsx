'use client';

import { useEffect, useState, useTransition } from 'react';
import { deletePushSubscriptionAction, requestTestPushAction, savePushSubscriptionAction } from '@/app/actions';
import { VAPID_PUBLIC_KEY } from '@/lib/env';
import type { ActionState } from '@/lib/errors';

type Status =
  | 'checking'
  | 'unsupported' // no Push API in this browser
  | 'install' // iPhone/iPad Safari: push works only in the app added to the Home Screen
  | 'denied' // the user blocked notifications in the browser settings
  | 'off'
  | 'on';

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  return navigator.serviceWorker.ready;
}

const errorOf = (r: ActionState): string | null => (r && 'error' in r ? r.error : null);

/** Turns push notifications on or off for this device and sends a test. */
export function PushSettings({ devices }: { devices: number }) {
  const [status, setStatus] = useState<Status>('checking');
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    (async () => {
      const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
      if (!supported) {
        setStatus(isIos() && !isStandalone() ? 'install' : 'unsupported');
        return;
      }
      if (Notification.permission === 'denied') {
        setStatus('denied');
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (sub && Notification.permission === 'granted') {
        // Re-save: the device may have been used by another account in between.
        await savePushSubscriptionAction(sub.toJSON());
        setStatus('on');
      } else {
        setStatus('off');
      }
    })().catch(() => setStatus('unsupported'));
  }, []);

  function enable() {
    setMessage(null);
    startTransition(async () => {
      try {
        // Must be the first await after the tap: iOS asks only from a user gesture.
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          setStatus(permission === 'denied' ? 'denied' : 'off');
          return;
        }
        const reg = await registration();
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64UrlToBytes(VAPID_PUBLIC_KEY),
          }));
        const error = errorOf(await savePushSubscriptionAction(sub.toJSON()));
        if (error) {
          await sub.unsubscribe();
          setMessage({ text: error, error: true });
          return;
        }
        setStatus('on');
      } catch {
        setMessage({ text: 'Не удалось включить уведомления на этом устройстве.', error: true });
      }
    });
  }

  function disable() {
    setMessage(null);
    startTransition(async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          const error = errorOf(await deletePushSubscriptionAction(sub.endpoint));
          if (error) {
            setMessage({ text: error, error: true });
            return;
          }
          await sub.unsubscribe();
        }
        setStatus('off');
      } catch {
        setMessage({ text: 'Не удалось выключить уведомления. Проверь соединение.', error: true });
      }
    });
  }

  function test() {
    setMessage(null);
    startTransition(async () => {
      const r = await requestTestPushAction();
      setMessage(r && 'error' in r ? { text: r.error, error: true } : { text: (r && r.message) || 'Отправлено.', error: false });
    });
  }

  if (!VAPID_PUBLIC_KEY) {
    return <p className="text-sm text-muted">Уведомления не настроены на сервере.</p>;
  }

  return (
    <div className="space-y-3">
      {status === 'checking' ? <p className="text-sm text-muted">Проверяю…</p> : null}
      {status === 'unsupported' ? (
        <p className="text-sm text-muted">Этот браузер не поддерживает push-уведомления.</p>
      ) : null}
      {status === 'install' ? (
        <p className="text-sm text-muted">
          На iPhone уведомления работают только в установленном приложении: «Поделиться» → «На экран „Домой“», затем
          открой Plannery с экрана «Домой» и включи их здесь.
        </p>
      ) : null}
      {status === 'denied' ? (
        <p className="text-sm text-muted">
          Уведомления запрещены в настройках браузера для этого сайта. Разреши их там и обнови страницу.
        </p>
      ) : null}

      {status === 'off' || status === 'on' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={status === 'on' ? disable : enable}
            disabled={pending}
            aria-pressed={status === 'on'}
            className={`inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold transition disabled:opacity-60 ${
              status === 'on' ? 'bg-surface-2 text-fg hover:bg-line' : 'bg-accent text-accent-fg hover:brightness-110'
            }`}
          >
            {pending ? 'Подождите…' : status === 'on' ? 'Выключить на этом устройстве' : 'Включить уведомления'}
          </button>
          {status === 'on' ? (
            <button
              type="button"
              onClick={test}
              disabled={pending}
              className="inline-flex h-11 items-center justify-center rounded-xl bg-surface-2 px-4 text-sm font-semibold text-fg transition hover:bg-line disabled:opacity-60"
            >
              Тест
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs text-faint">
        {status === 'on' ? 'На этом устройстве включены. ' : ''}
        Устройств с уведомлениями: {devices}.
      </p>
      <p aria-live="polite" className={`min-h-5 text-sm ${message?.error ? 'text-danger' : 'text-muted'}`}>
        {message?.text ?? ''}
      </p>
    </div>
  );
}
