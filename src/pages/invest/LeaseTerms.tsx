import { useRef, useState } from 'react';
import { CalendarPlus, FileSignature, FileText, Hourglass, Pencil, Plus, Repeat, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { Rec } from '../../data/types';
import { propertyFileUrl, store, uploadPropertyFile } from '../../data/store';
import { DEMO } from '../../lib/config';
import { api } from '../../lib/api';
import { daysUntil, longDate, money, today } from '../../lib/format';
import { Badge, Card, CardHead, Empty, Meter } from '../../ui/kit';
import { Sheet, useToast } from '../../ui/overlay';
import { isElevated } from '../../lib/security';
import { useFileDrop } from '../../ui/drop';
import './lease-terms.css';

/**
 * A lease is a list of periods. Each one has its own dates, monthly price and terms:
 *  - base: a rental period (a lease priced per year is several base periods)
 *  - option: an extension the tenant may take; it counts once exercised
 *  - grace: in the property without paying
 * The lease's start, end, opening rent and first payment date are derived from the periods, never typed twice.
 */
export type Kind = 'base' | 'option' | 'grace';
export type Period = { id: string; kind: Kind; label?: string; start: string; end: string; rent: number; notice_days?: number; exercised?: boolean; terms?: string };

const KINDS: { key: Kind; label: string; icon: typeof CalendarPlus; hint: string }[] = [
  { key: 'base', label: 'תקופת שכירות', icon: CalendarPlus, hint: 'תקופה בחוזה עם מחיר משלה' },
  { key: 'option', label: 'אופציה', icon: Repeat, hint: 'הארכה שהשוכר יכול לממש' },
  { key: 'grace', label: 'גרייס', icon: Hourglass, hint: 'בנכס בלי לשלם' },
];

const uid = () => Math.random().toString(36).slice(2, 10);
const addMonths = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 864e5);
const monthsBetween = (a: string, b: string) => Math.max(0, Math.round(daysBetween(a, addDays(b, 1)) / 30.44));
const lengthLabel = (a: string, b: string) => { const m = monthsBetween(a, b); return m >= 1 ? `${m} חודשים` : `${daysBetween(a, b) + 1} ימים`; };

/** The lease's periods. A lease saved before periods existed gets one, built from its own dates. */
export const periodsOf = (l: Rec): Period[] => {
  const ps = (l.periods as Period[] | undefined) ?? [];
  if (ps.length) return [...ps].sort((a, b) => a.start.localeCompare(b.start));
  const legacy: Period[] = [];
  if (l.start && l.end) {
    if (l.pay_start && l.pay_start > l.start) legacy.push({ id: 'g-' + l.id, kind: 'grace', start: l.start, end: addDays(l.pay_start, -1), rent: 0 });
    legacy.push({ id: 'b-' + l.id, kind: 'base', start: l.pay_start && l.pay_start > l.start ? l.pay_start : l.start, end: l.end, rent: l.monthly_rent || 0 });
  }
  return legacy;
};
const counts = (p: Period) => p.kind !== 'option' || !!p.exercised;
/** The monthly rent in force on a date. In a grace period, the rent that follows it. */
export function rentOn(l: Rec, date = today()) {
  const ps = periodsOf(l).filter(counts);
  const now = ps.find((x) => x.start <= date && date <= x.end && x.kind !== 'grace');
  if (now) return now.rent;
  const next = ps.find((x) => x.start > date && x.kind !== 'grace');
  return next?.rent ?? l.monthly_rent ?? 0;
}
const periodName = (p: Period, all: Period[]) => {
  if (p.label) return p.label;
  if (p.kind === 'grace') return 'גרייס';
  if (p.kind === 'option') { const o = all.filter((x) => x.kind === 'option'); return o.length > 1 ? `אופציה ${o.indexOf(p) + 1}` : 'אופציה'; }
  const b = all.filter((x) => x.kind === 'base');
  return b.length > 1 ? `תקופה ${b.indexOf(p) + 1}` : 'תקופת השכירות';
};

/** Lease fields that follow from its periods. */
function derive(rows: Period[], l: Record<string, any>) {
  const sorted = [...rows].sort((a, b) => a.start.localeCompare(b.start));
  const on = sorted.filter(counts);
  const firstPaid = on.find((x) => x.kind !== 'grace');
  const grace = on.filter((x) => x.kind === 'grace');
  return {
    periods: sorted,
    start: on[0]?.start ?? l.start ?? null,
    end: on.reduce<string | null>((a, x) => (!a || x.end > a ? x.end : a), null) ?? l.end ?? null,
    monthly_rent: firstPaid?.rent ?? 0,
    pay_start: grace.length && firstPaid ? firstPaid.start : null,
  };
}
/** Save the periods; the property's rent follows today's period. */
function commitPeriods(l: Rec, p: Rec, rows: Period[], toast: (m: string) => void, extra: Record<string, any> = {}) {
  if (rows.find((x) => !x.start || !x.end || x.end < x.start || !(x.rent >= 0))) { toast('יש תקופה בלי תאריכים או מחיר תקינים'); return false; }
  const patch = { ...derive(rows, l), ...extra };
  store.update('leases', l.id, patch);
  const cur = rentOn({ ...l, ...patch });
  if (cur && cur !== p.monthly_rent) store.update('properties', p.id, { monthly_rent: cur });
  return true;
}

/* ---------------- the lease card ---------------- */

/** Summary of the current lease, its signed file, and Gemini reading the file. Dates and price come from the periods card. */
export function LeaseCard({ p, cur, older, onEdit, onRenew }: { p: Rec; cur?: Rec; older: number; onEdit: () => void; onRenew: () => void }) {
  const toast = useToast();
  const [scan, setScan] = useState<{ busy: boolean; fields?: LeaseFields } | null>(null);
  const create = (extra: Record<string, any> = {}) => store.add('leases', { property_id: p.id, indexation: 'ללא', pay_method: 'העברה בנקאית', periods: [], ...extra });
  const read = async (l: Rec) => {
    if (DEMO) { toast('בדמו אין חיבור ל-Gemini'); return; }
    setScan({ busy: true });
    try {
      const r = await api<{ fields: LeaseFields }>('/api/tenant', { body: { action: 'scan-lease', lease_id: l.id } });
      setScan({ busy: false, fields: r.fields });
    } catch (e: any) { setScan(null); toast(e?.message || 'הקריאה נכשלה. נסה שוב.'); }
  };
  const ps = cur ? periodsOf(cur) : [];
  const hasDates = !!(cur?.start && cur?.end);
  const total = hasDates ? Math.max(1, daysBetween(cur!.start, cur!.end)) : 1;
  const passed = hasDates ? Math.max(0, daysBetween(cur!.start, today())) : 0;
  const graceNow = ps.find((x) => x.kind === 'grace' && x.start <= today() && today() <= x.end);
  const files = cur?.files ?? [];

  return (
    <Card className="lg-6 md-12" style={{ alignSelf: 'start' }}>
      <CardHead title="הסכם שכירות" sub={hasDates ? `${longDate(cur!.start)} – ${longDate(cur!.end)}` : undefined}>
        {cur && <button className="btn btn-soft btn-sm" onClick={onEdit}><Pencil size={14} />הצמדה ותשלום</button>}
        {cur && hasDates && <button className="btn btn-soft btn-sm" onClick={onRenew}><Plus size={14} />חוזה חדש</button>}
      </CardHead>
      {!cur ? (
        <>
          <Empty icon={FileSignature} title="אין חוזה" text="מעלים את החוזה החתום ו-Gemini ממלא את התקופות, המחירים והבטוחות. אפשר גם להוסיף תקופות ידנית." />
          <LeaseFiles p={p} onCreate={(f) => { const l = create({ files: f }); toast('החוזה נשמר'); if (!DEMO) void read(l); }} />
          <div className="row" style={{ justifyContent: 'center', marginTop: 10 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => { create(); toast('נפתח חוזה. מוסיפים תקופות בכרטיס "תקופות השכירות".'); }}><Plus size={14} />מילוי ידני</button>
          </div>
        </>
      ) : (
        <>
          {hasDates ? <>
            <div className="spread" style={{ fontSize: 13, marginBottom: 6 }}><span className="muted">{daysUntil(cur.end) >= 0 ? `נשארו ${daysUntil(cur.end)} ימים` : 'החוזה הסתיים'}</span>{daysUntil(cur.end) <= 90 && <Badge kind={daysUntil(cur.end) <= 30 ? 'neg' : 'warn'}>זמן לחדש</Badge>}</div>
            <Meter value={passed} max={total} tone="var(--tone-invest)" />
            <div className="divider" />
          </> : <p className="meta" style={{ marginTop: 0 }}>עוד אין תקופות. קוראים אותן מהחוזה, או מוסיפים בכרטיס "תקופות השכירות".</p>}
          <dl className="kv">
            {hasDates && <><dt>שכירות</dt><dd>{money(rentOn(cur))} לחודש{graceNow ? <span className="meta"> · גרייס עד {longDate(graceNow.end)}</span> : null}</dd></>}
            <dt>הצמדה</dt><dd>{cur.indexation || 'ללא'}</dd>
            <dt>אמצעי תשלום</dt><dd>{cur.pay_method || '—'}</dd>
            {cur.note && <><dt>הערות</dt><dd>{cur.note}</dd></>}
          </dl>
          <LeaseFiles l={cur} p={p} />
          {files.length > 0 && <button className="btn btn-primary btn-sm lt-scan" disabled={scan?.busy} onClick={() => void read(cur)}><Sparkles size={14} />{scan?.busy ? 'Gemini קורא את החוזה…' : 'מילוי אוטומטי מהחוזה'}</button>}
          {older > 0 && <p className="meta" style={{ marginTop: 14 }}>{older} חוזים קודמים שמורים.</p>}
        </>
      )}
      {cur && scan?.fields && <LeaseScanSheet l={cur} p={p} f={scan.fields} onClose={() => setScan(null)} />}
    </Card>
  );
}

/* ---------------- Gemini → confirm ---------------- */

type LeaseFields = {
  start?: string; end?: string; monthly_rent?: number; indexation?: string; pay_method?: string;
  periods?: { kind: Kind; start: string; end: string; rent?: number; notice_days?: number; terms?: string }[];
  guarantee?: string; tenants?: { name?: string; id_number?: string; phone?: string; email?: string }[]; notes?: string;
};
const KIND_LABEL: Record<Kind, string> = { base: 'שכירות', option: 'אופציה', grace: 'גרייס' };

function LeaseScanSheet({ l, p, f, onClose }: { l: Rec; p: Rec; f: LeaseFields; onClose: () => void }) {
  const toast = useToast();
  const existing = store.all('tenants').filter((t) => t.property_id === p.id);
  const fresh = (f.tenants ?? []).filter((t) => t.name && !existing.some((e) => e.name === t.name));
  const [take, setTake] = useState({ periods: !!f.periods?.length, guarantee: !!f.guarantee, tenants: fresh.length > 0 && existing.length === 0 });
  const rows: Period[] = (f.periods ?? []).filter((x) => x.start && x.end).map((x) => ({ id: uid(), kind: x.kind, start: x.start, end: x.end, rent: x.kind === 'grace' ? 0 : Math.round(x.rent ?? 0), ...(x.kind === 'option' ? { notice_days: x.notice_days || undefined } : {}), ...(x.terms ? { terms: x.terms } : {}) }));
  const apply = () => {
    const extra: Record<string, any> = {};
    if (f.indexation) extra.indexation = f.indexation;
    if (f.pay_method) extra.pay_method = f.pay_method;
    if (take.guarantee && f.guarantee) extra.guarantee = f.guarantee;
    if (f.notes && !l.note) extra.note = f.notes;
    if (take.periods && rows.length) { if (!commitPeriods(l, p, rows, toast, extra)) return; }
    else store.update('leases', l.id, extra);
    // ID numbers go to the tenant's protected file, never onto the tenant record (readable by the whole investments area)
    if (take.tenants) fresh.forEach((t) => {
      const rec = store.add('tenants', { property_id: p.id, name: t.name, phone: t.phone ?? '', email: t.email ?? '' });
      const id = String(t.id_number ?? '').replace(/\D/g, '');
      if (id && isElevated()) store.add('tenant_private', { tenant_id: rec.id, property_id: p.id, id_number: id });
    });
    toast('החוזה עודכן מהקובץ');
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title="מה Gemini מצא בחוזה" wide footer={<div className="sheet-foot"><span className="grow" /><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" onClick={apply}>עדכון החוזה</button></div>}><div className="sheet-body">
      <p className="meta" style={{ marginTop: 0 }}>כדאי לעבור על הנתונים לפני השמירה. אחר כך אפשר לערוך כל תקופה.</p>
      {rows.length > 0 && <section className="lt-sec">
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={take.periods} onChange={(e) => setTake({ ...take, periods: e.target.checked })} /><h4>תקופות ({rows.length})</h4></label>
        <ol className="lt-list">{rows.map((x) => (
          <li key={x.id} className={`lt-row ${x.kind}`}><div className="lt-main"><b>{KIND_LABEL[x.kind]}</b><span className="meta">{longDate(x.start)} – {longDate(x.end)}</span>{x.terms && <span className="meta">{x.terms}</span>}</div><div className="lt-side"><span className="num">{x.kind === 'grace' ? 'ללא תשלום' : money(x.rent)}</span></div></li>
        ))}</ol>
      </section>}
      <dl className="kv">
        {f.indexation && <><dt>הצמדה</dt><dd>{f.indexation}</dd></>}
        {f.pay_method && <><dt>אמצעי תשלום</dt><dd>{f.pay_method}</dd></>}
      </dl>
      {f.guarantee && <section className="lt-sec" style={{ marginTop: 12 }}>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={take.guarantee} onChange={(e) => setTake({ ...take, guarantee: e.target.checked })} /><h4>בטוחות</h4></label>
        <p style={{ margin: 0 }}>{f.guarantee}</p>
      </section>}
      {fresh.length > 0 && <section className="lt-sec">
        <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={take.tenants} onChange={(e) => setTake({ ...take, tenants: e.target.checked })} /><h4>הוספת שוכרים מהחוזה</h4></label>
        <p style={{ margin: 0 }}>{fresh.map((t) => [t.name, t.id_number].filter(Boolean).join(' · ')).join(', ')}</p>
      </section>}
      {f.notes && <p className="meta">{f.notes}</p>}
      {!rows.length && !f.guarantee && <p>לא נמצאו תקופות בקובץ. אפשר להוסיף אותן ידנית.</p>}
    </div></Sheet>
  );
}

/* ---------------- periods card ---------------- */

/** The lease's periods in their own card. One "add" button with a choice of type, and each row opens for editing. */
export function LeasePeriodsCard({ l, p }: { l: Rec; p: Rec }) {
  const [edit, setEdit] = useState<{ kind?: Kind; id?: string } | null>(null);
  const ps = periodsOf(l);
  const now = today();
  const opts = ps.filter((x) => x.kind === 'option');
  return (
    <Card className="lg-6 md-12" style={{ alignSelf: 'start' }}>
      <span id={`periods-${l.id}`} style={{ position: 'relative', top: -90 }} />
      <CardHead title="תקופות השכירות" sub={ps.length ? `${ps.length} ${ps.length === 1 ? 'תקופה' : 'תקופות'}${opts.length ? ` · ${opts.length === 1 ? 'אופציה אחת' : `${opts.length} אופציות`}` : ''}` : undefined}>
        <button className="btn btn-primary btn-sm" onClick={() => setEdit({})}><Plus size={14} />הוספת תקופה</button>
      </CardHead>
      {!ps.length ? <p className="meta" style={{ marginTop: 0 }}>מוסיפים תקופת שכירות, אופציה או גרייס. לכל תקופה מחיר ותנאים משלה.</p> : (
        <ol className="lt-list">
          {ps.map((x) => {
            const live = x.start <= now && now <= x.end && counts(x);
            const noticeBy = x.kind === 'option' && !x.exercised && x.notice_days ? addDays(x.start, -x.notice_days) : null;
            return (
              <li key={x.id} className={`lt-row ${x.kind}${live ? ' live' : ''}`}>
                <div className="lt-main">
                  <b>{periodName(x, ps)}</b>
                  <span className="meta">{longDate(x.start)} – {longDate(x.end)} · {lengthLabel(x.start, x.end)}</span>
                  {x.terms && <span className="meta">{x.terms}</span>}
                  {noticeBy && <span className="meta">הודעה על מימוש עד {longDate(noticeBy)}</span>}
                </div>
                <div className="lt-side">
                  <span className="num">{x.kind === 'grace' ? 'ללא תשלום' : money(x.rent)}</span>
                  {live ? <Badge kind="pos">עכשיו</Badge> : x.kind === 'option' ? <Badge kind={x.exercised ? 'info' : 'none'}>{x.exercised ? 'מומשה' : 'אופציה'}</Badge> : null}
                  <button className="icon-btn" aria-label={`עריכת ${periodName(x, ps)}`} onClick={() => setEdit({ id: x.id })}><Pencil size={15} /></button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {edit && <PeriodSheet l={l} p={p} kind={edit.kind} id={edit.id} onClose={() => setEdit(null)} />}
    </Card>
  );
}

/** Add or edit one period: type, dates, price and terms. A long rental period can be split into years with an annual increase. */
function PeriodSheet({ l, p, kind, id, onClose }: { l: Rec; p: Rec; kind?: Kind; id?: string; onClose: () => void }) {
  const toast = useToast();
  const all = periodsOf(l);
  const last = [...all].sort((a, b) => b.end.localeCompare(a.end))[0] as Period | undefined;
  const lastPaid = [...all].filter((x) => x.kind !== 'grace').sort((a, b) => b.end.localeCompare(a.end))[0] as Period | undefined;
  const nextStart = last ? addDays(last.end, 1) : today();
  const fresh = (k: Kind): Period => {
    if (k === 'grace') { const s = all[0]?.start ?? today(); return { id: uid(), kind: 'grace', start: s, end: addDays(s, 13), rent: 0 }; }
    return { id: uid(), kind: k, start: nextStart, end: addDays(addMonths(nextStart, 12), -1), rent: lastPaid?.rent ?? 0, ...(k === 'option' ? { notice_days: 60 } : {}) };
  };
  const [x, setX] = useState<Period>(() => all.find((r) => r.id === id) ?? fresh(kind ?? 'base'));
  const [split, setSplit] = useState({ on: false, pct: '3' });
  const set = (patch: Partial<Period>) => setX((o) => ({ ...o, ...patch }));
  const pickKind = (k: Kind) => { if (id) set({ kind: k, rent: k === 'grace' ? 0 : x.rent || lastPaid?.rent || 0 }); else setX({ ...fresh(k), label: x.label, terms: x.terms }); };
  const len = monthsBetween(x.start, x.end);
  const prev = lastPaid && lastPaid.id !== x.id ? lastPaid.rent : 0;

  const build = (): Period[] => {
    if (!split.on || x.kind === 'grace' || len < 18) return [x];
    const pct = Number(split.pct) || 0;
    const out: Period[] = [];
    let s = x.start, n = 0;
    while (s <= x.end && n < 30) {
      if (out.length && daysBetween(s, x.end) < 31) { out[out.length - 1].end = x.end; break; }   // a few leftover days belong to the last year
      const e = addDays(addMonths(s, 12), -1);
      out.push({ ...x, id: n ? uid() : x.id, label: x.label ? `${x.label} · שנה ${n + 1}` : undefined, start: s, end: e > x.end ? x.end : e, rent: Math.round(x.rent * Math.pow(1 + pct / 100, n)) });
      s = addMonths(s, 12); n++;
    }
    return out;
  };
  const save = () => {
    const mine = build();
    let rows = id ? all.flatMap((r) => (r.id === id ? mine : [r])) : [...all, ...mine];
    // Grace at the start of a period: that period's payments begin the day after it (contract from Jan 1, rent from Jan 15).
    if (x.kind === 'grace') rows = rows.map((r) => (r.id !== x.id && r.kind !== 'grace' && r.start >= x.start && r.start <= x.end && addDays(x.end, 1) <= r.end ? { ...r, start: addDays(x.end, 1) } : r));
    if (!commitPeriods(l, p, rows, toast)) return;
    toast(id ? 'התקופה עודכנה' : mine.length > 1 ? `נוספו ${mine.length} שנים` : 'התקופה נוספה');
    onClose();
  };
  const del = () => {
    const before = { periods: l.periods ?? null, start: l.start, end: l.end, monthly_rent: l.monthly_rent, pay_start: l.pay_start ?? null };
    if (!commitPeriods(l, p, all.filter((r) => r.id !== id), toast)) return;
    toast('התקופה נמחקה', () => store.update('leases', l.id, before));
    onClose();
  };
  return (
    <Sheet open onClose={onClose} title={id ? 'עריכת תקופה' : 'תקופה חדשה'}
      footer={<div className="sheet-foot">{id && <button className="btn btn-ghost" onClick={del}><Trash2 size={15} />מחיקה</button>}<span className="grow" /><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" onClick={save}>שמירה</button></div>}><div className="sheet-body">
      <section className="lt-sec">
        <h4>סוג התקופה</h4>
        <div className="lt-kinds" role="radiogroup" aria-label="סוג התקופה">
          {KINDS.map((k) => (
            <button key={k.key} type="button" role="radio" aria-checked={x.kind === k.key} className={`lt-kind${x.kind === k.key ? ' on' : ''}`} onClick={() => pickKind(k.key)}>
              <k.icon size={18} /><b>{k.label}</b><small>{k.hint}</small>
            </button>
          ))}
        </div>
        <input className="input" value={x.label ?? ''} placeholder="שם (לא חובה), למשל שנה ראשונה" onChange={(e) => set({ label: e.target.value })} aria-label="שם התקופה" />
      </section>
      <section className="lt-sec">
        <h4>מתי</h4>
        <div className="lt-grid">
          <label className="field"><span>מ־</span><input className="input" type="date" value={x.start} onChange={(e) => e.target.value && set({ start: e.target.value, end: len ? addDays(addMonths(e.target.value, len), -1) : x.end })} /></label>
          <label className="field"><span>עד</span><input className="input" type="date" value={x.end} min={x.start} onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {(x.kind === 'grace' ? [[0, 7], [0, 14], [1, 0], [2, 0]] : [[6, 0], [12, 0], [24, 0], [36, 0], [60, 0]]).map(([m, d]) => {
            const end = d ? addDays(x.start, d - 1) : addDays(addMonths(x.start, m), -1);
            const name = d ? `${d} ימים` : m === 1 ? 'חודש' : m === 2 ? 'חודשיים' : m === 12 ? 'שנה' : m === 24 ? 'שנתיים' : m === 36 ? '3 שנים' : m === 60 ? '5 שנים' : `${m} חודשים`;
            return <button key={name} className="chip" aria-pressed={x.end === end} onClick={() => set({ end })}>{name}</button>;
          })}
        </div>
        <p className="meta" style={{ margin: 0 }}>{lengthLabel(x.start, x.end)}{x.kind === 'grace' ? ` · התשלום מתחיל ב־${longDate(addDays(x.end, 1))}` : ''}</p>
      </section>
      {x.kind !== 'grace' && <section className="lt-sec">
        <h4>שכירות לחודש</h4>
        <input className="input" inputMode="numeric" value={x.rent || ''} placeholder="₪" onChange={(e) => set({ rent: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} aria-label="שכירות לחודש" />
        {prev > 0 && <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {[0, 3, 5, 10].map((pc) => { const v = Math.round(prev * (1 + pc / 100)); return <button key={pc} className="chip" aria-pressed={x.rent === v} onClick={() => set({ rent: v })}>{pc ? <bdi>+{pc}%</bdi> : 'כמו קודם'} · {money(v)}</button>; })}
        </div>}
        {!id && x.kind === 'base' && len >= 18 && <label className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input type="checkbox" checked={split.on} onChange={(e) => setSplit({ ...split, on: e.target.checked })} />חלוקה לשנים עם עלייה שנתית של
          <input className="input lt-num" inputMode="decimal" value={split.pct} onChange={(e) => setSplit({ on: true, pct: e.target.value })} aria-label="אחוז עלייה שנתית" />%
        </label>}
      </section>}
      {x.kind === 'option' && <section className="lt-sec">
        <h4>מימוש האופציה</h4>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="meta">הודעה מראש:</span>
          {[30, 60, 90].map((d) => <button key={d} className="chip" aria-pressed={x.notice_days === d} onClick={() => set({ notice_days: d })}>{d} ימים</button>)}
        </div>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!x.exercised} onChange={(e) => set({ exercised: e.target.checked })} />השוכר מימש את האופציה</label>
        <p className="meta" style={{ margin: 0 }}>אופציה שמומשה נכנסת לתקופת החוזה, וסיום החוזה זז לסוף שלה.</p>
      </section>}
      <section className="lt-sec">
        <h4>תנאים לתקופה</h4>
        <textarea className="input" rows={2} value={x.terms ?? ''} placeholder="למשל: הצמדה למדד, תשלום רבעוני, השוכר אחראי לצביעה" onChange={(e) => set({ terms: e.target.value })} aria-label="תנאים לתקופה" />
      </section>
    </div></Sheet>
  );
}

/** Indexation, payment method and notes: the only lease fields that are not periods. */
export function LeaseSettingsSheet({ l, onClose }: { l: Rec; onClose: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ indexation: l.indexation || 'ללא', pay_method: l.pay_method || 'העברה בנקאית', note: l.note ?? '' });
  const remove = () => { const undo = store.remove('leases', l.id); toast('החוזה נמחק', undo); onClose(); };
  return (
    <Sheet open onClose={onClose} title="הצמדה ותשלום"
      footer={<div className="sheet-foot"><button className="btn btn-ghost" onClick={remove}><Trash2 size={15} />מחיקת החוזה</button><span className="grow" /><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" onClick={() => { store.update('leases', l.id, v); toast('נשמר'); onClose(); }}>שמירה</button></div>}><div className="sheet-body">
      <section className="lt-sec"><h4>הצמדה</h4><div className="chips">{['ללא', 'מדד המחירים לצרכן', 'דולר'].map((o) => <button key={o} className="chip" aria-pressed={v.indexation === o} onClick={() => setV({ ...v, indexation: o })}>{o}</button>)}</div></section>
      <section className="lt-sec"><h4>אמצעי תשלום</h4><div className="chips">{['העברה בנקאית', 'הוראת קבע', 'צ׳קים', 'מזומן'].map((o) => <button key={o} className="chip" aria-pressed={v.pay_method === o} onClick={() => setV({ ...v, pay_method: o })}>{o}</button>)}</div></section>
      <section className="lt-sec"><h4>הערות</h4><textarea className="input" rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} aria-label="הערות" /></section>
    </div></Sheet>
  );
}

/** A new lease after the current one: same terms, first period starts the day after it ends. */
export function renewLease(p: Rec, cur: Rec) {
  const start = addDays(cur.end, 1);
  const rent = rentOn(cur, cur.end);
  const period: Period = { id: uid(), kind: 'base', start, end: addDays(addMonths(start, 12), -1), rent };
  return store.add('leases', { property_id: p.id, indexation: cur.indexation, pay_method: cur.pay_method, ...derive([period], {}), periods: [period] });
}

/* ---------------- signed lease files ---------------- */

type LeaseFile = { id: string; path?: string; url?: string; name: string; mime: string; added: string };
/** The signed lease file(s): click to pick, or drag files onto the box. Without a lease, the first file creates one. */
export function LeaseFiles({ l, p, onCreate }: { l?: Rec; p: Rec; onCreate?: (files: LeaseFile[]) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const files: LeaseFile[] = l?.files ?? [];
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    const out = [...files];
    try {
      for (const f of Array.from(list)) {
        const r = await uploadPropertyFile(f, p.id, 'leases', 2200);
        out.push({ id: uid(), path: r.path, url: r.url, name: f.name, mime: r.mime, added: today() });
      }
      if (l) { store.update('leases', l.id, { files: out }); toast(list.length > 1 ? `${list.length} קבצים צורפו לחוזה` : 'הקובץ צורף לחוזה'); }
      else onCreate?.(out);
    } catch { toast('ההעלאה נכשלה. נסה שוב.'); }
    setBusy(false);
  };
  const open = async (f: LeaseFile) => { const u = f.url || (f.path ? await propertyFileUrl(f.path) : ''); if (u) window.open(u, '_blank', 'noopener'); };
  const del = (id: string) => {
    if (!l) return;
    const prev = files;
    store.update('leases', l.id, { files: files.filter((x) => x.id !== id) });
    toast('הקובץ הוסר מהחוזה', () => store.update('leases', l.id, { files: prev }));
  };
  const { over, bind } = useFileDrop((fl) => void add(fl));
  return (
    <div className="lt-files">
      {files.map((f) => (
        <div key={f.id} className="lt-file">
          <button className="lt-file-open" onClick={() => void open(f)}><FileText size={16} /><span>{f.name}</span><small className="meta">{longDate(f.added)}</small></button>
          <button className="icon-btn" aria-label="הסרת הקובץ" onClick={() => del(f.id)}><X size={15} /></button>
        </div>
      ))}
      <button className={`lt-drop${over ? ' drop-over' : ''}`} {...bind} onClick={() => input.current?.click()} disabled={busy}>
        <Upload size={16} /><span>{busy ? 'מעלה…' : files.length ? 'צירוף קובץ נוסף (נספח, חתימות)' : 'החוזה החתום (PDF או סריקה): גוררים לכאן או לוחצים'}</span>
      </button>
      <input ref={input} type="file" accept="application/pdf,image/*,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

