import { pluralRu, WEEKDAYS } from '@/lib/format';
import { inputClass, labelClass } from './ui';

interface TaskFieldsProps {
  title?: string;
  durationMin?: number | null;
  limitMin?: number | null;
  scheduleDays?: readonly number[];
  timesPerWeek?: number | null;
  remindAt?: string | null;
}

/** Title, duration, daily limit and weekday checkboxes shared by the create and edit forms. */
export function TaskFields({
  title = '',
  durationMin = null,
  limitMin = null,
  scheduleDays = [1, 2, 3, 4, 5, 6, 7],
  timesPerWeek = null,
  remindAt = null,
}: TaskFieldsProps) {
  return (
    <>
      <div>
        <label htmlFor="title" className={labelClass}>
          Название
        </label>
        <input
          id="title"
          name="title"
          defaultValue={title}
          required
          maxLength={200}
          autoComplete="off"
          placeholder="Испанский…"
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="duration_min" className={labelClass}>
          Минут в день
        </label>
        <input
          id="duration_min"
          name="duration_min"
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          defaultValue={durationMin ?? ''}
          placeholder="20"
          className={`${inputClass} max-w-32`}
        />
      </div>
      <div>
        <label htmlFor="limit_min" className={labelClass}>
          Не больше, минут в день
        </label>
        <input
          id="limit_min"
          name="limit_min"
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          defaultValue={limitMin ?? ''}
          placeholder="90"
          aria-describedby="limit_min_hint"
          className={`${inputClass} max-w-32`}
        />
        <p id="limit_min_hint" className="mt-1 text-xs text-faint">
          Необязательно. Запусти таймер на экране «Сегодня»: по истечении лимита придёт уведомление.
        </p>
      </div>
      <fieldset>
        <legend className={labelClass}>Дни</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => (
            <label key={d.value} className="cursor-pointer">
              <input
                type="checkbox"
                name="days"
                value={d.value}
                defaultChecked={scheduleDays.includes(d.value)}
                className="peer sr-only"
              />
              <span className="grid h-10 w-11 place-items-center rounded-xl border border-line text-sm text-muted peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-fg peer-focus-visible:outline-2 peer-focus-visible:outline-accent">
                {d.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="times_per_week" className={labelClass}>
          Сколько раз в неделю
        </label>
        <select
          id="times_per_week"
          name="times_per_week"
          defaultValue={timesPerWeek ?? ''}
          aria-describedby="times_per_week_hint"
          className={`${inputClass} max-w-64`}
        >
          <option value="">Каждый выбранный день</option>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <option key={n} value={n}>
              {n} {pluralRu(n, 'раз', 'раза', 'раз')} в неделю
            </option>
          ))}
        </select>
        <p id="times_per_week_hint" className="mt-1 text-xs text-faint">
          С целью на неделю задача видна в выбранные дни, пока цель не выполнена, а серия считается в неделях.
        </p>
      </div>
      <div>
        <label htmlFor="remind_at" className={labelClass}>
          Напомнить в
        </label>
        <input
          id="remind_at"
          name="remind_at"
          type="time"
          defaultValue={remindAt ?? ''}
          aria-describedby="remind_at_hint"
          className={`${inputClass} max-w-36`}
        />
        <p id="remind_at_hint" className="mt-1 text-xs text-faint">
          Необязательно. Придёт в дополнение к вечернему напоминанию, если задача ещё не выполнена. Уведомления
          включаются в «Настройках».
        </p>
      </div>
    </>
  );
}
