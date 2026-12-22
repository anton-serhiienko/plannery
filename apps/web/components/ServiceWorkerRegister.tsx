'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function ServiceWorkerRegister() {
  const router = useRouter();

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
      // Installability is a nice-to-have; the app works without the worker.
    });
  }, []);

  // A day was marked from a notification while the app is open.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'refresh') router.refresh();
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  return null;
}
