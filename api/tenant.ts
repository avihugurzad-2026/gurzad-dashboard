import { handler, HttpError, requireMember, sbAdmin } from './_lib/server.js';
import { scanIdDocs } from './_lib/gemini.js';

// Tenant documents (owner only).
// POST { action: 'scan-id', doc_ids: [...] } → Gemini reads the ID photos (one combined image, or front + back,
// plus the appendix if given) and returns the details for the person to confirm. Nothing is saved here.
const BUCKET = 'gd-tenant-docs';

export default handler(async (req, res) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const me = await requireMember(req);
  if (me.role !== 'owner') throw new HttpError(403, 'רק לבעלים');
  const b = req.body ?? {};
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
