/** What saving will do in Jira, task by task, before anything is saved. */
import type { Edit } from './say';
import { Card, Icon } from './ui';

export function Changes({ edits, saved, kept }: { edits: Edit[]; /** Who saved them, at the start of a sentence. */ saved: string | null; kept: string }) {
  const one = edits.length === 1, n = `${edits.length} ${one ? 'task' : 'tasks'}`;
  return (
    <Card icon="save" title={saved ? `${saved} changed ${n} in Jira.` : `When you save, ${n} ${one ? 'changes' : 'change'} in Jira.`} detail={kept} className="changes">
      <table>
        <thead><tr><th scope="col">Task</th><th scope="col">Owner</th><th scope="col">{saved ? 'Before' : 'In Jira now'}</th><th scope="col"><span className="hear">becomes</span></th><th scope="col">{saved ? 'In Jira now' : 'After saving'}</th><th scope="col">What changes</th></tr></thead>
        <tbody>{edits.map((e) => <tr key={e.task} className={e.skipped ? 'skipped' : ''}><th scope="row"><small>{e.task}</small><span>{e.title}</span></th><td>{e.owner}</td><td className="was">{e.was}</td><td className="to"><Icon name="send" size={14} /></td><td className="now"><b>{e.now}</b></td><td>{e.moves}</td></tr>)}</tbody>
      </table>
    </Card>
  );
}
