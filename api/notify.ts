import { waitUntil } from '@vercel/functions';
import { env, isCron, handler, HttpError, requireMember, safeEqual, sbAdmin } from './_lib/server.js';
import { ensureRentRows, notifyWorkspace, pushReady, notifyEvent } from './_lib/push.js';
import { mailAssigned, mailDueReminders, mailReady, mailTest } from './_lib/reminders.js';
import { pushAll } from './_lib/google.js';
import { ensureTemplatesThrottled, sendDueReminders } from './_lib/wa-reminders.js';
import { warmMetaSnapshots, type WarmPart } from './_lib/meta-campaigns.js';
import { metaCampaignsReady, runMetaDailyAgent, sendMetaYesterdayWhatsAppReport } from './_lib/meta-campaigns.js';

export const maxDuration = 300; // the daily Meta warm-up loads many ranges

/** Last time each scheduled job ran, for the health check in Settings → חיבורים. */
async function heartbeat(job: string) {
  try {
    const sb = sbAdmin();
    const { data: ws } = await sb.from('gd_workspaces').select('id').order('created_at').limit(1).maybeSingle();
    if (ws) await sb.from('gd_records').upsert({ id: `heartbeat-${job}`, workspace_id: ws.id, collection: 'sys_heartbeat', data: { job, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
  } catch { /* never fail a job on this */ }
}

// GET  (Vercel cron, daily ~07:10 Israel time, CRON_SECRET): phone pushes for new alerts, email reminders
//      for tasks/events N days ahead, and the daily dashboard → Google Calendar sync.
// POST { action: 'assigned', collection, id } (signed-in member): email the person just assigned.
// POST { action: 'test', subject, body }      (owner): send the template to yourself.
export default handler(async (req, res) => {
  if (req.method === 'POST' && ['meta_warm', 'templates_retry'].includes(String(req.body?.action))) {
    const me = await requireMember(req);
    if (me.role !== 'owner') throw new HttpError(403, 'רק הבעלים');
    if (req.body.action === 'meta_warm') {
      waitUntil(warmMetaSnapshots(me.workspaceId).then(() => heartbeat('meta_warm')).catch((e) => console.error('manual warm', e)));
      res.json({ ok: true, started: true });
      return;
    }
    res.json({ ok: true, templates: await ensureTemplatesThrottled(me.workspaceId, true) });
    return;
  }
  if (req.method === 'POST') {
    const me = await requireMember(req);
    if (!mailReady()) throw new HttpError(503, 'שירות המייל לא מוגדר');
    const b = req.body ?? {};
    const from = String(me.user.user_metadata?.name || me.user.email || '');
    if (b.action === 'assigned') { res.json({ sent: await mailAssigned(me.workspaceId, String(b.collection), String(b.id), from) }); return; }
    if (b.action === 'test') {
      if (me.role !== 'owner') throw new HttpError(403, 'רק הבעלים');
      await mailTest(me.user.email!, String(b.subject || '').slice(0, 200), String(b.body || '').slice(0, 4000), from);
      res.json({ ok: true });
      return;
    }
    throw new HttpError(400, 'פעולה לא מוכרת');
  }

  // Every few minutes from Supabase pg_cron (Vercel Hobby crons run at most daily): due WhatsApp reminders.
  if (req.query?.job === 'reminders') {
    const key = env('REMINDERS_KEY');
    if (!key || !safeEqual(String(req.headers['x-reminders-key'] || ''), key)) throw new HttpError(401, 'לא מורשה');
    const sent = await sendDueReminders();
    const { data: ws0 } = await sbAdmin().from('gd_workspaces').select('id').order('created_at').limit(1).maybeSingle();
    let templates: unknown = null;
    try { if (ws0) templates = await ensureTemplatesThrottled(ws0.id); } catch (e) { templates = { error: (e as Error).message }; }
    await heartbeat('reminders');
    res.json({ ok: true, sent, templates });
    return;
  }
  if (!isCron(req.headers.authorization)) throw new HttpError(401, 'לא מורשה');
  const sb = sbAdmin();
  const { data: wss } = await sb.from('gd_workspaces').select('id');
  // Daily (see vercel.json): load every Meta range + active clients so the campaigns page always has recent data.
  if (req.query?.job === 'meta_warm') {
    const out: Record<string, unknown> = {};
    const part = (['short', 'long', 'accounts'].includes(String(req.query.part)) ? req.query.part : 'short') as WarmPart;
    let failed = 0;
    for (const { id } of wss ?? []) { try { out[id] = await warmMetaSnapshots(id, part); } catch (e) { failed++; console.error('meta warm', part, id, e); out[id] = { error: (e as Error).message }; } }
    if (!failed) await heartbeat('meta_warm');
    res.json({ ok: !failed, job: 'meta_warm', result: out });
    return;
  }
  // Extra morning slots (see vercel.json): only the WhatsApp report, which sends at the hour set in Settings.
  if (req.query?.job === 'wa') {
    const wa: Record<string, unknown> = {};
    for (const { id } of wss ?? []) {
      try { wa[id] = metaCampaignsReady() ? await sendMetaYesterdayWhatsAppReport(id) : { sent: false, skippedReason: 'meta_not_configured' }; }
      catch (e) { console.error('meta wa daily report failed', id, e); wa[id] = { error: (e as Error).message }; }
    }
    await heartbeat('wa');
    res.json({ ok: true, job: 'wa', result: wa });
    return;
  }
  const out: Record<string, unknown> = {};
  for (const { id } of wss ?? []) {
    const r: Record<string, unknown> = {};
    try { r.rent = await ensureRentRows(id); } catch (e) { console.error('rent rows failed', id, e); r.rent = { error: true }; }
    try { if (pushReady()) r.push = await notifyWorkspace(id); } catch (e) { console.error('notify failed', id, e); r.push = { error: true }; }
    try { if (pushReady() && isFridayIL()) r.weekly = await weeklySpend(id); } catch (e) { console.error('weekly failed', id, e); r.weekly = { error: true }; }
    try { r.mail = await mailDueReminders(id); } catch (e) { console.error('reminders failed', id, e); r.mail = { error: true }; }
    try {
      if (metaCampaignsReady()) {
        const rev = await runMetaDailyAgent(id, 7);
        r.metaAgent = { count: rev.recommendations.length };
        if (pushReady() && rev.recommendations.length > 0) {
          await notifyEvent(id, {
            id: 'meta-agent-' + rev.date,
            level: rev.recommendations.some((x) => x.priority === 'high') ? 'warn' : 'info',
            area: 'business',
            title: 'סקירת קמפיינים במטא מוכנה',
            detail: `${rev.recommendations.length} המלצות אופטימיזציה ממתינות לאישור באדיג׳יטל`,
            to: '/meta-campaigns',
            sort: -35,
          });
        }
        try {
          r.metaWhatsApp = await sendMetaYesterdayWhatsAppReport(id);
        } catch (we) {
          console.error('meta wa daily report failed', id, we);
          r.metaWhatsApp = { error: (we as Error).message };
        }
      }
    } catch (e) { console.error('meta agent cron failed', id, e); r.metaAgent = { error: true }; }
    out[id] = r;
  }
  let google: unknown = null;
  try { google = await pushAll(); } catch (e) { console.error('google sync failed', e); google = { error: true }; }
  // housekeeping: used/expired login codes older than a day, mail log older than 60 days
  await sb.from('gd_otp').delete().lt('expires_at', new Date(Date.now() - 864e5).toISOString());
  await sb.from('gd_notify_log').delete().eq('level', 'mail').lt('last_sent_at', new Date(Date.now() - 60 * 864e5).toISOString());
  await heartbeat('daily');
  res.json({ ok: true, workspaces: (wss ?? []).length, result: out, google });
});

/** Friday (Israel time): push "how much we spent this week" like a chat message. */
function isFridayIL() {
  return new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem', weekday: 'short' }) === 'Fri';
}
async function weeklySpend(workspaceId: string) {
  const sb = sbAdmin();
  const now = new Date();
  const ilNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' }));
  const start = new Date(ilNow); start.setDate(start.getDate() - 6);
  const from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  const { data } = await sb.from('gd_records').select('data').eq('workspace_id', workspaceId).in('collection', ['transactions', 'biz_expenses']);
  let total = 0, count = 0;
  for (const r of data ?? []) {
    const d = r.data as any;
    if (!d?.date || d.date < from) continue;
    if (d.kind && d.kind !== 'הוצאה') continue;
    total += Number(d.amount ?? d.amount_gross ?? 0); count++;
  }
  const ils = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(total);
  return notifyEvent(workspaceId, { id: 'weekly-' + from, level: 'info', area: 'home', title: 'סיכום שבוע', detail: `השבוע הוצאתם ${ils} ב-${count} הוצאות`, to: '/home', sort: -40 });
}
