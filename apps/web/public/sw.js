// Service worker: makes the app installable and shows push notifications.
// No offline caching: data lives in Supabase and must stay fresh.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const ICON = '/icons/icon-192.png';

/** Number on the app icon; 0 removes it. Not every browser supports it. */
async function setBadge(count) {
  if (!Number.isInteger(count) || !('setAppBadge' in self.navigator)) return;
  await self.navigator.setAppBadge(count).catch(() => undefined);
}

function appWindows() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
}

// Payload from the Worker: { title, body, tag, url, open?, done?: { task_id, date } }.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Plannery';
  const done = data.done && typeof data.done === 'object' ? data.done : null;
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: typeof data.body === 'string' ? data.body : '',
        tag: typeof data.tag === 'string' ? data.tag : undefined,
        icon: ICON,
        badge: ICON,
        // Where buttons are not supported, a tap still opens the app.
        actions: done ? [{ action: 'done', title: 'Готово' }] : [],
        data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/', done },
      }),
      setBadge(data.open),
    ]),
  );
});

/** Focus an open window of the app (navigating it), or open a new one. */
async function openApp(path) {
  const url = new URL(path, self.location.origin).href;
  const client = (await appWindows())[0];
  if (client) {
    await client.focus();
    if ('navigate' in client) await client.navigate(url).catch(() => undefined);
    return;
  }
  await self.clients.openWindow(url);
}

/** The "Done" button: marks the day the notification was about, without opening the app. */
async function markDone({ task_id, date }) {
  let message = 'Открой приложение и отметь день там.';
  try {
    const res = await fetch('/api/done', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_id, date }),
      redirect: 'manual', // signed out: a redirect to /login is a failure
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      await setBadge(body.open);
      for (const client of await appWindows()) client.postMessage({ type: 'refresh' });
      return;
    }
    if (typeof body.error === 'string') message = body.error;
  } catch {
    // Offline: say so below.
  }
  await self.registration.showNotification('Не удалось отметить', {
    body: message,
    tag: `failed:${task_id}`,
    icon: ICON,
    badge: ICON,
    data: { url: `/?date=${encodeURIComponent(date)}` },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url, done } = event.notification.data ?? {};
  event.waitUntil(event.action === 'done' && done ? markDone(done) : openApp(url ?? '/'));
});
