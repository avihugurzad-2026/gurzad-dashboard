/* Template builder (basic forms). Edits go to a draft; "publish" makes a new immutable version.
   Protocols already created keep their own snapshot, so publishing never changes them. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, Copy, Plus, Rocket, Trash2, Undo2, Archive } from 'lucide-react';
import { store, useCollection } from '../../../data/store';
import { uid } from '../../../lib/format';
import { Badge, Card, CardHead, Empty, PageHead, PillTabs, Stagger, Toggle } from '../../../ui/kit';
import { Sheet, useToast } from '../../../ui/overlay';
import { BUILTIN, L, cloneDef, templateList, type AreaTpl, type Def, type EntryType, type Field, type FieldType, type Opt, type TemplateRec } from './engine';
import { iconOf } from './icons';
import './handover.css';

const TONE = 'var(--tone-invest)';
const recsOf = () => store.all('ho_templates') as unknown as TemplateRec[];

export function TemplatesPage() {
  const { key } = useParams();
  return key ? <TemplateEditor tkey={key} /> : <TemplateList />;
}

function TemplateList() {
  const recs = useCollection('ho_templates') as unknown as TemplateRec[];
  const list = useMemo(() => templateList(recs), [recs]);
  const archived = recs.filter((r) => r.archived);
  const nav = useNavigate();
  const toast = useToast();
  const dup = (def: Def) => {
    const name = prompt('שם הסוג החדש', `${L(def.labels)} (עותק)`);
    if (!name) return;
    const d = cloneDef(def);
    d.key = 'type_' + uid().slice(0, 6); d.labels = { he: name, en: name }; d.version = 1;
    store.add('ho_templates', { key: d.key, labels: d.labels, versions: [{ no: 1, published_at: new Date().toISOString(), def: d }], draft: null } as any);
    toast('נוצר סוג פרוטוקול חדש'); nav(`/invest/handover/templates/${d.key}`);
  };
  return (
    <div className="ho">
      <Link to="/invest" className="card-link" style={{ marginTop: 12 }}><ArrowRight size={15} />הנכסים</Link>
      <PageHead tag="פרוטוקולי מסירה" tone={TONE} title="תבניות" sub="כל סוג פרוטוקול הוא תבנית: אזורים, פריטים, סוגי רשומות, שדות, זרימות ודוח. שינוי לא משפיע על פרוטוקולים קיימים." />
      <Stagger>
        {list.map((t) => { const I = iconOf(t.def.icon); return (
          <Card key={t.key} className="lg-6 md-12">
            <div className="spread">
              <Link to={`/invest/handover/templates/${t.key}`} className="row" style={{ gap: 12, color: 'inherit' }}>
                <span className="li-icon" style={{ color: t.def.theme.primary }}><I size={18} /></span>
                <span><b>{L(t.labels)}</b><div className="meta">גרסה {t.def.version}{t.rec?.draft ? ' · יש טיוטה' : ''}{t.builtin ? ' · ברירת מחדל' : ''}</div></span>
              </Link>
              <span className="row" style={{ gap: 6 }}>
                <button className="icon-btn" style={{ width: 38, height: 38 }} aria-label="שכפול לסוג חדש" onClick={() => dup(t.def)}><Copy size={16} /></button>
                <Link className="icon-btn" style={{ width: 38, height: 38 }} aria-label="עריכה" to={`/invest/handover/templates/${t.key}`}><ChevronLeft size={16} /></Link>
              </span>
            </div>
            <div className="chips" style={{ marginTop: 12 }}><Badge>{t.def.areas.length} אזורים</Badge><Badge>{t.def.entry_types.filter((e) => e.enabled !== false).length} סוגי רשומות</Badge><Badge>{t.def.protocol_fields.length} שדות</Badge><Badge>{t.def.pdf_sections.filter((s) => s.on).length} מקטעי דוח</Badge></div>
          </Card>); })}
        {archived.length > 0 && <Card className="lg-12 soft"><CardHead title="בארכיון" />{archived.map((r) => <div key={r.id} className="spread" style={{ padding: '6px 0' }}><span>{L(r.labels)}</span><button className="btn btn-ghost btn-sm" onClick={() => store.update('ho_templates', r.id, { archived: false })}>שחזור</button></div>)}</Card>}
      </Stagger>
    </div>
  );
}

const TABS = [
  { value: 'areas', label: 'אזורים ופריטים' }, { value: 'types', label: 'סוגי רשומות' }, { value: 'fields', label: 'שדות פרוטוקול' },
  { value: 'scales', label: 'תוצאות וסולמות' }, { value: 'roles', label: 'צדדים' }, { value: 'pdf', label: 'דוח PDF' }, { value: 'general', label: 'כללי' },
] as const;
type Tab = (typeof TABS)[number]['value'];

function TemplateEditor({ tkey }: { tkey: string }) {
  const recs = useCollection('ho_templates') as unknown as TemplateRec[];
  const t = templateList(recs).find((x) => x.key === tkey);
  const rec = recs.find((r) => r.key === tkey);
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('areas');
  const [d, setD] = useState<Def | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { if (t && !d) setD(cloneDef(rec?.draft ?? t.def)); }, [t, rec, d]);
  if (!t || !d) return <><PageHead title="התבנית לא נמצאה" /><Link className="btn btn-soft" to="/invest/handover/templates">חזרה</Link></>;
  const dirty = !!rec?.draft;
  const change = (fn: (x: Def) => void) => {
    const next = cloneDef(d); fn(next); setD(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = recsOf().find((x) => x.key === tkey);
      if (r) store.update('ho_templates', r.id, { draft: next });
      else store.add('ho_templates', { key: tkey, labels: next.labels, versions: [], draft: next } as any);
    }, 500);
  };
  const publish = () => {
    clearTimeout(timer.current);
    const r = recsOf().find((x) => x.key === tkey);
    const prev = r?.versions ?? [];
    const base = prev.length ? prev[prev.length - 1].def.version : t.builtin ? 1 : 0;
    const def = { ...cloneDef(d), version: base + 1 };
    const versions = [...(prev.length || !t.builtin ? prev : [{ no: 1, published_at: '', def: BUILTIN[tkey]() }]), { no: def.version, published_at: new Date().toISOString(), def }];
    if (r) store.update('ho_templates', r.id, { versions, draft: null, labels: def.labels });
    else store.add('ho_templates', { key: tkey, labels: def.labels, versions, draft: null } as any);
    setD(def); toast(`פורסמה גרסה ${def.version}. פרוטוקולים חדשים ייצאו ממנה.`);
  };
  const discard = () => { if (!rec || !confirm('לבטל את כל השינויים שלא פורסמו?')) return; store.update('ho_templates', rec.id, { draft: null }); setD(cloneDef(t.def)); };
  const archive = () => {
    if (!confirm(`להעביר את ״${L(d.labels)}״ לארכיון? פרוטוקולים קיימים לא ייפגעו.`)) return;
    if (rec) store.update('ho_templates', rec.id, { archived: true }); else store.add('ho_templates', { key: tkey, labels: d.labels, versions: [], archived: true } as any);
    nav('/invest/handover/templates');
  };
  return (
    <div className="ho">
      <Link to="/invest/handover/templates" className="card-link" style={{ marginTop: 12 }}><ArrowRight size={15} />כל התבניות</Link>
      <PageHead tag={`גרסה ${t.def.version}${dirty ? ' · טיוטה לא מפורסמת' : ''}`} tone={TONE} title={L(d.labels)}>
        {dirty && <button className="btn btn-ghost" onClick={discard}><Undo2 size={15} />ביטול טיוטה</button>}
        <button className="btn btn-primary" onClick={publish} disabled={!dirty}><Rocket size={15} />פרסום גרסה {t.def.version + 1}</button>
      </PageHead>
      <div className="subnav"><PillTabs id="tpl" items={TABS.map((x) => ({ ...x }))} value={tab} onChange={setTab} /></div>
      {tab === 'areas' && <AreasTab d={d} change={change} />}
      {tab === 'types' && <TypesTab d={d} change={change} />}
      {tab === 'fields' && <Stagger><Card className="lg-12"><CardHead title="שדות ברמת הפרוטוקול" sub="מופיעים במסך הפרטים ובדוח." /><FieldList fields={d.protocol_fields} onChange={(f) => change((x) => { x.protocol_fields = f; })} /></Card></Stagger>}
      {tab === 'scales' && <ScalesTab d={d} change={change} />}
      {tab === 'roles' && <RolesTab d={d} change={change} />}
      {tab === 'pdf' && <PdfTab d={d} change={change} />}
      {tab === 'general' && <GeneralTab d={d} change={change} onArchive={archive} />}
    </div>
  );
}
type TabProps = { d: Def; change: (fn: (x: Def) => void) => void };

/* ---------- small building blocks ---------- */
function LabelsInput({ labels, onChange, placeholder }: { labels: Record<string, string>; onChange: (l: Record<string, string>) => void; placeholder?: string }) {
  return <div className="ho-labels"><input className="input" dir="auto" value={labels.he ?? ''} placeholder={placeholder ?? 'בממשק'} onChange={(e) => onChange({ ...labels, he: e.target.value })} aria-label="שם בעברית" />
    <input className="input" dir="ltr" value={labels.en ?? ''} placeholder="In report (English)" onChange={(e) => onChange({ ...labels, en: e.target.value })} aria-label="שם באנגלית" /></div>;
}
const move = <T,>(arr: T[], i: number, d: number) => { const a = [...arr]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; };
function RowTools({ onUp, onDown, onDel }: { onUp?: () => void; onDown?: () => void; onDel?: () => void }) {
  return <span className="row" style={{ gap: 2 }}>{onUp && <button className="icon-btn bare" aria-label="למעלה" onClick={onUp}><ArrowUp size={15} /></button>}{onDown && <button className="icon-btn bare" aria-label="למטה" onClick={onDown}><ArrowDown size={15} /></button>}{onDel && <button className="icon-btn bare" aria-label="מחיקה" onClick={onDel}><Trash2 size={15} /></button>}</span>;
}

/* ---------- areas ---------- */
function AreasTab({ d, change }: TabProps) {
  const [open, setOpen] = useState<string | null>(null);
  const paths: { a: AreaTpl; path: number[] }[] = [];
  const walk = (list: AreaTpl[], path: number[]) => list.forEach((a, i) => { paths.push({ a, path: [...path, i] }); walk(a.children ?? [], [...path, i]); });
  walk(d.areas, []);
  const at = (x: Def, path: number[]) => { let list = x.areas; let node: AreaTpl | undefined; path.forEach((i, n) => { node = list[i]; if (n < path.length - 1) list = node.children ??= []; }); return { node: node!, list, idx: path[path.length - 1] }; };
  const cur = paths.find((x) => x.a.key === open);
  return (
    <Stagger>
      <Card className="flush lg-5 md-12">
        <div className="card-head" style={{ padding: '18px 18px 4px' }}><h2>אזורים</h2><button className="btn btn-soft btn-sm" onClick={() => change((x) => { const k = 'area_' + uid().slice(0, 5); x.areas.push({ key: k, labels: { he: 'אזור חדש', en: 'New area' }, checklist_items: [], checklist_blocks: [], children: [] }); setOpen(k); })}><Plus size={14} />אזור</button></div>
        <div className="list">{paths.map(({ a, path }) => { const I = iconOf(a.icon); return (
          <button key={a.key} className="li clickable" aria-pressed={open === a.key} style={{ width: '100%', textAlign: 'start', paddingInlineStart: 14 + (path.length - 1) * 20, background: open === a.key ? 'var(--surface-3)' : undefined }} onClick={() => setOpen(a.key)}>
            <span className="li-icon"><I size={16} /></span><span className="li-main"><span className="li-title" style={{ display: 'block' }}>{L(a.labels)}</span><span className="li-meta">{a.checklist_items.length} פריטים{a.checklist_blocks?.length ? ` + ${a.checklist_blocks.length} בלוקים` : ''}{a.is_repeatable ? ' · חוזר' : ''}</span></span>
          </button>); })}</div>
      </Card>
      <Card className="lg-7 md-12">
        {!cur ? <Empty icon={ChevronLeft} title="בוחרים אזור" text="ואפשר לערוך שם, פריטים, בלוקים משותפים, תתי־אזורים וכללי תמונה." /> : (() => {
          const { a, path } = cur;
          const upd = (fn: (n: AreaTpl, list: AreaTpl[], idx: number) => void) => change((x) => { const r = at(x, path); fn(r.node, r.list, r.idx); });
          return <>
            <CardHead title={L(a.labels)}><RowTools onUp={() => upd((_n, list, i) => { const m = move(list, i, -1); list.splice(0, list.length, ...m); })} onDown={() => upd((_n, list, i) => { const m = move(list, i, 1); list.splice(0, list.length, ...m); })} onDel={() => { if (confirm('למחוק את האזור מהתבנית?')) { upd((_n, list, i) => { list.splice(i, 1); }); setOpen(null); } }} /></CardHead>
            <LabelsInput labels={a.labels} onChange={(l) => upd((n) => { n.labels = l; })} />
            <div className="ho-toggles">
              <label className="switch"><span>תמונה רחבה חובה</span><Toggle checked={!!a.attachments?.wide_photo_required} onChange={(v) => upd((n) => { n.attachments = { ...(n.attachments ?? {}), wide_photo_required: v }; })} label="תמונה רחבה חובה" /></label>
              <label className="switch"><span>ניתן לחזור (×n)</span><Toggle checked={!!a.is_repeatable} onChange={(v) => upd((n) => { n.is_repeatable = v; })} label="ניתן לחזור" /></label>
            </div>
            <div className="label" style={{ margin: '14px 0 6px' }}>בלוקים משותפים</div>
            <div className="chips">{d.checklist_blocks.map((b) => { const on = a.checklist_blocks?.includes(b.key); return <button key={b.key} className="chip" aria-pressed={on} onClick={() => upd((n) => { n.checklist_blocks = on ? (n.checklist_blocks ?? []).filter((k) => k !== b.key) : [...(n.checklist_blocks ?? []), b.key]; })}>{L(b.labels)} · {b.items.length}</button>; })}
              {!d.checklist_blocks.length && <span className="meta">אין בלוקים בתבנית הזו</span>}</div>
            <div className="label" style={{ margin: '14px 0 6px' }}>פריטי בדיקה</div>
            <ItemsEditor items={a.checklist_items} onChange={(items) => upd((n) => { n.checklist_items = items; })} />
            <div className="label" style={{ margin: '14px 0 6px' }}>סוגי רשומות מומלצים לאזור</div>
            <div className="chips">{d.entry_types.filter((e) => e.enabled !== false && e.scope.includes('area')).map((e) => { const on = a.suggested_entry_types?.includes(e.key); return <button key={e.key} className="chip" aria-pressed={on} onClick={() => upd((n) => { n.suggested_entry_types = on ? (n.suggested_entry_types ?? []).filter((k) => k !== e.key) : [...(n.suggested_entry_types ?? []), e.key]; })}>{L(e.labels)}</button>; })}</div>
            <button className="btn btn-soft btn-sm" style={{ marginTop: 14 }} onClick={() => upd((n) => { (n.children ??= []).push({ key: 'area_' + uid().slice(0, 5), labels: { he: 'תת־אזור', en: 'Sub-area' }, checklist_items: [], checklist_blocks: [], children: [] }); })}><Plus size={14} />תת־אזור</button>
          </>;
        })()}
      </Card>
      {d.checklist_blocks.length > 0 && <Card className="lg-12"><CardHead title="בלוקים משותפים" sub="מוגדרים פעם אחת ונפרשים לפריטים בכל אזור שמשתמש בהם." />
        {d.checklist_blocks.map((b, bi) => <details key={b.key} className="ho-block"><summary>{L(b.labels)} · {b.items.length}</summary><ItemsEditor items={b.items} onChange={(items) => change((x) => { x.checklist_blocks[bi].items = items; })} /></details>)}</Card>}
    </Stagger>
  );
}
function ItemsEditor({ items, onChange }: { items: { key: string; labels: Record<string, string>; sort?: number }[]; onChange: (i: any[]) => void }) {
  const [he, setHe] = useState('');
  return <div className="ho-items-ed">
    {items.map((it, i) => <div key={it.key} className="ho-item-ed"><LabelsInput labels={it.labels} onChange={(l) => onChange(items.map((x, j) => (j === i ? { ...x, labels: l } : x)))} /><RowTools onUp={() => onChange(move(items, i, -1))} onDown={() => onChange(move(items, i, 1))} onDel={() => onChange(items.filter((_, j) => j !== i))} /></div>)}
    <div className="row" style={{ gap: 8 }}><input className="input" dir="auto" placeholder="פריט חדש" value={he} onChange={(e) => setHe(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && he.trim()) { onChange([...items, { key: 'item_' + uid().slice(0, 5), labels: { he: he.trim(), en: he.trim() }, sort: items.length }]); setHe(''); } }} />
      <button className="btn btn-soft btn-sm" disabled={!he.trim()} onClick={() => { onChange([...items, { key: 'item_' + uid().slice(0, 5), labels: { he: he.trim(), en: he.trim() }, sort: items.length }]); setHe(''); }}><Plus size={14} /></button></div>
  </div>;
}

/* ---------- entry types ---------- */
function TypesTab({ d, change }: TabProps) {
  const [edit, setEdit] = useState<string | null>(null);
  const et = d.entry_types.find((e) => e.key === edit);
  const upd = (fn: (e: EntryType) => void) => change((x) => { const e = x.entry_types.find((y) => y.key === edit); if (e) fn(e); });
  return (
    <Stagger>
      <Card className="flush lg-12">
        <div className="card-head" style={{ padding: '18px 18px 4px' }}><div><h2>סוגי רשומות</h2><div className="sub">ליקוי, בקשה, חוסר, להשלמה… וכל סוג חדש. סוג חדש מופיע מיד בסיור ובדוח.</div></div>
          <button className="btn btn-soft btn-sm" onClick={() => change((x) => { const k = 'type_' + uid().slice(0, 5); x.entry_types.push({ key: k, labels: { he: 'סוג חדש', en: 'New type' }, plural: { he: 'סוג חדש', en: 'New type' }, color: '#1565C0', icon: 'tag', ref_prefix: 'NEW-', scope: ['area', 'protocol'], scale: null, workflow: { states: [{ key: 'open', labels: { he: 'פתוח', en: 'Open' }, color: '#1565C0', is_initial: true }, { key: 'in_progress', labels: { he: 'בטיפול', en: 'In progress' }, color: '#EF6C00' }, { key: 'done', labels: { he: 'בוצע', en: 'Done' }, color: '#2E7D32', is_final: true }], transitions: [{ from: 'open', to: 'in_progress' }, { from: 'in_progress', to: 'done' }, { from: 'open', to: 'done' }] }, behavior: { tracks_followup: true }, fields: [{ key: 'description', type: 'textarea', labels: { he: 'תיאור', en: 'Description' }, required: true, show_in_pdf: true, pdf_column: true }], pdf: { show: true, placement: ['area_card', 'summary_section'], display: 'table' }, attachments: { enabled: true }, enabled: true }); x.pdf_sections.splice(Math.max(0, x.pdf_sections.findIndex((s) => s.key === 'signatures')), 0, { key: 'entry_section', entry_type: k, on: true }); setEdit(k); })}><Plus size={14} />סוג חדש</button></div>
        <div className="list">{d.entry_types.filter((e) => !e.archived).map((e) => { const I = iconOf(e.icon); return (
          <div key={e.key} className="li">
            <span className="li-icon" style={{ color: e.color }}><I size={17} /></span>
            <button className="li-main" style={{ textAlign: 'start' }} onClick={() => setEdit(e.key)}><span className="li-title" style={{ display: 'block' }}>{L(e.labels)} <span className="meta ltr">{e.ref_prefix}001</span></span><span className="li-meta">{e.fields.filter((f) => !f.archived).length} שדות · {e.workflow.states.length} סטטוסים · {e.scope.map((s) => (s === 'area' ? 'באזור' : 'בפרוטוקול')).join(' + ')}</span></button>
            <span className="li-end"><Toggle checked={e.enabled !== false} onChange={(v) => change((x) => { x.entry_types.find((y) => y.key === e.key)!.enabled = v; })} label={`הפעלת ${L(e.labels)}`} /></span>
          </div>); })}</div>
      </Card>
      <Sheet open={!!et} onClose={() => setEdit(null)} title={et ? L(et.labels) : ''} wide>
        {et && <div className="sheet-body ho-typeed">
          <div className="label">שם (יחיד / רבים)</div>
          <LabelsInput labels={et.labels} onChange={(l) => upd((e) => { e.labels = l; })} />
          <LabelsInput labels={et.plural} onChange={(l) => upd((e) => { e.plural = l; })} placeholder="רבים" />
          <div className="form" style={{ marginTop: 12 }}>
            <label className="field"><span>קידומת מספור</span><input className="input" dir="ltr" value={et.ref_prefix} onChange={(ev) => upd((e) => { e.ref_prefix = ev.target.value; })} /></label>
            <label className="field"><span>צבע</span><input className="input" type="color" value={et.color} onChange={(ev) => upd((e) => { e.color = ev.target.value; })} /></label>
            <div className="field full"><span>איפה נוצר</span><div className="chips">{[['area', 'באזור'], ['protocol', 'ברמת הפרוטוקול']].map(([k, l]) => <button key={k} className="chip" aria-pressed={et.scope.includes(k)} onClick={() => upd((e) => { e.scope = e.scope.includes(k) ? e.scope.filter((s) => s !== k) : [...e.scope, k]; })}>{l}</button>)}</div></div>
            <label className="field full"><span>סולם</span><select className="select" value={et.scale ?? ''} onChange={(ev) => upd((e) => { e.scale = ev.target.value || null; })}><option value="">ללא</option>{d.scales.map((s) => <option key={s.key} value={s.key}>{L(s.labels)}</option>)}</select></label>
          </div>
          <div className="ho-toggles">{([['requires_photo', 'תמונה חובה'], ['tracks_followup', 'נכנס למעקב'], ['carry_to_next_protocol', 'עובר לבדיקה הבאה'], ['blocks_signature_if_open', 'חוסם חתימה כשפתוח'], ['in_cover_summary', 'בסיכום בשער הדוח']] as const).map(([k, l]) => (
            <label key={k} className="switch"><span>{l}</span><Toggle checked={!!et.behavior[k]} onChange={(v) => upd((e) => { e.behavior = { ...e.behavior, [k]: v }; })} label={l} /></label>))}</div>
          <div className="label" style={{ margin: '16px 0 6px' }}>שדות</div>
          <FieldList fields={et.fields} onChange={(f) => upd((e) => { e.fields = f; })} />
          <div className="label" style={{ margin: '16px 0 6px' }}>סטטוסים וזרימה</div>
          <Workflow et={et} onChange={(w) => upd((e) => { e.workflow = w; })} />
          <div className="label" style={{ margin: '16px 0 6px' }}>בדוח</div>
          <div className="chips">{[['area_card', 'בכרטיס החדר'], ['summary_section', 'מקטע מרוכז'], ['area_badge', 'תגית בחדר']].map(([k, l]) => { const on = et.pdf?.placement?.includes(k); return <button key={k} className="chip" aria-pressed={on} onClick={() => upd((e) => { const pl = e.pdf?.placement ?? []; e.pdf = { ...e.pdf, placement: on ? pl.filter((x) => x !== k) : [...pl, k] }; })}>{l}</button>; })}</div>
          <div className="chips" style={{ marginTop: 8 }}>{[['table', 'טבלה'], ['cards', 'כרטיסים'], ['table_with_thumb', 'טבלה עם תמונה'], ['list', 'רשימה']].map(([k, l]) => <button key={k} className="chip" aria-pressed={et.pdf?.display === k} onClick={() => upd((e) => { e.pdf = { ...e.pdf, display: k }; })}>{l}</button>)}</div>
          <button className="btn btn-danger btn-sm" style={{ marginTop: 18 }} onClick={() => { if (confirm('להעביר לארכיון? רשומות קיימות נשמרות.')) { upd((e) => { e.archived = true; e.enabled = false; }); setEdit(null); } }}><Archive size={14} />ארכיון</button>
        </div>}
      </Sheet>
    </Stagger>
  );
}
const FTYPES: [FieldType, string][] = [['text', 'טקסט'], ['textarea', 'טקסט ארוך'], ['number', 'מספר'], ['currency', 'סכום'], ['select', 'בחירה'], ['multi_select', 'בחירה מרובה'], ['date', 'תאריך'], ['datetime', 'תאריך ושעה'], ['checkbox', 'תיבת סימון'], ['photo', 'תמונה'], ['file', 'קובץ'], ['signature', 'חתימה'], ['party', 'צד / אחראי'], ['scale', 'סולם'], ['location', 'מיקום'], ['computed', 'מחושב']];
function FieldList({ fields, onChange }: { fields: Field[]; onChange: (f: Field[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Field>) => onChange(fields.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return <div className="ho-fields-ed">
    {fields.map((f, i) => f.archived ? null : (
      <div key={f.key} className="ho-field-ed">
        <div className="spread"><button className="grow" style={{ textAlign: 'start' }} onClick={() => setOpen(open === f.key ? null : f.key)}><b>{L(f.labels)}</b> <span className="meta">{FTYPES.find((x) => x[0] === f.type)?.[1]}{f.required ? ' · חובה' : ''}{f.pdf_column ? ' · עמודה בדוח' : ''}</span></button>
          <RowTools onUp={() => onChange(move(fields, i, -1))} onDown={() => onChange(move(fields, i, 1))} onDel={() => set(i, { archived: true })} /></div>
        {open === f.key && <div className="ho-field-more">
          <LabelsInput labels={f.labels} onChange={(l) => set(i, { labels: l })} />
          <select className="select" value={f.type} onChange={(e) => set(i, { type: e.target.value as FieldType })}>{FTYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {(f.type === 'select' || f.type === 'multi_select' || f.type === 'party') && <OptionsEditor opts={f.options ?? []} onChange={(o) => set(i, { options: o })} />}
          <div className="ho-toggles">{([['required', 'חובה'], ['show_in_pdf', 'מופיע בדוח'], ['pdf_column', 'עמודה בטבלת הדוח']] as const).map(([k, l]) => <label key={k} className="switch"><span>{l}</span><Toggle checked={k === 'show_in_pdf' ? f.show_in_pdf !== false : !!f[k]} onChange={(v) => set(i, { [k]: v })} label={l} /></label>)}</div>
          <input className="input" dir="auto" placeholder="טקסט עזרה" value={f.help_text_he ?? ''} onChange={(e) => set(i, { help_text_he: e.target.value })} />
        </div>}
      </div>
    ))}
    <button className="chip" onClick={() => { const k = 'f_' + uid().slice(0, 5); onChange([...fields, { key: k, type: 'text', labels: { he: 'שדה חדש', en: 'New field' }, show_in_pdf: true }]); setOpen(k); }}><Plus size={14} />שדה</button>
  </div>;
}
function OptionsEditor({ opts, onChange }: { opts: Opt[]; onChange: (o: Opt[]) => void }) {
  const [v, setV] = useState('');
  return <div className="ho-opts">
    {opts.map((o, i) => <div key={o.key} className="ho-item-ed">{o.color !== undefined && <input type="color" className="ho-colorin" value={o.color} onChange={(e) => onChange(opts.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} aria-label="צבע" />}<LabelsInput labels={o.labels} onChange={(l) => onChange(opts.map((x, j) => (j === i ? { ...x, labels: l } : x)))} /><RowTools onDel={() => onChange(opts.filter((_, j) => j !== i))} /></div>)}
    <div className="row" style={{ gap: 8 }}><input className="input" dir="auto" placeholder="אפשרות חדשה" value={v} onChange={(e) => setV(e.target.value)} /><button className="btn btn-soft btn-sm" disabled={!v.trim()} onClick={() => { onChange([...opts, { key: 'o_' + uid().slice(0, 5), labels: { he: v.trim(), en: v.trim() } }]); setV(''); }}><Plus size={14} /></button></div>
  </div>;
}
function Workflow({ et, onChange }: { et: EntryType; onChange: (w: EntryType['workflow']) => void }) {
  const w = et.workflow;
  const has = (a: string, b: string) => w.transitions.some((t) => t.from === a && t.to === b);
  const toggle = (a: string, b: string) => onChange({ ...w, transitions: has(a, b) ? w.transitions.filter((t) => !(t.from === a && t.to === b)) : [...w.transitions, { from: a, to: b }] });
  return <div className="ho-flow-ed">
    {w.states.map((s, i) => (
      <div key={s.key} className="ho-state">
        <div className="ho-item-ed"><input type="color" className="ho-colorin" value={s.color} onChange={(e) => onChange({ ...w, states: w.states.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} aria-label="צבע" />
          <LabelsInput labels={s.labels} onChange={(l) => onChange({ ...w, states: w.states.map((x, j) => (j === i ? { ...x, labels: l } : x)) })} />
          <button className="chip" aria-pressed={!!s.is_final} onClick={() => onChange({ ...w, states: w.states.map((x, j) => (j === i ? { ...x, is_final: !x.is_final } : x)) })}>סופי</button>
          <RowTools onDel={w.states.length > 1 ? () => onChange({ states: w.states.filter((_, j) => j !== i), transitions: w.transitions.filter((t) => t.from !== s.key && t.to !== s.key) }) : undefined} /></div>
        <div className="chips ho-trans-ed"><span className="meta">מכאן אפשר לעבור ל:</span>{w.states.filter((x) => x.key !== s.key).map((x) => <button key={x.key} className="chip" aria-pressed={has(s.key, x.key)} onClick={() => toggle(s.key, x.key)}>{L(x.labels)}</button>)}</div>
      </div>
    ))}
    <button className="chip" onClick={() => onChange({ ...w, states: [...w.states, { key: 's_' + uid().slice(0, 5), labels: { he: 'סטטוס חדש', en: 'New status' }, color: '#607D8B' }] })}><Plus size={14} />סטטוס</button>
  </div>;
}

/* ---------- scales & result sets ---------- */
function ScalesTab({ d, change }: TabProps) {
  return <Stagger>
    {d.result_sets.map((rs, i) => <Card key={rs.key} className="lg-6 md-12"><CardHead title={L(rs.labels)} sub={rs.key === d.checklist_result_set ? 'סט התוצאות של הפריטים בתבנית הזו' : 'סט תוצאות'}>{rs.key !== d.checklist_result_set && <button className="btn btn-ghost btn-sm" onClick={() => change((x) => { x.checklist_result_set = rs.key; })}>לשימוש</button>}</CardHead>
      {rs.options.map((o, j) => <div key={o.key} className="ho-item-ed"><input type="color" className="ho-colorin" value={o.color ?? '#999999'} onChange={(e) => change((x) => { x.result_sets[i].options[j].color = e.target.value; })} aria-label="צבע" /><LabelsInput labels={o.labels} onChange={(l) => change((x) => { x.result_sets[i].options[j].labels = l; })} />
        <select className="select" style={{ maxWidth: 150 }} value={o.creates_entry_type ?? ''} onChange={(e) => change((x) => { x.result_sets[i].options[j].creates_entry_type = e.target.value || undefined; })} aria-label="פותח רשומה"><option value="">לא פותח רשומה</option>{d.entry_types.filter((e) => e.enabled !== false).map((e) => <option key={e.key} value={e.key}>פותח {L(e.labels)}</option>)}</select></div>)}
    </Card>)}
    {d.scales.map((sc, i) => <Card key={sc.key} className="lg-6 md-12"><CardHead title={L(sc.labels)} sub="סולם" />
      {sc.options.map((o, j) => <div key={o.key} className="ho-item-ed"><input type="color" className="ho-colorin" value={o.color ?? '#999999'} onChange={(e) => change((x) => { x.scales[i].options[j].color = e.target.value; })} aria-label="צבע" /><LabelsInput labels={o.labels} onChange={(l) => change((x) => { x.scales[i].options[j].labels = l; })} />
        <input className="input num" style={{ maxWidth: 90 }} type="number" dir="ltr" placeholder="ימים" aria-label="ימי יעד" value={o.default_days ?? ''} onChange={(e) => change((x) => { x.scales[i].options[j].default_days = e.target.value === '' ? undefined : Number(e.target.value); })} /></div>)}
    </Card>)}
  </Stagger>;
}
function RolesTab({ d, change }: TabProps) {
  return <Stagger><Card className="lg-12"><CardHead title="תפקידי צדדים וחתימות" sub="מי חותם, ומי יכול להופיע יותר מפעם אחת." />
    {d.party_roles.map((r, i) => <div key={r.key} className="ho-item-ed"><LabelsInput labels={r.labels} onChange={(l) => change((x) => { x.party_roles[i].labels = l; })} />
      <button className="chip" aria-pressed={!!r.signature_required} onClick={() => change((x) => { x.party_roles[i].signature_required = !r.signature_required; })}>חותם</button>
      <button className="chip" aria-pressed={!!r.multiple} onClick={() => change((x) => { x.party_roles[i].multiple = !r.multiple; })}>כמה</button>
      <RowTools onDel={() => change((x) => { x.party_roles.splice(i, 1); })} /></div>)}
    <button className="chip" onClick={() => change((x) => { x.party_roles.push({ key: 'role_' + uid().slice(0, 5), labels: { he: 'תפקיד חדש', en: 'New role' } }); })}><Plus size={14} />תפקיד</button>
  </Card></Stagger>;
}
const SECTION_NAMES: Record<string, string> = { cover: 'שער', contents_legend: 'תוכן ומקרא', protocol_fields: 'פרטים', parties: 'צדדים', entry_summary: 'סיכום רשומות', areas: 'חדר אחר חדר', entry_section: 'מקטע', not_inspected: 'לא נבדק', legal_block: 'נוסח משפטי', notes_reservations: 'הערות והסתייגויות', signatures: 'חתימות', reinspection_appendix: 'נספח בדיקה חוזרת', photo_appendix: 'נספח תמונות', merged_documents: 'מסמכים', habitability_safety: 'ראוי למגורים ובטיחות', document_block: 'נספח מסמך', addenda: 'תוספות' };
function PdfTab({ d, change }: TabProps) {
  const [add, setAdd] = useState('');
  return <Stagger><Card className="lg-12"><CardHead title="מקטעי הדוח" sub="סדר והצגה. כל מקטע נבנה מהנתונים. אפשר לשנות גם לכל פרוטוקול בנפרד." />
    <div className="list inset">{d.pdf_sections.map((s, i) => (
      <div key={i} className="li"><span className="li-main"><span className="li-title" style={{ display: 'block' }}>{i + 1}. {SECTION_NAMES[s.key] ?? s.key}{s.entry_type ? ` · ${L(d.entry_types.find((e) => e.key === s.entry_type)?.plural)}` : ''}</span>{s.title_en && <span className="li-meta ltr">{s.title_en}</span>}</span>
        <span className="li-end"><RowTools onUp={() => change((x) => { x.pdf_sections = move(x.pdf_sections, i, -1); })} onDown={() => change((x) => { x.pdf_sections = move(x.pdf_sections, i, 1); })} onDel={s.key === 'entry_section' ? () => change((x) => { x.pdf_sections.splice(i, 1); }) : undefined} /><Toggle checked={s.on} onChange={(v) => change((x) => { x.pdf_sections[i].on = v; })} label="הצגה" /></span></div>
    ))}</div>
    <div className="row" style={{ gap: 8, marginTop: 12 }}><select className="select" value={add} onChange={(e) => setAdd(e.target.value)}><option value="">מקטע לסוג רשומה…</option>{d.entry_types.filter((e) => e.enabled !== false).map((e) => <option key={e.key} value={e.key}>{L(e.plural)}</option>)}</select>
      <button className="btn btn-soft" disabled={!add} onClick={() => { change((x) => { x.pdf_sections.splice(Math.max(0, x.pdf_sections.findIndex((s) => s.key === 'signatures')), 0, { key: 'entry_section', entry_type: add, on: true }); }); setAdd(''); }}><Plus size={14} />הוספה</button></div>
  </Card>
  <Card className="lg-12"><CardHead title="נוסחים משפטיים" sub="ברירות מחדל לתכנון בלבד, לא ייעוץ משפטי. לבדיקת עו״ד." />
    {Object.entries(d.legal_texts).map(([k, v]) => <details key={k} className="ho-block"><summary>{k}</summary><textarea className="textarea ho-md" dir="ltr" value={v.en ?? ''} onChange={(e) => change((x) => { x.legal_texts[k] = { ...x.legal_texts[k], en: e.target.value }; })} /><textarea className="textarea ho-md" dir="rtl" value={v.he ?? ''} onChange={(e) => change((x) => { x.legal_texts[k] = { ...x.legal_texts[k], he: e.target.value }; })} /></details>)}
  </Card></Stagger>;
}
function GeneralTab({ d, change, onArchive }: TabProps & { onArchive: () => void }) {
  return <Stagger><Card className="lg-12"><CardHead title="כללי" />
    <div className="label">שם סוג הפרוטוקול</div><LabelsInput labels={d.labels} onChange={(l) => change((x) => { x.labels = l; })} />
    <div className="label" style={{ marginTop: 12 }}>כותרת הדוח</div><LabelsInput labels={d.report_title} onChange={(l) => change((x) => { x.report_title = l; })} />
    <div className="form" style={{ marginTop: 12 }}>
      <label className="field"><span>צבע ראשי בדוח</span><input className="input" type="color" value={d.theme.primary} onChange={(e) => change((x) => { x.theme.primary = e.target.value; x.theme.cover_from = e.target.value; })} /></label>
      <label className="field"><span>צבע משני</span><input className="input" type="color" value={d.theme.accent} onChange={(e) => change((x) => { x.theme.accent = e.target.value; })} /></label>
      <div className="field"><span>פריסת דוח</span><div className="chips">{[['contractor_snagging', 'קבלן'], ['tenancy_checkin', 'שוכר']].map(([k, l]) => <button key={k} className="chip" aria-pressed={d.pdf_layout === k} onClick={() => change((x) => { x.pdf_layout = k; })}>{l}</button>)}</div></div>
      <div className="field"><span>שפת הדוח</span><div className="chips">{[['en', 'English'], ['he', 'עברית']].map(([k, l]) => <button key={k} className="chip" aria-pressed={d.pdf_locale === k} onClick={() => change((x) => { x.pdf_locale = k; })}>{l}</button>)}</div></div>
      <label className="field"><span>חלון הערות אחרי חתימה (ימים)</span><input className="input num" type="number" dir="ltr" value={d.settings.comment_window_days ?? 0} onChange={(e) => change((x) => { x.settings.comment_window_days = Number(e.target.value); })} /></label>
    </div>
    <button className="btn btn-danger btn-sm" style={{ marginTop: 18 }} onClick={onArchive}><Archive size={14} />ארכיון הסוג</button>
  </Card></Stagger>;
}
