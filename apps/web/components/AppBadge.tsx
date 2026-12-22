'use client';

import { useEffect } from 'react';

/**
 * Number of open tasks on the icon of the installed app (0 removes it).
 * Pushes update it too, see public/sw.js. Not supported by Chrome on Android.
 */
export function AppBadge({ count }: { count: number }) {
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    navigator.setAppBadge(count).catch(() => {
      // Not installed or no permission: the badge is a nice-to-have.
    });
  }, [count]);
  return null;
}
