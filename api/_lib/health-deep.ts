import { env, has, sbAdmin } from './server.js';
import { googleServiceTokenCheck, sitesReady } from './analytics.js';
import { metaPing, metaReady } from './meta.js';
import { metaAdsPing, metaCampaignsReady } from './meta-campaigns.js';
import { googleReady } from './google.js';

// Settings → חיבורים: a real test of each connection (not just "the key exists"). Owner only, so it costs nothing in the open.

export type Check = { state: 'ok' | 'warn' | 'error' | 'off'; detail: string };
const ok = (detail: string): Check => ({ state: 'ok', detail });
const warn = (detail: string): Check => ({ state: 'warn', detail });
const err = (detail: string): Check => ({ state: 'error', detail });
const off = (detail = 'לא מוגדר'): Check => ({ state: 'off', detail });

const when = (iso?: string | null) => (iso ? new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const hoursAgo = (iso?: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600e3 : Infinity);

async function timed(fn: () => Promise<Check>, ms = 8000): Promise<Check> {
  try {
    return await Promise.race([fn(), new Promise<Check>((r) => setTimeout(() => r(err('לא ענה בזמן')), ms))]);
  } catch (e) { return err(String((e as Error).message || e).slice(0, 160)); }
}

export async function deepHealth(workspaceId: string, userId: string): Promise<Record<string, Check>> {
  const sb = sbAdmin();
  const rec = async (id: string) => (await sb.from('gd_records').select('data, updated_at').eq('id', id).maybeSingle()).data as any;

  const checks: Record<string, () => Promise<Check>> = {
    supabase: async () => { const { error } = await sb.from('gd_workspaces').select('id').limit(1); return error ? err(error.message) : ok('בסיס הנתונים עונה'); },
    mail: async () => {
      if (!has('RESEND_API_KEY', 'MAIL_FROM')) return off();
      // A sending-only key can't list domains: "restricted" means the key itself is valid.
      const r = await fetch('https://api.resend.com/domains', { headers: { authorization: `Bearer ${env('RESEND_API_KEY')}` } });
      const t = await r.text();
      if (r.ok || /restricted/i.test(t)) return ok(`שולח מ-${env('MAIL_FROM').replace(/.*</, '').replace('>', '')}`);
      return err(`Resend דחה את המפתח (${r.status})`);
    },
    gemini: async () => {
      if (!has('GEMINI_API_KEY')) return off();
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': env('GEMINI_API_KEY') } });
      return r.ok ? ok('המפתח תקין') : err(`Gemini החזיר ${r.status}`);
    },
    kapso: async () => {
      if (!has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID')) return off();
      const r = await fetch(`https://api.kapso.ai/meta/whatsapp/v24.0/${env('KAPSO_PHONE_NUMBER_ID')}?fields=display_phone_number,verified_name,name_status,quality_rating`, { headers: { 'X-API-Key': env('KAPSO_API_KEY') } });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) return err(`Kapso החזיר ${r.status}`);
      const lastIn = (await sb.from('gd_records').select('created_at, data').eq('workspace_id', workspaceId).eq('collection', 'wa_messages').order('created_at', { ascending: false }).limit(20)).data?.find((x: any) => x.data?.direction === 'in');
      const name = [j.verified_name, j.display_phone_number].filter(Boolean).join(' · ');
      const status = j.name_status && j.name_status !== 'APPROVED' ? ` · שם תצוגה: ${j.name_status}` : '';
      return (status ? warn : ok)(`${name || 'מחובר'}${status}${lastIn ? ` · הודעה אחרונה ${when(lastIn.created_at)}` : ''}`);
    },
    wa_templates: async () => {
      const st = (await rec(`wa-templates-${workspaceId}`))?.data as Record<string, string> | undefined;
      if (!st) return warn('עוד לא נבדק');
      const he: Record<string, string> = { APPROVED: 'מאושרת', PENDING: 'ממתינה', REJECTED: 'נדחתה' };
      const parts = Object.entries(st).map(([k, v]) => `${k}: ${he[v] ?? 'שגיאה'}`);
      const all = Object.values(st);
      return (all.every((v) => v === 'APPROVED') ? ok : all.some((v) => v === 'REJECTED' || /ERROR/.test(v)) ? err : warn)(parts.join(' · '));
    },
    push: async () => {
      if (!has('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY')) return off();
      const { data } = await sb.from('gd_push_subscriptions').select('last_ok_at, fail_count').eq('workspace_id', workspaceId);
      if (!data?.length) return warn('אין מכשיר רשום. הפעל התראות באפליקציה בטלפון');
      const last = data.map((d) => d.last_ok_at).filter(Boolean).sort().pop();
      return ok(`${data.length} מכשירים${last ? ` · נשלח לאחרונה ${when(last)}` : ''}`);
    },
    cron: async () => {
      if (!has('CRON_SECRET')) return off();
      const [daily, rem, warm] = await Promise.all([rec('heartbeat-daily'), rec('heartbeat-reminders'), rec('heartbeat-meta_warm')]);
      const d = daily?.data?.at, r = rem?.data?.at, w = warm?.data?.at;
      const text = `יומי: ${d ? when(d) : 'עוד לא רץ'} · תזכורות: ${r ? when(r) : 'עוד לא רץ'} · טעינת קמפיינים: ${w ? when(w) : 'עוד לא רץ'}`;
      if (hoursAgo(r) > 0.5 || hoursAgo(d) > 30) return (d || r ? err : warn)(text);
      return ok(text);
    },
    meta: async () => (metaReady() ? ok(`מחובר כ-${await metaPing()}`) : off()),
    meta_ads: async () => (metaCampaignsReady() ? ok(`${await metaAdsPing()} חשבונות מודעות זמינים`) : off()),
    google_analytics: async () => { if (!sitesReady()) return off(); await googleServiceTokenCheck(); return ok('חשבון השירות מתחבר לגוגל'); },
    google_calendar: async () => {
      if (!googleReady()) return off();
      const { data } = await sb.from('gd_google_tokens').select('google_email, synced_at').eq('user_id', userId).maybeSingle();
      if (!data) return warn('המפתחות מוגדרים, אבל עוד לא חיברת את היומן שלך. כנס ליומן ← חבר את Google');
      return ok(`${data.google_email}${data.synced_at ? ` · סונכרן ${when(data.synced_at)}` : ''}`);
    },
    sites_tracker: async () => {
      const { count } = await sb.from('gd_site_events').select('id', { count: 'exact', head: true }).eq('workspace_id', workspaceId).gte('created_at', new Date(Date.now() - 7 * 864e5).toISOString());
      return count ? ok(`${count} אירועים בשבוע האחרון`) : warn('אין אירועים. צריך להדביק את קוד ההטמעה באתרים');
    },
    business: async () => {
      const { data } = await sb.from('gd_integration_connections').select('provider, status, last_sync_at, last_error').eq('workspace_id', workspaceId);
      if (!data?.length) return off('לא חוברה מערכת עסקית');
      const bad = data.filter((c) => c.status !== 'connected' || c.last_error);
      const last = data.map((c) => c.last_sync_at).filter(Boolean).sort().pop();
      const text = `${data.length - bad.length}/${data.length} תקינים${last ? ` · סנכרון אחרון ${when(last)}` : ''}${bad.length ? ` · ${bad.map((b) => `${b.provider}: ${b.last_error || b.status}`).join(', ').slice(0, 120)}` : ''}`;
      return (bad.length ? warn : ok)(text);
    },
  };
  const entries = await Promise.all(Object.entries(checks).map(async ([k, fn]) => [k, await timed(fn)] as const));
  return Object.fromEntries(entries);
}
