import { handler, has, env, requireMember, HttpError } from './_lib/server.js';
import { deepHealth } from './_lib/health-deep.js';

// Reports WHICH integrations are configured — never the values.
export default handler(async (req, res) => {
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
