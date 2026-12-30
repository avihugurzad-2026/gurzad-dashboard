import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Banknote, Briefcase, Building2, CalendarDays, ChevronLeft, CircleAlert, CircleCheck, ListChecks, PiggyBank, Receipt, ShoppingBasket, Target, type LucideIcon } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import type { Alert, Upcoming, Royalty, bizSummaries, homeMonth, portfolio } from '../data/derive';
import { withVat } from '../data/derive';
import { canSee, store, useCollection } from '../data/store';
import { daysUntil, money, monthLong, percent, relDay, thisMonth } from '../lib/format';
import { useHomeCards } from '../lib/homeCards';
import { Card, CardHead, CheckBox, Empty } from '../ui/kit';
import { Gauge, PairBars } from '../ui/charts';
import { LongPress, SwapMenu, type SwapItem } from '../ui/SwapMenu';
import { useToast } from '../ui/overlay';

type Data = { list: Alert[]; hm: ReturnType<typeof homeMonth>; spentBy: { label: string; value: number }[]; biz: ReturnType<typeof bizSummaries>; pf: ReturnType<typeof portfolio>; up: Upcoming[]; royalty: Royalty | null };
type Choice = SwapItem & { area?: string; render: () => ReactNode };

const AREA_LABEL = { home: 'בית', business: 'עסקים', invest: 'השקעות' } as const;
const more = (to: string, label: string) => <Link className="card-link" to={to}>{label}<ChevronLeft size={14} /></Link>;

function ListCard({ title, sub, link, empty, children }: { title: string; sub: string; link?: ReactNode; empty: ReactNode; children: ReactNode[] }) {
  return (
    <Card className="flush">
      <div className="card-head" style={{ padding: '20px 20px 0', marginBottom: 8 }}><div><h2>{title}</h2><div className="sub">{sub}</div></div>{link}</div>
      {children.length ? <div className="list">{children}</div> : empty}
    </Card>
  );
}
function Row({ to, icon: Icon, title, meta, amount, color, bg }: { to: string; icon: LucideIcon; title: ReactNode; meta: ReactNode; amount?: ReactNode; color?: string; bg?: string }) {
  return (
    <Link to={to} className="li clickable" style={{ color: 'inherit' }}>
      <span className="li-icon" style={{ color, background: bg }}><Icon size={18} /></span>
      <span className="li-main"><span className="li-title">{title}</span><span className="li-meta">{meta}</span></span>
      {amount != null ? <span className="li-amount">{amount}</span> : <ChevronLeft size={16} className="muted" />}
    </Link>
  );
}

export function HomeCards(d: Data) {
  const { user } = useAuth();
  const toast = useToast();
  const [saved, save] = useHomeCards(user?.id, () => toast('הבחירה נשמרה רק במכשיר הזה'));
  const [menu, setMenu] = useState<{ slot: number; at: { x: number; y: number } | null } | null>(null);
  const [last, setLast] = useState<typeof menu>(null); // keeps the sheet's content while it slides away
  const close = useCallback(() => setMenu(null), []);
  const tasks = useCollection('home_tasks');
  const shopping = useCollection('shopping');
  const bills = useCollection('bills');

  const budget = d.hm.byCat.filter((c) => c.budget > 0).slice(0, 5);
  const over = budget.filter((c) => c.spent > c.budget);
  const roy = d.royalty, royNow = roy?.months[roy.months.length - 1];
  const left = d.hm.budget - d.hm.spent;

  const all: Choice[] = [
    { key: 'attention', label: 'דורש תשומת לב', icon: CircleAlert, group: 'כללי', render: () => (
      <ListCard title="דורש תשומת לב" sub="לפי דחיפות" link={d.list.length > 4 && more('/notifications', `עוד ${d.list.length - 4}`)} empty={<Empty icon={CircleCheck} title="הכול תקין" text="אין תשלומים באיחור, חוזים שמסתיימים או משימות תקועות." />}>
        {d.list.slice(0, 4).map((a) => <Row key={a.id} to={a.to} icon={a.level === 'danger' ? CircleAlert : AlertTriangle} color={a.level === 'danger' ? 'var(--neg)' : 'var(--warn)'} bg={a.level === 'danger' ? 'var(--neg-bg)' : 'var(--warn-bg)'} title={a.title} meta={<>{a.detail} · {AREA_LABEL[a.area]}</>} />)}
      </ListCard>) },
    { key: 'upcoming', label: 'המועדים הקרובים', icon: CalendarDays, group: 'כללי', render: () => (
      <ListCard title="המועדים הקרובים" sub="14 הימים הקרובים" link={more('/planner/week', 'ליומן')} empty={<Empty icon={CalendarDays} title="לוח פנוי" text="אין מועדים בשבועיים הקרובים." />}>
        {d.up.slice(0, 4).map((u) => <Row key={u.id} to={u.to} icon={CalendarDays} title={u.title} meta={`${u.meta} · ${relDay(u.date)}`} amount={u.amount != null ? money(u.amount) : undefined} />)}
      </ListCard>) },
    { key: 'home-spend', label: 'הוצאות הבית לפי קטגוריה', icon: Receipt, group: 'בית', area: 'home', render: () => (
      <Card className="col">
        <CardHead title="הוצאות הבית" sub={budget.length ? 'בפועל מול תקציב' : monthLong(thisMonth())}>{more('/home/budget', 'לתקציב')}</CardHead>
        {budget.length ? <>
          <PairBars rows={budget.map((c) => ({ label: c.category, value: c.spent, target: c.budget }))} />
          <p className={over.length ? 'neg' : 'muted'}>{over.length ? over.slice(0, 2).map((c) => `${c.category}: ${money(c.spent - c.budget)} מעל התקציב`).join(' · ') : `נשארו ${money(left)} מהתקציב`}</p>
        </> : d.spentBy.length ? <><PairBars rows={d.spentBy.slice(0, 5)} /><p className="muted">עוד לא הוגדר תקציב</p></>
          : <Empty icon={Receipt} title="אין נתונים עדיין" text="עוד לא נרשמו הוצאות החודש." />}
      </Card>) },
    { key: 'home-budget', label: 'ניצול תקציב הבית', icon: PiggyBank, group: 'בית', area: 'home', render: () => (
      <Card className="col" to="/home/budget">
        <CardHead title="ניצול תקציב הבית" sub={d.hm.budget ? `מתוך ${money(d.hm.budget)} החודש` : monthLong(thisMonth())} />
        {d.hm.budget ? <><Gauge value={d.hm.spent} max={d.hm.budget} label="הוצאות מתוך התקציב"><b>{money(d.hm.spent)}</b></Gauge>
          <p className={`center ${left < 0 ? 'neg' : 'muted'}`}>{left < 0 ? `חריגה של ${money(-left)}` : `נשארו ${money(left)}`}</p></>
          : <Empty icon={PiggyBank} title="אין נתונים עדיין" text="עוד לא הוגדר תקציב לבית." />}
      </Card>) },
    { key: 'bills', label: 'חשבונות קרובים', icon: Banknote, group: 'בית', area: 'home', render: () => (
      <ListCard title="חשבונות קרובים" sub="לפי מועד התשלום" link={more('/home/bills', 'לחשבונות')} empty={<Empty icon={Banknote} title="אין נתונים עדיין" text="עוד לא נרשמו חשבונות עם מועד." />}>
        {[...bills].filter((b) => b.next_due).sort((a, b) => a.next_due.localeCompare(b.next_due)).slice(0, 4).map((b) => <Row key={b.id} to="/home/bills" icon={Receipt} title={b.name} meta={<span className={daysUntil(b.next_due) < 0 ? 'neg' : ''}>{relDay(b.next_due)}</span>} amount={b.amount ? money(b.amount) : undefined} />)}
      </ListCard>) },
    { key: 'tasks', label: 'משימות הבית', icon: ListChecks, group: 'בית', area: 'home', render: () => {
      const open = tasks.filter((t) => !t.done).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
      return (
        <ListCard title="משימות הבית" sub={open.length === 1 ? 'משימה פתוחה אחת' : `${open.length} פתוחות`} link={more('/home/tasks', 'לכל המשימות')} empty={<Empty icon={CircleCheck} title="אין משימות פתוחות" />}>
          {open.slice(0, 4).map((t) => <div key={t.id} className="li"><CheckBox checked={false} onChange={() => store.update('home_tasks', t.id, { done: true })} label={t.title} /><div className="li-main"><div className="li-title">{t.title}</div>{t.due && <div className="li-meta"><span className={daysUntil(t.due) < 0 ? 'neg' : ''}>{relDay(t.due)}</span></div>}</div></div>)}
        </ListCard>);
    } },
    { key: 'shopping', label: 'רשימת קניות', icon: ShoppingBasket, group: 'בית', area: 'home', render: () => {
      const open = shopping.filter((s) => !s.done);
      return (
        <ListCard title="רשימת קניות" sub={open.length === 1 ? 'פריט אחד' : `${open.length} פריטים`} link={more('/home/shopping', 'לרשימה')} empty={<Empty icon={ShoppingBasket} title="הרשימה ריקה" />}>
          {open.slice(0, 4).map((s) => <div key={s.id} className="li"><CheckBox checked={false} onChange={() => store.update('shopping', s.id, { done: true })} label={s.name} /><div className="li-main"><div className="li-title">{s.name}</div><div className="li-meta">{[s.qty, s.dept].filter(Boolean).join(' · ')}</div></div></div>)}
        </ListCard>);
    } },
    { key: 'biz-profit', label: 'הרווח שלי לפי עסק', icon: Briefcase, group: 'עסקים', area: 'business', render: () => (
      <ListCard title="הרווח שלי לפי עסק" sub={`${monthLong(thisMonth())} עד היום · הרווח לפני מע״מ`} link={more('/business', 'לעסקים')} empty={<Empty icon={Briefcase} title="אין נתונים עדיין" />}>
        {d.biz.slice(0, 4).map(({ b, s, mine }) => {
          const has = s.series.some((m) => m.income || m.expense), v = mine[mine.length - 1] ?? 0;
          return <Row key={b.id} to={`/business/${b.id}`} icon={Briefcase} color="var(--tone-business)" title={b.name} meta={has ? <>הכנסות העסק <bdi>{money(withVat(s.cur.income, s.cur.month))}</bdi> כולל מע״מ · <bdi>{money(s.cur.income)}</bdi> לא כולל</> : 'אין נתונים עדיין'} amount={has ? <span className={v < 0 ? 'neg' : ''}>{money(v)}</span> : undefined} />;
        })}
      </ListCard>) },
    { key: 'debts', label: 'לקוחות חייבים', icon: Banknote, group: 'עסקים', area: 'business', render: () => (
      <ListCard title="לקוחות חייבים" sub="חשבוניות פתוחות · כולל מע״מ" empty={<Empty icon={CircleCheck} title="אין חשבוניות פתוחות" />}>
        {d.biz.filter((x) => x.s.receivable > 0).slice(0, 4).map(({ b, s }) => <Row key={b.id} to={`/business/${b.id}/invoices`} icon={Banknote} title={b.name} meta={s.overdue.length ? <span className="neg">{money(s.overdueTotal)} באיחור</span> : 'אין איחורים'} amount={money(s.receivable)} />)}
      </ListCard>) },
    ...(roy && royNow ? [{ key: 'royalty', label: `מחזור ${roy.from.name} מול הסף`, icon: Target, group: 'עסקים', area: 'business', render: () => (
      <Card className="col" to={`/business/${roy.from.id}`}>
        <CardHead title={<>מחזור {roy.from.name}</>} sub={`מול ${money(roy.over)}, הסף לתמלוגים · כולל מע״מ`} />
        <Gauge value={royNow.turnover} max={roy.over} label="מחזור החודש מול הסף לתמלוגים"><b>{money(royNow.turnover)}</b></Gauge>
        <p className="muted center">{royNow.turnover > roy.over ? `הסף עבר. תמלוגים עד עכשיו ${money(royNow.amount)}` : `חסרים ${money(roy.over - royNow.turnover)} עד הסף`}</p>
      </Card>) }] : []),
    { key: 'rent', label: 'שכירות החודש', icon: Building2, group: 'השקעות', area: 'invest', render: () => (
      <Card className="col" to="/invest">
        <CardHead title="שכירות החודש" sub={d.pf.expected ? `מתוך ${money(d.pf.expected)} · תפוסה ${percent(d.pf.occupancy)}` : monthLong(thisMonth())} />
        {d.pf.expected ? <><Gauge value={d.pf.collected} max={d.pf.expected} label="שכירות שנגבתה מתוך הצפוי"><b>{money(d.pf.collected)}</b></Gauge>
          <p className="muted center">{d.pf.collected >= d.pf.expected ? 'הכול נגבה' : `חסרים ${money(d.pf.expected - d.pf.collected)}`}</p></>
          : <Empty icon={Building2} title="אין נתונים עדיין" text="לא נרשמו תשלומי שכירות לחודש הזה." />}
      </Card>) },
  ];
  const choices = all.filter((c) => !c.area || canSee(c.area));
  const has = (k?: string | null): k is string => !!k && choices.some((c) => c.key === k);
  // The saved choice, then the usual card for that place, then whatever is still free. Never the same card twice.
  const usual = ['attention', roy ? 'royalty' : 'rent', 'home-spend'];
  const slots: string[] = [];
  const taken = saved.filter(has);
  [0, 1, 2].forEach((i) => {
    const free = (k: string) => !slots.includes(k) && !taken.includes(k);
    const pick = has(saved[i]) && !slots.includes(saved[i]!) ? saved[i]! : has(usual[i]) && free(usual[i]) ? usual[i] : [...usual.filter(has), ...choices.map((c) => c.key)].find(free);
    if (pick) slots.push(pick);
  });

  const pick = (key: string) => {
    if (!menu) return;
    const next = [...slots], other = next.indexOf(key), was = next[menu.slot];
    if (other !== menu.slot) {
      if (other >= 0) next[other] = was;
      next[menu.slot] = key;
      const before = [...saved];
      save([0, 1, 2].map((i) => next[i] ?? null));
      toast('הכרטיס הוחלף', () => save(before));
    }
    setMenu(null);
  };
  const shown = menu ?? last;
  return (
    <>
      {slots.map((k, i) => (
        <LongPress key={i} className={`lg-4 ${i === 0 ? 'md-12' : 'md-6'}`} onOpen={(at) => { const m = { slot: i, at }; setLast(m); setMenu(m); }}>
          <Fragment key={k}>{choices.find((c) => c.key === k)!.render()}</Fragment>
        </LongPress>
      ))}
      <SwapMenu open={!!menu} at={shown?.at ?? null} items={choices} current={slots[shown?.slot ?? 0]} elsewhere={slots}
        onPick={pick} onReset={saved.some(Boolean) ? () => { save([null, null, null]); setMenu(null); } : undefined} onClose={close} />
    </>
  );
}
