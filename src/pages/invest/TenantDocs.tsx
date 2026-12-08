import React, { useEffect, useRef, useState } from 'react';
import './tenant-docs.css';
import { Camera, Check, CloudUpload, Download, ExternalLink, FileText, HardDrive, ImagePlus, Lock, Paperclip, Sparkles, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { DEMO } from '../../lib/config';
import { getAccess } from '../../data/store';
import type { Rec } from '../../data/types';
import { removeTenantFile, store, tenantDocUrl, uploadTenantDoc, useCollection } from '../../data/store';
import { shortDate, today } from '../../lib/format';
import { Card, CardHead } from '../../ui/kit';
import { Protected } from '../../ui/StepUp';
import { Sheet, useToast } from '../../ui/overlay';

/** The documents a landlord usually collects from a tenant. `need` marks the ones counted as the basic file. */
export const DOC_KINDS: { key: string; label: string; hint?: string; need?: boolean; group: 'tenant' | 'income' | 'guarantor' | 'security' | 'other' }[] = [
  { key: 'id', label: 'תעודת זהות', hint: 'תמונה אחת, או שתיים: קדימה ואחורה', need: true, group: 'tenant' },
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
/** Older uploads used two slots for the ID; they now share one. */
const kindOf = (d: Rec) => (d.kind === 'id_front' || d.kind === 'id_back' ? 'id' : d.kind);
const ID_KINDS = ['id', 'id_appendix', 'passport_license'];
const validIsraeliId = (v: string) => {
  const s = v.replace(/\D/g, '');
  if (!s || s.length > 9) return false;
  const p = s.padStart(9, '0');
  return [...p].reduce((a, c, i) => { const n = Number(c) * ((i % 2) + 1); return a + (n > 9 ? n - 9 : n); }, 0) % 10 === 0;
};
type IdFields = Record<string, any>;
const ID_FIELDS: [string, string, string?][] = [
  ['first_name', 'שם פרטי'], ['last_name', 'שם משפחה'], ['id_number', 'מספר ת״ז', 'ltr'], ['birth_date', 'תאריך לידה', 'date'],
  ['gender', 'מין'], ['father_name', 'שם האב'], ['mother_name', 'שם האם'], ['place_of_birth', 'מקום לידה'],
  ['issue_date', 'תאריך הנפקה', 'date'], ['expiry_date', 'תוקף', 'date'], ['address', 'כתובת (ספח)'], ['city', 'יישוב'],
  ['marital_status', 'מצב משפחתי'], ['spouse_name', 'בן/בת זוג'], ['first_name_en', 'First name', 'ltr'], ['last_name_en', 'Last name', 'ltr'],
];

const GROUPS: [string, string][] = [['tenant', 'זיהוי'], ['income', 'הכנסות'], ['guarantor', 'ערבים'], ['security', 'בטוחות'], ['other', 'נוסף']];
/** Guarantees, checks, guarantors and the signed lease belong to the property, not to one tenant. */
const PROPERTY_GROUPS = ['guarantor', 'security'];
const PROPERTY_KINDS = new Set([...DOC_KINDS.filter((k) => PROPERTY_GROUPS.includes(k.group)).map((k) => k.key), 'signed_lease']);
const isPropertyDoc = (d: Rec) => !d.tenant_id || PROPERTY_KINDS.has(kindOf(d));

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
/** Without `t`: the property's own file (guarantees, checks, guarantors, signed lease). With `t`: that tenant's ID, income and other papers. */
type DocsProps = { p: Rec; t?: Rec; lease?: Rec; className?: string };
export function TenantDocs(props: DocsProps) {
  const { t, className = 'lg-7 md-12' } = props;
  return (
    <Protected collection="tenant_docs" className={className} title={t ? `ת״ז ומסמכים · ${t.name}` : 'בטחונות וערבויות של הנכס'}
      text={t ? 'צילומי הת״ז, הספח ומסמכי השוכר רגישים. כדי לראות אותם צריך לאמת שזה אתה.' : 'הצ׳קים, הערבויות ושטרי החוב רגישים. כדי לראות אותם צריך לאמת שזה אתה.'}>
      <TenantDocsInner {...props} />
    </Protected>
  );
}

/** The tenant's protected details (ID number, birth date, what was read from the ID). */
export const usePrivate = (tenantId?: string) => useCollection('tenant_private', (d) => d.tenant_id === tenantId, [tenantId])[0];
export function savePrivate(p: Rec, t: Rec, patch: Record<string, any>) {
  const cur = store.all('tenant_private').find((d) => d.tenant_id === t.id);
  if (cur) store.update('tenant_private', cur.id, patch);
  else store.add('tenant_private', { tenant_id: t.id, property_id: p.id, ...patch });
}

function TenantDocsInner({ p, t, lease, className = 'lg-7 md-12' }: DocsProps) {
  const priv = usePrivate(t?.id);
  const scope = t ? 'tenant' : 'property';
  const docs = useCollection('tenant_docs', (d) => (t ? d.tenant_id === t.id && !isPropertyDoc(d) : d.property_id === p.id && isPropertyDoc(d)), [p.id, t?.id]);
  const kinds = DOC_KINDS.filter((k) => (scope === 'property' ? PROPERTY_KINDS.has(k.key) || k.key === 'other' : !PROPERTY_KINDS.has(k.key)));
  const groups = GROUPS.filter(([g]) => kinds.some((k) => k.group === g));
  const toast = useToast();
  const [kind, setKind] = useState<string | null>(null);
  const [view, setView] = useState<Rec | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const cam = useRef<HTMLInputElement>(null), gal = useRef<HTMLInputElement>(null), file = useRef<HTMLInputElement>(null);
  const target = useRef<string>('other');
  const byKind = (k: string) => docs.filter((d) => kindOf(d) === k).sort((a, b) => String(a.added).localeCompare(String(b.added)));
  const drive = useDrive();
  const [scan, setScan] = useState<{ busy: boolean; fields?: IdFields } | null>(null);
  const idImages = docs.filter((d) => ID_KINDS.includes(kindOf(d)) && (isImage(d) || String(d.mime).includes('pdf')));
  const readId = async () => {
    if (DEMO) { toast('בדמו אין חיבור ל-Gemini'); return; }
    setScan({ busy: true });
    try {
      const pick = [...idImages].sort((a, b) => ID_KINDS.indexOf(kindOf(a)) - ID_KINDS.indexOf(kindOf(b))).slice(0, 4).map((d) => d.id);
      const r = await api<{ fields: IdFields }>('/api/tenant', { body: { action: 'scan-id', doc_ids: pick } });
      setScan({ busy: false, fields: r.fields });
    } catch (e: any) { setScan(null); toast(e?.message || 'הקריאה נכשלה. נסה שוב.'); }
  };
  const saveId = ({ manual, ...f }: IdFields) => {
    const name = [f.first_name, f.last_name].filter(Boolean).join(' ').trim() || f.full_name;
    const patch: Record<string, any> = { id_details: { ...f, ...(manual ? { edited_at: new Date().toISOString() } : { read_at: new Date().toISOString() }) } };
    if (f.id_number) patch.id_number = String(f.id_number).replace(/\D/g, '');
    if (f.birth_date) patch.birth_date = f.birth_date;
    if (t) { savePrivate(p, t, patch); if (name && name !== t.name) store.update('tenants', t.id, { name }); }
    setScan(null);
    toast(manual ? 'פרטי הת״ז נשמרו' : 'פרטי השוכר עודכנו מהתעודה');
  };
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

  const [overKind, setOverKind] = useState<string | null>(null);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dropProps = (k: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); if (overKind !== k) setOverKind(k); },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOverKind((o) => (o === k ? null : o)); },
    onDrop: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); setOverKind(null); target.current = k; void add(e.dataTransfer.files); },
  });
  const add = async (files: FileList | null) => {
    const k = target.current;
    if (!files?.length) return;
    setBusy(k);
    const added: string[] = [];
    try {
      for (const f of Array.from(files)) {
        const { url, path, mime } = await uploadTenantDoc(f, p.id, t?.id ?? 'property');
        added.push(store.add('tenant_docs', { property_id: p.id, tenant_id: t?.id ?? null, kind: k, url, path, mime, name: f.name, added: today() }).id);
      }
      if (drive?.drive) setTimeout(() => void backup(added, true), 1500); // after the record reached the server
      toast(files.length > 1 ? `${files.length} קבצים נשמרו` : t ? 'נשמר בתיק השוכר' : 'נשמר בתיק הנכס');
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
    <Card className={className}>
      <span id={t ? `docs-${t.id}` : `secure-${p.id}`} style={{ position: 'relative', top: -90 }} />
      <CardHead title={t ? `ת״ז ומסמכים · ${t.name}` : 'בטחונות וערבויות של הנכס'} sub={<span className="row" style={{ gap: 6 }}><Lock size={13} />גלוי רק לך</span>}>
        {drive && (!drive.drive
          ? <button className="btn btn-soft btn-sm" onClick={() => void connectDrive()}><HardDrive size={14} />{drive.connected ? 'אישור גיבוי לדרייב' : 'חיבור דרייב לגיבוי'}</button>
          : docs.length > 0 && (inDrive < docs.length
            ? <button className="btn btn-soft btn-sm" disabled={syncing} onClick={() => void backup()}><CloudUpload size={14} />{syncing ? 'מגבה…' : `גיבוי לדרייב · ${inDrive}/${docs.length}`}</button>
            : <span className="chip" title={drive.email ?? ''}><HardDrive size={14} />מגובה בדרייב</span>))}
      </CardHead>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={file} type="file" accept="application/pdf,image/*,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {!t && <GuaranteeBox lease={lease} />}
      {groups.map(([g, gl]) => (
        <div key={g} className="td-group">
          <div className="td-gl">{gl}</div>
          <div className="td-grid">
            {kinds.filter((k) => k.group === g).map((k) => {
              const list = byKind(k.key);
              return (
                <div key={k.key} className={`td-tile${list.length ? ' has' : ''}${overKind === k.key ? ' drop-over' : ''}`} {...dropProps(k.key)}>
                  <button type="button" className="td-head" onClick={() => setKind(k.key)}>
                    <span className="td-ok" aria-hidden>{list.length ? <Check size={13} /> : null}</span>
                    <span className="td-name">{k.label}{k.hint && <small>{k.hint}</small>}</span>
                    {list.length > 0 && <span className="td-count">{list.length}</span>}
                  </button>
                  {list.length > 0 && <div className="td-thumbs">{list.slice(0, 4).map((d) => <DocThumb key={d.id} d={d} onClick={() => setView(d)} />)}</div>}
                  {t && k.key === 'id' && list.length > 0 && <button type="button" className="btn btn-primary btn-sm td-scan" disabled={scan?.busy} onClick={() => void readId()}><Sparkles size={14} />{scan?.busy ? 'קורא את התעודה…' : priv?.id_details ? 'קריאה מחדש של הפרטים' : 'חילוץ פרטים מהתעודה'}</button>}
                  {t && k.key === 'id' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScan({ busy: false, fields: { first_name: priv?.id_details?.first_name ?? '', last_name: priv?.id_details?.last_name ?? '', ...(priv?.id_details ?? {}), id_number: priv?.id_number ?? '', birth_date: priv?.birth_date ?? '', manual: true } })}>עריכת פרטי ת״ז</button>}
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

      <Sheet open={!!cur} onClose={() => setKind(null)} title={cur?.label ?? ''}><div className="sheet-body">
        {cur && (byKind(cur.key).length === 0 ? <p className="meta">עוד אין קבצים. מצלמים או מעלים מהכפתורים בכרטיס.</p> : (
          <div className="td-thumbs lg">{byKind(cur.key).map((d) => <DocThumb key={d.id} d={d} onClick={() => setView(d)} />)}</div>
        ))}
      </div></Sheet>
      {scan?.fields && <IdConfirm f={scan.fields} onCancel={() => setScan(null)} onSave={saveId} />}
      {view && <DocViewer d={view} onClose={() => setView(null)} onDelete={() => del(view)} />}
    </Card>
  );
}

function IdConfirm({ f, onCancel, onSave }: { f: IdFields; onCancel: () => void; onSave: (f: IdFields) => void }) {
  const [v, setV] = useState<IdFields>(() => ({ ...f }));
  const idOk = !v.id_number || validIsraeliId(String(v.id_number));
  const expired = v.expiry_date && v.expiry_date < today();
  return (
    <Sheet open onClose={onCancel} title={f.manual ? 'פרטי תעודת הזהות' : 'הפרטים שנקראו מהתעודה'} footer={<div className="sheet-foot"><span className="grow" /><button className="btn btn-ghost" onClick={onCancel}>ביטול</button><button className="btn btn-primary" onClick={() => onSave(v)}><Check size={15} />שמירה בפרטי השוכר</button></div>}><div className="sheet-body">
      <p className="meta" style={{ marginTop: 0 }}>{f.manual ? 'הפרטים נשמרים בתיק המוגן של השוכר, ונפתחים רק אחרי אימות נוסף.' : 'Gemini קרא את התמונות. כדאי לעבור על הפרטים ולתקן אם צריך לפני השמירה.'}</p>
      {!idOk && <p className="neg" style={{ margin: '0 0 10px' }}>ספרת הביקורת של מספר הת״ז לא מסתדרת. כדאי לבדוק מול התמונה.</p>}
      {expired && <p className="neg" style={{ margin: '0 0 10px' }}>תוקף התעודה עבר.</p>}
      {f.notes && <p className="meta">{f.notes}</p>}
      <div className="td-form">
        {ID_FIELDS.filter(([k]) => k in v || ['first_name', 'last_name', 'id_number', 'birth_date'].includes(k)).map(([k, label, kind]) => (
          <label key={k} className="field"><span>{label}</span>
            <input className="input" dir={kind === 'ltr' ? 'ltr' : undefined} type={kind === 'date' ? 'date' : 'text'} inputMode={k === 'id_number' ? 'numeric' : undefined} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </label>
        ))}
      </div>
      {Array.isArray(v.children) && v.children.length > 0 && <p className="meta">ילדים בספח: {v.children.map((c: any) => c.name).filter(Boolean).join(', ')}</p>}
    </div></Sheet>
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

/** A separate box in the property's securities card: what guarantees the lease requires, in words (Gemini fills it from the lease). */
function GuaranteeBox({ lease }: { lease?: Rec }) {
  const toast = useToast();
  const [edit, setEdit] = useState<string | null>(null);
  if (!lease) return null;
  const save = () => { store.update('leases', lease.id, { guarantee: (edit ?? '').trim() }); setEdit(null); toast('נשמר'); };
  return (
    <div className="td-guarantee">
      <div className="spread"><b>הבטוחות לפי החוזה</b>{edit === null && <button className="btn btn-ghost btn-sm" onClick={() => setEdit(lease.guarantee ?? '')}>{lease.guarantee ? 'עריכה' : 'הוספה'}</button>}</div>
      {edit === null
        ? <p className={lease.guarantee ? '' : 'meta'}>{lease.guarantee || 'עוד לא צוין. למשל: ערבות בנקאית 3 חודשים, שטר חוב 50,000 ₪ ו-2 ערבים.'}</p>
        : <>
          <textarea className="input" rows={2} autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} aria-label="הבטוחות לפי החוזה" placeholder="ערבות בנקאית, שטר חוב, ערבים, צ׳קים, פיקדון" />
          <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><button className="btn btn-ghost btn-sm" onClick={() => setEdit(null)}>ביטול</button><button className="btn btn-primary btn-sm" onClick={save}>שמירה</button></div>
        </>}
    </div>
  );
}
