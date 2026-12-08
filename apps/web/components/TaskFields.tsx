import { WEEKDAYS } from '@/lib/format';
import { inputClass, labelClass } from './ui';

interface TaskFieldsProps {
  title?: string;
  durationMin?: number | null;
  scheduleDays?: readonly number[];
}

/** Title, duration and weekday checkboxes shared by the create and edit forms. */
export function TaskFields({ title = '', durationMin = null, scheduleDays = [1, 2, 3, 4, 5, 6, 7] }: TaskFieldsProps) {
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
    </>
  );
}
