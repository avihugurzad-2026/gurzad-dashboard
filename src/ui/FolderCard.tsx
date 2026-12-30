import type { CSSProperties, ReactNode } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { rise } from './kit';

const MotionLink = motion.create(Link);

/** An area as a folder: frosted front, two papers peeking out. The bars on the front paper are the area's real months. */
export function FolderCard({ to, title, sub, tone, icon: Icon, value, bars = [] }: { to: string; title: string; sub: ReactNode; tone: string; icon: LucideIcon; value?: string; bars?: number[] }) {
  const max = Math.max(...bars, 0);
  return (
    <MotionLink to={to} variants={rise} className="folder" style={{ '--tone': tone } as CSSProperties}>
      <span className="paper back" aria-hidden><i /><i /><i /></span>
      <span className="paper front" aria-hidden>
        {value ? <b>{value}</b> : <Icon size={20} />}
        {max > 0 ? <span className="paper-bars">{bars.map((v, i) => <i key={i} style={{ height: `${Math.max(6, (Math.max(0, v) / max) * 100)}%` }} />)}</span> : <><i /><i /></>}
      </span>
      <span className="folder-front"><span className="folder-title"><Icon size={16} />{title}</span><span className="folder-sub">{sub}</span></span>
    </MotionLink>
  );
}
