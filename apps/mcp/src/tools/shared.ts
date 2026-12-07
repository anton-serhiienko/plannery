import type { CallToolResult } from '@modelcontextprotocol/server';
import { DbError, isIsoDate, listTasks, type PlanneryClient } from '@plannery/db';
import { z } from 'zod';

/** Everything a tool needs: a DB client scoped (by convention) to one user. */
export interface ToolDeps {
  client: PlanneryClient;
  /** Owner of all data this server touches. The secret key bypasses RLS, so this is the only scope. */
  userId: string;
}

export const taskRefSchema = z
  .string()
  .trim()
  .min(1)
  .describe('Task id (UUID from list_tasks) or the exact task title, e.g. "Испанский".');

export const optionalDateSchema = z
  .string()
  .refine(isIsoDate, 'Expected a calendar date in YYYY-MM-DD format')
  .optional()
  .describe("Local date YYYY-MM-DD in the user's timezone. Omit for today.");

export const futureOrAnyDateSchema = z
  .string()
  .refine(isIsoDate, 'Expected a calendar date in YYYY-MM-DD format');

export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** Turns expected failures into tool errors the model can read and recover from. */
export async function safely(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DbError) return errorResult(`${error.kind}: ${error.message}`);
    if (error instanceof RangeError) return errorResult(`invalid_input: ${error.message}`);
    throw error;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accepts a task id or an exact (case-insensitive) title and returns the task id. */
export async function resolveTaskId(deps: ToolDeps, ref: string): Promise<string> {
  if (UUID_RE.test(ref)) return ref;
  const tasks = await listTasks(deps.client, deps.userId, { includeInactive: true });
  const wanted = ref.trim().toLocaleLowerCase();
  const matches = tasks.filter((t) => t.title.trim().toLocaleLowerCase() === wanted);
  const active = matches.filter((t) => t.is_active);
  const chosen = active.length === 1 ? active : matches;
  if (chosen.length === 1 && chosen[0]) return chosen[0].id;

  const titles = tasks.map((t) => `"${t.title}"${t.is_active ? '' : ' (inactive)'}`).join(', ');
  if (chosen.length === 0) {
    throw new DbError('not_found', `No task titled "${ref}". Existing tasks: ${titles || 'none'}.`);
  }
  throw new DbError('invalid_input', `Several tasks are titled "${ref}"; pass the task id instead.`);
}
