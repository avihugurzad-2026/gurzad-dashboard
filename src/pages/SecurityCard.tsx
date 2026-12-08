import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { Link } from 'react-router-dom';
import { ChevronLeft, Fingerprint, KeyRound, Lock, LogOut, Mail, ShieldCheck, SlidersHorizontal, Smartphone, Trash2, Unlock } from 'lucide-react';
import { DEMO } from '../lib/config';
import { supabase } from '../lib/supabase';
import { clock, iso, shortDate } from '../lib/format';
import {
  addPasskey, enableTotp, localPasskeys, lockNow, passkeyError, passkeysSupported, removeFactor, requireStepUp, signOutEverywhere, startTotp,
  useSecurity, type Factor,
} from '../lib/security';
import { Badge, Card, CardHead } from '../ui/kit';
import { Sheet, useToast } from '../ui/overlay';
import { useAuth } from '../auth/AuthProvider';

const EVENT_LABEL: Record<string, string> = {
  'verify-passkey': 'אימות עם Face ID / Touch ID', 'verify-totp': 'אימות עם אפליקציית אימות', 'verify-email': 'אימות עם קוד במייל',
  'passkey-login': 'כניסה עם Face ID / Touch ID', 'factor-added': 'נוספה דרך אימות', 'factor-removed': 'הוסרה דרך אימות',
  'signout-all': 'התנתקות מכל המכשירים', 'totp-enable': 'הגדרת אפליקציית אימות',
};
type LogRow = { id: string; event: string; ok: boolean; created_at: string; user_agent?: string; ip?: string };

/** A rough device name from the browser string, enough to recognise "that was me". */
const device = (ua = '') => /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'דפדפן';
/** Timestamps (created_at…) → the local calendar day that shortDate expects; a full timestamp there is an Invalid Date and throws. */
const day = (ts?: string | null) => (ts ? shortDate(iso(new Date(ts))) : '—');
const defaultPasskeyName = () => { const d = device(navigator.userAgent); return d === 'iPhone' || d === 'iPad' ? `Face ID · ${d}` : d === 'Mac' ? 'Touch ID · Mac' : `מפתח גישה · ${d}`; };

export function SecurityCard() {
  const sec = useSecurity();
  const toast = useToast();
  const { signOut } = useAuth();
  const [busy, setBusy] = useState('');
  const [totp, setTotp] = useState<{ id: string; secret: string; uri: string } | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const canPasskey = passkeysSupported();
  const hereKeys = localPasskeys();

  const loadLog = useCallback(async () => {
    if (DEMO || !supabase) { setLog([]); return; }
    const { data } = await supabase.from('gd_security_log').select('id, event, ok, created_at, user_agent, ip').order('created_at', { ascending: false }).limit(12);
    setLog((data as LogRow[]) ?? []);
  }, []);
  useEffect(() => { void loadLog(); }, [loadLog, sec.factors.length]);

  const guarded = async (key: string, reason: string, fn: () => Promise<void>) => {
    if (DEMO) { toast('בדמו אין שינוי הגדרות אבטחה'); return; }
    if (!(await requireStepUp(reason))) return;
    setBusy(key);
    try { await fn(); } catch (e: any) { toast(passkeyError(e)); } finally { setBusy(''); }
  };

  const onAddPasskey = () => guarded('passkey', 'כדי להוסיף Face ID / Touch ID', async () => {
    await addPasskey(defaultPasskeyName());
    toast('נשמר. מעכשיו אפשר להיכנס ולאמת בנגיעה.');
  });
  const onAddTotp = () => guarded('totp', 'כדי להוסיף אפליקציית אימות', async () => { setTotp(await startTotp()); });
  const onRemove = (f: Factor) => guarded(f.id, 'כדי להסיר דרך אימות', async () => { await removeFactor(f.id); toast('הוסר'); });
  const onSignOutAll = async () => {
    if (DEMO) { toast('בדמו אין חיבור לשרת'); return; }
    if (!confirm('לנתק את החשבון מכל המכשירים, כולל זה? תצטרך להיכנס מחדש.')) return;
    setBusy('all');
    try { await signOutEverywhere(); } catch (e: any) { toast(e?.message || 'ההתנתקות נכשלה'); await signOut(); } finally { setBusy(''); }
  };

  const until = sec.until > Date.now() ? new Date(sec.until).toISOString() : null;
  return (
    <Card className="lg-12">
      <CardHead title="אבטחה וכניסה" sub="המידע שבחרת להגן עליו, הרשאות וחיבורים נפתחים רק אחרי אימות נוסף">
        {sec.elevated && !DEMO
          ? <button className="btn btn-soft btn-sm" onClick={() => void lockNow().then(() => toast('ננעל'))}><Lock size={14} />נעילה עכשיו</button>
          : !DEMO && <button className="btn btn-primary btn-sm" onClick={() => void requireStepUp('כדי לפתוח מידע רגיש')}><Unlock size={14} />אימות</button>}
      </CardHead>
      <p className="row" style={{ gap: 8, marginTop: 0 }}>
        <ShieldCheck size={16} />
        {DEMO ? 'מצב הדגמה: האימות הנוסף פעיל רק במערכת האמיתית.' : until ? <>מאומת במכשיר הזה עד <b className="num">{clock(until)}</b></> : 'לא מאומת כרגע במכשיר הזה'}
      </p>

      <Link to="/settings/security" className="li" style={{ marginTop: 8, textDecoration: 'none', color: 'inherit' }}>
        <span className="li-icon"><SlidersHorizontal size={18} /></span>
        <div className="li-main"><div className="li-title">הגדרות אבטחה</div><div className="li-meta">בוחרים מה נפתח רק אחרי אימות: שוכרים, דמי שכירות, חשבוניות, סכומים ועוד · {sec.policy.locked.length ? 'פעיל' : 'כבוי'}</div></div>
        <div className="li-end"><ChevronLeft size={18} /></div>
      </Link>
      <div className="list" style={{ marginTop: 8 }}>
        <div className="li">
          <span className="li-icon"><Mail size={18} /></span>
          <div className="li-main"><div className="li-title">קוד במייל</div><div className="li-meta">תמיד זמין. קוד חד־פעמי לכתובת שאיתה נכנסת.</div></div>
          <div className="li-end"><Badge kind="pos">פעיל</Badge></div>
        </div>
        {sec.factors.map((f) => (
          <div key={f.id} className="li">
            <span className="li-icon">{f.kind === 'passkey' ? <Fingerprint size={18} /> : <Smartphone size={18} />}</span>
            <div className="li-main">
              <div className="li-title">{f.label || (f.kind === 'passkey' ? 'מפתח גישה' : 'אפליקציית אימות')}</div>
              <div className="li-meta">{f.kind === 'passkey' ? `Face ID / Touch ID${f.rp_id && f.rp_id !== location.hostname ? ` · ${f.rp_id}` : ''}` : 'Google Authenticator או דומה'} · נוסף {day(f.created_at)}{f.last_used_at ? ` · שימוש אחרון ${day(f.last_used_at)}` : ''}</div>
            </div>
            <div className="li-end"><button className="icon-btn bare" aria-label={`הסרת ${f.label}`} disabled={busy === f.id} onClick={() => void onRemove(f)}><Trash2 size={15} /></button></div>
          </div>
        ))}
      </div>

      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
        {canPasskey && <button className="btn btn-primary" disabled={!!busy} onClick={() => void onAddPasskey()}><Fingerprint size={16} />{busy === 'passkey' ? 'שומר…' : hereKeys.length ? 'הוספת מכשיר נוסף' : 'הוספת Face ID / Touch ID'}</button>}
        <button className="btn btn-soft" disabled={!!busy} onClick={() => void onAddTotp()}><Smartphone size={16} />הוספת Google Authenticator</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => void onSignOutAll()}><LogOut size={16} />{busy === 'all' ? 'מנתק…' : 'התנתקות מכל המכשירים'}</button>
      </div>
      {!canPasskey && <p className="meta" style={{ marginTop: 8 }}>הדפדפן הזה לא תומך במפתחות גישה. בטלפון או במחשב עם Face ID / Touch ID / Windows Hello זה יופיע כאן.</p>}

      {log && log.length > 0 && (
        <>
          <div className="divider" />
          <div className="meta" style={{ marginBottom: 6 }}>פעילות אבטחה אחרונה</div>
          <div className="list">
            {log.map((r) => (
              <div key={r.id} className="li" style={{ paddingBlock: 8 }}>
                <div className="li-main"><div className="li-title" style={{ fontSize: 14 }}>{EVENT_LABEL[r.event] ?? r.event}{!r.ok && <span className="neg"> · נכשל</span>}</div>
                  <div className="li-meta">{day(r.created_at)} {clock(r.created_at)} · {device(r.user_agent)}{r.ip ? <> · <bdi className="ltr">{r.ip}</bdi></> : null}</div></div>
              </div>
            ))}
          </div>
        </>
      )}
      {totp && <TotpSetup data={totp} onClose={() => setTotp(null)} onDone={() => { setTotp(null); toast('אפליקציית האימות נוספה'); }} />}
    </Card>
  );
}

function TotpSetup({ data, onClose, onDone }: { data: { id: string; secret: string; uri: string }; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const qr = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(data.uri);
    q.make();
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }))}`;
  }, [data.uri]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) { setErr('הקוד הוא 6 ספרות'); return; }
    setBusy(true); setErr('');
    try { await enableTotp(data.id, code, 'Google Authenticator'); onDone(); }
    catch (x: any) { setErr(x?.message || 'הקוד לא נכון'); setCode(''); }
    finally { setBusy(false); }
  };
  const close = useCallback(() => onClose(), [onClose]);
  return (
    <Sheet open onClose={close} title="הוספת אפליקציית אימות">
      <form className="sheet-body stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
        <ol className="muted" style={{ margin: 0, paddingInlineStart: 18, display: 'grid', gap: 4 }}>
          <li>פותחים את Google Authenticator (או Microsoft Authenticator, ‏1Password).</li>
          <li>מוסיפים חשבון וסורקים את הקוד. בטלפון עצמו: מעתיקים את המפתח למטה.</li>
          <li>מקלידים כאן את 6 הספרות שמופיעות באפליקציה.</li>
        </ol>
        <img src={qr} alt="קוד QR להוספה לאפליקציית האימות" width={200} height={200} style={{ alignSelf: 'center', background: '#fff', borderRadius: 16, padding: 8 }} />
        <a className="btn btn-soft btn-block" href={data.uri}><KeyRound size={16} />פתיחה באפליקציה בטלפון הזה</a>
        <div className="meta">מפתח להקלדה ידנית:</div>
        <code className="ltr" style={{ userSelect: 'all', wordBreak: 'break-all', fontSize: 15, background: 'var(--surface-2)', padding: '10px 12px', borderRadius: 12 }}>{data.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        <label className="field"><span>הקוד מהאפליקציה</span>
          <input className="input ltr" style={{ fontSize: 24, letterSpacing: 8, textAlign: 'center' }} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr(''); }} aria-invalid={!!err || undefined} />
        </label>
        {err && <small className="neg" role="alert">{err}</small>}
        <button className="btn btn-primary btn-block" disabled={busy || code.length !== 6}>{busy ? 'בודק…' : 'הפעלה'}</button>
      </form>
    </Sheet>
  );
}
