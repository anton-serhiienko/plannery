/**
 * CSRF check for route handlers (Server Actions have the same one built in): the page or
 * service worker that sent the request must be on the host it was sent to.
 * Browsers always add Origin to POST requests, and a page cannot change it.
 */
export function isSameOrigin(headers: Headers): boolean {
  const origin = headers.get('origin');
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // "null" and other opaque origins
  }
}
