import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { easeOut } from './kit';
import { money, monthLong, monthName } from '../lib/format';

// transform-only bar growth (GPU) instead of animating y/height attributes
const grow = { transformBox: 'fill-box', transformOrigin: 'bottom' } as const;

/** Bars: solid = actual, hatched = second series stacked above (e.g. expense vs income, forecast). */
export function BarChart({ data, aLabel, bLabel, height = 190, width = 520 }: { data: { month: string; a: number; b?: number }[]; aLabel: string; bLabel?: string; height?: number; width?: number }) {
  const id = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const W = width, H = height, padB = 26, padT = 12;
  const max = Math.max(1, ...data.map((d) => Math.max(d.a, d.b ?? 0)));
  const slot = W / data.length;
  const bw = Math.min(34, slot * 0.34);
  const y = (v: number) => padT + (H - padB - padT) * (1 - v / max);
  const cur = hover ?? data.length - 1;
  return (
    <div>
      <div className="spread" style={{ marginBottom: 10 }}>
        <div className="legend">
          <span><i style={{ background: 'var(--chart-1)' }} />{aLabel}</span>
          {bLabel && <span><i style={{ background: `repeating-linear-gradient(-45deg, var(--chart-2) 0 2px, transparent 2px 4px)`, border: '1px solid var(--chart-2)' }} />{bLabel}</span>}
        </div>
        <div className="meta num" aria-live="polite">
          {data[cur] && <>{monthName(data[cur].month)} · {money(data[cur].a)}{bLabel && data[cur].b != null ? ` / ${money(data[cur].b!)}` : ''}</>}
        </div>
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${aLabel}${bLabel ? ' מול ' + bLabel : ''} לפי חודש`} style={{ direction: 'ltr' }}>
        <defs>
          <pattern id={`h${id}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--surface-3)" />
            <rect width="2.4" height="6" fill="var(--chart-2)" />
          </pattern>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((t) => <line key={t} x1="0" x2={W} y1={y(max * t)} y2={y(max * t)} stroke="var(--line)" strokeDasharray="2 5" />)}
        {data.map((d, i) => {
          const cx = W - (slot * i + slot / 2); // RTL: oldest month on the right, newest on the left
          const two = d.b != null;
          const ax = two ? cx + 2 : cx - bw / 2;
          return (
            <g key={d.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} style={{ outline: 'none' }} opacity={hover == null || hover === i ? 1 : 0.55}>
              <rect x={cx - slot / 2} y="0" width={slot} height={H} fill="transparent" />
              <motion.rect x={ax} y={y(d.a)} height={Math.max(0, y(0) - y(d.a))} width={bw} rx="7" fill="var(--chart-1)" style={grow} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.32, ease: easeOut, delay: 0.04 + i * 0.025 }} />
              {two && <motion.rect x={cx - bw - 2} y={y(d.b!)} height={Math.max(0, y(0) - y(d.b!))} width={bw} rx="7" fill={`url(#h${id})`} style={grow} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.32, ease: easeOut, delay: 0.06 + i * 0.025 }} />}
              <text x={cx} y={H - 6} textAnchor="middle" style={i === cur ? { fill: 'var(--ink)', fontWeight: 500 } : undefined}>{monthName(d.month)}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function Spark({ values, width = 96, height = 30 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values), min = Math.min(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [width - (i / (values.length - 1)) * width, height - 3 - ((v - min) / span) * (height - 6)]);
  const dPath = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ direction: 'ltr', overflow: 'visible' }}>
      <motion.path d={dPath} fill="none" stroke="var(--chart-2)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, ease: easeOut, delay: 0.1 }} />
      <circle cx={last[0]} cy={last[1]} r="3.2" fill="var(--chart-1)" />
    </svg>
  );
}

/** Dot-matrix strip (inspiration: health dashboard). One dot column per value. */
export function DotStrip({ values, rows = 5 }: { values: number[]; rows?: number }) {
  const max = Math.max(1, ...values);
  return (
    <div aria-hidden style={{ display: 'grid', gridAutoFlow: 'column', gridTemplateRows: `repeat(${rows}, 5px)`, gap: 3, direction: 'rtl', justifyContent: 'start' }}>
      {values.flatMap((v, c) => Array.from({ length: rows }, (_, r) => {
        const on = rows - r <= Math.max(1, Math.round((v / max) * rows));
        return <i key={`${c}-${r}`} style={{ width: 5, height: 5, borderRadius: '50%', background: 'currentColor', opacity: on ? 0.95 : 0.22 }} />;
      }))}
    </div>
  );
}

/* ================= v4 charts (look inspired by Bklit UI, drawn here: RTL, no extra packages) ================= */
const compactIls = new Intl.NumberFormat('he-IL', { notation: 'compact', maximumFractionDigits: 1 });
const axisLabel = (v: number) => (money(1).includes('•') ? '' : compactIls.format(v));

/** The element's width in px, so text and dots keep their size on every screen. */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setW(el.clientWidth); };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
/** Monotone curve: never swings past the real points. */
function curve(p: [number, number][]) {
  return p.map(([x, y], i) => {
    if (!i) return `${x} ${y}`;
    const m = (x + p[i - 1][0]) / 2;
    return `C${m} ${p[i - 1][1]} ${m} ${y} ${x} ${y}`;
  }).join(' ');
}
/** Round axis steps covering lo..hi. */
function ticksFor(lo: number, hi: number) {
  const raw = (hi - lo || 1) / 3, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * 0.999; v += step) out.push(Math.round(v));
  return out;
}

export type BandPoint = { month: string; a: number; b?: number };
/** Two lines with the hatched distance between them: income (filled dots) and expenses (hollow dots).
    Without `b` the hatch runs down to zero. Oldest month on the right, newest on the left. */
export function BandChart({ data, aLabel, bLabel, netLabel, height = 230 }: { data: BandPoint[]; aLabel: string; bLabel?: string; netLabel?: string; height?: number }) {
  const id = useId().replace(/:/g, '');
  const [ref, W] = useWidth(600);
  const [hover, setHover] = useState<number | null>(null);
  const H = height, padL = 46, padR = 22, padT = 16, padB = 30;
  const two = !!bLabel;
  const all = data.flatMap((d) => (two ? [d.a, d.b ?? 0] : [d.a]));
  const min = Math.min(...all), max = Math.max(...all, 1);
  const ticks = ticksFor(two && min > max * 0.45 ? min * 0.9 : Math.min(0, min), max);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const x = (i: number) => W - padR - (data.length < 2 ? (W - padL - padR) / 2 : (i * (W - padL - padR)) / (data.length - 1));
  const y = (v: number) => padT + (H - padT - padB) * (1 - (v - lo) / (hi - lo || 1));
  const A = data.map((d, i) => [x(i), y(d.a)] as [number, number]);
  const B = data.map((d, i) => [x(i), y(two ? d.b ?? 0 : Math.max(0, lo))] as [number, number]);
  const area = `M${curve(A)} L${curve([...B].reverse())} Z`;
  const cur = hover == null ? null : data[hover];
  const slot = data.length < 2 ? W : (W - padL - padR) / (data.length - 1);
  const dots = [...(two ? B.map((p, i) => ({ p, i, hollow: true })) : []), ...A.map((p, i) => ({ p, i, hollow: false }))];
  return (
    <div ref={ref} className="band" onMouseLeave={() => setHover(null)}>
      <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${aLabel}${bLabel ? ' מול ' + bLabel : ''} לפי חודש`} style={{ direction: 'ltr' }}>
        <defs>
          <pattern id={`b${id}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="1.3" height="7" fill="var(--hatch)" /></pattern>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W - 6} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray={t === 0 ? undefined : '3 5'} />
            <text x={padL - 10} y={y(t) + 4} textAnchor="end">{axisLabel(t)}</text>
          </g>
        ))}
        <motion.path d={area} fill={`url(#b${id})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, ease: easeOut }} />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} stroke="var(--chart-1)" strokeWidth="1" />}
        {dots.map(({ p, i, hollow }) => (
          <circle key={`${hollow}${i}`} cx={p[0]} cy={p[1]} r={hover === i ? 6 : 4.5} fill={hollow ? 'var(--paper)' : 'var(--chart-1)'} stroke="var(--chart-1)" strokeWidth={hollow ? 2 : 0} />
        ))}
        {data.map((d, i) => (
          <g key={d.month}>
            <text x={x(i)} y={H - 8} textAnchor="middle" style={i === (hover ?? data.length - 1) ? { fill: 'var(--ink)', fontWeight: 500 } : undefined}>{monthName(d.month)}</text>
            <rect x={x(i) - slot / 2} y="0" width={slot} height={H} fill="transparent" tabIndex={0} role="img"
              aria-label={`${monthLong(d.month)}: ${aLabel} ${money(d.a)}${two ? `, ${bLabel} ${money(d.b ?? 0)}` : ''}`}
              onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} style={{ outline: 'none' }} />
          </g>
        ))}
      </svg>
      {cur && hover != null && (
        <div className="band-tip" style={{ left: Math.min(Math.max(x(hover), 92), W - 92), top: Math.max(4, Math.min(A[hover][1], B[hover][1]) - 12) }}>
          <span className="meta">{monthLong(cur.month)}</span>
          <span><i className="k-a" />{aLabel}<b>{money(cur.a)}</b></span>
          {two && <span><i className="k-b" />{bLabel}<b>{money(cur.b ?? 0)}</b></span>}
          {two && netLabel && <span className="net">{netLabel}<b className={cur.a < (cur.b ?? 0) ? 'neg' : ''}><bdi>{money(cur.a - (cur.b ?? 0))}</bdi></b></span>}
        </div>
      )}
    </div>
  );
}
export function BandLegend({ a, b }: { a: string; b?: string }) {
  return <div className="legend band-legend"><span><i className="k-a" />{a}</span>{b && <span><i className="k-b" />{b}</span>}</div>;
}

/** Half gauge towards a goal. */
export function Gauge({ value, max, children, label }: { value: number; max: number; children?: ReactNode; label: string }) {
  const ratio = max > 0 ? value / max : 0;
  const d = 'M154 88 A74 74 0 0 0 6 88'; // starts on the right and fills towards the left (RTL)
  return (
    <div className="gauge" role="progressbar" aria-label={label} aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
      <svg viewBox="0 0 160 94" aria-hidden>
        <path d={d} fill="none" stroke="var(--surface-3)" strokeWidth="4" strokeLinecap="round" />
        {ratio > 0 && <motion.path d={d} fill="none" stroke="var(--chart-1)" strokeWidth="7" strokeLinecap="round" initial={{ pathLength: 0 }} animate={{ pathLength: Math.min(1, ratio) }} transition={{ duration: 0.7, ease: easeOut, delay: 0.1 }} />}
      </svg>
      <div className="gauge-in"><span className="gauge-pct"><bdi>{Math.round(ratio * 100)}%</bdi></span>{children}</div>
    </div>
  );
}

/** Thin paired bars per category: actual next to budget. Over budget is marked by colour and by the line under the chart. */
export function PairBars({ rows, height = 130 }: { rows: { label: string; value: number; target?: number }[]; height?: number }) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(1, ...rows.flatMap((r) => [r.value, r.target ?? 0]));
  const cur = on == null ? null : rows[on];
  return (
    <div className="pairs">
      <div className="pairs-read meta" aria-live="polite">{cur && <>{cur.label} · {money(cur.value)}{cur.target ? ` מתוך ${money(cur.target)}` : ''}</>}</div>
      <div className="pairs-row" style={{ height }}>
        {rows.map((r, i) => (
          <button key={r.label} type="button" className="pair" onMouseEnter={() => setOn(i)} onMouseLeave={() => setOn(null)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} onClick={() => setOn(i)}
            aria-label={`${r.label}: ${money(r.value)}${r.target ? ` מתוך ${money(r.target)}` : ''}`}>
            <motion.i className={r.target && r.value > r.target ? 'over' : ''} style={{ height: `${(r.value / max) * 100}%`, transformOrigin: 'bottom' }} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.32, ease: easeOut, delay: i * 0.03 }} />
            {!!r.target && <motion.i className="target" style={{ height: `${(r.target / max) * 100}%`, transformOrigin: 'bottom' }} initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.32, ease: easeOut, delay: 0.03 + i * 0.03 }} />}
          </button>
        ))}
      </div>
      <div className="pairs-labels" aria-hidden>{rows.map((r) => <span key={r.label}>{r.label}</span>)}</div>
    </div>
  );
}

/** Digits roll into place once, when the screen opens. The number itself is one left-to-right run, so it never flips in Hebrew. */
export function RollNum({ children }: { children: string }) {
  const m = children.match(/-?\d[\d,.]*/);
  if (!m) return <bdi>{children}</bdi>;
  const minus = children.includes('-') && !m[0].startsWith('-');
  const digits = (minus ? '-' : '') + m[0];
  return (
    <span role="img" aria-label={children}>
      <span className="roll ltr" aria-hidden>{[...digits].map((c, i) => <i key={i} style={{ animationDelay: `${i * 45}ms` }}>{c}</i>)}</span>
      {children.includes('₪') && <span className="roll-unit" aria-hidden>₪</span>}
    </span>
  );
}
