import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CircleAlert, Database, Receipt, RefreshCw, ShieldCheck, Sigma, Store, TrendingUp } from 'lucide-react';
import { api } from '../../lib/api';
import { money as appMoney, monthLong, monthName, number, percent, today } from '../../lib/format';
import { usePrefs } from '../../lib/prefs';
import { Badge, Card, CardHead, Delta, Empty, Kpi, Meter, PageHead, PillTabs, Stagger } from '../../ui/kit';
import { KIND_LABEL, PERIODS, addDay, type Branch, type Candidate, type Overview, type Part, type Period, type Setup, type Totals, type Verify } from '../../../shared/ospa';

// Dashboard of the two O-SPA branches. The server (/api/ospa) computes every figure; this file only shows them.

const TONE = 'var(--tone-business)';
/** ₪12,345, kept in one piece inside Hebrew text; follows the app's "hide amounts" switch. */
const money = (v: number | null | undefined) => (v == null || appMoney(v).includes('•') ? appMoney(v) : `\u2066${v < 0 ? '-' : ''}₪${Math.abs(Math.round(v)).toLocaleString('en-US')}\u2069`);
const dmy = (d: string) => d.split('-').reverse().join('/');
const span = (from: string, to: string) => (from === to ? dmy(from) : `${dmy(from)} – ${dmy(to)}`);
const change = (cur: Part<Totals>, prev: Part<Totals>, pick: (t: Totals) => number | null) => {
  if (!cur.ok || !prev.ok) return null;
  const a = pick(cur.data), b = pick(prev.data);
  return a != null && b ? (a - b) / b : null;
};
/** Colour follows the branch, also when only one is selected. */
const branchColor = (all: Branch[], id: number) => (all.findIndex((b) => b.id === id) === 1 ? 'var(--branch-2)' : 'var(--branch-1)');

export function OspaPage() {
  usePrefs(); // re-render when amounts are hidden or shown
  const [setup, setSetup] = useState<Setup | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    setErr('');
    api<Setup>('/api/ospa?view=setup').then((s) => setSetup(s?.connected ? s : { connected: false })).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  let body: ReactNode;
  if (err) body = <Stagger><Card className="lg-12"><Failed text={err} retry={load} /></Card></Stagger>;
  else if (!setup) body = <Loading />;
  else if (!setup.connected) body = (
    <Stagger><Card className="lg-12"><Empty icon={Database} title="Buyz עוד לא מחובר"
      text="מחברים פעם אחת בהגדרות ← חיבורי המערכות ← ״Buyz · נתוני תפעול״. המפתח נשמר מוצפן בשרת ולא מוצג שוב."
      action={<Link className="btn btn-primary" to="/settings">להגדרות</Link>} /></Card></Stagger>
  );
  else if (!setup.branches) body = setup.owner ? <PickBranches onDone={load} /> : <Stagger><Card className="lg-12"><Empty icon={Store} title="הסניפים עוד לא אושרו" text="בעל המערכת צריך לאשר את שני הסניפים." /></Card></Stagger>;
  else body = <Dashboard branches={setup.branches} owner={setup.owner} verified={setup.verified} onChange={load} />;

  return (
    <div className="ospa">
      <PageHead tag="ניהול עסקים" tone={TONE} title="O-SPA" sub="הסניפים יחד, ישירות מ־Buyz" />
      {body}
    </div>
  );
}

/* ================= Setup: confirm the two branches ================= */
function PickBranches({ onDone }: { onDone: () => void }) {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    setErr('');
    api<{ candidates: Candidate[] }>('/api/ospa?view=candidates').then((r) => { setList(r.candidates); if (r.candidates.length === 2) setIds(r.candidates.map((c) => c.id)); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  async function confirm() {
    setBusy(true); setErr('');
    try { await api('/api/ospa', { body: { action: 'branches', ids } }); onDone(); } catch (e: any) { setErr(e.message); setBusy(false); }
  }
  return (
    <Stagger>
      <Card className="lg-8 md-12">
        <CardHead title="אלה שני הסניפים שלך?" sub="הדשבורד יקרא נתונים רק מהסניפים שתאשר כאן" />
        {!list && !err && <p className="meta" aria-busy>מחפש את הסניפים ב־Buyz…</p>}
        {list?.length === 0 && <p>לא נמצאו סניפים של O-SPA ב־Buyz.</p>}
        <div className="list inset">
          {list?.map((c) => {
            const on = ids.includes(c.id);
            return (
              <label key={c.id} className="li clickable">
                <input type="checkbox" checked={on} onChange={() => setIds((x) => (on ? x.filter((i) => i !== c.id) : [...x, c.id]))} />
                <span className="li-main"><span className="li-title" style={{ display: 'block' }}><bdi dir="rtl">{c.name}</bdi></span>
                  <span className="li-meta">{c.city || 'בלי עיר'} · <bdi>{c.slug || 'בלי כינוי'}</bdi> · מספר {c.id}</span></span>
              </label>
            );
          })}
        </div>
        {err && <Failed text={err} retry={load} />}
        {!!list?.length && (
          <div className="row wrap" style={{ marginTop: 16 }}>
            <button className="btn btn-primary" disabled={busy || ids.length !== 2} onClick={confirm}>{busy ? 'שומר…' : 'אישור הסניפים'}</button>
            {ids.length !== 2 && <span className="meta">צריך לבחור בדיוק שניים</span>}
          </div>
        )}
      </Card>
    </Stagger>
  );
}

/* ================= Check the figures against Buyz ================= */
function VerifyCard({ all, owner, onDone }: { all: Branch[]; owner: boolean; onDone: () => void }) {
  const [v, setV] = useState<Verify | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api<Verify>('/api/ospa?view=verify').then(setV).catch((e) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  const act = (body: unknown) => api('/api/ospa', { body }).then(onDone).catch((e) => setErr(e.message));
  return (
    <Card className="lg-12 soft">
      <CardHead title="המספרים עוד לא אומתו מול Buyz" sub={v ? `הכנסות ${monthLong(v.month)}, כולל מע״מ. השווה למסך ״הכנסות״ בפורטל של Buyz.` : 'טוען את החודש הקודם…'} />
      {err && <Failed text={err} retry={load} />}
      {v && (
        <div className="list inset">
          {v.rows.map((r) => {
            const diff = r.totals.ok && r.buyz != null ? r.totals.data.total - r.buyz : null;
            return (
              <div key={r.branch.id} className="li wrap">
                <i className="dot-key" style={{ background: branchColor(all, r.branch.id) }} />
                <span className="li-main"><span className="li-title" style={{ display: 'block' }}><bdi dir="rtl">{r.branch.name}</bdi></span>
                  <span className="li-meta">{r.totals.ok ? `${number(r.totals.data.count)} עסקאות` : r.totals.error}{r.buyz != null && <> · לפי Buyz {money(r.buyz)}</>}</span></span>
                {diff != null && (Math.abs(diff) < 1 ? <Badge kind="pos">תואם</Badge> : <Badge kind="warn">פער {money(diff)}</Badge>)}
                <span className="li-amount">{r.totals.ok ? money(r.totals.data.total) : 'שגיאה'}</span>
              </div>
            );
          })}
        </div>
      )}
      {v && owner && (
        <div className="row wrap" style={{ marginTop: 14 }}>
          <button className="btn btn-primary btn-sm" disabled={v.rows.some((r) => !r.totals.ok)} onClick={() => act({ action: 'verified' })}><ShieldCheck size={15} />השוויתי, המספרים תואמים</button>
          <span className="meta">יש פער? לא לאשר. קודם מבררים מאיפה הוא מגיע.</span>
        </div>
      )}
    </Card>
  );
}

/* ================= Dashboard ================= */
function Dashboard({ branches, owner, verified, onChange }: { branches: Branch[]; owner: boolean; verified: string | null; onChange: () => void }) {
  const [q, setQ] = useSearchParams();
  const now = today();
  const branch = branches.some((b) => String(b.id) === q.get('branch')) ? q.get('branch')! : 'all';
  const period = (PERIODS.some((p) => p.value === q.get('period')) ? q.get('period') : 'month') as Period;
  const from = q.get('from') || addDay(now, -29), to = q.get('to') || now;
  const set = (patch: Record<string, string>) => setQ((old) => { const n = new URLSearchParams(old); Object.entries(patch).forEach(([k, v]) => n.set(k, v)); return n; }, { replace: true });

  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);
  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    setBusy(true); setErr('');
    const p = new URLSearchParams({ view: 'overview', branch, period, ...(period === 'custom' ? { from, to } : {}) });
    api<Overview>('/api/ospa?' + p).then((d) => { if (id === seq.current) setData(d); })
      .catch((e) => { if (id === seq.current) { setErr(e.message); setData(null); } }) // never leave another period's figures on screen
      .finally(() => { if (id === seq.current) setBusy(false); });
  }, [branch, period, from, to]);
  useEffect(load, [load]);
  // Open screen: refresh every 15 minutes, the same pace at which the server may ask Buyz.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15 * 60e3);
    return () => clearInterval(t);
  }, [load]);

  return (
    <>
      <div className="ospa-filters">
        <PillTabs id="ospa-branch" value={branch} onChange={(v) => set({ branch: v })}
          items={[{ value: 'all', label: 'שניהם יחד' }, ...branches.map((b) => ({ value: String(b.id), label: b.name }))]} />
        <div className="chips" role="group" aria-label="תקופה">
          {PERIODS.map((p) => <button key={p.value} className="chip" aria-pressed={period === p.value} onClick={() => set(p.value === 'custom' ? { period: p.value, from, to } : { period: p.value })}>{p.label}</button>)}
        </div>
        {period === 'custom' && (
          <div className="row wrap">
            <label className="field"><span>מתאריך</span><input className="input" type="date" value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} /></label>
            <label className="field"><span>עד תאריך</span><input className="input" type="date" value={to} min={from} max={now} onChange={(e) => e.target.value && set({ to: e.target.value })} /></label>
          </div>
        )}
      </div>
      {!verified && <Stagger><VerifyCard all={branches} owner={owner} onDone={onChange} /></Stagger>}
      {!verified && <div style={{ height: 16 }} />}
      {err ? <Stagger><Card className="lg-12"><Failed text={err} retry={load} /></Card></Stagger>
        : !data ? <Loading />
        : <div aria-busy={busy} style={{ opacity: busy ? 0.55 : 1, transition: 'opacity 140ms ease' }}><OverviewCards d={data} all={branches} retry={load} /></div>}
    </>
  );
}

function OverviewCards({ d, all, retry }: { d: Overview; all: Branch[]; retry: () => void }) {
  const range = span(d.range.from, d.range.to);
  const r = d.revenue;
  const none = r.ok && r.data.count === 0;
  const val = (f: (t: Totals) => string) => (r.ok ? (none ? 'אין נתונים' : f(r.data)) : 'לא נטען');
  const kindsTotal = d.kinds.ok ? d.kinds.data.reduce((a, k) => a + k.total, 0) : 0;
  const maxBranch = Math.max(1, ...d.perBranch.map((b) => (b.cur.ok ? b.cur.data.total : 0)));
  return (
    <Stagger>
      <Card className="lg-6 md-12">
        <Kpi label="הכנסות" icon={TrendingUp} tone={TONE} value={val((t) => money(t.total))} delta={change(r, d.previous, (t) => t.total)} foot={d.range.prevLabel} />
        <p className="meta" style={{ marginTop: 8 }}>
          {r.ok ? <>כולל מע״מ{r.data.net != null && !none && <> · לפני מע״מ {money(r.data.net)}</>}{d.previous.ok ? d.previous.data.count > 0 && <> · בתקופה המקבילה {money(d.previous.data.total)}</> : ' · התקופה המקבילה לא נטענה'}</> : r.error}
        </p>
        <p className="meta">{range} · לפי מועד הפקת המסמך</p>
      </Card>
      <Card className="lg-3 md-6 sm-6"><Kpi label="עסקאות" icon={Receipt} tone={TONE} value={val((t) => number(t.count))} delta={change(r, d.previous, (t) => t.count)} foot="מסמכים ותשלומים" /></Card>
      <Card className="lg-3 md-6 sm-6"><Kpi label="ממוצע לעסקה" icon={Sigma} tone={TONE} value={val((t) => money(t.average))} delta={change(r, d.previous, (t) => t.average)} foot="כולל מע״מ" /></Card>

      <Card className="lg-8 md-12">
        <CardHead title={d.series.ok && d.series.data.unit === 'month' ? 'הכנסות לפי חודש' : 'הכנסות לפי יום'} sub={`${range} · כולל מע״מ`} />
        {!d.series.ok ? <Failed text={d.series.error} retry={retry} />
          : none ? <Empty icon={TrendingUp} title="אין הכנסות בתקופה הזו" />
          : <SeriesChart branches={d.branches} all={all} points={d.series.data.points} unit={d.series.data.unit} />}
      </Card>

      <Card className="lg-4 md-12">
        <CardHead title="ממה מגיעות ההכנסות" sub="לפי סוג המכירה" />
        {!d.kinds.ok ? <Failed text={d.kinds.error} retry={retry} /> : none ? <Empty icon={Receipt} title="אין הכנסות בתקופה הזו" /> : (
          <div className="stack">
            {d.kinds.data.map((k) => (
              <div key={k.kind}>
                <div className="spread" style={{ marginBottom: 6 }}>
                  <span>{KIND_LABEL[k.kind]}<span className="meta"> · {number(k.count)} עסקאות · {percent(kindsTotal ? k.total / kindsTotal : 0)}</span></span>
                  <span className="li-amount">{money(k.total)}</span>
                </div>
                <Meter small value={k.total} max={kindsTotal} tone={TONE} label={KIND_LABEL[k.kind]} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {d.perBranch.length > 1 && (
        <Card className="lg-12">
          <CardHead title="הסניפים זה מול זה" sub={`${range} · כולל מע״מ`} />
          <div className="stack">
            {d.perBranch.map((b) => (
              <div key={b.branch.id}>
                <div className="spread wrap" style={{ marginBottom: 6 }}>
                  <span className="row" style={{ gap: 8 }}><i className="dot-key" style={{ background: branchColor(all, b.branch.id) }} /><bdi dir="rtl">{b.branch.name}</bdi></span>
                  <span className="row" style={{ gap: 8 }}><Delta value={change(b.cur, b.prev, (t) => t.total)} /><span className="li-amount">{!b.cur.ok ? 'לא נטען' : b.cur.data.count ? money(b.cur.data.total) : 'אין נתונים'}</span></span>
                </div>
                {b.cur.ok && <Meter small value={b.cur.data.total} max={maxBranch} tone={branchColor(all, b.branch.id)} label={b.branch.name} />}
                <p className="meta" style={{ marginTop: 4 }}>{b.cur.ok ? `${number(b.cur.data.count)} עסקאות${b.cur.data.average != null ? ` · ממוצע ${money(b.cur.data.average)}` : ''}` : b.cur.error}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
      <p className="meta lg-12" style={{ paddingInline: 4 }}>עודכן {new Date(d.updatedAt).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })}. החזר מקטין את החודש של המכירה המקורית, ולכן גם חודש שנסגר יכול להשתנות.</p>
    </Stagger>
  );
}

/* ================= Chart: stacked bars, one colour per branch ================= */
type Point = { key: string; byBranch: Record<string, number>; count: number };
function SeriesChart({ points, branches, all, unit }: { points: Point[]; branches: Branch[]; all: Branch[]; unit: 'day' | 'month' }) {
  const [hover, setHover] = useState<number | null>(null);
  const label = (k: string) => (unit === 'month' ? monthLong(k) : dmy(k));
  const tick = (k: string) => (unit === 'month' ? monthName(k) : `${k.slice(8)}/${k.slice(5, 7)}`);
  const sum = (p: Point) => branches.reduce((a, b) => a + (p.byBranch[b.id] ?? 0), 0);
  const max = Math.max(1, ...points.map(sum));
  const every = Math.ceil(points.length / 7);
  const cur = points[hover ?? points.length - 1];
  return (
    <div>
      <div className="spread wrap" style={{ marginBottom: 10 }}>
        <div className="legend">{branches.length > 1 && branches.map((b) => <span key={b.id}><i style={{ background: branchColor(all, b.id) }} />{b.name}</span>)}</div>
        <div className="meta" aria-live="polite">
          {label(cur.key)} · <b>{sum(cur) ? money(sum(cur)) : 'אין הכנסות'}</b>
          {branches.length > 1 && sum(cur) > 0 && ` (${branches.map((b) => `${b.name} ${money(cur.byBranch[b.id] ?? 0)}`).join(', ')})`}
        </div>
      </div>
      <div className="bars" onMouseLeave={() => setHover(null)}>
        {points.map((p, i) => (
          <button key={p.key} type="button" className="bar-slot" aria-label={`${label(p.key)}: ${money(sum(p))}`} data-dim={hover != null && hover !== i ? '' : undefined}
            onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}>
            <span className="bar-stack">
              {branches.filter((b) => (p.byBranch[b.id] ?? 0) > 0).map((b) => <i key={b.id} style={{ height: `${((p.byBranch[b.id] ?? 0) / max) * 100}%`, background: branchColor(all, b.id) }} />)}
            </span>
            <span className="bar-tick">{(points.length - 1 - i) % every === 0 ? tick(p.key) : ''}</span>
          </button>
        ))}
      </div>
      <details className="chart-table">
        <summary>הצגה כטבלה</summary>
        <div style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{unit === 'month' ? 'חודש' : 'תאריך'}</th>{branches.map((b) => <th key={b.id}>{b.name}</th>)}<th>עסקאות</th></tr></thead>
            <tbody>{[...points].reverse().map((p) => <tr key={p.key}><td>{label(p.key)}</td>{branches.map((b) => <td key={b.id}>{p.byBranch[b.id] ? money(p.byBranch[b.id]) : 'אין'}</td>)}<td>{number(p.count)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* ================= States ================= */
function Failed({ text, retry }: { text: string; retry: () => void }) {
  return (
    <div role="alert" className="spread wrap" style={{ marginBlock: 8 }}>
      <span className="neg row" style={{ gap: 6 }}><CircleAlert size={16} />{text}</span>
      <button className="btn btn-soft btn-sm" onClick={retry}><RefreshCw size={14} />ניסיון חוזר</button>
    </div>
  );
}
function Loading() {
  return <div className="grid" aria-busy="true" aria-label="טוען נתונים">{['lg-6 md-12', 'lg-3 md-6 sm-6', 'lg-3 md-6 sm-6', 'lg-8 md-12', 'lg-4 md-12'].map((c, i) => <div key={i} className={`card soft skeleton ${c}`} style={{ minHeight: i > 2 ? 260 : 128 }} />)}</div>;
}
