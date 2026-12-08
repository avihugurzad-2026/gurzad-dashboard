import { handler, HttpError, requireMember, sbAdmin } from './_lib/server.js';
import { requireElevated } from './_lib/mfa.js';
import { scanIdDocs, scanLease } from './_lib/gemini.js';

// Tenant documents (owner only).
// POST { action: 'scan-id', doc_ids: [...] } → Gemini reads the ID photos (one combined image, or front + back,
// plus the appendix if given) and returns the details for the person to confirm. Nothing is saved here.
// POST { action: 'scan-lease', lease_id } → Gemini reads the signed lease files attached to that lease and returns its terms.
const BUCKET = 'gd-tenant-docs';

export default handler(async (req, res) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const b = req.body ?? {};
  if (b.action === 'scan-lease') { // the signed lease (not ID data): a signed-in owner is enough
    const m = await requireMember(req);
    if (m.role !== 'owner') throw new HttpError(403, 'רק לבעלים');
    return void res.json({ fields: await readLease(m.workspaceId, String(b.lease_id ?? '')) });
  }
  const me = await requireElevated(req); // tenant ID photos: verified session only
  if (me.role !== 'owner') throw new HttpError(403, 'רק לבעלים');
  if (b.action !== 'scan-id') throw new HttpError(400, 'פעולה לא מוכרת');
  const ids: string[] = Array.isArray(b.doc_ids) ? b.doc_ids.filter((x: unknown) => typeof x === 'string').slice(0, 4) : [];
  if (!ids.length) throw new HttpError(400, 'לא נבחרו תמונות');

  const sb = sbAdmin();
  const { data: recs, error } = await sb.from('gd_records').select('id, data').eq('workspace_id', me.workspaceId).eq('collection', 'tenant_docs').in('id', ids);
  if (error) throw error;
  const files: { mime: string; data: string }[] = [];
  for (const r of recs ?? []) {
    const d = r.data as any;
    if (!d.path || !(String(d.mime).startsWith('image/') || String(d.mime).includes('pdf'))) continue;
    const { data: blob, error: dl } = await sb.storage.from(BUCKET).download(d.path);
    if (dl || !blob) continue;
    if (blob.size > 12 * 1024 * 1024) continue;
    files.push({ mime: d.mime, data: Buffer.from(await blob.arrayBuffer()).toString('base64') });
  }
  if (!files.length) throw new HttpError(400, 'לא נמצאו תמונות לקריאה');
  res.json({ fields: await scanIdDocs(files) });
});

async function readLease(ws: string, leaseId: string) {
  if (!leaseId) throw new HttpError(400, 'חסר חוזה');
  const sb = sbAdmin();
  const { data: rec, error } = await sb.from('gd_records').select('data').eq('workspace_id', ws).eq('collection', 'leases').eq('id', leaseId).maybeSingle();
  if (error) throw error;
  const list: { path?: string; mime?: string }[] = ((rec?.data as any)?.files ?? []).filter((f: any) => f.path && String(f.path).startsWith(`${ws}/`));
  const files: { mime: string; data: string }[] = [];
  let size = 0;
  for (const f of list.slice(0, 8)) {
    if (!(String(f.mime).startsWith('image/') || String(f.mime).includes('pdf'))) continue;
    const { data: blob, error: dl } = await sb.storage.from('gd-property-photos').download(f.path!);
    if (dl || !blob) continue;
    size += blob.size;
    if (size > 18 * 1024 * 1024) break;   // Gemini inline limit
    files.push({ mime: String(f.mime), data: Buffer.from(await blob.arrayBuffer()).toString('base64') });
  }
  if (!files.length) throw new HttpError(400, 'צריך קודם לצרף את קובץ החוזה (PDF או תמונה)');
  return scanLease(files);
}
