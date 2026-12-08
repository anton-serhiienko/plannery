'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/', label: 'Сегодня', match: (p: string) => p === '/', adminOnly: false },
  { href: '/tasks', label: 'Задачи', match: (p: string) => p.startsWith('/tasks'), adminOnly: false },
  { href: '/settings', label: 'Настройки', match: (p: string) => p.startsWith('/settings'), adminOnly: false },
  { href: '/admin', label: 'Админ', match: (p: string) => p.startsWith('/admin'), adminOnly: true },
] as const;

export function BottomNav({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Разделы"
      className="pb-safe fixed inset-x-0 bottom-0 z-10 border-t border-line bg-bg/95 backdrop-blur"
    >
      <ul className="mx-auto flex max-w-xl">
        {ITEMS.filter((item) => isAdmin || !item.adminOnly).map((item) => {
          const active = item.match(pathname);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-14 items-center justify-center text-sm font-medium ${
                  active ? 'text-accent' : 'text-muted hover:text-fg'
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
