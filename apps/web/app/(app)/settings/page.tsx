import { countPushSubscriptions, getNotificationSettings, getPause, todayIn } from '@plannery/db';
import type { Metadata } from 'next';
import { saveNotificationSettingsAction, signOutAction } from '@/app/actions';
import { ActionForm } from '@/components/ActionForm';
import { PauseSettings } from '@/components/PauseSettings';
import { PushSettings } from '@/components/PushSettings';
import { SubmitButton } from '@/components/SubmitButton';
import { TimezoneSetting } from '@/components/TimezoneSetting';
import { cardClass, inputClass, labelClass } from '@/components/ui';
import { requireSession } from '@/lib/auth';

export const metadata: Metadata = { title: 'Настройки' };

export default async function SettingsPage() {
  const { supabase, userId, profile } = await requireSession();
  const today = todayIn(profile.timezone);
  const [settings, devices, pause] = await Promise.all([
    getNotificationSettings(supabase, userId),
    countPushSubscriptions(supabase, userId),
    getPause(supabase, userId, today),
  ]);

  return (
    <>
      <header className="flex items-center justify-between pt-6 pb-4">
        <h1 className="text-2xl font-bold">Настройки</h1>
        <form action={signOutAction}>
          <button type="submit" className="-mr-2 min-h-11 px-2 text-sm text-muted hover:text-fg">
            Выйти
          </button>
        </form>
      </header>

      <section aria-labelledby="push-heading" className={`${cardClass} space-y-3 p-4`}>
        <h2 id="push-heading" className="font-semibold">
          Уведомления
        </h2>
        <PushSettings devices={devices} />
      </section>

      <section aria-labelledby="daily-heading" className={`${cardClass} mt-4 p-4`}>
        <h2 id="daily-heading" className="font-semibold">
          Вечернее напоминание
        </h2>
        <p className="mt-1 text-sm text-muted">
          Раз в день, если что-то из задач на сегодня не выполнено. Об окончании лимита времени уведомление
          приходит всегда.
        </p>
        <ActionForm action={saveNotificationSettingsAction} className="mt-4 space-y-4">
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              name="daily_enabled"
              defaultChecked={settings.daily_enabled}
              className="size-5 accent-(--color-accent)"
            />
            <span>Напоминать</span>
          </label>
          <div>
            <label htmlFor="daily_time" className={labelClass}>
              Время
            </label>
            <input
              id="daily_time"
              name="daily_time"
              type="time"
              required
              defaultValue={settings.daily_time}
              className={`${inputClass} max-w-36`}
            />
          </div>
          <SubmitButton>Сохранить</SubmitButton>
        </ActionForm>
      </section>

      <section aria-labelledby="pause-heading" className={`${cardClass} mt-4 p-4`}>
        <h2 id="pause-heading" className="mb-1 font-semibold">
          Пауза
        </h2>
        <PauseSettings pause={pause} today={today} />
      </section>

      <section aria-labelledby="tz-heading" className={`${cardClass} mt-4 p-4`}>
        <h2 id="tz-heading" className="sr-only">
          Часовой пояс
        </h2>
        <TimezoneSetting timezone={profile.timezone} />
      </section>
    </>
  );
}
