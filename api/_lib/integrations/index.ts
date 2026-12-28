import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { env, HttpError, israelDay, sbAdmin } from '../server.js';
import { providerById, type ConnectionView, type OpsSnapshot } from '../../../shared/integrations.js';
import { buyz } from './buyz.js';
import { morning } from './morning.js';
import { buyzops } from './buyzops.js';
import type { Run } from './buyzQueries.js';

// Generic per-business integrations. Each provider is an Adapter; secrets are sealed with INTEGRATIONS_KEY
// and live in gd_integration_connections (service role only). The browser never receives a secret back.

/** This connection's earlier snapshot of the same day, so closed months are not read again. */
type Prev = OpsSnapshot | null;

export type Adapter = {
  /** When a provider has several secret fields, how to pack them into one sealed value. */
  combineSecret?: (secrets: Record<string, string>) => string;
  /** Cheap call that proves the credentials work. Returns a short Hebrew status line. */
  test(config: Record<string, string>, secret: string): Promise<string>;
  /** Pull data; returns snapshots keyed by kind (e.g. { revenue: {...} }). */
  sync(config: Record<string, string>, secret: string, prev?: Prev): Promise<Record<string, unknown>>;
  /** buyzops: run named read-only queries. The caller closes it. */
  session?(config: Record<string, string>, secret: string): Promise<{ run: Run; close(): Promise<unknown> }>;
};
const ADAPTERS: Record<string, Adapter> = { buyz, morning, buyzops };

const STALE_MS = 15 * 60e3; // never ask an external system automatically more often than this
const FULL_MS = 60 * 60e3;  // buyzops without the `changes` query: a blind full pull at most once an hour

function key() {
  const k = env('INTEGRATIONS_KEY');
  if (k.length < 32) throw new HttpError(503, 'INTEGRATIONS_KEY לא מוגדר בשרת (לפחות 32 תווים)');
  return createHash('sha256').update('gd-integrations:' + k).digest();
}
function seal(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
function open(sealed: string) {
  const [iv, tag, enc] = sealed.split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

function adapter(provider: string) {
  const a = ADAPTERS[provider];
  if (!a || !providerById(provider)) throw new HttpError(400, 'ספק לא מוכר');
  return a;
}

/** The business must be a "businesses" record of this workspace. */
export async function assertBusiness(workspaceId: string, businessId: string) {
  const { data } = await sbAdmin().from('gd_records').select('id').eq('workspace_id', workspaceId).eq('collection', 'businesses').eq('id', businessId).maybeSingle();
  if (!data) throw new HttpError(404, 'העסק לא נמצא');
}

const errMsg = (e: unknown) => (e instanceof HttpError ? e.message : 'שגיאה בחיבור לספק').slice(0, 300);

/** Split the submitted form into secret + non-secret config, per the provider's field list. */
function splitFields(provider: string, fields: Record<string, unknown>) {
  const info = providerById(provider)!;
  const config: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const f of info.fields) {
    const v = String(fields?.[f.key] ?? '').trim();
    if (!v && !f.optional) throw new HttpError(400, `חסר: ${f.label}`);
    if (v.length > 500) throw new HttpError(400, `${f.label}: ארוך מדי`);
    if (f.secret) secrets[f.key] = v; else if (v) config[f.key] = v;
  }
  const vals = Object.values(secrets);
  const secret = vals.length > 1 ? (adapter(provider).combineSecret ?? ((x) => JSON.stringify(x)))(secrets) : (vals[0] ?? '');
  return { config, secret };
}

export async function connect(workspaceId: string, userId: string, businessId: string, provider: string, fields: Record<string, unknown>) {
  await assertBusiness(workspaceId, businessId);
  const a = adapter(provider);
  const { config, secret } = splitFields(provider, fields);
  const message = await a.test(config, secret); // throws with a Hebrew message if the key is wrong
  const sb = sbAdmin();
  // A new password keeps the confirmed O-SPA branches (see ../ospa.ts).
  const { data: old } = await sb.from('gd_integration_connections').select('config').eq('workspace_id', workspaceId).eq('business_id', businessId).eq('provider', provider).maybeSingle();
  const ospa = (old?.config as any)?.ospa;
  const sealed = { secret_enc: seal(secret), key_hint: secret.slice(-4), status: 'connected', last_error: null };
  const { error } = await sb.from('gd_integration_connections').upsert({
    workspace_id: workspaceId, business_id: businessId, provider, config: ospa ? { ...config, ospa } : config, ...sealed, created_by: userId,
  }, { onConflict: 'workspace_id,business_id,provider' });
  if (error) throw error;
  if (providerById(provider)?.shared) { // a replaced key also replaces the copies on the other branches
    const { error: e } = await sb.from('gd_integration_connections').update({ ...sealed, last_sync_at: null }).eq('workspace_id', workspaceId).eq('provider', provider).neq('business_id', businessId);
    if (e) throw e;
  }
  return { message }; // the browser asks for the first sync in its own request (see refreshOps)
}

/**
 * A shared provider (one connection for the whole system) is still stored on one business: the one it already sits on,
 * else the O-SPA business, whose slug is where buyzops starts and finds the other branches from.
 */
export async function sharedBusiness(workspaceId: string, provider: string): Promise<string> {
  const sb = sbAdmin();
  const { data: conns, error } = await sb.from('gd_integration_connections').select('business_id, provider, config').eq('workspace_id', workspaceId);
  if (error) throw error;
  const own = (conns ?? []).find((c: any) => c.provider === provider && !c.config?.auto);
  if (own) return own.business_id;
  const { data, error: e2 } = await sb.from('gd_records').select('id, data').eq('workspace_id', workspaceId).eq('collection', 'businesses');
  if (e2) throw e2;
  const list = (data ?? []) as any[];
  const biz = list.find((b) => b.data?.buyz_slug === 'ospa')
    ?? list.find((b) => (conns ?? []).some((c: any) => c.business_id === b.id && c.provider === 'buyz'))
    ?? list.find((b) => /o-?\s?spa/i.test(String(b.data?.name)));
  if (!biz) throw new HttpError(409, 'לא נמצא עסק של O-SPA בדשבורד. מוסיפים אותו קודם בדף העסקים.');
  return biz.id;
}

export async function disconnect(workspaceId: string, businessId: string, provider: string) {
  // Soft: wipe the secret and keep the row (and last snapshot) for history.
  // The branches of a shared connection hold copies of the same key, so they are wiped with it.
  const q = sbAdmin().from('gd_integration_connections').update({ secret_enc: '', key_hint: null, status: 'disconnected' })
    .eq('workspace_id', workspaceId).eq('provider', provider);
  const { error } = await (providerById(provider)?.shared ? q : q.eq('business_id', businessId));
  if (error) throw error;
}

async function syncOne(connectionId: string) {
  const sb = sbAdmin();
  const { data: c } = await sb.from('gd_integration_connections').select('id, workspace_id, business_id, provider, config, secret_enc, key_hint, created_by').eq('id', connectionId).single();
  if (!c?.secret_enc) throw new HttpError(409, 'החיבור מנותק');
  try {
    const { data: old } = c.provider === 'buyzops'
      ? await sb.from('gd_integration_snapshots').select('data, fetched_at').eq('connection_id', c.id).eq('kind', 'ops').maybeSingle() : { data: null };
    const prev = old && israelDay(new Date(old.fetched_at)) === israelDay() ? (old.data as OpsSnapshot) : null;
    const snaps = await adapter(c.provider).sync((c.config ?? {}) as Record<string, string>, open(c.secret_enc), prev);
    const now = new Date().toISOString();
    const rows = Object.entries(snaps).map(([kind, data]) => ({ connection_id: c.id, kind, data, fetched_at: now }));
    if (rows.length) { const { error } = await sb.from('gd_integration_snapshots').upsert(rows, { onConflict: 'connection_id,kind' }); if (error) throw error; }
    await sb.from('gd_integration_connections').update({ status: 'connected', last_sync_at: now, last_error: null }).eq('id', c.id);
    if (c.provider === 'buyzops' && !(c.config as any)?.auto) await provisionBuyzBranches(c, (snaps as any).discovery).catch((e) => console.error('buyz provision', e));
  } catch (e) {
    if (!(e instanceof HttpError)) console.error('integration sync', c.provider, e);
    await sb.from('gd_integration_connections').update({ status: 'error', last_error: errMsg(e) }).eq('id', c.id);
    throw e;
  }
}

export async function sync(workspaceId: string, businessId: string, provider: string) {
  const { data } = await sbAdmin().from('gd_integration_connections').select('id').eq('workspace_id', workspaceId).eq('business_id', businessId).eq('provider', provider).maybeSingle();
  if (!data) throw new HttpError(404, 'אין חיבור כזה');
  await syncOne(data.id);
}

type Conn = { id: string; provider: string; status: string; last_sync_at: string | null; secret_enc: string };
const age = (at: string | null | undefined) => (at ? Date.now() - Date.parse(at) : Infinity);
const snapshot = (id: string, kind: string, data: unknown, at: string) =>
  sbAdmin().from('gd_integration_snapshots').upsert({ connection_id: id, kind, data, fetched_at: at }, { onConflict: 'connection_id,kind' });

/** Pull what is due in one workspace. Errors are recorded per connection. */
async function refresh(workspaceId: string, conns: Conn[]) {
  const live = conns.filter((c) => c.secret_enc && c.status !== 'disconnected');
  const ops = live.filter((c) => c.provider === 'buyzops');
  return Promise.allSettled([
    ...live.filter((c) => c.provider !== 'buyzops' && age(c.last_sync_at) > STALE_MS).map((c) => syncOne(c.id)),
    ...(ops.length ? [refreshOps(workspaceId, ops)] : []),
  ]);
}

/** One round over the Buyz branches: `rows` = what `changes` answered, `seen` = that answer when a branch was last pulled. */
type Round = { rows: Record<string, string> | null; seen: Record<string, string>; pending: string[] };

/**
 * Keeps the load on Buyz low. At most every 15 minutes one light `changes` query asks what moved in all the branches,
 * and only a branch that moved is pulled in full (plus every branch once a day, for past months). One branch per
 * request, because a full pull is up to 25 calls and Cloudflare's free plan allows 50; the next poll takes the next one.
 */
async function refreshOps(workspaceId: string, ops: Conn[]) {
  const sb = sbAdmin();
  const main = await buyzConnection(workspaceId);
  if (!main) return;
  const { data: saved } = await sb.from('gd_integration_snapshots').select('data, fetched_at').eq('connection_id', main.id).eq('kind', 'ospa:changes').maybeSingle();
  const round: Round = (saved?.data as Round) ?? { rows: null, seen: {}, pending: [] };
  let at: string = saved?.fetched_at ?? '';
  const { data: found } = await sb.from('gd_integration_snapshots').select('connection_id, data').in('connection_id', ops.map((c) => c.id)).eq('kind', 'discovery');
  const sid = Object.fromEntries((found ?? []).map((x: any) => [x.connection_id, String(x.data?.self?.id ?? '')]));

  if (!round.pending.length && age(at) > STALE_MS) {
    const newDay = !at || israelDay(new Date(at)) !== israelDay();
    at = new Date().toISOString();
    round.rows = sid[main.id] ? await changes(main, sid[main.id]) : null;
    const same = (c: Conn) => !newDay && c.status === 'connected' && !!c.last_sync_at
      && (round.rows ? !!round.rows[sid[c.id]] && round.rows[sid[c.id]] === round.seen[c.id] : age(c.last_sync_at) < FULL_MS);
    round.pending = ops.filter((c) => !same(c)).sort((a, b) => age(b.last_sync_at) - age(a.last_sync_at)).map((c) => c.id);
    const checked = round.rows ? ops.filter(same).map((c) => c.id) : [];
    if (checked.length) await sb.from('gd_integration_connections').update({ last_sync_at: at }).in('id', checked); // nothing new = up to date
    await snapshot(main.id, 'ospa:changes', round, at);
  }
  // A branch that was just added has no data yet, so it does not wait for the next round.
  const next = round.pending.find((id) => ops.some((c) => c.id === id)) ?? ops.find((c) => !c.last_sync_at && c.status === 'connected')?.id;
  if (!next) return;
  round.pending = round.pending.filter((id) => id !== next);
  if (at) await snapshot(main.id, 'ospa:changes', round, at); // before the pull, so a parallel request does not repeat it
  await syncOne(next);
  if (at && round.rows?.[sid[next]]) { round.seen[next] = round.rows[sid[next]]; await snapshot(main.id, 'ospa:changes', round, at); }
}

/** Fingerprint per supplier id; null while dashboard_ops.php has no `changes` query (or it fails). */
async function changes(main: NonNullable<Awaited<ReturnType<typeof buyzConnection>>>, sid: string): Promise<Record<string, string> | null> {
  try {
    const s = await main.session();
    try { return Object.fromEntries((await s.run('changes', [Number(sid)])).map(({ id, ...rest }: any) => [String(id), JSON.stringify(rest)])); }
    finally { await s.close(); }
  } catch { return null; }
}

/** Connections of one business, without secrets, as last pulled. */
export async function list(workspaceId: string, businessId: string): Promise<ConnectionView[]> {
  const sb = sbAdmin();
  const { data, error } = await sb.from('gd_integration_connections')
    .select('id, provider, status, key_hint, last_sync_at, last_error, gd_integration_snapshots(kind, data, fetched_at)')
    .eq('workspace_id', workspaceId).eq('business_id', businessId)
    .not('gd_integration_snapshots.kind', 'like', 'ospa:%'); // O-SPA cache and sync state stay on the server
  if (error) throw error;
  return (data ?? []).map((c: any) => ({
    provider: c.provider, status: c.status, keyHint: c.key_hint, lastSyncAt: c.last_sync_at, lastError: c.last_error,
    snapshots: Object.fromEntries((c.gd_integration_snapshots ?? []).map((x: any) => [x.kind, { data: x.data, fetchedAt: x.fetched_at }])),
  }));
}

/** Connections of every business in the workspace, keyed by business id (what is due is pulled first). */
export async function listAll(workspaceId: string): Promise<Record<string, ConnectionView[]>> {
  const { data, error } = await sbAdmin().from('gd_integration_connections').select('id, business_id, provider, status, last_sync_at, secret_enc').eq('workspace_id', workspaceId);
  if (error) throw error;
  await refresh(workspaceId, (data ?? []) as any[]);
  const ids = [...new Set((data ?? []).map((r: any) => r.business_id as string))];
  const out: Record<string, ConnectionView[]> = {};
  await Promise.all(ids.map(async (id) => { out[id] = await list(workspaceId, id); }));
  return out;
}

/** The workspace's Buyz database connection (the one the owner made, not the per-branch copies). */
export async function buyzConnection(workspaceId: string) {
  const { data, error } = await sbAdmin().from('gd_integration_connections').select('id, business_id, provider, config, secret_enc, status')
    .eq('workspace_id', workspaceId).eq('provider', 'buyzops').neq('status', 'disconnected').neq('secret_enc', '');
  if (error) throw error;
  const own = (data ?? []).filter((c: any) => !c.config?.auto);
  const c = own.find((x: any) => x.status === 'connected') ?? own[0];
  if (!c) return null;
  const config = (c.config ?? {}) as Record<string, any>;
  return { id: c.id as string, businessId: c.business_id as string, config, session: () => adapter(c.provider).session!(config, open(c.secret_enc)) };
}

/** Cron (several runs a night, see cloudflare/worker.ts): pull the connections that are due. Errors are recorded per connection. */
export async function syncAll() {
  const { data, error } = await sbAdmin().from('gd_integration_connections').select('id, workspace_id, provider, status, last_sync_at, secret_enc').neq('status', 'disconnected').neq('secret_enc', '');
  if (error) throw error;
  const r: PromiseSettledResult<unknown>[] = [];
  for (const ws of new Set((data ?? []).map((c: any) => c.workspace_id as string))) r.push(...await refresh(ws, (data ?? []).filter((c: any) => c.workspace_id === ws) as any[]));
  await sbAdmin().from('gd_integration_snapshots').delete().like('kind', 'ospa:%').lt('fetched_at', new Date(Date.now() - 2 * 864e5).toISOString()); // expired cache
  return { total: r.length, ok: r.filter((x) => x.status === 'fulfilled').length };
}

/**
 * Buyz database: every branch of the same network (e.g. OSPA Modiin + Rishon) gets its own business in the
 * dashboard with its own connection (same credentials, different slug), created automatically.
 */
async function provisionBuyzBranches(c: any, discovery: any) {
  const branches: { slug: string; name: string }[] = (discovery?.network ?? []).filter((b: any) => b.slug);
  const selfSlug = String(c.config?.slug || 'ospa');
  const sb = sbAdmin();
  const { data: bizRows } = await sb.from('gd_records').select('id, data').eq('workspace_id', c.workspace_id).eq('collection', 'businesses');
  const businesses = bizRows ?? [];
  const src = businesses.find((b: any) => b.id === c.business_id);
  if (src && !src.data?.buyz_slug) await sb.from('gd_records').update({ data: { ...src.data, buyz_slug: selfSlug }, updated_at: new Date().toISOString() }).eq('id', src.id);
  const { data: conns } = await sb.from('gd_integration_connections').select('business_id, config').eq('workspace_id', c.workspace_id).eq('provider', c.provider);
  const linked = new Set((conns ?? []).map((x: any) => String(x.config?.slug || 'ospa')));
  for (const b of branches) {
    if (b.slug === selfSlug || linked.has(b.slug)) continue;
    let biz = businesses.find((x: any) => x.data?.buyz_slug === b.slug);
    if (!biz) {
      const id = randomUUID();
      const data = { name: b.name, kind: src?.data?.kind ?? 'ספא וטיפוח', owner_pct: src?.data?.owner_pct ?? 100, vat_mode: src?.data?.vat_mode ?? 'חודשי', site: '', buyz_slug: b.slug };
      const { error } = await sb.from('gd_records').insert({ id, workspace_id: c.workspace_id, collection: 'businesses', data, created_by: c.created_by ?? null });
      if (error) throw error;
      biz = { id, data };
    }
    const { error } = await sb.from('gd_integration_connections').upsert({
      workspace_id: c.workspace_id, business_id: biz.id, provider: c.provider, config: { ...c.config, slug: b.slug, auto: '1', ospa: undefined },
      secret_enc: c.secret_enc, key_hint: c.key_hint, status: 'connected', last_error: null, created_by: c.created_by,
    }, { onConflict: 'workspace_id,business_id,provider' });
    if (error) throw error; // first sync: the next poll (last_sync_at is empty)
  }
}
