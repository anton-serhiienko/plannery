import type { PostgrestError } from '@supabase/supabase-js';

export type DbErrorKind = 'not_found' | 'invalid_input' | 'forbidden' | 'conflict' | 'unknown';

/** A database failure mapped to a small set of kinds the callers can act on. */
export class DbError extends Error {
  readonly kind: DbErrorKind;
  readonly code: string | undefined;

  constructor(kind: DbErrorKind, message: string, code?: string) {
    super(message);
    this.name = 'DbError';
    this.kind = kind;
    this.code = code;
  }
}

const KIND_BY_SQLSTATE: Record<string, DbErrorKind> = {
  P0002: 'not_found', // raised by our functions
  PGRST116: 'not_found', // .single() returned no rows
  '22023': 'invalid_input', // raised by our functions
  '22P02': 'invalid_input', // invalid text representation (bad uuid / enum)
  '23514': 'invalid_input', // check constraint
  '23502': 'invalid_input', // not null
  '23505': 'conflict', // unique
  '23503': 'conflict', // foreign key
  '23P01': 'conflict', // exclusion constraint (overlapping pauses)
  '42501': 'forbidden', // insufficient privilege / RLS
};

export function toDbError(error: PostgrestError): DbError {
  return new DbError(KIND_BY_SQLSTATE[error.code] ?? 'unknown', error.message, error.code);
}

/** Unwraps a supabase-js result, throwing DbError on failure. */
export function unwrap<T>(result: { data: T; error: PostgrestError | null }): NonNullable<T> {
  if (result.error) throw toDbError(result.error);
  if (result.data === null || result.data === undefined) {
    throw new DbError('not_found', 'No data returned');
  }
  return result.data;
}
