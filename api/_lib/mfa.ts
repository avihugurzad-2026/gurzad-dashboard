// Step-up verification ("אימות נוסף"): passkeys (Face ID / Touch ID / Windows Hello), authenticator-app codes
// (TOTP, RFC 6238) and email codes. A successful check writes gd_elevations for the caller's Supabase session;
// RLS reads that row (gd_elevated()), so sensitive records and files are refused by the database without it.
import crypto from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import { env, has, HttpError, requireMember, sbAdmin } from './server.js';

export const ELEVATION_MINUTES = 15;

/* ---------- the caller's session ---------- */

/** Supabase session id + assurance level from an access token that getUser() already validated. */
export function tokenClaims(req: VercelRequest): { session_id: string; aal?: string } {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString('utf8'));
    if (!/^[0-9a-f-]{36}$/i.test(String(p.session_id || ''))) throw new Error('no session');
    return { session_id: String(p.session_id), aal: p.aal };
  } catch { throw new HttpError(401, 'לא מחובר'); }
}

export async function elevatedUntil(userId: string, sessionId: string): Promise<string | null> {
  const { data } = await sbAdmin().from('gd_elevations').select('expires_at').eq('user_id', userId).eq('session_id', sessionId)
    .gt('expires_at', new Date().toISOString()).maybeSingle();
  return data?.expires_at ?? null;
}

/** Member + a verified session in the last 15 minutes. For actions that change access or touch tenant ID data. */
export async function requireElevated(req: VercelRequest) {
  const me = await requireMember(req);
  const { session_id, aal } = tokenClaims(req);
  if (aal !== 'aal2' && !(await elevatedUntil(me.user.id, session_id))) throw new HttpError(428, 'צריך אימות נוסף');
  return { ...me, sessionId: session_id };
}

export async function elevate(userId: string, sessionId: string, method: string) {
  const expires_at = new Date(Date.now() + ELEVATION_MINUTES * 60e3).toISOString();
  const { error } = await sbAdmin().from('gd_elevations').upsert({ user_id: userId, session_id: sessionId, method, expires_at, created_at: new Date().toISOString() });
  if (error) throw error;
  return expires_at;
}

/* ---------- audit log + throttling ---------- */

export function clientInfo(req: VercelRequest) {
  const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 64);
  return { ip, user_agent: String(req.headers['user-agent'] || '').slice(0, 200) };
}

export async function logEvent(req: VercelRequest, userId: string | null, event: string, ok = true, detail: Record<string, unknown> = {}) {
  await sbAdmin().from('gd_security_log').insert({ user_id: userId, event, ok, detail, ...clientInfo(req) }).then(() => 0, () => 0);
}

/** At most `max` failed checks of this kind in 15 minutes, per user (or per IP before sign-in). */
export async function throttle(req: VercelRequest, userId: string | null, events: string[], max = 8) {
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  let q = sbAdmin().from('gd_security_log').select('id', { count: 'exact', head: true }).in('event', events).eq('ok', false).gte('created_at', since);
  q = userId ? q.eq('user_id', userId) : q.eq('ip', clientInfo(req).ip);
  const { count } = await q;
  if ((count ?? 0) >= max) throw new HttpError(429, 'יותר מדי ניסיונות. נסה שוב בעוד רבע שעה.');
}

/* ---------- secrets at rest ---------- */

function encKey() {
  if (has('MFA_SECRET_KEY')) return crypto.createHash('sha256').update(env('MFA_SECRET_KEY')).digest();
  if (!has('SUPABASE_SERVICE_ROLE_KEY')) throw new HttpError(503, 'אימות נוסף לא מוגדר בשרת');
  return crypto.createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY')).update('gd-mfa-secret-v1').digest();
}
export function seal(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}
export function unseal(sealed: string) {
  const [v, iv, tag, body] = String(sealed).split('.');
  if (v !== 'v1') throw new Error('bad secret');
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}
export const hmac = (s: string) => crypto.createHmac('sha256', encKey()).update(s).digest('hex');

/* ---------- TOTP (Google Authenticator, Microsoft Authenticator, 1Password …) ---------- */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function unbase32(s: string) {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out: number[] = [];
  for (const ch of clean) { val = (val << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32(crypto.randomBytes(20));
export function totpAt(secret: string, step: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
/** The accepted step (now ±1, for clock drift), or 0. */
export function checkTotp(secret: string, code: string, afterStep = 0) {
  const now = Math.floor(Date.now() / 30e3);
  for (const s of [now, now - 1, now + 1]) {
    if (s <= afterStep) continue;
    const want = totpAt(secret, s);
    if (code.length === 6 && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(code))) return s;
  }
  return 0;
}
export const otpauthUri = (secret: string, account: string) =>
  `otpauth://totp/${encodeURIComponent('גורזאד')}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent('גורזאד')}&algorithm=SHA1&digits=6&period=30`;

/* ---------- passkeys: who is the relying party? ---------- */

/** The site the browser is on. Origin must match the host this request reached, so a passkey only works on its own site. */
export function relyingParty(req: VercelRequest) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const origin = String(req.headers.origin || '');
  let o: URL;
  try { o = new URL(origin); } catch { throw new HttpError(400, 'בקשה לא תקינה'); }
  const local = o.hostname === 'localhost' || o.hostname === '127.0.0.1';
  if (o.host !== host || (o.protocol !== 'https:' && !local)) throw new HttpError(400, 'בקשה לא תקינה');
  return { rpID: o.hostname, origin: o.origin, rpName: 'גורזאד' };
}
