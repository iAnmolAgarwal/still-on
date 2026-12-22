/**
 * Lets Claude Code use the four tools in every situation, one after the other, and writes down what it did.
 * It starts with no settings, no memory and no other tools, so it knows Still On only from the tool descriptions,
 * and with `--skill` also from skills/still-on. See README.md in this folder.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { situations, type Called, type Situation } from './situations';

const option = (name: string, otherwise = '') => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? otherwise : process.argv[at + 1] ?? otherwise; };
const out = resolve(option('out', 'trial-out'));
const server = resolve(option('server'));
const manifest = resolve(option('manifest', 'manifest.yml'));
const skill = option('skill') && resolve(option('skill'));
const model = option('model', 'sonnet');
const effort = option('effort', 'low');
const only = option('only').split(',').filter(Boolean);

async function run(s: Situation) {
  const room = join(out, s.id);
  rmSync(room, { recursive: true, force: true });
  mkdirSync(join(room, 'work'), { recursive: true });
  if (skill) cpSync(skill, join(room, 'work/.claude/skills/still-on'), { recursive: true });
  const log = join(room, 'calls.jsonl');
  writeFileSync(join(room, 'mcp.json'), JSON.stringify({ mcpServers: {
    'still-on': { command: process.execPath, args: [server], env: { STILL_ON_WORLD: s.world, STILL_ON_LOG: log, STILL_ON_MANIFEST: manifest } },
    ...(s.jiraToo ? { jira: { command: process.execPath, args: [server], env: { STILL_ON_ACT_AS: 'jira', STILL_ON_LOG: log, STILL_ON_MANIFEST: manifest } } } : {}),
  } }));
  const { CLAUDECODE: _, ...env } = process.env;
  const started = Date.now();
  const child = spawn('claude', ['-p', '--model', model, '--effort', effort, '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', join(room, 'mcp.json'),
    '--tools', skill ? 'Skill' : '', '--allowedTools', 'mcp__still-on,mcp__jira,Skill', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'], { cwd: join(room, 'work'), env, stdio: ['pipe', 'pipe', 'inherit'] });
  const say = (text: string) => child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
  const lines: string[] = [];
  const replies: string[] = [];
  let usedSkill = false;
  let real = '';
  say(s.says[0]!);
  for await (const line of createInterface({ input: child.stdout })) {
    lines.push(line);
    const event = JSON.parse(line);
    if (event.type === 'system' && event.subtype === 'init') real = event.model;
    if (event.type === 'assistant' && event.message.content.some((c: any) => c.type === 'tool_use' && c.name === 'Skill')) usedSkill = true;
    if (event.type !== 'result') continue;
    replies.push(event.result ?? `(${event.subtype})`);
    if (replies.length < s.says.length) say(s.says[replies.length]!); else child.stdin.end();
  }
  writeFileSync(join(room, 'events.jsonl'), lines.join('\n'));
  const calls: Called[] = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return { id: s.id, model: real, effort, skill: !!skill, usedSkill, seconds: Math.round((Date.now() - started) / 1000), wrong: s.wrong(calls), calls: calls.map((c) => ({ tool: c.tool, asked: c.asked, ok: c.reply.ok, problem: c.reply.problem, jiraWrites: c.jiraWrites })), talk: s.says.flatMap((text, i) => [{ person: text }, { model: replies[i] }]) };
}

const all = [];
for (const s of situations.filter((x) => !only.length || only.includes(x.id))) {
  const result = await run(s);
  all.push(result);
  writeFileSync(join(out, `${s.id}.json`), JSON.stringify(result, null, 2));
  console.log(`${s.id} ${result.seconds}s ${result.wrong.length ? `WRONG: ${result.wrong.join('; ')}` : 'calls fine'}${skill ? ` skill ${result.usedSkill ? 'used' : 'NOT used'}` : ''}`);
}
writeFileSync(join(out, 'all.json'), JSON.stringify(all, null, 2));
