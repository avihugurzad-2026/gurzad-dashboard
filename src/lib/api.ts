import { supabase } from './supabase';
import { requireStepUp } from './security';

/** Call one of our own /api functions as the signed-in user. Throws an Error with a Hebrew message.
 *  A 428 answer means the action needs a fresh second verification: the sheet opens, and on success the call is made again. */
export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}, retried = false): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  const headers: Record<string, string> = {};
  if (data.session) headers.authorization = `Bearer ${data.session.access_token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(path, { method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'), headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  const j = r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => ({})) : {};
  if (r.status === 428 && !retried) {
    if (await requireStepUp('הפעולה הזו דורשת אימות נוסף')) return api<T>(path, init, true);
    throw new Error('הפעולה בוטלה: לא הושלם אימות נוסף');
  }
  if (!r.ok) throw new Error(j.error || 'משהו השתבש. נסה שוב.');
  return j as T;
}
