import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { History, Plus, Trash2, X, PenLine, ArrowLeftRight } from 'lucide-react';
import { uid } from '../../../lib/format';
import { Sheet, useToast } from '../../../ui/overlay';
import { AttachmentStrip, SignaturePad, getP, logP, patchP } from './media';
import {
  L, computeField, display, empty, etOf, fieldOptions, fmtDateTime, isFinal, isLocked, newEntry, photosOf, stateOf, visible, REINSPECTION, areaPath,
  type Def, type Entry, type EntryType, type Field, type Protocol,
} from './engine';

/* ================= typing ================= */
/** A text field that keeps what's typed locally and saves after a short pause and on leaving the field.
    Saving the whole protocol on every key made typing stutter on iPhone, and a late echo could undo letters. */
function TextBox({ value, onChange, area, ...rest }: { value: string; onChange: (v: string) => void; area?: boolean } & Record<string, any>) {
  const [v, setV] = useState(value ?? '');
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const last = useRef(value ?? '');
  useEffect(() => { if (!focused.current && (value ?? '') !== v) { setV(value ?? ''); last.current = value ?? ''; } }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (x: string) => { clearTimeout(timer.current); if (x !== last.current) { last.current = x; onChange(x); } };
  useEffect(() => () => clearTimeout(timer.current), []);
  const props = {
    ...rest, value: v,
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; commit(v); },
    onChange: (e: any) => { const x = e.target.value; setV(x); clearTimeout(timer.current); timer.current = setTimeout(() => commit(x), 600); },
  };
  return area ? <textarea {...props} /> : <input {...props} />;
}

/* ================= one field ================= */
export function FieldInput({ def, p, f, value, onChange, readOnly, bad, ownerId, owner = 'entry', ctx }: {
  def: Def; p: Protocol; f: Field; value: any; onChange: (v: any) => void; readOnly?: boolean; bad?: boolean;
  ownerId?: string; owner?: 'entry' | 'protocol' | 'area'; ctx?: { created_at: string; values: Record<string, any>; overridden?: boolean; onOverride?: (v: boolean) => void };
}) {
  const id = `hf-${f.key}-${ownerId ?? ''}`;
  const label = <span>{L(f.labels)}{f.required && <span className="neg" aria-hidden> *</span>}</span>;
  const help = bad ? <small className="neg">שדה חובה</small> : f.help_text_he ? <small>{f.help_text_he}</small> : null;
  const opts = fieldOptions(def, f);
  const wrap = (body: ReactNode, full = true) => <div className={`field ${full ? 'full' : ''}`}><label htmlFor={id}>{label}</label>{body}{help}</div>;
  if (readOnly) {
    if (f.type === 'signature') return wrap(value ? <img src={value} alt="חתימה" className="ho-sig-img" /> : <span className="meta">—</span>);
    if (f.type === 'photo' || f.type === 'file') return wrap(<AttachmentStrip p={p} owner={owner} ownerId={ownerId!} fieldKey={f.key} readOnly />);
    const shown = f.type === 'computed' ? display(def, p, f, value || (ctx ? computeField(def, f, ctx) : ''), 'he') : display(def, p, f, value, 'he');
    return wrap(<div className="ho-ro" dir="auto">{shown || '—'}</div>);
  }
  switch (f.type) {
    case 'textarea': return wrap(<TextBox area id={id} className="textarea" dir="auto" value={value ?? ''} aria-invalid={bad || undefined} onChange={onChange} />);
    case 'number': case 'currency': return wrap(<input id={id} className="input num" type="number" inputMode="decimal" step="any" dir="ltr" style={{ textAlign: 'right' }} value={value ?? ''} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />, false);
    case 'date': return wrap(<input id={id} className="input" type="date" dir="ltr" value={value ?? ''} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)} />, false);
    case 'datetime': return wrap(<input id={id} className="input" type="datetime-local" dir="ltr" value={value ?? ''} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)} />, false);
    case 'checkbox': return (
      <label className="switch full"><span>{L(f.labels)}</span><button type="button" className="toggle" role="switch" aria-checked={!!value} aria-label={L(f.labels)} onClick={() => onChange(!value)} /></label>
    );
    case 'select': return wrap(
      opts.length <= 6
        ? <div className="chips" role="radiogroup" aria-label={L(f.labels)}>{opts.map((o) => <button type="button" key={o.key} className="chip" role="radio" aria-checked={value === o.key} aria-pressed={value === o.key} onClick={() => onChange(value === o.key ? '' : o.key)}>{L(o.labels)}</button>)}</div>
        : <select id={id} className="select" value={value ?? ''} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value)}><option value="">—</option>{opts.map((o) => <option key={o.key} value={o.key}>{L(o.labels)}</option>)}</select>);
    case 'scale': return wrap(
      <div className="chips" role="radiogroup" aria-label={L(f.labels)}>{opts.map((o) => <button type="button" key={o.key} className="chip ho-scale" role="radio" aria-checked={value === o.key} aria-pressed={value === o.key} style={{ '--c': o.color } as any} onClick={() => onChange(value === o.key ? '' : o.key)}><i />{L(o.labels)}</button>)}</div>);
    case 'multi_select': {
      const arr: string[] = Array.isArray(value) ? value : [];
      return wrap(<div className="chips">{opts.map((o) => { const on = arr.includes(o.key); return <button type="button" key={o.key} className="chip" aria-pressed={on} onClick={() => onChange(on ? arr.filter((k) => k !== o.key) : [...arr, o.key])}>{L(o.labels)}</button>; })}</div>);
    }
    case 'location': return wrap(<>
      <TextBox id={id} className="input" dir="auto" value={value ?? ''} aria-invalid={bad || undefined} onChange={onChange} />
      {f.quick_chips_he?.length ? <div className="chips" style={{ marginTop: 6 }}>{f.quick_chips_he.map((c) => <button type="button" key={c} className="chip" onClick={() => onChange(value ? `${value}, ${c}` : c)}>{c}</button>)}</div> : null}
    </>);
    case 'party': {
      const v = String(value ?? '');
      const known = v === '' || v.startsWith('party:') || opts.some((o) => o.key === v);
      return wrap(<>
        <select id={id} className="select" value={known ? v : '__other'} aria-invalid={bad || undefined} onChange={(e) => onChange(e.target.value === '__other' ? ' ' : e.target.value)}>
          <option value="">—</option>
          {p.parties.length > 0 && <optgroup label="צדדים בפרוטוקול">{p.parties.map((x) => <option key={x.id} value={`party:${x.id}`}>{x.name} · {L(def.party_roles.find((r) => r.key === x.role)?.labels)}</option>)}</optgroup>}
          {opts.length > 0 && <optgroup label="גורם">{opts.map((o) => <option key={o.key} value={o.key}>{L(o.labels)}</option>)}</optgroup>}
          <option value="__other">אחר (טקסט חופשי)…</option>
        </select>
        {!known && <input className="input" style={{ marginTop: 6 }} dir="auto" placeholder="שם / חברה" value={v.trim()} onChange={(e) => onChange(e.target.value || ' ')} />}
      </>, false);
    }
    case 'computed': {
      const auto = ctx ? computeField(def, f, ctx) : '';
      const over = !!ctx?.overridden;
      return wrap(<div className="row" style={{ gap: 8 }}>
        <input id={id} className="input" type="date" dir="ltr" value={over ? value ?? '' : auto} onChange={(e) => { ctx?.onOverride?.(true); onChange(e.target.value); }} />
        {over && <button type="button" className="chip" onClick={() => { ctx?.onOverride?.(false); onChange(''); }}>לפי חומרה</button>}
      </div>, false);
    }
    case 'signature': return wrap(<SigField value={value} onChange={onChange} name={L(f.labels)} />);
    case 'photo': case 'file': return wrap(ownerId ? <AttachmentStrip p={p} owner={owner} ownerId={ownerId} fieldKey={f.key} docs={f.type === 'file'} /> : <span className="meta">אפשר לצרף אחרי השמירה</span>);
    default: return wrap(<TextBox id={id} className="input" dir="auto" value={value ?? ''} aria-invalid={bad || undefined} onChange={onChange} />);
  }
}
function SigField({ value, onChange, name }: { value?: string; onChange: (v: string) => void; name: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <SignaturePad name={name} onCancel={() => setOpen(false)} onDone={(png) => { onChange(png); setOpen(false); }} />;
  return value ? <div className="row" style={{ gap: 10 }}><img src={value} alt="חתימה" className="ho-sig-img" /><button type="button" className="chip" onClick={() => onChange('')}>מחיקה</button></div>
    : <button type="button" className="btn btn-soft btn-sm" onClick={() => setOpen(true)}><PenLine size={15} />חתימה על המסך</button>;
}

/** A form of dynamic fields (protocol details, area fields, entry fields). */
export function FieldsForm({ def, p, fields, values, onChange, readOnly, tried, ownerId, owner, ctx }: {
  def: Def; p: Protocol; fields: Field[]; values: Record<string, any>; onChange: (k: string, v: any) => void; readOnly?: boolean; tried?: boolean;
  ownerId?: string; owner?: 'entry' | 'protocol' | 'area'; ctx?: { created_at: string; overridden?: boolean; onOverride?: (v: boolean) => void };
}) {
  return (
    <div className="form">
      {fields.filter((f) => !f.archived && visible(f, values)).map((f) => (
        <FieldInput key={f.key} def={def} p={p} f={f} value={values[f.key]} onChange={(v) => onChange(f.key, v)} readOnly={readOnly}
          bad={tried && f.required && f.type !== 'computed' && f.type !== 'photo' && f.type !== 'file' && empty(values[f.key])} ownerId={ownerId} owner={owner}
          ctx={ctx ? { ...ctx, values } : undefined} />
      ))}
    </div>
  );
}

/* ================= entry sheet ================= */
export type EntryDraft = { type: string; area_id?: string | null; item_id?: string | null; id?: string; values?: Record<string, any> };
export function EntrySheet({ p, draft, onClose }: { p: Protocol; draft: EntryDraft | null; onClose: () => void }) {
  const toast = useToast();
  const def = p.snapshot;
  const existing = draft?.id ? p.entries.find((e) => e.id === draft.id) : undefined;
  const et = draft ? etOf(def, existing?.type ?? draft.type) : undefined;
  const [tempId, setTempId] = useState('');
  const [values, setValues] = useState<Record<string, any>>({});
  const [adhoc, setAdhoc] = useState<Entry['adhoc']>([]);
  const [over, setOver] = useState(false);
  const [tried, setTried] = useState(false);
  const [trans, setTrans] = useState<{ to: string; comment: string; evId: string } | null>(null);
  const [nf, setNf] = useState<{ label: string; value: string } | null>(null);
  const locked = isLocked(p);
  const createdAt = useMemo(() => existing?.created_at ?? new Date().toISOString(), [existing?.id, draft]);

  useEffect(() => {
    if (!draft) return;
    setValues({ ...(existing?.values ?? draft.values ?? {}) });
    setAdhoc(existing?.adhoc ?? []);
    setOver(!!existing?.target_overridden);
    setTried(false); setTrans(null); setNf(null);
    setTempId(existing?.id ?? uid());
  }, [draft]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (!draft || !et) return <Sheet open={false} onClose={onClose} title="">{null}</Sheet>;
  const ownerId = existing?.id ?? tempId;
  const missingReq = et.fields.filter((f) => f.required && !f.archived && visible(f, values) && !['computed', 'signature', 'photo', 'file'].includes(f.type) && empty(values[f.key]));
  const photos = photosOf(p, 'entry', ownerId).length;
  const needPhoto = et.behavior.requires_photo && photos < Math.max(1, et.attachments?.min_photos ?? 1);

  const save = () => {
    setTried(true);
    if (missingReq.length) { toast(`חסר: ${missingReq.map((f) => L(f.labels)).join(', ')}`); return; }
    const cleanVals = { ...values };
    et.fields.forEach((f) => { if (f.type === 'computed' && !over) cleanVals[f.key] = computeField(def, f, { values: cleanVals, created_at: createdAt }); });
    if (existing) {
      patchP(p.id, (cur) => ({ entries: cur.entries.map((e) => (e.id === existing.id ? { ...e, values: cleanVals, adhoc, target_overridden: over } : e)), log: logP(cur, 'entry_edit', existing.ref) }));
    } else {
      patchP(p.id, (cur) => {
        const { entry, counters } = newEntry(cur, et, { area_id: draft.area_id, item_id: draft.item_id }, cleanVals);
        entry.id = tempId; entry.adhoc = adhoc; entry.target_overridden = over;
        return { entries: [...cur.entries, entry], counters, status: cur.status === 'draft' ? 'in_walkthrough' : cur.status, log: logP(cur, 'entry_add', entry.ref) };
      });
    }
    if (needPhoto) toast('נשמר. חסרה תמונה, הרשומה תסומן כלא גמורה עד שתצורף.');
    onClose();
  };
  const cancel = () => {
    if (!existing) patchP(p.id, (cur) => (cur.attachments.some((a) => a.owner === 'entry' && a.owner_id === tempId) ? { attachments: cur.attachments.filter((a) => !(a.owner === 'entry' && a.owner_id === tempId)) } : null));
    onClose();
  };
  const del = () => {
    if (!existing) return;
    const snapshot = getP(p.id)!;
    patchP(p.id, (cur) => ({ entries: cur.entries.filter((e) => e.id !== existing.id), attachments: cur.attachments.filter((a) => a.owner_id !== existing.id), items: cur.items.map((i) => (i.id === existing.item_id && !cur.entries.some((e) => e.id !== existing.id && e.item_id === i.id) ? i : i)), log: logP(cur, 'entry_delete', existing.ref) }));
    toast(`${existing.ref} נמחק`, () => patchP(p.id, () => ({ entries: snapshot.entries, attachments: snapshot.attachments })));
    onClose();
  };
  const transitions = existing ? et.workflow.transitions.filter((t) => t.from === existing.status) : [];
  const doTransition = () => {
    if (!existing || !trans) return;
    const t = et.workflow.transitions.find((x) => x.from === existing.status && x.to === trans.to);
    if (t?.requires_comment && !trans.comment.trim()) { toast('נדרשת הערה למעבר הזה'); return; }
    if (t?.requires_photo && !photosOf(getP(p.id)!, 'event', trans.evId).length) { toast('נדרשת תמונה (למשל ״אחרי תיקון״) למעבר הזה'); return; }
    patchP(p.id, (cur) => ({
      entries: cur.entries.map((e) => (e.id === existing.id ? { ...e, status: trans.to, events: [...e.events, { id: trans.evId, at: new Date().toISOString(), type: 'status', from: e.status, to: trans.to, comment: trans.comment.trim() || undefined }] } : e)),
      log: logP(cur, 'status', `${existing.ref}: ${existing.status} → ${trans.to}`),
    }));
    // a closed follow-up in a re-inspection also closes the original entry
    setTrans(null);
  };
  const addField = (toType: boolean) => {
    if (!nf?.label.trim()) return;
    const key = 'adhoc_' + uid().slice(0, 6);
    setAdhoc((a) => [...a, { key, label: nf.label.trim(), value: nf.value }]);
    if (toType) patchP(p.id, (cur) => ({ snapshot: { ...cur.snapshot, entry_types: cur.snapshot.entry_types.map((x) => (x.key === et.key ? { ...x, fields: [...x.fields, { key, type: 'text', labels: { he: nf.label.trim(), en: nf.label.trim() }, show_in_pdf: true }] } : x)) }, log: logP(cur, 'field_added_to_type', `${et.key}.${key}`) }));
    setNf(null);
  };

  const st = existing ? stateOf(et, existing.status) : undefined;
  const loc = existing?.area_id ?? draft.area_id;
  const item = p.items.find((i) => i.id === (existing?.item_id ?? draft.item_id));
  const readOnly = locked;

  return (
    <Sheet open={!!draft} onClose={cancel} title={existing ? `${existing.ref} · ${L(et.labels)}` : `${L(et.labels)} חדש`} wide
      footer={<div className="sheet-foot">
        {existing && !locked && <button type="button" className="btn btn-danger" onClick={del} aria-label="מחיקה"><Trash2 size={16} /><span className="hide-sm">מחיקה</span></button>}
        <span className="grow" />
        <button type="button" className="btn btn-ghost" onClick={cancel}>{readOnly ? 'סגירה' : 'ביטול'}</button>
        {!readOnly && <button type="button" className="btn btn-primary" onClick={save}>שמירה</button>}
      </div>}>
      <div className="sheet-body">
        <div className="ho-entry-head">
          <span className="ho-type-dot" style={{ background: et.color }} />
          <div className="grow">
            <div className="meta">{[areaPath(p, loc ?? null), item ? L(item.labels) : ''].filter(Boolean).join(' · ') || 'ברמת הפרוטוקול'}</div>
            {existing && <div className="row" style={{ gap: 6, marginTop: 4 }}>
              <span className="ho-badge" style={{ background: st?.color }}>{L(st?.labels) || existing.status}</span>
              {existing.reinspection && existing.reinspection !== 'unset' && <span className="ho-badge" style={{ background: REINSPECTION.find((r) => r.key === existing.reinspection)?.color }}>{L(REINSPECTION.find((r) => r.key === existing.reinspection)?.labels)}</span>}
              {needPhoto && <span className="badge warn">חסרה תמונה</span>}
            </div>}
          </div>
        </div>

        {et.attachments?.enabled !== false && <AttachmentStrip p={p} owner="entry" ownerId={ownerId} label={et.behavior.requires_photo ? 'תמונות (חובה)' : 'תמונות ומסמכים'} readOnly={readOnly} />}

        <FieldsForm def={def} p={p} fields={et.fields} values={values} onChange={(k, v) => setValues((x) => ({ ...x, [k]: v }))} readOnly={readOnly} tried={tried} ownerId={ownerId}
          ctx={{ created_at: createdAt, overridden: over, onOverride: setOver }} />

        {(adhoc.length > 0 || !readOnly) && <div className="ho-adhoc">
          {adhoc.map((a) => (
            <div key={a.key} className="field full">
              <span className="row" style={{ justifyContent: 'space-between' }}>{a.label}<small className="muted">שדה נוסף</small>{!readOnly && <button type="button" className="icon-btn" style={{ width: 30, height: 30 }} aria-label="הסרת שדה" onClick={() => setAdhoc((x) => x.filter((y) => y.key !== a.key))}><X size={14} /></button>}</span>
              {readOnly ? <div className="ho-ro">{a.value || '—'}</div> : <input className="input" dir="auto" value={a.value} onChange={(e) => setAdhoc((x) => x.map((y) => (y.key === a.key ? { ...y, value: e.target.value } : y)))} />}
            </div>
          ))}
          {!readOnly && (nf ? (
            <div className="ho-newfield">
              <input className="input" dir="auto" placeholder="שם השדה" value={nf.label} onChange={(e) => setNf({ ...nf, label: e.target.value })} autoFocus />
              <input className="input" dir="auto" placeholder="ערך" value={nf.value} onChange={(e) => setNf({ ...nf, value: e.target.value })} />
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => addField(false)}>רק לרשומה הזו</button>
                <button type="button" className="btn btn-soft btn-sm" onClick={() => addField(true)}>גם לכל {L(et.plural)} בפרוטוקול</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNf(null)}>ביטול</button>
              </div>
            </div>
          ) : <button type="button" className="chip" onClick={() => setNf({ label: '', value: '' })}><Plus size={14} />שדה</button>)}
        </div>}

        {existing && transitions.length > 0 && (
          <div className="ho-flow">
            <div className="label">העברת סטטוס</div>
            <div className="chips">{transitions.map((t) => { const s = stateOf(et, t.to); return <button key={t.to} type="button" className="chip ho-scale" aria-pressed={trans?.to === t.to} style={{ '--c': s?.color } as any} onClick={() => setTrans(trans?.to === t.to ? null : { to: t.to, comment: '', evId: uid() })}><ArrowLeftRight size={13} />{L(s?.labels)}</button>; })}</div>
            {trans && (() => { const t = et.workflow.transitions.find((x) => x.from === existing.status && x.to === trans.to)!; return (
              <div className="ho-trans">
                <textarea className="textarea" dir="auto" placeholder={t.requires_comment ? 'הערה (חובה)' : 'הערה (לא חובה)'} value={trans.comment} onChange={(e) => setTrans({ ...trans, comment: e.target.value })} />
                {(t.requires_photo || true) && <AttachmentStrip p={p} owner="event" ownerId={trans.evId} photoKind="after" label={t.requires_photo ? 'תמונת ״אחרי״ (חובה)' : 'תמונה (לא חובה)'} docs={false} />}
                <button type="button" className="btn btn-primary btn-sm" onClick={doTransition}>עדכון ל״{L(stateOf(et, trans.to)?.labels)}״</button>
              </div>); })()}
          </div>
        )}

        {existing && existing.events.length > 0 && (
          <details className="ho-history">
            <summary><History size={14} />היסטוריה ({existing.events.length})</summary>
            {existing.events.slice().reverse().map((ev) => (
              <div key={ev.id} className="ho-ev">
                <span className="meta num">{fmtDateTime(ev.at)}</span>
                <span>{ev.type === 'created' ? (ev.comment ?? 'נפתח') : ev.type === 'status' ? `${L(stateOf(et, ev.from!)?.labels)} ← ${L(stateOf(et, ev.to!)?.labels)}` : ev.type === 'reinspection' ? `בדיקה חוזרת: ${L(REINSPECTION.find((r) => r.key === ev.to)?.labels)}` : ''}{ev.comment && ev.type !== 'created' ? ` · ${ev.comment}` : ''}</span>
                <AttachmentStrip p={p} owner="event" ownerId={ev.id} readOnly compact />
              </div>
            ))}
          </details>
        )}
        {existing && isFinal(et, existing.status) && <p className="meta" style={{ marginTop: 10 }}>הרשומה בסטטוס סופי.</p>}
      </div>
    </Sheet>
  );
}

/** Quick "new type…" form during the walkthrough: name, color, 1–3 fields. Saved into this protocol only. */
export function quickType(_p: Protocol, name: string, color: string, fields: { label: string; type: 'text' | 'textarea' | 'date' | 'number' }[], scope: 'area' | 'protocol'): EntryType {
  const key = 'custom_' + uid().slice(0, 6);
  return {
    key, labels: { he: name, en: name }, plural: { he: name, en: name }, color, icon: 'tag', ref_prefix: (name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'ENT') + '-',
    scope: [scope, scope === 'area' ? 'protocol' : 'area'], scale: null,
    workflow: { states: [{ key: 'open', labels: { he: 'פתוח', en: 'Open' }, color: '#1565C0', is_initial: true }, { key: 'done', labels: { he: 'בוצע', en: 'Done' }, color: '#2E7D32', is_final: true }], transitions: [{ from: 'open', to: 'done' }, { from: 'done', to: 'open' }] },
    behavior: { tracks_followup: true }, fields: fields.filter((f) => f.label.trim()).map((f, i) => ({ key: 'f' + (i + 1), type: f.type, labels: { he: f.label, en: f.label }, show_in_pdf: true, pdf_column: true })),
    pdf: { show: true, placement: ['area_card', 'summary_section'], display: 'table' }, attachments: { enabled: true }, enabled: true, adhoc: true,
  };
}
