import { useEffect, useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import type { Rec } from '../../data/types';
import { propertyFileUrl, store, uploadPropertyFile } from '../../data/store';
import { longDate, today } from '../../lib/format';
import { Card, CardHead } from '../../ui/kit';
import { useToast } from '../../ui/overlay';
import { useFileDrop } from '../../ui/drop';
import './lease-terms.css';

/** Plans and property documents, kept on the property record (files[]), under <workspace>/<property>/plans/. */
const KINDS: [string, string][] = [
  ['plan', 'תכנית דירה'], ['floor', 'תכנית קומה / מגרש'], ['permit', 'היתר בנייה / טופס 4'], ['tabu', 'נסח טאבו'],
  ['purchase', 'חוזה רכישה'], ['insurance', 'ביטוח'], ['spec', 'מפרט טכני'], ['other', 'אחר'],
];
type F = { id: string; kind: string; path?: string; url?: string; name: string; mime: string; added: string };
const uid = () => Math.random().toString(36).slice(2, 10);

function Thumb({ f }: { f: F }) {
  const [url, setUrl] = useState(f.url ?? '');
  useEffect(() => { let live = true; if (!f.url && f.path && f.mime.startsWith('image/')) void propertyFileUrl(f.path).then((u) => live && setUrl(u)); return () => { live = false; }; }, [f.url, f.path, f.mime]);
  return f.mime.startsWith('image/') && url ? <img src={url} alt="" className="pf-img" /> : <span className="pf-icon"><FileText size={18} /></span>;
}

export function PropertyFiles({ p }: { p: Rec }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState('plan');
  const [busy, setBusy] = useState(false);
  const files: F[] = p.files ?? [];
  const add = async (list: FileList | null, k = kind) => {
    if (!list?.length) return;
    setBusy(true);
    const out = [...(store.all('properties').find((x) => x.id === p.id)?.files ?? files)];
    try {
      for (const f of Array.from(list)) {
        const r = await uploadPropertyFile(f, p.id, 'plans', 3000); // plans need detail
        out.push({ id: uid(), kind: k, path: r.path, url: r.url, name: f.name, mime: r.mime, added: today() });
      }
      store.update('properties', p.id, { files: out });
      toast(list.length > 1 ? `${list.length} קבצים נשמרו` : 'הקובץ נשמר בנכס');
    } catch { toast('ההעלאה נכשלה. נסה שוב.'); }
    setBusy(false);
  };
  const open = async (f: F) => { const u = f.url || (f.path ? await propertyFileUrl(f.path) : ''); if (u) window.open(u, '_blank', 'noopener'); };
  const del = (id: string) => { const prev = files; store.update('properties', p.id, { files: files.filter((x) => x.id !== id) }); toast('הקובץ הוסר', () => store.update('properties', p.id, { files: prev })); };
  const { over, bind } = useFileDrop((fl) => void add(fl));
  const groups = KINDS.map(([k, l]) => [k, l, files.filter((f) => f.kind === k)] as const).filter(([, , l]) => l.length);

  return (
    <Card className="lg-12">
      <CardHead title="תכניות ומסמכי הנכס" sub="תכנית הדירה, היתרים, טאבו, חוזה רכישה, ביטוח" />
      {groups.map(([k, l, list]) => (
        <div key={k} className="pf-group">
          <div className="meta">{l}</div>
          <div className="lt-files" style={{ marginTop: 4 }}>
            {list.map((f) => (
              <div key={f.id} className="lt-file">
                <button className="lt-file-open" onClick={() => void open(f)}><Thumb f={f} /><span>{f.name}</span><small className="meta">{longDate(f.added)}</small></button>
                <button className="icon-btn" aria-label="הסרת הקובץ" onClick={() => del(f.id)}><X size={15} /></button>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="chips" style={{ margin: '12px 0 8px' }}>{KINDS.map(([k, l]) => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}</div>
      <button className={`lt-drop${over ? ' drop-over' : ''}`} style={{ width: '100%' }} {...bind} onClick={() => input.current?.click()} disabled={busy}>
        <Upload size={16} /><span>{busy ? 'מעלה…' : `${KINDS.find(([k]) => k === kind)?.[1]}: גוררים לכאן או לוחצים לבחירה`}</span>
      </button>
      <input ref={input} type="file" accept="application/pdf,image/*,.dwg,.dxf,.doc,.docx" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
    </Card>
  );
}
