// Minimal service worker: makes the app installable and takes control quickly.
// No offline caching: data lives in Supabase and must stay fresh.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
