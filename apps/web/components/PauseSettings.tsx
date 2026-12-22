import type { IsoDate, Pause } from '@plannery/db';
import { endPauseAction, setPauseAction } from '@/app/actions';
import { pauseLabel } from '@/lib/format';
import { ActionForm } from './ActionForm';
import { AppBadge } from './AppBadge';
import { SubmitButton } from './SubmitButton';
import { inputClass, labelClass } from './ui';

/** Pauses all tasks between two dates, or resumes them. */
export function PauseSettings({ pause, today }: { pause: Pause | null; today: IsoDate }) {
  const running = pause !== null && pause.starts_on <= today;
  return (
    <div className="space-y-4">
      {running ? <AppBadge count={0} /> : null}
      <p className="text-sm text-muted">
        {pause
          ? `${running ? 'Идёт пауза' : 'Запланирована пауза'}: ${pauseLabel(pause, today)}`
          : 'Отпуск или перерыв: задач и напоминаний не будет, планы и серии сохранятся.'}
      </p>
      {/* The key resets the inputs to the saved dates. */}
      <ActionForm key={`${pause?.starts_on}:${pause?.ends_on}`} action={setPauseAction} className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <div>
            <label htmlFor="pause_from" className={labelClass}>
              С
            </label>
            <input
              id="pause_from"
              name="from"
              type="date"
              required
              defaultValue={pause?.starts_on ?? today}
              className={`${inputClass} max-w-44`}
            />
          </div>
          <div>
            <label htmlFor="pause_until" className={labelClass}>
              По (пусто — без срока)
            </label>
            <input
              id="pause_until"
              name="until"
              type="date"
              defaultValue={pause?.ends_on ?? ''}
              className={`${inputClass} max-w-44`}
            />
          </div>
        </div>
        <SubmitButton variant={pause ? 'secondary' : 'primary'}>{pause ? 'Изменить даты' : 'Поставить на паузу'}</SubmitButton>
      </ActionForm>
      {pause ? (
        <ActionForm action={endPauseAction}>
          <SubmitButton pendingLabel="Возвращаю…">{running ? 'Закончить паузу' : 'Отменить паузу'}</SubmitButton>
        </ActionForm>
      ) : null}
    </div>
  );
}
