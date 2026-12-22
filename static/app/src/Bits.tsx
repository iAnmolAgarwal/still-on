/** Small parts around the designer's screens. They use the designer's own colours and classes, and wait for the designer's version. */
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import type { Call } from './look/core';
import type { Status } from './look/dash/model';
import { Face, Logo } from './look/dash/ui';

const DOING: Partial<Record<Call, string>> = {
  tryslip: 'Still On is working out the plans.', startRescue: 'Still On is asking people in Jira.', answer: 'Still On is sending the answer.', remind: 'Still On is sending the reminders.',
  save: 'Still On is saving the new dates to Jira.', undo: 'Still On is putting the old dates back.', createPlan: 'Still On is reading the tasks.', recordOption: 'Still On is writing it down.',
};
/** Says what a long wait is for. Short ones pass without a word. */
export function Waiting({ call }: { call: Call | null }) {
  const [long, setLong] = useState(false), busy = !!call;
  useEffect(() => { setLong(false); if (!busy) return; const t = setTimeout(() => setLong(true), 1000); return () => clearTimeout(t); }, [busy]);
  return <p className="waiting-for" role="status">{busy && long && <span>{DOING[call] ?? 'Still On is reading Jira.'}</span>}</p>;
}

/** One card in the middle, the way the designer's empty and error pages look. */
export const Alone = ({ mood, say, wide, children }: { mood: Status; say: string; wide?: boolean; children: ReactNode }) => (
  <main className="dash alone"><section className={`card${wide ? ' roomy' : ''}`}><Logo /><div className="felt" aria-hidden="true"><Face mood={mood} /></div><h1>{say}</h1>{children}</section></main>);

/** A screen that breaks shows something useful in its place, never an empty page. */
export class Safe extends Component<{ instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Still On: this screen could not be shown', error, info.componentStack); }
  render() { return this.state.broken ? this.props.instead : this.props.children; }
}

export const steps = (value: string) => Math.min(60, Math.max(1, Math.round(Number(value)) || 1));
