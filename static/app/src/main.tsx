/** The page inside Jira. */
import { Alone } from './Bits';
import { Failed } from './look/dash/States';
import { draw, reload, root } from './screen';

async function start() {
  if (!('__bridge' in globalThis)) { root.render(<Alone mood="idle" say="Still On works inside Jira."><p>Open your project in Jira, then choose Still On in its navigation.</p></Alone>); return; }
  try { const { connect } = await import('./bridge'); draw(await connect()); } catch (error) {
    console.error('Still On could not start', error);
    root.render(<Failed text="Jira didn’t answer." again={reload} />);
  }
}
void start();
