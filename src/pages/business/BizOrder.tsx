import { useEffect, useRef, useState } from 'react';
import { Reorder, useDragControls } from 'motion/react';
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import type { Rec } from '../../data/types';
import { store, useCollection } from '../../data/store';
import { Sheet } from '../../ui/overlay';

/** Save the order on the records themselves (`sort`), so it is the same on every device. Only what moved is written. */
function saveOrder(ids: string[]) {
  ids.forEach((id, i) => { const b = store.get('businesses', id); if (b && b.sort !== i) store.update('businesses', id, { sort: i }); });
}

/** Arrange the businesses: drag by the handle, or the arrows. Every screen that lists them follows (useCollection). */
export function BizOrderSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const businesses = useCollection('businesses');
  const [ids, setIds] = useState<string[]>([]);
  const latest = useRef(ids);
  const dragging = useRef(false);
  const set = (next: string[]) => { latest.current = next; setIds(next); };
  useEffect(() => { if (!dragging.current) set(businesses.map((b) => b.id)); }, [businesses]);

  const move = (i: number, by: number) => {
    const next = [...latest.current];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set(next); saveOrder(next);
  };
  const rows = ids.map((id) => businesses.find((b) => b.id === id)).filter((b): b is Rec => !!b);

  return (
    <Sheet open={open} onClose={onClose} title="סדר העסקים">
      <div className="sheet-body">
        <p className="sub" style={{ marginBottom: 14 }}>גוררים מהידית או לוחצים על החצים. הסדר נשמר מיד, והעסק הראשון הוא זה שנפתח בכניסה לעסקים.</p>
        <Reorder.Group axis="y" values={rows.map((b) => b.id)} onReorder={set} className="order-list">
          {rows.map((b, i) => (
            <Row key={b.id} biz={b} first={i === 0} last={i === rows.length - 1} onMove={(by) => move(i, by)}
              onDrag={(on) => { dragging.current = on; if (!on) saveOrder(latest.current); }} />
          ))}
        </Reorder.Group>
      </div>
    </Sheet>
  );
}

function Row({ biz, first, last, onMove, onDrag }: { biz: Rec; first: boolean; last: boolean; onMove: (by: number) => void; onDrag: (on: boolean) => void }) {
  const drag = useDragControls();
  return (
    <Reorder.Item value={biz.id} className="order-row" dragListener={false} dragControls={drag} onDragStart={() => onDrag(true)} onDragEnd={() => onDrag(false)}>
      <span className="order-grip" aria-hidden onPointerDown={(e) => { e.preventDefault(); drag.start(e); }}><GripVertical size={18} /></span>
      <span className="order-name">{biz.name}</span>
      <button className="icon-btn bare" disabled={first} onClick={() => onMove(-1)} aria-label={`להזיז את ${biz.name} למעלה`}><ChevronUp size={18} /></button>
      <button className="icon-btn bare" disabled={last} onClick={() => onMove(1)} aria-label={`להזיז את ${biz.name} למטה`}><ChevronDown size={18} /></button>
    </Reorder.Item>
  );
}
