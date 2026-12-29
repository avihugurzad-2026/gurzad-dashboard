import crypto, { createHmac } from 'node:crypto';
import { env, has, HttpError, israelDay, sbAdmin } from './server.js';
import { REPORT_TEMPLATE, sendTemplate, withinCustomerWindow } from './wa-reminders.js';

// Multi-account Meta Ads Campaign Manager & Daily AI Agent for Adigital (אדיג׳יטל).
// Uses META_ADS_ACCESS_TOKEN (or falls back to META_ACCESS_TOKEN) against Meta Graph API.

export interface AgencyAccountDef {
  accountId: string;
  name: string;
  business?: string;
  currency?: string;
  onlyIfSpending?: boolean;
  spendWindowDays?: number;
}

// Pre-configured with Avihu's selected client accounts under Adigital
export const DEFAULT_AGENCY_ACCOUNTS: AgencyAccountDef[] = [
  { accountId: '1976885606385451', name: 'ospa מודיעין - חשבון מודעות', business: 'O spa - ספא ראש', currency: 'ILS' },
  { accountId: '2082215055297480', name: 'מונה מדיקל 2023', business: 'Mona Medical', currency: 'ILS' },
  { accountId: '4074937399486924', name: 'TWOSOME טוסום', business: 'Twosome טוסום', currency: 'ILS' },
  { accountId: '1837296150474194', name: 'באלנס המכללה למנהל', business: 'רשת באלנס', currency: 'ILS' },
  { accountId: '821646469995550', name: 'באלנס בת ים', business: 'רשת באלנס', currency: 'ILS' },
  { accountId: '8939187936207591', name: 'באלנס רחובות - תקין', business: 'רשת באלנס', currency: 'ILS' },
  { accountId: '488768000725425', name: 'באלנס רמלה', business: 'רשת באלנס', currency: 'ILS' },
  { accountId: '2363596197375053', name: 'אורי ממריאים', business: 'StaRide', currency: 'ILS' },
  { accountId: '3252134508266879', name: 'איזי ריזולטס', business: 'Easy result - מודיעין', currency: 'ILS' },
  { accountId: '404832452020219', name: 'באלנס קורסים', business: 'רשת באלנס', currency: 'ILS' },
  { accountId: '1098191601648028', name: 'טכניקדמי', business: 'טכניקדמי', currency: 'ILS' },
  { accountId: '1311728263379591', name: 'עדן רוסק (Eden Rusak)', business: 'Eden rusak Social Media', currency: 'ILS' },
  { accountId: '840673895377579', name: 'ישי גורזאד (ג׳יקאר)', business: 'ג׳יקאר', currency: 'ILS' },
  { accountId: '1284434883648190', name: 'Cozy - עיסוי עד הבית', business: 'Cozy', currency: 'ILS' },
  { accountId: '1067443572879283', name: 'באלנס רמלה (Read-Only)', business: 'רשת באלנס', currency: 'USD', onlyIfSpending: true },
  { accountId: '1763642518048061', name: 'Gurzad - Kapso (Read-Only)', business: 'Gurzad', currency: 'USD', onlyIfSpending: true },
  { accountId: '1849260972705783', name: 'באלנס - הנהלת רשת (Read-Only)', business: 'רשת באלנס', currency: 'USD', onlyIfSpending: true },
  { accountId: '1778006913416905', name: 'באלנס מודיעין (Read-Only)', business: 'רשת באלנס', currency: 'USD', onlyIfSpending: true },
  { accountId: '1784991862926453', name: 'באלנס בת ים (Read-Only)', business: 'רשת באלנס', currency: 'USD', onlyIfSpending: true },
  { accountId: '1490080945278466', name: 'באלנס רשתי - חשבון חדש', business: 'רשת באלנס', currency: 'ILS', onlyIfSpending: true },
  { accountId: '1448864775131877', name: 'חשבון 1448864775131877', business: '', currency: 'ILS', onlyIfSpending: true, spendWindowDays: 3 },
  { accountId: '474070396666472', name: 'Ben Ron (474070396666472)', business: 'Ben Ron', currency: 'ILS', onlyIfSpending: true, spendWindowDays: 3 },
  { accountId: '488389281965091', name: 'חשבון 488389281965091', business: '', currency: 'ILS', onlyIfSpending: true, spendWindowDays: 3 },
];

export const metaAdsToken = () => env('META_ADS_ACCESS_TOKEN') || env('META_ACCESS_TOKEN');
export const metaCampaignsReady = () => Boolean(metaAdsToken());

const V = () => env('META_GRAPH_VERSION') || 'v22.0';
const G = 'https://graph.facebook.com';

/** Meta cancelled our access (password change, expiry, removed permission): every call fails until a new token is set. */
export const META_DISCONNECTED = 'החיבור למטא התנתק וצריך לחדש אותו. עד אז אין נתוני קמפיינים.';
export const isMetaDisconnected = (e: unknown) => (e as any)?.code === 190;

function graphError(status: number, error: any) {
  const e = new HttpError(status === 400 || status === 403 ? 424 : 502, error?.code === 190 ? META_DISCONNECTED : error?.message || 'שגיאת Meta API');
  (e as any).code = error?.code;
  return e;
}

// Reads asked for at the same moment travel together in one Graph batch (up to 50 per HTTP call). Cloudflare's free plan
// allows 50 outgoing requests per run, and one overview alone reads 22 accounts plus their ads.
type Queued = { url: string; resolve: (j: any) => void; reject: (e: unknown) => void };
let queued: Queued[] = [];
function graphGet(path: string, params: Record<string, string>): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!queued.length) setTimeout(() => { const all = queued; queued = []; for (let i = 0; i < all.length; i += 50) void flush(all.slice(i, i + 50)); }, 0);
    queued.push({ url: `${path.replace(/^\//, '')}?${new URLSearchParams(params)}`, resolve, reject });
  });
}
async function flush(items: Queued[]) {
  try {
    const token = metaAdsToken();
    const secret = env('META_ADS_ACCESS_TOKEN') ? env('META_ADS_APP_SECRET') : env('META_APP_SECRET');
    const proof = secret ? createHmac('sha256', secret).update(token).digest('hex') : '';
    const body = new URLSearchParams({ access_token: token, include_headers: 'false' });
    if (proof) body.set('appsecret_proof', proof);
    body.set('batch', JSON.stringify(items.map((x) => ({ method: 'GET', relative_url: `${V()}/${x.url}${proof ? `&appsecret_proof=${proof}` : ''}` }))));
    const r = await fetch(`${G}/`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: AbortSignal.timeout(45000) });
    const out: any = await r.json().catch(() => null);
    if (!r.ok || !Array.isArray(out)) throw graphError(r.status, out?.error);
    items.forEach((x, i) => {
      const one = out[i]; // null = Meta ran out of time before reaching this one
      let j: any = null;
      try { j = JSON.parse(one?.body ?? ''); } catch { /* handled below */ }
      if (!one || !j || one.code >= 400 || j.error) x.reject(graphError(one?.code ?? 504, j?.error ?? { message: 'מטא לא ענתה בזמן' }));
      else x.resolve(j);
    });
  } catch (e) { items.forEach((x) => x.reject(e)); }
}

async function graphReq(path: string, params: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET'): Promise<any> {
  const token = metaAdsToken();
  if (!token) throw new HttpError(503, 'חסר טוקן גישה למטא (META_ADS_ACCESS_TOKEN)');
  if (method === 'GET') return graphGet(path, params);
  const q = new URLSearchParams({ ...params, access_token: token });
  const secret = env('META_ADS_ACCESS_TOKEN') ? env('META_ADS_APP_SECRET') : env('META_APP_SECRET');
  if (secret) q.set('appsecret_proof', createHmac('sha256', secret).update(token).digest('hex'));

  const r = await fetch(`${G}/${V()}/${path.replace(/^\//, '')}`, {
    method,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: q.toString(),
    signal: AbortSignal.timeout(20000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw graphError(r.status, j.error);
  return j;
}

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const shiftDays = (iso: string, delta: number) => {
  const x = new Date(iso + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + delta);
  return isoDate(x);
};

export function resolveRange(q: { days?: number; since?: string; until?: string }) {
  const today = israelDay();
  const defaultUntil = shiftDays(today, 0); // include today's live activity up to now
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (q.since && q.until && re.test(q.since) && re.test(q.until) && q.since <= q.until) {
    const diff = Math.max(1, Math.round((new Date(q.until).getTime() - new Date(q.since).getTime()) / 864e5) + 1);
    return { since: q.since, until: q.until, days: diff };
  }
  const days = [1, 3, 7, 14, 28, 30, 90].includes(Number(q.days)) ? Number(q.days) : 7;
  if (days === 1) {
    const y = shiftDays(today, -1);
    return { since: y, until: y, days: 1 };
  }
  const until = defaultUntil;
  const since = shiftDays(until, -(days - 1));
  return { since, until, days };
}

function pickAction(actions: any[] | undefined, types: string[]): number {
  if (!Array.isArray(actions)) return 0;
  for (const t of types) {
    const hit = actions.find((a) => a?.action_type === t);
    if (hit && num(hit.value) > 0) return num(hit.value);
  }
  return 0;
}

function extractMetrics(row: any) {
  const actions = row?.actions as any[] | undefined;
  const spend = num(row?.spend);
  const impressions = num(row?.impressions);
  const reach = num(row?.reach);
  const clicks = num(row?.clicks);
  const ctr = num(row?.ctr);
  const cpm = num(row?.cpm);
  const frequency = num(row?.frequency);

  const leads = pickAction(actions, [
    'lead',
    'onsite_conversion.lead_grouped',
    'offsite_conversion.fb_pixel_lead',
    'onsite_web_lead',
  ]);
  const messages = pickAction(actions, [
    'onsite_conversion.messaging_conversation_started_7d',
    'onsite_conversion.total_messaging_connection',
  ]);
  const profileVisits = pickAction(actions, [
    'profile_visit_view',
    'ig_profile_visit',
    'onsite_conversion.view_profile',
  ]);
  const landingPageViews = pickAction(actions, ['landing_page_view', 'omni_landing_page_view']);
  const purchases = pickAction(actions, ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']);
  const linkClicks = pickAction(actions, ['link_click']);

  // Primary conversion count & label for CPL calculation
  let primaryResults = 0;
  let resultType = 'תוצאות';
  if (leads > 0 && leads >= messages) {
    primaryResults = leads;
    resultType = 'לידים';
  } else if (messages > 0) {
    primaryResults = messages;
    resultType = 'התכתבויות';
  } else if (purchases > 0) {
    primaryResults = purchases;
    resultType = 'רכישות';
  } else if (profileVisits > 0) {
    primaryResults = profileVisits;
    resultType = 'ביקורי פרופיל';
  }

  const costPerResult = primaryResults > 0 ? spend / primaryResults : null;

  return {
    spend,
    impressions,
    reach,
    clicks,
    linkClicks,
    ctr,
    cpm,
    frequency,
    leads,
    messages,
    profileVisits,
    landingPageViews,
    purchases,
    primaryResults,
    resultType,
    costPerResult,
  };
}

export interface AdItemSummary {
  id: string;
  name: string;
  campaignName?: string;
  adsetName?: string;
  status: string;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  frequency: number;
  leads: number;
  messages: number;
  profileVisits: number;
  primaryResults: number;
  resultType: string;
  costPerResult: number | null;
}

export interface AccountOverviewItem {
  accountId: string;
  name: string;
  business: string;
  currency: string;
  onlyIfSpending: boolean;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  ctr: number;
  cpm: number;
  frequency: number;
  leads: number;
  messages: number;
  profileVisits: number;
  landingPageViews: number;
  purchases: number;
  primaryResults: number;
  resultType: string;
  costPerResult: number | null;
  health: 'winner' | 'ok' | 'alert' | 'idle';
  statusLabel: string;
  winners: AdItemSummary[];
  bleeding: AdItemSummary[];
  error?: string;
}

export interface AgentRecommendation {
  id: string;
  accountId: string;
  accountName: string;
  kind: 'pause_ad' | 'scale_budget' | 'creative_refresh' | 'watch';
  priority: 'high' | 'medium' | 'low';
  title: string;
  reason: string;
  impactIls: number;
  targetEntityId?: string;
  targetEntityName?: string;
  state?: 'pending' | 'approved' | 'skipped' | 'executed';
}

const overviewCache = new Map<string, { at: number; data: any }>();

async function fetchTopAdsForAccount(accountId: string, time_range: string): Promise<AdItemSummary[]> {
  const act = accountId.startsWith('act_') ? accountId : `act_${accountId}`;
  const [ins, statuses] = await Promise.all([
    graphReq(`${act}/insights`, {
      level: 'ad',
      time_range,
      fields: 'ad_id,ad_name,campaign_name,adset_name,spend,impressions,reach,clicks,ctr,frequency,actions',
      sort: 'spend_descending',
      limit: '25',
    }),
    graphReq(`${act}/ads`, {
      fields: 'id,effective_status',
      limit: '100',
    }).catch(() => ({ data: [] })),
  ]);

  const statusMap = new Map<string, string>();
  for (const s of statuses.data ?? []) statusMap.set(String(s.id), String(s.effective_status || 'ACTIVE'));

  return (ins.data ?? []).map((row: any) => {
    const m = extractMetrics(row);
    const id = String(row.ad_id || '');
    return {
      id,
      name: String(row.ad_name || id),
      campaignName: row.campaign_name,
      adsetName: row.adset_name,
      status: statusMap.get(id) || 'ACTIVE',
      spend: m.spend,
      impressions: m.impressions,
      reach: m.reach,
      clicks: m.clicks,
      ctr: m.ctr,
      frequency: m.frequency,
      leads: m.leads,
      messages: m.messages,
      profileVisits: m.profileVisits,
      primaryResults: m.primaryResults,
      resultType: m.resultType,
      costPerResult: m.costPerResult,
    };
  });
}

function classifyAds(ads: AdItemSummary[], accountCpl: number | null) {
  const withResults = ads.filter((a) => a.primaryResults > 0 && a.costPerResult != null);
  const winners = [...withResults]
    .sort((a, b) => (a.costPerResult! - b.costPerResult!) || (b.primaryResults - a.primaryResults))
    .slice(0, 3);

  const avg = accountCpl && accountCpl > 0 ? accountCpl : 25;
  const bleeding = ads
    .filter((a) => {
      const isActive = a.status === 'ACTIVE';
      if (!isActive) return false;
      if (a.spend >= 55 && a.primaryResults === 0) return true;
      if (a.spend >= 80 && a.costPerResult != null && a.costPerResult > avg * 1.65) return true;
      return false;
    })
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 3);

  return { winners, bleeding };
}

function buildRuleRecommendations(accounts: AccountOverviewItem[]): AgentRecommendation[] {
  const recs: AgentRecommendation[] = [];
  let seq = 1;

  for (const acc of accounts) {
    if (acc.spend <= 0) continue;
    for (const bad of acc.bleeding) {
      if (bad.primaryResults === 0 && bad.spend >= 55) {
        recs.push({
          id: `rec-${acc.accountId}-${bad.id}`,
          accountId: acc.accountId,
          accountName: acc.name,
          kind: 'pause_ad',
          priority: bad.spend >= 120 ? 'high' : 'medium',
          title: `עצירת מודעה ללא תוצאות · ${acc.name}`,
          reason: `המודעה "${bad.name}" הוציאה ₪${Math.round(bad.spend)} עם 0 תוצאות בתקופה שנבחרה.`,
          impactIls: Math.round(bad.spend),
          targetEntityId: bad.id,
          targetEntityName: bad.name,
          state: 'pending',
        });
      } else if (bad.costPerResult != null && acc.costPerResult != null) {
        const singularMap: Record<string, string> = {
          'לידים': 'ליד',
          'התכתבויות': 'התכתבות',
          'רכישות': 'רכישה',
          'ביקורי פרופיל': 'ביקור פרופיל',
        };
        const unit = singularMap[bad.resultType] || 'תוצאה';
        recs.push({
          id: `rec-${acc.accountId}-${bad.id}`,
          accountId: acc.accountId,
          accountName: acc.name,
          kind: 'pause_ad',
          priority: bad.costPerResult > acc.costPerResult * 2 ? 'high' : 'medium',
          title: `עצירת מודעה יקרה · ${acc.name}`,
          reason: `"${bad.name}" בעלות ₪${bad.costPerResult.toFixed(1)} ל${unit} (ממוצע חשבון ₪${acc.costPerResult.toFixed(1)}).`,
          impactIls: Math.round(bad.spend * 0.65),
          targetEntityId: bad.id,
          targetEntityName: bad.name,
          state: 'pending',
        });
      }
    }

    if (acc.frequency >= 4.2 && acc.spend >= 300) {
      recs.push({
        id: `rec-freq-${acc.accountId}-${seq++}`,
        accountId: acc.accountId,
        accountName: acc.name,
        kind: 'creative_refresh',
        priority: acc.frequency >= 5.2 ? 'high' : 'medium',
        title: `רענון קריאייטיב דחוף · ${acc.name}`,
        reason: `תדירות החשיפה הגיעה ל-${acc.frequency.toFixed(2)} (מעל טווח היעד 1.0–3.0) וגורמת לשחיקת קהל.`,
        impactIls: Math.round(acc.spend * 0.2),
        state: 'pending',
      });
    } else if (acc.health === 'winner' && acc.frequency <= 2.2 && acc.primaryResults >= 20) {
      recs.push({
        id: `rec-scale-${acc.accountId}-${seq++}`,
        accountId: acc.accountId,
        accountName: acc.name,
        kind: 'scale_budget',
        priority: 'medium',
        title: `הגדלת תקציב +20% · ${acc.name}`,
        reason: `${acc.primaryResults} ${acc.resultType} בעלות יציבה (₪${(acc.costPerResult ?? 0).toFixed(1)}) ותדירות נמוכה (${acc.frequency.toFixed(2)}).`,
        impactIls: Math.round(acc.spend * 0.2),
        state: 'pending',
      });
    }
  }

  return recs.sort((a, b) => (a.priority === 'high' ? -1 : 1) - (b.priority === 'high' ? -1 : 1) || b.impactIls - a.impactIls).slice(0, 10);
}

export async function loadAgencyAccounts(workspaceId: string): Promise<AgencyAccountDef[]> {
  try {
    const { data } = await sbAdmin()
      .from('gd_records')
      .select('data')
      .eq('workspace_id', workspaceId)
      .eq('collection', 'meta_ad_accounts')
      .limit(200);
    if (data && data.length > 0) {
      return data.map((r: any) => r.data as AgencyAccountDef).filter((a) => a.accountId);
    }
  } catch { /* fallback to default list */ }
  return DEFAULT_AGENCY_ACCOUNTS;
}

export async function campaignsOverview(
  workspaceId: string,
  opts: { days?: number; since?: string; until?: string; force?: boolean } = {},
) {
  if (!metaCampaignsReady()) {
    return { configured: false, missing: ['META_ADS_ACCESS_TOKEN'] };
  }

  const range = resolveRange(opts);
  const cacheKey = `${workspaceId}:${range.since}:${range.until}`;
  const hit = overviewCache.get(cacheKey);
  if (!opts.force && hit && Date.now() - hit.at < 5 * 60e3) return hit.data;

  const list = await loadAgencyAccounts(workspaceId);
  const time_range = JSON.stringify({ since: range.since, until: range.until });
  const fields = 'account_id,account_name,spend,impressions,reach,clicks,ctr,cpm,frequency,actions';

  let failure: unknown = null;
  const rawResults: AccountOverviewItem[] = await Promise.all(
      list.map(async (def): Promise<AccountOverviewItem> => {
        const act = def.accountId.startsWith('act_') ? def.accountId : `act_${def.accountId}`;
        try {
          const j = await graphReq(`${act}/insights`, { fields, time_range, level: 'account' });
          const row = j.data?.[0] ?? {};
          const m = extractMetrics(row);
          let health: AccountOverviewItem['health'] = 'ok';
          let statusLabel = 'תקין';
          if (m.spend <= 0) {
            health = 'idle';
            statusLabel = 'ללא הוצאה';
          } else if (m.frequency >= 4.2) {
            health = 'alert';
            statusLabel = `שחיקה (${m.frequency.toFixed(1)})`;
          } else if (m.primaryResults >= 15 && m.frequency <= 2.6) {
            health = 'winner';
            statusLabel = 'מנצח ויציב';
          }
          return {
            accountId: def.accountId,
            name: def.name || row.account_name || def.accountId,
            business: def.business || '',
            currency: def.currency || 'ILS',
            onlyIfSpending: Boolean(def.onlyIfSpending),
            ...m,
            health,
            statusLabel,
            winners: [],
            bleeding: [],
          };
        } catch (e: any) {
          if (!failure || isMetaDisconnected(e)) failure = e;
          return {
            accountId: def.accountId,
            name: def.name,
            business: def.business || '',
            currency: def.currency || 'ILS',
            onlyIfSpending: Boolean(def.onlyIfSpending),
            spend: 0,
            impressions: 0,
            reach: 0,
            clicks: 0,
            ctr: 0,
            cpm: 0,
            frequency: 0,
            leads: 0,
            messages: 0,
            profileVisits: 0,
            landingPageViews: 0,
            purchases: 0,
            primaryResults: 0,
            resultType: 'תוצאות',
            costPerResult: null,
            health: 'idle',
            statusLabel: 'לא זמין',
            winners: [],
            bleeding: [],
            error: e.message,
          };
        }
      }),
  );
  // Nothing was read: an error, never a report of zeros. (It used to be saved over the last good numbers.)
  if (rawResults.length && rawResults.every((a) => a.error)) {
    if (isMetaDisconnected(failure)) await saveMetaStatus(workspaceId, false);
    throw failure;
  }
  await saveMetaStatus(workspaceId, true);

  // Enrich top 10 spending accounts with ad-level winners & bleeding ads
  const activeSorted = rawResults.filter((a) => a.spend > 0).sort((a, b) => b.spend - a.spend);
  const topToEnrich = activeSorted.slice(0, 10);
  await Promise.all(
    topToEnrich.map(async (acc) => {
      try {
        const ads = await fetchTopAdsForAccount(acc.accountId, time_range);
        const { winners, bleeding } = classifyAds(ads, acc.costPerResult);
        acc.winners = winners;
        acc.bleeding = bleeding;
        if (bleeding.length > 0 && acc.health !== 'alert') {
          acc.health = 'alert';
          acc.statusLabel = `${bleeding.length} מודעות יקרות`;
        }
      } catch { /* keep account summary even if ad-level call times out */ }
    }),
  );

  // Filter out conditional zero-spend accounts from main active view, keep count
  const visibleAccounts = rawResults
    .filter((a) => !a.onlyIfSpending || a.spend > 0)
    .sort((a, b) => b.spend - a.spend);
  const skippedConditionalCount = rawResults.length - visibleAccounts.length;

  // Load saved AI Agent review / recommendation states from Supabase if present
  let savedReview: any = null;
  let stateOverrides: Record<string, string> = {};
  try {
    const sb = sbAdmin();
    const [{ data: revRows }, { data: stateRows }] = await Promise.all([
      sb.from('gd_records').select('id, data').eq('workspace_id', workspaceId).eq('collection', 'meta_agent_reviews').limit(20),
      sb.from('gd_records').select('id, data').eq('workspace_id', workspaceId).eq('collection', 'meta_rec_states').limit(200),
    ]);
    if (revRows?.length) {
      const sorted = revRows.map((r: any) => ({ id: r.id, ...(r.data as any) })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      savedReview = sorted[0];
    }
    for (const r of stateRows ?? []) {
      const d = r.data as any;
      if (d?.recId && d?.state) stateOverrides[d.recId] = d.state;
    }
  } catch { /* ignore if Supabase unavailable */ }

  const ruleRecs = buildRuleRecommendations(visibleAccounts);
  const mergedRecs: AgentRecommendation[] = (savedReview?.recommendations?.length ? savedReview.recommendations : ruleRecs).map(
    (r: AgentRecommendation) => ({
      ...r,
      state: (stateOverrides[r.id] as any) || r.state || 'pending',
    }),
  );

  const totals = visibleAccounts.reduce(
    (acc, x) => {
      if (x.currency === 'ILS' || x.spend > 0) {
        acc.spend += x.spend;
        acc.impressions += x.impressions;
        acc.reach += x.reach;
        acc.clicks += x.clicks;
        acc.leads += x.leads;
        acc.messages += x.messages;
        acc.profileVisits += x.profileVisits;
        acc.purchases += x.purchases;
        if (x.spend > 0) acc.activeCount += 1;
        if (x.health === 'alert') acc.alertCount += 1;
        if (x.health === 'winner') acc.winnerCount += 1;
      }
      return acc;
    },
    { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, messages: 0, profileVisits: 0, purchases: 0, activeCount: 0, alertCount: 0, winnerCount: 0 },
  );

  const payload = {
    configured: true,
    range,
    totals,
    accounts: visibleAccounts,
    skippedConditionalCount,
    recommendations: mergedRecs,
    agentSummary: savedReview?.summary || null,
    agentLastRunAt: savedReview?.createdAt || null,
  };

  overviewCache.set(cacheKey, { at: Date.now(), data: payload });
  return payload;
}

export async function campaignsAccountDetail(
  accountId: string,
  opts: { days?: number; since?: string; until?: string } = {},
) {
  if (!metaCampaignsReady()) throw new HttpError(503, 'META_ADS_ACCESS_TOKEN לא מוגדר');
  const range = resolveRange(opts);
  const act = accountId.startsWith('act_') ? accountId : `act_${accountId}`;
  const time_range = JSON.stringify({ since: range.since, until: range.until });
  const fields = 'spend,impressions,reach,clicks,ctr,cpm,frequency,actions';

  const [acctInfo, totRes, dailyRes, campRes, adsList] = await Promise.all([
    graphReq(act, { fields: 'name,currency,account_status' }).catch(() => ({ name: accountId, currency: 'ILS' })),
    graphReq(`${act}/insights`, { level: 'account', time_range, fields }),
    graphReq(`${act}/insights`, { level: 'account', time_range, time_increment: '1', fields, limit: '120' }),
    graphReq(`${act}/insights`, {
      level: 'campaign',
      time_range,
      fields: 'campaign_id,campaign_name,spend,impressions,reach,clicks,ctr,frequency,actions',
      sort: 'spend_descending',
      limit: '30',
    }),
    fetchTopAdsForAccount(accountId, time_range),
  ]);

  const summary = extractMetrics(totRes.data?.[0] ?? {});

  // Fill every calendar day in [since, until] so the daily chart & table have zero gaps
  const byDayMap = new Map<string, ReturnType<typeof extractMetrics> & { day: string }>();
  for (let d = range.since; d <= range.until; d = shiftDays(d, 1)) {
    byDayMap.set(d, { day: d, ...extractMetrics({}) });
  }
  for (const r of dailyRes.data ?? []) {
    const day = String(r.date_start || '');
    if (day) byDayMap.set(day, { day, ...extractMetrics(r) });
  }
  const daily = [...byDayMap.values()].sort((a, b) => a.day.localeCompare(b.day));

  const campaigns = (campRes.data ?? []).map((c: any) => ({
    id: String(c.campaign_id),
    name: String(c.campaign_name || ''),
    ...extractMetrics(c),
  }));

  const { winners, bleeding } = classifyAds(adsList, summary.costPerResult);

  return {
    accountId: accountId.replace(/^act_/, ''),
    name: DEFAULT_AGENCY_ACCOUNTS.find((a) => a.accountId === accountId.replace(/^act_/, ''))?.name || acctInfo.name || accountId,
    currency: acctInfo.currency || 'ILS',
    range,
    summary,
    daily,
    campaigns,
    ads: adsList,
    winners,
    bleeding,
  };
}

const AGENT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING', description: 'סיכום מנהלים חד וקצר בעברית (2-3 משפטים) של תמונת המצב היום' },
    recommendations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          accountId: { type: 'STRING' },
          accountName: { type: 'STRING' },
          kind: { type: 'STRING', enum: ['pause_ad', 'scale_budget', 'creative_refresh', 'watch'] },
          priority: { type: 'STRING', enum: ['high', 'medium', 'low'] },
          title: { type: 'STRING' },
          reason: { type: 'STRING' },
          impactIls: { type: 'NUMBER' },
          targetEntityId: { type: 'STRING', nullable: true },
          targetEntityName: { type: 'STRING', nullable: true },
        },
        required: ['id', 'accountId', 'accountName', 'kind', 'priority', 'title', 'reason', 'impactIls'],
      },
    },
  },
  required: ['summary', 'recommendations'],
};

async function callGeminiJson(body: unknown) {
  const models = [env('GEMINI_MODEL') || 'gemini-3.8-flash', 'gemini-flash-latest'].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr = '';
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env('GEMINI_API_KEY') },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) return r.json() as Promise<any>;
    lastErr = `Gemini ${model} (${r.status}): ${(await r.text()).slice(0, 160)}`;
    if (![404, 429, 500, 503].includes(r.status)) break;
  }
  throw new HttpError(502, lastErr || 'שגיאת Gemini');
}

export async function runMetaDailyAgent(workspaceId: string, days = 7) {
  const overview = await campaignsOverview(workspaceId, { days, force: true });
  if (!overview.configured) throw new HttpError(503, 'META_ADS_ACCESS_TOKEN לא מוגדר');

  const compactInput = overview.accounts
    .filter((a: AccountOverviewItem) => a.spend > 0)
    .map((a: AccountOverviewItem) => ({
      accountId: a.accountId,
      name: a.name,
      spend: Math.round(a.spend),
      leads: a.leads,
      messages: a.messages,
      profileVisits: a.profileVisits,
      ctr: Number(a.ctr.toFixed(2)),
      frequency: Number(a.frequency.toFixed(2)),
      costPerResult: a.costPerResult ? Number(a.costPerResult.toFixed(1)) : null,
      winners: a.winners.map((w) => ({ id: w.id, name: w.name, spend: Math.round(w.spend), results: w.primaryResults, cpl: w.costPerResult ? Number(w.costPerResult.toFixed(1)) : null })),
      bleeding: a.bleeding.map((b) => ({ id: b.id, name: b.name, spend: Math.round(b.spend), results: b.primaryResults, cpl: b.costPerResult ? Number(b.costPerResult.toFixed(1)) : null })),
    }));

  let summary = `נסרקו ${compactInput.length} חשבונות פעילים ב-${days} הימים האחרונים (סה״כ הוצאה ₪${Math.round(overview.totals.spend).toLocaleString('he-IL')}). זוהו ${overview.recommendations.length} הזדמנויות אופטימיזציה ממוקדות.`;
  let recommendations: AgentRecommendation[] = buildRuleRecommendations(overview.accounts);

  if (has('GEMINI_API_KEY')) {
    try {
      const prompt = `אתה מנהל מדיה בכיר בסוכנות הפרסום אדיג׳יטל (Adigital). נתח את נתוני הקמפיינים החיים מ-Meta Ads ב-${days} הימים האחרונים והפק סיכום מנהלים קצר + עד 8 המלצות פעולה ממוקדות בעברית (עצירת מודעות שורפות עם targetEntityId מדויק מהנתונים, העלאת תקציב לחשבונות מנצחים עם תדירות נמוכה, ורענון קריאייטיב לחשבונות עם תדירות מעל 4). אל תמציא מספרים או מזהים שלא מופיעים בקלט.\n\nנתונים:\n${JSON.stringify(compactInput)}`;
      const j: any = await callGeminiJson({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: AGENT_SCHEMA },
      });
      const parsed = JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}');
      if (parsed.summary) summary = parsed.summary;
      if (Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) {
        recommendations = parsed.recommendations.map((rec: AgentRecommendation) => ({ ...rec, state: 'pending' }));
      }
    } catch (e) {
      console.warn('Gemini Meta agent fallback to deterministic rules:', e);
    }
  }

  const record = {
    date: israelDay(),
    createdAt: new Date().toISOString(),
    days,
    summary,
    recommendations,
  };

  try {
    await sbAdmin().from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'meta_agent_reviews',
      data: record,
    });
    overviewCache.clear();
  } catch (e) {
    console.warn('Could not persist meta_agent_reviews:', e);
  }

  return record;
}

export async function updateRecommendationState(workspaceId: string, recId: string, state: 'pending' | 'approved' | 'skipped' | 'executed') {
  const sb = sbAdmin();
  const { data: existing } = await sb
    .from('gd_records')
    .select('id, data')
    .eq('workspace_id', workspaceId)
    .eq('collection', 'meta_rec_states')
    .limit(300);
  const hit = (existing ?? []).find((r: any) => (r.data as any)?.recId === recId);
  if (hit) {
    await sb.from('gd_records').update({ data: { ...(hit.data as object), recId, state, updatedAt: new Date().toISOString() } }).eq('id', hit.id);
  } else {
    await sb.from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'meta_rec_states',
      data: { recId, state, updatedAt: new Date().toISOString() },
    });
  }
  overviewCache.clear();
  return { ok: true, recId, state };
}

export async function setMetaEntityStatus(
  workspaceId: string,
  opts: { entityId: string; status: 'PAUSED' | 'ACTIVE'; accountId?: string; accountName?: string; entityName?: string; recId?: string },
) {
  if (!/^\d+$/.test(opts.entityId)) throw new HttpError(400, 'מזהה מודעה/קמפיין לא תקין');
  await graphReq(opts.entityId, { status: opts.status }, 'POST');
  overviewCache.clear();

  try {
    await sbAdmin().from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'meta_agent_logs',
      data: {
        at: new Date().toISOString(),
        entityId: opts.entityId,
        entityName: opts.entityName || '',
        accountId: opts.accountId || '',
        accountName: opts.accountName || '',
        status: opts.status,
      },
    });
    if (opts.recId) await updateRecommendationState(workspaceId, opts.recId, 'executed');
  } catch { /* non-fatal */ }

  return { ok: true, entityId: opts.entityId, status: opts.status };
}


/* ================= Verified Execution, Budget Scaling & Live Agent Chat ================= */

export interface VerifiedActionLog {
  id?: string;
  at: string;
  accountId: string;
  accountName: string;
  entityId: string;
  entityName: string;
  actionType: 'status_change' | 'budget_change';
  beforeValue: string;
  afterValue: string;
  verifiedOnMeta: boolean;
  metaUpdatedTime?: string;
}

/** Verify an entity's current live state directly from Meta Graph API. */
export async function verifyMetaEntityLive(entityId: string) {
  if (!/^\d+$/.test(entityId)) throw new HttpError(400, 'מזהה ישות לא תקין');
  const info = await graphReq(entityId, { fields: 'id,name,status,effective_status,daily_budget,updated_time' });
  return {
    id: String(info.id || entityId),
    name: String(info.name || entityId),
    status: String(info.status || ''),
    effectiveStatus: String(info.effective_status || ''),
    dailyBudget: info.daily_budget != null ? Number(info.daily_budget) / 100 : null,
    updatedTime: info.updated_time || null,
  };
}

/** Execute a recommendation (pause ad OR scale budget) and verify the change via read-back from Meta. */
export async function executeVerifiedRecommendation(
  workspaceId: string,
  opts: {
    recId?: string;
    kind: 'pause_ad' | 'activate_ad' | 'scale_budget';
    accountId: string;
    accountName: string;
    targetEntityId?: string;
    targetEntityName?: string;
    deltaPct?: number;
  },
): Promise<{ ok: true; receipt: VerifiedActionLog }> {
  if (opts.kind === 'pause_ad' || opts.kind === 'activate_ad') {
    const entityId = String(opts.targetEntityId || '');
    if (!/^\d+$/.test(entityId)) throw new HttpError(400, 'חסר מזהה מודעה לביצוע במטא');
    const desired = opts.kind === 'activate_ad' ? 'ACTIVE' : 'PAUSED';

    const before = await verifyMetaEntityLive(entityId);
    await graphReq(entityId, { status: desired }, 'POST');
    const after = await verifyMetaEntityLive(entityId);
    overviewCache.clear();

    const receipt: VerifiedActionLog = {
      at: new Date().toISOString(),
      accountId: opts.accountId,
      accountName: opts.accountName,
      entityId,
      entityName: after.name || opts.targetEntityName || entityId,
      actionType: 'status_change',
      beforeValue: before.status || before.effectiveStatus || 'UNKNOWN',
      afterValue: after.status || after.effectiveStatus || desired,
      verifiedOnMeta: after.status === desired || after.effectiveStatus === desired,
      metaUpdatedTime: after.updatedTime || undefined,
    };

    try {
      await sbAdmin().from('gd_records').insert({
        id: crypto.randomUUID(),
        workspace_id: workspaceId,
        collection: 'meta_agent_logs',
        data: receipt,
      });
      if (opts.recId) await updateRecommendationState(workspaceId, opts.recId, 'executed');
    } catch { /* non-fatal */ }

    return { ok: true, receipt };
  }

  // Budget scaling (+20% default, hard guardrail -50%..+30%)
  const pct = Math.max(-50, Math.min(30, Number(opts.deltaPct ?? 20)));
  const act = opts.accountId.startsWith('act_') ? opts.accountId : `act_${opts.accountId}`;
  let targetId = opts.targetEntityId && /^\d+$/.test(opts.targetEntityId) ? opts.targetEntityId : '';
  let targetName = opts.targetEntityName || '';
  let currentCents = 0;

  if (targetId) {
    const info = await graphReq(targetId, { fields: 'id,name,daily_budget,status' });
    if (info.daily_budget) {
      currentCents = Number(info.daily_budget);
      targetName = info.name || targetName;
    }
  }

  if (!currentCents) {
    // Discover active campaign or adset that holds daily_budget in this account
    const [camps, adsets] = await Promise.all([
      graphReq(`${act}/campaigns`, { fields: 'id,name,effective_status,daily_budget', limit: '25' }).catch(() => ({ data: [] })),
      graphReq(`${act}/adsets`, { fields: 'id,name,effective_status,daily_budget', limit: '25' }).catch(() => ({ data: [] })),
    ]);
    const activeBudgetHolder =
      (camps.data ?? []).find((c: any) => c.effective_status === 'ACTIVE' && Number(c.daily_budget) > 0) ||
      (adsets.data ?? []).find((a: any) => a.effective_status === 'ACTIVE' && Number(a.daily_budget) > 0);
    if (!activeBudgetHolder) {
      throw new HttpError(422, 'לא נמצא קמפיין או סט מודעות פעיל עם תקציב יומי מוגדר בחשבון זה');
    }
    targetId = String(activeBudgetHolder.id);
    targetName = String(activeBudgetHolder.name || targetId);
    currentCents = Number(activeBudgetHolder.daily_budget);
  }

  const nextCents = Math.max(500, Math.round(currentCents * (1 + pct / 100)));
  await graphReq(targetId, { daily_budget: String(nextCents) }, 'POST');
  const after = await verifyMetaEntityLive(targetId);
  overviewCache.clear();

  const receipt: VerifiedActionLog = {
    at: new Date().toISOString(),
    accountId: opts.accountId,
    accountName: opts.accountName,
    entityId: targetId,
    entityName: after.name || targetName,
    actionType: 'budget_change',
    beforeValue: `₪${(currentCents / 100).toFixed(0)}/יום`,
    afterValue: after.dailyBudget != null ? `₪${after.dailyBudget.toFixed(0)}/יום` : `₪${(nextCents / 100).toFixed(0)}/יום`,
    verifiedOnMeta: after.dailyBudget != null && Math.abs(after.dailyBudget * 100 - nextCents) <= 5,
    metaUpdatedTime: after.updatedTime || undefined,
  };

  try {
    await sbAdmin().from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'meta_agent_logs',
      data: receipt,
    });
    if (opts.recId) await updateRecommendationState(workspaceId, opts.recId, 'executed');
  } catch { /* non-fatal */ }

  return { ok: true, receipt };
}

export async function listVerifiedActionLogs(workspaceId: string): Promise<VerifiedActionLog[]> {
  try {
    const { data } = await sbAdmin()
      .from('gd_records')
      .select('id, data')
      .eq('workspace_id', workspaceId)
      .eq('collection', 'meta_agent_logs')
      .limit(50);
    return (data ?? [])
      .map((r: any) => ({ id: r.id, ...(r.data as VerifiedActionLog) }))
      .filter((x) => x.entityId)
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
      .slice(0, 20);
  } catch {
    return [];
  }
}

const CHAT_TOOLS = [
  {
    name: 'inspect_account_details',
    description: 'שליפת נתונים חיים מ-Meta Ads ללקוח ספציפי (סיכום, פירוט יומי ומודעות פעילות)',
    parameters: {
      type: 'OBJECT',
      properties: {
        accountId: { type: 'STRING', description: 'מזהה חשבון המודעות המספרי' },
        days: { type: 'NUMBER', description: 'מספר ימים אחורה (למשל 7, 14, 30)' },
      },
      required: ['accountId'],
    },
  },
  {
    name: 'change_ad_status',
    description: 'השהיה (PAUSED) או הפעלה (ACTIVE) של מודעה או קמפיין ב-Meta Ads עם אימות חי מול השרת',
    parameters: {
      type: 'OBJECT',
      properties: {
        accountId: { type: 'STRING' },
        accountName: { type: 'STRING' },
        entityId: { type: 'STRING', description: 'מזהה המודעה/קמפיין המספרי במטא' },
        entityName: { type: 'STRING' },
        status: { type: 'STRING', enum: ['PAUSED', 'ACTIVE'] },
      },
      required: ['accountId', 'accountName', 'entityId', 'status'],
    },
  },
  {
    name: 'adjust_account_budget',
    description: 'שינוי תקציב יומי באחוזים (למשל +20 או -15, בטווח -50 עד +30) עם אימות חי מול Meta Ads',
    parameters: {
      type: 'OBJECT',
      properties: {
        accountId: { type: 'STRING' },
        accountName: { type: 'STRING' },
        targetEntityId: { type: 'STRING', description: 'מזהה קמפיין או סט מודעות (אופציונלי — אם ריק ייבחר הפעיל המוביל)' },
        deltaPct: { type: 'NUMBER', description: 'אחוז שינוי תקציב בין -50 ל-30' },
      },
      required: ['accountId', 'accountName', 'deltaPct'],
    },
  },
];

export async function metaAgentLiveChat(
  workspaceId: string,
  message: string,
  history: Array<{ role: 'user' | 'model'; text: string }> = [],
  canMutate = false,
): Promise<{ reply: string; executedReceipts: VerifiedActionLog[] }> {
  if (!has('GEMINI_API_KEY')) {
    throw new HttpError(503, 'חסר GEMINI_API_KEY בשרת כדי לנהל שיחה חיה עם הסוכן');
  }
  const overview = await campaignsOverview(workspaceId, { days: 7 });
  const executedReceipts: VerifiedActionLog[] = [];

  const sysPrompt = `אתה סוכן ניהול הקמפיינים החי של סוכנות הפרסום אדיג׳יטל (Adigital).
ענה תמיד בעברית ברורה, קצרה ומקצועית.
יש לך גישה חיה לנתוני Meta Ads של כל לקוחות המשרד ואפשרות לבצע פעולות אמיתיות במטא (השהיית/הפעלת מודעות ושינוי תקציב יומי עד +30%) רק כשהמשתמש מבקש זאת במפורש.
אחרי כל פעולה שאתה מבצע דרך הכלי, דווח למשתמש את הערך לפני -> אחרי כפי שאומת מול שרתי Meta.
אל תמציא נתונים או מזהים לעולם.

תמונת מצב נוכחית (7 ימים אחרונים):
${JSON.stringify(
  (overview.accounts || []).slice(0, 16).map((a: AccountOverviewItem) => ({
    accountId: a.accountId,
    name: a.name,
    spend: Math.round(a.spend),
    leads: a.leads,
    messages: a.messages,
    impressions: a.impressions,
    profileVisits: a.profileVisits,
    frequency: Number(a.frequency.toFixed(2)),
    cpl: a.costPerResult ? Number(a.costPerResult.toFixed(1)) : null,
    winners: a.winners.map((w) => ({ id: w.id, name: w.name, cpl: w.costPerResult })),
    bleeding: a.bleeding.map((b) => ({ id: b.id, name: b.name, spend: b.spend, cpl: b.costPerResult })),
  })),
)}`;

  const contents: any[] = [
    ...history.filter((h) => h.text).slice(-10).map((h) => ({ role: h.role, parts: [{ text: h.text }] })),
    { role: 'user', parts: [{ text: message }] },
  ];
  while (contents.length > 1 && contents[0].role !== 'user') contents.shift();

  for (let round = 0; round < 4; round++) {
    const out: any = await callGeminiJson({
      systemInstruction: { parts: [{ text: sysPrompt }] },
      tools: [{ functionDeclarations: CHAT_TOOLS }],
      contents,
    });
    const parts: any[] = out.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const reply = parts.map((p) => p.text || '').join('').trim() || 'בוצע.';
      return { reply, executedReceipts };
    }
    contents.push({ role: 'model', parts });
    const responses = [];
    for (const c of calls) {
      const fn = c.functionCall.name;
      const args = c.functionCall.args ?? {};
      let toolRes: unknown;
      try {
        if (fn === 'inspect_account_details') {
          toolRes = await campaignsAccountDetail(String(args.accountId), { days: Number(args.days) || 7 });
        } else if (fn === 'change_ad_status') {
          if (!canMutate) throw new Error('רק בעל המערכת רשאי לבצע שינויים במטא');
          const res = await executeVerifiedRecommendation(workspaceId, {
            kind: args.status === 'ACTIVE' ? 'activate_ad' : 'pause_ad',
            accountId: String(args.accountId),
            accountName: String(args.accountName),
            targetEntityId: String(args.entityId),
            targetEntityName: args.entityName ? String(args.entityName) : undefined,
          });
          executedReceipts.push(res.receipt);
          toolRes = res.receipt;
        } else if (fn === 'adjust_account_budget') {
          if (!canMutate) throw new Error('רק בעל המערכת רשאי לשנות תקציבים במטא');
          const res = await executeVerifiedRecommendation(workspaceId, {
            kind: 'scale_budget',
            accountId: String(args.accountId),
            accountName: String(args.accountName),
            targetEntityId: args.targetEntityId ? String(args.targetEntityId) : undefined,
            deltaPct: Number(args.deltaPct),
          });
          executedReceipts.push(res.receipt);
          toolRes = res.receipt;
        } else {
          toolRes = { error: 'כלי לא מוכר' };
        }
      } catch (e: any) {
        toolRes = { error: e.message || 'שגיאה בביצוע הפעולה' };
      }
      responses.push({ functionResponse: { name: fn, response: { result: toolRes } } });
    }
    contents.push({ role: 'user', parts: responses });
  }

  return { reply: 'הפעולות בוצעו ואומתו מול Meta.', executedReceipts };
}


/* ================= Configurable Daily WhatsApp Report (Yesterday Summary) ================= */

export interface MetaWaSchedule {
  enabled: boolean;
  days: number[]; // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  hour: number; // Israel time hour (e.g. 8 or 9)
  phone: string; // Optional override; empty = first WHATSAPP_ALLOWED_NUMBERS
  includeRecommendations: boolean;
  lastSentDate?: string;
  lastSentAt?: string;
}

export const DEFAULT_META_WA_SCHEDULE: MetaWaSchedule = {
  enabled: true,
  days: [0, 1, 2, 3, 4, 5], // Sunday to Friday
  hour: 8,
  phone: '',
  includeRecommendations: true,
};

export async function getMetaWaSchedule(workspaceId: string): Promise<MetaWaSchedule> {
  try {
    const { data } = await sbAdmin()
      .from('gd_records')
      .select('id, data')
      .eq('workspace_id', workspaceId)
      .eq('collection', 'meta_wa_schedule')
      .limit(1)
      .maybeSingle();
    if (data?.data) {
      return { ...DEFAULT_META_WA_SCHEDULE, ...(data.data as Partial<MetaWaSchedule>) };
    }
  } catch { /* fallback to default */ }
  return { ...DEFAULT_META_WA_SCHEDULE };
}

export async function saveMetaWaSchedule(workspaceId: string, patch: Partial<MetaWaSchedule>): Promise<MetaWaSchedule> {
  const sb = sbAdmin();
  const current = await getMetaWaSchedule(workspaceId);
  const cleanDays = Array.isArray(patch.days)
    ? [...new Set(patch.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : current.days;
  const next: MetaWaSchedule = {
    ...current,
    enabled: patch.enabled != null ? Boolean(patch.enabled) : current.enabled,
    days: cleanDays,
    hour: patch.hour != null ? Math.max(0, Math.min(23, Number(patch.hour))) : current.hour,
    phone: patch.phone != null ? String(patch.phone).replace(/\D/g, '') : current.phone,
    includeRecommendations:
      patch.includeRecommendations != null ? Boolean(patch.includeRecommendations) : current.includeRecommendations,
    lastSentDate: patch.lastSentDate ?? current.lastSentDate,
    lastSentAt: patch.lastSentAt ?? current.lastSentAt,
  };

  const { data: existing } = await sb
    .from('gd_records')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('collection', 'meta_wa_schedule')
    .limit(1)
    .maybeSingle();

  if (existing?.id) {
    await sb.from('gd_records').update({ data: next }).eq('id', existing.id);
  } else {
    await sb.from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'meta_wa_schedule',
      data: next,
    });
  }
  return next;
}

function israelWeekday(d = new Date()): number {
  const w = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' })).getDay();
  return w; // 0=Sun..6=Sat
}

async function sendKapsoText(to: string, body: string) {
  if (!has('KAPSO_API_KEY', 'KAPSO_PHONE_NUMBER_ID')) throw new HttpError(503, 'Kapso WhatsApp לא מוגדר בשרת');
  const r = await fetch(`https://api.kapso.ai/meta/whatsapp/v24.0/${env('KAPSO_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: { 'X-API-Key': env('KAPSO_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: false, body },
    }),
  });
  if (!r.ok) {
    const errTxt = (await r.text()).slice(0, 200);
    throw new HttpError(502, `שליחת וואטסאפ נכשלה (${r.status}): ${errTxt}`);
  }
}

export async function sendMetaYesterdayWhatsAppReport(
  workspaceId: string,
  opts: { forceTest?: boolean } = {},
): Promise<{ sent: boolean; skippedReason?: string; to?: string; preview?: string }> {
  const sched = await getMetaWaSchedule(workspaceId);
  const today = israelDay();

  if (!opts.forceTest) {
    if (!sched.enabled) return { sent: false, skippedReason: 'disabled' };
    const dow = israelWeekday();
    if (!sched.days.includes(dow)) return { sent: false, skippedReason: `day_${dow}_not_scheduled` };
    if (sched.lastSentDate === today) return { sent: false, skippedReason: 'already_sent_today' };
    // Honour the hour chosen in Settings (Israel time). The cron fires several times each morning.
    if (israelHour() < sched.hour) return { sent: false, skippedReason: `before_${sched.hour}` };
  }

  const fallbackPhone = env('WHATSAPP_ALLOWED_NUMBERS')
    .split(',')
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean)[0];
  const to = sched.phone || fallbackPhone;
  if (!to) throw new HttpError(400, 'לא הוגדר מספר יעד לוואטסאפ (WHATSAPP_ALLOWED_NUMBERS או בהגדרות)');

  // Fetch yesterday (days: 1) AND 7-day baseline in parallel for deep comparison
  const [ov, ov7]: [any, any] = await Promise.all([
    campaignsOverview(workspaceId, { days: 1, force: true }),
    campaignsOverview(workspaceId, { days: 7 }).catch(() => null),
  ]);
  if (!ov.configured) throw new HttpError(503, 'META_ADS_ACCESS_TOKEN לא מוגדר');

  const yDate = String(ov.range?.since || '');
  const ddmm = yDate ? `${yDate.slice(8, 10)}/${yDate.slice(5, 7)}` : 'אתמול';
  const active = (ov.accounts as AccountOverviewItem[]).filter((a) => a.spend > 0).sort((a, b) => b.spend - a.spend);
  const weekMap = new Map<string, AccountOverviewItem>();
  for (const a of (ov7?.accounts ?? []) as AccountOverviewItem[]) weekMap.set(a.accountId, a);

  let text = '';

  // Use Gemini to craft a deep, executive, emoji-rich WhatsApp morning brief
  if (has('GEMINI_API_KEY') && active.length > 0) {
    try {
      const payload = active.slice(0, 14).map((a) => {
        const w = weekMap.get(a.accountId);
        return {
          name: a.name,
          accountId: a.accountId,
          yesterday: {
            spend: Math.round(a.spend),
            leads: a.leads,
            messages: a.messages,
            impressions: a.impressions,
            reach: a.reach,
            profileVisits: a.profileVisits,
            ctr: Number(a.ctr.toFixed(2)),
            frequency: Number(a.frequency.toFixed(2)),
            costPerResult: a.costPerResult ? Number(a.costPerResult.toFixed(1)) : null,
          },
          weekAvgDailySpend: w ? Math.round(w.spend / 7) : null,
          weekCpl: w?.costPerResult ? Number(w.costPerResult.toFixed(1)) : null,
          weekFreq: w ? Number(w.frequency.toFixed(2)) : null,
          winners: a.winners.slice(0, 2).map((x) => ({ name: x.name, id: x.id, spend: Math.round(x.spend), results: x.primaryResults, cpl: x.costPerResult ? Number(x.costPerResult.toFixed(1)) : null })),
          bleeding: a.bleeding.slice(0, 2).map((x) => ({ name: x.name, id: x.id, spend: Math.round(x.spend), results: x.primaryResults, cpl: x.costPerResult ? Number(x.costPerResult.toFixed(1)) : null })),
        };
      });

      const prompt = `אתה מנהל המדיה הבכיר של סוכנות אדיג׳יטל (Adigital). כתוב לאביהו *דוח בוקר יומי לוואטסאפ* על ביצועי אתמול (${ddmm}) מול ממוצע 7 הימים האחרונים.

כללי עיצוב ואיכות (לוואטסאפ בלבד):
- השתמש בעיצוב וואטסאפ נקי: *כוכביות להדגשה* (בלי # ובלי טבלאות Markdown!), אמוג׳ים מדויקים (☀️ 📊 💰 🔥 ⚠️ ✅ 🎯 💡), ושורות מרווחות שקריאות ב-3 שניות מהנייד.
- חלק 1: *☀️ בוקר טוב אביהו · דוח מטא לאתמול (${ddmm})* + שורת סיכום מנהלים (סה״כ הוצאה ₪${Math.round(ov.totals.spend).toLocaleString('he-IL')}, ${ov.totals.leads} לידים, ${ov.totals.messages} התכתבויות, ${ov.totals.profileVisits} ביקורי פרופיל).
- חלק 2: *🔥 כוכבי אתמול* (2–3 החשבונות/המודעות שהביאו את העלות הכי טובה או קפצו לטובה מול ממוצע 7 הימים).
- חלק 3: *⚠️ דורש תשומת לב* (חריגות CPL, מודעות שורפות תקציב, או חשבונות עם תדירות/שחיקה גבוהה — ציין שם מודעה מדויק ונתון).
- חלק 4: *📊 תמונת מצב מהירה לפי לקוח* — שורה קצרה ונקייה לכל חשבון פעיל.
- חלק 5${sched.includeRecommendations ? ' (חובה!)' : ' (קצר)'}: *🎯 המלצות פעולה קונקרטיות להיום* — ממוספרות (1️⃣, 2️⃣, 3️⃣, 4️⃣): בדיוק מה לעצור, איפה להעלות תקציב, ורעיון קריאייטיב/הוק אחד חד.
- משפט סיום קצר: "ענה לי במספר (למשל: *תבצע 1 ו-2*) ואבצע מיד במטא עם אימות חי ✅".
- אל תמציא שום מספר או שם מודעה שלא נמצאים בנתונים. שמור עד ~3,200 תווים כדי שייכנס בהודעת וואטסאפ אחת מושלמת.

הנתונים האמיתיים:
${JSON.stringify(payload)}`;

      const out: any = await callGeminiJson({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      });
      const aiText = (out.candidates?.[0]?.content?.parts ?? [])
        .map((p: any) => p.text || '')
        .join('')
        .trim();
      if (aiText.length > 80) text = aiText;
    } catch (e) {
      console.warn('Gemini WA daily brief fallback to structured template:', e);
    }
  }

  if (!text) {
    const lines: string[] = [];
    lines.push(`*☀️ בוקר טוב אביהו · דוח מטא לאתמול (${ddmm})*`);
    lines.push('━━━━━━━━━━━━━━━');
    lines.push(
      `💰 הוצאה: *₪${Math.round(ov.totals.spend).toLocaleString('he-IL')}*\n` +
        `🎯 לידים: *${ov.totals.leads}* · 💬 התכתבויות: *${ov.totals.messages}*` +
        (ov.totals.profileVisits > 0 ? ` · 👤 פרופיל: *${ov.totals.profileVisits}*` : ''),
    );
    lines.push('');

    if (active.length === 0) {
      lines.push('😴 לא נרשמה הוצאה פעילה בחשבונות המודעות אתמול.');
    } else {
      lines.push('*📊 פירוט לפי לקוח:*');
      for (const a of active.slice(0, 14)) {
        const resParts: string[] = [];
        if (a.leads > 0) resParts.push(`${a.leads} לידים`);
        if (a.messages > 0) resParts.push(`${a.messages} שיחות`);
        if (!resParts.length && a.profileVisits > 0) resParts.push(`${a.profileVisits} ביקורי פרופיל`);
        const cplStr = a.costPerResult != null ? ` · ₪${a.costPerResult.toFixed(0)} לתוצאה` : '';
        const icon = a.health === 'alert' ? '🔴' : a.health === 'winner' ? '🟢' : '🔵';
        lines.push(`${icon} *${a.name}* — ₪${Math.round(a.spend)}${resParts.length ? ` (${resParts.join(' + ')}${cplStr})` : ''}`);
      }
    }

    if (sched.includeRecommendations && ov.recommendations?.length) {
      const nums = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];
      lines.push('');
      lines.push('*🎯 המלצות פעולה להיום:*');
      (ov.recommendations as AgentRecommendation[]).slice(0, 4).forEach((r, i) => {
        lines.push(`${nums[i] || '•'} *${r.title}*\n   💡 ${r.reason}`);
      });
    }

    lines.push('');
    lines.push('👇 ענה לי כאן (למשל *"תבצע 1 ו-2"* או *"תן לי פירוט על אוספא"*) ואטפל בזה מיד עם אימות חי במטא ✅');
    text = lines.join('\n');
  }

  text = text.slice(0, 3900);

  // WhatsApp only allows free text within 24h of the person's last message. Outside that window Meta
  // drops it silently (error 131047), so open with an approved template and send the full report on reply.
  const open = await withinCustomerWindow(workspaceId, to);
  let via: 'text' | 'template' = 'text';
  if (open) await sendKapsoText(to, text);
  else {
    const tpl = env('KAPSO_REPORT_TEMPLATE') || REPORT_TEMPLATE;
    await sendTemplate(to, tpl, [`₪${Math.round(ov.totals.spend).toLocaleString('he-IL')}`, String(ov.totals.leads + ov.totals.messages)]);
    await sbAdmin().from('gd_records').upsert({ id: `wa-report-${workspaceId}-${to}`, workspace_id: workspaceId, collection: 'wa_pending', data: { text }, updated_at: new Date().toISOString() });
    via = 'template';
  }

  try {
    await sbAdmin().from('gd_records').insert({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      collection: 'wa_messages',
      data: { direction: 'out', text: via === 'text' ? text : `[תבנית ${env('KAPSO_REPORT_TEMPLATE') || REPORT_TEMPLATE}] הדוח המלא יישלח אחרי לחיצה על "שלח דוח"`, at: new Date().toISOString(), to, kind: 'meta_daily_report', via },
    });
    if (!opts.forceTest) {
      await saveMetaWaSchedule(workspaceId, { lastSentDate: today, lastSentAt: new Date().toISOString() });
    }
  } catch { /* non-fatal */ }

  return { sent: true, to, preview: text, via } as any;
}

function israelHour(d = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(d));
}

/** A report that waited behind a template: hand it over (once) when the person replies. */
export async function takePendingReport(workspaceId: string, phone: string): Promise<string | null> {
  const id = `wa-report-${workspaceId}-${phone}`;
  const { data } = await sbAdmin().from('gd_records').select('data, updated_at').eq('id', id).maybeSingle();
  if (!data) return null;
  await sbAdmin().from('gd_records').delete().eq('id', id);
  if (Date.now() - new Date(data.updated_at).getTime() > 20 * 3600e3) return null;
  return String((data.data as any)?.text || '') || null;
}

/* ================= Last-loaded snapshots (shown instantly while fresh data loads) ================= */

const snapId = (workspaceId: string, key: string) => `metasnap-${workspaceId}-${key}`.slice(0, 200);
export const overviewSnapKey = (o: { days?: number; since?: string; until?: string }) => (o.since && o.until ? `ov:${o.since}:${o.until}` : `ov:${o.days ?? 7}`);
export const accountSnapKey = (accountId: string, o: { days?: number; since?: string; until?: string }) =>
  o.since && o.until ? `acc:${accountId}:${o.since}:${o.until}` : `acc:${accountId}:${o.days ?? 14}`;

export async function saveMetaSnapshot(workspaceId: string, key: string, data: unknown) {
  try {
    await sbAdmin().from('gd_records').upsert({
      id: snapId(workspaceId, key), workspace_id: workspaceId, collection: 'meta_snapshots',
      data: { key, fetchedAt: new Date().toISOString(), payload: data }, updated_at: new Date().toISOString(),
    });
  } catch (e) { console.warn('meta snapshot save failed', key, e); }
}

export async function loadMetaSnapshot(workspaceId: string, key: string): Promise<{ fetchedAt: string; payload: any } | null> {
  const { data } = await sbAdmin().from('gd_records').select('data').eq('id', snapId(workspaceId, key)).maybeSingle();
  const snap = data?.data as any;
  const accs = snap?.payload?.accounts;
  if (Array.isArray(accs) && accs.length && accs.every((a: any) => a.error)) return null; // zeros saved from a failed load
  return snap ?? null;
}

let lastStatus: boolean | null = null;
/** Whether Meta still accepts our token. `shared/alerts.ts` turns `ok: false` into an alert (app + phone push). */
async function saveMetaStatus(workspaceId: string, ok: boolean) {
  if (lastStatus === ok) return;
  try {
    const { error } = await sbAdmin().from('gd_records').upsert({ id: `heartbeat-meta_token-${workspaceId}`, workspace_id: workspaceId, collection: 'sys_heartbeat', data: { job: 'meta_token', ok, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (!error) lastStatus = ok;
  } catch { /* only a status note */ }
}

/**
 * Load the ranges the campaigns page shows, so it opens on fresh data. Split into parts that run in separate cron
 * slots, because one Cloudflare run may send only 50 requests (it stopped finishing after the move, on 2026-11-30).
 */
export type WarmPart = 'short' | 'long' | 'accounts';
export async function warmMetaSnapshots(workspaceId: string, part: WarmPart = 'short') {
  if (!metaCampaignsReady()) return { skipped: 'not_configured' };
  const t0 = Date.now();
  let done = 0;
  if (part !== 'accounts') {
    const actionLogs = await listVerifiedActionLogs(workspaceId).catch(() => []);
    for (const days of part === 'short' ? [7, 1, 14] : [30, 3, 28]) {
      const ov: any = await campaignsOverview(workspaceId, { days, force: true });
      await saveMetaSnapshot(workspaceId, overviewSnapKey({ days }), { ...ov, actionLogs });
      done++;
    }
    return { done, ms: Date.now() - t0 };
  }
  const month = (await loadMetaSnapshot(workspaceId, overviewSnapKey({ days: 30 })))?.payload;
  const active: string[] = (month?.accounts ?? []).filter((a: any) => a.spend > 0).map((a: any) => a.accountId);
  const failed: string[] = [];
  for (const days of [14, 7]) {
    for (let i = 0; i < active.length; i += 4) {
      const now = new Date().toISOString();
      const rows = (await Promise.all(active.slice(i, i + 4).map(async (accountId) => {
        try {
          const key = accountSnapKey(accountId, { days });
          return { id: snapId(workspaceId, key), workspace_id: workspaceId, collection: 'meta_snapshots', data: { key, fetchedAt: now, payload: await campaignsAccountDetail(accountId, { days }) }, updated_at: now };
        } catch (e) { failed.push(`${accountId}:${days}`); console.error('warm account', accountId, e); return null; }
      }))).filter((r): r is NonNullable<typeof r> => !!r);
      if (rows.length) { const { error } = await sbAdmin().from('gd_records').upsert(rows); if (error) throw error; }
      done += rows.length;
    }
  }
  return { done, failed, ms: Date.now() - t0 };
}

/** Health check: is the ads token valid, and how many ad accounts does it see? */
export async function metaAdsPing() {
  const j = await graphReq('me/adaccounts', { fields: 'account_id', limit: '200' });
  return (j.data ?? []).length as number;
}
