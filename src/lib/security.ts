// Client side of the second verification ("אימות נוסף"). The server decides (gd_elevations + RLS); this file only
// asks for it, remembers until when the session is verified, and opens the verification sheet when needed.
import { useSyncExternalStore } from 'react';
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { DEMO } from './config';
import { supabase } from './supabase';
import { setLockMask } from './prefs';
import { DEFAULT_POLICY, type SecurityPolicy } from '../../shared/protect';

export type Factor = { id: string; kind: 'totp' | 'passkey'; label: string; created_at: string; last_used_at?: string | null; rp_id?: string };
type State = { loaded: boolean; until: number; factors: Factor[]; policy: SecurityPolicy; role: string };

let state: State = { loaded: false, until: 0, factors: [], policy: DEFAULT_POLICY, role: '' };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  setLockMask(!DEMO && state.policy.mask_amounts && !(state.until > Date.now())); // money shown as ₪ ••• until verification
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const expiryHandlers = new Set<() => void>();
/** Called when the verified period ends (the app forgets sensitive data it holds in memory). */
export const onElevationEnd = (fn: () => void) => { expiryHandlers.add(fn); return () => { expiryHandlers.delete(fn); }; };
const startHandlers = new Set<() => void>();
/** Called when the session becomes verified (the app re-reads the records it could not see before). */
export const onElevationStart = (fn: () => void) => { startHandlers.add(fn); return () => { startHandlers.delete(fn); }; };
function setUntil(iso: string | null | undefined) {
  const until = iso ? new Date(iso).getTime() : 0;
  const was = state.until > Date.now();
  set({ until });
  clearTimeout(expiryTimer);
  if (until > Date.now()) {
    expiryTimer = setTimeout(() => { set({ until: 0 }); expiryHandlers.forEach((f) => f()); }, Math.min(until - Date.now() + 500, 2 ** 31 - 1));
    if (!was) startHandlers.forEach((f) => f());
  } else if (was) expiryHandlers.forEach((f) => f());
}

/** Raw call to /api/mfa (does not go through the step-up retry in api()). */
export async function mfa<T = any>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (data.session) headers.authorization = `Bearer ${data.session.access_token}`;
  const r = await fetch(`/api/mfa?action=${encodeURIComponent(action)}`, action === 'status'
    ? { headers } : { method: 'POST', headers, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'משהו השתבש. נסה שוב.'), { status: r.status });
  return j as T;
}

const normPolicy = (p?: Partial<SecurityPolicy> | null): SecurityPolicy =>
  ({ locked: Array.isArray(p?.locked) ? p!.locked.map(String) : DEFAULT_POLICY.locked, mask_amounts: !!p?.mask_amounts });

/** Collections that need a verified session in this workspace (the database enforces it; the app only follows). */
export const lockedNow = () => state.policy.locked;
export const isLocked = (collection: string) => state.policy.locked.includes(collection);
const policyHandlers = new Set<(before: SecurityPolicy) => void>();
/** Called when the owner changes what is protected (the app re-reads or forgets records accordingly). */
export const onPolicyChange = (fn: (before: SecurityPolicy) => void) => { policyHandlers.add(fn); return () => { policyHandlers.delete(fn); }; };

/** Owner only, from a verified session: choose what needs verification. */
export async function savePolicy(p: SecurityPolicy) {
  const before = state.policy;
  const r = await mfa<{ policy: SecurityPolicy }>('policy-set', p);
  set({ policy: normPolicy(r.policy) });
  policyHandlers.forEach((f) => f(before));
}

export async function loadSecurity() {
  if (DEMO) { set({ loaded: true }); return state; }
  const s = await mfa<{ elevated_until: string | null; factors: Factor[]; policy?: SecurityPolicy; role?: string }>('status');
  set({ loaded: true, factors: Array.isArray(s.factors) ? s.factors : [], policy: normPolicy(s.policy), role: s.role ?? '' });
  setUntil(s.elevated_until);
  return state;
}

export function useSecurity() {
  const s = useSyncExternalStore(subscribe, () => state);
  return { ...s, elevated: DEMO || s.until > Date.now() };
}
export const isElevated = () => DEMO || state.until > Date.now();
export const passkeysSupported = () => typeof window !== 'undefined' && browserSupportsWebAuthn();
/** Passkeys saved for the site we're on (a passkey from another domain cannot work here). */
export const localPasskeys = () => state.factors.filter((f) => f.kind === 'passkey' && (!f.rp_id || f.rp_id === location.hostname));

/* ---------- verify ---------- */
export async function verifyPasskey() {
  const { id, options } = await mfa('passkey-options');
  const response = await startAuthentication({ optionsJSON: options });
  setUntil((await mfa('passkey-verify', { id, response })).elevated_until);
}
export async function verifyTotp(code: string) { setUntil((await mfa('totp-verify', { code })).elevated_until); }
export const sendEmailCode = () => mfa<{ id: string }>('email-send').then((r) => r.id);
export async function verifyEmailCode(id: string, code: string) { setUntil((await mfa('email-verify', { id, code })).elevated_until); }
export async function lockNow() { if (!DEMO) await mfa('lock'); setUntil(null); }

/* ---------- manage factors ---------- */
export async function addPasskey(label: string) {
  const { id, options } = await mfa('passkey-reg-options');
  const response = await startRegistration({ optionsJSON: options });
  await mfa('passkey-reg-verify', { id, response, label });
  await loadSecurity();
}
export const startTotp = () => mfa<{ id: string; secret: string; uri: string }>('totp-setup');
export async function enableTotp(id: string, code: string, label: string) { await mfa('totp-enable', { id, code, label }); await loadSecurity(); }
export async function removeFactor(id: string) { await mfa('factor-remove', { id }); await loadSecurity(); }
export async function signOutEverywhere() { await mfa('signout-all'); await supabase?.auth.signOut({ scope: 'local' }); }

/* ---------- sign in with a passkey ---------- */
export async function passkeySignIn() {
  const r = await fetch('/api/mfa?action=login-options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'משהו השתבש. נסה שוב.');
  const response = await startAuthentication({ optionsJSON: j.options });
  const v = await fetch('/api/mfa?action=login-verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: j.id, response }) });
  const k = await v.json().catch(() => ({}));
  if (!v.ok) throw new Error(k.error || 'הכניסה נכשלה');
  const { error } = await supabase!.auth.verifyOtp({ token_hash: k.token_hash, type: 'magiclink' });
  if (error) throw new Error('הכניסה נכשלה. נסה שוב.');
}

/* ---------- the verification sheet (mounted once, in AppShell) ---------- */
type Ask = { reason: string; resolve: (ok: boolean) => void };
let ask: Ask | null = null;
const askListeners = new Set<() => void>();
export const useStepUpRequest = () => useSyncExternalStore((l) => { askListeners.add(l); return () => { askListeners.delete(l); }; }, () => ask);
export function finishStepUp(ok: boolean) { const a = ask; ask = null; askListeners.forEach((l) => l()); a?.resolve(ok); }

/** Opens the verification sheet unless the session is already verified. Resolves true once verified. */
export function requireStepUp(reason = 'כדי לפתוח מידע רגיש'): Promise<boolean> {
  if (isElevated()) return Promise.resolve(true);
  if (ask) ask.resolve(false);
  return new Promise((resolve) => { ask = { reason, resolve }; askListeners.forEach((l) => l()); });
}

/** A user-facing message for a WebAuthn failure (cancelled sheet, wrong device …). */
export function passkeyError(e: any) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'AbortError') return 'האימות בוטל';
  if (n === 'InvalidStateError') return 'המכשיר הזה כבר שמור';
  return e?.message || 'האימות נכשל';
}
