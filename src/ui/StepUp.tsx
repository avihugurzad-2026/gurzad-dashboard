import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Fingerprint, KeyRound, Lock, Mail, ShieldCheck, Smartphone } from 'lucide-react';
import { Sheet } from './overlay';
import { Card, CardHead } from './kit';
import {
  finishStepUp, loadSecurity, localPasskeys, passkeyError, passkeysSupported, requireStepUp, sendEmailCode, useSecurity, useStepUpRequest,
  verifyEmailCode, verifyPasskey, verifyTotp,
} from '../lib/security';

/** The verification sheet. Mounted once (AppShell); opened by requireStepUp(). */
export function StepUpHost() {
  const ask = useStepUpRequest();
  const sec = useSecurity();
  const [mode, setMode] = useState<'pick' | 'totp' | 'email'>('pick');
  const [code, setCode] = useState('');
  const [emailId, setEmailId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const passkeys = passkeysSupported() ? localPasskeys() : [];
  const hasTotp = sec.factors.some((f) => f.kind === 'totp');

  useEffect(() => {
    if (!ask) return;
    setMode('pick'); setCode(''); setErr(''); setEmailId('');
    if (!sec.loaded) void loadSecurity().catch(() => 0);
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => finishStepUp(false), []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await fn(); finishStepUp(true); }
    catch (e: any) { setErr(passkeyError(e)); setCode(''); }
    finally { setBusy(false); }
  };
  const askEmail = async () => {
    setBusy(true); setErr('');
    try { setEmailId(await sendEmailCode()); setMode('email'); }
    catch (e: any) { setErr(e?.message || 'השליחה נכשלה'); }
    finally { setBusy(false); }
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const c = code.replace(/\D/g, '');
    if (c.length !== 6) { setErr('הקוד הוא 6 ספרות'); return; }
    void run(() => (mode === 'totp' ? verifyTotp(c) : verifyEmailCode(emailId, c)));
  };

  return (
    <Sheet open={!!ask} onClose={close} title="אימות נוסף">
      <div className="sheet-body stack" style={{ gap: 14 }}>
        <p className="row muted" style={{ gap: 8, alignItems: 'flex-start' }}><ShieldCheck size={18} style={{ flex: 'none', marginTop: 2 }} />
          <span>{ask?.reason ?? 'כדי לפתוח מידע רגיש'}. אחרי האימות הגישה פתוחה ל־15 דקות במכשיר הזה.</span></p>

        {mode === 'pick' && (
          <div className="stack" style={{ gap: 10 }}>
            {passkeys.length > 0 && (
              <button className="btn btn-primary btn-block" disabled={busy} onClick={() => void run(verifyPasskey)}>
                <Fingerprint size={18} />{busy ? 'מאמת…' : 'Face ID / Touch ID'}
              </button>
            )}
            {hasTotp && <button className="btn btn-soft btn-block" disabled={busy} onClick={() => { setMode('totp'); setErr(''); }}><Smartphone size={17} />קוד מאפליקציית האימות</button>}
            <button className={`btn ${passkeys.length || hasTotp ? 'btn-ghost' : 'btn-primary'} btn-block`} disabled={busy} onClick={() => void askEmail()}><Mail size={17} />שלחו לי קוד במייל</button>
            {!passkeys.length && !hasTotp && <p className="meta">אפשר להוסיף Face ID או Google Authenticator בהגדרות, תחת אבטחה, ולאמת בנגיעה אחת.</p>}
          </div>
        )}

        {mode !== 'pick' && (
          <form className="stack" style={{ gap: 10 }} onSubmit={submit} noValidate>
            <label className="field"><span>{mode === 'totp' ? 'הקוד מהאפליקציה (Google Authenticator וכדומה)' : 'הקוד שנשלח אליך למייל'}</span>
              <input className="input ltr" style={{ fontSize: 24, letterSpacing: 8, textAlign: 'center' }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                value={code} onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); setErr(''); }} aria-invalid={!!err || undefined} />
            </label>
            <button className="btn btn-primary btn-block" disabled={busy || code.length !== 6}><KeyRound size={17} />{busy ? 'בודק…' : 'אימות'}</button>
            <button type="button" className="btn btn-ghost btn-block" disabled={busy} onClick={() => { setMode('pick'); setCode(''); setErr(''); }}>דרך אחרת</button>
          </form>
        )}
        {err && <small className="neg" role="alert">{err}</small>}
      </div>
    </Sheet>
  );
}

/** Shows children when `collection` is not protected (Settings → הגדרות אבטחה) or the session is verified; otherwise a locked card with one button. */
export function Protected({ children, title, text, collection, className = 'lg-7 md-12' }: { children: ReactNode; title: string; text?: string; collection?: string; className?: string }) {
  const { elevated, policy } = useSecurity();
  if (elevated || (collection && !policy.locked.includes(collection))) return <>{children}</>;
  return (
    <Card className={className}>
      <CardHead title={title} sub={<span className="row" style={{ gap: 6 }}><Lock size={13} />מוגן באימות נוסף</span>} />
      <div className="stack" style={{ gap: 12, alignItems: 'flex-start' }}>
        <p className="muted">{text ?? 'המידע הזה רגיש. כדי לראות אותו צריך לאמת שזה אתה.'}</p>
        <button className="btn btn-primary" onClick={() => void requireStepUp('כדי לפתוח מידע רגיש')}><Fingerprint size={17} />פתיחה</button>
      </div>
    </Card>
  );
}
