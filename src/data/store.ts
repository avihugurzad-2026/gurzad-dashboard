import { useMemo, useSyncExternalStore } from 'react';
import { PLAN_COLLECTIONS } from '../../shared/planner';
import type { Collection, Rec } from './types';
import { buildSeed } from './seed';
import { DEMO } from '../lib/config';
import { ls } from '../lib/safeStorage';
import { supabase } from '../lib/supabase';
import { uid } from '../lib/format';
import { isElevated, lockedNow, onElevationEnd, onElevationStart, onPolicyChange } from '../lib/security';

// A change to a task/event is sent to the user's Google Calendar a few seconds later (one send for a burst of edits).
const PLAN = new Set<string>(PLAN_COLLECTIONS);
let pushTimer: ReturnType<typeof setTimeout> | undefined;
function pushSoon(c: string) {
  if (!PLAN.has(c)) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void import('../lib/api').then(({ api }) => api('/api/google?action=sync', { body: {} })).catch(() => null); }, 4000);
}

type DB = Record<string, Rec[]>;
const KEY = 'gurzad-v3.3-demo';
const EMPTY: Rec[] = [];

let db: DB = {};
let ready = false;
let workspaceId: string | null = null;
/** What the signed-in person may see: the owner sees everything, a member only the areas opened to her. */
export type Access = { role: 'owner' | 'editor' | 'viewer'; areas: string[] };
let access: Access = { role: 'owner', areas: ['home', 'business', 'invest'] };
export const getAccess = () => access;
export const canSee = (area: string) => access.role === 'owner' || access.areas.includes(area);
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/* ---------- adapters ---------- */
const demoAdapter = {
  async load(): Promise<DB> {
    const raw = ls.get(KEY);
    if (raw) { try { return JSON.parse(raw); } catch { /* fallthrough */ } }
    const seed = buildSeed();
    ls.set(KEY, JSON.stringify(seed));
    return seed;
  },
  persist() { ls.set(KEY, JSON.stringify(db)); },
  async put(_c: string, _r: Rec) { this.persist(); },
  async del(_c: string, _id: string) { this.persist(); },
};

const sbAdapter = {
  async load(): Promise<DB> {
    const sb = supabase!;
    const { data: m } = await sb.from('gd_memberships').select('workspace_id, role, areas').limit(1).maybeSingle();
    workspaceId = m?.workspace_id ?? null;
    access = m ? { role: m.role, areas: m.areas ?? [] } : { role: 'viewer', areas: [] };
    if (!workspaceId) return {};
    const out: DB = {};
    // paginate in case the workspace grows
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('gd_records').select('id, collection, data, created_at')
        .eq('workspace_id', workspaceId).range(from, from + 999);
      if (error) throw error;
      (data ?? []).forEach((row) => {
        (out[row.collection] ||= []).push({ ...(row.data as object), id: row.id, created_at: row.created_at });
      });
      if (!data || data.length < 1000) break;
    }
    return out;
  },
  // Writes to one record go out one at a time, and a burst collapses to its latest state: a protocol is one
  // large record that changes on every tap, and two upserts racing could leave the older one saved.
  put(c: string, r: Rec): Promise<void> {
    localWrite.set(r.id, Date.now());
    const q = queue.get(r.id);
    if (q) { q.next = r; return q.done; }
    const entry: { next: Rec | null; done: Promise<void> } = { next: null, done: Promise.resolve() };
    entry.done = (async () => {
      let cur: Rec | null = r;
      try {
        // iOS freezes the page while the camera or photo picker is open, and a request in flight then may
        // never answer. Without a time limit one stuck save blocked every later save of that record.
        let attempt = 0;
        while (cur) {
          const { id, created_at, ...data } = cur;
          void created_at;
          try {
            const { error } = await supabase!.from('gd_records').upsert({ id, workspace_id: workspaceId, collection: c, data }).abortSignal(timeoutSignal(20_000));
            if (error) throw error;
          } catch (e: any) {
            const network = e?.name === 'AbortError' || e?.name === 'TimeoutError' || /fetch|network|load failed|abort|timed? ?out/i.test(String(e?.message ?? e));
            if (!network || attempt >= 5) throw e;
            await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** attempt++)));
            if (entry.next) { cur = entry.next; entry.next = null; }   // retry with the newest state
            continue;
          }
          attempt = 0;
          localWrite.set(id, Date.now());
          cur = entry.next; entry.next = null;
        }
      } finally { queue.delete(r.id); }
      pushSoon(c);
    })();
    queue.set(r.id, entry);
    return entry.done;
  },
  async del(c: string, id: string) {
    const { error } = await supabase!.from('gd_records').delete().eq('id', id);
    if (error) throw error;
    pushSoon(c);
  },
};

const adapter = DEMO ? demoAdapter : sbAdapter;
function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal;
}
const queue = new Map<string, { next: Rec | null; done: Promise<void> }>();
/** When this device last wrote a record: its own echoes from Realtime (possibly of an older state) are ignored for a moment. */
const localWrite = new Map<string, number>();

/* ---------- protected collections (Settings → הגדרות אבטחה; by default tenant ID data and documents) ----------
   The database returns them only to a session verified in the last 15 minutes (gd_locked() + gd_elevated() in RLS).
   When the session becomes verified, or the owner changes what is protected, they are read again; when the
   verified period ends the app forgets them. */
const forgetLocked = () => {
  if (isElevated()) return;
  const next = { ...db }; let hit = false;
  for (const c of lockedNow()) if ((next as any)[c]?.length) { (next as any)[c] = []; hit = true; }
  if (hit) { db = next; emit(); }
};
if (!DEMO) {
  onElevationStart(() => { void refreshStore().catch(() => 0); });
  onElevationEnd(forgetLocked);
  onPolicyChange(() => { if (isElevated()) void refreshStore().catch(() => 0); else forgetLocked(); });
}

/* ---------- public API ---------- */
export async function initStore() {
  db = await adapter.load();
  ready = true;
  emit();
  if (!DEMO) startLiveSync();
}

/* ---------- live sync (Supabase Realtime) ----------
   Another device or member changes a record → it appears here without a reload. RLS applies to the stream.
   Coming back to the app after a while re-reads everything, which also covers a dropped socket. */
let live = false;
let lastLoad = Date.now();
const sortKeys = (v: any): any => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
const stable = (o: object) => JSON.stringify(sortKeys(o));
function startLiveSync() {
  if (live || !workspaceId) return;
  live = true;
  const strip = (row: any): Rec => ({ ...(row.data as object), id: row.id, created_at: row.created_at });
  supabase!.channel('gd-records')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'gd_records', filter: `workspace_id=eq.${workspaceId}` }, (p) => {
      if (p.eventType === 'DELETE') {
        const id = (p.old as any)?.id;
        if (!id) return;
        const next: DB = {};
        let hit = false;
        for (const [c, rows] of Object.entries(db)) { const f = rows.filter((r) => r.id !== id); hit ||= f.length !== rows.length; next[c] = f; }
        if (hit) { db = next; emit(); }
        return;
      }
      const row = p.new as any;
      if (queue.has(row.id) || Date.now() - (localWrite.get(row.id) ?? 0) < 4000) return;
      const cur = db[row.collection] ?? [];
      const rec = strip(row);
      const i = cur.findIndex((r) => r.id === rec.id);
      if (i >= 0 && stable(cur[i]) === stable(rec)) return; // our own write echoing back (key order differs in jsonb)
      setCol(row.collection, i >= 0 ? cur.map((r) => (r.id === rec.id ? rec : r)) : [rec, ...cur]);
    })
    .subscribe();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastLoad < 60_000) return;
    lastLoad = Date.now();
    void adapter.load().then((fresh) => { db = keepPending(fresh); emit(); }).catch(() => { /* keep what we have */ });
  });
}
export const isReady = () => ready;

/** Re-read everything from the server (pull-to-refresh). Demo mode just re-renders. */
export async function refreshStore() {
  if (!ready) return;
  if (DEMO) { emit(); return; }
  lastLoad = Date.now();
  db = keepPending(await adapter.load());
  emit();
}
/** A fresh read from the server must not undo changes still on their way to it. */
function keepPending(fresh: DB): DB {
  if (!queue.size) return fresh;
  const out: DB = { ...fresh };
  for (const [c, rows] of Object.entries(db)) for (const r of rows) {
    if (!queue.has(r.id)) continue;
    const list = out[c] ?? [];
    const i = list.findIndex((x) => x.id === r.id);
    out[c] = i >= 0 ? list.map((x) => (x.id === r.id ? r : x)) : [r, ...list];
  }
  return out;
}

export function resetDemo() {
  if (!DEMO) return;
  db = buildSeed();
  demoAdapter.persist();
  emit();
}

function setCol(c: string, rows: Rec[]) {
  db = { ...db, [c]: rows };
  emit();
}

export const store = {
  all(c: Collection): Rec[] { return db[c] ?? EMPTY; },
  get(c: Collection, id: string) { return (db[c] ?? EMPTY).find((r) => r.id === id); },
  // Changes show at once; if the server refuses one, the screen goes back to what is really saved.
  add(c: Collection, data: Record<string, any>): Rec {
    const rec: Rec = { id: uid(), created_at: new Date().toISOString(), ...data };
    setCol(c, [rec, ...(db[c] ?? [])]);
    void adapter.put(c, rec).catch((e) => { setCol(c, (db[c] ?? []).filter((r) => r.id !== rec.id)); onError(e); });
    return rec;
  },
  update(c: Collection, id: string, patch: Record<string, any>) {
    let next: Rec | undefined, prev: Rec | undefined;
    setCol(c, (db[c] ?? []).map((r) => (r.id === id ? ((prev = r), (next = { ...r, ...patch })) : r)));
    if (next) void adapter.put(c, next).catch((e) => { setCol(c, (db[c] ?? []).map((r) => (r.id === id && r === next ? prev! : r))); onError(e); });
  },
  remove(c: Collection, id: string): () => void {
    const prev = db[c] ?? [];
    const idx = prev.findIndex((r) => r.id === id);
    const rec = prev[idx];
    setCol(c, prev.filter((r) => r.id !== id));
    void adapter.del(c, id).catch((e) => { if (rec && !(db[c] ?? []).some((r) => r.id === id)) setCol(c, [rec, ...(db[c] ?? [])]); onError(e); });
    return () => {
      if (!rec) return;
      const cur = [...(db[c] ?? [])];
      cur.splice(Math.min(idx, cur.length), 0, rec);
      setCol(c, cur);
      void adapter.put(c, rec).catch(onError);
    };
  },
  removeWhere(c: Collection, pred: (r: Rec) => boolean): () => void {
    const prev = db[c] ?? [];
    const gone = prev.filter(pred);
    setCol(c, prev.filter((r) => !pred(r)));
    gone.forEach((g) => void adapter.del(c, g.id).catch(onError));
    return () => { setCol(c, [...gone, ...(db[c] ?? [])]); gone.forEach((g) => void adapter.put(c, g).catch(onError)); };
  },
};

let errorHandler: (e: unknown) => void = (e) => console.error(e);
export const onStoreError = (fn: (e: unknown) => void) => { errorHandler = fn; };
function onError(e: unknown) { errorHandler(e); }

function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** Businesses come in the order the owner arranged (`sort`, see BizOrder); new ones go last, by creation time.
    The database itself returns rows in no fixed order. */
const byOrder = (a: Rec, b: Rec) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));

export function useCollection(c: Collection, filter?: (r: Rec) => boolean, deps: unknown[] = []): Rec[] {
  const raw = useSyncExternalStore(subscribe, () => db[c] ?? EMPTY);
  const rows = useMemo(() => (c === 'businesses' ? [...raw].sort(byOrder) : raw), [c, raw]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (filter ? rows.filter(filter) : rows), [rows, ...deps]);
}
export function useRecord(c: Collection, id?: string) {
  const rows = useSyncExternalStore(subscribe, () => db[c] ?? EMPTY);
  return useMemo(() => rows.find((r) => r.id === id), [rows, id]);
}
export function useStoreReady() { return useSyncExternalStore(subscribe, () => ready); }

/* ---------- photos ---------- */
export async function uploadPhoto(file: File, propertyId: string): Promise<{ url: string; path?: string }> {
  if (DEMO) return { url: await downscale(file, 1200) };
  const path = `${workspaceId}/${propertyId}/${uid()}.jpg`;
  const blob = await downscaleBlob(file, 2000);
  const { error } = await supabase!.storage.from('gd-property-photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw error;
  const { data } = await supabase!.storage.from('gd-property-photos').createSignedUrl(path, 60 * 60 * 24 * 7);
  return { url: data?.signedUrl ?? '', path };
}
/** Any file (photo or document) of a property, under <workspace>/<property>/<folder>/. Photos are downscaled first. */
export async function uploadPropertyFile(file: File, propertyId: string, folder: string, max = 1600): Promise<{ url?: string; path?: string; mime: string }> {
  const isImg = isImageFile(file);
  if (DEMO) return { url: isImg ? await downscale(file, Math.min(max, 1200)) : await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(file); }), mime: isImg ? 'image/jpeg' : file.type };
  const out = isImg ? await prepImage(file, max, 0.78) : { blob: file as Blob, mime: file.type || 'application/octet-stream', ext: extOf(file) };
  const path = `${workspaceId}/${propertyId}/${folder}/${uid()}.${out.ext}`;
  const { error } = await supabase!.storage.from('gd-property-photos').upload(path, out.blob, { contentType: out.mime });
  if (error) throw error;
  return { path, mime: out.mime };
}
/** Tenant identity documents (ID, payslips, guarantors…) live in their own private bucket that only the owner can read. */
const TENANT_BUCKET = 'gd-tenant-docs';
export async function uploadTenantDoc(file: File, propertyId: string, tenantId: string): Promise<{ url?: string; path?: string; mime: string }> {
  const isImg = isImageFile(file);
  if (DEMO) return { url: isImg ? await downscale(file, 1600) : await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(file); }), mime: isImg ? 'image/jpeg' : file.type };
  const out = isImg ? await prepImage(file, 2200, 0.86) : { blob: file as Blob, mime: file.type || 'application/octet-stream', ext: extOf(file) };   // IDs must stay legible
  const path = `${workspaceId}/${propertyId}/${tenantId}/${uid()}.${out.ext}`;
  const { error } = await supabase!.storage.from(TENANT_BUCKET).upload(path, out.blob, { contentType: out.mime });
  if (error) throw error;
  return { path, mime: out.mime };
}
export async function tenantDocUrl(path: string, download?: string): Promise<string> {
  if (DEMO || !path) return '';
  const { data } = await supabase!.storage.from(TENANT_BUCKET).createSignedUrl(path, 10 * 60, download ? { download } : undefined);
  return data?.signedUrl ?? '';
}
export async function removeTenantFile(path?: string) {
  if (DEMO || !path) return;
  await supabase!.storage.from(TENANT_BUCKET).remove([path]).catch(() => null);
}
const fileUrls = new Map<string, { at: number; url: Promise<string> }>();
/** A short-lived link to a stored file, cached for 45 minutes. */
export function propertyFileUrl(path: string): Promise<string> {
  if (DEMO || !path) return Promise.resolve('');
  const hit = fileUrls.get(path);
  if (hit && Date.now() - hit.at < 45 * 60_000) return hit.url;
  const url = supabase!.storage.from('gd-property-photos').createSignedUrl(path, 60 * 60).then(({ data }) => data?.signedUrl ?? '').catch(() => { fileUrls.delete(path); return ''; });
  fileUrls.set(path, { at: Date.now(), url });
  return url;
}
export async function signedPhotoUrl(path: string) {
  if (DEMO || !path) return '';
  const { data } = await supabase!.storage.from('gd-property-photos').createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? '';
}

const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?)$/i;
/** iPhone photos sometimes arrive with no type (HEIC from Files), so the name counts too. */
export const isImageFile = (f: File) => (f.type.startsWith('image/') && !/svg/.test(f.type)) || (!f.type && IMG_EXT.test(f.name));
const extOf = (f: File) => (f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
/** Decode a photo: createImageBitmap first, then an <img> (Safari decodes HEIC there), else null. */
async function decode(file: File): Promise<CanvasImageSource & { width: number; height: number } | null> {
  try { return await createImageBitmap(file); } catch { /* fall through */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth ? Object.assign(img, { width: img.naturalWidth, height: img.naturalHeight }) : null;
  } catch { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
/** A smaller JPEG of a photo. If the browser can't read the photo, the original file goes up as it is, never a failed upload. */
async function prepImage(file: File, max: number, quality = 0.82): Promise<{ blob: Blob; mime: string; ext: string }> {
  const original = { blob: file as Blob, mime: file.type || (/\.hei[cf]$/i.test(file.name) ? 'image/heic' : 'application/octet-stream'), ext: extOf(file) };
  const src = await decode(file);
  if (!src) return original;
  let s = Math.min(1, max / Math.max(src.width, src.height));
  if (src.width * s * src.height * s > 16_000_000) s = Math.sqrt(16_000_000 / (src.width * src.height));   // iOS canvas limit
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(src.width * s)); cv.height = Math.max(1, Math.round(src.height * s));
  const ctx = cv.getContext('2d');
  if (!ctx) return original;
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  if ('close' in src && typeof (src as ImageBitmap).close === 'function') (src as ImageBitmap).close();
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/jpeg', quality));
  cv.width = cv.height = 0;   // give the memory back right away (iOS keeps canvases around)
  return blob && blob.size ? { blob, mime: 'image/jpeg', ext: 'jpg' } : original;
}
async function downscaleBlob(file: File, max: number, quality = 0.82): Promise<Blob> {
  return (await prepImage(file, max, quality)).blob;
}
async function downscale(file: File, max: number): Promise<string> {
  const b = await downscaleBlob(file, max);
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(b); });
}

/** Recompute a derived value whenever any collection changes. */
export function useDerived<T>(fn: () => T, deps: unknown[] = []): T {
  const snap = useSyncExternalStore(subscribe, () => db);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(fn, [snap, ...deps]);
}

/* ---------- receipt copies (written by the WhatsApp agent, bucket gd-receipts) ---------- */
const receiptUrls = new Map<string, Promise<string>>();
export function signedReceiptUrl(path: string): Promise<string> {
  if (DEMO || !path) return Promise.resolve('');
  if (!receiptUrls.has(path)) {
    receiptUrls.set(path, supabase!.storage.from('gd-receipts').createSignedUrl(path, 60 * 60 * 6)
      .then(({ data }) => data?.signedUrl ?? '')
      .catch(() => { receiptUrls.delete(path); return ''; }));
  }
  return receiptUrls.get(path)!;
}
