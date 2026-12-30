import { HttpError } from '../server.js';
import type { OpsSnapshot } from '../../../shared/integrations.js';

// Named, read-only queries of dashboard_ops.php on the Buyz server. The SQL lives only there (Buyz's developer
// maintains it), so a new figure needs a new query name added to that file. Params are positional; `to` is exclusive.
// The key can read every Buyz business: never pass a supplier id that is not this connection's own business,
// a sibling in its network, or a confirmed O-SPA branch. What each query returns: docs/ospa/DATA.md §11.

export type QueryName =
  | 'suppliers'          // [] every business: id, name, slug, city, network_id, is_active. Never send this list to the browser
  | 'branchCandidates'   // []
  | 'changes'            // [sid]: one row per branch in its network (id + state columns); any difference = something moved
  | 'branchInfo'         // [sid]
  | 'revenueByMonth' | 'revenueRows' // [sid, from, to, sid, from, to]
  | 'sold' | 'treated' | 'cart' | 'hours' | 'participants' | 'leads' // [sid, from, to]
  | 'fixedExpenses'      // [sid]
  | 'percentExpenses'    // [sid, from, to], one calendar month per call
  | 'payroll'            // [sid, from, to], one calendar month per call: one row per employee, `total` = final pay
  | 'monthExpenses'      // [sid, from, to], one calendar month per call: every expense as Buyz counts it (kind, label, total)
  | 'bookings';          // [today, today, sid, from, to]
export type Run = (name: QueryName, params?: unknown[]) => Promise<any[]>;

const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const str = (v: unknown) => (v == null ? '' : String(v));
const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function windows() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jerusalem' }));
  const iso = (d: Date) => `${ym(d)}-${String(d.getDate()).padStart(2, '0')}`;
  const first = (k: number) => new Date(now.getFullYear(), now.getMonth() + k, 1);
  return {
    today: iso(now), tomorrow: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)),
    monthFrom: iso(first(0)), lastFrom: iso(first(-1)), sixFrom: iso(first(-5)), nextMonth: iso(first(1)),
  };
}

async function staffPeriod(run: Run, sid: number, from: string, toExcl: string) {
  const p = [sid, from, toExcl];
  const [sold, treated, cart, hours] = await Promise.all([run('sold', p), run('treated', p), run('cart', p), run('hours', p)]);
  // Merge by name: the sales, treatment and cart queries know the same person by different usernames. No seller: online bookings, unassigned product sales.
  const m = new Map<string, any>();
  const row = (raw: string) => { const name = raw.replace(/\s+/g, ' ').trim(); if (!m.has(name)) m.set(name, { name, sold: 0, soldCount: 0, treatments: 0, treatmentsValue: 0, products: 0, productsCount: 0, hours: 0 }); return m.get(name); };
  for (const r of treated) { const x = row(str(r.name)); x.treatments += num(r.n); x.treatmentsValue += num(r.total); }
  for (const r of cart) { const name = str(r.name) || 'ללא שיוך'; const x = row(name); x.products += num(r.total); x.productsCount += num(r.n); }
  for (const r of hours) { const x = row(str(r.name)); x.hours = Math.round((x.hours + num(r.h)) * 10) / 10; }
  for (const r of sold) { const x = row(str(r.name) || str(r.u) || 'אונליין'); x.sold += num(r.total); x.soldCount += num(r.n); }
  return [...m.values()].sort((a, b) => (b.sold + b.products) - (a.sold + a.products) || b.treatmentsValue - a.treatmentsValue);
}

/** Total pay per month. null = Buyz did not give it (no `payroll` query yet, or it failed): shown as missing, never as 0. */
async function payrollByMonth(run: Run, sid: number, months: string[], end: string, closed: string, prev?: Record<string, number | null>) {
  const out: Record<string, number | null> = {};
  let error: string | null = null;
  const read = async (m: string, k: number) => {
    if (m <= closed && prev?.[m] != null) { out[m] = prev[m]; return; }
    try {
      const rows = await run('payroll', [sid, `${m}-01`, months[k + 1] ? `${months[k + 1]}-01` : end]);
      if (rows.some((r: any) => r.total == null || !Number.isFinite(Number(r.total)))) throw new Error('payroll row without total');
      out[m] = Math.round(rows.reduce((a: number, r: any) => a + num(r.total), 0));
    } catch (e) {
      if (k === months.length - 1) error = String((e as Error).message || e).slice(0, 200);
      out[m] = prev?.[m] ?? null;
    }
  };
  // The current month first: while the query does not exist, one refused call is enough.
  const cur = months.length - 1;
  await read(months[cur], cur);
  if (out[months[cur]] == null) months.forEach((m) => { out[m] ??= prev?.[m] ?? null; });
  else await Promise.all(months.slice(0, cur).map(read));
  return { byMonth: out, error };
}

type FullMonth = { total: number; pay: number; rows?: { kind: string; label: string; total: number }[] };
/** Every expense of each month as Buyz itself lists it, pay included. {} until Buyz adds the `monthExpenses` query. */
async function fullMonths(run: Run, sid: number, months: string[], end: string, closed: string, prev?: OpsSnapshot['expenses'] | null) {
  const out: Record<string, FullMonth> = {};
  const read = async (m: string, k: number) => {
    if (m <= closed && prev?.full?.[m] != null) { out[m] = { total: prev.full[m], pay: prev.payroll?.[m] ?? 0 }; return; }
    try {
      const rows = (await run('monthExpenses', [sid, `${m}-01`, months[k + 1] ? `${months[k + 1]}-01` : end]))
        .map((r: any) => ({ kind: str(r.kind), label: str(r.label) || 'הוצאה', total: r.total == null || r.total === '' ? NaN : Number(r.total) }));
      // An empty list or a row without a number is not "no expenses": keep the older sources for that month.
      if (!rows.length || rows.some((r) => !Number.isFinite(r.total))) return;
      const add = (xs: typeof rows) => Math.round(xs.reduce((a, r) => a + r.total, 0));
      const pay = rows.filter((r) => r.kind === 'payroll');
      // Buyz's own total has staff pay and paid marketing in it: without either row the list is not full.
      if (!pay.length || !rows.some((r) => r.kind === 'marketing')) return;
      out[m] = { total: add(rows), pay: add(pay), rows };
    } catch { /* the query does not exist yet, or failed */ }
  };
  const cur = months.length - 1;
  await read(months[cur], cur);
  if (out[months[cur]]) await Promise.all(months.slice(0, cur).map(read));
  return out;
}

const bySlug = (rows: any[], slug: string) => rows.find((r) => str(r.slug).toLowerCase() === slug.trim().toLowerCase());

export async function buyzTest(run: Run, slug: string) {
  const s = bySlug(await run('suppliers'), slug);
  if (!s) throw new HttpError(424, `לא נמצא עסק עם הכינוי "${slug}" ב־Buyz`);
  return `החיבור תקין · ${s.name}`;
}

/** Everything the dashboard shows for one Buyz business: ops snapshot + discovery of sibling branches. */
export async function buyzSync(run: Run, slug: string, prev: OpsSnapshot | null = null) {
  const suppliers = await run('suppliers');
  const sup = bySlug(suppliers, slug);
  if (!sup) throw new HttpError(424, 'העסק לא נמצא ב־Buyz');
  const sid = num(sup.id), net = num(sup.network_id);
  // No network (null or 0) means no siblings, not "every business without a network".
  const network = net > 0 ? suppliers.filter((r: any) => num(r.network_id) === net && num(r.is_active) === 1) : [];
  const w = windows();
  const months = Array.from({ length: 6 }, (_, k) => { const d = new Date(w.sixFrom + 'T12:00:00'); d.setMonth(d.getMonth() + k); return ym(d); });
  // Closed months are read once a day: a later pull the same day reuses them (a refund there shows the next day).
  const last = months[months.length - 2];
  const keep = prev?.months.join() === months.join() ? prev : null;
  const kept = keep?.expenses.percentCost;
  const revRows = await run('revenueByMonth', [sid, w.sixFrom, w.nextMonth, sid, w.sixFrom, w.nextMonth]);
  const revenue: Record<string, number> = Object.fromEntries(revRows.map((r: any) => [str(r.m), num(r.total)]));
  const [full, items, parts, today, thisMonth, lastMonth, bookings, leads, percent] = await Promise.all([
    fullMonths(run, sid, months, w.nextMonth, last, keep?.expenses),
    run('fixedExpenses', [sid]),
    run('participants', [sid, w.sixFrom, w.nextMonth]),
    staffPeriod(run, sid, w.today, w.tomorrow),
    staffPeriod(run, sid, w.monthFrom, w.nextMonth),
    keep ? keep.staff.lastMonth : staffPeriod(run, sid, w.lastFrom, w.monthFrom),
    run('bookings', [w.today, w.today, sid, w.monthFrom, w.nextMonth]),
    run('leads', [sid, w.monthFrom, w.nextMonth]),
    Promise.all(months.map(async (m, k) => {
      if (kept?.[m] != null && m <= last) return null;
      const rows = await run('percentExpenses', [sid, `${m}-01`, months[k + 1] ? `${months[k + 1]}-01` : w.nextMonth]);
      return rows.filter((e: any) => num(e.is_active) === 1);
    })),
  ]);
  const missing = months.some((m) => !full[m]);
  const pay = missing ? await payrollByMonth(run, sid, months, w.nextMonth, last, keep?.expenses.payroll) : { byMonth: {} as Record<string, number | null>, error: null };
  const payroll: Record<string, number | null> = Object.fromEntries(months.map((m) => [m, full[m] ? full[m].pay : pay.byMonth[m] ?? null]));
  const participants: Record<string, number> = Object.fromEntries(parts.map((r: any) => [str(r.m), num(r.p)]));
  // Percent expenses arrive already calculated by Buyz (`cost`); fixedExpenses lists them too, so they are skipped there.
  const fixed = items.filter((e: any) => (e.is_active == null || num(e.is_active) === 1) && ['fixed_monthly', 'per_participant'].includes(str(e.calc_type)))
    .map((e: any) => ({ label: str(e.label) || 'הוצאה', calc: str(e.calc_type), amount: num(e.amount), rate: num(e.rate) }));
  const percentCost = Object.fromEntries(months.map((m, k) => [m, percent[k] ? percent[k]!.reduce((a: number, e: any) => a + num(e.cost), 0) : kept![m]]));
  const lineCost = (l: (typeof fixed)[number], month: string) => l.calc === 'per_participant' ? (l.rate || l.amount) * (participants[month] ?? 0) : l.amount;
  const byMonth = months.map((month) => {
    if (full[month]) return { month, total: full[month].total };
    const total = percentCost[month] + (payroll[month] ?? 0) + fixed.reduce((a, l) => a + lineCost(l, month), 0);
    return { month, total: Math.round(total) };
  });
  // `cost` = this month; for a percent line `amount` is the same
  const now = full[months[months.length - 1]]?.rows;
  const lines = now ? now.filter((r) => r.kind !== 'payroll').map((r) => ({ label: r.label, calc: r.kind, amount: r.total, rate: 0, cost: r.total })) : [...fixed.map((l) => ({ ...l, cost: lineCost(l, months[months.length - 1]) })), ...(percent[percent.length - 1] ?? []).map((e: any) => ({ label: str(e.label) || 'הוצאה', calc: 'percent', amount: num(e.cost), rate: num(e.rate), cost: num(e.cost) }))];
  const st = Object.fromEntries(bookings.map((r: any) => [str(r.status), { n: num(r.n), today: num(r.today), upcoming: num(r.upcoming) }]));
  return {
    ops: {
      months, revenue, expenses: { byMonth, lines, percentCost, payroll, payrollError: full[months[months.length - 1]] ? null : pay.error, full: Object.fromEntries(Object.entries(full).map(([m, x]) => [m, x.total])) },
      staff: { today, thisMonth, lastMonth },
      bookings: {
        today: (st.confirmed?.today ?? 0) + (st.completed?.today ?? 0),
        upcoming: (st.confirmed?.upcoming ?? 0) + (st.pending?.upcoming ?? 0),
        done: st.completed?.n ?? 0, cancelled: st.cancelled?.n ?? 0, noShow: st.no_show?.n ?? 0,
      },
      leads: leads.map((r: any) => ({ source: str(r.source), count: num(r.n) })),
    },
    discovery: {
      self: { id: sid, slug },
      network: network.map((r: any) => ({ id: num(r.id), name: str(r.name), slug: str(r.slug) })),
    },
  };
}
