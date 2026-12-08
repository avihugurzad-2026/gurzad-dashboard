import { useEffect, useRef, useState } from 'react';
import './tenant-docs.css';
import { Camera, Check, CloudUpload, Download, ExternalLink, FileText, HardDrive, ImagePlus, Lock, Paperclip, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { DEMO } from '../../lib/config';
import { getAccess } from '../../data/store';
import type { Rec } from '../../data/types';
import { removeTenantFile, store, tenantDocUrl, uploadTenantDoc, useCollection } from '../../data/store';
import { shortDate, today } from '../../lib/format';
import { Card, CardHead } from '../../ui/kit';
import { Sheet, useToast } from '../../ui/overlay';

/** The documents a landlord usually collects from a tenant. `need` marks the ones counted as the basic file. */
export const DOC_KINDS: { key: string; label: string; hint?: string; need?: boolean; group: 'tenant' | 'income' | 'guarantor' | 'security' | 'other' }[] = [
  { key: 'id_front', label: 'ת״ז — צד קדמי', need: true, group: 'tenant' },
  { key: 'id_back', label: 'ת״ז — צד אחורי', need: true, group: 'tenant' },
  { key: 'id_appendix', label: 'ספח ת״ז', need: true, group: 'tenant' },
  { key: 'passport_license', label: 'דרכון / רישיון נהיגה', group: 'tenant' },
  { key: 'payslips', label: 'תלושי שכר', hint: '3 אחרונים', need: true, group: 'income' },
  { key: 'bank', label: 'דפי חשבון / אישור הכנסה', hint: 'עצמאים: שומה או אישור רו״ח', group: 'income' },
  { key: 'employment', label: 'אישור העסקה', group: 'income' },
  { key: 'guarantor_id', label: 'ת״ז ערבים', hint: 'כולל ספח', group: 'guarantor' },
  { key: 'guarantor_income', label: 'תלושים / הכנסה של ערבים', group: 'guarantor' },
  { key: 'promissory_note', label: 'שטר חוב חתום', group: 'security' },
  { key: 'checks', label: 'צ׳קים לביטחון / שכירות', hint: 'צילום של הצ׳קים', group: 'security' },
  { key: 'bank_guarantee', label: 'ערבות בנקאית / פיקדון', group: 'security' },
  { key: 'signed_lease', label: 'חוזה חתום', group: 'other' },
  { key: 'other', label: 'אחר', group: 'other' },
];
const GROUPS: [string, string][] = [['tenant', 'זיהוי'], ['income', 'הכנסות'], ['guarantor', 'ערבים'], ['security', 'בטוחות'], ['other', 'נוסף']];

function useDocUrl(d?: Rec | null) {
  const [url, setUrl] = useState<string>(d?.url ?? '');
  useEffect(() => {
    let live = true;
    if (d?.url) setUrl(d.url); else if (d?.path) void tenantDocUrl(d.path).then((u) => live && setUrl(u)); else setUrl('');
    return () => { live = false; };
  }, [d?.url, d?.path]);
  return url;
}
/** Is the owner's Google connection allowed to write to Drive? Checked once per session. */
let driveCache: Promise<{ connected: boolean; drive: boolean; email?: string }> | null = null;
function useDrive() {
  const [st, setSt] = useState<{ connected: boolean; drive: boolean; email?: string } | null>(null);
  useEffect(() => {
    if (DEMO || getAccess().role !== 'owner') { setSt(null); return; }
    driveCache ??= api('/api/google?action=drive-status').catch(() => ({ connected: false, drive: false }));
    void driveCache.then(setSt);
  }, []);
  return st;
}
async function connectDrive() {
  try { sessionStorage.setItem('gd-after-google', location.pathname); } catch { /* */ }
  const { url } = await api<{ url: string }>('/api/google?action=start');
  location.href = url;
}
const isImage = (d: Rec) => String(d.mime ?? '').startsWith('image/');

function DocThumb({ d, onClick }: { d: Rec; onClick: () => void }) {
  const url = useDocUrl(isImage(d) ? d : null);
  return (
    <button type="button" className="td-thumb" onClick={onClick} aria-label={d.name || 'מסמך'}>
      {isImage(d) ? (url ? <img src={url} alt="" loading="lazy" /> : <span className="td-ph" />) : <span className="td-file"><FileText size={18} /><small>{String(d.name ?? '').split('.').pop()?.slice(0, 4)}</small></span>}
    </button>
  );
}

/** One tenant's private document file: ID, income, guarantors, securities. Visible to the owner only. */
export function TenantDocs({ p, t }: { p: Rec; t: Rec }) {
  const docs = useCollection('tenant_docs', (d) => d.tenant_id === t.id, [t.id]);
  const toast = useToast();
  const [kind, setKind] = useState<string | null>(null);
  const [view, setView] = useState<Rec | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null), file = useRef<HTMLInputElement>(null);
  const target = useRef<string>('other');
  const byKind = (k: string) => docs.filter((d) => d.kind === k).sort((a, b) => String(a.added).localeCompare(String(b.added)));
  const need = DOC_KINDS.filter((k) => k.need);
  const have = need.filter((k) => byKind(k.key).length).length;
  const drive = useDrive();
  const [syncing, setSyncing] = useState(false);
  const inDrive = docs.filter((d) => d.drive_id).length;
  const backup = async (ids?: string[], quiet = false) => {
    if (!drive?.drive) return;
    setSyncing(true);
    try {
      const r = await api<{ done: number; left: number; failed?: number }>('/api/google?action=drive-backup', { body: { ids } });
      if (!quiet) toast(r.left ? `גובו ${r.done}, נשארו ${r.left}. ממשיך בגיבוי הלילי.` : 'הכול מגובה בדרייב');
    } catch (e: any) { if (!quiet) toast(e?.message || 'הגיבוי לדרייב נכשל'); }
    setSyncing(false);
  };

  const add = async (files: FileList | null) => {
    const k = target.current;
    if (!files?.length) return;
    setBusy(k);
    const added: string[] = [];
    try {
      for (const f of Array.from(files)) {
        const { url, path, mime } = await uploadTenantDoc(f, p.id, t.id);
        added.push(store.add('tenant_docs', { property_id: p.id, tenant_id: t.id, kind: k, url, path, mime, name: f.name, added: today() }).id);
      }
      if (drive?.drive) setTimeout(() => void backup(added, true), 1500); // after the record reached the server
      toast(files.length > 1 ? `${files.length} קבצים נשמרו` : 'נשמר בתיק השוכר');
    } catch { toast('ההעלאה נכשלה. נסה שוב.'); }
    setBusy(null);
  };
  const pick = (k: string, how: 'cam' | 'gal' | 'file') => { target.current = k; (how === 'cam' ? cam : how === 'gal' ? gal : file).current?.click(); };
  const del = (d: Rec) => {
    setView(null);
    const undo = store.remove('tenant_docs', d.id);
    let undone = false;
    toast('המסמך נמחק', () => { undone = true; undo(); });
    setTimeout(() => { if (!undone) void removeTenantFile(d.path); }, 8000);
  };
  const cur = kind ? DOC_KINDS.find((k) => k.key === kind) : null;

  return (
    <Card className="lg-7 md-12">
      <span id={`docs-${t.id}`} style={{ position: 'relative', top: -90 }} />
      <CardHead title={`ת״ז ומסמכים · ${t.name}`} sub={<span className="row" style={{ gap: 6 }}><Lock size={13} />גלוי רק לך · {have}/{need.length} מסמכי בסיס</span>}>
        {drive && (!drive.drive
          ? <button className="btn btn-soft btn-sm" onClick={() => void connectDrive()}><HardDrive size={14} />{drive.connected ? 'אישור גיבוי לדרייב' : 'חיבור דרייב לגיבוי'}</button>
          : docs.length > 0 && (inDrive < docs.length
            ? <button className="btn btn-soft btn-sm" disabled={syncing} onClick={() => void backup()}><CloudUpload size={14} />{syncing ? 'מגבה…' : `גיבוי לדרייב · ${inDrive}/${docs.length}`}</button>
            : <span className="chip" title={drive.email ?? ''}><HardDrive size={14} />מגובה בדרייב</span>))}
      </CardHead>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={file} type="file" accept="application/pdf,image/*,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {GROUPS.map(([g, gl]) => (
        <div key={g} className="td-group">
          <div className="td-gl">{gl}</div>
          <div className="td-grid">
            {DOC_KINDS.filter((k) => k.group === g).map((k) => {
              const list = byKind(k.key);
              return (
                <div key={k.key} className={`td-tile${list.length ? ' has' : ''}`}>
                  <button type="button" className="td-head" onClick={() => setKind(k.key)}>
                    <span className="td-ok" aria-hidden>{list.length ? <Check size={13} /> : null}</span>
                    <span className="td-name">{k.label}{k.need && !list.length && <span className="td-need">חובה</span>}{k.hint && <small>{k.hint}</small>}</span>
                    {list.length > 0 && <span className="td-count">{list.length}</span>}
                  </button>
                  {list.length > 0 && <div className="td-thumbs">{list.slice(0, 4).map((d) => <DocThumb key={d.id} d={d} onClick={() => setView(d)} />)}</div>}
                  <div className="td-acts">
                    {busy === k.key ? <span className="meta">מעלה…</span> : <>
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => pick(k.key, 'cam')}><Camera size={14} />צילום</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => pick(k.key, 'gal')} aria-label="מהגלריה"><ImagePlus size={14} /></button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => pick(k.key, 'file')} aria-label="קובץ PDF"><Paperclip size={14} /></button>
                    </>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <Sheet open={!!cur} onClose={() => setKind(null)} title={cur?.label ?? ''}>
        {cur && (byKind(cur.key).length === 0 ? <p className="meta">עוד אין קבצים. מצלמים או מעלים מהכפתורים בכרטיס.</p> : (
          <div className="td-thumbs lg">{byKind(cur.key).map((d) => <DocThumb key={d.id} d={d} onClick={() => setView(d)} />)}</div>
        ))}
      </Sheet>
      {view && <DocViewer d={view} onClose={() => setView(null)} onDelete={() => del(view)} />}
    </Card>
  );
}

function DocViewer({ d, onClose, onDelete }: { d: Rec; onClose: () => void; onDelete: () => void }) {
  const url = useDocUrl(d);
  const label = DOC_KINDS.find((k) => k.key === d.kind)?.label ?? 'מסמך';
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  const download = async () => {
    const u = d.path ? await tenantDocUrl(d.path, d.name || 'document') : url;
    if (u) window.open(u, '_blank', 'noopener');
  };
  return (
    <div className="td-viewer" role="dialog" aria-modal="true" aria-label={label}>
      <div className="td-vbar">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="סגירה"><X size={18} /></button>
        <div className="grow"><b>{label}</b><div className="meta">{d.added ? shortDate(d.added) : ''}{d.name ? ` · ${d.name}` : ''}</div></div>
        {d.drive_link && <a className="icon-btn" href={d.drive_link} target="_blank" rel="noreferrer" aria-label="פתיחה בדרייב"><ExternalLink size={17} /></a>}
        <button type="button" className="icon-btn" onClick={() => void download()} aria-label="הורדה"><Download size={17} /></button>
        <button type="button" className="icon-btn" onClick={onDelete} aria-label="מחיקה"><Trash2 size={17} /></button>
      </div>
      <div className="td-vbody">
        {!url ? <span className="meta">טוען…</span> : isImage(d) ? <img src={url} alt={label} /> : String(d.mime).includes('pdf') ? <iframe src={url} title={label} /> : <a className="btn btn-primary" href={url} target="_blank" rel="noreferrer">פתיחת הקובץ</a>}
      </div>
    </div>
  );
}
