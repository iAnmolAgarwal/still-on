/** The project page and the panel on a task are the same files. Jira says which of the two this is. */
import { createRoot } from 'react-dom/client';
import { Safe } from './Bits';
import type { Backend } from './data';
import './look/dash/dash.css';
import { followLook } from './look/dash/Look';
import { Failed } from './look/dash/States';
import { Page } from './Page';
import { Panel } from './Panel';
import './shell.css';

export const reload = () => location.reload();
followLook();
export const root = createRoot(document.getElementById('root')!);
export function draw(backend: Backend) {
  const { task } = backend.here;
  document.documentElement.dataset.place = task ? 'panel' : 'page';
  root.render(<Safe instead={<Failed text="This page stopped working." again={reload} />}>{task ? <Panel backend={backend} task={task} /> : <Page backend={backend} />}</Safe>);
}
