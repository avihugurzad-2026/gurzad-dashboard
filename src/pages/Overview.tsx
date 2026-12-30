import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Briefcase, Building2, CalendarDays, ChevronLeft, CircleAlert, CircleCheck, Home, Megaphone, Receipt, TrendingUp } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { alerts, bizSummaries, homeMonth, homeTrend, portfolio, sum, upcoming, vatRate } from '../data/derive';
import { moneyOf, opsOf, staffPay, useBizRevenueState } from '../lib/bizRevenue';
import { canSee, store, useCollection, useDerived } from '../data/store';
import { greeting, money, monthLong, monthsBack, number, percent, relDay, shortDate, thisMonth } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { Card, CardHead, Empty, PageHead, PillTabs, Stagger } from '../ui/kit';
import { BandChart, BandLegend, Gauge, PairBars, RollNum, type BandPoint } from '../ui/charts';
import { FolderCard } from '../ui/FolderCard';
import { HomeSchedule } from './Planner';

const TONE = { home: 'var(--tone-home)', business: 'var(--tone-business)', invest: 'var(--tone-invest)' } as const;
const AREA_LABEL = { home: 'בית', business: 'עסקים', invest: 'השקעות' } as const;

/** Months before the first real number are not zeros, they are missing: leave them out. */
const fromFirst = (xs: BandPoint[]) => { const i = xs.findIndex((x) => x.a || x.b); return i < 0 ? [] : xs.slice(i); };

export function Overview() {
  const { user } = useAuth();
  const nav = useNavigate();
  const prefs = usePrefs();
  const businesses = useCollection('businesses');
  const rev = useBizRevenueState();
  const [flow, setFlow] = useState<'business' | 'home' | null>(null);
  const d = useDerived(() => {
    const hm = homeMonth();
    const trend = homeTrend();
    const biz = bizSummaries(businesses, (id) => moneyOf(rev, id, vatRate));
    const pf = portfolio();
    const noPay = businesses.some((b) => { const o = opsOf(rev, b.id); return !!o && o.expenses.lines.length > 0 && staffPay(o, store.all('biz_expenses').filter((e) => e.business_id === b.id), o.months[o.months.length - 1]).amount == null; });
    // My share of every business. Income is profit + expenses, so royalties paid straight to me are inside it.
    const bizFlow = (biz[0]?.s.series ?? []).map((m, i): BandPoint => {
      const out = biz.reduce((t, x) => t + x.s.series[i].expense * ((x.b.owner_pct ?? 100) / 100), 0);
      return { month: m.month, a: biz.reduce((t, x) => t + x.mine[i], 0) + out, b: out };
    });
    const homeHasIncome = trend.some((t) => t.income);
    const homeFlow = trend.map((t): BandPoint => (homeHasIncome ? { month: t.month, a: t.income, b: t.spent } : { month: t.month, a: t.spent }));
    const rents = store.all('rent_payments');
    const rentBars = monthsBack(6).map((m) => sum(rents.filter((x) => x.month === m), 'paid_amount'));
    const royalty = biz.map((x) => x.pays).find((r) => r && r.over > 0) ?? null;
    const spentBy = new Map<string, number>();
    hm.tx.filter((t) => t.kind === 'הוצאה').forEach((t) => spentBy.set(t.category || 'אחר', (spentBy.get(t.category || 'אחר') ?? 0) + (Number(t.amount) || 0)));
    return { hm, biz, pf, noPay, bizFlow: fromFirst(bizFlow), homeFlow: fromFirst(homeFlow), homeHasIncome, trend, rentBars, royalty, bizProfit: biz.reduce((t, x) => t + (x.mine.slice(-1)[0] ?? 0), 0),
      spentBy: [...spentBy].map(([label, value]) => ({ label, value })).sort((x, y) => y.value - x.value), list: alerts(), up: upcoming(14) };
  }, [businesses, prefs.hide, rev]);

  const shown = d.list.slice(0, 4);
  const urgent = d.list.filter((a) => a.level === 'danger').length;

  const flows = [
    ...(canSee('business') && d.bizFlow.length ? [{ value: 'business' as const, label: 'עסקים' }] : []),
    ...(canSee('home') && d.homeFlow.length ? [{ value: 'home' as const, label: 'בית' }] : []),
  ];
  const tab = flows.find((f) => f.value === flow)?.value ?? flows[0]?.value;
  const series = tab === 'home' ? d.homeFlow : d.bizFlow;
  const oneLine = tab === 'home' && !d.homeHasIncome;
  const cur = series[series.length - 1], prev = series[series.length - 2];
  const net = (m?: BandPoint) => (m ? (oneLine ? m.a : m.a - (m.b ?? 0)) : null);
  const labels = tab === 'home' ? (oneLine ? ['הוצאות', undefined] as const : ['נכנס', 'יצא'] as const) : ['הכנסות', 'הוצאות'] as const;

  const budget = d.hm.byCat.filter((c) => c.budget > 0).slice(0, 5);
  const over = budget.filter((c) => c.spent > c.budget);
  const roy = canSee('business') ? d.royalty : null;
  const royNow = roy?.months[roy.months.length - 1];
  const rentGauge = !royNow && canSee('invest') && d.pf.expected > 0;
  const third = (roy || rentGauge) && canSee('home') ? 'lg-4' : (roy || rentGauge) || canSee('home') ? 'lg-6' : 'lg-12';

  return (
    <>
      <PageHead title={<>{greeting()}, {user?.name}</>} sub={d.list.length ? `${d.list.length === 1 ? 'דבר אחד מחכה' : `${d.list.length} דברים מחכים`} לך היום${urgent ? `, ${urgent === 1 ? 'אחד מהם דחוף' : `${urgent} מהם דחופים`}` : ''}. כל השאר בשליטה.` : 'הכול תקין. אין שום דבר דחוף.'} />

      <Stagger>
        <div className="lg-12 folders">
          {canSee('home') && <FolderCard to="/home" title="בית" icon={Home} tone={TONE.home} value={d.hm.spent ? number(d.hm.spent) : undefined} bars={d.trend.map((t) => t.spent)}
            sub={d.hm.spent ? <>הוצאות {money(d.hm.spent)}</> : 'אין נתונים עדיין'} />}
          {canSee('business') && <FolderCard to="/business" title="עסקים" icon={Briefcase} tone={TONE.business} value={d.bizFlow.length ? number(d.bizProfit) : undefined} bars={d.biz[0]?.s.series.map((_, i) => d.biz.reduce((t, x) => t + x.mine[i], 0)) ?? []}
            sub={d.bizFlow.length ? <>הרווח שלי {money(d.bizProfit)}</> : 'אין נתונים עדיין'} />}
          {canSee('invest') && <FolderCard to="/invest" title="השקעות" icon={Building2} tone={TONE.invest} value={d.pf.props.length ? number(d.pf.collected) : undefined} bars={d.rentBars}
            sub={d.pf.props.length ? <>שכירות {money(d.pf.collected)}</> : 'אין נתונים עדיין'} />}
          {canSee('meta_campaigns') && <FolderCard to="/meta-campaigns" title="קידום ממומן" icon={Megaphone} tone="var(--tone-ads)" sub="הקמפיינים במטא" />}
        </div>

        {/* Money in against money out, one area at a time (adding areas up would count the same shekel twice) */}
        {(canSee('business') || canSee('home')) && <Card className="lg-12">
          <CardHead title={oneLine ? 'הוצאות הבית' : 'כמה נשאר אצלי'} sub={tab === 'home' ? 'הבית, לפי מה שנרשם' : 'החלק שלי בכל העסקים, לפני מע״מ'}>
            {flows.length > 1 && <PillTabs id="flow" items={flows} value={tab!} onChange={setFlow} />}
          </CardHead>
          {!cur ? <Empty icon={TrendingUp} title="אין נתונים עדיין" text="התרשים יופיע אחרי שיירשמו הכנסות או הוצאות." /> : (
            <div className="flow">
              <div className="flow-side">
                <div className="meta">{monthLong(cur.month)} עד היום</div>
                <div className={`flow-num ${net(cur)! < 0 ? 'neg' : ''}`}><RollNum key={tab}>{money(net(cur))}</RollNum></div>
                <div className="flow-stats">
                  {!oneLine && <><div><span className="meta">{labels[0]}</span><b>{money(cur.a)}</b></div><div><span className="meta">{labels[1]}</span><b>{money(cur.b ?? 0)}</b></div></>}
                  {prev && <div><span className="meta">{monthLong(prev.month)}</span><b className={net(prev)! < 0 ? 'neg' : ''}><bdi>{money(net(prev))}</bdi></b></div>}
                </div>
                {tab === 'business' && d.noPay && <p className="meta">לפני שכר עובדים, עוד לא התקבל מ־Buyz</p>}
                {oneLine && <p className="meta">כדי לראות כמה נשאר, מוסיפים הכנסה במסך הבית.</p>}
              </div>
              <div className="flow-chart">
                <BandLegend a={labels[0]} b={labels[1]} />
                <BandChart key={tab} data={series} aLabel={labels[0]} bLabel={labels[1]} netLabel="נשאר" />
              </div>
            </div>
          )}
        </Card>}

        {/* Attention */}
        <Card className={`flush ${third} md-12`}>
          <div className="card-head" style={{ padding: '20px 20px 0', marginBottom: 8 }}>
            <div><h2>דורש תשומת לב</h2><div className="sub">לפי דחיפות</div></div>
            {d.list.length > shown.length && <Link className="card-link" to="/notifications">עוד {d.list.length - shown.length}<ChevronLeft size={14} /></Link>}
          </div>
          {shown.length === 0 ? <Empty icon={CircleCheck} title="הכול תקין" text="אין תשלומים באיחור, חוזים שמסתיימים או משימות תקועות." /> : (
            <div className="list">
              {shown.map((a) => (
                <button key={a.id} className="li clickable" style={{ width: '100%', textAlign: 'start' }} onClick={() => nav(a.to)}>
                  <span className="li-icon" style={{ color: a.level === 'danger' ? 'var(--neg)' : 'var(--warn)', background: a.level === 'danger' ? 'var(--neg-bg)' : 'var(--warn-bg)' }}>
                    {a.level === 'danger' ? <CircleAlert size={18} /> : <AlertTriangle size={18} />}
                  </span>
                  <span className="li-main">
                    <span className="li-title" style={{ display: 'block' }}>{a.title}</span>
                    <span className="li-meta">{a.detail} · {AREA_LABEL[a.area]}</span>
                  </span>
                  <span className="li-end"><ChevronLeft size={16} className="muted" /></span>
                </button>
              ))}
            </div>
          )}
        </Card>

        {roy && royNow && <Card className={`${third} md-6 col`} to={`/business/${roy.from.id}`}>
          <CardHead title={<>מחזור {roy.from.name}</>} sub={`מול ${money(roy.over)}, הסף לתמלוגים · כולל מע״מ`} />
          <Gauge value={royNow.turnover} max={roy.over} label={`מחזור החודש מול הסף לתמלוגים`}><b>{money(royNow.turnover)}</b></Gauge>
          <p className="muted center">{royNow.turnover > roy.over ? `הסף עבר. תמלוגים עד עכשיו ${money(royNow.amount)}` : `חסרים ${money(roy.over - royNow.turnover)} עד הסף`}</p>
        </Card>}
        {rentGauge && <Card className={`${third} md-6 col`} to="/invest">
          <CardHead title="שכירות החודש" sub={`מתוך ${money(d.pf.expected)} · תפוסה ${percent(d.pf.occupancy)}`} />
          <Gauge value={d.pf.collected} max={d.pf.expected} label="שכירות שנגבתה מתוך הצפוי"><b>{money(d.pf.collected)}</b></Gauge>
          <p className="muted center">{d.pf.collected >= d.pf.expected ? 'הכול נגבה' : `חסרים ${money(d.pf.expected - d.pf.collected)}`}</p>
        </Card>}

        {canSee('home') && <Card className={`${third} md-6 col`}>
          <CardHead title="הוצאות הבית" sub={budget.length ? 'בפועל מול תקציב' : monthLong(thisMonth())}><Link className="card-link" to="/home/budget">לתקציב<ChevronLeft size={14} /></Link></CardHead>
          {budget.length ? <>
            <PairBars rows={budget.map((c) => ({ label: c.category, value: c.spent, target: c.budget }))} />
            <p className={over.length ? 'neg' : 'muted'}>{over.length ? over.slice(0, 2).map((c) => `${c.category}: ${money(c.spent - c.budget)} מעל התקציב`).join(' · ') : `נשארו ${money(d.hm.budget - d.hm.spent)} מהתקציב`}</p>
          </> : d.spentBy.length ? <>
            <PairBars rows={d.spentBy.slice(0, 5)} />
            <p className="muted">עוד לא הוגדר תקציב</p>
          </> : <Empty icon={Receipt} title="אין נתונים עדיין" text="עוד לא נרשמו הוצאות החודש." />}
        </Card>}

        {/* Today's agenda and this week, straight from the planner */}
        <HomeSchedule />

        {/* Upcoming */}
        <Card className="flush lg-12">
          <div className="card-head" style={{ padding: '20px 20px 0', marginBottom: 8 }}>
            <div><h2>14 הימים הקרובים</h2><div className="sub">תשלומים, גבייה ומשימות</div></div>
            <Link className="card-link" to="/planner/week">ליומן<ChevronLeft size={14} /></Link>
          </div>
          {d.up.length === 0 ? <Empty icon={CalendarDays} title="לוח פנוי" text="אין מועדים בשבועיים הקרובים." /> : (
            <div className="list">
              {d.up.slice(0, 9).map((u) => (
                <Link key={u.id} to={u.to} className="li clickable" style={{ color: 'inherit' }}>
                  <span className="li-icon num" style={{ flexDirection: 'column', lineHeight: 1, width: 48, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', color: TONE[u.area] }}>
                    <b style={{ fontSize: 16, fontWeight: 700 }}>{shortDate(u.date).split(' ')[0]}</b>
                    <span style={{ fontSize: 10 }}>{shortDate(u.date).split(' ').slice(1).join(' ')}</span>
                  </span>
                  <span className="li-main"><span className="li-title" style={{ display: 'block' }}>{u.title}</span><span className="li-meta">{u.meta} · {relDay(u.date)}</span></span>
                  {u.amount != null && <span className="li-amount">{money(u.amount)}</span>}
                </Link>
              ))}
            </div>
          )}
        </Card>
      </Stagger>
    </>
  );
}
