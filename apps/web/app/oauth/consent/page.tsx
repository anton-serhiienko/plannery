import { oauthClientStatus } from '@plannery/db';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { approveConsentAction, denyConsentAction } from '@/app/actions';
import { ConsentButtons } from '@/components/ConsentButtons';
import { cardClass } from '@/components/ui';
import { requireSession } from '@/lib/auth';

export const metadata: Metadata = { title: 'Доступ приложения' };

function host(uri: string): string {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="pt-safe mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6">{children}</main>;
}

export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string }>;
}) {
  const { authorization_id: authorizationId } = await searchParams;
  const { supabase, profile } = await requireSession();

  if (!authorizationId) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Нет запроса на доступ</h1>
        <p className="mt-2 text-muted">Начни подключение заново в приложении.</p>
      </Shell>
    );
  }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Запрос устарел</h1>
        <p className="mt-2 text-muted">Начни подключение заново в приложении.</p>
      </Shell>
    );
  }
  // Already approved earlier: Supabase continues without asking again.
  // Access is still re-checked on every request (app approval in RLS).
  if ('redirect_url' in data) redirect(data.redirect_url);

  const status = await oauthClientStatus(supabase, data.client.id);
  const returnHost = host(data.redirect_uri);
  const canApprove = status === 'approved' || (status === 'pending' && profile.is_admin);

  return (
    <Shell>
      <p className="text-sm text-muted">Запрос доступа</p>
      <h1 className="mt-1 text-2xl font-bold">{data.client.name || 'Приложение'}</h1>
      <p className="mt-2 text-muted">хочет читать и изменять твои задачи и планы в Plannery.</p>

      <dl className={`${cardClass} mt-6 space-y-2 p-4 text-sm`}>
        <div>
          <dt className="text-faint">Вернёт на сайт</dt>
          <dd className="font-semibold break-all">{returnHost}</dd>
        </div>
        {data.client.uri ? (
          <div>
            <dt className="text-faint">Сайт приложения</dt>
            <dd className="break-all">{host(data.client.uri)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-faint">Аккаунт</dt>
          <dd className="break-all">{data.user.email}</dd>
        </div>
      </dl>

      <p className="mt-4 text-sm text-muted">
        Разрешай, только если сам сейчас подключаешь это приложение и адрес возврата тебе знаком (для Claude —
        claude.ai).
      </p>

      {status === 'pending' && profile.is_admin ? (
        <p className="mt-4 rounded-xl bg-yellow-300/10 px-3 py-2 text-sm text-yellow-200">
          Приложение новое и ещё не одобрено. «Разрешить» одобрит его как администратор.
        </p>
      ) : null}
      {status === 'pending' && !profile.is_admin ? (
        <p className="mt-4 rounded-xl bg-yellow-300/10 px-3 py-2 text-sm text-yellow-200">
          Приложение ждёт одобрения администратора. Попробуй подключиться позже.
        </p>
      ) : null}
      {status === 'blocked' ? (
        <p className="mt-4 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger">Приложение заблокировано.</p>
      ) : null}

      <ConsentButtons
        canApprove={canApprove}
        approveLabel={status === 'pending' ? 'Одобрить и разрешить' : 'Разрешить'}
        onApprove={approveConsentAction.bind(null, authorizationId, data.client.id, status === 'pending')}
        onDeny={denyConsentAction.bind(null, authorizationId)}
      />
    </Shell>
  );
}
