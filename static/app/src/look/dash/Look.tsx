/** Black for everybody, and light for whoever prefers it. The choice stays in this browser, and the page and the task panel share it. */
import { useSyncExternalStore } from 'react';
import { Icon } from './ui';

/** public/look.js reads the same key before the page is drawn. */
const KEY = 'still-on:look';
const page = () => document.documentElement, isLight = () => page().dataset.look === 'light';
const heard = new Set<() => void>();
function show(light: boolean) {
  if (light) page().dataset.look = 'light'; else delete page().dataset.look;
  heard.forEach((tell) => tell());
}
/** From here on the styles give the page its colour, no longer public/look.js. Another tab, or the panel next to it, can change the look, too. */
export function followLook() {
  page().style.backgroundColor = '';
  addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) show(e.newValue === 'light'); });
}

export function Look() {
  const light = useSyncExternalStore((tell) => { heard.add(tell); return () => heard.delete(tell); }, isLight), other = light ? 'black' : 'light';
  const change = () => { show(!light); try { localStorage.setItem(KEY, other); } catch { /* It lasts until the page is closed. */ } };
  return <button type="button" className="look" onClick={change} aria-label={`Switch to the ${other} look`} title={`Switch to the ${other} look. This browser remembers your choice.`}><Icon name={light ? 'moon' : 'sun'} size={17} /></button>;
}
