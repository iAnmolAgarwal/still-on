/** The few parts every card is made of. */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Status } from './model';
import night from './word-on-dark.svg';
import day from './word-on-light.svg';

const PATHS = {
  check: <path d="M4 10.5l4 4 8-9" />, clock: <><circle cx="10" cy="10" r="7" /><path d="M10 6v4.3l2.8 1.7" /></>,
  link: <><path d="M8.5 11.5a3 3 0 0 0 4.3 0l2.4-2.4a3 3 0 0 0-4.3-4.3l-1 1" /><path d="M11.5 8.5a3 3 0 0 0-4.300 0l-2.400 2.400a3 3 0 0 0 4.300 4.300l1-1" /></>,
  flag: <path d="M5 17.5V3.5h9.5l-2 3.5 2 3.5H5" />, days: <><rect x="3" y="4.5" width="14" height="12.5" rx="2.5" /><path d="M3 8.5h14M7 2.5v3.5M13 2.5v3.5" /></>,
  people: <><circle cx="7.5" cy="7" r="3" /><path d="M2 16.5c.5-3 2.700-4.5 5.5-4.5s5 1.5 5.5 4.5M13 4.200a3 3 0 0 1 0 5.600M15 12.400c1.700.6 2.700 2 3 4.100" /></>,
  coin: <><circle cx="10" cy="10" r="7" /><path d="M12.5 7.400a3.300 3.300 0 1 0 0 5.200M6.5 9.200h4M6.5 11h4" /></>,
  steps: <path d="M3 4.5h6M6 10h6M11 15.5h6" />, compare: <path d="M4 3.5v13M10 3.5v13M16 3.5v13" />, late: <><circle cx="10" cy="10" r="7" /><path d="M10 6v4.700M10 13.600v.1" /></>,
  dash: <path d="M5 10h10" />, sum: <path d="M4 7h12M4 13h12" />, send: <path d="M3.5 10h12M11 5.5l4.5 4.5-4.5 4.5" />, lock: <><rect x="4.5" y="9" width="11" height="8" rx="2" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></>,
  sun: <><circle cx="10" cy="10" r="3.4" /><path d="M10 2.200v1.800M10 16v1.800M2.200 10h1.800M16 10h1.800M4.500 4.500l1.300 1.300M14.200 14.200l1.300 1.300M4.500 15.500l1.300-1.300M14.200 5.800l1.300-1.300" /></>, moon: <path d="M16.500 11.800A7 7 0 0 1 8.200 3.500a7 7 0 1 0 8.300 8.300z" />,
  undo: <path d="M7 4.5L3.5 8 7 11.5M4 8h7.500a4 4 0 0 1 0 8H8" />, no: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />, save: <path d="M10 3v9M6 8.5l4 4 4-4M4 16.5h12" />, log: <path d="M4 5h.1M4 10h.1M4 15h.1M8 5h8.5M8 10h8.5M8 15h8.5" />,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 16 }: { name: IconName; size?: number }) => <svg className="ico" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">{PATHS[name]}</svg>;

/** The day face: two punched calendar holes. It always stands beside a status that is already written out. */
export function Face({ mood }: { mood: Status }) {
  return <svg className={`face ${mood}`} viewBox="0 0 30 18" width="30" height="18" aria-hidden="true"><defs><linearGradient id="dent" x1="0" y1="0" x2="0" y2="1"><stop className="dent-a" offset=".25" /><stop className="dent-b" offset="1" /></linearGradient></defs>{
    mood === 'yes' ? <path d="M3 12q4.5-7.5 9 0M18 12q4.5-7.5 9 0" />
      : mood === 'idle' ? <path d="M3 7q4.5 6 9 0M18 7q4.5 6 9 0" />
        : mood === 'if' ? <><rect x="5" y="1" width="6.5" height="15" rx="3.25" /><rect x="19" y="5.5" width="6.5" height="9" rx="3.25" /></>
          : <><rect x="5" y="2" width="6.5" height="14" rx="3.25" /><rect x="18.5" y="2" width="6.5" height="14" rx="3.25" /></>}</svg>;
}

const SIGN: Record<Status, IconName> = { idle: 'dash', waiting: 'clock', if: 'link', yes: 'check' };
export const Badge = ({ status, children }: { status: Status; children: ReactNode }) => <span className={`badge ${status}`}><Icon name={SIGN[status]} size={14} />{children}</span>;
export const Sign = ({ status }: { status: Status }) => <Icon name={SIGN[status]} size={15} />;

export function Card({ icon, title, detail, className = '', children }: { icon: IconName; title: string; detail?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return <section className={`card ${className}`} aria-labelledby={id}><header><span className="tileicon"><Icon name={icon} /></span><h2 id={id}>{title}</h2>{detail && <div className="detail">{detail}</div>}</header>{children}</section>;
}
/** A window on top of the page. Escape and the button close it. */
export function Sheet({ label, wide, close, children, end = 'Close' }: { label: string; wide?: boolean; close: () => void; children: ReactNode; end?: string }) {
  const box = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { box.current?.showModal(); }, []);
  return <dialog ref={box} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }}><h2 id={id}>{label}</h2>{children}<Button kind="line" className="btn line end" onClick={close}>{end}</Button></dialog>;
}
export function Tile({ icon, label, figure, of, note, tone }: { icon: IconName; label: ReactNode; figure: string; of?: string; note: string; tone?: 'late' | 'yes' }) {
  return <div className={`tile ${tone ? `loud felt ${tone}` : ''}`}><dt><Icon name={icon} size={15} /><span>{label}</span></dt><dd><b>{figure}</b>{of && <span>{of}</span>}</dd>{note && <dd className="context">{note}</dd>}</div>;
}
export const Button = ({ kind = 'quiet', off, children, ...more }: { kind?: 'main' | 'quiet' | 'line' | 'ghost' | 'link'; off?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) =>
  <button type="button" className={`btn ${kind}`} {...more} disabled={off}>{children}</button>;
export const Avatar = ({ name, status }: { name: string; status: Status }) => <i className={`avatar ${status}`} aria-hidden="true">{name.charAt(0)}</i>;
/** The logo is a name, not a control. The page shows the one that suits its look. */
export const Logo = () => <><img className="logo day" src={day} alt="Still On" /><img className="logo night" src={night} alt="Still On" /></>;
