import { DbError } from '@plannery/db';

export type ActionState = { error: string } | { ok: true; message?: string } | null;

/** Maps expected failures to a short Russian message; rethrows the unexpected. */
export function toUserMessage(error: unknown): string {
  if (error instanceof DbError) {
    if (/plan starts on/i.test(error.message)) {
      return 'План ещё не начался: этот день нельзя отметить.';
    }
    if (/future date/i.test(error.message)) return 'Нельзя отметить будущий день.';
    if (/not part of today/i.test(error.message)) return 'Этой задачи сегодня нет в расписании.';
    if (/already done today/i.test(error.message)) return 'Задача уже выполнена сегодня.';
    if (/is skipped today/i.test(error.message)) return 'Задача сегодня пропущена. Сначала верни её.';
    if (/before skipping/i.test(error.message)) return 'День уже выполнен. Сначала сними отметку.';
    if (/times_per_week/i.test(error.message)) return 'Цель на неделю больше, чем выбрано дней.';
    if (/pause ends/i.test(error.message)) return 'Пауза заканчивается раньше, чем начинается.';
    if (/pause is active/i.test(error.message)) return 'Пауза уже идёт. Сначала закончи её.';
    if (/pause overlaps/i.test(error.message)) return 'Эти даты пересекаются с прошлой паузой.';
    if (/is not part of/i.test(error.message)) return 'В этот день задачи нет в расписании.';
    switch (error.kind) {
      case 'not_found':
        return 'Не найдено. Обнови страницу.';
      case 'invalid_input':
        return 'Проверь введённые данные.';
      case 'forbidden':
        return 'Нет доступа.';
      case 'conflict':
        return 'Конфликт данных. Обнови страницу и попробуй ещё раз.';
      default:
        break;
    }
  }
  if (error instanceof RangeError) return 'Проверь введённые данные.';
  throw error;
}
