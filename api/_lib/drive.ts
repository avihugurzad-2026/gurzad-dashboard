import { HttpError, sbAdmin } from './server.js';
import { accessToken, tokenRow, type TokenRow } from './google.js';

// Backup of the tenant documents (bucket gd-tenant-docs) to the owner's Google Drive.
// Scope drive.file: the app sees only what it created, so the folders are found by appProperties it set itself.
// Tree: גורזאד דשבורד / נכסים / <property> / <tenant> / <file>. Each record gets drive_id + drive_link once copied.
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink';
const FOLDER = 'application/vnd.google-apps.folder';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

async function g(token: string, url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const j: any = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) {
    console.error('drive', r.status, JSON.stringify(j).slice(0, 300));
    const reason = j?.error?.errors?.[0]?.reason ?? j?.error?.details?.[0]?.reason ?? '';
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason) || /has not been used|is disabled/i.test(j?.error?.message ?? '')) throw new HttpError(503, 'צריך להפעיל את Google Drive API בפרויקט של גוגל');
    throw new HttpError(409, 'צריך לחבר את גוגל מחדש כדי לאשר גיבוי לדרייב');
  }
  if (!r.ok) { console.error('drive', r.status, JSON.stringify(j).slice(0, 300)); throw new HttpError(502, 'Google Drive לא הגיב כמו שצריך'); }
  return j;
}

const clean = (s: string) => String(s || '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'ללא שם';

/** A folder this app made earlier for `key` (found by appProperties), or a new one. Renamed if the name changed. */
async function folder(token: string, key: string, name: string, parent: string | null, cache: Map<string, string>) {
  const hit = cache.get(key);
  if (hit) return hit;
  const q = `appProperties has { key='gd' and value='${key.replace(/'/g, '')}' } and mimeType='${FOLDER}' and trashed=false`;
  const found = await g(token, `${API}?${new URLSearchParams({ q, fields: 'files(id,name)', pageSize: '1', spaces: 'drive' })}`);
  let id: string = found.files?.[0]?.id;
  if (id && found.files[0].name !== name) await g(token, `${API}/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  if (!id) {
    const made = await g(token, `${API}?fields=id`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: parent ? [parent] : undefined, appProperties: { gd: key } }) });
    id = made.id;
  }
  cache.set(key, id);
  return id;
}

const KIND_LABEL: Record<string, string> = {
  id: 'תעודת זהות', id_front: 'תז קדמי', id_back: 'תז אחורי', id_appendix: 'ספח', passport_license: 'דרכון או רישיון', payslips: 'תלוש שכר', bank: 'דפי חשבון',
  employment: 'אישור העסקה', guarantor_id: 'תז ערב', guarantor_income: 'הכנסות ערב', promissory_note: 'שטר חוב', checks: 'צקים', bank_guarantee: 'ערבות בנקאית',
  signed_lease: 'חוזה חתום', other: 'מסמך',
};

/** Copy every tenant document of the workspace that is not in Drive yet. Returns counts; stops early near `budgetMs`. */
export async function backupTenantDocs(row: TokenRow, opts: { budgetMs?: number; only?: string[] } = {}) {
  const t0 = Date.now(), budget = opts.budgetMs ?? 25_000;
  const sb = sbAdmin();
  const ws = row.workspace_id;
  const { data: recs, error } = await sb.from('gd_records').select('id, collection, data').eq('workspace_id', ws).in('collection', ['tenant_docs', 'tenants', 'properties']);
  if (error) throw error;
  const by = (c: string) => (recs ?? []).filter((r) => r.collection === c);
  const props = new Map(by('properties').map((r) => [r.id, r.data as any]));
  const tenants = new Map(by('tenants').map((r) => [r.id, r.data as any]));
  let todo = by('tenant_docs').filter((r) => (r.data as any).path && !(r.data as any).drive_id);
  if (opts.only?.length) todo = todo.filter((r) => opts.only!.includes(r.id));
  const total = by('tenant_docs').length;
  if (!todo.length) return { done: 0, left: 0, total, backed: total - by('tenant_docs').filter((r) => !(r.data as any).drive_id).length };

  const token = await accessToken(row);
  const cache = new Map<string, string>();
  const root = await folder(token, `root:${ws}`, 'גורזאד דשבורד', null, cache);
  const propsRoot = await folder(token, `props:${ws}`, 'נכסים', root, cache);
  let done = 0, failed = 0;
  for (const r of todo) {
    if (Date.now() - t0 > budget) break;
    const d = r.data as any;
    try {
      const p = props.get(d.property_id), t = tenants.get(d.tenant_id);
      const pf = await folder(token, `prop:${d.property_id}`, clean(p?.name || p?.address || 'נכס'), propsRoot, cache);
      const tf = d.tenant_id
        ? await folder(token, `tenant:${d.tenant_id}`, clean(t?.name || 'שוכר'), pf, cache)
        : await folder(token, `secure:${d.property_id}`, 'בטחונות וערבויות', pf, cache);
      const { data: blob, error: dl } = await sb.storage.from('gd-tenant-docs').download(d.path);
      if (dl || !blob) throw dl || new Error('download');
      const ext = String(d.path).split('.').pop();
      const name = `${KIND_LABEL[d.kind] ?? 'מסמך'} · ${d.added ?? ''}${d.name && !/^image\.|^IMG_|^\d+\./i.test(d.name) ? ` · ${clean(d.name).replace(/\.[^.]+$/, '')}` : ''}.${ext}`;
      const meta = { name, parents: [tf], appProperties: { gd: `doc:${r.id}` } };
      const boundary = 'gd' + Math.random().toString(36).slice(2);
      const head = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${d.mime || 'application/octet-stream'}\r\n\r\n`;
      const body = new Blob([head, await blob.arrayBuffer(), `\r\n--${boundary}--`]);
      const up = await g(token, UPLOAD, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
      // merge into the record: the app's Realtime picks it up and shows "בדרייב"
      const { data: cur } = await sb.from('gd_records').select('data').eq('id', r.id).maybeSingle();
      if (!cur) continue; // deleted meanwhile
      await sb.from('gd_records').update({ data: { ...(cur.data as any), drive_id: up.id, drive_link: up.webViewLink, drive_at: new Date().toISOString() } }).eq('id', r.id);
      done++;
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) throw e;
      console.error('drive backup', r.id, e); failed++;
    }
  }
  const left = todo.length - done;
  return { done, failed, left, total, backed: total - left };
}

/** Daily safety net: every connected owner's workspace. */
export async function backupAll() {
  const sb = sbAdmin();
  const { data: owners } = await sb.from('gd_memberships').select('user_id').eq('role', 'owner');
  const out: Record<string, unknown> = {};
  for (const o of owners ?? []) {
    const row = await tokenRow(o.user_id);
    if (!row) continue;
    try { out[o.user_id.slice(0, 8)] = await backupTenantDocs(row, { budgetMs: 40_000 }); }
    catch (e: any) { out[o.user_id.slice(0, 8)] = { error: e?.message ?? String(e) }; }
  }
  return out;
}
