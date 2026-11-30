import { handler, has, env, requireMember, HttpError } from './_lib/server.js';
import { deepHealth } from './_lib/health-deep.js';

// TEMPORARY (removed right after use): POST ?action=cf-transfer { token } copies server env values to the
// Cloudflare Worker copy as encrypted secrets. Destination is fixed; returns names only, never values.
const ACCOUNT = '7021ded18d5fe62c574822d446ea83d6';
const SCRIPT = 'gurzad-dashboard';
const NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'OWNER_EMAIL', 'CRON_SECRET', 'REMINDERS_KEY', 'VAPID_PRIVATE_KEY',
  'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_IMAGE_MODEL', 'KAPSO_API_KEY', 'KAPSO_WEBHOOK_SECRET', 'KAPSO_WABA_ID',
  'KAPSO_REPORT_TEMPLATE', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_TOKEN_KEY', 'CALENDAR_TOKEN_KEY',
  'INTEGRATIONS_KEY', 'META_ACCESS_TOKEN', 'META_ADS_ACCESS_TOKEN', 'META_APP_SECRET', 'META_ADS_APP_SECRET',
  'META_IG_USER_ID', 'META_GRAPH_VERSION',
];

async function cfTransfer(req: any, res: any) {
  if (!process.env.VERCEL) throw new HttpError(404, 'לא נמצא');
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const token = String(req.body?.token || '');
  if (token.length < 20) throw new HttpError(400, 'חסר טוקן');
  const ok: string[] = [], failed: Record<string, string> = {}, missing: string[] = [];
  for (const name of NAMES) {
    const text = process.env[name];
    if (!text) { missing.push(name); continue; }
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${SCRIPT}/secrets`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name, text, type: 'secret_text' }),
    });
    if (r.ok) ok.push(name); else failed[name] = String(r.status);
  }
  res.json({ ok, failed, missing });
}

// Reports WHICH integrations are configured — never the values.
export default handler(async (req, res) => {
  if (req.query?.action === 'cf-transfer') return cfTransfer(req, res);
  // ?deep=1 (owner): really test each connection.
  if (req.query?.deep === '1') {
    const me = await requireMember(req);
    if (me.role !== 'owner') throw new HttpError(403, 'רק הבעלים');
    res.json(await deepHealth(me.workspaceId, me.user.id, String(req.headers['x-forwarded-host'] || req.headers.host || '')));
    return;
  }
  res.json({
    supabase: has('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'),
    mail: has('RESEND_API_KEY', 'MAIL_FROM'),
    owner: has('OWNER_EMAIL'),
    push: has('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'),
    cron: has('CRON_SECRET'),
    gemini: has('GEMINI_API_KEY'),
    kapso: has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID'),
    kapso_webhook: has('KAPSO_WEBHOOK_SECRET') || has('SUPABASE_SERVICE_ROLE_KEY'),
    allowed_numbers: env('WHATSAPP_ALLOWED_NUMBERS').split(',').filter(Boolean).length,
    meta: has('META_ACCESS_TOKEN') && (has('META_AD_ACCOUNT_ID') || has('META_PAGE_ID')),
    google_analytics: has('GOOGLE_SERVICE_ACCOUNT_JSON'),
    google_calendar: has('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
    sites_tracker: true,
  });
});
