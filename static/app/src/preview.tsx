/** The same screens without Jira: npm run dev, then /preview.html. ?wait=2000 makes every answer slow, ?task=KET-4 shows a task's panel. */
import { sleep, steady } from './data';
import { memory } from './look/preview/memory';
import { draw } from './screen';

const asked = new URLSearchParams(location.search), wait = Number(asked.get('wait') ?? 200), task = asked.get('task');
const world = memory({ today: asked.get('today') ?? new Intl.DateTimeFormat('en-CA').format(new Date()), wait });
void (async () => {
  if (task) for (let r = await world.call('addSample', { projectKey: 'KET' }); r.ok && r.data.made < r.data.total;) r = await world.call('addSample', { projectKey: 'KET' });
  await sleep(0);
  draw({ call: steady((name, ask) => world.call(name, ask as never)), open: (address) => { console.log(`In Jira this opens ${address}`); }, here: { me: world.me, task, launch: asked.get('launch') ?? undefined } });
})();
