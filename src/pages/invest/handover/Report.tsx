/* The protocol report, built from the protocol's snapshot (pdf_sections), not from fixed code.
   It is a print page: "Save as PDF" in the browser gives a vector A4 PDF with the same layout as the spec's samples.
   Every fixed text comes from the label dictionary in the snapshot, so switching to Hebrew is a locale change. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Printer } from 'lucide-react';
import { propertyFileUrl, useRecord } from '../../../data/store';
import {
  L, T, REINSPECTION, addMonthsIso, areaPath, contentHash, display, etOf, fill, fillLegal, fmtDate, fmtDateTime, isFinal, orderedAreas, photosOf, resultOpt,
  resultSet, stateOf, docVars, findAreaTpl, depth,
  type Attachment, type Def, type Entry, type EntryType, type Protocol, type PdfSection,
} from './engine';
import { Md } from './md';
import { useCollection } from '../../../data/store';
import './report.css';

const mask = (id?: string) => (id ? `•••••${id.replace(/\D/g, '').slice(-4)}` : '—');
const maskCode = (v: string) => (v.length > 2 ? `••••${v.slice(-2)}` : v);

export function ProtocolReport() {
  const { pid } = useParams();
  const rec = useRecord('ho_protocols', pid) as unknown as Protocol | undefined;
  const property = useRecord('properties', rec?.property_id);
  const all = useCollection('ho_protocols') as unknown as Protocol[];
  const [loc, setLoc] = useState<string>('');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [sha, setSha] = useState('');
  const p = rec;
  const locale = loc || p?.pdf_locale || 'en';
  useEffect(() => {
    if (!p) return;
    let live = true;
    const need = p.attachments.filter((a) => a.kind === 'photo' && a.path && !a.url);
    void Promise.all(need.map(async (a) => [a.id, await propertyFileUrl(a.path!)] as const)).then((pairs) => live && setUrls(Object.fromEntries(pairs)));
    void (p.content_sha ? Promise.resolve(p.content_sha) : contentHash(p)).then((h) => live && setSha(h));
    return () => { live = false; };
  }, [p?.id, p?.attachments.length]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = p ? `${p.ref_no} · ${L(p.snapshot.report_title, 'en')}` : 'Report'; }, [p?.ref_no]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return <div className="ho-print-bar"><Link to="/invest" className="btn btn-ghost">חזרה</Link><span>הפרוטוקול לא נמצא</span></div>;
  const def = p.snapshot;
  const children = all.filter((x) => x.parent_id === p.id);
  const print = () => {
    import('./media').then(({ patchP, logP }) => patchP(p.id, (c) => ({ renders: [...c.renders, { at: new Date().toISOString(), locale, sha }].slice(-50), log: logP(c, 'pdf', locale) })));
    setTimeout(() => window.print(), 50);
  };
  return (
    <>
      <div className="ho-print-bar" dir="rtl">
        <Link to={`/invest/${p.property_id}/protocol/${p.id}`} className="btn btn-ghost btn-sm"><ArrowRight size={15} />חזרה</Link>
        <span className="grow" />
        <div className="chips">{['en', 'he'].map((k) => <button key={k} className="chip" aria-pressed={locale === k} onClick={() => setLoc(k)}>{k === 'en' ? 'English' : 'עברית'}</button>)}</div>
        <button className="btn btn-primary btn-sm" onClick={print}><Printer size={15} />שמירה כ־PDF</button>
      </div>
      <p className="ho-print-hint" dir="rtl">ב״שמירה כ־PDF״ בוחרים יעד ״שמירה כ־PDF״, גודל A4, ומסמנים ״גרפיקות רקע״. באייפון: שיתוף ← הדפסה ← הגדלה בשתי אצבעות ← שיתוף ← שמירה בקבצים.</p>
      <Doc p={p} def={def} loc={locale} urls={urls} sha={sha} brand={(property?.name as string) ?? ''} children={children} />
    </>
  );
}

type R = { p: Protocol; def: Def; loc: string; urls: Record<string, string>; sha: string; brand: string; children: Protocol[] };
function Doc(r: R) {
  const { p, def, loc } = r;
  const th = def.theme;
  const vars = { '--primary': th.primary, '--accent': th.accent, '--zebra': th.zebra, '--note-bg': th.note_bg, '--room-bg': th.room_bg, '--cover-bg': `linear-gradient(150deg, ${th.cover_from} 0%, ${th.cover_to} 100%)` } as any;
  const sections = useMemo(() => planSections(p), [p]);
  let n = 0;
  const numbered = sections.map((s) => ({ s, num: s.key === 'cover' ? 0 : ++n }));
  const footer = `${p.ref_no} · Generated ${fmtDateTime(new Date().toISOString(), loc)} · SHA-256 ${r.sha.slice(0, 8)}…${r.sha.slice(-6)}`;
  return (
    <div className="hor" dir={loc === 'he' ? 'rtl' : 'ltr'} lang={loc} style={vars} data-footer={footer}>
      <style>{`@page { @bottom-left { content: "${footer.replace(/"/g, '')}"; font: 6.5pt 'Google Sans', Arial, sans-serif; color: #6b7785; } @bottom-right { content: "${T(def, 'page_x_of_y', loc).replace('{x}', '" counter(page) "').replace('{y}', '" counter(pages) "')}"; font: 700 7.5pt 'Google Sans', Arial, sans-serif; color: ${th.primary}; } @top-left { content: "${(r.brand || L(def.labels, loc)).replace(/"/g, '')} · ${L(def.report_title, loc).replace(/"/g, '')}"; font: 7.5pt 'Google Sans', Arial, sans-serif; color: #5b6776; } @top-right { content: "${p.ref_no}"; font: 7.5pt 'Google Sans', Arial, sans-serif; color: #5b6776; } }`}</style>
      {!p.locked_at && <div className="watermark">{T(def, 'draft', loc).split('—')[0].trim()}</div>}
      {numbered.map(({ s, num }, i) => <Section key={i} r={r} s={s} num={num} toc={numbered} />)}
    </div>
  );
}

/** The configured sections, plus a section of its own for any entry type nobody placed (a type made later appears without code). */
function planSections(p: Protocol): PdfSection[] {
  const def = p.snapshot;
  const on = def.pdf_sections.filter((s) => (p.pdf_overrides?.[s.key + (s.entry_type ?? '')] ?? s.on));
  const placed = new Set<string>();
  on.forEach((s) => { if (s.entry_type) placed.add(s.entry_type); (s.entry_types ?? []).forEach((k) => placed.add(k)); });
  const extra = def.entry_types.filter((et) => et.pdf?.show !== false && et.pdf?.placement?.includes('summary_section') && !placed.has(et.key) && p.entries.some((e) => e.type === et.key));
  const sigAt = on.findIndex((s) => s.key === 'signatures');
  const at = sigAt < 0 ? on.length : sigAt;
  return [...on.slice(0, at), ...extra.map((et) => ({ key: 'entry_section', entry_type: et.key, on: true })), ...on.slice(at)];
}
function title(def: Def, s: PdfSection, loc: string): string {
  if (s.title_en && loc === 'en') return s.title_en;
  const map: Record<string, string> = { contents_legend: 'contents', protocol_fields: 'details', parties: 'parties', entry_summary: 'summary', areas: 'findings', not_inspected: 'not_inspected_title', notes_reservations: 'notes_reservations', signatures: 'signatures', reinspection_appendix: 'reinspection_log', habitability_safety: 'habitability', addenda: 'addenda', photo_appendix: 'photo_appendix', merged_documents: 'documents' };
  if (s.key === 'entry_section') return L(etOf(def, s.entry_type!)?.plural, loc);
  if (s.key === 'legal_block') return loc === 'en' ? 'Statutory Inspection & Warranty Periods (Information)' : 'תקופות בדק ואחריות (מידע)';
  if (s.key === 'document_block') return `${T(def, 'appendix', loc)} — ${L(def.document_blocks.find((d) => d.key === s.block)?.title, loc).split('—')[0].trim()}`;
  return T(def, map[s.key] ?? s.key, loc) || s.title_en || s.key;
}
const Badge = ({ c, children }: { c?: string; children: ReactNode }) => <span className="badge" style={{ background: c ?? '#9E9E9E' }}>{children}</span>;
function SecHead({ num, text, id }: { num: number; text: string; id: string }) { return <div className="sec-h" id={id}><span className="num">{num}</span><h2>{text}</h2></div>; }
function Photos({ r, list, cols = 3, max = 6 }: { r: R; list: Attachment[]; cols?: number; max?: number }) {
  const ph = list.filter((a) => a.kind === 'photo').slice(0, max);
  if (!ph.length) return null;
  return <div className={`grid g${cols}`}>{ph.map((a) => <div key={a.id} className="ph"><img src={a.url || r.urls[a.id]} alt="" /><div className="cap">{[a.seq, a.caption].filter(Boolean).join(' · ')}</div></div>)}</div>;
}
const Table = ({ head, rows, widths }: { head: ReactNode[]; rows: ReactNode[][]; widths?: string[] }) => (
  <table><thead><tr>{head.map((h, i) => <th key={i} style={widths?.[i] ? { width: widths[i] } : undefined}>{h}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
);
const KV = ({ rows }: { rows: [ReactNode, ReactNode][] }) => <table className="kv"><tbody>{rows.map(([a, b], i) => <tr key={i}><td>{a}</td><td>{b}</td></tr>)}</tbody></table>;

function cell(r: R, et: EntryType, e: Entry, col: string): ReactNode {
  const { p, def, loc } = r;
  if (col === 'ref') return <b>{e.ref}</b>;
  if (col === 'area') return areaPath(p, e.area_id, loc) || '—';
  if (col === 'item') return L(p.items.find((i) => i.id === e.item_id)?.labels, loc) || '—';
  if (col === 'status') { const s = stateOf(et, e.status); return <Badge c={s?.color}>{L(s?.labels, loc)}</Badge>; }
  if (col === 'photos') return photosOf(p, 'entry', e.id).map((a) => a.seq).filter(Boolean).join(', ') || '—';
  const f = et.fields.find((x) => x.key === col);
  if (!f) return '';
  const v = e.values[col];
  if (f.type === 'scale') { const o = def.scales.find((s) => s.key === f.scale)?.options.find((x) => x.key === v); return o ? <Badge c={o.color}>{L(o.labels, loc)}</Badge> : '—'; }
  if (f.key === 'identifier' && et.key === 'key_item' && /code/i.test(String(e.values.key_type))) return maskCode(String(v ?? ''));
  if (f.type === 'signature') return v ? <img src={v} alt="" className="sig-mini" /> : '—';
  return display(def, p, f, f.type === 'computed' && !v ? '' : v, loc) || '—';
}
function entryColumns(et: EntryType, summary?: boolean): string[] {
  if (summary && et.pdf?.summary_columns?.length) return et.pdf.summary_columns;
  const cols = et.fields.filter((f) => f.pdf_column && f.show_in_pdf !== false && !f.archived).map((f) => f.key);
  return ['ref', ...cols.slice(0, 6), 'status'];
}
const colTitle = (r: R, et: EntryType, c: string) => (c === 'ref' ? T(r.def, 'ref', r.loc) : c === 'area' ? T(r.def, 'area', r.loc) : c === 'item' ? T(r.def, 'item', r.loc) : c === 'status' ? T(r.def, 'status', r.loc) : c === 'photos' ? T(r.def, 'photos', r.loc) : L(et.fields.find((f) => f.key === c)?.labels, r.loc));

function EntryCard({ r, e }: { r: R; e: Entry }) {
  const { p, def, loc } = r;
  const et = etOf(def, e.type)!;
  const st = stateOf(et, e.status);
  const sevF = et.fields.find((f) => f.type === 'scale');
  const sev = sevF ? def.scales.find((s) => s.key === sevF.scale)?.options.find((o) => o.key === e.values[sevF.key]) : undefined;
  const desc = e.values.description ?? e.values.text ?? '';
  const loc2 = e.values.exact_location ? `${L(p.items.find((i) => i.id === e.item_id)?.labels, loc) || ''}` : '';
  const shown = et.fields.filter((f) => f.show_in_pdf !== false && !f.archived && !['description', 'text', 'exact_location'].includes(f.key) && f.type !== 'scale' && f.type !== 'signature' && f.type !== 'photo' && f.type !== 'file' && e.values[f.key] != null && e.values[f.key] !== '');
  return (
    <div className="defect" style={{ borderInlineStartColor: sev?.color ?? et.color }}>
      <div className="dh"><b>{e.ref} · {loc2 || L(et.labels, loc)}</b><span>{sev && <Badge c={sev.color}>{L(sev.labels, loc)}</Badge>} <Badge c={st?.color}>{L(st?.labels, loc)}</Badge></span></div>
      <div className="dbody">
        <div>
          {desc && <div dir="auto">{desc}{e.values.exact_location ? <span className="muted"> — {e.values.exact_location}</span> : null}</div>}
          <div className="fields">{shown.map((f) => <div key={f.key}><span>{L(f.labels, loc)}</span>{display(def, p, f, e.values[f.key], loc)}</div>)}
            {e.adhoc.filter((a) => a.value).map((a) => <div key={a.key}><span>{a.label}</span>{a.value}</div>)}</div>
        </div>
        <Photos r={r} list={photosOf(p, 'entry', e.id)} cols={et.attachments?.pdf_grid?.columns ?? 3} max={4} />
      </div>
    </div>
  );
}

function Section({ r, s, num, toc }: { r: R; s: PdfSection; num: number; toc: { s: PdfSection; num: number }[] }) {
  const { p, def, loc } = r;
  const id = `s${num}`;
  const head = <SecHead num={num} text={title(def, s, loc)} id={id} />;
  const rs = resultSet(def);
  const typesSummary = (keys: string[]) => keys.map((k) => etOf(def, k)).filter((x): x is EntryType => !!x);

  switch (s.key) {
    case 'cover': {
      const cover = p.attachments.find((a) => a.owner === 'protocol' && a.kind === 'photo' && a.is_cover) ?? p.attachments.find((a) => a.owner === 'area' && a.kind === 'photo');
      const summaryTypes = def.entry_types.filter((et) => et.behavior.in_cover_summary);
      const sevScale = def.scales.find((sc) => summaryTypes.some((t) => t.scale === sc.key));
      const sumEntries = p.entries.filter((e) => summaryTypes.some((t) => t.key === e.type));
      const it = def.inspection_types.find((x) => x.key === p.inspection_type);
      const roleNames = def.party_roles.filter((x) => x.signature_required).map((x) => [L(x.labels, loc), p.parties.filter((y) => y.role === x.key).map((y) => y.name).join(' & ') || '—'] as const);
      const areaFields = (findAreaTpl(def, p.areas[0]?.tpl ?? '')?.area_fields ?? []).filter((f) => f.type === 'scale');
      return (
        <div className="cover">
          <div className="top"><div className="logo"><span className="mk">{(r.brand || 'G').slice(0, 1)}</span><div>{r.brand}<div className="small" style={{ opacity: .8, fontWeight: 400 }}>{L(def.labels, loc)}</div></div></div>
            <div className="doc-type">{T(def, 'document_ref', loc)} {p.ref_no}<br />{L(it?.labels, loc)} · {T(def, 'version', loc)} {p.renders.length + 1}</div></div>
          {!p.locked_at && <div className="sample">{T(def, 'draft', loc)}</div>}
          <div className="title"><div className="kicker">{L(def.report_kicker, loc)}</div><h1>{L(def.report_title, loc)}</h1><div className="sub">{p.fields.address || ''}</div></div>
          {cover && <div className="photo"><img src={cover.url || r.urls[cover.id]} alt="" /></div>}
          <div className="band">
            <div className="meta">
              <div><span>{T(def, 'date_time', loc)}</span><b>{fmtDateTime(p.date, loc)}</b></div>
              <div><span>{T(def, 'inspection_type', loc)}</span><b>{L(it?.labels, loc)}</b></div>
              {roleNames.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
              {p.fields.lease_start && <div><span>{loc === 'he' ? 'תקופת שכירות' : 'Lease term'}</span><b>{fmtDate(p.fields.lease_start, loc)} – {fmtDate(p.fields.lease_end, loc)}</b></div>}
            </div>
            <div className="summary">
              {sevScale && <div className="box" style={{ background: def.theme.primary }}><div className="n">{sumEntries.length}</div><div className="l">{summaryTypes.length > 2 ? (loc === 'he' ? 'סה״כ ממצאים' : 'Total findings') : summaryTypes.map((t) => L(t.plural, loc)).join(' / ')}</div></div>}
              {sevScale?.options.map((o) => <div key={o.key} className="box" style={{ background: o.color }}><div className="n">{sumEntries.filter((e) => Object.values(e.values).includes(o.key)).length}</div><div className="l">{L(o.labels, loc)}</div></div>)}
              {!sevScale && areaFields.map((f) => { const sc = def.scales.find((x) => x.key === f.scale); const vals = p.areas.map((a) => a.fields[f.key]).filter(Boolean); const mode = vals.sort((a, b) => vals.filter((v) => v === b).length - vals.filter((v) => v === a).length)[0]; const o = sc?.options.find((x) => x.key === mode); return <div key={f.key} className="box" style={{ background: o?.color ?? def.theme.primary }}><div className="n sm">{L(o?.labels, loc) || '—'}</div><div className="l">{L(f.labels, loc)}</div></div>; })}
              {!sevScale && <div className="box" style={{ background: def.theme.primary }}><div className="n">{p.areas.filter((a) => !a.parent_id).length}</div><div className="l">{T(def, 'rooms_areas', loc)}</div></div>}
              {!sevScale && def.entry_types.filter((et) => ['inventory_item', 'approved_change'].includes(et.key) && et.enabled !== false).map((et) => <div key={et.key} className="box" style={{ background: et.key === 'approved_change' ? def.theme.accent : '#37474F' }}><div className="n">{p.entries.filter((e) => e.type === et.key).length}</div><div className="l">{L(et.plural, loc)}</div></div>)}
            </div>
          </div>
        </div>
      );
    }
    case 'contents_legend': {
      const scales = def.scales.filter((sc) => def.entry_types.some((et) => et.enabled !== false && et.scale === sc.key) || p.areas.some((a) => Object.keys(a.fields).length && (findAreaTpl(def, a.tpl ?? '')?.area_fields ?? []).some((f) => f.scale === sc.key)));
      const tracked = def.entry_types.find((et) => et.behavior.tracks_followup && p.entries.some((e) => e.type === et.key)) ?? def.entry_types.find((et) => et.key === 'defect');
      return (
        <div className="section">{head}
          <div className="toc">{toc.filter((x) => x.num > 0).map((x) => <div key={x.num}><a href={`#s${x.num}`}>{x.num}. {title(def, x.s, loc)}</a></div>)}</div>
          <h3 className="sub">{T(def, 'legend', loc)}</h3>
          <h4 className="lg-t">{L(rs.labels, loc)}</h4>
          <div className="legend">{rs.options.filter((o) => o.key !== rs.default).map((o) => <div key={o.key} className="it"><Badge c={o.color}>{L(o.labels, loc)}</Badge>{o.definition_en && loc === 'en' ? <span className="small muted">{o.definition_en}</span> : null}</div>)}</div>
          {scales.map((sc) => <div key={sc.key}><h4 className="lg-t">{L(sc.labels, loc)}</h4><div className="legend">{sc.options.map((o) => <div key={o.key} className="it"><Badge c={o.color}>{L(o.labels, loc)}</Badge>{o.default_days ? <span className="small muted">{loc === 'en' ? `target ${o.default_days} days` : `יעד ${o.default_days} ימים`}</span> : null}</div>)}</div></div>)}
          {tracked && <><h4 className="lg-t">{L(tracked.labels, loc)} — {T(def, 'status', loc)}</h4><div className="legend">{tracked.workflow.states.map((st) => <div key={st.key} className="it"><Badge c={st.color}>{L(st.labels, loc)}</Badge></div>)}</div></>}
          <div className="note"><b>{T(def, 'how_to_read', loc)}.</b> {loc === 'en' ? 'Every entry has a permanent reference (e.g. DEF-001) used in photos, correspondence and re-inspections. Photos are numbered P-nnn. Locations are given so a third party can find the item. Items marked "Not marked" or "Not inspected" were not confirmed as OK.' : 'לכל רשומה מספר קבוע (למשל DEF-001) שמשמש בתמונות, בהתכתבות ובבדיקה חוזרת. התמונות ממוספרות P-nnn. פריט ״לא סומן״ או ״לא נבדק״ לא אושר כתקין.'}</div>
        </div>
      );
    }
    case 'protocol_fields': {
      const skip = new Set(['not_inspected', 'buyer_reservation', 'contractor_notes', 'habitability', 'locations', 'declaration', 'utilities_transfer', 'tenant_general_comment']);
      const rows = def.protocol_fields.filter((f) => f.show_in_pdf !== false && !f.archived && !skip.has(f.key)).map((f) => [L(f.labels, loc), display(def, p, f, p.fields[f.key], loc) || '—'] as [ReactNode, ReactNode]);
      const half = Math.ceil(rows.length / 2);
      return <div className="section">{head}<div className="two"><KV rows={rows.slice(0, half)} /><KV rows={rows.slice(half)} /></div><Photos r={r} list={p.attachments.filter((a) => a.owner === 'protocol' && !a.is_cover)} cols={4} max={8} />{p.attachments.some((a) => a.owner === 'protocol' && a.kind === 'document') && <Table head={[T(def, 'documents', loc), '']} rows={p.attachments.filter((a) => a.owner === 'protocol' && a.kind === 'document').map((a) => [a.name ?? '', a.caption ?? ''])} />}</div>;
    }
    case 'parties':
      return <div className="section nobreak">{head}<Table head={[T(def, 'role', loc), T(def, 'name', loc), loc === 'en' ? 'Company / Title' : 'חברה / תפקיד', 'ID', T(def, 'phone', loc), T(def, 'email', loc), T(def, 'present', loc)]}
        rows={p.parties.map((x) => [L(def.party_roles.find((rr) => rr.key === x.role)?.labels, loc), x.name, x.company ?? '—', mask(x.id_number), <span className="ltr">{x.phone ?? '—'}</span>, x.email ?? '—', x.present ? T(def, 'present_yes', loc) : T(def, 'present_no', loc)])} /></div>;
    case 'entry_summary': {
      const types = typesSummary(s.entry_types ?? []);
      const ents = p.entries.filter((e) => types.some((t) => t.key === e.type));
      const sc = def.scales.find((x) => types.some((t) => t.scale === x.key));
      const areas = orderedAreas(p).filter((a) => ents.some((e) => e.area_id === a.id));
      return (
        <div className="section">{head}
          {sc && <div className="statcards"><div className="c" style={{ background: def.theme.primary }}><div className="n">{ents.length}</div><div className="l">{T(def, 'total', loc)}</div></div>{sc.options.map((o) => <div key={o.key} className="c" style={{ background: o.color }}><div className="n">{ents.filter((e) => Object.values(e.values).includes(o.key)).length}</div><div className="l">{L(o.labels, loc)}</div></div>)}</div>}
          {sc && areas.length > 0 && <Table head={[T(def, 'area', loc), ...sc.options.map((o) => L(o.labels, loc)), T(def, 'total', loc)]} rows={areas.map((a) => { const mine = ents.filter((e) => e.area_id === a.id); return [areaPath(p, a.id, loc), ...sc.options.map((o) => { const n = mine.filter((e) => Object.values(e.values).includes(o.key)).length; return n ? <b style={{ color: o.color }}>{n}</b> : '–'; }), <b>{mine.length}</b>]; })} />}
          {types.map((et) => { const rows = ents.filter((e) => e.type === et.key); if (!rows.length) return null; const cols = entryColumns(et, true); return <div key={et.key}><h3 className="sub">{L(et.plural, loc)}</h3><Table head={cols.map((c) => colTitle(r, et, c))} rows={rows.map((e) => cols.map((c) => cell(r, et, e, c)))} /></div>; })}
          {!ents.length && <p className="muted">{T(def, 'no_findings', loc)}</p>}
        </div>
      );
    }
    case 'areas': {
      const list = orderedAreas(p);
      return (
        <div className="section">{head}
          {list.map((a) => {
            const items = p.items.filter((i) => i.area_id === a.id).sort((x, y) => x.sort - y.sort);
            const ents = p.entries.filter((e) => e.area_id === a.id);
            const tpl = findAreaTpl(def, a.tpl ?? '');
            const wide = photosOf(p, 'area', a.id);
            const cards = ents.filter((e) => etOf(def, e.type)?.pdf?.placement?.includes('area_card'));
            const badges = ents.filter((e) => etOf(def, e.type)?.pdf?.placement?.includes('area_badge'));
            const full = s.item_display === 'full_table';
            return (
              <div key={a.id} className={`room d${Math.min(depth(p, a), 2)}`}>
                <div className="room-h"><h3>{areaPath(p, a.id, loc)}</h3><span>
                  {(tpl?.area_fields ?? []).filter((f) => f.type === 'scale' && a.fields[f.key]).map((f) => { const o = def.scales.find((x) => x.key === f.scale)?.options.find((x) => x.key === a.fields[f.key]); return <span key={f.key} className="small">{L(f.labels, loc)} <Badge c={o?.color}>{L(o?.labels, loc)}</Badge> </span>; })}
                  {def.entry_types.filter((et) => badges.some((e) => e.type === et.key)).map((et) => <Badge key={et.key} c={def.theme.accent}>{badges.filter((e) => e.type === et.key).length} {L(et.labels, loc)}</Badge>)}
                  {(() => { const sc = def.scales.find((x) => x.key === 'severity'); return sc?.options.map((o) => { const n = ents.filter((e) => e.values.severity === o.key).length; return n ? <Badge key={o.key} c={o.color}>{n} {L(o.labels, loc)}</Badge> : null; }); })()}
                </span></div>
                {(items.length > 0 || wide.length > 0) && <div className={wide.length ? 'room-top' : ''}>
                  {wide[0] && <div><img src={wide[0].url || r.urls[wide[0].id]} alt="" /><div className="cap">{wide[0].seq} · {T(def, 'wide_view', loc)}</div></div>}
                  {items.length > 0 && <Table head={full ? [T(def, 'item', loc), T(def, 'condition', loc), T(def, 'notes', loc)] : [T(def, 'item', loc), T(def, 'status', loc), `${T(def, 'notes', loc)} / ${T(def, 'ref', loc)}`]}
                    rows={items.map((it) => { const o = resultOpt(def, it.result); const refs = p.entries.filter((e) => e.item_id === it.id).map((e) => e.ref); const ph = photosOf(p, 'item', it.id).map((x) => x.seq); return [L(it.labels, loc), <Badge c={o?.color}>{L(o?.labels, loc) || T(def, 'not_marked', loc)}</Badge>, [it.note, refs.join(', '), ph.length ? `(${ph.join(', ')})` : ''].filter(Boolean).join(' · ')]; })} widths={['44%', '18%', '38%']} />}
                </div>}
                {wide.length > 1 && <Photos r={r} list={wide.slice(1)} cols={4} />}
                <Photos r={r} list={items.flatMap((it) => photosOf(p, 'item', it.id))} cols={4} max={8} />
                {cards.filter((e) => s.entry_display !== 'photo_grid' || !['condition_note'].includes(e.type)).map((e) => s.entry_display === 'photo_grid' && etOf(def, e.type)?.pdf?.display === 'list' ? null : <EntryCard key={e.id} r={r} e={e} />)}
                {s.entry_display === 'photo_grid' && <Photos r={r} list={cards.filter((e) => etOf(def, e.type)?.pdf?.display === 'list').flatMap((e) => photosOf(p, 'entry', e.id).map((x) => ({ ...x, caption: [x.caption, e.values.description].filter(Boolean).join(' — ') })))} cols={4} max={12} />}
                {cards.filter((e) => etOf(def, e.type)?.pdf?.display === 'list').map((e) => <div key={e.id} className="note small">{e.ref}: {e.values.description || e.values.text}{e.values.exact_location ? ` — ${e.values.exact_location}` : ''}</div>)}
                {a.fields.tenant_comment && <div className="note">{loc === 'en' ? 'Tenant comment' : 'הערת שוכר'}: “{a.fields.tenant_comment}”</div>}
              </div>
            );
          })}
        </div>
      );
    }
    case 'entry_section': {
      const et = etOf(def, s.entry_type!);
      if (!et) return null;
      const rows = p.entries.filter((e) => e.type === et.key);
      const cols = entryColumns(et);
      const thumb = et.pdf?.display === 'table_with_thumb';
      const withArea = et.scope.includes('area');
      const head2 = [...(withArea ? [T(def, 'area', loc)] : []), ...cols.map((c) => colTitle(r, et, c)), ...(thumb ? [T(def, 'photos', loc)] : [])];
      return (
        <div className="section nobreak">{head}
          {rows.length ? <Table head={head2} rows={rows.map((e) => [...(withArea ? [areaPath(p, e.area_id, loc) || '—'] : []), ...cols.map((c) => cell(r, et, e, c)), ...(thumb ? [(() => { const a = photosOf(p, 'entry', e.id)[0]; return a ? <img className="thumb" src={a.url || r.urls[a.id]} alt="" /> : '—'; })()] : [])])} />
            : <p className="muted">{T(def, 'no_findings', loc)}</p>}
          {et.pdf?.display === 'cards' && rows.map((e) => <EntryCard key={e.id} r={r} e={e} />)}
          {s.with && p.fields[s.with] && <><h3 className="sub">{L(def.protocol_fields.find((f) => f.key === s.with)?.labels, loc)}</h3><div className="note pre">{p.fields[s.with]}</div></>}
          {et.key === 'approved_change' && <Photos r={r} list={rows.flatMap((e) => photosOf(p, 'entry', e.id).map((x) => ({ ...x, caption: [e.ref, x.photo_kind === 'before' ? 'Before' : x.photo_kind === 'after' ? 'After' : '', x.caption].filter(Boolean).join(' · ') })))} cols={4} max={12} />}
        </div>
      );
    }
    case 'not_inspected': {
      const items = p.items.filter((i) => i.result === 'not_checked' || i.result === rs.default);
      return <div className="section nobreak">{head}{items.length ? <Table head={[T(def, 'area', loc), T(def, 'item', loc), T(def, 'status', loc), T(def, 'notes', loc)]} rows={items.map((i) => [areaPath(p, i.area_id, loc), L(i.labels, loc), <Badge c={resultOpt(def, i.result)?.color}>{L(resultOpt(def, i.result)?.labels, loc)}</Badge>, i.note ?? ''])} /> : <p className="muted">—</p>}{p.fields.not_inspected && <div className="note pre">{p.fields.not_inspected}</div>}</div>;
    }
    case 'legal_block': {
      const base = (p.fields.handover_datetime ?? p.date ?? '').slice(0, 10);
      return <div className="section">{head}
        {s.with_table === 'warranty_categories' && <Table head={[T(def, 'category', loc), T(def, 'inspection_until', loc), T(def, 'warranty_until', loc)]} rows={def.warranty_categories.map((w) => [L(w.labels, loc), w.inspection_period_months ? `${fmtDate(addMonthsIso(base, w.inspection_period_months), loc)} (${w.inspection_period_months / 12}y)` : '—', w.warranty_period_months ? `${fmtDate(addMonthsIso(base, w.warranty_period_months), loc)} (${w.warranty_period_months / 12}y)` : '—'])} />}
        {s.legal_text && <div className="legal">{fillLegal(p, s.legal_text, loc)}</div>}</div>;
    }
    case 'notes_reservations': {
      const keys = def.protocol_fields.filter((f) => ['buyer_reservation', 'contractor_notes', 'tenant_general_comment'].includes(f.key));
      return <div className="section nobreak">{head}
        {keys.map((f) => <div key={f.key}><h3 className="sub">{L(f.labels, loc)}</h3><div className={f.key === 'buyer_reservation' ? 'legal' : 'note pre'}>{p.fields[f.key] || (f.key === 'buyer_reservation' ? fillLegal(p, 'buyer_reservation', loc) : '—')}</div></div>)}</div>;
    }
    case 'habitability_safety': {
      const f = def.protocol_fields.find((x) => x.key === 'habitability');
      const sel: string[] = p.fields.habitability ?? [];
      const safety = p.items.filter((i) => /smoke|extinguish|fire|main_valve|main_switch|gas_main|rcd/i.test(i.key));
      return <div className="section">{head}
        {f && <Table head={[T(def, 'requirement', loc), T(def, 'present', loc)]} rows={(f.options ?? []).map((o) => [L(o.labels, loc), <Badge c={sel.includes(o.key) ? '#2E7D32' : '#C62828'}>{sel.includes(o.key) ? T(def, 'present_yes', loc) : T(def, 'present_no', loc)}</Badge>])} widths={['75%', '25%']} />}
        {safety.length > 0 && <><h3 className="sub">{loc === 'en' ? 'Safety equipment & shut-offs' : 'ציוד בטיחות וברזים ראשיים'}</h3><Table head={[T(def, 'item', loc), T(def, 'area', loc), T(def, 'status', loc), T(def, 'notes', loc)]} rows={safety.map((i) => [L(i.labels, loc), areaPath(p, i.area_id, loc), <Badge c={resultOpt(def, i.result)?.color}>{L(resultOpt(def, i.result)?.labels, loc)}</Badge>, i.note ?? ''])} /></>}
        {p.fields.locations && <><h3 className="sub">{T(def, 'locations', loc)}</h3><div className="note pre">{p.fields.locations}</div></>}</div>;
    }
    case 'signatures': {
      const sigs = p.parties.filter((x) => def.party_roles.find((rr) => rr.key === x.role)?.signature_required || p.signatures.some((sg) => sg.party_id === x.id));
      return <div className="section">{head}
        {s.declaration && <div className="legal">{fillLegal(p, s.declaration, loc)}</div>}
        {p.fields.declaration && !s.declaration && <div className="legal">{p.fields.declaration}</div>}
        <div className="sigs">{sigs.map((x) => { const sg = p.signatures.find((y) => y.party_id === x.id && y.purpose === 'protocol'); return (
          <div key={x.id} className="sig"><div className="role">{L(def.party_roles.find((rr) => rr.key === x.role)?.labels, loc)}</div>
            {sg ? <img src={sg.data} alt="" /> : <div className="nosig">{T(def, 'not_signed', loc)}</div>}
            <div className="line"><b>{x.name}</b>{x.company ? ` · ${x.company}` : ''}<br /><span className="small muted">{sg ? `${fmtDateTime(sg.signed_at, loc)} · ${T(def, 'signed_on_device', loc)}` : ''}</span></div></div>); })}</div>
        {p.content_sha && <p className="small muted" style={{ marginTop: '3mm' }}>Content SHA-256: {p.content_sha}</p>}</div>;
    }
    case 'reinspection_appendix': {
      const own = p.entries.filter((e) => e.reinspection !== undefined);
      const logs: { proto: Protocol; rows: Entry[] }[] = [...(own.length ? [{ proto: p, rows: own }] : []), ...r.children.map((c) => ({ proto: c, rows: c.entries.filter((e) => e.reinspection !== undefined) })).filter((x) => x.rows.length)];
      if (!logs.length) return null;
      return <div className="section">{head}{logs.map(({ proto, rows }) => (
        <div key={proto.id}><h3 className="sub">{proto.ref_no} · {fmtDateTime(proto.date, loc)}{proto.locked_at ? '' : ` (${T(def, 'draft', loc)})`}</h3>
          <Table head={[T(def, 'ref', loc), T(def, 'area', loc), T(def, 'original', loc), T(def, 'result', loc), T(def, 'photos', loc)]} rows={rows.map((e) => { const o = REINSPECTION.find((x) => x.key === e.reinspection); const et = etOf(def, e.type); const sevF = et?.fields.find((f) => f.type === 'scale'); const sev = sevF ? def.scales.find((x) => x.key === sevF.scale)?.options.find((x) => x.key === e.values[sevF.key]) : undefined; return [<b>{e.ref}</b>, areaPath(proto, e.area_id, loc), sev ? <Badge c={sev.color}>{L(sev.labels, loc)}</Badge> : '—', o ? <Badge c={o.color}>{L(o.labels, loc)}</Badge> : '—', e.events.flatMap((ev) => photosOf(proto, 'event', ev.id)).concat(photosOf(proto, 'entry', e.id)).map((x) => x.seq).filter(Boolean).join(', ') || '—']; })} />
          <p className="small muted">{T(def, 'open', loc)}: {rows.filter((e) => !isFinal(etOf(def, e.type), e.status) && e.reinspection !== 'fixed').length} · {T(def, 'closed', loc)}: {rows.filter((e) => e.reinspection === 'fixed').length}</p></div>
      ))}</div>;
    }
    case 'document_block': {
      const d = p.docs.find((x) => x.key === s.block);
      if (!d) return null;
      const vars = docVars(p, d);
      const ack = d.ack ? p.parties.find((x) => x.id === d.ack!.party_id) : undefined;
      return <div className="section">{head}
        <div className="small muted" style={{ marginBottom: '2mm' }}>{fill(L(d.subtitle, 'en'), { ...vars, 'lease.start_date': vars['lease.start_date'] ?? '—', 'guidelines.version': d.version })}</div>
        <div className="guidelines">{d.sections.filter((x) => x.visible !== false).sort((a, b) => a.sort - b.sort).map((x) => <div key={x.key} className="gsec"><h4>{x.sort}. {L(x.title, loc)}</h4><Md text={fill(L(x.body_md, loc), vars)} dir={loc === 'he' && x.body_md.he ? 'rtl' : 'ltr'} /><Photos r={r} list={p.attachments.filter((a) => a.owner === 'doc_section' && a.owner_id === `${d.key}:${x.key}`)} cols={4} max={4} /></div>)}</div>
        {s.with_acknowledgment && <div className="sig" style={{ marginTop: '4mm' }}><div className="role">{T(def, 'acknowledgment', loc)}</div><p>{fill(L(d.ack_text, loc), { ...vars, 'guidelines.version': d.version, date: d.ack ? fmtDate(d.ack.at, loc) : '' }).replace(/\u0000/g, '')}</p>
          {d.ack ? <><img src={d.ack.signature} alt="" /><div className="line"><b>{ack?.name}</b> · {fmtDateTime(d.ack.at, loc)}<br /><span className="small muted">SHA-256 {d.ack.sha.slice(0, 16)}…</span></div></> : <div className="nosig">{T(def, 'not_signed', loc)}</div>}</div>}</div>;
    }
    case 'addenda': {
      if (!p.addenda.length) return null;
      return <div className="section nobreak">{head}{p.addenda.map((a) => <div key={a.id} className="note"><b>{fmtDateTime(a.at, loc)}</b><div className="pre">{a.text}</div><Photos r={r} list={p.attachments.filter((x) => x.owner === 'addendum' && x.owner_id === a.id)} cols={4} /></div>)}</div>;
    }
    case 'photo_appendix': {
      const ph = p.attachments.filter((a) => a.kind === 'photo');
      return ph.length ? <div className="section">{head}<Photos r={r} list={ph} cols={3} max={999} /></div> : null;
    }
    case 'merged_documents': {
      const docs = p.attachments.filter((a) => a.kind === 'document');
      return docs.length ? <div className="section nobreak">{head}<Table head={[T(def, 'documents', loc), T(def, 'notes', loc)]} rows={docs.map((a) => [a.name ?? '', a.caption ?? ''])} /></div> : null;
    }
    default: return null;
  }
}
