import crypto from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticatorTransportFuture,
} from '@simplewebauthn/server';
import { handler, HttpError, requireMember, sbAdmin, securityPolicy } from './_lib/server.js';
import { PROTECT_ITEMS } from '../shared/protect.js';
import {
  checkTotp, elevate, elevatedUntil, hmac, logEvent, newTotpSecret, otpauthUri, relyingParty, requireElevated, seal, throttle,
  tokenClaims, unseal,
} from './_lib/mfa.js';
import { sendMail, stepUpMail } from './_lib/mail.js';
import { isAllowed } from './auth/send-otp.js';

// Step-up verification and sign-in with a passkey. Every action is POST { action, ... } except GET ?action=status.
//   status                      → { elevated_until, factors[] }
//   email-send / email-verify   → a 6-digit code to the account's own email
//   totp-verify                 → authenticator-app code
//   passkey-options / passkey-verify → Face ID / Touch ID on this device
//   totp-setup / totp-enable    → add an authenticator app      (needs a verified session)
//   passkey-reg-options / passkey-reg-verify → add a passkey     (needs a verified session)
//   factor-remove { id }        → (needs a verified session)
//   policy-set { locked[], mask_amounts } → what needs verification (owner + verified session)
//   lock                        → end the verified period now
//   signout-all                 → sign this account out on every device
//   login-options / login-verify → sign in with a passkey, no email code (public)
const b64u = (u: Uint8Array) => Buffer.from(u).toString('base64url');
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
const CHALLENGE_TTL = 5 * 60e3;

async function newChallenge(userId: string | null, kind: string, fields: { challenge?: string; code_hash?: string }) {
  const sb = sbAdmin();
  // housekeeping: old challenges are useless after a few minutes
  await sb.from('gd_mfa_challenges').delete().lt('expires_at', new Date(Date.now() - 3600e3).toISOString()).then(() => 0, () => 0);
  const { data, error } = await sb.from('gd_mfa_challenges')
    .insert({ user_id: userId, kind, ...fields, expires_at: new Date(Date.now() + CHALLENGE_TTL).toISOString() }).select('id').single();
  if (error) throw error;
  return data.id as string;
}
/** Takes a challenge once: a second use of the same one fails. */
async function takeChallenge(id: string, kind: string, userId: string | null) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw new HttpError(400, 'הבקשה פגה. נסה שוב.');
  const sb = sbAdmin();
  let q = sb.from('gd_mfa_challenges').update({ used_at: new Date().toISOString() }).eq('id', id).eq('kind', kind)
    .is('used_at', null).gt('expires_at', new Date().toISOString());
  q = userId ? q.eq('user_id', userId) : q.is('user_id', null);
  const { data } = await q.select('*').maybeSingle();
  if (!data) throw new HttpError(400, 'הבקשה פגה. נסה שוב.');
  return data as { id: string; challenge: string | null; code_hash: string | null; attempts: number };
}

async function factorsOf(userId: string) {
  const { data } = await sbAdmin().from('gd_mfa_factors').select('id, kind, label, created_at, last_used_at, credential_id, transports, rp_id, secret_enc, last_step, public_key, counter')
    .eq('user_id', userId).order('created_at');
  return data ?? [];
}
const publicFactor = (f: any) => ({ id: f.id, kind: f.kind, label: f.label, created_at: f.created_at, last_used_at: f.last_used_at, rp_id: f.rp_id ?? undefined });

export default handler(async (req, res) => {
  const action = String(req.query.action || (req.body ?? {}).action || '');
  const b = (req.body ?? {}) as Record<string, any>;
  if (req.method !== 'POST' && action !== 'status') throw new HttpError(405, 'Method not allowed');

  /* ---------- sign in with a passkey (no session yet) ---------- */
  if (action === 'login-options') {
    const rp = relyingParty(req);
    await throttle(req, null, ['passkey-login'], 20);
    const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required', allowCredentials: [] });
    const id = await newChallenge(null, 'passkey-login', { challenge: options.challenge });
    res.json({ id, options });
    return;
  }
  if (action === 'login-verify') {
    const rp = relyingParty(req);
    await throttle(req, null, ['passkey-login'], 20);
    const ch = await takeChallenge(String(b.id), 'passkey-login', null);
    const credId = String(b.response?.id || '');
    const { data: f } = await sbAdmin().from('gd_mfa_factors').select('*').eq('kind', 'passkey').eq('credential_id', credId).maybeSingle();
    if (!f || f.rp_id !== rp.rpID) { await logEvent(req, null, 'passkey-login', false, { reason: 'unknown credential' }); throw new HttpError(400, 'המפתח לא מוכר כאן. היכנס עם קוד במייל.'); }
    const v = await verifyAuthenticationResponse({
      response: b.response, expectedChallenge: ch.challenge!, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true,
      credential: { id: f.credential_id, publicKey: fromB64u(f.public_key), counter: Number(f.counter), transports: f.transports ?? undefined },
    }).catch(() => ({ verified: false } as const));
    if (!v.verified) { await logEvent(req, f.user_id, 'passkey-login', false); throw new HttpError(400, 'האימות נכשל'); }
    const sb = sbAdmin();
    const { data: u } = await sb.auth.admin.getUserById(f.user_id);
    const email = u?.user?.email?.toLowerCase();
    const { data: mem } = await sb.from('gd_memberships').select('workspace_id').eq('user_id', f.user_id).limit(1);
    if (!email || !mem?.length || !(await isAllowed(email))) { await logEvent(req, f.user_id, 'passkey-login', false, { reason: 'no access' }); throw new HttpError(403, 'אין גישה'); }
    await sb.from('gd_mfa_factors').update({ counter: v.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq('id', f.id);
    const link = await sb.auth.admin.generateLink({ type: 'magiclink', email });
    const token_hash = link.data?.properties?.hashed_token;
    if (!token_hash) throw new HttpError(500, 'יצירת ההתחברות נכשלה');
    await logEvent(req, f.user_id, 'passkey-login', true, { factor: f.id });
    res.json({ token_hash });
    return;
  }

  /* ---------- signed in ---------- */
  const me = await requireMember(req);
  const { session_id, aal } = tokenClaims(req);
  const uid = me.user.id;

  if (action === 'status') {
    const until = aal === 'aal2' ? new Date(Date.now() + 3600e3).toISOString() : await elevatedUntil(uid, session_id);
    res.json({ elevated_until: until, factors: (await factorsOf(uid)).map(publicFactor), policy: await securityPolicy(me.workspaceId), role: me.role });
    return;
  }
  if (action === 'lock') {
    await sbAdmin().from('gd_elevations').delete().eq('user_id', uid).eq('session_id', session_id);
    res.json({ ok: true });
    return;
  }
  if (action === 'signout-all') {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    await sbAdmin().from('gd_elevations').delete().eq('user_id', uid);
    const { error } = await sbAdmin().auth.admin.signOut(token, 'global');
    if (error) throw new HttpError(502, 'ההתנתקות נכשלה. נסה שוב.');
    await logEvent(req, uid, 'signout-all');
    res.json({ ok: true });
    return;
  }

  const done = async (method: string, factorId?: string) => {
    const until = await elevate(uid, session_id, method);
    await logEvent(req, uid, `verify-${method}`, true, factorId ? { factor: factorId } : {});
    res.json({ elevated_until: until });
  };

  // Email code
  if (action === 'email-send') {
    if (!me.user.email) throw new HttpError(400, 'אין מייל בחשבון');
    const { data: recent } = await sbAdmin().from('gd_mfa_challenges').select('created_at').eq('user_id', uid).eq('kind', 'email')
      .gte('created_at', new Date(Date.now() - 3600e3).toISOString()).order('created_at', { ascending: false });
    if (recent?.length && Date.now() - new Date(recent[0].created_at).getTime() < 30e3) throw new HttpError(429, 'אפשר לבקש קוד חדש בעוד חצי דקה');
    if ((recent?.length ?? 0) >= 6) throw new HttpError(429, 'יותר מדי בקשות. נסה שוב בעוד שעה.');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const id = await newChallenge(uid, 'email', { code_hash: hmac(`${uid}:${code}`) });
    const m = stepUpMail(code);
    await sendMail(me.user.email, m.subject, m.html, m.text);
    res.json({ id });
    return;
  }
  if (action === 'email-verify') {
    await throttle(req, uid, ['verify-email']);
    const code = String(b.code || '').replace(/\D/g, '');
    const { data: ch } = await sbAdmin().from('gd_mfa_challenges').select('*').eq('id', String(b.id || '')).eq('user_id', uid).eq('kind', 'email')
      .is('used_at', null).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (!ch || ch.attempts >= 5) throw new HttpError(400, 'הקוד פג. בקש קוד חדש.');
    const ok = code.length === 6 && crypto.timingSafeEqual(Buffer.from(ch.code_hash), Buffer.from(hmac(`${uid}:${code}`)));
    if (!ok) {
      await sbAdmin().from('gd_mfa_challenges').update({ attempts: ch.attempts + 1 }).eq('id', ch.id);
      await logEvent(req, uid, 'verify-email', false);
      throw new HttpError(400, 'הקוד לא נכון');
    }
    await takeChallenge(ch.id, 'email', uid);
    await done('email');
    return;
  }

  // Authenticator app
  if (action === 'totp-verify') {
    await throttle(req, uid, ['verify-totp']);
    const code = String(b.code || '').replace(/\D/g, '');
    for (const f of (await factorsOf(uid)).filter((x) => x.kind === 'totp')) {
      const step = checkTotp(unseal(f.secret_enc), code, Number(f.last_step));
      if (step) {
        // compare-and-set on last_step: the same code cannot be used twice, even by two requests at once
        const { data: won } = await sbAdmin().from('gd_mfa_factors').update({ last_step: step, last_used_at: new Date().toISOString() })
          .eq('id', f.id).lt('last_step', step).select('id').maybeSingle();
        if (won) { await done('totp', f.id); return; }
      }
    }
    await logEvent(req, uid, 'verify-totp', false);
    throw new HttpError(400, 'הקוד לא נכון');
  }

  // Passkey on this device
  if (action === 'passkey-options') {
    const rp = relyingParty(req);
    const mine = (await factorsOf(uid)).filter((f) => f.kind === 'passkey' && f.rp_id === rp.rpID);
    if (!mine.length) throw new HttpError(400, 'אין מפתח גישה שמור לאתר הזה');
    const options = await generateAuthenticationOptions({
      rpID: rp.rpID, userVerification: 'required',
      allowCredentials: mine.map((f) => ({ id: f.credential_id, transports: (f.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined })),
    });
    const id = await newChallenge(uid, 'passkey-auth', { challenge: options.challenge });
    res.json({ id, options });
    return;
  }
  if (action === 'passkey-verify') {
    const rp = relyingParty(req);
    await throttle(req, uid, ['verify-passkey']);
    const ch = await takeChallenge(String(b.id), 'passkey-auth', uid);
    const f = (await factorsOf(uid)).find((x) => x.kind === 'passkey' && x.credential_id === String(b.response?.id || '') && x.rp_id === rp.rpID);
    if (!f) { await logEvent(req, uid, 'verify-passkey', false); throw new HttpError(400, 'המפתח לא מוכר'); }
    const v = await verifyAuthenticationResponse({
      response: b.response, expectedChallenge: ch.challenge!, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true,
      credential: { id: f.credential_id, publicKey: fromB64u(f.public_key), counter: Number(f.counter), transports: (f.transports ?? undefined) as AuthenticatorTransportFuture[] | undefined },
    }).catch(() => ({ verified: false } as const));
    if (!v.verified) { await logEvent(req, uid, 'verify-passkey', false); throw new HttpError(400, 'האימות נכשל'); }
    await sbAdmin().from('gd_mfa_factors').update({ counter: v.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq('id', f.id);
    await done('passkey', f.id);
    return;
  }

  /* ---------- managing factors: only from a verified session ---------- */
  await requireElevated(req);

  if (action === 'totp-setup') {
    const secret = newTotpSecret();
    const id = await newChallenge(uid, 'totp-setup', { challenge: seal(secret) });
    res.json({ id, secret, uri: otpauthUri(secret, me.user.email || 'dashboard') });
    return;
  }
  if (action === 'totp-enable') {
    await throttle(req, uid, ['totp-enable']);
    const { data: ch } = await sbAdmin().from('gd_mfa_challenges').select('*').eq('id', String(b.id || '')).eq('user_id', uid).eq('kind', 'totp-setup')
      .is('used_at', null).gt('expires_at', new Date(Date.now() - 10 * 60e3).toISOString()).maybeSingle(); // 15 min to scan and type
    if (!ch) throw new HttpError(400, 'ההגדרה פגה. התחל מחדש.');
    const secret = unseal(ch.challenge);
    const step = checkTotp(secret, String(b.code || '').replace(/\D/g, ''));
    if (!step) { await logEvent(req, uid, 'totp-enable', false); throw new HttpError(400, 'הקוד לא נכון. בדוק שהשעה בטלפון מדויקת.'); }
    await sbAdmin().from('gd_mfa_challenges').update({ used_at: new Date().toISOString() }).eq('id', ch.id);
    const { data: f, error } = await sbAdmin().from('gd_mfa_factors')
      .insert({ user_id: uid, kind: 'totp', label: String(b.label || 'אפליקציית אימות').slice(0, 60), secret_enc: seal(secret), last_step: step })
      .select('*').single();
    if (error) throw error;
    await logEvent(req, uid, 'factor-added', true, { kind: 'totp', factor: f.id });
    res.json({ factor: publicFactor(f) });
    return;
  }
  if (action === 'passkey-reg-options') {
    const rp = relyingParty(req);
    const mine = (await factorsOf(uid)).filter((f) => f.kind === 'passkey' && f.rp_id === rp.rpID);
    const options = await generateRegistrationOptions({
      rpName: rp.rpName, rpID: rp.rpID, userName: me.user.email || uid, userDisplayName: me.user.email || 'גורזאד',
      userID: new TextEncoder().encode(uid), attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: mine.map((f) => ({ id: f.credential_id })),
    });
    const id = await newChallenge(uid, 'passkey-reg', { challenge: options.challenge });
    res.json({ id, options });
    return;
  }
  if (action === 'passkey-reg-verify') {
    const rp = relyingParty(req);
    const ch = await takeChallenge(String(b.id), 'passkey-reg', uid);
    const v = await verifyRegistrationResponse({
      response: b.response, expectedChallenge: ch.challenge!, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true,
    }).catch(() => ({ verified: false } as const));
    if (!v.verified || !v.registrationInfo) { await logEvent(req, uid, 'factor-added', false, { kind: 'passkey' }); throw new HttpError(400, 'השמירה נכשלה. נסה שוב.'); }
    const c = v.registrationInfo.credential;
    const { data: f, error } = await sbAdmin().from('gd_mfa_factors').insert({
      user_id: uid, kind: 'passkey', label: String(b.label || 'מפתח גישה').slice(0, 60), credential_id: c.id, public_key: b64u(c.publicKey),
      counter: c.counter, transports: c.transports ?? null, rp_id: rp.rpID,
    }).select('*').single();
    if (error) throw new HttpError(400, 'המפתח כבר שמור');
    await logEvent(req, uid, 'factor-added', true, { kind: 'passkey', factor: f.id });
    res.json({ factor: publicFactor(f) });
    return;
  }
  if (action === 'policy-set') {
    if (me.role !== 'owner') throw new HttpError(403, 'רק הבעלים קובע מה מוגן');
    const known = new Set(PROTECT_ITEMS.flatMap((i) => i.collections));
    const locked = [...new Set((Array.isArray(b.locked) ? b.locked : []).map(String))].filter((c) => known.has(c)).sort();
    const mask_amounts = !!b.mask_amounts;
    const before = await securityPolicy(me.workspaceId);
    const { error } = await sbAdmin().from('gd_security_policy').upsert({ workspace_id: me.workspaceId, locked, mask_amounts, updated_at: new Date().toISOString(), updated_by: uid });
    if (error) throw error;
    await logEvent(req, uid, 'policy-change', true, {
      added: locked.filter((c) => !before.locked.includes(c)), removed: before.locked.filter((c) => !locked.includes(c)), mask_amounts,
    });
    res.json({ policy: { locked, mask_amounts } });
    return;
  }
  if (action === 'factor-remove') {
    const { data, error } = await sbAdmin().from('gd_mfa_factors').delete().eq('id', String(b.id || '')).eq('user_id', uid).select('id, kind');
    if (error) throw error;
    if (!data?.length) throw new HttpError(404, 'לא נמצא');
    await logEvent(req, uid, 'factor-removed', true, { kind: data[0].kind, factor: data[0].id });
    res.json({ ok: true });
    return;
  }
  throw new HttpError(400, 'פעולה לא מוכרת');
});
