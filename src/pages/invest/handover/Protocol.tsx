import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight, Check, ChevronLeft, ClipboardList, Copy, FileText, Layers, Lock, MoreHorizontal, PenLine, Plus, Printer, RotateCcw, Save, Settings2,
  Trash2, Users, FolderTree, ListChecks, StickyNote, CircleAlert, CheckCheck, Pencil, FileSignature, MessageSquarePlus, ScrollText,
} from 'lucide-react';
import type { Rec } from '../../../data/types';
import { store, useCollection, useRecord } from '../../../data/store';
import { uid } from '../../../lib/format';
import { Badge, Card, CardHead, Empty, Meter, PageHead, Stagger } from '../../../ui/kit';
import { Sheet, useToast } from '../../../ui/overlay';
import {
  L, REINSPECTION, activeTypes, areaPath, areaProgress, contentHash, counts, createProtocol, depth, docVars, empty, etOf, fill, findAreaTpl, fmtDate, fmtDateTime,
  followUp, instantiateArea, isFinal, isLocked, issues, orderedAreas, photosOf, requiredSigners, resultOpt, resultSet, stateOf, statusLabel, templateList, varsIn,
  cloneDef, type Area, type DocInstance, type Entry, type EntryType, type Item, type Party, type Protocol, type TemplateRec,
} from './engine';
import { AttachmentStrip, SignaturePad, getP, logP, patchP } from './media';
import { EntrySheet, FieldsForm, quickType, type EntryDraft } from './fields';
import { iconOf } from './icons';
import { Md } from './md';
import './handover.css';

const TONE = 'var(--tone-invest)';
const asP = (r?: Rec) => r as unknown as Protocol | undefined;
const nextSeq = () => store.all('ho_protocols').length + 1;

/* ================= property tab: list + wizard ================= */
export function HandoverTab({ p: property }: { p: Rec }) {
  const nav = useNavigate();
  const rows = useCollection('ho_protocols', (r) => r.property_id === property.id, [property.id]) as unknown as Protocol[];
  const [wiz, setWiz] = useState(false);
  const sorted = [...rows].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  return (
    <Stagger>
      <Card className="lg-12 ho-intro">
        <CardHead title="פרוטוקולי מסירה" sub="מסירה מקבלן, כניסת שוכר, בדיקה חוזרת. סיור חדר־חדר, תמונות, חתימות ודוח PDF.">
          <Link className="btn btn-ghost btn-sm" to="/invest/handover/templates"><Settings2 size={15} /><span className="hide-sm">תבניות</span></Link>
          <button className="btn btn-primary btn-sm" onClick={() => setWiz(true)}><Plus size={15} />פרוטוקול חדש</button>
        </CardHead>
      </Card>
      <Card className="flush lg-12">
        {sorted.length === 0 ? <Empty icon={ClipboardList} title="עוד אין פרוטוקולים" text="פרוטוקול חדש מתחיל מתבנית מוכנה: מסירת דירה מקבלן או מסירה לשוכר." action={<button className="btn btn-primary" onClick={() => setWiz(true)}><Plus size={16} />פרוטוקול חדש</button>} /> : (
          <div className="list">
            {sorted.map((x) => {
              const s = statusLabel(x);
              const it = x.snapshot.inspection_types.find((t) => t.key === x.inspection_type);
              const done = x.items.filter((i) => counts(x.snapshot, i)).length;
              return (
                <Link key={x.id} to={`/invest/${property.id}/protocol/${x.id}`} className="li clickable" style={{ color: 'inherit' }}>
                  <span className="li-icon" style={{ color: x.snapshot.theme.primary }}>{(() => { const I = iconOf(x.snapshot.icon, ClipboardList); return <I size={18} />; })()}</span>
                  <span className="li-main">
                    <span className="li-title" style={{ display: 'block' }}>{L(x.snapshot.labels)} · {L(it?.labels)}</span>
                    <span className="li-meta"><span className="num ltr">{x.ref_no}</span>· {fmtDate(x.date)}{x.items.length ? ` · ${done}/${x.items.length} פריטים` : ''}{x.entries.length ? ` · ${x.entries.length} רשומות` : ''}</span>
                  </span>
                  <span className="li-end"><Badge kind={s.kind === 'neg' ? 'neg' : s.kind}>{s.text}</Badge><ChevronLeft size={16} className="muted" /></span>
                </Link>
              );
            })}
          </div>
        )}
      </Card>
      <Wizard open={wiz} onClose={() => setWiz(false)} property={property} onCreated={(id) => nav(`/invest/${property.id}/protocol/${id}`)} />
    </Stagger>
  );
}

function Wizard({ open, onClose, property, onCreated }: { open: boolean; onClose: () => void; property: Rec; onCreated: (id: string) => void }) {
  const recs = useCollection('ho_templates') as unknown as TemplateRec[];
  const tpls = useMemo(() => templateList(recs), [recs]);
  const tenants = useCollection('tenants', (t) => t.property_id === property.id, [property.id]);
  const [step, setStep] = useState(0);
  const [typeKey, setTypeKey] = useState('');
  const [insp, setInsp] = useState('');
  const [layout, setLayout] = useState('');
  const [parties, setParties] = useState<Party[]>([]);
  useEffect(() => { if (open) { setStep(0); setTypeKey(''); setParties([]); } }, [open]);
  const t = tpls.find((x) => x.key === typeKey);
  const def = t?.def;
  const pick = (k: string) => {
    const d = tpls.find((x) => x.key === k)!.def;
    setTypeKey(k); setInsp(d.inspection_types.find((i) => !i.carries_open_entries)?.key ?? d.inspection_types[0]?.key ?? '');
    setLayout(d.unit_layouts[0]?.key ?? '');
    const pre: Party[] = [];
    if (d.party_roles.some((r) => r.key === 'tenant')) tenants.forEach((tn) => pre.push({ id: uid(), role: 'tenant', name: tn.name, phone: tn.phone, email: tn.email, present: true }));
    setParties(pre); setStep(1);
  };
  const create = () => {
    if (!def) return;
    const data = createProtocol({ def, property: { id: property.id, address: property.address }, inspection_type: insp, layout_key: layout || undefined, parties: parties.filter((x) => x.name.trim()), seq: nextSeq() });
    const rec = store.add('ho_protocols', data as any);
    onClose(); onCreated(rec.id);
  };
  return (
    <Sheet open={open} onClose={onClose} title={step === 0 ? 'פרוטוקול חדש' : def ? L(def.labels) : ''} wide
      footer={step > 0 ? <div className="sheet-foot"><button className="btn btn-ghost" onClick={() => setStep(step - 1)}>חזרה</button><span className="grow" />
        {step === 1 ? <button className="btn btn-primary" onClick={() => setStep(2)}>המשך לצדדים</button> : <button className="btn btn-primary" onClick={create}><Check size={16} />יצירת פרוטוקול</button>}</div> : undefined}>
      <div className="sheet-body">
        {step === 0 && <div className="ho-pick">
          <p className="meta" style={{ marginBottom: 12 }}>בוחרים סוג פרוטוקול. כל סוג הוא תבנית שאפשר לשנות במסך התבניות.</p>
          {tpls.map((x) => { const I = iconOf(x.def.icon, ClipboardList); return (
            <button key={x.key} className="ho-pick-card" onClick={() => pick(x.key)} style={{ '--c': x.def.theme.primary } as any}>
              <span className="ho-pick-ic"><I size={22} /></span>
              <span className="grow"><b>{L(x.labels)}</b><small>{x.def.areas.length} אזורים · {x.def.entry_types.filter((e) => e.enabled !== false).length} סוגי רשומות · גרסה {x.def.version}</small></span>
              <ChevronLeft size={18} />
            </button>); })}
        </div>}
        {step === 1 && def && <div className="form">
          <div className="field full"><span>סוג סיור</span><div className="chips">{def.inspection_types.filter((i) => !i.carries_open_entries).map((i) => <button key={i.key} className="chip" aria-pressed={insp === i.key} onClick={() => setInsp(i.key)}>{L(i.labels)}</button>)}</div>
            <small>בדיקה חוזרת ויציאה נפתחות מתוך פרוטוקול חתום.</small></div>
          <div className="field full"><span>פריסת חדרים</span><div className="chips">
            {def.unit_layouts.map((l) => <button key={l.key} className="chip" aria-pressed={layout === l.key} onClick={() => setLayout(l.key)}>{L(l.labels)} · {l.areas.length}</button>)}
            <button className="chip" aria-pressed={layout === ''} onClick={() => setLayout('')}>כל האזורים בתבנית · {def.areas.length}</button>
          </div><small>אחרי היצירה אפשר להוסיף, למחוק, לשכפל ולשנות שם לכל חדר.</small></div>
        </div>}
        {step === 2 && def && <PartiesEditor def={def} parties={parties} onChange={setParties} />}
      </div>
    </Sheet>
  );
}

function PartiesEditor({ def, parties, onChange, readOnly }: { def: Protocol['snapshot']; parties: Party[]; onChange: (p: Party[]) => void; readOnly?: boolean }) {
  const set = (id: string, patch: Partial<Party>) => onChange(parties.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <div className="ho-parties">
      {def.party_roles.map((r) => {
        const mine = parties.filter((x) => x.role === r.key);
        return (
          <div key={r.key} className="ho-role">
            <div className="spread"><b>{L(r.labels)}{r.signature_required && <small className="muted"> · חותם</small>}</b>
              {!readOnly && (r.multiple || mine.length === 0) && <button className="chip" onClick={() => onChange([...parties, { id: uid(), role: r.key, name: '', present: true }])}><Plus size={14} />הוספה</button>}</div>
            {mine.map((x) => (
              <div key={x.id} className="ho-party">
                <input className="input" dir="auto" placeholder="שם מלא" value={x.name} readOnly={readOnly} onChange={(e) => set(x.id, { name: e.target.value })} aria-label="שם" />
                <input className="input" dir="ltr" placeholder="טלפון" inputMode="tel" value={x.phone ?? ''} readOnly={readOnly} onChange={(e) => set(x.id, { phone: e.target.value })} aria-label="טלפון" />
                <input className="input" dir="ltr" placeholder="אימייל" inputMode="email" value={x.email ?? ''} readOnly={readOnly} onChange={(e) => set(x.id, { email: e.target.value })} aria-label="אימייל" />
                <input className="input" dir="auto" placeholder="חברה / תפקיד" value={x.company ?? ''} readOnly={readOnly} onChange={(e) => set(x.id, { company: e.target.value })} aria-label="חברה או תפקיד" />
                <input className="input" dir="ltr" placeholder="ת״ז (לא חובה, יוסתר בדוח)" inputMode="numeric" value={x.id_number ?? ''} readOnly={readOnly} onChange={(e) => set(x.id, { id_number: e.target.value })} aria-label="תעודת זהות" />
                <div className="row" style={{ gap: 8 }}>
                  <label className="row" style={{ gap: 6, fontSize: 13 }}><input type="checkbox" checked={!!x.present} disabled={readOnly} onChange={(e) => set(x.id, { present: e.target.checked })} />נוכח</label>
                  <span className="grow" />
                  {!readOnly && <button className="icon-btn" style={{ width: 36, height: 36 }} aria-label="הסרה" onClick={() => onChange(parties.filter((y) => y.id !== x.id))}><Trash2 size={15} /></button>}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/* ================= protocol page ================= */
export function ProtocolPage() {
  const { propId, pid, view = 'hub', sub } = useParams();
  const property = useRecord('properties', propId);
  const p = asP(useRecord('ho_protocols', pid));
  const [entry, setEntry] = useState<EntryDraft | null>(null);
  const nav = useNavigate();
  if (!p) return <><PageHead title="הפרוטוקול לא נמצא" /><Link className="btn btn-soft" to={`/invest/${propId}/handover`}><ArrowRight size={16} />חזרה</Link></>;
  const base = `/invest/${propId}/protocol/${p.id}`;
  const go = (to: string) => nav(to.startsWith('/') ? to : `${base}/${to}`);
  const it = p.snapshot.inspection_types.find((t) => t.key === p.inspection_type);
  const st = statusLabel(p);
  const back = view === 'hub' ? `/invest/${propId}/handover` : base;
  const ctx: Ctx = { p, base, go, openEntry: setEntry };
  const body = view === 'area' && sub ? <AreaView ctx={ctx} areaId={sub} />
    : view === 'details' ? <DetailsView ctx={ctx} />
    : view === 'parties' ? <PartiesView ctx={ctx} />
    : view === 'entries' ? <EntriesView ctx={ctx} typeKey={sub} />
    : view === 'doc' && sub ? <DocView ctx={ctx} docKey={sub} />
    : view === 'sign' ? <SignView ctx={ctx} />
    : <Hub ctx={ctx} />;
  return (
    <div className="ho">
      <Link to={back} className="card-link" style={{ marginTop: 12 }}><ArrowRight size={15} />{view === 'hub' ? property?.name ?? 'הנכס' : 'הפרוטוקול'}</Link>
      <PageHead tag={`${L(p.snapshot.labels)} · ${L(it?.labels)}`} tone={TONE} title={view === 'hub' ? (property?.name ?? L(p.snapshot.labels)) : viewTitle(p, view, sub)}
        sub={<><span className="ltr num">{p.ref_no}</span> · {fmtDateTime(p.date)}{p.parent_id ? ` · המשך של ${asP(store.get('ho_protocols', p.parent_id))?.ref_no ?? ''}` : ''}</>}>
        <Badge kind={st.kind === 'neg' ? 'neg' : st.kind}>{isLocked(p) && <Lock size={12} />}{st.text}</Badge>
        <Link className="btn btn-ghost" to={`/report/protocol/${p.id}`}><Printer size={15} />דוח PDF</Link>
      </PageHead>
      {body}
      <EntrySheet p={p} draft={entry} onClose={() => setEntry(null)} />
    </div>
  );
}
type Ctx = { p: Protocol; base: string; go: (to: string) => void; openEntry: (d: EntryDraft) => void };
function viewTitle(p: Protocol, view: string, sub?: string) {
  if (view === 'area') return L(p.areas.find((a) => a.id === sub)?.labels) || 'אזור';
  if (view === 'entries') return sub ? L(etOf(p.snapshot, sub)?.plural) : 'כל הרשומות';
  if (view === 'doc') return L(p.docs.find((d) => d.key === sub)?.title) || 'מסמך';
  return ({ details: 'פרטי הפרוטוקול', parties: 'צדדים ונוכחים', sign: 'סיכום וחתימות' } as Record<string, string>)[view] ?? '';
}

/* ---------------- hub ---------------- */
function Hub({ ctx }: { ctx: Ctx }) {
  const { p, go } = ctx;
  const def = p.snapshot;
  const toast = useToast();
  const locked = isLocked(p);
  const iss = useMemo(() => issues(p), [p]);
  const blocks = iss.filter((i) => i.level === 'block').length;
  const done = p.items.filter((i) => counts(def, i)).length;
  const missingDetails = def.protocol_fields.filter((f) => f.required && !f.archived && empty(p.fields[f.key])).length;
  const protoTypes = activeTypes(def, 'protocol').filter((et) => !et.scope.includes('area') || p.entries.some((e) => e.type === et.key && !e.area_id));
  const [addArea, setAddArea] = useState(false);
  const [newType, setNewType] = useState(false);
  const roots = p.areas.filter((a) => !a.parent_id).sort((a, b) => a.sort - b.sort);
  const followTypes = def.inspection_types.filter((t) => t.carries_open_entries);
  const children = (store.all('ho_protocols') as unknown as Protocol[]).filter((x) => x.parent_id === p.id);
  const startFollow = (key: string) => {
    const data = followUp(p, key, nextSeq());
    const rec = store.add('ho_protocols', data as any);
    toast(`נפתח ${L(def.inspection_types.find((t) => t.key === key)?.labels)} עם ${data.entries.length} רשומות פתוחות`);
    go(`/invest/${p.property_id}/protocol/${rec.id}`);
  };

  return (
    <Stagger>
      <Card className="lg-12 ho-progress">
        <div className="spread"><span className="label">{p.items.length ? `${done} מתוך ${p.items.length} פריטים סומנו` : `${p.entries.length} רשומות`}</span>
          {!locked && <button className="btn btn-soft btn-sm" onClick={() => go('sign')}>{blocks ? <><CircleAlert size={15} />{blocks} לפני חתימה</> : <><FileSignature size={15} />לחתימה</>}</button>}</div>
        {p.items.length > 0 && <Meter value={done} max={p.items.length} tone={def.theme.primary} label="התקדמות" />}
        <div className="ho-typecounts">{def.entry_types.filter((et) => p.entries.some((e) => e.type === et.key)).map((et) => { const n = p.entries.filter((e) => e.type === et.key).length; return <button key={et.key} className="ho-tc" onClick={() => go(`entries/${et.key}`)} style={{ '--c': et.color } as any}><i />{n} {L(n === 1 ? et.labels : et.plural)}</button>; })}</div>
      </Card>

      <Card className="lg-4 md-6 ho-tile" onClick={() => go('details')}><TileHead icon={ClipboardList} title="פרטים" n={missingDetails ? `${missingDetails} חסרים` : 'מלא'} bad={!!missingDetails} /></Card>
      <Card className="lg-4 md-6 ho-tile" onClick={() => go('parties')}><TileHead icon={Users} title="צדדים ונוכחים" n={`${p.parties.length}`} /></Card>
      <Card className="lg-4 md-12 ho-tile" onClick={() => go('entries')}><TileHead icon={ListChecks} title="כל הרשומות ומעקב" n={`${p.entries.length}`} /></Card>

      <Card className="flush lg-8 md-12">
        <div className="card-head" style={{ padding: '20px 20px 0', marginBottom: 6 }}><div><h2>חדרים ואזורים</h2><div className="sub">{p.areas.length} אזורים</div></div>
          {!locked && <button className="btn btn-soft btn-sm" onClick={() => setAddArea(true)}><Plus size={15} />אזור</button>}</div>
        {roots.length === 0 ? <Empty icon={FolderTree} title="אין אזורים" text={p.parent_id ? 'בבדיקה חוזרת עובדים על הרשומות שהועברו. אפשר להוסיף אזור אם צריך.' : 'הוסף אזור כדי להתחיל את הסיור.'} /> : (
          <div className="list ho-areas">{orderedAreas(p).map((a) => <AreaRow key={a.id} p={p} a={a} onClick={() => go(`area/${a.id}`)} />)}</div>
        )}
      </Card>

      <div className="lg-4 md-12 ho-col">
        {protoTypes.map((et) => {
          const list = p.entries.filter((e) => e.type === et.key && !e.area_id);
          const I = iconOf(et.icon, StickyNote);
          return (
            <Card key={et.key} className="ho-tile">
              <div className="spread" onClick={() => go(`entries/${et.key}`)} style={{ cursor: 'pointer' }}>
                <span className="row" style={{ gap: 10 }}><span className="ho-ic" style={{ color: et.color }}><I size={18} /></span><b>{L(et.plural)}</b></span>
                <span className="row" style={{ gap: 6 }}><span className="num muted">{list.length}</span>
                  {!locked && <button className="icon-btn" style={{ width: 36, height: 36 }} aria-label={`הוספת ${L(et.labels)}`} onClick={(e) => { e.stopPropagation(); ctx.openEntry({ type: et.key }); }}><Plus size={16} /></button>}</span>
              </div>
            </Card>
          );
        })}
        {!locked && <button className="chip" style={{ justifySelf: 'start' }} onClick={() => setNewType(true)}><Plus size={14} />סוג רשומה חדש…</button>}
        {p.docs.map((d) => (
          <Card key={d.key} className="ho-tile" onClick={() => go(`doc/${d.key}`)}><TileHead icon={ScrollText} title={L(d.title).split('—')[0].trim()} n={d.ack ? 'אושר' : d.requires_ack ? 'ממתין לאישור' : ''} bad={!!d.requires_ack && !d.ack} /></Card>
        ))}
      </div>

      <Card className="lg-12">
        <CardHead title="תמונות ומסמכים של הפרוטוקול" sub="תמונת שער, מפרט, תשריט, נספח שינויים, ייפוי כוח" />
        <AttachmentStrip p={p} owner="protocol" ownerId={p.id} readOnly={locked} />
      </Card>

      {locked && <Card className="lg-12">
        <CardHead title="אחרי החתימה" sub={p.content_sha ? <>נעול מ־{fmtDateTime(p.locked_at!)} · <span className="ltr num">SHA-256 {p.content_sha.slice(0, 8)}…{p.content_sha.slice(-6)}</span></> : undefined} />
        <div className="chips">
          {followTypes.map((t) => <button key={t.key} className="btn btn-soft btn-sm" onClick={() => startFollow(t.key)}><RotateCcw size={15} />פתיחת {L(t.labels)}</button>)}
          <Addenda p={p} />
          {p.status !== 'closed' ? <button className="btn btn-ghost btn-sm" onClick={() => patchP(p.id, (c) => ({ status: 'closed', log: logP(c, 'closed') }))}>סגירת התיק</button>
            : <button className="btn btn-ghost btn-sm" onClick={() => patchP(p.id, (c) => ({ status: 'signed', log: logP(c, 'reopened') }))}>פתיחה מחדש למעקב</button>}
        </div>
        {children.length > 0 && <div className="list inset" style={{ marginTop: 12 }}>{children.map((c) => <Link key={c.id} className="li clickable" style={{ color: 'inherit' }} to={`/invest/${c.property_id}/protocol/${c.id}`}><span className="li-icon"><RotateCcw size={16} /></span><span className="li-main"><span className="li-title" style={{ display: 'block' }}>{L(def.inspection_types.find((t) => t.key === c.inspection_type)?.labels)}</span><span className="li-meta"><span className="ltr num">{c.ref_no}</span> · {fmtDate(c.date)} · {statusLabel(c).text}</span></span><ChevronLeft size={16} className="muted" /></Link>)}</div>}
      </Card>}

      <AddAreaSheet open={addArea} onClose={() => setAddArea(false)} p={p} parent={null} onAdded={(id) => go(`area/${id}`)} />
      <NewTypeSheet open={newType} onClose={() => setNewType(false)} p={p} scope="protocol" onCreated={(k) => ctx.openEntry({ type: k })} />
    </Stagger>
  );
}
function TileHead({ icon: I, title, n, bad }: { icon: any; title: string; n?: string; bad?: boolean }) {
  return <div className="spread"><span className="row" style={{ gap: 10 }}><span className="ho-ic"><I size={18} /></span><b>{title}</b></span><span className="row" style={{ gap: 6 }}>{n && <span className={bad ? 'badge warn' : 'meta'}>{n}</span>}<ChevronLeft size={16} className="muted" /></span></div>;
}
function AreaRow({ p, a, onClick }: { p: Protocol; a: Area; onClick: () => void }) {
  const pr = areaProgress(p, a.id);
  const tpl = findAreaTpl(p.snapshot, a.tpl ?? '');
  const I = iconOf(tpl?.icon);
  const ents = p.entries.filter((e) => e.area_id === a.id);
  const types = p.snapshot.entry_types.filter((et) => ents.some((e) => e.type === et.key));
  const full = pr.total > 0 && pr.done === pr.total;
  return (
    <button className="li clickable ho-area-row" style={{ width: '100%', textAlign: 'start', paddingInlineStart: `calc(14px + ${depth(p, a) * 22}px)` }} onClick={onClick}>
      <span className="li-icon" style={full ? { background: 'var(--pos-bg)', color: 'var(--pos)' } : undefined}>{full ? <Check size={18} /> : <I size={18} />}</span>
      <span className="li-main">
        <span className="li-title" style={{ display: 'block' }}>{L(a.labels)}{a.is_adhoc && <small className="muted"> · חופשי</small>}</span>
        <span className="li-meta">{pr.total ? <span className="num">{pr.done}/{pr.total}</span> : null}{types.map((et) => <span key={et.key} className="ho-dotn" style={{ '--c': et.color } as any}><i />{ents.filter((e) => e.type === et.key).length} {L(et.plural)}</span>)}</span>
      </span>
      {pr.total > 0 && <span className="ho-ring" style={{ '--v': pr.done / pr.total } as any} aria-hidden />}
    </button>
  );
}

/* ---------------- area (walkthrough) ---------------- */
function AreaView({ ctx, areaId }: { ctx: Ctx; areaId: string }) {
  const { p, go } = ctx;
  const def = p.snapshot;
  const toast = useToast();
  const a = p.areas.find((x) => x.id === areaId);
  const locked = isLocked(p);
  const [menu, setMenu] = useState(false);
  const [addOpen, setAddOpen] = useState<null | 'sub' | 'item' | 'type'>(null);
  const [filter, setFilter] = useState('');
  if (!a) return <Empty icon={FolderTree} title="האזור לא נמצא" />;
  const tpl = findAreaTpl(def, a.tpl ?? '');
  const items = p.items.filter((i) => i.area_id === a.id).sort((x, y) => x.sort - y.sort);
  const rs = resultSet(def);
  const subs = p.areas.filter((x) => x.parent_id === a.id).sort((x, y) => x.sort - y.sort);
  const ents = p.entries.filter((e) => e.area_id === a.id);
  const areaTypes = activeTypes(def, 'area');
  const suggested = [...(a.suggested ?? []), ...areaTypes.map((t) => t.key)].filter((k, i, arr) => arr.indexOf(k) === i).map((k) => etOf(def, k)).filter((t): t is EntryType => !!t && t.enabled !== false && t.scope.includes('area'));
  const ordered = orderedAreas(p).filter((x) => !x.parent_id || true);
  const idx = ordered.findIndex((x) => x.id === a.id);
  const next = ordered[idx + 1], prev = ordered[idx - 1];
  const okKey = rs.options.find((o) => ['ok', 'good'].includes(o.key))?.key ?? rs.options.find((o) => o.key !== rs.default && !o.creates_entry_type && !o.requires_note)?.key;

  const setResult = (it: Item, key: string) => {
    if (locked) return;
    const opt = resultOpt(def, key);
    const value = it.result === key ? rs.default : key;
    patchP(p.id, (cur) => ({ items: cur.items.map((x) => (x.id === it.id ? { ...x, result: value } : x)), status: cur.status === 'draft' ? 'in_walkthrough' : cur.status }));
    if (value === key && opt?.creates_entry_type && !p.entries.some((e) => e.item_id === it.id && e.type === opt.creates_entry_type)) {
      ctx.openEntry({ type: opt.creates_entry_type, area_id: a.id, item_id: it.id, values: { description: '' } });
    }
  };
  const markRest = () => {
    const left = items.filter((i) => i.result === rs.default);
    if (!left.length || !okKey) return;
    if (!confirm(`לסמן ${left.length} פריטים שנותרו כ״${L(resultOpt(def, okKey)?.labels)}״? הפעולה נרשמת ביומן.`)) return;
    const ids = new Set(left.map((i) => i.id));
    patchP(p.id, (cur) => ({ items: cur.items.map((x) => (ids.has(x.id) ? { ...x, result: okKey } : x)), log: logP(cur, 'mark_rest_ok', `${L(a.labels)}: ${left.length}`) }));
    toast(`סומנו ${left.length} פריטים`, () => patchP(p.id, (cur) => ({ items: cur.items.map((x) => (ids.has(x.id) ? { ...x, result: rs.default } : x)) })));
  };
  const setField = (k: string, v: any) => patchP(p.id, (cur) => ({ areas: cur.areas.map((x) => (x.id === a.id ? { ...x, fields: { ...x.fields, [k]: v } } : x)) }));
  const shown = filter ? ents.filter((e) => e.type === filter) : ents;

  return (
    <>
      <Stagger>
        <Card className="lg-12 ho-area-top">
          <div className="spread" style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              {(tpl?.area_fields ?? []).length > 0 && <FieldsForm def={def} p={p} fields={tpl!.area_fields!} values={a.fields} onChange={setField} readOnly={locked} />}
            </div>
            {!locked && <button className="icon-btn" aria-label="פעולות על האזור" onClick={() => setMenu(true)}><MoreHorizontal size={18} /></button>}
          </div>
          <AttachmentStrip p={p} owner="area" ownerId={a.id} label={a.wide_required ? 'תמונה רחבה של החדר (חובה)' : 'תמונה רחבה של החדר'} photoKind="wide" readOnly={locked} />
        </Card>

        {items.length > 0 && <Card className="flush lg-12">
          <div className="card-head" style={{ padding: '18px 18px 4px' }}><div><h2>בדיקת פריטים</h2><div className="sub">{items.filter((i) => counts(def, i)).length}/{items.length} · ברירת המחדל ״לא סומן״, לא ״תקין״</div></div>
            {!locked && okKey && items.some((i) => i.result === rs.default) && <button className="btn btn-ghost btn-sm" onClick={markRest}><CheckCheck size={15} />הנותרים {L(resultOpt(def, okKey)?.labels)}</button>}</div>
          <div className="ho-items">{items.map((it) => <ItemRow key={it.id} ctx={ctx} it={it} areaId={a.id} onResult={(k) => setResult(it, k)} />)}</div>
        </Card>}

        {subs.length > 0 && <Card className="flush lg-12"><div className="card-head" style={{ padding: '18px 18px 4px' }}><h2>תתי־אזורים</h2></div><div className="list">{subs.map((s) => <AreaRow key={s.id} p={p} a={s} onClick={() => go(`area/${s.id}`)} />)}</div></Card>}

        <Card className="lg-12">
          <CardHead title="רשומות באזור" sub={ents.length ? `${ents.length} רשומות` : 'ליקויים, בקשות, חוסרים, מלאי, שינויים מאושרים…'} />
          {ents.length > 0 && <div className="chips" style={{ marginBottom: 10 }}>
            <button className="chip" aria-pressed={!filter} onClick={() => setFilter('')}>הכול <span className="count">{ents.length}</span></button>
            {def.entry_types.filter((et) => ents.some((e) => e.type === et.key)).map((et) => <button key={et.key} className="chip" aria-pressed={filter === et.key} onClick={() => setFilter(et.key)}>{L(et.plural)} <span className="count">{ents.filter((e) => e.type === et.key).length}</span></button>)}
          </div>}
          <div className="list inset">{shown.map((e) => <EntryRow key={e.id} p={p} e={e} onClick={() => ctx.openEntry({ type: e.type, id: e.id })} />)}</div>
          {!locked && <div className="ho-addrow">{suggested.map((et) => { const I = iconOf(et.icon, StickyNote); return <button key={et.key} className="chip" onClick={() => ctx.openEntry({ type: et.key, area_id: a.id })}><I size={14} style={{ color: et.color }} />{L(et.labels)}</button>; })}
            <button className="chip" onClick={() => setAddOpen('type')}><Plus size={14} />סוג חדש…</button></div>}
        </Card>
      </Stagger>

      <div className="ho-bar">
        {prev ? <button className="btn btn-ghost" onClick={() => go(`area/${prev.id}`)}><ArrowRight size={16} /><span className="ho-bar-t">{L(prev.labels)}</span></button> : <span />}
        <span className="grow" />
        {next ? <button className="btn btn-primary" onClick={() => go(`area/${next.id}`)}><span className="ho-bar-t">{L(next.labels)}</span><ChevronLeft size={16} /></button>
          : <button className="btn btn-primary" onClick={() => go('sign')}>לסיכום<ChevronLeft size={16} /></button>}
      </div>

      <Sheet open={menu} onClose={() => setMenu(false)} title={L(a.labels)}>
        <div className="sheet-body"><AreaMenu p={p} a={a} onDone={(to) => { setMenu(false); if (to) go(to); }} onAdd={(k) => { setMenu(false); setAddOpen(k); }} /></div>
      </Sheet>
      <AddAreaSheet open={addOpen === 'sub'} onClose={() => setAddOpen(null)} p={p} parent={a.id} onAdded={(id) => go(`area/${id}`)} />
      <AddItemSheet open={addOpen === 'item'} onClose={() => setAddOpen(null)} p={p} areaId={a.id} />
      <NewTypeSheet open={addOpen === 'type'} onClose={() => setAddOpen(null)} p={p} scope="area" onCreated={(k) => ctx.openEntry({ type: k, area_id: a.id })} />
    </>
  );
}

function ItemRow({ ctx, it, areaId, onResult }: { ctx: Ctx; it: Item; areaId: string; onResult: (k: string) => void }) {
  const { p } = ctx;
  const def = p.snapshot;
  const rs = resultSet(def);
  const locked = isLocked(p);
  const opt = resultOpt(def, it.result);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(it.note ?? '');
  useEffect(() => setNote(it.note ?? ''), [it.note]);
  const ents = p.entries.filter((e) => e.item_id === it.id);
  const ph = photosOf(p, 'item', it.id).length;
  const needNote = !!opt?.requires_note && !it.note?.trim() && !ents.length;
  const saveNote = () => note !== (it.note ?? '') && patchP(p.id, (cur) => ({ items: cur.items.map((x) => (x.id === it.id ? { ...x, note } : x)) }));
  const prev = it.prev_result ? resultOpt(def, it.prev_result) : undefined;
  return (
    <div className={`ho-item ${it.result !== rs.default ? 'set' : ''}`} style={{ '--c': opt?.color } as any}>
      <div className="ho-item-top">
        <button className="ho-item-name" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span>{L(it.labels)}{it.is_adhoc && <small className="muted"> · נוסף</small>}</span>
          <span className="ho-item-meta">
            {prev && <span className="meta">בכניסה: {L(prev.labels)}</span>}
            {ents.map((e) => <span key={e.id} className="ho-ref" style={{ '--c': etOf(def, e.type)?.color } as any}>{e.ref}</span>)}
            {ph > 0 && <span className="meta">📷 {ph}</span>}
            {it.note && <span className="meta">· {it.note.slice(0, 40)}</span>}
            {needNote && <span className="badge warn">חסרה הערה</span>}
          </span>
        </button>
      </div>
      <div className="ho-results" role="radiogroup" aria-label={L(it.labels)}>
        {rs.options.filter((o) => o.key !== rs.default).map((o) => (
          <button key={o.key} className="ho-res" role="radio" aria-checked={it.result === o.key} disabled={locked} style={{ '--c': o.color } as any} onClick={() => onResult(o.key)}>{L(o.labels)}</button>
        ))}
      </div>
      {open && <div className="ho-item-more">
        {it.hint && <p className="meta">{L(it.hint)}</p>}
        <textarea className="textarea" dir="auto" placeholder={opt?.requires_note ? 'תיאור ומיקום (חובה לתוצאה הזו)' : 'הערה'} value={note} readOnly={locked} onChange={(e) => setNote(e.target.value)} onBlur={saveNote} />
        <AttachmentStrip p={p} owner="item" ownerId={it.id} compact readOnly={locked} />
        {!locked && <div className="chips">{activeTypes(def, 'area').slice(0, 5).map((et) => <button key={et.key} className="chip" onClick={() => ctx.openEntry({ type: et.key, area_id: areaId, item_id: it.id })}><Plus size={13} />{L(et.labels)}</button>)}
          {it.is_adhoc && <button className="chip" onClick={() => patchP(p.id, (cur) => ({ items: cur.items.filter((x) => x.id !== it.id) }))}><Trash2 size={13} />מחיקת פריט</button>}</div>}
      </div>}
    </div>
  );
}

export function EntryRow({ p, e, onClick, showArea }: { p: Protocol; e: Entry; onClick: () => void; showArea?: boolean }) {
  const def = p.snapshot;
  const et = etOf(def, e.type);
  const st = stateOf(et, e.status);
  const title = (et?.fields.find((f) => ['description', 'text', 'name', 'item_name', 'item'].includes(f.key)) && (e.values.description || e.values.text || e.values.name || e.values.item_name || e.values.item)) || (e.values.meter_type || e.values.key_type || e.values.doc_type ? L(et?.fields.find((f) => ['meter_type', 'key_type', 'doc_type'].includes(f.key))?.options?.find((o) => o.key === (e.values.meter_type || e.values.key_type || e.values.doc_type))?.labels) : '') || L(et?.labels);
  const sev = et?.scale ? def.scales.find((s) => s.key === et.scale)?.options.find((o) => Object.values(e.values).includes(o.key)) : undefined;
  const ph = photosOf(p, 'entry', e.id);
  const item = p.items.find((i) => i.id === e.item_id);
  const ri = e.reinspection && e.reinspection !== 'unset' ? REINSPECTION.find((r) => r.key === e.reinspection) : undefined;
  return (
    <button className="li clickable ho-entry" style={{ width: '100%', textAlign: 'start', '--c': et?.color } as any} onClick={onClick}>
      <span className="li-icon ho-entry-ic">{ph[0] ? <EntryThumb p={p} id={e.id} /> : (() => { const I = iconOf(et?.icon, StickyNote); return <I size={17} />; })()}</span>
      <span className="li-main">
        <span className="li-title" style={{ display: 'block' }} dir="auto">{title}</span>
        <span className="li-meta"><span className="num ltr">{e.ref}</span>{showArea && e.area_id ? ` · ${areaPath(p, e.area_id)}` : ''}{item ? ` · ${L(item.labels)}` : ''}</span>
      </span>
      <span className="li-end ho-entry-badges">
        {sev && <span className="ho-badge" style={{ background: sev.color }}>{L(sev.labels)}</span>}
        {ri ? <span className="ho-badge" style={{ background: ri.color }}>{L(ri.labels)}</span> : e.reinspection === 'unset' ? <span className="badge warn">לבדיקה</span> : st && <span className="ho-badge" style={{ background: st.color }}>{L(st.labels)}</span>}
      </span>
    </button>
  );
}
function EntryThumb({ p, id }: { p: Protocol; id: string }) {
  const a = photosOf(p, 'entry', id)[0];
  const [url, setUrl] = useState(a?.url ?? '');
  useEffect(() => { let live = true; if (!a?.url && a?.path) void import('../../../data/store').then(({ propertyFileUrl }) => propertyFileUrl(a.path!).then((u) => live && setUrl(u))); return () => { live = false; }; }, [a?.path, a?.url]);
  return url ? <img src={url} alt="" /> : null;
}

function AreaMenu({ p, a, onDone, onAdd }: { p: Protocol; a: Area; onDone: (to?: string) => void; onAdd: (k: 'sub' | 'item') => void }) {
  const toast = useToast();
  const [he, setHe] = useState(L(a.labels, 'he'));
  const [en, setEn] = useState(L(a.labels, 'en'));
  const rename = () => { patchP(p.id, (c) => ({ areas: c.areas.map((x) => (x.id === a.id ? { ...x, labels: { ...x.labels, he, en } } : x)) })); onDone(); };
  const dup = () => {
    let newId = '';
    patchP(p.id, (c) => {
      const map = new Map<string, string>();
      const ids = [a.id, ...c.areas.filter((x) => isUnder(c, x.id, a.id)).map((x) => x.id)];
      const areas = ids.map((id) => { const src = c.areas.find((x) => x.id === id)!; const nid = uid(); map.set(id, nid); return { ...src, id: nid }; })
        .map((x) => ({ ...x, parent_id: x.parent_id && map.has(x.parent_id) ? map.get(x.parent_id)! : x.parent_id, fields: {} }));
      areas[0].labels = { ...a.labels, he: `${L(a.labels, 'he')} (עותק)`, en: `${L(a.labels, 'en')} (copy)` };
      areas[0].sort = a.sort + 0.5;
      newId = areas[0].id;
      const items = c.items.filter((i) => map.has(i.area_id)).map((i) => ({ ...i, id: uid(), area_id: map.get(i.area_id)!, result: resultSet(c.snapshot).default, note: '' }));
      return { areas: renumber([...c.areas, ...areas]), items: [...c.items, ...items], log: logP(c, 'area_duplicate', L(a.labels)) };
    });
    toast('האזור שוכפל, בלי הרשומות'); onDone(newId ? `area/${newId}` : undefined);
  };
  const move = (d: number) => patchP(p.id, (c) => {
    const sibs = c.areas.filter((x) => x.parent_id === a.parent_id).sort((x, y) => x.sort - y.sort);
    const i = sibs.findIndex((x) => x.id === a.id), j = i + d;
    if (j < 0 || j >= sibs.length) return null;
    [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
    const ord = new Map(sibs.map((x, n) => [x.id, n]));
    return { areas: c.areas.map((x) => (ord.has(x.id) ? { ...x, sort: ord.get(x.id)! } : x)) };
  });
  const del = () => {
    if (!confirm(`למחוק את ״${L(a.labels)}״ ואת הפריטים שבו? רשומות האזור יישארו בפרוטוקול כ״לא משויך״.`)) return;
    const snap = getP(p.id)!;
    patchP(p.id, (c) => {
      const gone = new Set([a.id, ...c.areas.filter((x) => isUnder(c, x.id, a.id)).map((x) => x.id)]);
      return { areas: c.areas.filter((x) => !gone.has(x.id)), items: c.items.filter((i) => !gone.has(i.area_id)), entries: c.entries.map((e) => (e.area_id && gone.has(e.area_id) ? { ...e, area_id: null, item_id: null } : e)), log: logP(c, 'area_delete', L(a.labels)) };
    });
    toast('האזור נמחק', () => patchP(p.id, () => ({ areas: snap.areas, items: snap.items, entries: snap.entries })));
    onDone('');
  };
  const toTemplate = () => { saveAreaToTemplate(p, a); toast('נשמר כטיוטה בתבנית. מפרסמים במסך התבניות.'); onDone(); };
  return (
    <div className="ho-menu">
      <div className="form"><label className="field"><span>שם בממשק</span><input className="input" dir="auto" value={he} onChange={(e) => setHe(e.target.value)} /></label>
        <label className="field"><span>שם בדוח (אנגלית)</span><input className="input" dir="ltr" value={en} onChange={(e) => setEn(e.target.value)} /></label></div>
      <button className="btn btn-soft" onClick={rename}><Pencil size={15} />שמירת שם</button>
      <div className="ho-menu-list">
        <button onClick={() => onAdd('item')}><Plus size={16} />פריט בדיקה</button>
        <button onClick={() => onAdd('sub')}><Layers size={16} />תת־אזור</button>
        <button onClick={dup}><Copy size={16} />שכפול (פריטים בלי רשומות)</button>
        <button onClick={() => move(-1)}>הזזה למעלה</button>
        <button onClick={() => move(1)}>הזזה למטה</button>
        <button onClick={toTemplate}><Save size={16} />שמירת האזור בתבנית</button>
        <button className="neg" onClick={del}><Trash2 size={16} />מחיקת האזור</button>
      </div>
    </div>
  );
}
const isUnder = (p: Protocol, id: string, anc: string): boolean => { const a = p.areas.find((x) => x.id === id); return !!a?.parent_id && (a.parent_id === anc || isUnder(p, a.parent_id, anc)); };
const renumber = (areas: Area[]) => { const groups = new Map<string, Area[]>(); areas.forEach((a) => { const k = a.parent_id ?? ''; groups.set(k, [...(groups.get(k) ?? []), a]); }); const ord = new Map<string, number>(); groups.forEach((g) => g.sort((x, y) => x.sort - y.sort).forEach((a, i) => ord.set(a.id, i))); return areas.map((a) => ({ ...a, sort: ord.get(a.id)! })); };

/** "Save to template": the area's structure goes into the template's draft (a new version once published). */
export function saveAreaToTemplate(p: Protocol, a: Area) {
  const recs = store.all('ho_templates') as unknown as TemplateRec[];
  const t = templateList(recs).find((x) => x.key === p.type_key);
  const base = cloneDef(t?.rec?.draft ?? t?.def ?? p.snapshot);
  const build = (area: Area): any => ({
    key: area.tpl && !base.areas.some((x) => x.key === area.tpl) ? area.tpl : `${area.tpl ?? 'area'}_${uid().slice(0, 4)}`, labels: area.labels, icon: findAreaTpl(p.snapshot, area.tpl ?? '')?.icon,
    checklist_items: p.items.filter((i) => i.area_id === area.id).sort((x, y) => x.sort - y.sort).map((i, n) => ({ key: i.key, labels: i.labels, sort: n })), checklist_blocks: [],
    children: p.areas.filter((x) => x.parent_id === area.id).map(build), suggested_entry_types: area.suggested ?? [], attachments: { wide_photo_required: !!area.wide_required },
    area_fields: findAreaTpl(p.snapshot, area.tpl ?? '')?.area_fields,
  });
  base.areas = [...base.areas, build(a)];
  // custom entry types made during this walkthrough travel with it
  p.snapshot.entry_types.filter((et) => et.adhoc && !base.entry_types.some((x) => x.key === et.key)).forEach((et) => base.entry_types.push({ ...et, adhoc: false }));
  upsertDraft(p.type_key, base);
}
export function upsertDraft(key: string, draft: Protocol['snapshot']) {
  const rec = (store.all('ho_templates') as unknown as TemplateRec[]).find((r) => r.key === key);
  if (rec) store.update('ho_templates', rec.id, { draft });
  else store.add('ho_templates', { key, labels: draft.labels, versions: [], draft } as any);
}

function AddAreaSheet({ open, onClose, p, parent, onAdded }: { open: boolean; onClose: () => void; p: Protocol; parent: string | null; onAdded: (id: string) => void }) {
  const def = p.snapshot;
  const [free, setFree] = useState('');
  const flat: { tpl: any; d: number }[] = [];
  const walk = (list: any[], d: number) => list.forEach((x) => { flat.push({ tpl: x, d }); walk(x.children ?? [], d + 1); });
  walk(def.areas, 0);
  const add = (tplKey: string | null) => {
    let id = '';
    patchP(p.id, (c) => {
      const sort = c.areas.filter((x) => x.parent_id === parent).length;
      if (tplKey) {
        const tpl = findAreaTpl(c.snapshot, tplKey)!;
        const same = c.areas.filter((x) => x.tpl === tplKey).length;
        const r = instantiateArea(c.snapshot, tpl, parent, sort, same ? { he: `${L(tpl.labels, 'he')} ${same + 1}`, en: `${L(tpl.labels, 'en')} ${same + 1}` } : undefined);
        id = r.areas[0].id;
        return { areas: [...c.areas, ...r.areas], items: [...c.items, ...r.items], log: logP(c, 'area_add', tplKey) };
      }
      const a: Area = { id: uid(), parent_id: parent, key: 'adhoc', labels: { he: free.trim(), en: free.trim() }, sort, fields: {}, is_adhoc: true };
      id = a.id;
      return { areas: [...c.areas, a], log: logP(c, 'area_add_free', free.trim()) };
    });
    setFree(''); onClose(); if (id) onAdded(id);
  };
  return (
    <Sheet open={open} onClose={onClose} title={parent ? 'תת־אזור חדש' : 'אזור חדש'}>
      <div className="sheet-body">
        <div className="field"><span>אזור חופשי</span><div className="row" style={{ gap: 8 }}><input className="input" dir="auto" placeholder="למשל: חדר עבודה" value={free} onChange={(e) => setFree(e.target.value)} /><button className="btn btn-primary" disabled={!free.trim()} onClick={() => add(null)}>הוספה</button></div></div>
        <div className="label" style={{ margin: '18px 0 8px' }}>או מהתבנית (כולל פריטי הבדיקה)</div>
        <div className="ho-menu-list">{flat.map(({ tpl, d }) => { const I = iconOf(tpl.icon); return <button key={tpl.key} style={{ paddingInlineStart: 12 + d * 18 }} onClick={() => add(tpl.key)}><I size={16} />{L(tpl.labels)}<small className="muted">{(tpl.checklist_items?.length ?? 0) + (tpl.checklist_blocks ?? []).reduce((n: number, b: string) => n + (def.checklist_blocks.find((x) => x.key === b)?.items.length ?? 0), 0)} פריטים</small></button>; })}</div>
      </div>
    </Sheet>
  );
}
function AddItemSheet({ open, onClose, p, areaId }: { open: boolean; onClose: () => void; p: Protocol; areaId: string }) {
  const [he, setHe] = useState(''); const [en, setEn] = useState('');
  const add = () => {
    patchP(p.id, (c) => ({ items: [...c.items, { id: uid(), area_id: areaId, key: 'adhoc_' + uid().slice(0, 5), labels: { he: he.trim(), en: en.trim() || he.trim() }, result: resultSet(c.snapshot).default, sort: c.items.filter((i) => i.area_id === areaId).length, is_adhoc: true }] }));
    setHe(''); setEn(''); onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title="פריט בדיקה חדש" footer={<div className="sheet-foot"><span className="grow" /><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" disabled={!he.trim()} onClick={add}>הוספה</button></div>}>
      <div className="sheet-body"><div className="form">
        <label className="field full"><span>שם הפריט</span><input className="input" dir="auto" value={he} onChange={(e) => setHe(e.target.value)} placeholder="למשל: מדפים במזווה" /></label>
        <label className="field full"><span>שם בדוח (אנגלית, לא חובה)</span><input className="input" dir="ltr" value={en} onChange={(e) => setEn(e.target.value)} placeholder="Pantry shelves" /></label>
      </div></div>
    </Sheet>
  );
}
const COLORS = ['#C62828', '#EF6C00', '#F9A825', '#2E7D32', '#00796B', '#1565C0', '#6A1B9A', '#607D8B'];
function NewTypeSheet({ open, onClose, p, scope, onCreated }: { open: boolean; onClose: () => void; p: Protocol; scope: 'area' | 'protocol'; onCreated: (key: string) => void }) {
  const [name, setName] = useState(''); const [color, setColor] = useState(COLORS[5]);
  const [fields, setFields] = useState<{ label: string; type: 'text' | 'textarea' | 'date' | 'number' }[]>([{ label: 'תיאור', type: 'textarea' }]);
  const create = () => {
    const et = quickType(p, name.trim(), color, fields, scope);
    patchP(p.id, (c) => ({ snapshot: { ...c.snapshot, entry_types: [...c.snapshot.entry_types, et] }, log: logP(c, 'type_add', name.trim()) }));
    onClose(); setName(''); setTimeout(() => onCreated(et.key), 50);
  };
  return (
    <Sheet open={open} onClose={onClose} title="סוג רשומה חדש" footer={<div className="sheet-foot"><span className="grow" /><button className="btn btn-ghost" onClick={onClose}>ביטול</button><button className="btn btn-primary" disabled={!name.trim()} onClick={create}>יצירה</button></div>}>
      <div className="sheet-body">
        <p className="meta" style={{ marginBottom: 12 }}>נשמר בפרוטוקול הזה. כדי שיופיע גם בפרוטוקולים הבאים, שומרים אותו בתבנית (תפריט האזור ← שמירה בתבנית, או במסך התבניות).</p>
        <div className="form">
          <label className="field full"><span>שם</span><input className="input" dir="auto" value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: בקשת לקוח" /></label>
          <div className="field full"><span>צבע</span><div className="chips">{COLORS.map((c) => <button key={c} className="ho-color" aria-pressed={color === c} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />)}</div></div>
          {fields.map((f, i) => (
            <div key={i} className="field full"><span>שדה {i + 1}</span><div className="row" style={{ gap: 8 }}>
              <input className="input" dir="auto" value={f.label} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <select className="select" style={{ width: 130 }} value={f.type} onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, type: e.target.value as any } : x)))}><option value="text">טקסט</option><option value="textarea">טקסט ארוך</option><option value="number">מספר</option><option value="date">תאריך</option></select>
            </div></div>
          ))}
          {fields.length < 3 && <button className="chip" onClick={() => setFields([...fields, { label: '', type: 'text' }])}><Plus size={14} />שדה</button>}
        </div>
      </div>
    </Sheet>
  );
}

/* ---------------- details ---------------- */
function useAutosave(p: Protocol, pick: (p: Protocol) => Record<string, any>, write: (v: Record<string, any>) => Partial<Protocol>) {
  const [vals, setVals] = useState<Record<string, any>>(() => pick(p));
  const t = useRef<ReturnType<typeof setTimeout>>();
  const latest = useRef(vals);
  const set = (k: string, v: any) => { setVals((x) => { const n = { ...x, [k]: v }; latest.current = n; return n; }); clearTimeout(t.current); t.current = setTimeout(() => patchP(p.id, () => write(latest.current)), 500); };
  useEffect(() => () => { if (t.current) { clearTimeout(t.current); patchP(p.id, () => write(latest.current)); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return [vals, set] as const;
}
function DetailsView({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const [vals, set] = useAutosave(p, (x) => x.fields, (v) => ({ fields: v }));
  const locked = isLocked(p);
  return (
    <Stagger>
      <Card className="lg-12">
        <CardHead title="פרטי הפרוטוקול" sub="נשמר אוטומטית. השדות מוגדרים בתבנית." />
        <FieldsForm def={p.snapshot} p={p} fields={p.snapshot.protocol_fields} values={vals} onChange={set} readOnly={locked} tried owner="protocol" ownerId={p.id} />
      </Card>
      <Card className="lg-12">
        <CardHead title="שפת הדוח" sub="הממשק בעברית. הדוח יוצא כברירת מחדל באנגלית." />
        <div className="chips">{[['en', 'English'], ['he', 'עברית']].map(([k, l]) => <button key={k} className="chip" aria-pressed={p.pdf_locale === k} disabled={locked} onClick={() => patchP(p.id, () => ({ pdf_locale: k }))}>{l}</button>)}</div>
      </Card>
    </Stagger>
  );
}
function PartiesView({ ctx }: { ctx: Ctx }) {
  const { p } = ctx;
  const [parties, setParties] = useState(p.parties);
  const t = useRef<ReturnType<typeof setTimeout>>();
  const change = (next: Party[]) => { setParties(next); clearTimeout(t.current); t.current = setTimeout(() => patchP(p.id, () => ({ parties: next })), 500); };
  return <Stagger><Card className="lg-12"><CardHead title="צדדים ונוכחים" sub="ת״ז לא חובה, ובדוח מוצגות רק 4 הספרות האחרונות." /><PartiesEditor def={p.snapshot} parties={parties} onChange={change} readOnly={isLocked(p)} /></Card></Stagger>;
}

/* ---------------- entries board ---------------- */
function EntriesView({ ctx, typeKey }: { ctx: Ctx; typeKey?: string }) {
  const { p } = ctx;
  const def = p.snapshot;
  const [type, setType] = useState(typeKey ?? '');
  const [status, setStatus] = useState('');
  useEffect(() => setType(typeKey ?? ''), [typeKey]);
  const types = def.entry_types.filter((et) => p.entries.some((e) => e.type === et.key) || et.key === typeKey);
  const et = type ? etOf(def, type) : undefined;
  const rows = p.entries.filter((e) => (!type || e.type === type) && (!status || (status === '_open' ? !isFinal(etOf(def, e.type), e.status) : e.status === status)));
  const locked = isLocked(p);
  const setRe = (e: Entry, k: string) => patchP(p.id, (c) => ({ entries: c.entries.map((x) => (x.id === e.id ? { ...x, reinspection: k, events: [...x.events, { id: uid(), at: new Date().toISOString(), type: 'reinspection', to: k }] } : x)) }));
  return (
    <Stagger>
      <Card className="lg-12">
        <div className="chips" style={{ marginBottom: 8 }}>
          <button className="chip" aria-pressed={!type} onClick={() => setType('')}>הכול <span className="count">{p.entries.length}</span></button>
          {types.map((t) => <button key={t.key} className="chip" aria-pressed={type === t.key} onClick={() => setType(t.key)}>{L(t.plural)} <span className="count">{p.entries.filter((e) => e.type === t.key).length}</span></button>)}
        </div>
        <div className="chips">
          <button className="chip" aria-pressed={!status} onClick={() => setStatus('')}>כל הסטטוסים</button>
          <button className="chip" aria-pressed={status === '_open'} onClick={() => setStatus('_open')}>פתוחים</button>
          {et?.workflow.states.map((s) => <button key={s.key} className="chip ho-scale" style={{ '--c': s.color } as any} aria-pressed={status === s.key} onClick={() => setStatus(s.key)}><i />{L(s.labels)}</button>)}
        </div>
      </Card>
      <Card className="flush lg-12">
        {rows.length === 0 ? <Empty icon={ListChecks} title="אין רשומות" text={et && !locked ? `אפשר להוסיף ${L(et.labels)} כאן או מתוך חדר.` : undefined} action={et && !locked && et.scope.includes('protocol') ? <button className="btn btn-primary" onClick={() => ctx.openEntry({ type: et.key })}><Plus size={16} />{L(et.labels)}</button> : undefined} /> : (
          <div className="list">{rows.map((e) => (
            <div key={e.id}>
              <EntryRow p={p} e={e} showArea onClick={() => ctx.openEntry({ type: e.type, id: e.id })} />
              {e.reinspection !== undefined && !locked && <div className="chips ho-re">{REINSPECTION.map((r) => <button key={r.key} className="chip ho-scale" aria-pressed={e.reinspection === r.key} style={{ '--c': r.color } as any} onClick={() => setRe(e, r.key)}><i />{L(r.labels)}</button>)}</div>}
            </div>
          ))}</div>
        )}
      </Card>
      {et && !locked && et.scope.includes('protocol') && rows.length > 0 && <div className="lg-12"><button className="btn btn-primary" onClick={() => ctx.openEntry({ type: et.key })}><Plus size={16} />{L(et.labels)}</button></div>}
    </Stagger>
  );
}

/* ---------------- document block (tenant guidelines) ---------------- */
function DocView({ ctx, docKey }: { ctx: Ctx; docKey: string }) {
  const { p } = ctx;
  const d = p.docs.find((x) => x.key === docKey);
  const [mode, setMode] = useState<'edit' | 'read'>('edit');
  const [edit, setEdit] = useState<string | null>(null);
  if (!d) return <Empty icon={FileText} title="המסמך לא נמצא" />;
  const locked = isLocked(p) || !!d.ack;
  const vars = docVars(p, d);
  const all = [...new Set(d.sections.filter((s) => s.visible !== false).flatMap((s) => varsIn(L(s.body_md, 'en'))))].filter((v) => v !== 'yes/no');
  const missing = all.filter((v) => !vars[v]);
  const setDoc = (patch: Partial<DocInstance>) => patchP(p.id, (c) => ({ docs: c.docs.map((x) => (x.key === d.key ? { ...x, ...patch } : x)) }));
  return (
    <Stagger>
      <Card className="lg-12">
        <div className="spread"><div className="chips"><button className="chip" aria-pressed={mode === 'edit'} onClick={() => setMode('edit')}>עריכה</button><button className="chip" aria-pressed={mode === 'read'} onClick={() => setMode('read')}>קריאה ואישור השוכר</button></div>
          {d.ack && <Badge kind="pos">אושר {fmtDate(d.ack.at)}</Badge>}</div>
      </Card>
      {mode === 'edit' ? <>
        {all.length > 0 && <Card className="lg-12">
          <CardHead title="פרטים למילוי" sub={missing.length ? `${missing.length} חסרים יודפסו כקו ריק` : 'הכול מולא'} />
          <div className="form">{all.map((v) => (
            <label key={v} className={`field ${missing.includes(v) ? 'ho-missing' : ''}`}><span className="ltr" style={{ textAlign: 'start' }}>{v}</span>
              <input className="input" dir="auto" readOnly={locked} value={d.vars[v] ?? vars[v] ?? ''} onChange={(e) => setDoc({ vars: { ...d.vars, [v]: e.target.value } })} /></label>
          ))}</div>
        </Card>}
        <Card className="flush lg-12">
          <div className="list">{d.sections.sort((a, b) => a.sort - b.sort).map((s) => (
            <div key={s.key} className="ho-gsec">
              <div className="spread"><b>{s.sort}. {L(s.title)}</b>
                <span className="row" style={{ gap: 6 }}>{!locked && <button className="chip" onClick={() => setEdit(edit === s.key ? null : s.key)}><PenLine size={13} />{edit === s.key ? 'סיום' : 'עריכה'}</button>}
                  <button className="toggle" role="switch" aria-checked={s.visible !== false} aria-label="הצגה בדוח" disabled={locked} onClick={() => setDoc({ sections: d.sections.map((x) => (x.key === s.key ? { ...x, visible: x.visible === false } : x)) })} /></span></div>
              {edit === s.key ? <textarea className="textarea ho-md" dir="ltr" value={L(s.body_md, 'en')} onChange={(e) => setDoc({ sections: d.sections.map((x) => (x.key === s.key ? { ...x, body_md: { ...x.body_md, en: e.target.value } } : x)) })} />
                : s.visible !== false && <Md text={fill(L(s.body_md, 'en'), vars, '\u0000')} />}
              {s.visible !== false && <AttachmentStrip p={p} owner="doc_section" ownerId={`${d.key}:${s.key}`} compact readOnly={locked} />}
            </div>
          ))}</div>
        </Card>
      </> : <AckView p={p} d={d} vars={vars} />}
    </Stagger>
  );
}
function AckView({ p, d, vars }: { p: Protocol; d: DocInstance; vars: Record<string, string> }) {
  const toast = useToast();
  const [end, setEnd] = useState(false);
  const [ok, setOk] = useState(false);
  const [who, setWho] = useState('');
  const [sign, setSign] = useState(false);
  const roles = d.ack_roles ?? [];
  const signers = p.parties.filter((x) => !roles.length || roles.includes(x.role));
  const ref = useRef<HTMLDivElement>(null);
  const onScroll = () => { const el = ref.current; if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setEnd(true); };
  useEffect(() => { const el = ref.current; if (el && el.scrollHeight <= el.clientHeight + 24) setEnd(true); }, []);
  if (d.ack) {
    const party = p.parties.find((x) => x.id === d.ack!.party_id);
    return <Card className="lg-12"><CardHead title="ההנחיות אושרו" sub={`${party?.name ?? ''} · ${fmtDateTime(d.ack.at)}`} />{d.ack.signature && <img src={d.ack.signature} alt="חתימה" className="ho-sig-img" />}<p className="meta ltr" style={{ marginTop: 8 }}>SHA-256 {d.ack.sha.slice(0, 12)}…</p></Card>;
  }
  const done = async (png: string) => {
    const text = d.sections.filter((s) => s.visible !== false).map((s) => `${L(s.title, 'en')}\n${fill(L(s.body_md, 'en'), vars)}`).join('\n\n');
    const { sha256 } = await import('./engine');
    const sha = await sha256(text);
    patchP(p.id, (c) => ({ docs: c.docs.map((x) => (x.key === d.key ? { ...x, ack: { at: new Date().toISOString(), party_id: who, sha, signature: png } } : x)), log: logP(c, 'doc_ack', d.key) }));
    toast('ההנחיות אושרו ונחתמו');
  };
  return (
    <>
      <Card className="lg-12">
        <div className="ho-read" ref={ref} onScroll={onScroll}>
          <h3 dir="ltr">{L(d.title, 'en')}</h3>
          {d.sections.filter((s) => s.visible !== false).sort((a, b) => a.sort - b.sort).map((s) => <div key={s.key} dir="ltr"><h4>{s.sort}. {L(s.title, 'en')}</h4><Md text={fill(L(s.body_md, 'en'), vars)} /></div>)}
        </div>
        {!end && <p className="meta" style={{ marginTop: 8 }}>יש לגלול עד סוף המסמך</p>}
      </Card>
      <Card className="lg-12">
        <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" disabled={!end} checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>{fill(L(d.ack_text, 'he'), { ...vars, 'guidelines.version': d.version, date: fmtDate(new Date().toISOString()) }).replace(/\u0000/g, '') || 'קראתי והבנתי את ההנחיות'}</span></label>
        <div className="field" style={{ marginTop: 12 }}><span>מי מאשר</span><select className="select" value={who} onChange={(e) => setWho(e.target.value)}><option value="">—</option>{signers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {!signers.length && <small className="neg">צריך להוסיף שוכר במסך הצדדים</small>}</div>
        {sign ? <SignaturePad name={p.parties.find((x) => x.id === who)?.name ?? ''} onCancel={() => setSign(false)} onDone={(png) => { setSign(false); void done(png); }} />
          : <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={!ok || !who} onClick={() => setSign(true)}><PenLine size={15} />חתימה על אישור ההנחיות</button>}
      </Card>
    </>
  );
}

/* ---------------- summary, signatures, lock ---------------- */
function SignView({ ctx }: { ctx: Ctx }) {
  const { p, go } = ctx;
  const def = p.snapshot;
  const toast = useToast();
  const iss = issues(p);
  const blocks = iss.filter((i) => i.level === 'block');
  const [signing, setSigning] = useState<string | null>(null);
  const locked = isLocked(p);
  const signers = p.parties.filter((x) => def.party_roles.find((r) => r.key === x.role)?.signature_required || x.present);
  const req = requiredSigners(p);
  const sigOf = (id: string) => p.signatures.find((s) => s.party_id === id && s.purpose === 'protocol');
  const byScale = def.scales.map((s) => ({ s, rows: s.options.map((o) => ({ o, n: p.entries.filter((e) => Object.values(e.values).includes(o.key) && etOf(def, e.type)?.scale === s.key).length })).filter((r) => r.n) })).filter((x) => x.rows.length);
  const legalKeys = def.pdf_sections.filter((s) => s.on && (s.legal_text || s.declaration)).map((s) => (s.legal_text || s.declaration)!);

  const sign = async (partyId: string, png: string) => {
    const party = p.parties.find((x) => x.id === partyId)!;
    patchP(p.id, (c) => ({ signatures: [...c.signatures.filter((s) => !(s.party_id === partyId && s.purpose === 'protocol')), { id: uid(), party_id: partyId, role: party.role, purpose: 'protocol', data: png, signed_at: new Date().toISOString(), method: 'device', user_agent: navigator.userAgent.slice(0, 160) }], log: logP(c, 'signed', party.name) }));
    setSigning(null);
    const cur = getP(p.id)!;
    if (requiredSigners(cur).every((x) => cur.signatures.some((s) => s.party_id === x.id && s.purpose === 'protocol'))) await lock();
  };
  const lock = async () => {
    const cur = getP(p.id)!;
    const sha = await contentHash(cur);
    patchP(p.id, (c) => ({ locked_at: new Date().toISOString(), content_sha: sha, status: 'signed', log: logP(c, 'locked', sha) }));
    // a re-inspection closes (or reopens) the original entries it looked at
    if (cur.parent_id) {
      const results = cur.entries.filter((e) => e.root_id && e.reinspection && e.reinspection !== 'unset');
      const touched = new Set<string>();
      (store.all('ho_protocols') as unknown as Protocol[]).forEach((proto) => {
        const hits = results.filter((r) => proto.entries.some((e) => e.id === r.root_id));
        if (!hits.length) return;
        patchP(proto.id, (c) => ({ entries: c.entries.map((e) => {
          const r = hits.find((h) => h.root_id === e.id);
          if (!r) return e;
          const et = etOf(c.snapshot, e.type)!;
          const to = r.reinspection === 'fixed' ? (et.workflow.states.find((s) => s.key === 'verified_closed') ?? et.workflow.states.find((s) => s.is_final))?.key
            : ['not_fixed', 'partial'].includes(r.reinspection!) ? et.workflow.states.find((s) => s.key === 'reopened')?.key : undefined;
          touched.add(e.id);
          return { ...e, reinspection: r.reinspection, status: to ?? e.status, events: [...e.events, { id: uid(), at: new Date().toISOString(), type: 'reinspection' as const, to: r.reinspection, comment: cur.ref_no }] };
        }) }));
      });
      if (touched.size) toast(`עודכנו ${touched.size} רשומות בפרוטוקול המקורי`);
    }
    toast('כל הצדדים חתמו. הפרוטוקול ננעל.');
  };

  return (
    <Stagger>
      <Card className="lg-7 md-12">
        <CardHead title="לפני חתימה" sub={blocks.length ? `${blocks.length} דברים חוסמים חתימה` : 'אין חסמים'} />
        {iss.length === 0 ? <Empty icon={Check} title="הכול מוכן לחתימה" /> : (
          <div className="list inset">{iss.map((i, n) => (
            <button key={n} className="li clickable" style={{ width: '100%', textAlign: 'start' }} onClick={() => i.to && go(i.to.startsWith('entry/') ? `entries` : i.to)} disabled={!i.to}>
              <span className="li-icon" style={{ color: i.level === 'block' ? 'var(--neg)' : 'var(--warn)', background: i.level === 'block' ? 'var(--neg-bg)' : 'var(--warn-bg)' }}><CircleAlert size={17} /></span>
              <span className="li-main"><span className="li-title" style={{ display: 'block', whiteSpace: 'normal' }}>{i.text}</span></span>{i.to && <ChevronLeft size={16} className="muted" />}
            </button>
          ))}</div>
        )}
      </Card>
      <Card className="lg-5 md-12">
        <CardHead title="סיכום" />
        <dl className="kv">
          <dt>אזורים</dt><dd>{p.areas.length}</dd>
          <dt>פריטים שסומנו</dt><dd className="num">{p.items.filter((i) => counts(def, i)).length}/{p.items.length}</dd>
          {def.entry_types.filter((et) => p.entries.some((e) => e.type === et.key)).map((et) => <Fragment key={et.key}><dt>{L(et.plural)}</dt><dd>{p.entries.filter((e) => e.type === et.key).length}</dd></Fragment>)}
          <dt>תמונות</dt><dd>{p.attachments.filter((a) => a.kind === 'photo').length}</dd>
        </dl>
        {byScale.map(({ s, rows }) => <div key={s.key} className="ho-typecounts" style={{ marginTop: 12 }}>{rows.map(({ o, n }) => <span key={o.key} className="ho-tc" style={{ '--c': o.color } as any}><i />{n} {L(o.labels)}</span>)}</div>)}
      </Card>
      {legalKeys.length > 0 && <Card className="lg-12"><CardHead title="נוסחים בדוח" sub="ניתנים לעריכה בתבנית. אינם ייעוץ משפטי." />{legalKeys.map((k) => <p key={k} className="ho-legal" dir="ltr">{L(def.legal_texts[k], 'en')}</p>)}</Card>}
      <Card className="lg-12">
        <CardHead title="חתימות" sub={locked ? `נחתם ונעל ${fmtDateTime(p.locked_at!)}` : `${req.length} חתימות חובה. אחרי כולן הפרוטוקול ננעל.`}>
          <Link className="btn btn-ghost btn-sm" to={`/report/protocol/${p.id}`}><Printer size={15} />תצוגת הדוח</Link>
        </CardHead>
        {signers.length === 0 && <Empty icon={Users} title="אין צדדים" text="מוסיפים צדדים במסך הצדדים." action={<button className="btn btn-soft" onClick={() => go('parties')}>לצדדים</button>} />}
        <div className="ho-sigs">{signers.map((x) => {
          const s = sigOf(x.id); const role = def.party_roles.find((r) => r.key === x.role);
          return (
            <div key={x.id} className="ho-sigcard">
              <div className="spread"><div><b>{x.name || '—'}</b><div className="meta">{L(role?.labels)}{role?.signature_required ? ' · חובה' : ''}</div></div>{s && <Badge kind="pos">נחתם</Badge>}</div>
              {s ? <><img src={s.data} alt={`חתימה של ${x.name}`} className="ho-sig-img" /><div className="meta">{fmtDateTime(s.signed_at)} · על המכשיר</div></>
                : signing === x.id ? <SignaturePad name={x.name} onCancel={() => setSigning(null)} onDone={(png) => void sign(x.id, png)} />
                : <button className="btn btn-primary btn-sm" disabled={blocks.length > 0 || locked} onClick={() => setSigning(x.id)}><PenLine size={15} />חתימה</button>}
            </div>
          );
        })}</div>
        {blocks.length > 0 && !locked && <p className="meta" style={{ marginTop: 10 }}>החתימה נפתחת אחרי שכל החסמים למעלה נפתרו.</p>}
      </Card>
    </Stagger>
  );
}

function Addenda({ p }: { p: Protocol }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [id] = useState(uid);
  const win = p.snapshot.settings.comment_window_days;
  const add = () => { patchP(p.id, (c) => ({ addenda: [...c.addenda, { id, at: new Date().toISOString(), author: '', text: text.trim() }], log: logP(c, 'addendum') })); setText(''); setOpen(false); };
  return <>
    <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}><MessageSquarePlus size={15} />תוספת / הערה מאוחרת{p.addenda.length ? ` (${p.addenda.length})` : ''}</button>
    <Sheet open={open} onClose={() => setOpen(false)} title="תוספת לפרוטוקול" footer={<div className="sheet-foot"><span className="grow" /><button className="btn btn-ghost" onClick={() => setOpen(false)}>ביטול</button><button className="btn btn-primary" disabled={!text.trim()} onClick={add}>הוספה</button></div>}>
      <div className="sheet-body">
        <p className="meta" style={{ marginBottom: 10 }}>הפרוטוקול נעול. הערה מאוחרת נשמרת עם תאריך ומצורפת כנספח לגרסה הבאה של הדוח.{win ? ` חלון ההערות בתבנית: ${win} ימים.` : ''}</p>
        {p.addenda.map((a) => <div key={a.id} className="ho-addendum"><span className="meta">{fmtDateTime(a.at)}</span><p dir="auto">{a.text}</p></div>)}
        <textarea className="textarea" dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder="מה התגלה, איפה, ומי מדווח" />
        <AttachmentStrip p={p} owner="addendum" ownerId={id} />
      </div>
    </Sheet>
  </>;
}
