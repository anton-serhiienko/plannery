import { z } from 'zod';

/** Shared input validation (used by the MCP server and the web app). */

export const isoDateSchema = z.iso.date();

export const scheduleSchema = z.union([
  z.enum(['daily', 'weekdays']),
  z.array(z.number().int().min(1).max(7)).min(1).max(7),
]);

export const taskTitleSchema = z.string().trim().min(1).max(200);
export const durationSchema = z.number().int().min(1).max(1440);
export const timesPerWeekSchema = z.number().int().min(1).max(7);
/** Local time "HH:MM", 24-hour. */
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const stepDescriptionSchema = z.string().trim().min(1).max(2000);
export const noteSchema = z.string().trim().max(4000);
export const stepStatusSchema = z.enum(['pending', 'done', 'skipped']);
export const skipReasonSchema = z.enum(['sick', 'rest', 'other']);
export const effortSchema = z.enum(['easy', 'normal', 'hard']);

/** Target a step either by id or by its current 1-based position. */
const stepRef = {
  step_id: z.uuid().optional(),
  position: z.number().int().min(1).optional(),
};

export const stepOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('insert'),
    description: stepDescriptionSchema,
    position: z.number().int().min(1).optional(),
  }),
  z.object({
    op: z.literal('update'),
    ...stepRef,
    description: stepDescriptionSchema.optional(),
    status: stepStatusSchema.optional(),
  }),
  z.object({ op: z.literal('delete'), ...stepRef }),
  z.object({ op: z.literal('move'), ...stepRef, to: z.number().int().min(1) }),
]);

export type StepOp = z.infer<typeof stepOpSchema>;
