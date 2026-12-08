import { adminListOAuthClients, adminListUsers, getUserTimezone } from '@plannery/db';
import type { Metadata } from 'next';
import { adminSetClientStatusAction, adminSetUserStatusAction } from '@/app/actions';
import { StatusButtons } from '@/components/StatusButtons';
import { cardClass } from '@/components/ui';
import { requireAdmin } from '@/lib/auth';

export const metadata: Metadata = { title: 'Админ' };

function hosts(redirectUris: string): string {
  return [
    ...new Set(
      redirectUris
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((u) => {
          try {
            return new URL(u).host;
          } catch {
            return u;
          }
        }),
    ),
  ].join(', ');
}

export default async function AdminPage() {
  const { supabase, userId } = await requireAdmin();
  const [users, clients, timezone] = await Promise.all([
    adminListUsers(supabase),
    adminListOAuthClients(supabase),
    getUserTimezone(supabase, userId),
  ]);
  // The server runs in UTC: show times in the admin's own timezone.
  const dateFmt = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });

  return (
    <>
      <header className="pt-6 pb-4">
        <h1 className="text-2xl font-bold">Админ</h1>
        <p className="text-sm text-muted">Новые аккаунты и приложения работают только после одобрения.</p>
      </header>

      <section aria-labelledby="apps-heading">
        <h2 id="apps-heading" className="mb-2 text-lg font-semibold">
          Приложения (OAuth)
        </h2>
        {clients.length === 0 ? (
          <p className="text-sm text-muted">Пока ни одно приложение не регистрировалось.</p>
        ) : (
          <ul className="space-y-2">
            {clients.map((c) => (
              <li key={c.client_id} className={`${cardClass} p-4`}>
                <p className="font-semibold">{c.client_name ?? 'Без названия'}</p>
                <p className="mt-0.5 text-sm break-all text-muted">Возврат на: {hosts(c.redirect_uris)}</p>
                <p className="mt-0.5 text-xs text-faint">
                  {c.registration_type === 'dynamic' ? 'Саморегистрация' : 'Создано вручную'} ·{' '}
                  {dateFmt.format(new Date(c.created_at))}
                </p>
                <div className="mt-3">
                  <StatusButtons status={c.status} onChange={adminSetClientStatusAction.bind(null, c.client_id)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8" aria-labelledby="users-heading">
        <h2 id="users-heading" className="mb-2 text-lg font-semibold">
          Пользователи
        </h2>
        <ul className="space-y-2">
          {users.map((u) => (
            <li key={u.user_id} className={`${cardClass} p-4`}>
              <p className="font-semibold break-all">
                {u.email}
                {u.is_admin ? <span className="ml-2 text-xs font-normal text-accent">админ</span> : null}
              </p>
              <p className="mt-0.5 text-xs text-faint">Регистрация: {dateFmt.format(new Date(u.created_at))}</p>
              <div className="mt-3">
                <StatusButtons
                  status={u.status}
                  disabled={u.user_id === userId}
                  onChange={adminSetUserStatusAction.bind(null, u.user_id)}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
