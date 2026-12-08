import { useEffect, useRef, useState } from 'react';
import { useFileDrop } from '../../../ui/drop';
import { AnimatePresence, motion } from 'motion/react';
import { Camera, ChevronLeft, ChevronRight, FileText, ImagePlus, Paperclip, Star, Trash2, X, Eraser } from 'lucide-react';
import { propertyFileUrl, store, uploadPropertyFile } from '../../../data/store';
import { uid } from '../../../lib/format';
import { useToast } from '../../../ui/overlay';
import { easeOut } from '../../../ui/kit';
import type { Attachment, Protocol } from './engine';

/* ---------------- protocol writes ----------------
   Always patch from the latest saved copy, never from a render's closure: photos finish uploading
   one by one while the person keeps marking items. */
export const getP = (id: string) => store.get('ho_protocols', id) as unknown as Protocol | undefined;
export function patchP(id: string, fn: (p: Protocol) => Partial<Protocol> | null | undefined) {
  const p = getP(id);
  if (!p) return;
  const patch = fn(p);
  if (patch) store.update('ho_protocols', id, patch as Record<string, any>);
}
export const logP = (p: Protocol, action: string, detail?: string) => [...p.log, { at: new Date().toISOString(), action, detail }].slice(-400);

/* ---------------- file urls ---------------- */
export function useFileUrl(a?: Pick<Attachment, 'url' | 'path'> | null) {
  const [url, setUrl] = useState(a?.url ?? '');
  useEffect(() => {
    let live = true;
    if (a?.url) setUrl(a.url);
    else if (a?.path) void propertyFileUrl(a.path).then((u) => live && setUrl(u));
    else setUrl('');
    return () => { live = false; };
  }, [a?.url, a?.path]);
  return url;
}
export function Thumb({ a, size = 56, onClick }: { a: Attachment; size?: number; onClick?: () => void }) {
  const url = useFileUrl(a);
  const isPhoto = a.kind === 'photo';
  return (
    <button type="button" className="ho-thumb" style={{ width: size, height: size }} onClick={onClick} aria-label={a.caption || a.name || 'קובץ'}>
      {isPhoto ? (url ? <img src={url} alt="" loading="lazy" /> : <span className="ho-thumb-ph" />) : <span className="ho-doc"><FileText size={18} /><small>{(a.name ?? '').split('.').pop()?.slice(0, 4)}</small></span>}
      {a.is_cover && <span className="ho-cover-dot" aria-label="תמונה ראשית"><Star size={10} fill="currentColor" /></span>}
    </button>
  );
}

/* ---------------- attachment strip: every entity gets the same one ---------------- */
export function AttachmentStrip({ p, owner, ownerId, fieldKey, photoKind, label, readOnly, compact, docs = true, onAdded }: {
  p: Protocol; owner: Attachment['owner']; ownerId: string; fieldKey?: string; photoKind?: string; label?: string; readOnly?: boolean; compact?: boolean; docs?: boolean; onAdded?: () => void;
}) {
  const toast = useToast();
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const doc = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [view, setView] = useState<string | null>(null);
  const list = p.attachments.filter((a) => a.owner === owner && a.owner_id === ownerId && (fieldKey ? a.field_key === fieldKey : !a.field_key)).sort((a, b) => a.sort - b.sort);

  const add = async (files: FileList | null) => {
    const arr = Array.from(files ?? []);
    if (!arr.length) return;
    setBusy((b) => b + arr.length);
    for (const f of arr) {
      try {
        const up = await uploadPropertyFile(f, p.property_id, `handover/${p.id}`);
        const isPhoto = up.mime.startsWith('image/');
        patchP(p.id, (cur) => {
          const seqN = cur.photo_seq + (isPhoto ? 1 : 0);
          const mine = cur.attachments.filter((a) => a.owner === owner && a.owner_id === ownerId);
          const att: Attachment = { id: uid(), owner, owner_id: ownerId, field_key: fieldKey, kind: isPhoto ? 'photo' : 'document', photo_kind: isPhoto ? photoKind ?? (mine.length ? 'closeup' : 'wide') : undefined, path: up.path, url: up.url, name: f.name, mime: up.mime, sort: mine.length, is_cover: isPhoto && !mine.some((m) => m.is_cover), seq: isPhoto ? `P-${String(seqN).padStart(3, '0')}` : undefined, taken_at: new Date(f.lastModified || Date.now()).toISOString() };
          return { attachments: [...cur.attachments, att], photo_seq: seqN };
        });
        onAdded?.();
      } catch { toast('ההעלאה נכשלה: ' + f.name); }
      setBusy((b) => b - 1);
    }
  };

  const drop = useFileDrop((fl) => { if (!readOnly) void add(fl); });
  return (
    <div className={`ho-strip ${compact ? 'compact' : ''}${drop.over && !readOnly ? ' drop-over' : ''}`} {...(readOnly ? {} : drop.bind)}>
      {label && <div className="ho-strip-label">{label}{list.length ? <span className="muted"> · {list.length}</span> : null}</div>}
      <div className="ho-strip-row">
        {!readOnly && <>
          <button type="button" className="ho-add" onClick={() => cam.current?.click()} aria-label="צילום"><Camera size={18} /><span>{busy ? `${busy}…` : 'צילום'}</span></button>
          {!compact && <button type="button" className="ho-add" onClick={() => gal.current?.click()} aria-label="מהגלריה"><ImagePlus size={18} /><span>גלריה</span></button>}
          {docs && !compact && <button type="button" className="ho-add" onClick={() => doc.current?.click()} aria-label="מסמך"><Paperclip size={18} /><span>מסמך</span></button>}
        </>}
        {list.map((a) => <Thumb key={a.id} a={a} size={compact ? 44 : 56} onClick={() => setView(a.id)} />)}
        {readOnly && !list.length && <span className="meta">אין קבצים</span>}
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={gal} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <input ref={doc} type="file" accept="application/pdf,image/*,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      <AnimatePresence>{view && <Viewer p={p} ids={list.map((a) => a.id)} start={view} readOnly={readOnly} onClose={() => setView(null)} />}</AnimatePresence>
    </div>
  );
}

const KINDS = [['wide', 'רחבה'], ['closeup', 'תקריב'], ['before', 'לפני'], ['after', 'אחרי'], ['label', 'תווית'], ['other', 'אחר']] as const;
function Viewer({ p, ids, start, readOnly, onClose }: { p: Protocol; ids: string[]; start: string; readOnly?: boolean; onClose: () => void }) {
  const [i, setI] = useState(Math.max(0, ids.indexOf(start)));
  const cur = p.attachments.find((a) => a.id === ids[i]);
  const url = useFileUrl(cur);
  const [cap, setCap] = useState(cur?.caption ?? '');
  useEffect(() => setCap(cur?.caption ?? ''), [cur?.id]);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  if (!cur) return null;
  const set = (patch: Partial<Attachment>) => patchP(p.id, (x) => ({ attachments: x.attachments.map((a) => (a.id === cur.id ? { ...a, ...patch } : a)) }));
  const move = (d: number) => patchP(p.id, (x) => {
    const sibs = x.attachments.filter((a) => a.owner === cur.owner && a.owner_id === cur.owner_id && a.field_key === cur.field_key).sort((a, b) => a.sort - b.sort);
    const at = sibs.findIndex((a) => a.id === cur.id), to = at + d;
    if (to < 0 || to >= sibs.length) return null;
    [sibs[at], sibs[to]] = [sibs[to], sibs[at]];
    const order = new Map(sibs.map((a, n) => [a.id, n]));
    setI((n) => n + d);
    return { attachments: x.attachments.map((a) => (order.has(a.id) ? { ...a, sort: order.get(a.id)! } : a)) };
  });
  const cover = () => patchP(p.id, (x) => ({ attachments: x.attachments.map((a) => (a.owner === cur.owner && a.owner_id === cur.owner_id && a.kind === 'photo' ? { ...a, is_cover: a.id === cur.id } : a)) }));
  const del = () => { patchP(p.id, (x) => ({ attachments: x.attachments.filter((a) => a.id !== cur.id) })); if (ids.length <= 1) onClose(); else setI((n) => Math.max(0, n - 1)); };

  return (
    <motion.div className="ho-viewer" role="dialog" aria-label="תמונה" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.14 } }}>
      <div className="ho-viewer-top">
        <button className="icon-btn" onClick={onClose} aria-label="סגירה" autoFocus><X size={18} /></button>
        <span className="num">{cur.seq ?? cur.name}{ids.length > 1 ? ` · ${i + 1}/${ids.length}` : ''}</span>
        {!readOnly && <button className="icon-btn" onClick={del} aria-label="מחיקה"><Trash2 size={17} /></button>}
      </div>
      <div className="ho-viewer-img" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {cur.kind === 'photo' ? <motion.img key={cur.id} src={url} alt={cur.caption ?? ''} initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.2, ease: easeOut }} />
          : <a className="btn btn-primary" href={url} target="_blank" rel="noreferrer"><FileText size={16} />פתיחת {cur.name}</a>}
        {ids.length > 1 && <>
          <button className="icon-btn ho-nav next" onClick={() => setI((n) => (n + 1) % ids.length)} aria-label="הבא"><ChevronLeft size={20} /></button>
          <button className="icon-btn ho-nav prev" onClick={() => setI((n) => (n - 1 + ids.length) % ids.length)} aria-label="הקודם"><ChevronRight size={20} /></button>
        </>}
      </div>
      {!readOnly && (
        <div className="ho-viewer-bar">
          <input className="input" dir="auto" placeholder="כיתוב לתמונה (יופיע בדוח)" value={cap} onChange={(e) => setCap(e.target.value)} onBlur={() => cap !== (cur.caption ?? '') && set({ caption: cap })} />
          {cur.kind === 'photo' && <div className="chips">
            {KINDS.map(([k, l]) => <button key={k} className="chip" aria-pressed={cur.photo_kind === k} onClick={() => set({ photo_kind: k })}>{l}</button>)}
          </div>}
          <div className="chips">
            {cur.kind === 'photo' && <button className="chip" aria-pressed={!!cur.is_cover} onClick={cover}><Star size={14} />ראשית</button>}
            <button className="chip" onClick={() => move(-1)} aria-label="הזזה אחורה"><ChevronRight size={14} />הזזה</button>
            <button className="chip" onClick={() => move(1)} aria-label="הזזה קדימה">הזזה<ChevronLeft size={14} /></button>
          </div>
        </div>
      )}
    </motion.div>
  );
}

/* ---------------- signature pad ---------------- */
export function SignaturePad({ onDone, onCancel, name }: { onDone: (png: string) => void; onCancel: () => void; name: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    const c = cv.current!; const r = c.getBoundingClientRect(); const s = window.devicePixelRatio || 1;
    c.width = r.width * s; c.height = r.height * s;
    const g = c.getContext('2d')!; g.scale(s, s); g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#13233a';
    let down = false, lx = 0, ly = 0;
    const pt = (e: PointerEvent) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    const start = (e: PointerEvent) => { down = true; c.setPointerCapture(e.pointerId); [lx, ly] = pt(e); g.beginPath(); g.arc(lx, ly, 1.1, 0, Math.PI * 2); g.fillStyle = '#13233a'; g.fill(); setHas(true); };
    const move = (e: PointerEvent) => { if (!down) return; const [x, y] = pt(e); g.beginPath(); g.moveTo(lx, ly); g.quadraticCurveTo(lx, ly, (lx + x) / 2, (ly + y) / 2); g.lineTo(x, y); g.stroke(); lx = x; ly = y; };
    const end = () => { down = false; };
    c.addEventListener('pointerdown', start); c.addEventListener('pointermove', move); c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    return () => { c.removeEventListener('pointerdown', start); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', end); c.removeEventListener('pointercancel', end); };
  }, []);
  const clear = () => { const c = cv.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setHas(false); };
  return (
    <div className="ho-sign">
      <div className="ho-sign-box"><canvas ref={cv} aria-label={`חתימה של ${name}`} /><span className="ho-sign-line">{name}</span></div>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={clear}><Eraser size={15} />ניקוי</button>
        <span className="grow" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>ביטול</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!has} onClick={() => onDone(cv.current!.toDataURL('image/png'))}>אישור חתימה</button>
      </div>
    </div>
  );
}
