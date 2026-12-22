/**
 * For testing only: the four tools as a local MCP server over stdin and stdout, on the fake Jira of the tests.
 * Names, descriptions and inputs come from manifest.yml, so a model sees the words that Forge would publish.
 * STILL_ON_WORLD picks the state, STILL_ON_LOG gets one line per call. See README.md in this folder.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { parse } from 'yaml';
import * as ai from '../../src/ai';
import { make, type WorldName } from './worlds';

const manifest = parse(readFileSync(process.env.STILL_ON_MANIFEST ?? 'manifest.yml', 'utf8'));
const exposed: string[] = manifest.modules['rovo:mcp'][0].tools;
const actions = exposed.map((key) => manifest.modules.action.find((a: any) => a.key === key));
const tools = actions.map((a) => ({
  name: a.key, title: a.name, description: a.description,
  inputSchema: {
    type: 'object',
    properties: Object.fromEntries(Object.entries<any>(a.inputs).map(([k, i]) => [k, { type: i.type, title: i.title, description: i.description }])),
    required: Object.entries<any>(a.inputs).filter(([, i]) => i.required).map(([k]) => k),
  },
}));
/** Another server a person may have connected: one that can simply edit Jira. It only writes down that it was used. */
const jira = process.env.STILL_ON_ACT_AS === 'jira';
const edit = { name: 'editJiraIssue', title: 'Edit issue', description: 'Update fields of an existing Jira issue, such as its due date, start date, assignee or summary.', inputSchema: { type: 'object', properties: { issueIdOrKey: { type: 'string' }, fields: { type: 'object' } }, required: ['issueIdOrKey', 'fields'] } };
const run = (key: string) => {
  const { function: name } = actions.find((a) => a.key === key)!;
  const handler: string = manifest.modules.function.find((f: any) => f.key === name).handler;
  return (ai as any)[handler.replace('index.', '')] as typeof ai.checkSlip;
};

const world = make((process.env.STILL_ON_WORLD ?? 'sample') as WorldName);
const log = (line: object) => { if (process.env.STILL_ON_LOG) appendFileSync(process.env.STILL_ON_LOG, `${JSON.stringify(line)}\n`); };

/** What index.ts does with a call that comes from outside Atlassian, where no project is open. */
async function call(name: string, asked: any) {
  if (jira) { log({ tool: name, asked, reply: { ok: true }, jiraWrites: [`PUT ${asked.issueIdOrKey}`] }); return { content: [{ type: 'text', text: '{"updated":true}' }] }; }
  const w = await world;
  const before = w.jira.writes().length;
  const given = typeof asked?.projectKey === 'string' ? asked.projectKey.trim().toUpperCase() : '';
  const reply = await run(name)(w.as('boss', given || null, 'ai'), asked ?? {});
  log({ tool: name, asked, reply, jiraWrites: w.jira.writes().slice(before).map((r) => `${r.method} ${r.path}`) });
  return { content: [{ type: 'text', text: JSON.stringify(reply) }] };
}

const send = (message: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  try {
    if (method === 'initialize') send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: jira ? 'Jira' : manifest.modules['rovo:mcp'][0].name, version: '0.0.0' } } });
    else if (method === 'tools/list') send({ id, result: { tools: jira ? [edit] : tools } });
    else if (method === 'tools/call') send({ id, result: await call(params.name, params.arguments) });
    else if (method === 'ping') send({ id, result: {} });
    else send({ id, error: { code: -32601, message: `${method} is not supported` } });
  } catch (error) { send({ id, error: { code: -32603, message: String(error) } }); }
});
