import crypto from 'node:crypto';
import { env, has, sbAdmin } from './server.js';
import { notifyEvent } from './push.js';

// WhatsApp reminders the agent schedules ("תזכיר לי מחר ב-9 …") plus the approved templates that let the bot
// write first when the 24h customer-service window is closed.

const KAPSO_META = 'https://api.kapso.ai/meta/whatsapp/v24.0';
const IL = 'Asia/Jerusalem';

export const REMINDER_TEMPLATE = 'gd_reminder';
export const REPORT_TEMPLATE = 'morning_report';

/** Templates we submit to Meta (via Kapso) once. Utility category, Hebrew. */
const TEMPLATES = [
  {
    name: REMINDER_TEMPLATE,
    language: 'he',
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: '⏰ תזכורת שביקשת: {{1}}. אפשר לסמן בכפתורים למטה.', example: { body_text: [['להוציא חשבונית לטוסום']] } },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'בוצע' }, { type: 'QUICK_REPLY', text: 'הזכר שוב בעוד שעה' }] },
    ],
  },
  {
    name: REPORT_TEMPLATE,
    language: 'he',
    category: 'UTILITY',
    components: [
      { type: 'BODY', text: '☀️ בוקר טוב! דוח מטא של אתמול מוכן: הוצאה {{1}}, {{2}} פניות. לחץ על הכפתור לקבלת הדוח המלא.', example: { body_text: [['₪1,202', '37']] } },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'שלח דוח' }] },
    ],
  },
];

const headers = () => ({ 'X-API-Key': env('KAPSO_API_KEY'), 'content-type': 'application/json' });

async function wabaId(): Promise<string> {
  if (has('KAPSO_WABA_ID')) return env('KAPSO_WABA_ID');
  const r = await fetch(`https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/${env('KAPSO_PHONE_NUMBER_ID')}`, { headers: headers(), signal: AbortSignal.timeout(8000) });
  const j: any = await r.json().catch(() => ({}));
  const id = j?.data?.business_account_id ?? j?.business_account_id;
  if (!id) throw new Error(`לא הצלחתי למצוא את מזהה חשבון הווטסאפ העסקי ב-Kapso (${r.status})`);
  return String(id);
}

/** Submit our templates to Meta if they don't exist yet; returns each template's status. Safe to call often. */
export async function ensureTemplates(): Promise<Record<string, string>> {
  if (!has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID')) return {};
  const waba = await wabaId();
  const out: Record<string, string> = {};
  for (const t of TEMPLATES) {
    const lr = await fetch(`${KAPSO_META}/${waba}/message_templates?name=${t.name}&limit=10`, { headers: headers(), signal: AbortSignal.timeout(8000) });
    const lj: any = await lr.json().catch(() => ({}));
    const found = (lj.data ?? []).find((x: any) => x.name === t.name);
    if (found) { out[t.name] = String(found.status); continue; }
    const cr = await fetch(`${KAPSO_META}/${waba}/message_templates`, { method: 'POST', headers: headers(), body: JSON.stringify(t), signal: AbortSignal.timeout(10000) });
    const cj: any = await cr.json().catch(() => ({}));
    out[t.name] = cr.ok ? String(cj.status || 'PENDING') : `ERROR ${cr.status}: ${JSON.stringify(cj).slice(0, 200)}`;
    if (!cr.ok) console.error('kapso template create', t.name, cr.status, JSON.stringify(cj).slice(0, 300));
  }
  return out;
}

async function sendText(to: string, body: string) {
  const r = await fetch(`${KAPSO_META}/${env('KAPSO_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST', headers: headers(), signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body } }),
  });
  if (!r.ok) throw new Error(`Kapso ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export async function sendTemplate(to: string, name: string, params: string[], lang = 'he') {
  const r = await fetch(`${KAPSO_META}/${env('KAPSO_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST', headers: headers(), signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
      // Template parameters may not contain newlines or tabs.
      template: { name, language: { code: lang }, components: [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: p.replace(/\s+/g, ' ').slice(0, 900) })) }] },
    }),
  });
  if (!r.ok) throw new Error(`Kapso template ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

/** True when the person wrote to the bot in the last ~23.5 hours (WhatsApp's customer-service window). */
export async function withinCustomerWindow(workspaceId: string, phone: string): Promise<boolean> {
  const { data } = await sbAdmin().from('gd_records').select('data').eq('workspace_id', workspaceId).eq('collection', 'wa_messages')
    .gte('created_at', new Date(Date.now() - 23.5 * 3600e3).toISOString()).order('created_at', { ascending: false }).limit(60);
  return (data ?? []).some((r: any) => r.data?.direction === 'in' && String(r.data?.from || '') === phone);
}

/** "2026-12-01T09:00" in Israel time → Date (handles summer time). */
export function israelLocalToDate(local: string): Date | null {
  const m = String(local).trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as unknown as number[];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // Offset of Israel from UTC at that moment.
  const asIL = new Date(new Date(guess).toLocaleString('en-US', { timeZone: IL }));
  const asUTC = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess - (asIL.getTime() - asUTC.getTime()));
}

export function israelNowLabel(d = new Date()) {
  return new Intl.DateTimeFormat('he-IL', { timeZone: IL, weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}
const isoIL = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: IL, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

export const WA_REMINDER_TOOLS = [
  {
    name: 'schedule_whatsapp_reminder',
    description: 'קובע תזכורת שתישלח למשתמש כאן בווטסאפ בשעה מסוימת (שעון ישראל). השתמש כשהמשתמש מבקש "תזכיר לי…" עם זמן. אם לא צוינה שעה, שאל או בחר 09:00 בבוקר של היום המבוקש.',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: { type: 'STRING', description: 'נוסח התזכורת, קצר וברור' },
        when: { type: 'STRING', description: 'מועד בשעון ישראל בפורמט YYYY-MM-DDTHH:mm' },
      },
      required: ['text', 'when'],
    },
  },
  {
    name: 'list_whatsapp_reminders',
    description: 'מציג את התזכורות שעוד לא נשלחו בווטסאפ',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'cancel_whatsapp_reminder',
    description: 'מבטל תזכורת לפי המזהה שלה (מ-list_whatsapp_reminders)',
    parameters: { type: 'OBJECT', properties: { id: { type: 'STRING' } }, required: ['id'] },
  },
];

export async function execReminderTool(workspaceId: string, phone: string, name: string, args: Record<string, any>): Promise<unknown> {
  const sb = sbAdmin();
  if (name === 'schedule_whatsapp_reminder') {
    const at = israelLocalToDate(String(args.when || ''));
    if (!at) return { error: 'מועד לא תקין, צריך YYYY-MM-DDTHH:mm' };
    if (at.getTime() < Date.now() - 60e3) return { error: 'המועד כבר עבר' };
    const text = String(args.text || '').trim().slice(0, 500);
    if (!text) return { error: 'חסר נוסח' };
    const id = `rem-${crypto.randomUUID()}`;
    await sb.from('gd_records').insert({ id, workspace_id: workspaceId, collection: 'wa_reminders', data: { text, at: at.toISOString(), at_il: isoIL(at), to: phone, status: 'pending' } });
    return { ok: true, id, when_israel: isoIL(at), note: 'התזכורת תישלח כאן בווטסאפ בזמן הזה (בדיוק של עד כמה דקות)' };
  }
  if (name === 'list_whatsapp_reminders') {
    const { data } = await sb.from('gd_records').select('id, data').eq('workspace_id', workspaceId).eq('collection', 'wa_reminders').eq('data->>status', 'pending').order('created_at').limit(30);
    return (data ?? []).map((r: any) => ({ id: r.id, text: r.data.text, when_israel: r.data.at_il }));
  }
  if (name === 'cancel_whatsapp_reminder') {
    const { data } = await sb.from('gd_records').select('data').eq('id', String(args.id || '')).eq('workspace_id', workspaceId).maybeSingle();
    if (!data) return { error: 'לא נמצאה תזכורת כזו' };
    await sb.from('gd_records').update({ data: { ...(data.data as any), status: 'cancelled' } }).eq('id', String(args.id));
    return { ok: true };
  }
  return { error: 'כלי לא מוכר' };
}

/** "הזכר שוב בעוד שעה" on a reminder template: push the last sent reminder by one hour. */
export async function snoozeLastReminder(workspaceId: string, phone: string): Promise<string | null> {
  const sb = sbAdmin();
  const { data } = await sb.from('gd_records').select('id, data').eq('workspace_id', workspaceId).eq('collection', 'wa_reminders').eq('data->>status', 'sent').order('updated_at', { ascending: false }).limit(5);
  const last = (data ?? []).find((r: any) => r.data.to === phone);
  if (!last) return null;
  const at = new Date(Date.now() + 3600e3);
  await sb.from('gd_records').insert({ id: `rem-${crypto.randomUUID()}`, workspace_id: workspaceId, collection: 'wa_reminders', data: { text: last.data.text, at: at.toISOString(), at_il: isoIL(at), to: phone, status: 'pending' } });
  return `בסדר, אזכיר לך שוב ב-${isoIL(at).slice(11)} ⏰`;
}

/** Send every reminder that is due. Called every few minutes (Supabase pg_cron → /api/notify?job=reminders). */
export async function sendDueReminders() {
  const sb = sbAdmin();
  const { data } = await sb.from('gd_records').select('id, workspace_id, data').eq('collection', 'wa_reminders').eq('data->>status', 'pending').lte('data->>at', new Date().toISOString()).limit(20);
  const results: { id: string; ok: boolean; via?: string; error?: string }[] = [];
  for (const r of data ?? []) {
    const d = r.data as any;
    // Claim it first so two overlapping runs never send twice.
    const { data: claimed } = await sb.from('gd_records').update({ data: { ...d, status: 'sending' }, updated_at: new Date().toISOString() }).eq('id', r.id).eq('data->>status', 'pending').select('id');
    if (!claimed?.length) continue;
    let via = 'text', error = '';
    try {
      if (await withinCustomerWindow(r.workspace_id, d.to)) await sendText(d.to, `⏰ *תזכורת:* ${d.text}`);
      else { via = 'template'; await sendTemplate(d.to, REMINDER_TEMPLATE, [d.text]); }
    } catch (e) { error = (e as Error).message; }
    await sb.from('gd_records').update({ data: { ...d, status: error ? 'failed' : 'sent', via, error: error || undefined, sent_at: new Date().toISOString() }, updated_at: new Date().toISOString() }).eq('id', r.id);
    await sb.from('gd_records').insert({ id: `${r.id}-out`, workspace_id: r.workspace_id, collection: 'wa_messages', data: { direction: 'out', text: `⏰ תזכורת: ${d.text}`, at: new Date().toISOString(), to: d.to, kind: 'reminder', via, error: error || undefined } });
    // Phone push as a backup, so a blocked WhatsApp message is never silently lost.
    await notifyEvent(r.workspace_id, { id: `reminder-${r.id}`, level: error ? 'warn' : 'info', area: 'home', title: '⏰ תזכורת', detail: d.text.slice(0, 140), to: '/whatsapp', sort: -60 }).catch(() => null);
    results.push({ id: r.id, ok: !error, via, ...(error ? { error } : {}) });
  }
  return results;
}

/** Run ensureTemplates at most once an hour until every template is approved. */
export async function ensureTemplatesThrottled(workspaceId: string, force = false) {
  const sb = sbAdmin();
  const id = `wa-templates-${workspaceId}`;
  const { data } = await sb.from('gd_records').select('data, updated_at').eq('id', id).maybeSingle();
  const st = (data?.data ?? {}) as Record<string, string>;
  const allOk = TEMPLATES.every((t) => st[t.name] === 'APPROVED');
  if (!force && data && (allOk || Date.now() - new Date(data.updated_at).getTime() < 3600e3)) return st;
  const next = await ensureTemplates();
  await sb.from('gd_records').upsert({ id, workspace_id: workspaceId, collection: 'wa_meta', data: next, updated_at: new Date().toISOString() });
  return next;
}
