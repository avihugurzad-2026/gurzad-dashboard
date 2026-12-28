import { HttpError } from './server.js';
import type { Run } from './integrations/buyzQueries.js';
import { addDay, type Branch, type Candidate, type Kind, type Overview, type Part, type Range, type Totals } from '../../shared/ospa.js';

// Metrics of the O-SPA dashboard: one function per figure, so a new card can't disagree with an existing one.
// Definitions: docs/ospa/DATA.md. Every query takes one confirmed supplier id and a date range.

const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const round = (v: number) => Math.round(v * 100) / 100;

type RevenueRow = { d: string; kind: Kind; method: string; total: number; cnt: number };

/** Income rows of one branch: day × kind × payment method. `from`/`to` inclusive. */
export async function revenueRows(run: Run, sid: number, from: string, to: string): Promise<RevenueRow[]> {
  const end = addDay(to, 1);
  const rows = await run('revenueRows', [sid, from, end, sid, from, end]);
  return rows.map((r) => ({
    d: String(r.d), kind: r.kind as Kind, method: r.method === 'credit_card' ? 'credit' : String(r.method),
    total: num(r.total), cnt: num(r.cnt),
  }));
}

/** VAT percent of the branch as set in Buyz; null when missing (never assumed). */
async function vatPercent(run: Run, sid: number): Promise<number | null> {
  const [r] = await run('branchInfo', [sid]);
  return r?.vat_percent == null || r.vat_percent === '' ? null : num(r.vat_percent);
}

function totals(rows: RevenueRow[], vat: number | null): Totals {
  const total = round(rows.reduce((a, r) => a + r.total, 0));
  const count = rows.reduce((a, r) => a + r.cnt, 0);
  return { total, count, average: count ? round(total / count) : null, net: vat == null ? null : round(total / (1 + vat / 100)) };
}
function addTotals(xs: Totals[]): Totals {
  const total = round(xs.reduce((a, x) => a + x.total, 0));
  const count = xs.reduce((a, x) => a + x.count, 0);
  return { total, count, average: count ? round(total / count) : null, net: xs.some((x) => x.net == null) ? null : round(xs.reduce((a, x) => a + x.net!, 0)) };
}

async function part<T>(what: string, f: () => Promise<T>): Promise<Part<T>> {
  try { return { ok: true, data: await f() }; }
  catch (e: any) {
    console.error('ospa', what, e?.code ?? '', e?.message);
    return { ok: false, error: e instanceof HttpError ? e.message : 'הנתון לא נטען מ־Buyz' };
  }
}
/** Combine branches: one missing branch makes the combined figure an error, not a silently smaller number. */
function combine<A, B>(parts: { branch: Branch; p: Part<A> }[], f: (xs: A[]) => B): Part<B> {
  const bad = parts.find((x) => !x.p.ok);
  if (bad) return { ok: false, error: `${bad.branch.name}: ${(bad.p as { error: string }).error}` };
  return { ok: true, data: f(parts.map((x) => (x.p as { data: A }).data)) };
}
const mapPart = <A, B>(p: Part<A>, f: (a: A) => B): Part<B> => (p.ok ? { ok: true, data: f(p.data) } : p);

function seriesOf(range: Range, sets: { branch: Branch; rows: RevenueRow[] }[]) {
  const days: string[] = [];
  for (let d = range.from; d <= range.to; d = addDay(d, 1)) days.push(d);
  const unit: 'day' | 'month' = days.length > 62 ? 'month' : 'day';
  const cut = (d: string) => (unit === 'month' ? d.slice(0, 7) : d);
  const points = new Map([...new Set(days.map(cut))].map((key) => [key, { key, byBranch: {} as Record<string, number>, count: 0 }]));
  for (const { branch, rows } of sets) for (const r of rows) {
    const p = points.get(cut(r.d));
    if (!p) continue;
    p.byBranch[branch.id] = round((p.byBranch[branch.id] ?? 0) + r.total);
    p.count += r.cnt;
  }
  return { unit, points: [...points.values()] };
}

export async function overview(run: Run, branches: Branch[], range: Range): Promise<Overview> {
  const loaded = await Promise.all(branches.map(async (branch) => {
    const vat = await vatPercent(run, branch.id).catch(() => null);
    const [cur, prev] = await Promise.all([
      part('revenue', () => revenueRows(run, branch.id, range.from, range.to)),
      part('revenue previous', () => revenueRows(run, branch.id, range.prevFrom, range.prevTo)),
    ]);
    return { branch, cur, curTotals: mapPart(cur, (r) => totals(r, vat)), prevTotals: mapPart(prev, (r) => totals(r, vat)) };
  }));
  const rowsPart = loaded.map((x) => ({ branch: x.branch, p: x.cur }));
  return {
    branches, range, updatedAt: new Date().toISOString(),
    revenue: combine(loaded.map((x) => ({ branch: x.branch, p: x.curTotals })), addTotals),
    previous: combine(loaded.map((x) => ({ branch: x.branch, p: x.prevTotals })), addTotals),
    series: combine(rowsPart, (sets) => seriesOf(range, sets.map((rows, i) => ({ branch: branches[i], rows })))),
    kinds: combine(rowsPart, (sets) => (['booking', 'voucher', 'product_sale'] as Kind[]).map((kind) => {
      const rows = sets.flat().filter((r) => r.kind === kind);
      return { kind, total: round(rows.reduce((a, r) => a + r.total, 0)), count: rows.reduce((a, r) => a + r.cnt, 0) };
    })),
    perBranch: loaded.map((x) => ({ branch: x.branch, cur: x.curTotals, prev: x.prevTotals })),
  };
}

export const hasError = (o: Overview) => [o.revenue, o.previous, o.series, o.kinds].some((p) => !p.ok);

/** Income of one period per branch, for checking against the Buyz portal. */
export const branchTotals = (run: Run, branches: Branch[], from: string, to: string) =>
  Promise.all(branches.map(async (branch) => ({
    branch, totals: await part('verify', async () => totals(await revenueRows(run, branch.id, from, to), await vatPercent(run, branch.id).catch(() => null))),
  })));

export async function candidates(run: Run): Promise<Candidate[]> {
  return (await run('branchCandidates')).map((r) => ({ id: num(r.id), name: String(r.name ?? ''), slug: String(r.slug ?? ''), city: String(r.city ?? ''), networkId: num(r.network_id) || null }));
}
