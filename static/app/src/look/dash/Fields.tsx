/** The fields an offer is written down with. */
import type { Option } from '../core';
import type { Names } from '../words';
import { Icon } from './ui';

const HURT: [Option['hurt'], string][] = [[1, 'Barely'], [3, 'Somewhat'], [5, 'Badly']];
export function Hurt({ value, set, name }: { value: Option['hurt']; set: (n: Option['hurt']) => void; name: string }) {
  return <fieldset className="hurt"><legend>How much would it hurt?</legend>{HURT.map(([n, t]) => <label key={n} className={value === n ? 'on' : ''}><input type="radio" name={name} checked={value === n} onChange={() => set(n)} />{t}</label>)}</fieldset>;
}
export function Step({ label, value, min = 1, max, set }: { label: string; value: number; min?: number; max: number; set: (n: number) => void }) {
  return <div role="group" aria-label={label}><span className="as-label">{label}</span><div className="step"><button type="button" aria-label="One day less" disabled={value <= min} onClick={() => set(value - 1)}><Icon name="dash" size={14} /></button><output>{value}</output><button type="button" aria-label="One day more" disabled={value >= max} onClick={() => set(value + 1)}>+</button></div></div>;
}
/** "1,200" is one thousand two hundred, "12,50" is twelve and a half. */
export function amountOf(text: string): { money?: number } {
  const n = Number(text.replace(/[^\d.,]/g, '').replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return n > 0 ? { money: n } : {};
}
export const costLabel = (names: Names) => `Extra cost${names.currency === 'EUR' ? ' in €' : names.currency ? ` in ${names.currency}` : ''}`;
