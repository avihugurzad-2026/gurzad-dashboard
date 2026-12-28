import { handler, HttpError, israelDay, requireMember, sbAdmin } from './_lib/server.js';
import { buyzConnection } from './_lib/integrations/index.js';
import type { Run } from './_lib/integrations/buyzQueries.js';
import { branchTotals, candidates, hasError, overview } from './_lib/ospa.js';
import { isDate, MAX_DAYS, PERIODS, periodRange, type Branch, type Overview, type Period, type Setup, type Verify } from '../shared/ospa.js';

// GET  ?view=setup                                   → is the Buyz database connected, and which branches were confirmed
// GET  ?view=candidates                              → suppliers that may be the two branches (owner only)
// GET  ?view=verify                                  → last month's income per branch, next to Buyz's own figure
// GET  ?view=overview&branch=all|<id>&period=&from=&to=
// POST { action: 'branches', ids: [a, b] }           → confirm the two branches (owner only)
// POST { action: 'verified' }                        → the owner compared the figures and they match
//
// Only confirmed branch ids ever reach a query. Results (aggregates, no customer details) are cached in
// gd_integration_snapshots: 5 minutes while the period includes today, 3 hours for closed periods.

type Conn = NonNullable<Awaited<ReturnType<typeof buyzConnection>>>;
type Saved = { branches: Branch[]; verified?: string | null };
const saved = (c: Conn) => (c.config.ospa ?? null) as Saved | null;

async function withDb<T>(c: Conn, f: (run: Run) => Promise<T>): Promise<T> {
  const s = await c.session();
  try { return await f(s.run); } finally { await s.close(); }
}
async function save(c: Conn, ospa: Saved) {
  const { error } = await sbAdmin().from('gd_integration_connections').update({ config: { ...c.config, ospa } }).eq('id', c.id);
  if (error) throw error;
}

async function cached(c: Conn, kind: string, ttlMs: number, make: () => Promise<Overview>): Promise<Overview> {
  const sb = sbAdmin();
  const { data } = await sb.from('gd_integration_snapshots').select('data, fetched_at').eq('connection_id', c.id).eq('kind', kind).maybeSingle();
  if (data && Date.now() - Date.parse(data.fetched_at) < ttlMs) return data.data as Overview;
  const fresh = await make();
  if (!hasError(fresh)) {
    const { error } = await sb.from('gd_integration_snapshots').upsert({ connection_id: c.id, kind, data: fresh, fetched_at: fresh.updatedAt }, { onConflict: 'connection_id,kind' });
    if (error) console.error('ospa cache', error.message);
  }
  return fresh;
}

/** Income of a month as Buyz's own revenue API reported it, by branch slug (from the existing Buyz connections). */
async function buyzReported(workspaceId: string, month: string): Promise<Record<string, number>> {
  const { data } = await sbAdmin().from('gd_integration_connections').select('business_id, provider, config, gd_integration_snapshots(kind, data)')
    .eq('workspace_id', workspaceId).in('provider', ['buyz', 'buyzdb', 'buyzops']).eq('gd_integration_snapshots.kind', 'revenue');
  const slugOf = new Map((data ?? []).filter((x: any) => x.provider !== 'buyz').map((x: any) => [x.business_id, String(x.config?.slug || 'ospa')]));
  const out: Record<string, number> = {};
  for (const x of (data ?? []) as any[]) {
    const slug = slugOf.get(x.business_id);
    const m = x.provider === 'buyz' && x.gd_integration_snapshots?.[0]?.data?.monthly?.find((r: any) => r.month === month);
    if (slug && m) out[slug] = Number(m.total);
  }
  return out;
}

export default handler(async (req, res) => {
  const m = await requireMember(req);
  if (m.role !== 'owner' && !(m.areas ?? []).includes('business')) throw new HttpError(403, 'אין גישה לעסקים');
  const c = await buyzConnection(m.workspaceId);
  const needOwner = () => { if (m.role !== 'owner') throw new HttpError(403, 'רק בעל המערכת מגדיר את הסניפים'); };

  if (req.method === 'POST') {
    needOwner();
    if (!c) throw new HttpError(409, 'המסד של Buyz לא מחובר');
    const b = req.body ?? {};
    if (b.action === 'branches') {
      const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number))];
      if (ids.length !== 2) throw new HttpError(400, 'צריך לבחור בדיוק שני סניפים');
      const list = await withDb(c, candidates);
      const branches = ids.map((id) => list.find((x) => x.id === id)).filter((x) => !!x).map(({ id, name, slug }) => ({ id, name, slug }));
      if (branches.length !== 2) throw new HttpError(400, 'הסניף שנבחר לא ברשימה');
      await save(c, { branches, verified: null });
    } else if (b.action === 'verified') {
      const s = saved(c);
      if (!s) throw new HttpError(409, 'קודם מאשרים את הסניפים');
      await save(c, { ...s, verified: new Date().toISOString() });
    } else throw new HttpError(400, 'פעולה לא מוכרת');
    res.json({ ok: true });
    return;
  }

  const view = String(req.query.view || 'setup');
  if (view === 'setup') {
    const s = c && saved(c);
    const out: Setup = c ? { connected: true, owner: m.role === 'owner', branches: s?.branches ?? null, verified: s?.verified ?? null } : { connected: false };
    res.json(out);
    return;
  }
  if (!c) throw new HttpError(409, 'המסד של Buyz לא מחובר');
  if (view === 'candidates') { needOwner(); res.json({ candidates: await withDb(c, candidates) }); return; }

  const allowed = saved(c)?.branches;
  if (!allowed?.length) throw new HttpError(409, 'קודם מאשרים את הסניפים');
  const today = israelDay();

  if (view === 'verify') {
    const r = periodRange('last', today);
    const month = r.from.slice(0, 7);
    const [rows, reported] = await Promise.all([withDb(c, (run) => branchTotals(run, allowed, r.from, r.to)), buyzReported(m.workspaceId, month)]);
    const out: Verify = { month, rows: rows.map((x) => ({ ...x, buyz: reported[x.branch.slug] ?? null })) };
    res.json(out);
    return;
  }

  if (view !== 'overview') throw new HttpError(400, 'מסך לא מוכר');
  const branch = String(req.query.branch || 'all');
  const branches = branch === 'all' ? allowed : allowed.filter((x) => String(x.id) === branch);
  if (!branches.length) throw new HttpError(403, 'הסניף הזה לא מורשה');
  const period = String(req.query.period || 'month') as Period;
  if (!PERIODS.some((p) => p.value === period)) throw new HttpError(400, 'תקופה לא מוכרת');
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (period === 'custom') {
    if (!isDate(from) || !isDate(to) || from > to || from < '2015-01-01' || to > today) throw new HttpError(400, 'טווח התאריכים לא תקין');
    if ((Date.parse(to) - Date.parse(from)) / 864e5 >= MAX_DAYS) throw new HttpError(400, `אפשר לבחור עד ${MAX_DAYS} ימים`);
  }
  const range = periodRange(period, today, from, to);
  const ttl = range.to >= today ? 5 * 60e3 : 3 * 3600e3;
  const key = `ospa:overview:${branches.map((x) => x.id).join('+')}:${period}:${range.from}:${range.to}`;
  res.json(await cached(c, key, ttl, () => withDb(c, (run) => overview(run, branches, range))));
});
