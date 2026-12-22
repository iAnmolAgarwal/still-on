/** How Still On speaks: to "you", under its own name, never as "we" or "I". And the sentences the page reads by their beginning. */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { allAgree, asking, launch, ok, problem } from './launch';

it('never says we or I in anything the backend writes', () => {
  const src = new URL('../../src/', import.meta.url);
  for (const file of readdirSync(src)) {
    const code = readFileSync(new URL(file, src), 'utf8').replace(/^\s*(\/?\*|\/\/).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    for (const [text] of code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) if (/ \w+ /.test(text)) expect(text, file).not.toMatch(/(?<![\w`"'$.{])(we|we're|us|our|let's|I|I'm|I've|I'll)(?![\w(])/);
  }
});

it('keeps the beginnings the page builds its history from', async () => {
  const l = await launch();
  const first = await asking(l);
  l.clock.now += 2 * 3_600_000;
  const reminded = await ok('remind', l.as('boss'), { rescue: first.id, version: first.version });
  const all = await allAgree(l, reminded);
  const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
  const { rescue: undone } = await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  const texts = undone.log.map((e) => e.text);
  expect(texts[1]).toMatch(/^Asked for: KET-2 "Print brochures" /);
  // The page splits these names at the commas.
  expect(texts).toContain('Reminded Ben.');
  for (const start of [/^Everybody has agreed/, /^Saved \d/, /^Undid /]) expect(texts.some((t) => start.test(t)), String(start)).toBe(true);

  const other = await launch();
  const open = await allAgree(other, await asking(other));
  other.jira.get('KET-2').start = '2027-01-08';
  const why = await problem('save', other.as('boss'), { rescue: open.id, version: open.version });
  const later = 'latest' in why ? why.latest!.log.map((e) => e.text) : [];
  expect(later.some((t) => t.startsWith("An earlier yes no longer counts"))).toBe(true);
});
