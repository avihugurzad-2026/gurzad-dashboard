// Agent farm bridge (Cloudflare Worker) — the farm runs on Avihu's Mac and is never exposed;
// the dashboard only drops goals/decisions into the bridge mailbox and receives signed status updates.
// Every call is HMAC-signed with a timestamp + nonce (see the bridge's src/index.js).
//
// Env: FARM_BRIDGE_URL (https://agent-farm-bridge.<acct>.workers.dev), FARM_BRIDGE_SECRET (= bridge DASHBOARD_SECRET),
//      FARM_OWNER_NUMBER (the only WhatsApp number allowed to use the farm tools; digits only).
import crypto from 'node:crypto';
import { env, has, safeEqual, sbAdmin } from './server.js';

export const farmReady = () => has('FARM_BRIDGE_URL', 'FARM_BRIDGE_SECRET', 'FARM_OWNER_NUMBER');
export const farmOwner = () => env('FARM_OWNER_NUMBER').replace(/\D/g, '');

const sign = (secret: string, ts: string, nonce: string, method: string, path: string, body: string) =>
  crypto.createHmac('sha256', secret).update(`${ts}.${nonce}.${method}.${path}.${body}`).digest('hex');

async function bridge(path: string, payload: Record<string, unknown> = {}) {
  const body = JSON.stringify(payload), ts = String(Date.now()), nonce = crypto.randomBytes(16).toString('hex');
  const r = await fetch(env('FARM_BRIDGE_URL').replace(/\/$/, '') + path, {
    method: 'POST', body, signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/json', 'x-farm-ts': ts, 'x-farm-nonce': nonce, 'x-farm-sig': sign(env('FARM_BRIDGE_SECRET'), ts, nonce, 'POST', path, body) },
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `bridge ${r.status}`), { status: r.status, detail: j });
  return j;
}

/* ---------- tools for the owner's agent (Gemini function calling format) ---------- */
export const FARM_TOOLS = [
  { name: 'farm_request', description: 'שליחת יעד ל"חוות הסוכנים" שרצה על המק של אביהו. המנכ"ל של החווה יחלק אותו לשלבים ויבקש אישור לפני כל ביצוע. השתמש רק כשאביהו מבקש במפורש להעביר משהו לחווה.', parameters: { type: 'OBJECT', properties: { goal: { type: 'STRING', description: 'היעד במילים של אביהו' } }, required: ['goal'] } },
  { name: 'farm_decide', description: 'אישור או דחייה של מה שממתין בחווה (תוכנית המנכ"ל או שלב). רק כשאביהו כתב במפורש "אשר <מספר>" או "דחה <מספר>". לעולם אל תאשר בעצמך.', parameters: { type: 'OBJECT', properties: { ref: { type: 'NUMBER', description: 'מספר הבקשה בחווה' }, decision: { type: 'STRING', enum: ['approve', 'reject'] }, feedback: { type: 'STRING' } }, required: ['ref', 'decision'] } },
  { name: 'farm_status', description: 'מצב הבקשות האחרונות בחוות הסוכנים', parameters: { type: 'OBJECT', properties: {} } },
] as const;

const STATUS_HE: Record<string, string> = { new: 'נשלח, ממתין שהחווה תאסוף (המק כבוי?)', received: 'המנכ"ל מתכנן', awaiting: 'ממתין לאישורך', decided: 'התקבלה החלטה', working: 'בעבודה', done: 'הושלם', failed: 'נעצר', cancelled: 'בוטל' };

export async function execFarmTool(name: string, args: Record<string, any>): Promise<unknown> {
  if (name === 'farm_request') {
    const goal = String(args.goal || '').trim();
    if (!goal) return { error: 'חסר יעד' };
    const { ref } = await bridge('/dashboard/request', { goal });
    return { ok: true, ref, note: `נשלח לחווה כבקשה #${ref}. כשהמנכ"ל יציע חלוקה תקבל הודעה עם אפשרות לאשר.` };
  }
  if (name === 'farm_decide') {
    const ref = Number(args.ref), decision = args.decision;
    if (!ref || !['approve', 'reject'].includes(decision)) return { error: 'צריך מספר בקשה והחלטה' };
    try { await bridge('/dashboard/decision', { ref, decision, feedback: String(args.feedback || '') }); }
    catch (e: any) { if (e.status === 409) return { error: `בקשה #${ref} לא ממתינה לאישור כרגע (${STATUS_HE[e.detail?.status] || e.detail?.status || ''})` }; throw e; }
    return { ok: true, note: decision === 'approve' ? `אושר. החווה תמשיך בבקשה #${ref}.` : `נדחה. בקשה #${ref} נעצרה.` };
  }
  if (name === 'farm_status') {
    const { requests } = await bridge('/dashboard/status');
    return (requests || []).map((r: any) => ({ ref: r.id, goal: r.goal, status: STATUS_HE[r.status] || r.status, summary: r.summary || '' }));
  }
  return { error: 'כלי לא מוכר' };
}

export const FARM_PROMPT = `\nחוות הסוכנים: לאביהו יש "חווה" של סוכני AI על המק שלו, עם מנכ"ל שמחלק יעדים לסוכנים. אפשר להעביר אליה יעד (farm_request), לבדוק מצב (farm_status), ולאשר או לדחות (farm_decide).
כללים קשיחים: לעולם אל תאשר בעצמך. farm_decide רק כשאביהו כתב במפורש "אשר <מספר>" או "דחה <מספר>" (או ניסוח חד-משמעי זהה). אם יש ספק לאיזה מספר הוא מתכוון, שאל.`;

/* ---------- inbound updates from the bridge ---------- */
/** Verify a bridge → dashboard update: HMAC + 5-minute window + single-use nonce (stored in gd_records). */
export async function verifyFarmUpdate(headers: Record<string, any>, path: string, body: string, workspaceId: string) {
  const ts = String(headers['x-farm-ts'] || ''), nonce = String(headers['x-farm-nonce'] || ''), sig = String(headers['x-farm-sig'] || '');
  if (!/^[a-f0-9]{16,64}$/.test(nonce) || Math.abs(Date.now() - Number(ts)) > 5 * 60 * 1000) return false;
  if (!safeEqual(sign(env('FARM_BRIDGE_SECRET'), ts, nonce, 'POST', path, body), sig)) return false;
  const { error } = await sbAdmin().from('gd_records').insert({ id: `farm-nonce-${nonce}`, workspace_id: workspaceId, collection: 'farm_nonces', data: { at: Date.now() } });
  return !error;
}

export function farmUpdateText(u: { ref: number; status: string; summary?: string }) {
  const s = (u.summary || '').trim();
  if (u.status === 'awaiting') return `🤖 החווה, בקשה #${u.ref}\n${s}\n\nלאשר? השב "אשר ${u.ref}" או "דחה ${u.ref}".`;
  if (u.status === 'done') return `✅ החווה סיימה את בקשה #${u.ref}\n${s}`;
  if (u.status === 'failed' || u.status === 'cancelled') return `⚠️ החווה, בקשה #${u.ref}: ${s || STATUS_HE[u.status]}`;
  return '';
}
