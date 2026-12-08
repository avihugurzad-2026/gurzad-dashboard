import type { ReactNode } from 'react';

/** Tiny markdown: "- " bullets, **bold**, and missing variables highlighted. */
export function Md({ text, dir = 'ltr' }: { text: string; dir?: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = []; let ul: ReactNode[] = [];
  const inline = (s: string, k: number) => s.split(/(\*\*[^*]+\*\*|\u0000)/g).map((part, i) => part === '\u0000' ? <mark key={`${k}-${i}`} className="ho-var">______</mark> : part.startsWith('**') ? <b key={`${k}-${i}`}>{part.slice(2, -2)}</b> : part);
  lines.forEach((l, i) => { if (/^\s*-\s+/.test(l)) ul.push(<li key={i}>{inline(l.replace(/^\s*-\s+/, ''), i)}</li>); else { if (ul.length) { out.push(<ul key={'u' + i}>{ul}</ul>); ul = []; } if (l.trim()) out.push(<p key={i}>{inline(l, i)}</p>); } });
  if (ul.length) out.push(<ul key="u-end">{ul}</ul>);
  return <div className="ho-mdv" dir={dir}>{out}</div>;
}
