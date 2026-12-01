import crypto from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import { env, handler, has, HttpError, recordsData, requireMember, sbAdmin, scopedRecordsData } from './_lib/server.js';
import { waitUntil } from '@vercel/functions';
import { GeminiBusy, geminiAgentReply, transcribeVoice, whileBusy } from './_lib/gemini.js';
import { downloadMedia, ingest, pickTarget, question, saveExpense, targets, type Receipt } from './_lib/receipts.js';
import {
  createCreativeDraft,
  isCreativeReferenceCaption,
  signedCreativeUrl,
  storeCreativeBuffer,
  type CreativeMediaAttachment,
} from './_lib/meta-creative.js';
import { takePendingReport } from './_lib/meta-campaigns.js';
import { snoozeLastReminder } from './_lib/wa-reminders.js';
import { ruleBasedReply } from '../shared/agent.js';
import { notifyEvent } from './_lib/push.js';
import { farmOwner, farmReady, farmUpdateText, verifyFarmUpdate } from './_lib/farm.js';

// Kapso → this endpoint (event: whatsapp.message.received). Docs: https://docs.kapso.ai/docs/platform/webhooks/overview
export const config = { api: { bodyParser: false } }; // raw body is needed for the signature
export const maxDuration = 60; // seconds; the background reply must finish inside this

async function rawBody(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks);
}

/** The webhook secret: KAPSO_WEBHOOK_SECRET if set, otherwise derived from the service-role key (never leaves the server). */
function webhookSecret() {
  if (has('KAPSO_WEBHOOK_SECRET')) return env('KAPSO_WEBHOOK_SECRET');
  if (!has('SUPABASE_SERVICE_ROLE_KEY')) return '';
  return crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY')).update('gd-kapso-webhook-v1').digest('hex');
}

function verify(raw: Buffer, signature: string) {
  const secret = webhookSecret();
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(signature || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendWhatsApp(to: string, body: string) {
  const r = await fetch(`https://api.kapso.ai/meta/whatsapp/v24.0/${env('KAPSO_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { 'X-API-Key': env('KAPSO_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body } }),
  });
  if (r.ok) console.log('wa: reply sent');
  if (!r.ok) console.error('Kapso send failed', r.status, (await r.text()).slice(0, 300));
}

async function sendWhatsAppImage(to: string, imageUrl: string, caption?: string) {
  const r = await fetch(`https://api.kapso.ai/meta/whatsapp/v24.0/${env('KAPSO_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { 'X-API-Key': env('KAPSO_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'image',
      image: { link: imageUrl, ...(caption ? { caption } : {}) },
    }),
  });
  if (r.ok) console.log('wa: image sent');
  if (!r.ok) console.error('Kapso image send failed', r.status, (await r.text()).slice(0, 300));
}

function formatCreativeApprovalMessage(
  draft: {
    accountName?: string;
    adName: string;
    feedAspect: string;
    primaryText: string;
    headline: string;
    description: string;
    ctaType: string;
  },
  adsets: { id: string; name: string; campaignName: string; status: string }[] = [],
) {
  const lines = [
    `🎨 *טיוטת מודעה מוכנה לאישור*${draft.accountName ? ` · ${draft.accountName}` : ''}`,
    `שלחתי לך עכשיו *2 גרסאות*: פיד (${draft.feedAspect}) + סטורי/רילס (9:16) 👆`,
    '',
    `📝 *הצעת המלל למודעה:*`,
    `*כותרת:* ${draft.headline}`,
    `*טקסט ראשי:*\n${draft.primaryText}`,
    `*תיאור קצר:* ${draft.description}`,
    `*כפתור (CTA):* ${draft.ctaType}`,
  ];
  if (adsets.length) {
    lines.push('', `🎯 *סדרות מודעות זמינות להעלאה:*`);
    adsets.slice(0, 5).forEach((s, i) => {
      lines.push(`${i + 1}. ${s.name}${s.campaignName ? ` (${s.campaignName})` : ''}${s.status === 'ACTIVE' ? ' 🟢' : ' ⏸️'}`);
    });
  }
  lines.push(
    '',
    `✅ *איך מתקדמים?*`,
    `• רוצה תיקון? תכתוב חופשי (למשל: _"תכהה את הרקע בסטורי"_ או _"תחליף כותרת ל..."_).`,
    `• מרוצה מהמודעות + המלל? תכתוב *"מאושר, תעלה ל־[שם/מספר סט]"* — ואעלה ישר לאוויר 🚀`,
    `• רוצה שאעלה בלי לפרסם? תוסיף *"תשמור מושהה"* ⏸️`,
  );
  return lines.join('\n');
}

const KAPSO_HOOKS = () => `https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/${env('KAPSO_PHONE_NUMBER_ID')}/webhooks`;
// Previews sit behind Vercel Deployment Protection; Kapso gets through with the automation bypass secret (if the owner enabled it).
const hookUrl = (req: VercelRequest) => {
  const base = `https://${req.headers['x-forwarded-host'] || req.headers.host}`.replace(/\/$/, '');
  const bypass = env('VERCEL_AUTOMATION_BYPASS_SECRET');
  return `${base}/api/whatsapp-webhook${bypass ? `?x-vercel-protection-bypass=${encodeURIComponent(bypass)}` : ''}`;
};

async function kapso(url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { 'X-API-Key': env('KAPSO_API_KEY'), 'content-type': 'application/json', ...(init.headers || {}) } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('Kapso', r.status, JSON.stringify(j).slice(0, 300)); throw new HttpError(502, `Kapso החזיר שגיאה (${r.status})`); }
  return j;
}

/** Owner-only: GET ?action=setup shows whether our webhook is registered in Kapso; POST ?action=setup registers it. */
async function setup(req: VercelRequest, res: any) {
  const me = await requireMember(req);
  if (me.role !== 'owner') throw new HttpError(403, 'רק הבעלים');
  if (!has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID')) throw new HttpError(503, 'Kapso לא מוגדר');
  const url = hookUrl(req);
  const list = await kapso(KAPSO_HOOKS());
  const hooks: any[] = list.data ?? list.whatsapp_webhooks ?? (Array.isArray(list) ? list : []);
  const urlOf = (h: any) => String(h.url ?? h.attributes?.url ?? '');
  const mine = hooks.find((h) => urlOf(h) === url);
  if (req.method === 'POST') {
    // Register here first, then drop the others, so no message falls in a gap.
    if (!mine) await kapso(KAPSO_HOOKS(), { method: 'POST', body: JSON.stringify({ whatsapp_webhook: { url, events: ['whatsapp.message.received'], secret_key: webhookSecret(), active: true } }) });
    // One live receiver only: drop every other registration of this endpoint, on this host or any other
    // (Vercel, previews, Cloudflare), so each WhatsApp message is answered once. Pressing "חבר" on a host moves the bot there.
    for (const h of hooks.filter((h) => h !== mine && /\/api\/whatsapp-webhook$/.test(urlOf(h).split('?')[0]))) {
      await fetch(`${KAPSO_HOOKS()}/${h.id}`, { method: 'DELETE', headers: { 'X-API-Key': env('KAPSO_API_KEY') } }).catch(() => null);
    }
    res.json({ registered: true, created: !mine, url: url.split('?')[0] });
    return;
  }
  res.json({ registered: !!mine, url: url.split('?')[0], bypass: has('VERCEL_AUTOMATION_BYPASS_SECRET') });
}

/** Last few WhatsApp turns, oldest first, so the agent can follow a conversation ("כן", "תוסיף גם…"). */
async function recentHistory(wsId: string, phone: string) {
  const { data } = await sbAdmin().from('gd_records').select('data').eq('workspace_id', wsId).eq('collection', 'wa_messages').order('created_at', { ascending: false }).limit(12);
  return (data ?? []).map((r) => r.data as any)
    .filter((d) => d.from === phone || d.to === phone)
    .slice(0, 8).reverse()
    // Photos/PDFs are handled by the receipt flow, not by the agent: say so, so the agent doesn't answer "I couldn't read the image".
    .map((d) => ({ role: d.direction === 'in' ? 'user' as const : 'model' as const, text: /^\[(image|document)\]$/.test(String(d.text)) ? '[נשלחה קבלה. מערכת הקבלות קוראת אותה ותשלח את הפרטים בנפרד, אין צורך להגיב עליה]' : String(d.text || '') }));
}

/** Signed-in members: the in-app chat talks to the same Gemini agent, strictly scoped to each user's allowed areas & role. */
async function chat(req: VercelRequest, res: any) {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const me = await requireMember(req);
  const isOwner = me.role === 'owner';
  const myAreas = Array.isArray(me.areas) ? me.areas : [];
  if (!isOwner && !myAreas.includes('chat')) throw new HttpError(403, 'אין הרשאה לצ׳אט סוכן');
  const body = JSON.parse((await rawBody(req)).toString('utf8') || '{}');
  const text = String(body.text || '').slice(0, 2000);
  if (!text) throw new HttpError(400, 'הודעה ריקה');
  const history = (Array.isArray(body.history) ? body.history : []).slice(-8).map((h: any) => ({ role: h.role === 'model' ? 'model' as const : 'user' as const, text: String(h.text || '').slice(0, 2000) }));

  const allowedMainAreas = isOwner
    ? (['home', 'business', 'invest'] as ('home' | 'business' | 'invest')[])
    : (myAreas.filter((a) => ['home', 'business', 'invest'].includes(a)) as ('home' | 'business' | 'invest')[]);
  const scope = {
    areas: allowedMainAreas,
    allowMeta: isOwner || (myAreas.includes('meta_campaigns') && myAreas.includes('business')),
    readOnly: !isOwner && me.role === 'viewer',
  };
  const db = isOwner ? recordsData(me.workspaceId) : scopedRecordsData(me.workspaceId, scope);
  const attachments: CreativeMediaAttachment[] = [];
  let reply: string;
  try {
    reply = has('GEMINI_API_KEY')
      ? await geminiAgentReply(text, db, history, me.workspaceId, {
          scope,
          onAttachments: (atts) => attachments.push(...atts),
          farm: isOwner,
        })
      : await ruleBasedReply(text, db);
  } catch (e) {
    console.error(e);
    reply = e instanceof GeminiBusy ? 'ה-AI עמוס כרגע ולא ביצעתי כלום. נסה שוב בעוד כמה דקות.' : 'משהו השתבש ולא ביצעתי את הבקשה. אפשר לנסח שוב?';
  }
  res.json({ reply, ai: has('GEMINI_API_KEY'), attachments });
}

/** Bridge → dashboard: signed farm status updates, forwarded to the owner on WhatsApp (push as fallback). */
async function farmNotify(req: VercelRequest, res: any) {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  if (!farmReady()) throw new HttpError(503, 'החווה לא מוגדרת');
  const raw = (await rawBody(req)).toString('utf8');
  if (raw.length > 8000) throw new HttpError(413, 'too large');
  const { data: ws } = await sbAdmin().from('gd_workspaces').select('id').order('created_at').limit(1).single();
  if (!ws) throw new HttpError(503, 'אין סביבת עבודה');
  if (!(await verifyFarmUpdate(req.headers as any, '/api/whatsapp-webhook', raw, ws.id))) throw new HttpError(401, 'unauthorized');
  const u = JSON.parse(raw);
  const text = farmUpdateText({ ref: Number(u.ref), status: String(u.status), summary: String(u.summary || '').slice(0, 900) });
  if (text) {
    const to = farmOwner();
    await sendWhatsApp(to, text);
    // keep it in the chat history so "אשר 12" has context
    await sbAdmin().from('gd_records').insert({ id: `wa-farm-${crypto.randomUUID()}`, workspace_id: ws.id, collection: 'wa_messages', data: { direction: 'out', text, at: new Date().toISOString(), to } });
    await notifyEvent(ws.id, { id: `farm-${u.ref}-${u.status}`, level: u.status === 'awaiting' ? 'warn' : 'info', area: 'business', title: 'חוות הסוכנים', detail: text.split('\n')[0], to: '/', sort: 0 }).catch(() => 0);
  }
  res.json({ ok: true });
}

export default handler(async (req, res) => {
  if (req.query?.action === 'setup') return setup(req, res);
  if (req.query?.action === 'farm-notify') return farmNotify(req, res);
  if (req.query?.action === 'chat') return chat(req, res);
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  if (!has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID') || !webhookSecret()) throw new HttpError(503, 'Kapso לא מוגדר');

  const raw = await rawBody(req);
  if (!verify(raw, String(req.headers['x-webhook-signature'] || ''))) throw new HttpError(401, 'חתימה לא תקינה');
  if (req.headers['x-webhook-event'] !== 'whatsapp.message.received') { console.log('wa: ignored event', req.headers['x-webhook-event']); res.json({ ok: true, ignored: true }); return; }

  // On Cloudflare, background work after the response (waitUntil) is cut off ~30 seconds later, which is shorter than
  // a slow Gemini answer: the message goes to a queue instead, whose consumer may run for minutes (cloudflare/worker.ts).
  const queue = (globalThis as any).__CF_ENV?.WA_QUEUE as { send(body: unknown): Promise<void> } | undefined;
  if (queue) {
    await queue.send({ raw: raw.toString('utf8'), idemKey: String(req.headers['x-idempotency-key'] || '') }); // before answering: if this fails Kapso retries
    res.json({ ok: true, queued: true });
    return;
  }
  // Vercel: answer Kapso right away (so it doesn't time out and resend), and do the real work in the background.
  res.json({ ok: true });
  waitUntil(processEvents(raw, String(req.headers['x-idempotency-key'] || '')).catch((e) => console.error('wa process', e)));
});

export async function processEvents(raw: Buffer, idemKey: string) {
  const payload = JSON.parse(raw.toString('utf8'));
  const events: any[] = payload.batch ? payload.data : [payload];
  const allowed = env('WHATSAPP_ALLOWED_NUMBERS').split(',').map((s) => s.replace(/\D/g, '')).filter(Boolean);

  // Single-owner setup: the agent works on the first (owner's) workspace.
  const sb = sbAdmin();
  const { data: ws } = await sb.from('gd_workspaces').select('id').order('created_at').limit(1).single();
  if (!ws) throw new HttpError(503, 'אין סביבת עבודה');
  const db = recordsData(ws.id);

  for (const ev of events) {
    const msg = ev.message ?? {};
    const from = String(msg.from || ev.conversation?.phone_number || '').replace(/\D/g, '');
    if (!from || !allowed.includes(from)) { console.log('wa: sender not allowed', from.slice(-4), 'keys', Object.keys(ev).join(','), 'msgkeys', Object.keys(msg).join(',')); continue; } // unknown senders are silently ignored
    if (msg.kapso?.direction && msg.kapso.direction !== 'inbound') continue;

    // idempotency: Kapso may retry deliveries
    const msgId = msg.id || msg.wamid || msg.kapso?.id || ev.id || idemKey || crypto.randomUUID();
    const logId = `wa-${msgId}`;
    console.log('wa: in', msg.type, 'id?', !!msg.id, 'keys', Object.keys(msg).join(','));
    // Quick-reply buttons on templates arrive as 'button' / 'interactive': treat their label as typed text.
    const buttonText: string = msg.button?.text ?? msg.interactive?.button_reply?.title ?? '';
    if (buttonText && !msg.text) { msg.text = { body: buttonText }; msg.type = 'text'; }
    const inLog: Record<string, unknown> & { text: string } = { direction: 'in', text: msg.text?.body ?? `[${msg.type}]`, at: new Date().toISOString(), from };
    const { error: dup } = await sb.from('gd_records').insert({ id: logId, workspace_id: ws.id, collection: 'wa_messages', data: inLog });
    if (dup) { console.log('wa: log insert failed / duplicate', dup.message); continue; }

    // Voice notes: Gemini listens to the audio and writes down what was said; from here on it is a typed message.
    let heard = '';
    if (msg.type === 'audio' || msg.type === 'voice') {
      const audio = msg.audio ?? msg.voice ?? {};
      let failure = 'לא הצלחתי לשמוע מה נאמר בהקלטה. אפשר להקליט שוב או לכתוב לי?';
      try {
        if (!has('GEMINI_API_KEY')) throw new Error('no GEMINI_API_KEY');
        if (!audio.id) throw new Error('audio without media id');
        const src = await downloadMedia(audio.id);
        if (src.buf.length > 15e6) { failure = 'ההקלטה ארוכה מדי בשבילי. אפשר לשלוח הקלטה קצרה יותר?'; throw new Error('audio too large'); }
        const mime = src.mime.startsWith('audio/') ? src.mime : String(audio.mime_type || 'audio/ogg').split(';')[0];
        heard = await whileBusy(
          () => sendWhatsApp(from, 'רגע, ה-AI עמוס כרגע. אני ממשיך לנסות לשמוע את ההקלטה ⏳'),
          () => transcribeVoice(src.buf.toString('base64'), mime),
        );
      } catch (e) {
        console.error('wa voice', e);
        if (e instanceof GeminiBusy) failure = 'ה-AI לא זמין כבר כמה דקות ולא הצלחתי לשמוע את ההקלטה. אפשר לשלוח שוב בעוד כמה דקות.';
      }
      if (!heard) heard = String(msg.kapso?.transcript?.text ?? msg.kapso?.transcript ?? '').trim(); // Kapso's own transcript, if it sent one
      if (!heard) {
        await sendWhatsApp(from, failure);
        await sb.from('gd_records').insert({ id: `${logId}-r`, workspace_id: ws.id, collection: 'wa_messages', data: { direction: 'out', text: failure, at: new Date().toISOString(), to: from } });
        continue;
      }
      console.log('wa: voice heard', heard.length, 'chars');
      msg.type = 'text';
      msg.text = { body: heard };
      inLog.text = `🎤 ${heard}`;
      await sb.from('gd_records').update({ data: { ...inLog, voice: true } }).eq('id', logId);
    }

    // The morning report went out as a template (outside the 24h window): this reply opens the window, so send it now.
    const waitingReport = await takePendingReport(ws.id, from).catch(() => null);
    if (waitingReport) {
      await sendWhatsApp(from, waitingReport);
      await sb.from('gd_records').insert({ id: `${logId}-rep`, workspace_id: ws.id, collection: 'wa_messages', data: { direction: 'out', text: waitingReport, at: new Date().toISOString(), to: from, kind: 'meta_daily_report' } });
      if (/^\s*(שלח דוח|דוח|כן|שלח|תשלח|report|👍)\s*[.!]?\s*$/i.test(msg.text?.body ?? '')) continue; // the reply was just "send it"
    }
    // Buttons on the reminder template.
    if (buttonText === 'בוצע' || buttonText === 'בוצע ✅' || buttonText === 'הזכר שוב בעוד שעה') {
      const ack = buttonText.startsWith('בוצע') ? 'מעולה, סימנתי ✅' : (await snoozeLastReminder(ws.id, from)) ?? 'לא מצאתי תזכורת לדחות.';
      await sendWhatsApp(from, ack);
      await sb.from('gd_records').insert({ id: `${logId}-r`, workspace_id: ws.id, collection: 'wa_messages', data: { direction: 'out', text: ack, at: new Date().toISOString(), to: from } });
      continue;
    }

    const history = await recentHistory(ws.id, from).catch(() => []);
    let reply: string;
    const pendingId = `wa-pending-${ws.id}-${from}`;
    const busyId = `wa-busy-${ws.id}-${from}`; // a receipt is being read right now (it can take up to a minute)
    const body: string = msg.text?.body ?? '';
    const mediaCaption: string = String(msg.image?.caption || msg.document?.caption || '');
    const link = body.match(/https?:\/\/\S+/)?.[0];
    const media = msg.type === 'image' ? msg.image : msg.type === 'document' ? msg.document : null;
    const outAttachments: CreativeMediaAttachment[] = [];
    try {
      const { data: pend } = await sb.from('gd_records').select('data, updated_at').eq('id', pendingId).maybeSingle();
      // A receipt waits for its answer for 2 hours. After that, or when the message is a full request
      // ("שים לי משימה בבית מחר…") rather than a short answer ("כן", "1", "בית"), it goes to the agent instead.
      const fresh = !!pend && Date.now() - new Date(pend.updated_at).getTime() < 2 * 3600e3;
      if (pend && !fresh) await sb.from('gd_records').delete().eq('id', pendingId);
      const shortAnswer = body.trim().split(/\s+/).length <= 3 && body.trim().length <= 30;
      const pending = fresh && shortAnswer ? (pend!.data as Receipt) : undefined;
      const { data: busy } = await sb.from('gd_records').select('updated_at').eq('id', busyId).maybeSingle();
      const reading = !!busy && Date.now() - new Date(busy.updated_at).getTime() < 90e3;
      if (reading && !media?.id && shortAnswer) {
        // "קיבלת?" while the photo is still being read: don't send it to the agent (it would guess), just say we're on it.
        reply = 'כן, קיבלתי את הקבלה ואני עדיין קורא אותה. עוד רגע אשלח את הפרטים ⏳';
      } else if (msg.type === 'image' && media?.id && isCreativeReferenceCaption(mediaCaption)) {
        // Ad Creative Studio flow: reference photo + instructions -> Feed + Story graphics + Hebrew copy
        await sendWhatsApp(from, 'קיבלתי את הרפרנס! 🎨 מייצר לך עכשיו גרפיקה לפיד + סטורי (9:16) וכותב הצעת מלל לאישור… ⏳');
        const src = await downloadMedia(media.id);
        const refPath = await storeCreativeBuffer(ws.id, 'ref', src.buf, src.mime);
        await sb
          .from('gd_records')
          .update({ data: { ...inLog, text: mediaCaption, media_path: refPath, media_type: 'image' } })
          .eq('id', logId);
        const created = await createCreativeDraft({
          workspaceId: ws.id,
          brief: mediaCaption,
          referenceBuf: src.buf,
          referenceMime: src.mime,
          referencePath: refPath,
        });
        outAttachments.push(...created.attachments);
        reply = formatCreativeApprovalMessage(created.draft, created.adsets);
      } else if (media?.id || (link && /קבל|חשבונ|receipt|invoice|pdf|jpg|png/i.test(body + link)) || (link && body.trim() === link)) {
        // A new receipt: keep a copy, read it, ask where it belongs.
        await sb.from('gd_records').upsert({ id: busyId, workspace_id: ws.id, collection: 'wa_pending', data: { reading: true }, updated_at: new Date().toISOString() });
        let r: Receipt;
        try {
          if (media?.id) await sendWhatsApp(from, 'קיבלתי, קורא את הקבלה… ⏳');
          const src = media?.id ? await downloadMedia(media.id) : { url: link! };
          r = await whileBusy(() => sendWhatsApp(from, 'ה-AI עמוס כרגע, ממשיך לנסות לקרוא את הקבלה ⏳'), () => ingest(db, ws.id, src));
        } finally { await sb.from('gd_records').delete().eq('id', busyId); }
        // Show the photo itself in the dashboard's WhatsApp log instead of "[image]".
        if (r.file_path) await sb.from('gd_records').update({ data: { ...inLog, text: msg[msg.type]?.caption ?? (media ? '' : inLog.text), media_path: r.file_path, media_type: media ? msg.type : 'link' } }).eq('id', logId);
        await sb.from('gd_records').upsert({ id: pendingId, workspace_id: ws.id, collection: 'wa_pending', data: r });
        reply = question(r, await targets(db));
      } else if (pending && body && body.trim().split(/\s+/).length <= 4 && body.length <= 40) { // a short answer to "where does it go?"; longer messages are new requests for the agent
        if (/^\s*(בטל|ביטול|cancel)\s*$/i.test(body)) { await sb.from('gd_records').delete().eq('id', pendingId); reply = 'בוטל, הקבלה לא נרשמה.'; }
        else {
          const ts = await targets(db);
          const t = pickTarget(body, ts, pending);
          if (t) { reply = await saveExpense(db, pending, t); await sb.from('gd_records').delete().eq('id', pendingId); }
          else reply = `לא הבנתי לאן לשייך. לענות במספר:\n${ts.map((x, i) => `${i + 1}. ${x.label}`).join('\n')}\nאו "בטל".`;
        }
      } else if (msg.type !== 'text' || !body) {
        reply = 'אני מבין טקסט, הודעות קוליות, תמונות רפרנס למודעות (עם כיתוב של הלקוח/הנחיות), תמונות של קבלות, קבצי PDF וקישורים לקבלות.';
      } else {
        if (!has('GEMINI_API_KEY')) reply = await ruleBasedReply(body, db);
        else {
          try {
            reply = await whileBusy(
              () => sendWhatsApp(from, 'רגע, ה-AI עמוס כרגע. אני ממשיך לנסות ואענה ברגע שזה יעבור ⏳'),
              () =>
                geminiAgentReply(body, db, history.slice(0, -1), ws.id, {
                  waPhone: from,
                  onAttachments: (atts) => outAttachments.push(...atts),
                  farm: !!farmOwner() && from === farmOwner(), // farm tools only for the owner's number
                }),
            );
          } catch (e) {
            console.error('wa gemini', e);
            reply = e instanceof GeminiBusy
              ? 'ה-AI לא זמין כבר כמה דקות, אז לא ביצעתי כלום כדי לא לטעות. כדאי לשלוח שוב בעוד כמה דקות.'
              : 'משהו השתבש ולא ביצעתי את הבקשה. אפשר לנסח שוב?';
          }
        }
      }
    } catch (e) {
      console.error('wa receipt/creative', e);
      reply = e instanceof GeminiBusy
        ? 'ה-AI לא זמין כבר כמה דקות ולא הספקתי לסיים. אפשר לשלוח שוב בעוד כמה דקות.'
        : `לא הצלחתי להשלים את הבקשה: ${(e as Error).message || 'שגיאה לא צפויה'}`;
    }
    // Send any generated creative images (Feed + Story) before the approval text
    for (let i = 0; i < outAttachments.length; i++) {
      const att = outAttachments[i];
      const url = await signedCreativeUrl(att.path);
      if (url) {
        await sendWhatsAppImage(from, url, att.caption);
        await sb.from('gd_records').insert({
          id: `${logId}-img-${i}`,
          workspace_id: ws.id,
          collection: 'wa_messages',
          data: { direction: 'out', text: att.caption, media_path: att.path, media_type: 'image', at: new Date().toISOString(), to: from },
        });
      }
    }
    // Voice note: show what was heard first, so a mis-heard word is easy to spot and correct.
    if (heard) reply = `🎤 _שמעתי:_ "${heard.length > 300 ? heard.slice(0, 300) + '…' : heard}"\n\n${reply}`;
    await sendWhatsApp(from, reply);
    await sb.from('gd_records').insert({ id: `${logId}-r`, workspace_id: ws.id, collection: 'wa_messages', data: { direction: 'out', text: reply, at: new Date().toISOString(), to: from } });
    // Phone alert every time the agent answers, like a chat app.
    await notifyEvent(ws.id, { id: `agent-${logId}`, level: 'info', area: 'home', title: 'הסוכן ענה', detail: reply.slice(0, 140), to: '/whatsapp', sort: -50 }).catch((e) => console.error('agent push', e));
  }
}

