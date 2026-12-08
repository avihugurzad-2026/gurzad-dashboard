import { useRef, useState } from 'react';
import { CalendarClock, FileText, Plus, Trash2, Upload, X } from 'lucide-react';
import type { Rec } from '../../data/types';
import { propertyFileUrl, store, uploadPropertyFile } from '../../data/store';
import { longDate, money, today } from '../../lib/format';
import { Badge } from '../../ui/kit';
import { Sheet, useToast } from '../../ui/overlay';
import { useFileDrop } from '../../ui/drop';
import './lease-terms.css';

/** A lease is split into periods: the base term (often priced per year) and option periods the tenant may take. */
export type Period = { id: string; kind: 'base' | 'option'; label?: string; start: string; end: string; rent: number; notice_days?: number; exercised?: boolean };

const uid = () => Math.random().toString(36).slice(2, 10);
const addMonths = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 864e5);
const monthsBetween = (a: string, b: string) => Math.max(1, Math.round(daysBetween(a, addDays(b, 1)) / 30.44));

export const periodsOf = (l: Rec): Period[] => [...((l.periods as Period[]) ?? [])].sort((a, b) => a.start.localeCompare(b.start));
/** The rent in force on a date: the period that covers it, else the lease's base rent. */
export function rentOn(l: Rec, date = today()) {
  const p = periodsOf(l).find((x) => x.start <= date && date <= x.end && (x.kind === 'base' || x.exercised));
  return p?.rent ?? l.monthly_rent ?? 0;
}
const periodName = (p: Period, i: number, all: Period[]) => p.label || (p.kind === 'option'
  ? `אופציה ${all.filter((x) => x.kind === 'option').indexOf(p) + 1}`
  : all.filter((x) => x.kind === 'base').length > 1 ? `שנה ${all.filter((x) => x.kind === 'base').indexOf(p) + 1}` : 'תקופת החוזה') + (i < 0 ? '' : '');

/** Read-only view inside the lease card: grace, periods with their prices, option notice dates. */
export function LeaseTermsView({ l, onEdit }: { l: Rec; onEdit: () => void }) {
  const ps = periodsOf(l);
  const now = today();
  const grace = l.pay_start && l.pay_start > l.start ? daysBetween(l.start, l.pay_start) : 0;
  return (
    <div className="lt">
      {grace > 0 && <div className="lt-grace"><CalendarClock size={15} /><span>תחילת תשלום: <b>{longDate(l.pay_start)}</b> · גרייס של {grace} ימים מתחילת החוזה</span></div>}
      {ps.length > 0 && <ol className="lt-list">
        {ps.map((p, i) => {
          const live = p.start <= now && now <= p.end && (p.kind === 'base' || p.exercised);
          const noticeBy = p.kind === 'option' && !p.exercised && p.notice_days ? addDays(p.start, -p.notice_days) : null;
          return (
            <li key={p.id} className={`lt-row ${p.kind}${live ? ' live' : ''}`}>
              <div className="lt-main"><b>{periodName(p, i, ps)}</b><span className="meta">{longDate(p.start)} – {longDate(p.end)}</span>
                {noticeBy && <span className="meta">הודעה על מימוש עד {longDate(noticeBy)}</span>}</div>
              <div className="lt-side"><span className="num">{money(p.rent)}</span>
                {live ? <Badge kind="pos">עכשיו</Badge> : p.kind === 'option' ? <Badge kind={p.exercised ? 'info' : 'none'}>{p.exercised ? 'מומשה' : 'אופציה'}</Badge> : null}</div>
            </li>
          );
        })}
      </ol>}
      <button className="btn btn-soft btn-sm" onClick={onEdit}><CalendarClock size={14} />{ps.length ? 'עריכת תקופות ומחירים' : 'תקופות, מחיר לשנה, אופציה וגרייס'}</button>
    </div>
  );
}

/** Editor: yearly split with an annual increase, option periods, per-period price, grace (first payment date). */
export function LeaseTermsSheet({ l, p, open, onClose }: { l: Rec; p: Rec; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Period[]>(() => periodsOf(l).length ? periodsOf(l) : [{ id: uid(), kind: 'base', start: l.start, end: l.end, rent: l.monthly_rent || 0 }]);
  const [payStart, setPayStart] = useState<string>(l.pay_start ?? '');
  const [inc, setInc] = useState('0');
  const [optMonths, setOptMonths] = useState(12);
  const [optMode, setOptMode] = useState<'same' | 'pct' | 'fixed'>('pct');
  const [optVal, setOptVal] = useState('3');
  const set = (id: string, patch: Partial<Period>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const sorted = [...rows].sort((a, b) => a.start.localeCompare(b.start));
  const base = sorted.filter((x) => x.kind === 'base');
  const lastEnd = sorted.length ? sorted[sorted.length - 1].end : l.end;
  const lastRent = sorted.length ? sorted[sorted.length - 1].rent : l.monthly_rent || 0;

  const splitYears = () => {
    const first = base[0]?.rent ?? l.monthly_rent ?? 0;
    const pct = Number(inc) || 0;
    const out: Period[] = [];
    let s = l.start, n = 0;
    while (s <= l.end && n < 20) {
      if (out.length && daysBetween(s, l.end) < 31) { out[out.length - 1].end = l.end; break; } // a few leftover days belong to the last year
      const e = addDays(addMonths(s, 12), -1);
      out.push({ id: uid(), kind: 'base', start: s, end: e > l.end ? l.end : e, rent: Math.round(first * Math.pow(1 + pct / 100, n)) });
      s = addMonths(s, 12); n++;
    }
    setRows([...out, ...rows.filter((x) => x.kind === 'option')]);
  };
  const oneTerm = () => setRows([{ id: uid(), kind: 'base', start: l.start, end: l.end, rent: base[0]?.rent ?? l.monthly_rent ?? 0 }, ...rows.filter((x) => x.kind === 'option')]);
  const addOption = () => {
    const start = addDays(lastEnd, 1);
    const v = Number(optVal) || 0;
    const rent = optMode === 'same' ? lastRent : optMode === 'pct' ? Math.round(lastRent * (1 + v / 100)) : v;
    setRows([...rows, { id: uid(), kind: 'option', start, end: addDays(addMonths(start, optMonths), -1), rent, notice_days: 60 }]);
  };
  const save = () => {
    const bad = sorted.find((x) => !x.start || !x.end || x.end < x.start || !(x.rent >= 0));
    if (bad) { toast('יש תקופה בלי תאריכים או מחיר תקינים'); return; }
    const end = sorted.filter((x) => x.kind === 'base' || x.exercised).reduce((a, x) => (x.end > a ? x.end : a), l.end);
    const patch: Record<string, any> = { periods: sorted, pay_start: payStart || null, end };
    store.update('leases', l.id, patch);
    const cur = rentOn({ ...l, ...patch });
    if (cur && cur !== p.monthly_rent) store.update('properties', p.id, { monthly_rent: cur });
    toast('תקופות החוזה נשמרו');
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title="תקופות ומחירים" wide footer={<><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" onClick={save}>שמירה</button></>}>
      <section className="lt-sec">
        <h4>גרייס: מתי מתחילים לשלם</h4>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input className="input" type="date" value={payStart} min={l.start} onChange={(e) => setPayStart(e.target.value)} style={{ maxWidth: 200 }} aria-label="תאריך תחילת תשלום" />
          {[0, 7, 14, 30].map((d) => <button key={d} className="chip" aria-pressed={d === 0 ? !payStart : payStart === addDays(l.start, d)} onClick={() => setPayStart(d ? addDays(l.start, d) : '')}>{d ? `${d} ימים` : 'בלי גרייס'}</button>)}
        </div>
        <p className="meta">החוזה מתחיל ב־{longDate(l.start)}.{payStart && payStart > l.start ? ` התשלום הראשון ב־${longDate(payStart)}.` : ''}</p>
      </section>

      <section className="lt-sec">
        <h4>מחיר לפי תקופה</h4>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="chip" onClick={oneTerm}>מחיר אחד לכל החוזה</button>
          <span className="row" style={{ gap: 6, alignItems: 'center' }}>
            <button className="chip" onClick={splitYears}>פריסה לשנים</button>
            <span className="meta">עלייה שנתית</span>
            <input className="input lt-num" inputMode="decimal" value={inc} onChange={(e) => setInc(e.target.value)} aria-label="אחוז עלייה שנתית" /><span className="meta">%</span>
          </span>
        </div>
      </section>

      <ol className="lt-edit">
        {sorted.map((x, i) => (
          <li key={x.id} className={`lt-erow ${x.kind}`}>
            <div className="lt-ehead">
              <input className="input lt-label" value={x.label ?? ''} placeholder={periodName(x, i, sorted)} onChange={(e) => set(x.id, { label: e.target.value })} aria-label="שם התקופה" />
              <span className="chips">
                <button className="chip" aria-pressed={x.kind === 'base'} onClick={() => set(x.id, { kind: 'base' })}>חוזה</button>
                <button className="chip" aria-pressed={x.kind === 'option'} onClick={() => set(x.id, { kind: 'option' })}>אופציה</button>
              </span>
              <button className="icon-btn" aria-label="מחיקת תקופה" onClick={() => setRows(rows.filter((r) => r.id !== x.id))}><Trash2 size={15} /></button>
            </div>
            <div className="lt-grid">
              <label className="field"><span>מ־</span><input className="input" type="date" value={x.start} onChange={(e) => set(x.id, { start: e.target.value })} /></label>
              <label className="field"><span>עד</span><input className="input" type="date" value={x.end} onChange={(e) => set(x.id, { end: e.target.value })} /></label>
              <label className="field"><span>שכירות לחודש (₪)</span><input className="input" inputMode="numeric" value={x.rent || ''} onChange={(e) => set(x.id, { rent: Number(e.target.value.replace(/[^\d.]/g, '')) || 0 })} /></label>
              {x.kind === 'option' && <label className="field"><span>הודעה על מימוש (ימים לפני)</span><input className="input" inputMode="numeric" value={x.notice_days ?? ''} onChange={(e) => set(x.id, { notice_days: Number(e.target.value) || 0 })} /></label>}
            </div>
            <div className="row meta" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span>{monthsBetween(x.start, x.end)} חודשים</span>
              {x.kind === 'option' && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!x.exercised} onChange={(e) => set(x.id, { exercised: e.target.checked })} />השוכר מימש את האופציה</label>}
            </div>
          </li>
        ))}
      </ol>

      <section className="lt-sec lt-add">
        <h4>הוספת תקופת אופציה</h4>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {[6, 12, 24, 36].map((m) => <button key={m} className="chip" aria-pressed={optMonths === m} onClick={() => setOptMonths(m)}>{m === 12 ? 'שנה' : m === 24 ? 'שנתיים' : m === 36 ? '3 שנים' : `${m} חודשים`}</button>)}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="chip" aria-pressed={optMode === 'same'} onClick={() => setOptMode('same')}>אותו מחיר</button>
          <button className="chip" aria-pressed={optMode === 'pct'} onClick={() => setOptMode('pct')}>עלייה ב־%</button>
          <button className="chip" aria-pressed={optMode === 'fixed'} onClick={() => setOptMode('fixed')}>מחיר קבוע</button>
          {optMode !== 'same' && <input className="input lt-num" inputMode="decimal" value={optVal} onChange={(e) => setOptVal(e.target.value)} aria-label={optMode === 'pct' ? 'אחוז' : 'מחיר'} />}
        </div>
        <button className="btn btn-soft btn-sm" onClick={addOption}><Plus size={14} />הוספת אופציה מ־{longDate(addDays(lastEnd, 1))}</button>
      </section>
    </Sheet>
  );
}

/** The signed lease file(s): click to pick, or drag files onto the box. */
export function LeaseFiles({ l, p }: { l: Rec; p: Rec }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const files: { id: string; path?: string; url?: string; name: string; mime: string; added: string }[] = l.files ?? [];
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    const out = [...files];
    try {
      for (const f of Array.from(list)) {
        const r = await uploadPropertyFile(f, p.id, 'leases', 2200);
        out.push({ id: uid(), path: r.path, url: r.url, name: f.name, mime: r.mime, added: today() });
      }
      store.update('leases', l.id, { files: out });
      toast(list.length > 1 ? `${list.length} קבצים צורפו לחוזה` : 'הקובץ צורף לחוזה');
    } catch { toast('ההעלאה נכשלה. נסה שוב.'); }
    setBusy(false);
  };
  const open = async (f: (typeof files)[number]) => { const u = f.url || (f.path ? await propertyFileUrl(f.path) : ''); if (u) window.open(u, '_blank', 'noopener'); };
  const del = (id: string) => {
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
        <Upload size={16} /><span>{busy ? 'מעלה…' : files.length ? 'צירוף קובץ נוסף (נספח, חתימות)' : 'קובץ ההסכם החתום: גוררים לכאן או לוחצים'}</span>
      </button>
      <input ref={input} type="file" accept="application/pdf,image/*,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
    </div>
  );
}
