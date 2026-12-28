// O-SPA dashboard (two Buyz branches): periods and response types, shared by /api/ospa and the screens.
// All figures are computed on the server (api/_lib/ospa.ts); the screens only render them.

export const PERIODS = [
  { value: 'today', label: 'היום' },
  { value: '7d', label: '7 ימים' },
  { value: 'month', label: 'החודש' },
  { value: 'last', label: 'חודש קודם' },
  { value: 'year', label: 'השנה' },
  { value: 'custom', label: 'טווח חופשי' },
] as const;
export type Period = (typeof PERIODS)[number]['value'];

export type Range = { from: string; to: string; prevFrom: string; prevTo: string; prevLabel: string };

const DAY = 864e5;
const parse = (s: string) => new Date(s + 'T00:00:00Z');
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDay = (s: string, n: number) => fmt(new Date(parse(s).getTime() + n * DAY));
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parse(s).getTime()) && fmt(parse(s)) === s;
/** The same day `n` months away; the 31st becomes the last day of a shorter month. */
function shiftMonth(s: string, n: number) {
  const [y, m, d] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return fmt(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}

export const MAX_DAYS = 400;

/** Dates of a period (inclusive) and of the equivalent earlier period it is compared with. `today` is the date in Israel. */
export function periodRange(period: Period, today: string, from = '', to = ''): Range {
  const monthStart = today.slice(0, 8) + '01';
  switch (period) {
    case 'today': return { from: today, to: today, prevFrom: addDay(today, -7), prevTo: addDay(today, -7), prevLabel: 'מול אותו יום בשבוע שעבר (יום מלא)' };
    case '7d': return { from: addDay(today, -6), to: today, prevFrom: addDay(today, -13), prevTo: addDay(today, -7), prevLabel: 'מול 7 הימים שלפני' };
    case 'month': return { from: monthStart, to: today, prevFrom: shiftMonth(monthStart, -1), prevTo: shiftMonth(today, -1), prevLabel: 'מול אותם ימים בחודש הקודם' };
    case 'last': {
      const f = shiftMonth(monthStart, -1);
      return { from: f, to: addDay(monthStart, -1), prevFrom: shiftMonth(f, -1), prevTo: addDay(f, -1), prevLabel: 'מול החודש שלפניו' };
    }
    case 'year': return { from: today.slice(0, 4) + '-01-01', to: today, prevFrom: shiftMonth(today.slice(0, 4) + '-01-01', -12), prevTo: shiftMonth(today, -12), prevLabel: 'מול אותם ימים בשנה שעברה' };
    case 'custom': {
      const days = Math.round((parse(to).getTime() - parse(from).getTime()) / DAY) + 1;
      return { from, to, prevFrom: addDay(from, -days), prevTo: addDay(from, -1), prevLabel: days === 1 ? 'מול היום שלפני' : `מול ${days} הימים שלפני` };
    }
  }
}

export type Branch = { id: number; name: string; slug: string };
export type Candidate = Branch & { city: string; networkId: number | null };

/** One card's data, or why it could not be loaded. A failed query never shows as 0. */
export type Part<T> = { ok: true; data: T } | { ok: false; error: string };

export type Totals = { total: number; count: number; average: number | null; net: number | null };
export type Kind = 'booking' | 'voucher' | 'product_sale';
export const KIND_LABEL: Record<Kind, string> = { booking: 'תורים', voucher: 'שוברים', product_sale: 'מוצרים' };

export type Overview = {
  branches: Branch[];
  range: Range;
  updatedAt: string;
  revenue: Part<Totals>;
  previous: Part<Totals>;
  /** Income by day, or by month for long ranges; byBranch is keyed by branch id. */
  series: Part<{ unit: 'day' | 'month'; points: { key: string; byBranch: Record<string, number>; count: number }[] }>;
  kinds: Part<{ kind: Kind; total: number; count: number }[]>;
  perBranch: { branch: Branch; cur: Part<Totals>; prev: Part<Totals> }[];
};

export type Setup =
  | { connected: false }
  | { connected: true; owner: boolean; branches: Branch[] | null; verified: string | null };

/** Last full month per branch, next to the figure from Buyz's own revenue API when that branch has one. */
export type Verify = { month: string; rows: { branch: Branch; totals: Part<Totals>; buyz: number | null }[] };
