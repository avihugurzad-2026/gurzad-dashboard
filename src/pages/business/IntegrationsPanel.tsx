import { useEffect, useState } from 'react';
import { CircleAlert, KeyRound, Plug, RefreshCw, TrendingUp, Unplug } from 'lucide-react';
import { useCollection } from '../../data/store';
import { api } from '../../lib/api';
import { DEMO } from '../../lib/config';
import { vatRate } from '../../data/derive';
import { money, monthName, number, shortDate } from '../../lib/format';
import { BarChart } from '../../ui/charts';
import { Badge, Card, CardHead, Empty, Kpi } from '../../ui/kit';
import type { ConnectionView, ProviderInfo, RevenueSnapshot } from '../../../shared/integrations';
import { refreshBizRevenue, setBizConnections, useBizRevenueState } from '../../lib/bizRevenue';

const TONE = 'var(--tone-business)';
type ActResp = { message?: string; business: string; connections: ConnectionView[] };

/** Settings → "חיבורי המערכות": every key of an external system, in one place for the whole dashboard. */
export function SystemConnections() {
  const { providers, byBusiness } = useBizRevenueState();
  const businesses = useCollection('businesses');
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (!DEMO) refreshBizRevenue().then(() => setFailed(true)); }, []);

  if (DEMO) return <Card className="soft lg-12"><p className="meta">בהדגמה אין חיבור אמיתי. בגרסה המחוברת מדביקים כאן את המפתחות של Buyz ומורנינג.</p></Card>;
  if (!providers.length) return <Card className="soft lg-12">{failed ? <p className="neg"><CircleAlert size={14} /> החיבורים לא נטענו. רענן את הדף.</p> : <p className="meta">טוען…</p>}</Card>;
  const conn = (biz: string, p: string) => byBusiness[biz]?.find((c) => c.provider === p);
  return (
    <>
      {[...providers].sort((a, b) => Number(!!b.shared) - Number(!!a.shared)).map((p) => {
        const live = businesses.filter((b) => { const c = conn(b.id, p.id); return c && c.status !== 'disconnected'; });
        return (
          <Card key={p.id} className={p.shared ? 'lg-12' : 'lg-6 md-12'}>
            <CardHead title={<><Plug size={16} /> {p.name}</>} sub={p.kind} />
            <p className="meta">{p.description}</p>
            <p className="meta" style={{ marginTop: 6 }}>מה נמשך: {p.provides.join(' · ')}</p>
            <div className="list inset" style={{ marginTop: 12 }}>
              {p.shared
                ? <ConnRow p={p} name="כל העסקים" conns={live.map((b) => ({ name: b.name, c: conn(b.id, p.id)! }))} />
                : businesses.map((b) => { const c = conn(b.id, p.id); return <ConnRow key={b.id} p={p} biz={b.id} name={b.name} conns={c && c.status !== 'disconnected' ? [{ name: b.name, c }] : []} />; })}
            </div>
          </Card>
        );
      })}
    </>
  );
}

/** One key: its state and its actions. A shared key covers several businesses, each with its own last sync. */
function ConnRow({ p, biz, name, conns }: { p: ProviderInfo; biz?: string; name: string; conns: { name: string; c: ConnectionView }[] }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const live = conns.length > 0;
  const bad = conns.some((x) => x.c.status === 'error');

  async function act(action: 'sync' | 'disconnect') {
    if (action === 'disconnect' && !confirm('לנתק את החיבור? המפתח יימחק מהשרת והנתונים האחרונים יישמרו.')) return;
    setBusy(true); setErr('');
    try { const r = await api<ActResp>('/api/integrations', { body: { action, business: biz, provider: p.id } }); setBizConnections(r.business, r.connections); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); void refreshBizRevenue(); }
  }

  return (
    <div className="li" style={{ display: 'block', paddingBlock: 14 }}>
      <div className="spread" style={{ gap: 10, flexWrap: 'wrap' }}>
        <span className="li-title"><bdi>{name}</bdi></span>
        {live ? <Badge kind={bad ? 'neg' : 'pos'}>{bad ? 'שגיאה' : 'מחובר'}</Badge> : <Badge>לא מחובר</Badge>}
      </div>
      {conns.map(({ name: n, c }) => (
        <div key={n} style={{ marginTop: 6 }}>
          <p className="meta">
            {p.shared && <><bdi>{n}</bdi> · </>}
            {c.lastSyncAt ? <>סונכרן {shortDate(c.lastSyncAt.slice(0, 10))} {new Date(c.lastSyncAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}</> : 'מחכה לסנכרון הראשון (עד כמה דקות)'}
          </p>
          {c.lastError && <p className="neg" style={{ marginTop: 4 }}><CircleAlert size={14} /> {c.lastError}</p>}
        </div>
      ))}
      {live && <p className="meta" style={{ marginTop: 6 }}>מפתח שמסתיים ב־<bdi dir="ltr">…{conns[0].c.keyHint}</bdi></p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {live ? (
          <>
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => act('sync')}><RefreshCw size={14} className={busy ? 'spin' : ''} />סנכרון עכשיו</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setOpen(!open)}><KeyRound size={14} />החלפת מפתח</button>
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act('disconnect')}><Unplug size={14} />ניתוק</button>
          </>
        ) : !open && <button className={`btn btn-sm ${p.shared ? 'btn-primary' : 'btn-soft'}`} disabled={busy} onClick={() => setOpen(true)}><KeyRound size={14} />חיבור</button>}
      </div>
      {err && <p className="neg" style={{ marginTop: 8 }}><CircleAlert size={14} /> {err}</p>}
      {open && <ConnectForm biz={biz} p={p} onDone={(r) => { setOpen(false); setBizConnections(r.business, r.connections); void act('sync'); }} onCancel={() => setOpen(false)} />}
    </div>
  );
}

function ConnectForm({ biz, p, onDone, onCancel }: { biz?: string; p: ProviderInfo; onDone: (r: ActResp) => void; onCancel: () => void }) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const r = await api<ActResp>('/api/integrations', { body: { action: 'connect', business: biz, provider: p.id, fields } });
      setFields({}); onDone(r);
    } catch (e: any) { setMsg(e.message); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="form" style={{ marginTop: 14 }} autoComplete="off">
      {p.fields.map((f) => (
        <label key={f.key} className="field full">
          <span>{f.label}{f.optional ? ' (רשות)' : ''}</span>
          <input className="input" dir="ltr" style={{ textAlign: 'right' }} type={f.secret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'}
            placeholder={f.placeholder} required={!f.optional} value={fields[f.key] ?? ''} onChange={(e) => setFields((s) => ({ ...s, [f.key]: e.target.value }))} />
          {f.help && <small className="meta">{f.help}</small>}
        </label>
      ))}
      <p className="meta full">המפתח נבדק מול {p.name}, נשמר מוצפן בשרת ולא מוצג שוב.</p>
      {msg && <p className="neg full"><CircleAlert size={14} /> {msg}</p>}
      <div className="full" style={{ display: 'flex', gap: 8 }}>
        <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'בודק…' : 'בדיקה ושמירה'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>ביטול</button>
      </div>
    </form>
  );
}

/** Details pulled from a connected system, shown on the business overview. k scales amounts (my share). */
export function RevenueView({ name, snap, k = 1 }: { name: string; snap: RevenueSnapshot; k?: number }) {
  const s = snap.summary;
  const hasMonthly = snap.monthly.some((m) => m.total > 0);
  return (
    <>
      <Card className="lg-3 md-6 sm-6"><Kpi label={`מחזור החודש · ${name}`} icon={TrendingUp} tone={TONE} value={money(s.total * k)} foot={snap.vatIncluded === false ? 'לא כולל מע״מ' : <span>כולל מע״מ · לא כולל: <bdi>{money((s.total * k) / (1 + vatRate()))}</bdi></span>} /></Card>
      <Card className="lg-3 md-6 sm-6"><Kpi label="עסקאות החודש" tone={TONE} value={number(s.count)} foot={s.average ? `ממוצע ${money(s.average)}` : undefined} /></Card>
      <Card className="lg-3 md-6 sm-6"><Kpi label="ממתין לתשלום" tone={TONE} value={money(s.unpaid * k)} /></Card>
      <Card className="lg-3 md-6 sm-6"><Kpi label="אמצעי תשלום מוביל" tone={TONE} value={snap.methods[0]?.label || 'אין נתונים עדיין'} foot={snap.methods[0] ? money(snap.methods[0].total * k) : undefined} /></Card>
      <Card className="lg-8 md-12">
        <CardHead title={`הכנסות לפי חודש · ${name}`} sub={snap.range.monthsFrom ? `${monthName(snap.range.monthsFrom)} – ${monthName(snap.range.monthsTo)}` : undefined} />
        {hasMonthly ? <BarChart data={snap.monthly.map((m) => ({ month: m.month, a: m.total * k }))} aLabel="הכנסות" height={220} width={720} /> : <Empty icon={TrendingUp} title="אין נתונים עדיין" />}
      </Card>
      <Card className="lg-4 md-12">
        <CardHead title={snap.sellersTitle ?? 'מכירות לפי מוכרנית'} sub="החודש" />
        {snap.sellers.length ? (
          <ul className="list">{snap.sellers.slice(0, 6).map((x) => <li key={x.name} className="spread"><bdi>{x.name}</bdi><span className="li-amount">{money(x.total * k)}</span></li>)}</ul>
        ) : <p className="meta">אין נתונים עדיין</p>}
      </Card>
    </>
  );
}
