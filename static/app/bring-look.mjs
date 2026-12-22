/**
 * Brings the designer's screens into src/look: node bring-look.mjs [folder of planb-ui]
 * It takes everything in src/dash except its own entry file, and whatever those files import. src/look belongs to the
 * designer: never edit it by hand, because the next run replaces it.
 *
 * WIRING lists the few lines that real Jira needs and the sample never misses. Each one is taken over as soon as the
 * designer's file has it. One that no longer fits is reported, and `npm run check` shows whether something is missing.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = resolve(process.argv[2] ?? join(homedir(), 'codegeist/planb-ui'), 'src');
const to = join(dirname(fileURLToPath(import.meta.url)), 'src/look');
/** Its entry file belongs to the one-file preview: it stops the clock and calls the stand-in. */
const LEFT_OUT = new Set(['dash/main.tsx']);
/** The one door to the shared code lies somewhere else here. */
const DOOR = 'core.ts';

const WIRING = [
  {
    file: 'dash/Dashboard.tsx', why: 'A saved plan that is opened again still lists what was changed, and a failed preview says so.',
    find: "useEffect(() => { if (rescue?.stage === 'agreed') void world.call('preview', { rescue: rescue.id }).then((r) => { if (r.ok) setEdits(r.data.edits); }); }, [rescue]);",
    put: "useEffect(() => { if (rescue?.stage === 'agreed' || (rescue?.stage === 'saved' && !edits.length)) void world.call('preview', { rescue: rescue.id }).then((r) => { if (r.ok) setEdits(r.data.edits); else setNote(r.problem.text); }); }, [rescue]);",
  },
  { file: 'dash/Demo.tsx', why: 'In Jira no hour passes.', find: ' More than an hour passes after each answer.</p>', put: '</p>', done: 'you can answer for them.</p>' },
  {
    file: 'dash/TaskPanel.tsx', why: 'Whoever can’t see the other task in their question is missing from toAsk, and still has to be able to answer.',
    find: 'const waiting = q ? q.option.ask.filter((p) => q.repair.toAsk.includes(p)) : [],',
    put: 'const open = q ? q.option.ask.filter((p) => q.repair.toAsk.includes(p)) : [], waiting = open.length ? open : q?.option.ask.includes(me) ? [me] : [],',
  },
  // How it would be done and what it takes stand under every question, in the panel and in both windows.
  { file: 'dash/AnswerForm.tsx', find: "import { inTitles, type Names } from '../words';", put: "import { costs, howElse, inTitles, type Names } from '../words';" },
  { file: 'dash/AnswerForm.tsx', find: "const who = names.person(person), id = useId();", put: "const who = names.person(person), id = useId(), how = howElse(option, names);" },
  { file: 'dash/AnswerForm.tsx', find: "`Send ${who}’s answer`}</button></form>}\n", put: "`Send ${who}’s answer`}</button></form>}\n      <dl>{how && <><dt>How</dt><dd>{curly(how)}.</dd></>}<dt>What it takes</dt><dd>{curly(costs([option], names))}</dd></dl>\n" },
  { file: 'dash/TaskPanel.tsx', find: "    <dl>{how && <><dt>How</dt><dd>{curly(how)}.</dd></>}<dt>What it takes</dt><dd>{curly(costs([q.option], names))}</dd></dl>\n", put: '', done: 'own={mine} />\n    {part}' },
  { file: 'dash/TaskPanel.tsx', find: ', how = howElse(q.option, names);', put: ';', done: 'q.repair.schedule);\n' },
  { file: 'dash/TaskPanel.tsx', find: "import { costs, howElse, inTitles,", put: 'import { inTitles,' },
  { file: 'words.ts', why: 'Whole sentences.', find: "`${names.currency ? 'Costs' : 'Extra cost:'} ${price(money, names.currency)}.`", put: "`It costs ${price(money, names.currency)}${names.currency ? '' : ' extra'}.`" },
  { file: 'words.ts', find: "|| 'Costs nothing extra.'", put: "|| 'It costs nothing extra.'" },
  // "2 days" stays on one line in the question.
  { file: 'dash/say.ts', find: 'export const digits = ', put: "export const together = (s: string) => s.replace(/(\\d) (?=(?:working )?days?\\b)/g, '$1\\u00a0');\nexport const digits = " },
  { file: 'dash/TaskPanel.tsx', find: "import { curly, daysOf, digits, everybody, everyone, requestOf } from './say';", put: "import { curly, daysOf, digits, everybody, everyone, requestOf, together } from './say';" },
  { file: 'dash/TaskPanel.tsx', find: '<h1>{curly(digits(`${ask.say} ${ask.key}`))}</h1>', put: '<h1>{together(curly(digits(`${ask.say} ${ask.key}`)))}</h1>' },
  { file: 'dash/TaskPanel.tsx', find: '`Thank you. That helps by ${daysOf(option.change.days)}.`', put: 'together(`Thank you. That helps by ${daysOf(option.change.days)}.`)' },
  { file: 'dash/Demo.tsx', find: "import { curly, digits } from './say';", put: "import { curly, digits, together } from './say';" },
  { file: 'dash/Demo.tsx', find: 'label={curly(digits(`${ask.say} ${ask.key}`))}', put: 'label={together(curly(digits(`${ask.say} ${ask.key}`)))}' },
  // An agreed plan blocks every other question until it is saved or dropped, so the agreed step has to offer both.
  {
    file: 'dash/Dashboard.tsx', find: 'Save to Jira{arrow}</Button><p>You can undo it for 7 days.</p></>;',
    put: 'Save to Jira{arrow}</Button><p>{sure ? <>Do you want to drop this plan? You’ll lose everyone’s answers. <Button kind="link" off={busy} onClick={() => void drop()}>Drop it</Button> <Button kind="link" onClick={() => setSure(false)}>Keep it</Button></> : <>You can undo it for 7 days. <Button kind="link" onClick={() => setSure(true)}>Drop this plan</Button></>}</p></>;',
  },
  { file: 'dash/Dashboard.tsx', find: "passes?.('after'); setRescue(d.rescue); setRow(null);", put: "passes?.('after'); setRescue(d.rescue); setRow(null); setSure(false);" },
  { file: 'dash/Dashboard.tsx', find: 'setSlip(rescue.slip); setRescue(null); setSure(false);', put: 'setSlip(rescue.slip); setRescue(null); setEdits([]); setSure(false);' },
  // Every late task counts, not only the one on screen. The app's own calculation counts them all, and Jira often has several.
  { file: 'dash/Dashboard.tsx', find: 'const [{ plan, incomplete }, setRead] = useState(open),', put: 'const [{ plan, incomplete, noticed }, setRead] = useState(open),' },
  { file: 'dash/Dashboard.tsx', find: 'solve({ plan, slips: [rescue.slip],', put: 'solve({ plan, slips: withOthers(rescue.slip, noticed),' },
  { file: 'dash/Dashboard.tsx', find: 'factsOf(plan, at, repair,', put: 'factsOf(plan, withOthers(at, noticed), repair,' },
  { file: 'dash/Dashboard.tsx', find: ': []))]) : [], ideas = possible', put: ': []))], 3, noticed) : [], ideas = possible' },
  { file: 'dash/Dashboard.tsx', find: '<Answers plan={plan} rescue={rescue}', put: '<Answers noticed={noticed} plan={plan} rescue={rescue}' },
  { file: 'dash/Dashboard.tsx', find: "peopleOf } from './model';", put: "peopleOf, withOthers } from './model';" },
  {
    file: 'dash/model.ts', find: 'export function factsOf(plan: Plan, slip: Slip, repair', put: `/** The delay on screen, and every other one Still On noticed. */
export const withOthers = (slip: Slip, noticed: Slip[]): Slip[] => [slip, ...noticed.filter((n) => n.task !== slip.task)];
export function factsOf(plan: Plan, slips: Slip[], repair`,
  },
  { file: 'dash/model.ts', find: 'const slips = [slip], standing =', put: 'const standing =', done: '  const standing = applyAnswers(options, answers);' },
  { file: 'dash/model.ts', find: 'export function ifNo(plan: Plan, rescue: Rescue, row: Row): IfNo {', put: 'export function ifNo(plan: Plan, rescue: Rescue, row: Row, noticed: Slip[] = []): IfNo {' },
  { file: 'dash/model.ts', find: 'const result = solve({ plan, slips: [rescue.slip],', put: 'const result = solve({ plan, slips: withOthers(rescue.slip, noticed),' },
  { file: 'dash/model.ts', find: 'refused: TaskId[], most = 3): Idea[] {', put: 'refused: TaskId[], most = 3, noticed: Slip[] = []): Idea[] {' },
  { file: 'dash/model.ts', find: 'scheduleFor(plan, [slip], others)', put: 'scheduleFor(plan, withOthers(slip, noticed), others)' },
  { file: 'dash/model.ts', find: 'scheduleFor(plan, [slip], [...others, yes])', put: 'scheduleFor(plan, withOthers(slip, noticed), [...others, yes])' },
  { file: 'dash/Answers.tsx', find: 'export function Answers({ plan, rescue,', put: 'export function Answers({ noticed, plan, rescue,' },
  { file: 'dash/Answers.tsx', find: '}: { plan: Plan; rescue: Rescue; rows', put: '}: { noticed: Slip[]; plan: Plan; rescue: Rescue; rows' },
  { file: 'dash/Answers.tsx', find: 'ifNo(plan, rescue, r)', put: 'ifNo(plan, rescue, r, noticed)' },
  { file: 'dash/Answers.tsx', find: "import type { Option, Plan, Rescue } from '../core';", put: "import type { Option, Plan, Rescue, Slip } from '../core';" },
];

if (!existsSync(join(from, 'dash/Dashboard.tsx'))) { console.error(`There is no src/dash/Dashboard.tsx in ${dirname(from)}.`); process.exit(1); }
const wanted = new Set(), queue = readdirSync(join(from, 'dash'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.')).map((f) => relative(from, join(f.parentPath, f.name))).filter((f) => !LEFT_OUT.has(f));
queue.push('preview/memory.ts');
for (let file = queue.pop(); file; file = queue.pop()) {
  if (wanted.has(file) || file === DOOR) continue;
  wanted.add(file);
  if (!/\.tsx?$/.test(file)) continue;
  for (const [, , path] of readFileSync(join(from, file), 'utf8').matchAll(/(from|import) '(\.[^']+)'/g)) {
    const at = relative(from, join(from, dirname(file), path)), found = [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find((f) => /\.\w+$/.test(f) && existsSync(join(from, f)));
    if (!found) { console.error(`${file} imports ${path}, which is not in ${from}.`); process.exit(1); }
    queue.push(found);
  }
}
// Read before anything is deleted, so a problem above leaves the old look in place.
rmSync(to, { recursive: true, force: true });
for (const file of wanted) { mkdirSync(dirname(join(to, file)), { recursive: true }); cpSync(join(from, file), join(to, file)); }
writeFileSync(join(to, DOOR), readFileSync(join(from, DOOR), 'utf8').replaceAll('../../planb/core/', '../../../../core/'));

const misfits = [];
let put = 0, had = 0;
for (const w of WIRING) {
  const path = join(to, w.file), text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (text.includes(w.done ?? w.put)) { had++; continue; }
  const next = text.replace(w.find, typeof w.find === 'string' ? () => w.put : w.put);
  if (next === text) misfits.push(w); else { writeFileSync(path, next); put++; }
}
console.log(`${wanted.size + 1} files from ${from}\n${put} lines wired, ${had} already in the designer's files.`);
for (const w of misfits) console.log(`DOES NOT FIT any more: ${w.file}\n  looked for: ${w.find}\n  wanted:     ${w.put}`);
if (misfits.length) console.log('Look at these by hand, then change WIRING in bring-look.mjs. The checks say whether it matters.');
