import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, type LucideIcon } from 'lucide-react';
import { haptic } from '../lib/pwa';
import { Sheet } from './overlay';

export type SwapItem = { key: string; label: string; icon: LucideIcon; group: string };
const LONG_PRESS = 480;

/** Long press on touch, right click with a mouse (or the keyboard's menu key): both call `onOpen`.
    A drag or a scroll cancels the press, and the tap that ends it does not also open the card's link. */
export function LongPress({ className, onOpen, children }: { className: string; onOpen: (at: { x: number; y: number } | null) => void; children: ReactNode }) {
  const timer = useRef(0);
  const start = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  const touch = useRef(false);
  const [held, setHeld] = useState(false);
  const stop = () => { clearTimeout(timer.current); setHeld(false); };
  useEffect(() => {
    const s = () => stop();
    window.addEventListener('scroll', s, { passive: true });
    return () => { clearTimeout(timer.current); window.removeEventListener('scroll', s); };
  }, []);
  return (
    <div className={`${className} swap${held ? ' held' : ''}`}
      onPointerDown={(e) => {
        fired.current = false;
        touch.current = e.pointerType !== 'mouse';
        if (!touch.current || !e.isPrimary) { stop(); return; }
        start.current = { x: e.clientX, y: e.clientY };
        setHeld(true);
        timer.current = window.setTimeout(() => { fired.current = true; setHeld(false); haptic(12); onOpen(null); }, LONG_PRESS);
      }}
      onPointerMove={(e) => { if (touch.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) stop(); }}
      onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
      onClickCapture={(e) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (touch.current && (fired.current || e.nativeEvent instanceof PointerEvent && (e.nativeEvent as PointerEvent).pointerType === 'touch')) return; // Android sends this too, the timer handles it
        const r = e.currentTarget.getBoundingClientRect();
        onOpen(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.right - 24, y: r.top + 48 });
      }}>
      {children}
    </div>
  );
}

/** The choices: a small menu at the pointer, or a sheet from the bottom on touch (`at` is null). */
export function SwapMenu({ open, at, items, current, elsewhere, onPick, onReset, onClose }: {
  open: boolean; at: { x: number; y: number } | null; items: SwapItem[]; current: string; elsewhere: string[];
  onPick: (key: string) => void; onReset?: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: -9999, top: 0 });
  const pop = open && !!at;
  useLayoutEffect(() => {
    if (!pop || !ref.current) return;
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    setPos({ left: Math.max(8, Math.min(at!.x - w, innerWidth - w - 8)), top: Math.max(8, Math.min(at!.y, innerHeight - h - 8)) });
  }, [pop, at]);
  useEffect(() => {
    if (!pop) return;
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); onClose(); return; }
      if (!/^(Arrow(Up|Down)|Home|End)$/.test(e.key)) return;
      e.preventDefault();
      const all = [...ref.current!.querySelectorAll<HTMLElement>('button')], i = all.indexOf(document.activeElement as HTMLElement);
      all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    };
    const y0 = window.scrollY;
    const scrolled = () => { if (Math.abs(window.scrollY - y0) > 40) onClose(); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', onClose);
    window.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key);
      window.removeEventListener('resize', onClose); window.removeEventListener('scroll', scrolled);
      back?.focus?.({ preventScroll: true });
    };
  }, [pop, onClose]);

  const groups = [...new Set(items.map((i) => i.group))];
  const list = groups.map((g) => (
    <div key={g} role="group" aria-label={g}>
      <div className="swap-group" aria-hidden>{g}</div>
      {items.filter((i) => i.group === g).map((i) => (
        <button key={i.key} type="button" role={pop ? 'menuitemradio' : 'radio'} aria-checked={i.key === current} className="swap-item" onClick={() => onPick(i.key)}>
          <i.icon size={17} /><span>{i.label}</span>
          {i.key === current ? <Check size={16} /> : elsewhere.includes(i.key) ? <small>יתחלפו ביניהם</small> : null}
        </button>
      ))}
    </div>
  ));
  const reset = onReset && <button type="button" role={pop ? 'menuitem' : undefined} className="swap-item reset" onClick={onReset}>להחזיר את שלושת הכרטיסים לברירת המחדל</button>;
  return (
    <>
      {pop && createPortal(<div ref={ref} className="swap-menu" role="menu" aria-label="מה יוצג בכרטיס" style={pos} onContextMenu={(e) => e.preventDefault()}>{list}{reset}</div>, document.body)}
      <Sheet open={open && !at} onClose={onClose} title="מה יוצג כאן?"><div className="sheet-body"><div role="radiogroup" aria-label="מה יוצג בכרטיס">{list}</div>{reset}</div></Sheet>
    </>
  );
}
