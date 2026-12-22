import { getDay, isoDateSchema, markDone, openCount } from '@plannery/db';
import { z } from 'zod';
import { requireSession } from '@/lib/auth';
import { toUserMessage } from '@/lib/errors';
import { isSameOrigin } from '@/lib/origin';

const bodySchema = z.object({ task_id: z.uuid(), date: isoDateSchema });

/**
 * "Done" in a push notification. Called by public/sw.js: a service worker cannot call
 * a Server Action. Same session, RLS and mark_done as in the app.
 * Answers with the number of tasks left today, for the badge on the app icon.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request.headers)) return Response.json({ error: 'Нет доступа.' }, { status: 403 });
  // Signed out: redirects to /login, which the service worker treats as a failure.
  const { supabase, userId } = await requireSession();
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: 'Проверь введённые данные.' }, { status: 400 });
  try {
    await markDone(supabase, userId, { taskId: body.data.task_id, date: body.data.date });
    return Response.json({ open: openCount(await getDay(supabase, userId)) });
  } catch (error) {
    return Response.json({ error: toUserMessage(error) }, { status: 422 });
  }
}
