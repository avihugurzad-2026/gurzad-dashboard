/* Handover protocols engine (פרוטוקולי מסירה).
   A generic protocol engine: the two default flows (contractor → buyer, landlord → tenant) are only data,
   loaded from the seed files of the spec. Nothing below branches on "contractor" or "tenant".
   A protocol keeps a full snapshot of the template version it was created from, so later template edits
   never change an existing protocol or its report. */
import { uid } from '../../../lib/format';
import entryTypesSeed from './seed/entry-types.json';
import rsSeed from './seed/result-sets-and-scales.json';
import contractorSeed from './seed/protocol-type-contractor.json';
import tenantSeed from './seed/protocol-type-tenant.json';
import guidelinesSeed from './seed/tenant-guidelines.json';
import legalSeed from './seed/legal-texts.json';
import warrantySeed from './seed/warranty-categories.json';
import labelsSeed from './seed/pdf-labels-i18n.json';

/* ---------------- types ---------------- */
export type Labels = Record<string, string>;
export type Opt = { key: string; labels: Labels; color?: string; unit?: string; default_days?: number; requires_note?: boolean; creates_entry_type?: string; counts_as_done?: boolean; definition_en?: string; description_he?: string };
export type FieldType = 'text' | 'textarea' | 'number' | 'currency' | 'select' | 'multi_select' | 'date' | 'datetime' | 'checkbox' | 'photo' | 'file' | 'signature' | 'party' | 'scale' | 'location' | 'computed';
export type Field = {
  key: string; type: FieldType; labels: Labels; required?: boolean; show_in_pdf?: boolean; pdf_column?: boolean;
  options?: Opt[]; options_source?: string; scale?: string; visible_if?: Record<string, any>; default_value?: any; default_value_ref?: string;
  help_text_he?: string; quick_chips_he?: string[]; formula?: string; unit?: string; archived?: boolean;
};
export type State = { key: string; labels: Labels; color: string; is_final?: boolean; is_initial?: boolean };
export type Transition = { from: string; to: string; roles?: string[]; requires_photo?: boolean; requires_comment?: boolean };
export type EntryType = {
  key: string; labels: Labels; plural: Labels; icon?: string; color: string; ref_prefix: string; scope: string[]; scale?: string | null;
  workflow: { states: State[]; transitions: Transition[] };
  behavior: { requires_photo?: boolean; tracks_followup?: boolean; carry_to_next_protocol?: boolean; blocks_signature_if_open?: boolean; in_cover_summary?: boolean };
  fields: Field[]; pdf: { show?: boolean; placement?: string[]; display?: string; summary_columns?: string[] };
  attachments?: { enabled?: boolean; min_photos?: number; max_photos?: number; pdf_grid?: { columns?: number } };
  enabled?: boolean; archived?: boolean; adhoc?: boolean;
};
export type ItemTpl = { key: string; labels: Labels; hint?: Labels; sort?: number };
export type AreaTpl = {
  key: string; labels: Labels; icon?: string; is_repeatable?: boolean; checklist_blocks?: string[]; checklist_items: ItemTpl[];
  children?: AreaTpl[]; suggested_entry_types?: string[]; attachments?: { wide_photo_required?: boolean }; area_fields?: Field[];
};
export type DocSection = { key: string; sort: number; title: Labels; body_md: Labels; visible?: boolean; editable?: boolean };
export type DocBlock = {
  key: string; title: Labels; subtitle_template?: Labels; version: string; sections: DocSection[];
  requires_acknowledgment?: boolean; ack_signature_roles?: string[]; block_protocol_signature_until_ack?: boolean; ack_text_ref?: string;
};
export type PdfSection = { key: string; on: boolean; title_en?: string; entry_types?: string[]; entry_type?: string; legal_text?: string; with_table?: string; with?: string; declaration?: string; block?: string; item_display?: string; entry_display?: string; groups?: string[]; with_acknowledgment?: boolean };
export type Theme = { primary: string; accent: string; zebra: string; note_bg: string; room_bg: string; cover_from: string; cover_to: string };
export type Def = {
  key: string; version: number; labels: Labels; icon?: string; pdf_layout: string; pdf_locale: string; theme: Theme;
  checklist_result_set: string; result_sets: { key: string; labels: Labels; default: string; options: Opt[] }[];
  scales: { key: string; labels: Labels; options: Opt[] }[];
  entry_types: EntryType[];
  inspection_types: { key: string; labels: Labels; carries_open_entries?: boolean; compares_to?: string }[];
  party_roles: { key: string; labels: Labels; signature_required?: boolean; multiple?: boolean }[];
  protocol_fields: Field[]; areas: AreaTpl[]; checklist_blocks: { key: string; labels: Labels; items: ItemTpl[] }[];
  unit_layouts: { key: string; labels: Labels; areas: (string | { key: string; name_he?: string; name_en?: string })[] }[];
  inventory_suggestions: Labels[]; document_blocks: DocBlock[]; legal_texts: Record<string, Labels>;
  warranty_categories: { key: string; labels: Labels; inspection_period_months?: number | null; warranty_period_months?: number | null }[];
  pdf_sections: PdfSection[]; pdf_labels: Record<string, Labels>; settings: { comment_window_days?: number; reminders?: any[] };
  report_title: Labels; report_kicker: Labels;
};

export type Party = { id: string; role: string; name: string; company?: string; id_number?: string; phone?: string; email?: string; present?: boolean; title?: string };
export type Area = { id: string; parent_id: string | null; key: string; labels: Labels; sort: number; fields: Record<string, any>; is_adhoc?: boolean; tpl?: string; suggested?: string[]; wide_required?: boolean };
export type Item = { id: string; area_id: string; key: string; labels: Labels; hint?: Labels; result: string; note?: string; sort: number; is_adhoc?: boolean; prev_result?: string; prev_note?: string };
export type EntryEvent = { id: string; at: string; type: 'created' | 'status' | 'comment' | 'reinspection'; from?: string; to?: string; comment?: string };
export type Entry = {
  id: string; type: string; area_id: string | null; item_id: string | null; ref: string; status: string; values: Record<string, any>;
  adhoc: { key: string; label: string; value: string }[]; created_at: string; raised_at?: string; root_id?: string; source_protocol?: string;
  reinspection?: string; events: EntryEvent[]; target_overridden?: boolean;
};
export type Attachment = {
  id: string; owner: 'protocol' | 'area' | 'item' | 'entry' | 'event' | 'field' | 'doc_section' | 'addendum'; owner_id: string; field_key?: string;
  kind: 'photo' | 'document'; photo_kind?: string; path?: string; url?: string; name?: string; mime?: string; caption?: string; sort: number; is_cover?: boolean; seq?: string; taken_at?: string;
};
export type DocInstance = { key: string; title: Labels; subtitle?: Labels; version: string; sections: DocSection[]; vars: Record<string, string>; ack?: { at: string; party_id: string; sha: string; signature?: string }; requires_ack?: boolean; ack_roles?: string[]; block_until_ack?: boolean; ack_text?: Labels };
export type Signature = { id: string; party_id: string; role: string; purpose: 'protocol' | 'document_ack' | 'addendum' | 'reinspection'; data: string; signed_at: string; method: string; user_agent?: string };
export type Addendum = { id: string; at: string; author: string; text: string };
export type Protocol = {
  id: string; created_at?: string; property_id: string; type_key: string; template_version: number; snapshot: Def;
  inspection_type: string; ref_no: string; status: 'draft' | 'in_walkthrough' | 'signed' | 'closed'; layout_key?: string; date: string;
  fields: Record<string, any>; parties: Party[]; areas: Area[]; items: Item[]; entries: Entry[]; counters: Record<string, number>;
  attachments: Attachment[]; photo_seq: number; docs: DocInstance[]; signatures: Signature[]; addenda: Addendum[];
  locked_at?: string; content_sha?: string; renders: { at: string; locale: string; sha: string }[]; log: { at: string; action: string; detail?: string }[];
  parent_id?: string; pdf_locale: string; pdf_overrides?: Record<string, boolean>;
};

/* ---------------- labels ---------------- */
export const L = (labels: Labels | undefined, loc = 'he') => (labels ? labels[loc] ?? labels.en ?? labels.he ?? Object.values(labels)[0] ?? '' : '');
export const T = (def: Def, key: string, loc: string) => L(def.pdf_labels[key], loc) || key;

/* ---------------- building a definition from the seed ---------------- */
const THEMES: Record<string, Theme> = {
  contractor_snagging: { primary: '#1F3A5F', accent: '#E07A1F', zebra: '#F3F6FA', note_bg: '#FFF6EC', room_bg: '#EAF0F7', cover_from: '#1F3A5F', cover_to: '#2C5D8F' },
  tenancy_checkin: { primary: '#0F766E', accent: '#D9A441', zebra: '#F1F7F6', note_bg: '#FBF5E8', room_bg: '#E6F2F0', cover_from: '#0F5F59', cover_to: '#139488' },
};
const TITLES: Record<string, { title: Labels; kicker: Labels }> = {
  contractor_snagging: { title: { en: 'Apartment Handover Protocol & Snagging Report', he: 'פרוטוקול מסירת דירה ודוח ליקויים' }, kicker: { en: 'New apartment handover', he: 'מסירת דירה חדשה' } },
  tenancy_checkin: { title: { en: 'Check-in Report & Inventory', he: 'דוח כניסה ומלאי' }, kicker: { en: 'Residential tenancy', he: 'שכירות למגורים' } },
};
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

function seedDef(src: any): Def {
  const s = clone(src);
  const ets = (clone(entryTypesSeed) as any).entry_types as EntryType[];
  const enabled = new Set<string>(s.entry_types_enabled ?? []);
  const docs: DocBlock[] = (s.document_blocks ?? []).map((b: any) => {
    const g = clone(guidelinesSeed) as any;
    return { key: b.key, title: g.title, subtitle_template: g.subtitle_template, version: g.version, sections: g.sections,
      requires_acknowledgment: b.requires_acknowledgment, ack_signature_roles: b.ack_signature_roles, block_protocol_signature_until_ack: b.block_protocol_signature_until_ack,
      ack_text_ref: (g.acknowledgment?.text_ref ?? '').replace('legal_texts.', '') };
  });
  const layout = s.pdf_layout as string;
  return {
    key: s.key, version: 1, labels: s.labels, icon: s.icon, pdf_layout: layout, pdf_locale: s.default_pdf_language ?? 'en',
    theme: THEMES[layout] ?? THEMES.contractor_snagging,
    checklist_result_set: s.checklist_result_set,
    result_sets: clone((rsSeed as any).result_sets), scales: clone((rsSeed as any).scales),
    entry_types: ets.map((e) => ({ ...e, enabled: enabled.has(e.key) })),
    inspection_types: s.inspection_types, party_roles: s.party_roles, protocol_fields: s.protocol_fields,
    areas: s.areas, checklist_blocks: s.checklist_blocks ?? [], unit_layouts: resolveLayouts(s.unit_layouts ?? []),
    inventory_suggestions: s.inventory_suggestions ?? [], document_blocks: docs,
    legal_texts: clone((legalSeed as any).legal_texts), warranty_categories: clone((warrantySeed as any).warranty_categories),
    pdf_sections: s.pdf_sections, pdf_labels: buildLabels(), settings: s.settings ?? {},
    report_title: TITLES[layout]?.title ?? s.labels, report_kicker: TITLES[layout]?.kicker ?? s.labels,
  };
}
function buildLabels(): Record<string, Labels> {
  const raw = labelsSeed as any;
  const out: Record<string, Labels> = {};
  for (const loc of Object.keys(raw)) {
    if (loc.startsWith('_')) continue;
    for (const [k, v] of Object.entries(raw[loc] as Record<string, string>)) (out[k] ||= {})[loc] = v;
  }
  const extra: Record<string, Labels> = {
    contents: { en: 'Contents', he: 'תוכן עניינים' }, legend: { en: 'Legend', he: 'מקרא' }, how_to_read: { en: 'How to read this report', he: 'איך לקרוא את הדוח' },
    details: { en: 'Details', he: 'פרטים' }, wide_view: { en: 'Wide view', he: 'מבט רחב' }, condition: { en: 'Condition', he: 'מצב' },
    description: { en: 'Description', he: 'תיאור' }, not_inspected_title: { en: 'Items Not Inspected', he: 'פריטים שלא נבדקו' },
    notes_reservations: { en: 'Notes & Reservations', he: 'הערות והסתייגויות' }, habitability: { en: 'Habitability Baseline & Safety', he: 'בסיס ראוי למגורים ובטיחות' },
    requirement: { en: 'Requirement', he: 'דרישה' }, present_yes: { en: 'Yes', he: 'כן' }, present_no: { en: 'No', he: 'לא' },
    reinspection_log: { en: 'Appendix — Re-inspection Log', he: 'נספח — יומן בדיקה חוזרת' }, addenda: { en: 'Addenda — Comments after signing', he: 'נספחים — הערות לאחר החתימה' },
    category: { en: 'Category', he: 'קטגוריה' }, inspection_until: { en: 'Inspection period until', he: 'תקופת בדק עד' }, warranty_until: { en: 'Warranty until', he: 'אחריות עד' },
    acknowledgment: { en: 'Acknowledgment', he: 'אישור קבלה' }, summary: { en: 'Summary', he: 'סיכום' }, findings: { en: 'Findings', he: 'ממצאים' },
    no_findings: { en: 'No findings recorded.', he: 'לא נרשמו ממצאים.' }, result: { en: 'Result', he: 'תוצאה' }, original: { en: 'Original', he: 'מקורי' },
    inspection_type: { en: 'Inspection type', he: 'סוג סיור' }, date_time: { en: 'Date & time', he: 'תאריך ושעה' }, document_ref: { en: 'Ref', he: 'מספר מסמך' },
    version: { en: 'Version', he: 'גרסה' }, open: { en: 'Open', he: 'פתוחים' }, closed: { en: 'Closed', he: 'סגורים' }, entries: { en: 'Entries', he: 'רשומות' },
    rooms_areas: { en: 'Rooms / areas', he: 'חדרים / אזורים' }, locations: { en: 'Main shut-off locations', he: 'מיקומי ברזים ומפסקים' },
    not_signed: { en: 'Not signed yet', he: 'טרם נחתם' }, draft: { en: 'DRAFT — not signed', he: 'טיוטה — לא נחתם' },
  };
  for (const [k, v] of Object.entries(extra)) out[k] = { ...v, ...(out[k] ?? {}) };
  return out;
}

export const BUILTIN: Record<string, () => Def> = {
  contractor: () => seedDef(contractorSeed),
  tenant: () => seedDef(tenantSeed),
};

/* ---------------- templates (collection ho_templates) ----------------
   record: { key, labels, versions: [{ no, published_at, def }], draft?: Def, archived?: boolean } */
export type TemplateRec = { id: string; key: string; labels: Labels; versions: { no: number; published_at: string; def: Def }[]; draft?: Def | null; archived?: boolean };
export function templateList(recs: TemplateRec[]): { key: string; labels: Labels; def: Def; rec?: TemplateRec; builtin: boolean }[] {
  const out: { key: string; labels: Labels; def: Def; rec?: TemplateRec; builtin: boolean }[] = [];
  for (const k of Object.keys(BUILTIN)) {
    const rec = recs.find((r) => r.key === k);
    if (rec?.archived) continue;
    const def = rec?.versions.length ? rec.versions[rec.versions.length - 1].def : BUILTIN[k]();
    out.push({ key: k, labels: def.labels, def, rec, builtin: true });
  }
  for (const rec of recs) {
    if (BUILTIN[rec.key] || rec.archived || !rec.versions.length) continue;
    const def = rec.versions[rec.versions.length - 1].def;
    out.push({ key: rec.key, labels: def.labels, def, rec, builtin: false });
  }
  return out;
}

/* ---------------- helpers ---------------- */
export const resultSet = (def: Def) => def.result_sets.find((r) => r.key === def.checklist_result_set) ?? def.result_sets[0];
export const resultOpt = (def: Def, key: string) => resultSet(def).options.find((o) => o.key === key);
export const scaleOf = (def: Def, key?: string | null) => def.scales.find((s) => s.key === key);
export const etOf = (def: Def, key: string) => def.entry_types.find((e) => e.key === key);
export const activeTypes = (def: Def, scope?: 'area' | 'protocol') => def.entry_types.filter((e) => e.enabled !== false && !e.archived && (!scope || e.scope.includes(scope)));
export const stateOf = (et: EntryType | undefined, key: string) => et?.workflow.states.find((s) => s.key === key);
export const initialState = (et: EntryType) => (et.workflow.states.find((s) => s.is_initial) ?? et.workflow.states[0])?.key ?? 'open';
export const isFinal = (et: EntryType | undefined, key: string) => !!stateOf(et, key)?.is_final;
export const fieldOptions = (def: Def, f: Field): Opt[] => f.options_source === 'warranty_categories' ? def.warranty_categories.map((w) => ({ key: w.key, labels: w.labels })) : f.type === 'scale' ? scaleOf(def, f.scale)?.options ?? [] : f.options ?? [];
export function visible(f: Field, values: Record<string, any>) {
  if (!f.visible_if) return true;
  return Object.entries(f.visible_if).every(([k, v]) => (Array.isArray(v) ? v.includes(values[k]) : values[k] === v));
}
export const empty = (v: any) => v == null || v === '' || (Array.isArray(v) && v.length === 0);
export const addDaysIso = (isoDate: string, n: number) => { const d = new Date(isoDate.slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
export const addMonthsIso = (isoDate: string, n: number) => { const d = new Date(isoDate.slice(0, 10) + 'T12:00:00'); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };

/** A computed field like `created_at + scale.severity.default_days`. */
export function computeField(def: Def, f: Field, entry: Pick<Entry, 'values' | 'created_at'>): string {
  const m = /scale\.(\w+)\.default_days/.exec(f.formula ?? '');
  if (!m) return '';
  const sf = etFieldsWithScale(def, m[1], entry.values);
  if (!sf) return '';
  const days = scaleOf(def, m[1])?.options.find((o) => o.key === sf)?.default_days;
  return days == null ? '' : addDaysIso(entry.created_at, days);
}
function etFieldsWithScale(def: Def, scale: string, values: Record<string, any>) {
  for (const et of def.entry_types) for (const f of et.fields) if (f.type === 'scale' && f.scale === scale && values[f.key]) return values[f.key] as string;
  return null;
}

/** The text a value shows as, in a locale (used by the forms' summaries and by the report). */
export function display(def: Def, p: Protocol | null, f: Field, v: any, loc = 'he'): string {
  if (empty(v)) return '';
  switch (f.type) {
    case 'select': case 'scale': return L(fieldOptions(def, f).find((o) => o.key === v)?.labels, loc) || String(v);
    case 'multi_select': return (v as string[]).map((k) => L(fieldOptions(def, f).find((o) => o.key === k)?.labels, loc) || k).join(', ');
    case 'checkbox': return v ? (loc === 'he' ? 'כן' : 'Yes') : (loc === 'he' ? 'לא' : 'No');
    case 'party': {
      const s = String(v);
      if (s.startsWith('party:')) { const pt = p?.parties.find((x) => x.id === s.slice(6)); return pt ? pt.name : ''; }
      return L(fieldOptions(def, f).find((o) => o.key === s)?.labels, loc) || s;
    }
    case 'date': case 'computed': return fmtDate(String(v), loc);
    case 'datetime': return fmtDateTime(String(v), loc);
    case 'currency': return new Intl.NumberFormat(loc === 'he' ? 'he-IL' : 'en-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 }).format(Number(v));
    case 'number': { const u = f.unit ?? ''; return `${v}${u ? ' ' + u : ''}`; }
    case 'signature': case 'photo': case 'file': return '';
    default: return String(v);
  }
}
export const fmtDate = (d: string, loc = 'he') => { if (!d) return ''; const x = new Date(d.length <= 10 ? d + 'T12:00:00' : d); return isNaN(+x) ? d : new Intl.DateTimeFormat(loc === 'he' ? 'he-IL' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Jerusalem' }).format(x); };
export const fmtDateTime = (d: string, loc = 'he') => { if (!d) return ''; const x = new Date(d); return isNaN(+x) ? d : new Intl.DateTimeFormat(loc === 'he' ? 'he-IL' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' }).format(x); };

/* ---------------- creating a protocol ---------------- */
export const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function expandItems(def: Def, a: AreaTpl): ItemTpl[] {
  const own = [...(a.checklist_items ?? [])].sort((x, y) => (x.sort ?? 0) - (y.sort ?? 0));
  const blocks = (a.checklist_blocks ?? []).flatMap((b) => def.checklist_blocks.find((cb) => cb.key === b)?.items ?? []);
  return [...own, ...blocks];
}
/** Build areas (tree) + items for one area template. */
/** Seed layouts may say `extends` + `add`: flatten them so every layout carries its own area list. */
function resolveLayouts(list: any[]): Def['unit_layouts'] {
  const byKey = new Map(list.map((l) => [l.key, l]));
  const areasOf = (l: any, seen = new Set<string>()): any[] => {
    if (l.areas) return l.areas;
    if (!l.extends || seen.has(l.key)) return l.add ?? [];
    seen.add(l.key);
    const base = byKey.get(l.extends);
    return [...(base ? areasOf(base, seen) : []), ...(l.add ?? [])];
  };
  return list.map((l) => ({ key: l.key, labels: l.labels, areas: clone(areasOf(l)) }));
}

export function instantiateArea(def: Def, tpl: AreaTpl, parent: string | null, sort: number, names?: { he?: string; en?: string }): { areas: Area[]; items: Item[] } {
  const id = uid();
  const fields: Record<string, any> = {};
  (tpl.area_fields ?? []).forEach((f) => { if (f.default_value != null) fields[f.key] = f.default_value; });
  const area: Area = { id, parent_id: parent, key: tpl.key, tpl: tpl.key, labels: { ...tpl.labels, ...(names?.he ? { he: names.he } : {}), ...(names?.en ? { en: names.en } : {}) }, sort, fields, suggested: tpl.suggested_entry_types, wide_required: !!tpl.attachments?.wide_photo_required };
  const items: Item[] = expandItems(def, tpl).map((it, i) => ({ id: uid(), area_id: id, key: it.key, labels: it.labels, hint: it.hint, result: resultSet(def).default ?? 'unset', sort: i }));
  const areas: Area[] = [area];
  (tpl.children ?? []).forEach((c, i) => { const sub = instantiateArea(def, c, id, i); areas.push(...sub.areas); items.push(...sub.items); });
  return { areas, items };
}
export const findAreaTpl = (def: Def, key: string): AreaTpl | undefined => {
  const walk = (list: AreaTpl[]): AreaTpl | undefined => { for (const a of list) { if (a.key === key) return a; const c = walk(a.children ?? []); if (c) return c; } };
  return walk(def.areas);
};

export function createProtocol(o: { def: Def; property: { id: string; name?: string; address?: string; rooms?: string }; inspection_type: string; layout_key?: string; parties: Party[]; seq: number; date?: string }): Omit<Protocol, 'id'> {
  const def = clone(o.def);
  const areas: Area[] = [], items: Item[] = [];
  const layout = def.unit_layouts.find((l) => l.key === o.layout_key);
  const seen: Record<string, number> = {};
  const list = layout ? layout.areas : def.areas.map((a) => a.key);
  list.forEach((entry, i) => {
    const key = typeof entry === 'string' ? entry : entry.key;
    const tpl = findAreaTpl(def, key);
    if (!tpl) return;
    seen[key] = (seen[key] ?? 0) + 1;
    const he = typeof entry === 'string' ? undefined : entry.name_he;
    let en = typeof entry === 'string' ? undefined : entry.name_en;
    const digits = he ? /(\d+)\s*$/.exec(he)?.[1] : undefined;
    if (!en && digits) en = `${tpl.labels.en} ${digits}`;
    else if (!en && seen[key] > 1) en = `${tpl.labels.en} ${seen[key]}`;
    const r = instantiateArea(def, tpl, null, i, { he, en });
    areas.push(...r.areas); items.push(...r.items);
  });
  const fields: Record<string, any> = {};
  def.protocol_fields.forEach((f) => {
    if (f.default_value != null) fields[f.key] = f.default_value;
    if (f.default_value_ref?.startsWith('legal_texts.')) fields[f.key] = L(def.legal_texts[f.default_value_ref.slice(12)], def.pdf_locale);
  });
  if (o.property.address) fields.address = o.property.address;
  const dtField = def.protocol_fields.find((f) => f.type === 'datetime');
  if (dtField) fields[dtField.key] = o.date ?? nowLocal();
  const prefix = (def.key === 'tenant' ? 'TC' : def.key === 'contractor' ? 'HP' : def.key.slice(0, 2).toUpperCase());
  return {
    property_id: o.property.id, type_key: def.key, template_version: def.version, snapshot: def,
    inspection_type: o.inspection_type, ref_no: `${prefix}-${new Date().getFullYear()}-${String(o.seq).padStart(4, '0')}`,
    status: 'draft', layout_key: o.layout_key, date: (o.date ?? nowLocal()), fields, parties: o.parties, areas, items, entries: [], counters: {},
    attachments: [], photo_seq: 0,
    docs: def.document_blocks.map((b) => ({ key: b.key, title: b.title, subtitle: b.subtitle_template, version: b.version, sections: clone(b.sections), vars: {}, requires_ack: b.requires_acknowledgment, ack_roles: b.ack_signature_roles, block_until_ack: b.block_protocol_signature_until_ack, ack_text: b.ack_text_ref ? def.legal_texts[b.ack_text_ref] : undefined })),
    signatures: [], addenda: [], renders: [], log: [{ at: new Date().toISOString(), action: 'created' }], pdf_locale: def.pdf_locale,
  };
}

/** Next running ref for an entry type (DEF-001). Never reused, even after a delete. */
export function nextRef(p: Protocol, et: EntryType): { ref: string; counters: Record<string, number> } {
  const n = (p.counters[et.key] ?? 0) + 1;
  const digits = et.key === 'approved_change' ? 2 : 3;
  return { ref: `${et.ref_prefix}${String(n).padStart(digits, '0')}`, counters: { ...p.counters, [et.key]: n } };
}
export function newEntry(p: Protocol, et: EntryType, at: { area_id?: string | null; item_id?: string | null }, values: Record<string, any> = {}): { entry: Entry; counters: Record<string, number> } {
  const { ref, counters } = nextRef(p, et);
  const created_at = new Date().toISOString();
  const v: Record<string, any> = {};
  et.fields.forEach((f) => { if (f.default_value != null) v[f.key] = f.default_value; });
  return { entry: { id: uid(), type: et.key, area_id: at.area_id ?? null, item_id: at.item_id ?? null, ref, status: initialState(et), values: { ...v, ...values }, adhoc: [], created_at, raised_at: p.inspection_type, events: [{ id: uid(), at: created_at, type: 'created' }] }, counters };
}

/* ---------------- progress & checks ---------------- */
export const counts = (def: Def, it: Item) => it.result !== 'unset' && resultOpt(def, it.result)?.counts_as_done !== false;
export function areaProgress(p: Protocol, areaId: string) {
  const ids = new Set([areaId, ...descendants(p, areaId)]);
  const items = p.items.filter((i) => ids.has(i.area_id));
  return { done: items.filter((i) => counts(p.snapshot, i)).length, total: items.length };
}
export function descendants(p: Protocol, id: string): string[] {
  const kids = p.areas.filter((a) => a.parent_id === id).map((a) => a.id);
  return kids.flatMap((k) => [k, ...descendants(p, k)]);
}
export const photosOf = (p: Protocol, owner: Attachment['owner'], id: string, field?: string) => p.attachments.filter((a) => a.owner === owner && a.owner_id === id && (field ? a.field_key === field : !a.field_key)).sort((a, b) => a.sort - b.sort);
export const areaPath = (p: Protocol, id: string | null, loc = 'he'): string => {
  const a = p.areas.find((x) => x.id === id);
  if (!a) return '';
  const up = a.parent_id ? areaPath(p, a.parent_id, loc) : '';
  return up ? `${up} › ${L(a.labels, loc)}` : L(a.labels, loc);
};
export function orderedAreas(p: Protocol): Area[] {
  const out: Area[] = [];
  const walk = (parent: string | null) => p.areas.filter((a) => a.parent_id === parent).sort((a, b) => a.sort - b.sort).forEach((a) => { out.push(a); walk(a.id); });
  walk(null);
  return out;
}
export const depth = (p: Protocol, a: Area): number => (a.parent_id ? 1 + depth(p, p.areas.find((x) => x.id === a.parent_id)!) : 0);

export type Issue = { level: 'block' | 'warn'; text: string; to?: string };
export function entryMissing(def: Def, p: Protocol, e: Entry): string[] {
  const et = etOf(def, e.type);
  if (!et) return [];
  const out: string[] = [];
  et.fields.forEach((f) => {
    if (!f.required || f.archived || !visible(f, e.values) || f.type === 'computed' || f.type === 'signature') return;
    if (f.type === 'photo' || f.type === 'file') { if (!photosOf(p, 'entry', e.id, f.key).length) out.push(L(f.labels)); return; }
    if (empty(e.values[f.key])) out.push(L(f.labels));
  });
  const min = et.behavior.requires_photo ? Math.max(1, et.attachments?.min_photos ?? 1) : 0;
  if (min && photosOf(p, 'entry', e.id).length < min) out.push('תמונה');
  return out;
}
/** Everything that stands between the walkthrough and signing. 'block' items stop the signature. */
export function issues(p: Protocol): Issue[] {
  const def = p.snapshot, out: Issue[] = [];
  const unmarked = p.items.filter((i) => !counts(def, i));
  if (unmarked.length) out.push({ level: 'block', text: `${unmarked.length} פריטים לא סומנו (פריט שלא סומן לא נחשב תקין)` });
  const noteless = p.items.filter((i) => resultOpt(def, i.result)?.requires_note && !i.note?.trim() && !p.entries.some((e) => e.item_id === i.id));
  if (noteless.length) out.push({ level: 'block', text: `${noteless.length} פריטים מחייבים הערה או רשומה` });
  def.protocol_fields.forEach((f) => { if (f.required && !f.archived && empty(p.fields[f.key])) out.push({ level: 'block', text: `חסר בפרטים: ${L(f.labels)}`, to: 'details' }); });
  for (const a of p.areas) {
    const tpl = findAreaTpl(def, a.tpl ?? '');
    (tpl?.area_fields ?? []).forEach((f) => { if (f.required && empty(a.fields[f.key])) out.push({ level: 'block', text: `${L(a.labels)}: חסר ${L(f.labels)}`, to: `area/${a.id}` }); });
    if (a.wide_required && !photosOf(p, 'area', a.id).length) out.push({ level: 'block', text: `${L(a.labels)}: חסרה תמונה רחבה`, to: `area/${a.id}` });
  }
  for (const e of p.entries) {
    const miss = entryMissing(def, p, e);
    if (miss.length) out.push({ level: 'block', text: `${e.ref}: חסר ${miss.join(', ')}`, to: `entry/${e.id}` });
    if (e.reinspection === 'unset') out.push({ level: 'block', text: `${e.ref}: חסרה תוצאת בדיקה חוזרת`, to: `entry/${e.id}` });
    const et = etOf(def, e.type);
    if (et?.behavior.blocks_signature_if_open && !isFinal(et, e.status)) out.push({ level: 'block', text: `${e.ref} עדיין פתוח`, to: `entry/${e.id}` });
  }
  const roles = def.party_roles.filter((r) => r.signature_required);
  roles.forEach((r) => { if (!p.parties.some((x) => x.role === r.key)) out.push({ level: 'block', text: `חסר צד: ${L(r.labels)}`, to: 'parties' }); });
  p.docs.forEach((d) => { if (d.requires_ack && !d.ack) out.push({ level: d.block_until_ack ? 'block' : 'warn', text: `${L(d.title)} — טרם אושר ע״י ${d.ack_roles?.map((k) => L(def.party_roles.find((r) => r.key === k)?.labels)).join(', ')}`, to: `doc/${d.key}` }); });
  if (p.entries.some((e) => /[֐-׿]/.test(Object.values(e.values).filter((v) => typeof v === 'string').join(' '))) && p.pdf_locale === 'en')
    out.push({ level: 'warn', text: 'יש טקסט בעברית ברשומות, והדוח יוצא באנגלית. הטקסט יודפס כפי שהוקלד.' });
  return out;
}
export const requiredSigners = (p: Protocol) => {
  const roles = new Set(p.snapshot.party_roles.filter((r) => r.signature_required).map((r) => r.key));
  return p.parties.filter((x) => roles.has(x.role));
};
export const isLocked = (p: Protocol) => !!p.locked_at;
export function statusLabel(p: Protocol): { text: string; kind: 'pos' | 'warn' | 'info' | 'none' | 'neg' } {
  if (p.status === 'closed') return { text: 'סגור', kind: 'none' };
  if (p.locked_at) {
    const open = p.entries.filter((e) => { const et = etOf(p.snapshot, e.type); return et?.behavior.tracks_followup && !isFinal(et, e.status); }).length;
    return open ? { text: `נחתם · ${open} במעקב`, kind: 'info' } : { text: 'נחתם', kind: 'pos' };
  }
  if (p.status === 'draft') return { text: 'טיוטה', kind: 'none' };
  return issues(p).some((i) => i.level === 'block') ? { text: 'בסיור', kind: 'warn' } : { text: 'מוכן לחתימה', kind: 'pos' };
}

/* ---------------- variables in document blocks ---------------- */
export function docVars(p: Protocol, d: DocInstance): Record<string, string> {
  const def = p.snapshot;
  const party = (role: string) => p.parties.find((x) => x.role === role);
  const fopt = (k: string) => { const f = def.protocol_fields.find((x) => x.key === k); return f ? display(def, p, f, p.fields[k], 'en') : ''; };
  const auto: Record<string, string> = {
    'landlord.name': party('landlord')?.name ?? '', 'landlord.phone': party('landlord')?.phone ?? '', 'landlord.email': party('landlord')?.email ?? '',
    'repairs.name': party('repairs_contact')?.name ?? '', 'repairs.phone': party('repairs_contact')?.phone ?? '',
    'property.address': String(p.fields.address ?? ''), 'property.water_heater_type': fopt('water_heater_type'),
    'lease.start_date': p.fields.lease_start ? fmtDate(p.fields.lease_start, 'en') : '', 'guidelines.version': d.version,
    'settings.comment_window_days': String(def.settings.comment_window_days ?? ''),
  };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(auto)) if (v) out[k] = v;
  for (const [k, v] of Object.entries(d.vars ?? {})) if (v) out[k] = v;
  return out;
}
export const varsIn = (text: string) => [...new Set([...text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]))].filter((v) => v !== '...');
export const fill = (text: string, vars: Record<string, string>, blank = '__________') => text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, k) => vars[k] ?? blank);
export const fillLegal = (p: Protocol, key: string, loc: string) => fill(L(p.snapshot.legal_texts[key], loc), { 'settings.comment_window_days': String(p.snapshot.settings.comment_window_days ?? 7), n: String(p.snapshot.settings.comment_window_days ?? 7) }, '…');

/* ---------------- hashing ---------------- */
const sortKeys = (v: any): any => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
export async function sha256(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** Hash of what was signed: the content, not the history of reports printed from it. */
export const contentHash = (p: Protocol) => { const { renders, log, created_at, ...rest } = p as any; void renders; void log; void created_at; return sha256(JSON.stringify(sortKeys(rest))); };

/* ---------------- re-inspection / check-out ---------------- */
export function followUp(parent: Protocol, inspection_type: string, seq: number): Omit<Protocol, 'id'> {
  const def = clone(parent.snapshot);
  const it = def.inspection_types.find((x) => x.key === inspection_type);
  const compare = !!it?.compares_to;
  const idMap = new Map<string, string>();
  const areas = parent.areas.map((a) => { const id = uid(); idMap.set(a.id, id); return { ...clone(a), id }; }).map((a) => ({ ...a, parent_id: a.parent_id ? idMap.get(a.parent_id) ?? null : null }));
  const items: Item[] = compare ? parent.items.map((i) => ({ ...clone(i), id: uid(), area_id: idMap.get(i.area_id)!, result: resultSet(def).default ?? 'unset', note: '', prev_result: i.result, prev_note: i.note })) : [];
  const carried: Entry[] = parent.entries.filter((e) => {
    const et = etOf(def, e.type);
    return et?.behavior.carry_to_next_protocol && !isFinal(et, e.status);
  }).map((e) => ({ ...clone(e), id: uid(), area_id: e.area_id ? idMap.get(e.area_id) ?? null : null, item_id: null, root_id: e.root_id ?? e.id, source_protocol: parent.id, reinspection: compare ? undefined : 'unset', events: [{ id: uid(), at: new Date().toISOString(), type: 'created' as const, comment: `הועבר מ־${parent.ref_no}` }] }));
  const prefix = parent.ref_no.split('-')[0];
  return {
    property_id: parent.property_id, type_key: parent.type_key, template_version: parent.template_version, snapshot: def,
    inspection_type, ref_no: `${prefix}-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}`, status: 'draft', layout_key: parent.layout_key, date: nowLocal(),
    fields: clone(parent.fields), parties: clone(parent.parties).map((x) => ({ ...x, present: false })), areas, items, entries: carried, counters: clone(parent.counters),
    attachments: [], photo_seq: 0, docs: [], signatures: [], addenda: [], renders: [], log: [{ at: new Date().toISOString(), action: 'created', detail: `מתוך ${parent.ref_no}` }],
    parent_id: parent.id, pdf_locale: parent.pdf_locale,
  };
}
export const REINSPECTION: Opt[] = [
  { key: 'fixed', labels: { he: 'תוקן ומקובל', en: 'Fixed – accepted' }, color: '#2E7D32' },
  { key: 'partial', labels: { he: 'תוקן חלקית', en: 'Partially fixed' }, color: '#F9A825' },
  { key: 'not_fixed', labels: { he: 'לא תוקן', en: 'Not fixed' }, color: '#C62828' },
  { key: 'new_damage', labels: { he: 'נזק חדש', en: 'New damage' }, color: '#6A1B9A' },
];

/* ---------------- template editing helpers ---------------- */
export const keyify = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'k_' + uid().slice(0, 6);
export const newKey = (prefix: string) => `${prefix}_${uid().slice(0, 6)}`;
export const cloneDef = clone;
