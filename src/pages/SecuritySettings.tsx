import { useEffect, useMemo, useState } from 'react';
import { Briefcase, Building2, EyeOff, Home, Lock, ShieldCheck } from 'lucide-react';
import { ALWAYS_PROTECTED, PROTECT_ITEMS, type ProtectItem } from '../../shared/protect';
import { DEMO } from '../lib/config';
import { passkeyError, requireStepUp, savePolicy, useSecurity } from '../lib/security';
import { Badge, Card, CardHead, PageHead, Stagger, Toggle } from '../ui/kit';
import { useToast } from '../ui/overlay';

const AREAS: { key: ProtectItem['area']; title: string; icon: typeof Home }[] = [
  { key: 'invest', title: 'השקעות ונכסים', icon: Building2 },
  { key: 'business', title: 'עסקים', icon: Briefcase },
  { key: 'home', title: 'בית', icon: Home },
];

/** Settings → הגדרות אבטחה: the owner picks what opens only after a second verification. */
export function SecuritySettings() {
  const sec = useSecurity();
  const toast = useToast();
  const owner = DEMO || sec.role === 'owner';
  const [locked, setLocked] = useState<string[]>(sec.policy.locked);
  const [mask, setMask] = useState(sec.policy.mask_amounts);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setLocked(sec.policy.locked); setMask(sec.policy.mask_amounts); }, [sec.policy]);

  const isOn = (i: ProtectItem) => i.collections.every((c) => locked.includes(c));
  const flip = (i: ProtectItem, v: boolean) =>
    setLocked((cur) => v ? [...new Set([...cur, ...i.collections])] : cur.filter((c) => !i.collections.includes(c)));
  const dirty = useMemo(() => mask !== sec.policy.mask_amounts || [...locked].sort().join() !== [...sec.policy.locked].sort().join(), [locked, mask, sec.policy]);
  const count = PROTECT_ITEMS.filter(isOn).length;

  const save = async () => {
    if (DEMO) { toast('בדמו אין שינוי הגדרות אבטחה'); return; }
    if (!(await requireStepUp('כדי לשנות מה מוגן'))) return;
    setBusy(true);
    try { await savePolicy({ locked, mask_amounts: mask }); toast('נשמר. השינוי חל מיד על כל המשתמשים.'); }
    catch (e: any) { toast(passkeyError(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHead tag="מערכת" tone="var(--ink-2)" title="הגדרות אבטחה"
        sub={<>{count} סוגי מידע נפתחים רק אחרי אימות נוסף: <bdi>Face ID</bdi>, אפליקציית אימות או קוד במייל</>} />
      <Stagger className="grid">
        {AREAS.map((a) => (
          <Card key={a.key} className="lg-6 md-12">
            <CardHead title={<span className="row" style={{ gap: 8 }}><a.icon size={18} />{a.title}</span>} />
            <div className="list">
              {PROTECT_ITEMS.filter((i) => i.area === a.key).map((i) => (
                <label key={i.key} className="li" style={{ cursor: owner ? 'pointer' : 'default' }}>
                  <span className="li-icon">{isOn(i) ? <Lock size={17} /> : <ShieldCheck size={17} style={{ opacity: 0.35 }} />}</span>
                  <div className="li-main"><div className="li-title">{i.label}</div><div className="li-meta">{i.hint}</div></div>
                  <div className="li-end">{owner ? <Toggle checked={isOn(i)} onChange={(v) => flip(i, v)} label={i.label} /> : isOn(i) ? <Badge kind="info">מוגן</Badge> : null}</div>
                </label>
              ))}
            </div>
          </Card>
        ))}

        <Card className="lg-6 md-12">
          <CardHead title={<span className="row" style={{ gap: 8 }}><EyeOff size={18} />סכומים</span>} />
          <label className="li" style={{ cursor: owner ? 'pointer' : 'default' }}>
            <div className="li-main"><div className="li-title">הסתרת כל הסכומים עד אימות</div>
              <div className="li-meta">דמי שכירות, הכנסות, הוצאות ויתרות יוסתרו עד שתאמת. זו הסתרה בתצוגה; כדי שהמידע עצמו לא יגיע למכשיר, נועלים אותו למעלה.</div></div>
            <div className="li-end">{owner ? <Toggle checked={mask} onChange={setMask} label="הסתרת סכומים עד אימות" /> : mask ? <Badge kind="info">פעיל</Badge> : null}</div>
          </label>
          <div className="divider" />
          <div className="meta" style={{ marginBottom: 6 }}>תמיד מוגן, בלי קשר לבחירה:</div>
          <ul className="muted" style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
            {ALWAYS_PROTECTED.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </Card>

        <Card className="lg-12">
          <p className="muted" style={{ marginTop: 0 }}>
            מידע נעול נחסם במסד הנתונים עצמו: בלי אימות ב־15 הדקות האחרונות הוא לא נשלח למכשיר בכלל, גם לא לחברי צוות אחרים,
            והסוכן בוואטסאפ ובצ׳אט לא יכול לקרוא אותו. כשהאימות פג, האפליקציה שוכחת אותו.
          </p>
          {owner
            ? <button className="btn btn-primary" disabled={busy || !dirty} onClick={() => void save()}><ShieldCheck size={16} />{busy ? 'שומר…' : dirty ? 'שמירה' : 'נשמר'}</button>
            : <p className="meta">רק הבעלים יכול לשנות את ההגדרות האלה.</p>}
        </Card>
      </Stagger>
    </>
  );
}
