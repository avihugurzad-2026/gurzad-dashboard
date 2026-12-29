// Which rent payment is expected in a month, from the lease periods. Pure, so the server cron can create the rows.
import type { Row } from './agent.js';

type Period = { kind: string; start: string; end: string; rent: number; exercised?: boolean };

/**
 * Expected rent of one property for a calendar month ('YYYY-MM'), or null when nothing is due.
 * Rent is per calendar month, due on the 1st; a period that starts or ends inside the month counts by days.
 */
export function expectedRent(leases: Row[], ym: string): { amount: number; due: string } | null {
  const [y, m] = ym.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = (d: number) => `${ym}-${String(d).padStart(2, '0')}`;
  const paying = leases.flatMap((l) => ((l.periods ?? []) as Period[])
    .filter((p) => p.kind !== 'grace' && (p.kind !== 'option' || p.exercised) && p.rent > 0 && p.start && p.end)
    // Older leases keep a grace period only as `pay_start`.
    .map((p) => ({ ...p, start: l.pay_start && l.pay_start > p.start ? String(l.pay_start) : p.start })));
  let total = 0, first = 0;
  for (let d = 1; d <= days; d++) {
    const p = paying.find((x) => x.start <= day(d) && day(d) <= x.end);
    if (p) { total += p.rent / days; first ||= d; }
  }
  return first ? { amount: Math.round(total), due: day(first) } : null;
}
