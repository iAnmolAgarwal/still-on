/** What saving will do in Jira, task by task, before anything is saved. */
import type { Edit } from './say';
import { Card, Icon } from './ui';
import { capital, count } from '../words';

export function Changes({ edits, saved, kept }: { edits: Edit[]; saved: boolean; kept: string }) {
  const n = `${capital(count(edits.length))} ${edits.length === 1 ? 'task' : 'tasks'}`;
  return (
    <Card icon="save" title={saved ? `${n} changed in Jira.` : `${n} will change in Jira when you save.`} detail={kept} className="changes">
      <table>
        <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">{saved ? 'Before' : 'In Jira now'}</th><th scope="col"><span className="hear">becomes</span></th><th scope="col">{saved ? 'In Jira now' : 'After saving'}</th><th scope="col">What changes</th></tr></thead>
        <tbody>{edits.map((e) => <tr key={e.task} className={e.skipped ? 'skipped' : ''}><th scope="row"><small>{e.task}</small>{e.title}</th><td>{e.owner}</td><td className="was">{e.was}</td><td className="to"><Icon name="send" size={14} /></td><td className="now"><b>{e.now}</b></td><td>{e.moves}</td></tr>)}</tbody>
      </table>
    </Card>
  );
}
