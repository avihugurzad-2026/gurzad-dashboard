import { handler, HttpError } from './_lib/server.js';

// ONE-OFF (to be deleted right after use): copies this deployment's server env values to the
// Cloudflare Worker copy as encrypted secrets, so they never pass through anyone's hands.
// POST { token } — a Cloudflare API token that can edit only the gurzad-dashboard Worker.
// The destination is fixed, so a caller can only ever write into that Worker. Returns names, never values.
const ACCOUNT = '7021ded18d5fe62c574822d446ea83d6';
const SCRIPT = 'gurzad-dashboard';
const NAMES = [
  'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY', 'OWNER_EMAIL', 'CRON_SECRET', 'REMINDERS_KEY', 'VAPID_PRIVATE_KEY',
  'GEMINI_API_KEY', 'GEMINI_MODEL', 'GEMINI_IMAGE_MODEL', 'KAPSO_API_KEY', 'KAPSO_WEBHOOK_SECRET', 'KAPSO_WABA_ID',
  'KAPSO_REPORT_TEMPLATE', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_TOKEN_KEY', 'CALENDAR_TOKEN_KEY',
  'INTEGRATIONS_KEY', 'META_ACCESS_TOKEN', 'META_ADS_ACCESS_TOKEN', 'META_APP_SECRET', 'META_ADS_APP_SECRET',
  'META_IG_USER_ID', 'META_GRAPH_VERSION',
];

export default handler(async (req, res) => {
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
});
