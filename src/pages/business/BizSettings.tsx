import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Coins, LayoutGrid, Percent } from 'lucide-react';
import { store, useCollection } from '../../data/store';
import { Card, CardHead, Stagger, Toggle, spring } from '../../ui/kit';
import type { Rec } from '../../data/types';
import { bizTabs } from './BusinessArea';
import { isAdigitalBusiness } from './MetaCampaignsPage';

/** Settings → per business: my ownership share and which tabs it shows (keys: SystemConnections). */
export function BizSettings() {
  const businesses = useCollection('businesses');
  const [id, setId] = useState<string | null>(null);
  const biz = businesses.find((b) => b.id === id) ?? businesses[0];
  if (!biz) return null;
  return (
    <>
      <div className="card-head" style={{ marginTop: 28, marginBottom: 12, padding: '0 4px' }}>
        <div><h2>העסקים שלי</h2><div className="sub">אחוז הבעלות שלך, ומה מוצג בדף של כל עסק.</div></div>
      </div>
      <div className="chips" style={{ marginBottom: 14 }} role="group" aria-label="בחירת עסק">
        {businesses.map((b) => {
          const on = b.id === biz.id;
          return (
            <button key={b.id} aria-pressed={on} className="chip" style={{ position: 'relative', background: on ? 'transparent' : undefined, borderColor: on ? 'transparent' : undefined }} onClick={() => setId(b.id)}>
              {on && <motion.span layoutId="bizset-chip" transition={spring} style={{ position: 'absolute', inset: -1, borderRadius: 999, background: 'var(--accent)' }} />}
              <span className="chip-text" title={b.name}>{b.name}</span>
            </button>
          );
        })}
      </div>
      <Stagger key={biz.id}>
        <OwnershipCard bizId={biz.id} name={biz.name} pct={biz.owner_pct ?? 100} />
        <RoyaltySettings biz={biz} businesses={businesses} />
        <TabsCard biz={biz} />
      </Stagger>
    </>
  );
}

function OwnershipCard({ bizId, name, pct }: { bizId: string; name: string; pct: number }) {
  const [v, setV] = useState(String(pct));
  const [saved, setSaved] = useState(false);
  useEffect(() => setV(String(pct)), [pct, bizId]);
  const n = Number(v);
  const valid = v.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 100;
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || n === pct) return;
    store.update('businesses', bizId, { owner_pct: Math.round(n * 100) / 100 });
    setSaved(true); setTimeout(() => setSaved(false), 2000);
  }
  return (
    <Card className="lg-6 md-12">
      <CardHead title={<><Percent size={16} /> החלק שלי ב{name}</>} sub="לפי האחוז הזה הדשבורד מחשב כמה הכנסת וכמה הרווחת אתה" />
      <form onSubmit={save} className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="row" style={{ gap: 8 }}>
          <input className="input num" style={{ width: 110 }} inputMode="decimal" type="number" min={1} max={100} step="0.5" value={v} onChange={(e) => setV(e.target.value)} aria-label="אחוז בעלות" />
          <span>%</span>
        </label>
        <button className="btn btn-primary btn-sm" disabled={!valid || n === pct}>שמירה</button>
        {saved && <span className="meta">נשמר</span>}
        {!valid && <span className="neg">מספר בין 1 ל־100</span>}
      </form>
    </Card>
  );
}

/** Royalties this business pays: percent of the whole month's turnover once it passes a threshold (both incl. VAT). */
function RoyaltySettings({ biz, businesses }: { biz: Rec; businesses: Rec[] }) {
  const cur = { pct: String(biz.royalty_pct ?? ''), over: String(biz.royalty_over ?? ''), to: String(biz.royalty_to ?? '') };
  const [f, setF] = useState(cur);
  const [saved, setSaved] = useState(false);
  useEffect(() => setF(cur), [biz.id, cur.pct, cur.over, cur.to]);
  const pct = Number(f.pct || 0), over = Number(f.over || 0);
  const valid = Number.isFinite(pct) && pct >= 0 && pct <= 100 && Number.isFinite(over) && over >= 0;
  const same = f.pct === cur.pct && f.over === cur.over && f.to === cur.to;
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || same) return;
    store.update('businesses', biz.id, { royalty_pct: pct, royalty_over: over, royalty_to: f.to });
    setSaved(true); setTimeout(() => setSaved(false), 2000);
  }
  return (
    <Card className="lg-6 md-12">
      <CardHead title={<><Coins size={16} /> תמלוגים שהעסק משלם</>} sub="אחוז מכל המחזור בחודש שעובר את הסף. הכול כולל מע״מ. בלי תמלוגים: להשאיר 0" />
      <form onSubmit={save} className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <label className="stack" style={{ gap: 6 }}><span className="label">אחוז מהמחזור</span>
            <input className="input num" style={{ width: 120 }} type="number" inputMode="decimal" min={0} max={100} step="0.5" value={f.pct} placeholder="0" onChange={(e) => setF({ ...f, pct: e.target.value })} /></label>
          <label className="stack" style={{ gap: 6 }}><span className="label">מעל מחזור חודשי (₪)</span>
            <input className="input num" style={{ width: 160 }} type="number" inputMode="decimal" min={0} step="1" value={f.over} placeholder="0" onChange={(e) => setF({ ...f, over: e.target.value })} /></label>
        </div>
        <label className="stack" style={{ gap: 6 }}><span className="label">לאן נכנס הכסף</span>
          <select className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>
            <option value="">ישירות אליי</option>
            {businesses.filter((b) => b.id !== biz.id).map((b) => <option key={b.id} value={b.id}>להכנסות של {b.name}</option>)}
          </select></label>
        <div className="row" style={{ gap: 10 }}>
          <button className="btn btn-primary btn-sm" disabled={!valid || same}>שמירה</button>
          {saved && <span className="meta">נשמר</span>}
          {!valid && <span className="neg">אחוז בין 0 ל־100, וסף שאינו שלילי</span>}
        </div>
      </form>
    </Card>
  );
}

function TabsCard({ biz }: { biz: Rec }) {
  const hidden: string[] = Array.isArray(biz.hidden_tabs) ? biz.hidden_tabs : [];
  const tabs = bizTabs(isAdigitalBusiness(biz)).filter((t) => t.value !== 'overview');
  const set = (value: string, on: boolean) =>
    store.update('businesses', biz.id, { hidden_tabs: on ? hidden.filter((x) => x !== value) : [...new Set([...hidden, value])] });
  return (
    <Card className="lg-6 md-12">
      <CardHead title={<><LayoutGrid size={16} /> מה מוצג בדף העסק</>} sub="מצב כספי מוצג תמיד" />
      <div className="stack" style={{ gap: 10 }}>
        {tabs.map((t) => (
          <label key={t.value} className="switch"><span className="row"><t.icon size={16} />{t.label}</span><Toggle checked={!hidden.includes(t.value)} onChange={(v) => set(t.value, v)} label={t.label} /></label>
        ))}
      </div>
    </Card>
  );
}
