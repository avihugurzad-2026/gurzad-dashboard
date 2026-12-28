import { ReceiptThumb } from '../ui/receipt';
import { useFileDrop } from '../ui/drop';
import { useEffect, useRef, useState, type FormEvent, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Activity, BarChart3, BellRing, Bot, CalendarDays, Check, Clock, Code2, Eye, EyeOff, Globe, KeyRound, Mail, Megaphone, MessageCircle, Moon, Pencil, Plus, RefreshCw, RotateCcw, ScanLine, Send, Server, ShieldCheck, Sun, Trash2, UserPlus, Users, Webhook } from 'lucide-react';
import { ruleBasedReply } from '../../shared/agent';
import type { Permission, Rec, Role } from '../data/types';
import { getAccess, resetDemo, store, useCollection } from '../data/store';
import { useAuth } from '../auth/AuthProvider';
import { DEMO } from '../lib/config';
import { supabase } from '../lib/supabase';
import { api } from '../lib/api';
import { addDays, clock, shortDate, today } from '../lib/format';
import { useGoogle } from '../lib/google';
import { GoogleCard, RemindersCard, ReminderSheet } from './Planner';
import { BizSettings } from './business/BizSettings';
import { SystemConnections } from './business/IntegrationsPanel';
import { SecurityCard } from './SecurityCard';
import { isDark, setPrefs, usePrefs } from '../lib/prefs';
import { AddButton, useCrud } from '../ui/crud';
import { Badge, Card, CardHead, Empty, Kpi, PageHead, Stagger, Toggle, easeOut } from '../ui/kit';
import { Sheet, useToast } from '../ui/overlay';

/* ---------- server config probe ---------- */
type Health = {
  supabase: boolean;
  mail?: boolean;
  push?: boolean;
  cron?: boolean;
  gemini: boolean;
  kapso: boolean;
  kapso_webhook: boolean;
  allowed_numbers: number;
  meta?: boolean;
  google_analytics?: boolean;
  google_calendar?: boolean;
  sites_tracker?: boolean;
} | null;
function useHealth() {
  const [h, setH] = useState<Health | undefined>(undefined);
  useEffect(() => {
    let on = true;
    fetch('/api/health').then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : null)).then((j) => on && setH(j)).catch(() => on && setH(null));
    return () => { on = false; };
  }, []);
  return h;
}
function useKapsoHook() {
  const [st, setSt] = useState<{ registered: boolean; url?: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (DEMO) { setSt(null); return; } api('/api/whatsapp-webhook?action=setup').then(setSt).catch(() => setSt(null)); }, []);
  const register = async () => {
    setBusy(true); setErr('');
    try { setSt(await api('/api/whatsapp-webhook?action=setup', { method: 'POST', body: {} })); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return { st, busy, err, register };
}
const conn = (ok?: boolean) => ok ? <Badge kind="pos">מחובר</Badge> : <Badge>לא מחובר</Badge>;

type DeepFix = { label: string; to?: string; href?: string; action?: 'google' | 'kapso_hook' | 'templates_retry' | 'meta_warm' };
type DeepCheck = { state: 'ok' | 'warn' | 'error' | 'off'; detail: string; fix?: DeepFix };
/** Owner: a real test of each connection (/api/health?deep=1), not just "is the key set". */
function useDeepHealth() {
  const [d, setD] = useState<Record<string, DeepCheck> | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (DEMO) { setD(null); return; }
    setBusy(true);
    try { setD(await api<Record<string, DeepCheck>>('/api/health?deep=1')); } catch { setD(null); } finally { setBusy(false); }
  };
  useEffect(() => { run(); }, []);
  return { d, busy, run };
}
function FixButton({ fix, onDone, google, hook }: { fix: DeepFix; onDone: () => void; google: ReturnType<typeof useGoogle>; hook: ReturnType<typeof useKapsoHook> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const cls = 'btn btn-primary btn-sm';
  if (fix.to) return <Link to={fix.to} className={cls} onClick={() => { if (fix.to!.includes('#')) setTimeout(() => document.getElementById(fix.to!.split('#')[1])?.scrollIntoView({ behavior: 'smooth' }), 50); }}>{fix.label}</Link>;
  if (fix.href) return <a href={fix.href} target="_blank" rel="noreferrer" className={cls}>{fix.label}</a>;
  const run = async () => {
    setBusy(true);
    try {
      if (fix.action === 'google') { await google.connect(); return; }
      if (fix.action === 'kapso_hook') { await hook.register(); toast('Kapso מחובר עכשיו לכתובת הזו'); }
      if (fix.action === 'templates_retry') { await api('/api/notify', { body: { action: 'templates_retry' } }); toast('נשלח שוב לאישור מטא'); }
      if (fix.action === 'meta_warm') { await api('/api/notify', { body: { action: 'meta_warm' } }); toast('הטעינה התחילה, תסתיים בעוד כמה דקות'); }
      onDone();
    } catch (e: any) { toast(e.message || 'משהו השתבש'); } finally { setBusy(false); }
  };
  return <button className={cls} disabled={busy} onClick={run}>{busy ? 'רגע…' : fix.label}</button>;
}
const worst = (cs: (DeepCheck | undefined)[]) => {
  const order = ['error', 'warn', 'off', 'ok'];
  return cs.filter(Boolean).sort((a, b) => order.indexOf(a!.state) - order.indexOf(b!.state))[0];
};
const deepBadge = (c?: DeepCheck, fallback?: boolean) => {
  if (!c) return conn(fallback);
  if (c.state === 'ok') return <Badge kind="pos">עובד</Badge>;
  if (c.state === 'warn') return <Badge kind="warn">דורש טיפול</Badge>;
  if (c.state === 'error') return <Badge kind="neg">תקלה</Badge>;
  return <Badge>לא מחובר</Badge>;
};

/* ================= WhatsApp / Agent Chat ================= */
export function WhatsApp() {
  const access = getAccess();
  const isOwner = DEMO || access.role === 'owner';
  const waMsgs = useCollection('wa_messages');
  const [localMsgs, setLocalMsgs] = useState<{ id: string; direction: 'in' | 'out'; text: string; at: string; media_path?: string }[]>([
    {
      id: 'welcome',
      direction: 'out',
      text: access.areas.includes('business') || access.areas.includes('invest')
        ? 'היי! אני העוזר החכם שלך במערכת. אפשר לשאול אותי ולעדכן נתונים בתחומים שפתוחים עבורך.'
        : 'היי! אני עוזר הבית החכם 🏠 אפשר להוסיף דרכי קניות, משימות בית, הוצאות או לבדוק מה קרוב השבוע.',
      at: new Date().toISOString(),
    },
  ]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const sorted = isOwner ? [...waMsgs].sort((a, b) => a.at.localeCompare(b.at)) : localMsgs;

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [sorted.length, typing]);

  const send = async (e?: FormEvent, preset?: string) => {
    e?.preventDefault();
    const t = (preset ?? text).trim();
    if (!t || typing) return;
    setText('');
    const now = new Date().toISOString();
    if (isOwner) store.add('wa_messages', { direction: 'in', text: t, at: now, sandbox: true });
    else setLocalMsgs((prev) => [...prev, { id: `u-${Date.now()}`, direction: 'in', text: t, at: now }]);
    setTyping(true);
    // The sandbox runs the same agent core as the webhook, against the data on screen.
    const local = { all: (c: string) => store.all(c as any), add: (c: string, d: any) => store.add(c as any, d), update: (c: string, id: string, p: any) => store.update(c as any, id, p) };
    let reply: string;
    let attachments: { path: string; caption: string }[] = [];
    if (DEMO) reply = await ruleBasedReply(t, local);
    else {
      // Signed in: the real agent (Gemini + tools) on the server, strictly scoped to this user's permissions.
      const history = sorted.slice(-8).map((m: any) => ({ role: m.direction === 'in' ? 'user' : 'model', text: m.text }));
      try {
        const res = await api<{ reply: string; attachments?: { path: string; caption: string }[] }>('/api/whatsapp-webhook?action=chat', { body: { text: t, history } });
        reply = res.reply;
        attachments = res.attachments || [];
      } catch (err: any) {
        reply = isOwner ? await ruleBasedReply(t, local) : (err?.message || 'לא הצלחתי לשלוח הודעה לסוכן.');
      }
    }
    setTimeout(() => {
      if (isOwner) {
        for (const att of attachments) {
          store.add('wa_messages', { direction: 'out', text: att.caption, media_path: att.path, media_type: 'image', at: new Date().toISOString(), sandbox: true });
        }
        store.add('wa_messages', { direction: 'out', text: reply, at: new Date().toISOString(), sandbox: true });
      } else {
        setLocalMsgs((prev) => [
          ...prev,
          ...attachments.map((att, i) => ({ id: `a-${Date.now()}-${i}`, direction: 'out' as const, text: att.caption, media_path: att.path, at: new Date().toISOString() })),
          { id: `m-${Date.now()}`, direction: 'out' as const, text: reply, at: new Date().toISOString() },
        ]);
      }
      setTyping(false);
    }, 350);
  };

  const scopeLabels = [
    access.areas.includes('home') ? 'בית' : '',
    access.areas.includes('business') ? 'עסקים' : '',
    access.areas.includes('invest') ? 'השקעות' : '',
  ].filter(Boolean);

  const chips = isOwner
    ? ['תוסיף לקניות קפה, בננות', 'הוצאה 85 פיצה', 'כמה הוצאנו החודש?', 'מי שילם שכירות?', 'מה מצב הקמפיינים היום?']
    : [
        ...(access.areas.includes('home') ? ['תוסיף לקניות חלב, לחם', 'מה ברשימת הקניות?', 'מה המשימות הפתוחות בבית?', 'כמה הוצאנו החודש?', 'מה קרוב השבוע?'] : []),
        ...(access.areas.includes('business') ? ['מה מצב העסקים החודש?'] : []),
        ...(access.areas.includes('invest') ? ['מי שילם שכירות?'] : []),
      ];

  const can = isOwner
    ? [
        ['להזין', 'קניות, משימות (בית / עסק / נכס), הוצאות, סימון שכירות ששולמה'],
        ['לשלוף', 'רשימת קניות, משימות פתוחות, הוצאות ותקציב, מצב כספי של עסק, מי שילם שכירות, מה קרוב'],
        ['מטא', 'סקירת קמפיינים, השהיה/הפעלה, עדכון תקציב ויצירת מודעות (פיד + סטורי)'],
      ]
    : [
        ['תחומים', scopeLabels.join(' · ') || 'בית'],
        ['הרשאה', access.role === 'viewer' ? 'קריאה בלבד (שאילתות ומידע)' : 'קריאה + הוספת קניות, משימות והוצאות'],
        ['פרטיות', 'השיחה הזו אישית ומוגבלת אך ורק לתחומים שפתוחים עבורך.'],
      ];

  return (
    <>
      <PageHead
        tag="סוכן"
        tone="var(--ink-2)"
        title={isOwner ? 'וואטסאפ וסוכן AI' : 'עוזר הבית · צ׳אט AI'}
        sub={isOwner ? 'כותבים לסוכן בוואטסאפ או כאן, והוא מזין ושולף מהמערכת.' : `גישה מאובטחת לתחומים: ${scopeLabels.join(', ') || 'בית'}.`}
      />
      <Stagger>
        <Card className="flush lg-7 md-12">
          <div className="card-head" style={{ padding: '16px 20px', marginBottom: 0, borderBottom: '1px solid var(--line)' }}>
            <div className="row">
              <span className="avatar"><Bot size={18} /></span>
              <div>
                <h2>{isOwner ? 'ארגז חול' : 'שיחה עם העוזר'}</h2>
                <div className="sub">{isOwner ? 'אותו סוכן, בלי וואטסאפ. משנה נתונים אמיתיים בדשבורד.' : 'מחובר לנתוני הבית שלך בזמן אמת.'}</div>
              </div>
            </div>
          </div>
          <div className="chat" ref={box} aria-live="polite">
            <AnimatePresence initial={false}>
              {sorted.map((m) => (
                <motion.div key={m.id} className={`bubble ${m.direction === 'in' ? 'out' : 'in'}`} initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.22, ease: easeOut }} style={{ transformOrigin: m.direction === 'in' ? 'bottom left' : 'bottom right' }}>
                  {m.media_path && <ReceiptThumb path={m.media_path} wide />}{(!m.media_path || !/^\[(image|document)\]$/.test(m.text)) && m.text && <bdi>{m.text}</bdi>}<time>{shortDate(m.at.slice(0, 10))} · {clock(m.at)}</time>
                </motion.div>
              ))}
              {typing && <motion.div key="typing" className="bubble in muted" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>מקליד…</motion.div>}
            </AnimatePresence>
          </div>
          <div className="chips" style={{ padding: '10px 12px 0' }}>
            {chips.map((s) => <button key={s} className="chip" onClick={() => send(undefined, s)}>{s}</button>)}
          </div>
          <form className="chat-input" onSubmit={send}>
            <input className="input" dir="auto" placeholder="כתוב הודעה לסוכן…" value={text} onChange={(e) => setText(e.target.value)} aria-label="הודעה" enterKeyHint="send" />
            <button className="btn btn-primary" style={{ width: 48, padding: 0, height: 48 }} aria-label="שליחה" disabled={!text.trim()}><Send size={18} style={{ transform: 'scaleX(-1)' }} /></button>
          </form>
        </Card>

        <div className="stack lg-5 md-12">
          <Card className="soft">
            <CardHead title="מה הסוכן יודע לעשות" />
            <dl className="kv" style={{ gridTemplateColumns: '64px 1fr' }}>
              {can.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd style={{ textAlign: 'start', fontWeight: 400 }}>{v}</dd></Fragment>)}
            </dl>
          </Card>
        </div>
      </Stagger>
    </>
  );
}

/* ================= Status ================= */
type Probe = { ok: boolean; ms: number } | 'checking' | undefined;

async function probe(url: string): Promise<{ ok: boolean; ms: number }> {
  const t0 = performance.now();
  if (!DEMO) {
    try {
      // Server-side check when deployed (real status code, no CORS limits).
      const { data } = await supabase!.auth.getSession();
      const r = await fetch(`/api/status-check?url=${encodeURIComponent(url)}`, { headers: { authorization: `Bearer ${data.session?.access_token}` } });
      if (r.ok && r.headers.get('content-type')?.includes('json')) return await r.json();
    } catch { /* fall through to the browser check */ }
  }
  try { await fetch(url, { mode: 'no-cors', cache: 'no-store' }); return { ok: true, ms: Math.round(performance.now() - t0) }; }
  catch { return { ok: false, ms: Math.round(performance.now() - t0) }; }
}

export function Status() {
  const monitors = useCollection('monitors');
  const crud = useCrud('monitors');
  const [live, setLive] = useState<Record<string, Probe>>({});
  const [last, setLast] = useState<Date | null>(null);

  const run = async () => {
    const targets = monitors.filter((m) => m.url);
    setLive((l) => ({ ...l, ...Object.fromEntries(targets.map((m) => [m.id, 'checking' as const])) }));
    await Promise.all(targets.map(async (m) => {
      const res = await probe(m.url);
      setLive((l) => ({ ...l, [m.id]: res }));
      const hist = [...(m.history ?? []).filter((h: any) => h.day !== today()), { day: today(), ok: res.ok, ms: res.ms }].slice(-30);
      store.update('monitors', m.id, { history: hist });
    }));
    setLast(new Date());
  };
  useEffect(() => { void run(); /* on mount only */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const withUrl = monitors.filter((m) => m.url);
  const down = withUrl.filter((m) => { const p = live[m.id]; return p && p !== 'checking' && !p.ok; });
  const pending = monitors.length - withUrl.length;

  return (
    <>
      <PageHead tag="ניטור" tone="var(--ink-2)" title="סטטוס אתרים ומערכות" sub={last ? `נבדק לאחרונה ב־${clock(last.toISOString())}` : 'בודק…'}>
        <button className="btn btn-ghost" onClick={run}><RefreshCw size={15} />בדיקה עכשיו</button>
        <AddButton label="בדיקה חדשה" onClick={() => crud.openNew()} />
      </PageHead>
      <Stagger>
        <Card className={`lg-4 md-12 ${down.length ? '' : 'hero dark'}`} style={down.length ? { background: 'var(--neg-bg)', borderColor: 'transparent' } : { minHeight: 0 }}>
          <div className="row"><span className={`pulse ${down.length ? 'bad' : ''}`} style={down.length ? undefined : { background: 'var(--lime)' }} /><b style={{ fontWeight: 500, fontSize: 18 }}>{down.length ? `${down.length} מערכות לא זמינות` : 'כל המערכות פעילות'}</b></div>
          <p style={{ opacity: 0.8, marginTop: 8, fontSize: 13 }}>{withUrl.length} בדיקות פעילות{pending ? ` · ${pending} מחכות לכתובת` : ''}</p>
        </Card>
        <Card className="soft lg-8 md-12">
          <CardHead title="שיקוף נתונים והמרות מהאתרים" sub="פעיל">
            <Link to="/marketing/sites" className="btn btn-soft btn-sm"><BarChart3 size={14} />עמוד האתרים</Link>
          </CardHead>
          <p className="muted" style={{ fontSize: 14 }}>המסך בודק זמינות וזמן תגובה, וכל אתר תומך גם בקוד הטמעה עצמאי (<bdi className="ltr">/api/t</bdi>) למעקב תנועה בזמן אמת, דפים, מקורות והמרות, לצד Google Analytics ו־Search Console.</p>
        </Card>

        {monitors.map((m) => {
          const p = live[m.id];
          const hist: { day: string; ok: boolean; ms: number }[] = m.history ?? [];
          const up = hist.length ? hist.filter((h) => h.ok).length / hist.length : null;
          const Icon = m.kind === 'אתר' ? Globe : m.kind === 'API' ? Webhook : Server;
          return (
            <Card key={m.id} className="lg-4 md-6" onClick={() => crud.openEdit(m)}>
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div className="row" style={{ minWidth: 0 }}><span className="li-icon"><Icon size={18} /></span><div style={{ minWidth: 0 }}><b style={{ fontWeight: 500, display: 'block' }}>{m.name}</b><span className="meta">{m.owner || m.kind}</span></div></div>
                {!m.url ? <Badge>חסרה כתובת</Badge> : p === 'checking' || !p ? <Badge>בודק…</Badge> : p.ok ? <Badge kind="pos">פעיל</Badge> : <Badge kind="neg">לא זמין</Badge>}
              </div>
              <div className="uptime" style={{ marginTop: 16 }} role="img" aria-label={up != null ? `זמינות ${Math.round(up * 100)}% ב־30 הימים האחרונים` : 'אין היסטוריה'}>
                {Array.from({ length: 30 }, (_, i) => { const h = hist[hist.length - 30 + i]; return <i key={i} className={!h ? 'none' : h.ok ? '' : 'bad'} />; })}
              </div>
              <div className="spread meta" style={{ marginTop: 8 }}>
                <span>{up != null ? `זמינות ${(up * 100).toFixed(up === 1 ? 0 : 1)}%` : 'אין נתונים עדיין'}</span>
                <span className="row" style={{ gap: 8 }}>
                  {m.kind === 'אתר' && (
                    <Link to={`/marketing/sites/${m.id}`} className="badge" onClick={(e) => e.stopPropagation()}>
                      <Code2 size={12} />{m.site_key ? 'אנליטיקס' : 'חיבור קוד'}
                    </Link>
                  )}
                  {p && p !== 'checking' && <span className="row" style={{ gap: 4 }}><Clock size={12} /><span className="ltr num">{p.ms}ms</span></span>}
                </span>
              </div>
            </Card>
          );
        })}
        {monitors.length === 0 && <Card className="lg-12"><Empty icon={Activity} title="אין בדיקות" text="הוסף אתר או מערכת כדי לראות אם הם באוויר." /></Card>}
      </Stagger>
      {crud.sheet}
    </>
  );
}

/* ================= Team ================= */
const ROLE: Record<Role, string> = { owner: 'בעלים', editor: 'עורך', viewer: 'צופה' };
const AREAS: [Permission, string][] = [['home', 'בית'], ['business', 'עסקים'], ['invest', 'השקעות']];
const EXTRAS: [Permission, string, string][] = [
  ['chat', 'צ׳אט עם סוכן AI', 'מוגבל אוטומטית רק לתחומים שפתחת למשתמש'],
  ['meta_campaigns', 'קמפיינים במטא', 'גישה ללוח הקמפיינים והסוכן של אדיג׳יטל'],
  ['status', 'סטטוס מערכות', 'ניטור אתרים וזמינות שרתים'],
];
const ALL_PERMS: [Permission, string][] = [...AREAS, ...EXTRAS.map(([a, l]) => [a, l] as [Permission, string])];

export function Team({ embedded = false }: { embedded?: boolean }) {
  const members = useCollection('members');
  const { user } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Rec | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const [areas, setAreas] = useState<Permission[]>(['home', 'chat']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const me = members.find((m) => m.email === user?.email);
  const isOwner = DEMO || me?.role === 'owner';

  const openInvite = () => {
    setEditing(null);
    setEmail('');
    setName('');
    setRole('editor');
    setAreas(['home', 'chat']);
    setErr('');
    setOpen(true);
  };

  const openEdit = (m: Rec) => {
    if (!isOwner || m.role === 'owner') return;
    setEditing(m);
    setEmail(m.email || '');
    setName(m.name || '');
    setRole((m.role === 'viewer' ? 'viewer' : 'editor') as Role);
    setAreas(Array.isArray(m.areas) ? [...m.areas] : ['home']);
    setErr('');
    setOpen(true);
  };

  const togglePerm = (a: Permission) => setAreas((x) => (x.includes(a) ? x.filter((y) => y !== a) : [...x, a]));

  const resend = async (m: Rec) => {
    try {
      if (!DEMO) await api('/api/invite', { body: { email: m.email, name: m.name, role: m.role, areas: m.areas } });
      toast(`ההזמנה נשלחה שוב אל ${m.email}`);
    } catch (x: any) { toast(x.message); }
  };
  const revoke = async (m: Rec) => {
    try {
      // the server removes the invite, the membership and the card, so access is really gone
      if (DEMO) store.remove('members', m.id); else await api('/api/invite', { method: 'DELETE', body: { email: m.email } });
      toast(`הגישה של ${m.name || m.email} הוסרה`);
    } catch (x: any) { toast(x.message); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const mail = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(mail)) { setErr('כתובת המייל לא תקינה'); return; }
    if (!editing && members.some((m) => m.email === mail)) { setErr('המייל הזה כבר ברשימה'); return; }
    if (!areas.some((a) => ['home', 'business', 'invest'].includes(a))) { setErr('בחר לפחות תחום ראשי אחד (בית / עסקים / השקעות)'); return; }
    setBusy(true); setErr('');
    try {
      if (editing) {
        if (!DEMO) await api('/api/invite', { method: 'PATCH', body: { email: mail, name, role, areas } });
        store.update('members', editing.id, { name: name || editing.name, role, areas });
        toast(`ההרשאות של ${name || mail} עודכנו בהצלחה`);
        setOpen(false);
      } else {
        if (!DEMO) await api('/api/invite', { body: { email: mail, name, role, areas } });
        store.add('members', { email: mail, name: name || mail.split('@')[0], role, areas, status: 'invited', invited_at: today() });
        toast(DEMO ? 'ההזמנה נרשמה (במצב הדגמה לא נשלח מייל)' : `הזמנה נשלחה אל ${mail}`);
        setOpen(false); setEmail(''); setName('');
      }
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };

  return (
    <>
      {!embedded && <PageHead tag="שיתוף" tone="var(--ink-2)" title="צוות ושיתוף" sub="מזמינים במייל ומגדירים בדיוק מה כל משתמש רואה ומקבל.">{isOwner && <button className="btn btn-primary" onClick={openInvite}><UserPlus size={16} />הזמנה במייל</button>}</PageHead>}
      {embedded && isOwner && <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '-4px 0 12px' }}><button className="btn btn-primary" onClick={openInvite}><UserPlus size={16} />הזמנה במייל</button></div>}
      <Stagger>
        <Card className="flush lg-8 md-12">
          <div className="list">
            {members.map((m: Rec) => (
              <div key={m.id} className="li" style={{ cursor: isOwner && m.role !== 'owner' ? 'pointer' : undefined }} onClick={() => openEdit(m)}>
                <span className="avatar">{(m.name || m.email).slice(0, 1)}</span>
                <div className="li-main"><div className="li-title">{m.name}</div><div className="li-meta"><span className="ltr">{m.email}</span></div>
                  <div className="chips" style={{ marginTop: 6 }}>
                    {m.role === 'owner'
                      ? <span className="badge">גישה מלאה לכל המערכת</span>
                      : ALL_PERMS.filter(([a]) => m.areas?.includes(a)).map(([a, l]) => <span key={a} className="badge">{l}</span>)}
                  </div>
                </div>
                <div className="li-end" onClick={(e) => e.stopPropagation()}>
                  {m.status === 'invited' ? <Badge kind="warn">הזמנה ממתינה</Badge> : <Badge kind={m.role === 'owner' ? 'info' : 'none'} icon={false}>{ROLE[m.role as Role]}</Badge>}
                  {isOwner && m.role !== 'owner' && <button className="icon-btn bare" aria-label={`עריכת הרשאות ${m.name}`} title="עריכת הרשאות" onClick={() => openEdit(m)}><Pencil size={15} /></button>}
                  {isOwner && m.status === 'invited' && <button className="icon-btn bare" aria-label={`שליחה חוזרת אל ${m.name}`} title="שליחת ההזמנה שוב" onClick={() => void resend(m)}><Send size={15} /></button>}
                  {isOwner && m.role !== 'owner' && <button className="icon-btn bare" aria-label={`הסרת ${m.name}`} onClick={() => void revoke(m)}><Trash2 size={15} /></button>}
                </div>
              </div>
            ))}
          </div>
          {members.length <= 1 && <Empty icon={Users} title="רק אתה כאן בינתיים" text="הזמן בן/בת זוג לניהול הבית, רואה חשבון לעסקים או מנהל נכסים להשקעות." action={isOwner ? <button className="btn btn-primary" onClick={openInvite}><UserPlus size={16} />הזמנה במייל</button> : undefined} />}
        </Card>
        <Card className="soft lg-4 md-12" style={{ alignSelf: 'start' }}>
          <CardHead title="הרשאות" />
          <dl className="kv" style={{ gridTemplateColumns: '56px 1fr' }}>
            <dt>בעלים</dt><dd style={{ textAlign: 'start', fontWeight: 400 }}>הכול, כולל הזמנות, וואטסאפ והגדרות</dd>
            <dt>עורך</dt><dd style={{ textAlign: 'start', fontWeight: 400 }}>הוספה ועריכה רק בתחומים שנפתחו לו</dd>
            <dt>צופה</dt><dd style={{ textAlign: 'start', fontWeight: 400 }}>קריאה בלבד (גם בצ׳אט AI)</dd>
          </dl>
          <p className="meta" style={{ marginTop: 14 }}>לחץ על כל משתמש ברשימה כדי לשנות לו הרשאות בכל רגע. כשפותחים <b>צ׳אט עם סוכן AI</b>, הסוכן מוגבל אוטומטית בשרת רק לתחומים שסימנת עבור אותו משתמש.</p>
        </Card>
      </Stagger>

      <Sheet open={open} onClose={() => setOpen(false)} title={editing ? `הרשאות · ${editing.name || editing.email}` : 'הזמנה לדשבורד'}>
        <form onSubmit={submit} style={{ display: 'contents' }} noValidate>
          <div className="sheet-body">
            <div className="form">
              <label className="field full"><span>מייל</span><input className="input" type="email" dir="ltr" style={{ textAlign: 'right' }} value={email} disabled={Boolean(editing)} onChange={(e) => { setEmail(e.target.value); setErr(''); }} placeholder="name@example.com" /></label>
              <label className="field full"><span>שם</span><input className="input" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
              <div className="field full"><span>תפקיד</span><div className="chips">{(['editor', 'viewer'] as Role[]).map((r) => <button type="button" key={r} className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>{ROLE[r]}</button>)}</div></div>
              <div className="field full">
                <span>גישה לתחומים</span>
                <div className="chips">{AREAS.map(([a, l]) => <button type="button" key={a} className="chip" aria-pressed={areas.includes(a)} onClick={() => togglePerm(a)}>{areas.includes(a) && <Check size={14} />}{l}</button>)}</div>
              </div>
              <div className="field full">
                <span>יכולות ומסכים נוספים</span>
                <div className="stack" style={{ gap: 8, marginTop: 4 }}>
                  {EXTRAS.map(([a, label, hint]) => {
                    const on = areas.includes(a);
                    return (
                      <div key={a} className="spread" style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--bg-soft)', gap: 10 }}>
                        <div>
                          <div style={{ fontWeight: 500, fontSize: 13 }}>{label}</div>
                          <div className="meta" style={{ fontSize: 11.5 }}>{hint}</div>
                        </div>
                        <Toggle checked={on} onChange={() => togglePerm(a)} label={label} />
                      </div>
                    );
                  })}
                </div>
              </div>
              {err && <small className="neg full" role="alert">{err}</small>}
            </div>
          </div>
          <div className="sheet-foot"><span className="grow" /><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>ביטול</button><button className="btn btn-primary" disabled={busy}>{editing ? <Check size={16} /> : <Mail size={16} />}{busy ? 'שומר…' : editing ? 'שמירת הרשאות' : 'שליחת הזמנה'}</button></div>
        </form>
      </Sheet>
    </>
  );
}

/* ================= Settings ================= */
async function fileToAvatar(f: File): Promise<string> {
  const bmp = await createImageBitmap(f);
  const side = Math.min(bmp.width, bmp.height);
  const size = 192;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.85);
}

function ProfileCard() {
  const { user } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [photo, setPhoto] = useState<string | undefined>(user?.avatar);
  const [busy, setBusy] = useState(false);

  const pick = async (f?: File) => {
    if (!f) return;
    try { setPhoto(await fileToAvatar(f)); } catch { toast('התמונה לא נטענה'); }
  };
  const save = async () => {
    if (!supabase) { toast('במצב הדגמה השינויים לא נשמרים'); return; }
    const newEmail = email.trim().toLowerCase();
    if (!name.trim()) { toast('צריך שם'); return; }
    if (!/^\S+@\S+\.\S+$/.test(newEmail)) { toast('כתובת המייל לא תקינה'); return; }
    setBusy(true);
    try {
      const attrs: { email?: string; data: Record<string, unknown> } = { data: { name: name.trim(), avatar: photo ?? null } };
      if (newEmail !== user?.email) attrs.email = newEmail;
      const { error } = await supabase.auth.updateUser(attrs);
      if (error) throw error;
      toast(attrs.email ? 'נשלח אישור למייל החדש. המייל יתעדכן אחרי האישור' : 'הפרופיל נשמר');
    } catch (e) { toast((e as Error).message || 'השמירה נכשלה'); } finally { setBusy(false); }
  };

  const photoDrop = useFileDrop((fl) => void pick(fl[0]));
  return (
    <Card className="lg-12">
      <CardHead title="הפרופיל שלי" sub="השם, המייל והתמונה שרואים אחרים בדשבורד" />
      <div className="row wrap" style={{ gap: 18, alignItems: 'center' }}>
        <span className="avatar" style={{ width: 72, height: 72, fontSize: 26, overflow: 'hidden' }}>
          {photo ? <img src={photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (name || '?').slice(0, 1)}
        </span>
        <div className={`row wrap${photoDrop.over ? ' drop-over' : ''}`} style={{ gap: 8, borderRadius: 16 }} {...photoDrop.bind}>
          <label className="btn btn-soft btn-sm" style={{ cursor: 'pointer' }}>
            <ScanLine size={15} />העלאת תמונה
            <input type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
          </label>
          {photo && <button className="btn btn-ghost btn-sm" onClick={() => setPhoto(undefined)}><Trash2 size={14} />הסרה</button>}
        </div>
      </div>
      <div className="form" style={{ marginTop: 16 }}>
        <label className="field"><span>שם</span><input className="input" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>מייל</span><input className="input ltr" type="email" dir="ltr" style={{ textAlign: 'right' }} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      </div>
      <p className="meta" style={{ marginTop: 10 }}>שינוי מייל דורש אישור ממייל החדש. הכניסה נשארת בקוד חד-פעמי למייל, בלי סיסמה.</p>
      <div style={{ marginTop: 14 }}><button className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'שומר…' : 'שמירה'}</button></div>
    </Card>
  );
}

function MetaWaReportCard() {
  const toast = useToast();
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5]);
  const [hour, setHour] = useState(8);
  const [phone, setPhone] = useState('');
  const [includeRecommendations, setIncludeRecommendations] = useState(true);
  const [lastSentDate, setLastSentDate] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  const DOW = [
    [0, 'א׳'],
    [1, 'ב׳'],
    [2, 'ג׳'],
    [3, 'ד׳'],
    [4, 'ה׳'],
    [5, 'ו׳'],
    [6, 'ש׳'],
  ] as const;

  useEffect(() => {
    if (DEMO) return;
    api<any>('/api/marketing?source=wa_schedule')
      .then((s) => {
        if (s && typeof s.enabled === 'boolean') {
          setEnabled(s.enabled);
          if (Array.isArray(s.days)) setDays(s.days);
          if (typeof s.hour === 'number') setHour(s.hour);
          if (typeof s.phone === 'string') setPhone(s.phone);
          if (typeof s.includeRecommendations === 'boolean') setIncludeRecommendations(s.includeRecommendations);
          if (s.lastSentDate) setLastSentDate(s.lastSentDate);
        }
      })
      .catch(() => null);
  }, []);

  const toggleDay = (d: number) =>
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));

  const save = async () => {
    if (DEMO) { toast('נשמר במצב הדגמה'); return; }
    setSaving(true);
    try {
      await api('/api/marketing', {
        method: 'POST',
        body: { action: 'save_wa_schedule', enabled, days, hour, phone, includeRecommendations },
      });
      toast('הגדרות דוח הבוקר לוואטסאפ נשמרו');
    } catch (e: any) {
      toast(e.message || 'השמירה נכשלה');
    } finally {
      setSaving(false);
    }
  };

  const sendNow = async () => {
    if (DEMO) { toast('במצב הדגמה לא נשלחת הודעת וואטסאפ אמיתית'); return; }
    setSending(true);
    try {
      const r = await api<{ sent: boolean; to?: string }>('/api/marketing', {
        method: 'POST',
        body: { action: 'send_wa_report_now' },
      });
      toast(r.sent ? `דוח אתמול נשלח לוואטסאפ (${r.to || 'המספר הראשי'})` : 'הדוח לא נשלח');
    } catch (e: any) {
      toast(e.message || 'שליחת הדוח נכשלה');
    } finally {
      setSending(false);
    }
  };

  return (
    <Card className="lg-12">
      <CardHead title="דוח קמפיינים יומי לוואטסאפ (אדיג׳יטל)" sub="סיכום ביצועי אתמול של כל החשבונות הפעילים במטא + המלצות דחופות ישירות לוואטסאפ">
        <Badge kind={enabled ? 'pos' : 'none'} icon={false}>{enabled ? 'פעיל' : 'כבוי'}</Badge>
      </CardHead>

      <div className="stack" style={{ gap: 14 }}>
        <label className="switch">
          <span className="row"><Megaphone size={16} />שליחה אוטומטית בבוקר לוואטסאפ</span>
          <Toggle checked={enabled} onChange={setEnabled} label="שליחה אוטומטית בבוקר לוואטסאפ" />
        </label>

        <div className="field">
          <span>ימי שליחה (ברירת מחדל: ראשון עד שישי)</span>
          <div className="chips">
            {DOW.map(([num, label]) => (
              <button
                key={num}
                type="button"
                className="chip"
                aria-pressed={days.includes(num)}
                onClick={() => toggleDay(num)}
              >
                {days.includes(num) && <Check size={13} />}
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="form">
          <label className="field">
            <span>שעת שליחה מועדפת (שעון ישראל)</span>
            <select className="select" value={hour} onChange={(e) => setHour(Number(e.target.value))}>
              {[6, 7, 8, 9, 10, 11, 12].map((h) => (
                <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
              ))}
            </select>
            <small>ה־Cron היומי של השרת רץ בבוקר (סביב 07:10–08:10 שעון ישראל) ושולח אוטומטית בימים שסימנת.</small>
          </label>

          <label className="field">
            <span>מספר יעד לוואטסאפ (אופציונלי)</span>
            <input
              className="input ltr"
              dir="ltr"
              style={{ textAlign: 'right' }}
              placeholder="97250... (ריק = המספר הראשי ב-Kapso)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <small>השאר ריק כדי לשלוח למספר הראשון ב־WHATSAPP_ALLOWED_NUMBERS.</small>
          </label>
        </div>

        <label className="switch">
          <span className="row"><Bot size={16} />כלול המלצות פעולה דחופות בדוח הבוקר</span>
          <Toggle checked={includeRecommendations} onChange={setIncludeRecommendations} label="כלול המלצות פעולה דחופות" />
        </label>

        <div className="row wrap" style={{ gap: 10, marginTop: 4 }}>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'שומר…' : 'שמירת הגדרות'}
          </button>
          <button type="button" className="btn btn-soft" disabled={sending} onClick={() => void sendNow()}>
            <Send size={15} />{sending ? 'מפיק ושולח…' : 'שלח דוח אתמול לוואטסאפ עכשיו'}
          </button>
          {lastSentDate && <span className="meta">נשלח אוטומטית לאחרונה: {lastSentDate}</span>}
        </div>
      </div>
    </Card>
  );
}

export function SettingsPage() {
  const prefs = usePrefs();
  const health = useHealth();
  const hook = useKapsoHook();
  const google = useGoogle(today(), addDays(today(), 30));
  const [remOpen, setRemOpen] = useState(false);
  const toast = useToast();
  const dark = isDark();
  const monitors = useCollection('monitors');
  const trackedSites = monitors.filter((m) => m.kind === 'אתר' && m.site_key).length;
  const deep = useDeepHealth();
  const rows: { icon: typeof Server; name: string; desc: string; env: string; ok: boolean; to?: string; action?: string; keys?: string[] }[] = [
    { icon: Server, name: 'Supabase', keys: ['supabase'], desc: 'בסיס נתונים, משתמשים והרשאות, אחסון תמונות (טבלאות gd_*)', env: 'VITE_SUPABASE_URL · VITE_SUPABASE_ANON_KEY · SUPABASE_SERVICE_ROLE_KEY', ok: !DEMO },
    { icon: Mail, name: 'Resend', keys: ['mail'], desc: 'שליחת קוד הכניסה (OTP) והזמנות במייל', env: 'RESEND_API_KEY · MAIL_FROM · OWNER_EMAIL', ok: !!health?.mail },
    { icon: MessageCircle, name: 'Kapso · WhatsApp', keys: ['kapso', 'wa_templates'], desc: 'קבלה ושליחה של הודעות וואטסאפ לסוכן', env: 'KAPSO_API_KEY · KAPSO_PHONE_NUMBER_ID · KAPSO_WEBHOOK_SECRET', ok: !!health?.kapso, to: '/whatsapp', action: 'וואטסאפ' },
    { icon: BellRing, name: 'התראות פוש', keys: ['push'], desc: 'התראות לטלפון מהאפליקציה המותקנת, כל בוקר ובזמן אמת כשאתר נופל', env: 'VAPID_PUBLIC_KEY · VAPID_PRIVATE_KEY · CRON_SECRET', ok: !!health?.push && !!health?.cron, to: '/notifications', action: 'התראות' },
    { icon: ScanLine, name: 'Gemini', keys: ['gemini'], desc: 'הבנת שפה חופשית לסוכן וסריקת קבלות אוטומטית', env: 'GEMINI_API_KEY', ok: !!health?.gemini },
    { icon: Megaphone, name: 'Meta · פייסבוק ואינסטגרם', keys: ['meta', 'meta_ads'], desc: 'חשיפה ממומנת ואורגנית, קמפיינים, קליקים ועוקבים', env: 'META_ACCESS_TOKEN · META_AD_ACCOUNT_ID · META_PAGE_ID · META_APP_SECRET', ok: !!health?.meta, to: '/marketing', action: 'שיווק' },
    { icon: Code2, name: 'מעקב אתרים והמרות (סקריפט הטמעה)', keys: ['sites_tracker'], desc: `תנועה בזמן אמת, דפים, מקורות, מכשירים והמרות בכל אתר${trackedSites ? ` · ${trackedSites} אתרים עם קוד` : ''}`, env: '/api/t?s=<site_key>', ok: DEMO || !!health?.sites_tracker, to: '/marketing/sites', action: 'ניהול אתרים' },
    { icon: BarChart3, name: 'Google Analytics & Search Console', keys: ['google_analytics'], desc: 'חיפושים בגוגל (קליקים, הופעות, מיקום) ונתוני GA4 משלימים', env: 'GOOGLE_SERVICE_ACCOUNT_JSON', ok: !!health?.google_analytics, to: '/marketing/sites', action: 'אתרים' },
    { icon: CalendarDays, name: 'Google Calendar', keys: ['google_calendar'], desc: 'סנכרון דו־כיווני של אירועים ומשימות עם היומן האישי', env: 'GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET', ok: !!health?.google_calendar || !!google.status?.connected, to: '/planner', action: 'יומן' },
    { icon: Clock, name: 'משימות מתוזמנות', desc: 'דוח בוקר, תזכורות בווטסאפ ובמייל, התראות וטעינת נתוני קמפיינים', env: 'CRON_SECRET · REMINDERS_KEY', ok: !!health?.cron, keys: ['cron'] },
    { icon: Plus, name: 'מערכות העסקים (Buyz, מורנינג)', keys: ['business'], desc: 'הכנסות שנמשכות אוטומטית לכל עסק. המפתחות מוזנים למטה, ב"חיבורי המערכות"', env: 'INTEGRATIONS_KEY', ok: !DEMO },
  ];
  return (
    <>
      <PageHead tag="מערכת" tone="var(--ink-2)" title="הגדרות וחיבורים" />
      <Stagger className="grid">
        <ProfileCard />
        <SecurityCard />
      </Stagger>
      <Stagger>
        <Card className="flush lg-8 md-12">
          <div className="card-head" style={{ padding: '20px 20px 4px', marginBottom: 0 }}><div><h2>חיבורים</h2><div className="sub">{deep.d ? 'כל חיבור נבדק עכשיו מול השירות עצמו' : 'מפתחות מוגדרים כמשתני סביבה בשרת (Vercel), לא נשמרים בדפדפן'}</div></div>{!DEMO && <button className="btn btn-ghost btn-sm" disabled={deep.busy} onClick={deep.run}><RefreshCw size={14} />{deep.busy ? 'בודק…' : 'בדוק שוב'}</button>}</div>
          <div className="list">
            {rows.map((r) => (
              <div key={r.name} className="li" style={{ alignItems: 'flex-start', paddingBlock: 14 }}>
                <span className="li-icon"><r.icon size={18} /></span>
                <div className="li-main"><div className="li-title">{r.name}</div><div className="li-meta">{r.desc}</div>
                  {deep.d && r.keys?.map((k) => deep.d![k] && <div key={k} className="meta" style={{ marginTop: 4, color: deep.d![k].state === 'error' ? 'var(--neg)' : deep.d![k].state === 'warn' ? 'var(--warn, var(--ink-2))' : undefined }}><bdi>{deep.d![k].detail}</bdi></div>)}
                  <div className="meta ltr" style={{ marginTop: 4, textAlign: 'right', wordBreak: 'break-word' }}>{r.env}</div></div>
                <div className="li-end" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                  {deep.d && r.keys?.map((k) => deep.d![k]?.fix).filter((f, i, a) => f && a.findIndex((x) => x?.label === f.label) === i).map((f) => <FixButton key={f!.label} fix={f!} onDone={deep.run} google={google} hook={hook} />)}
                  {deep.d && r.keys ? deepBadge(worst(r.keys.map((k) => deep.d![k])), r.ok) : deep.d === undefined && !DEMO ? <span className="meta">בודק…</span> : conn(r.ok)}
                  {r.to && <Link to={r.to} className="meta" style={{ textDecoration: 'underline' }}>{r.action}</Link>}
                </div>
              </div>
            ))}
          </div>
        </Card>
        <div className="stack lg-4 md-12">
          <Card>
            <CardHead title="תצוגה" />
            <div className="stack" style={{ gap: 10 }}>
              <label className="switch"><span className="row">{dark ? <Moon size={16} /> : <Sun size={16} />}מצב כהה</span><Toggle checked={dark} onChange={(v) => setPrefs({ theme: v ? 'dark' : 'light' })} label="מצב כהה" /></label>
              <label className="switch"><span className="row">{prefs.hide ? <EyeOff size={16} /> : <Eye size={16} />}הסתרת סכומים</span><Toggle checked={prefs.hide} onChange={(v) => setPrefs({ hide: v })} label="הסתרת סכומים" /></label>
            </div>
          </Card>
          {DEMO && (
            <Card className="soft">
              <Kpi label="מצב הדגמה" value={<span style={{ fontSize: 18 }}>נתוני דוגמה בדפדפן הזה</span>} />
              <p className="meta" style={{ marginBlock: 10 }}>כל שינוי נשמר מקומית בלבד. אחרי חיבור Supabase הנתונים עוברים לענן ומשותפים לכל המוזמנים.</p>
              <button className="btn btn-ghost btn-sm" onClick={() => { resetDemo(); toast('נתוני הדוגמה אופסו'); }}><RotateCcw size={14} />איפוס נתוני הדוגמה</button>
            </Card>
          )}
        </div>
      </Stagger>

      <div id="systems" className="card-head" style={{ marginTop: 28, marginBottom: 12, padding: '0 4px', scrollMarginTop: 80 }}><div><h2>חיבורי המערכות</h2><div className="sub">המפתחות של Buyz ומורנינג, במקום אחד לכל המערכת</div></div></div>
      <Stagger className="grid"><SystemConnections /></Stagger>

      <div id="biz" style={{ scrollMarginTop: 80 }}><BizSettings /></div>

      <div className="card-head" style={{ marginTop: 28, marginBottom: 12, padding: '0 4px' }}><div><h2>יומן ותזכורות</h2><div className="sub">היומן של Google, והמיילים שנשלחים לאנשים שצוותו למשימות</div></div></div>
      <Stagger className="grid">
        <GoogleCard g={google} />
        <RemindersCard onEdit={() => setRemOpen(true)} />
      </Stagger>
      <ReminderSheet open={remOpen} onClose={() => setRemOpen(false)} />

      <div className="card-head" style={{ marginTop: 28, marginBottom: 12, padding: '0 4px' }}><div><h2>וואטסאפ · Kapso</h2><div className="sub">חיבור הסוכן לוואטסאפ, והמספרים שמורשים לדבר איתו</div></div></div>
      <Stagger className="grid">
        <MetaWaReportCard />
        <Card className="lg-12">
          <CardHead title="חיבור Kapso">{health === undefined ? <span className="meta">בודק…</span> : conn(health?.kapso && health?.kapso_webhook)}</CardHead>
          <div className="list no-top inset">
            <div className="li"><span className="li-icon"><KeyRound size={18} /></span><div className="li-main"><div className="li-title">מפתח API ומספר</div><div className="li-meta ltr">KAPSO_API_KEY · KAPSO_PHONE_NUMBER_ID</div></div>{conn(health?.kapso)}</div>
            <div className="li"><span className="li-icon"><Webhook size={18} /></span><div className="li-main"><div className="li-title">Webhook נכנס</div><div className="li-meta">{hook.err || (hook.st?.registered ? 'רשום ב-Kapso, הודעות מגיעות לסוכן' : 'עוד לא רשום ב-Kapso')}</div></div>{hook.st?.registered ? conn(true) : hook.st ? <button className="btn btn-primary" style={{ height: 36, padding: '0 14px' }} disabled={hook.busy} onClick={hook.register}>{hook.busy ? 'רושם…' : 'חבר'}</button> : conn(false)}</div>
            <div className="li"><span className="li-icon"><ShieldCheck size={18} /></span><div className="li-main"><div className="li-title">מספרים מורשים</div><div className="li-meta">רק מספרים ברשימה יכולים לדבר עם הסוכן</div></div><Badge>{health?.allowed_numbers ?? 0}</Badge></div>
            <div className="li"><span className="li-icon"><Bot size={18} /></span><div className="li-main"><div className="li-title">מוח הסוכן (Gemini)</div><div className="li-meta">בלי מפתח הסוכן עובד לפי פקודות קבועות</div></div>{conn(health?.gemini)}</div>
          </div>
        </Card>
      </Stagger>

      <div className="card-head" style={{ marginTop: 28, marginBottom: 12, padding: '0 4px' }}><div><h2>שיתוף</h2><div className="sub">בחר מי רואה מה: בית, עסקים או השקעות, לכל אחד בנפרד</div></div></div>
      <Team embedded />
    </>
  );
}
