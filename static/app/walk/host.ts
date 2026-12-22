/**
 * A stand-in for the Jira page around Still On: the built files in a frame, under the rules Forge puts on them, and a
 * bridge that ends in the app's own functions on a made-up Jira. Everything between those two is the real thing.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Frame, type Page } from 'playwright-core';
import { TODAY, type Jira } from '../tests/real';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
/** What @forge/csp puts on a page when the manifest asks for nothing extra, without the Atlassian addresses. */
const CSP = "default-src 'self'; frame-src 'self'; font-src 'self' data:; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; script-src 'self'; style-src 'self'; form-action 'self'";
const TYPE: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
/** Jira makes the frame as high as its content when the manifest names no size. */
const HOST = `<!doctype html><html><body style="margin:0"><iframe id="app" style="display:block;border:0;width:100%;height:150px"></iframe><script>
const f = document.getElementById('app'), h = JSON.parse(decodeURIComponent(location.hash.slice(1))); window.heights = [];
f.style.width = h.width + 'px'; f.src = '/app/3f2a/dev/index.html?' + location.hash.slice(1);
setInterval(() => { const b = f.contentDocument && f.contentDocument.body; if (!b) return; const n = b.offsetHeight; if (n + 'px' !== f.style.height && n) { f.style.height = n + 'px'; window.heights.push(n); } }, 60);
</script></body></html>`;

export interface Where { person?: string; project?: string; task?: string; width?: number; colours?: 'light' | 'dark' | 'auto'; launch?: string }
export interface Shown { page: Page; app: Frame; went: string[]; heights(): Promise<number[]>; reload(): Promise<void>; close(): Promise<void> }

const shell = () => {
  if (process.env.CHROME) return process.env.CHROME;
  const at = join(homedir(), 'codegeist/capture/browsers'), dir = existsSync(at) && readdirSync(at).find((d) => d.startsWith('chromium_headless_shell'));
  if (!dir) throw new Error('Set CHROME to a headless Chromium.');
  const inner = readdirSync(join(at, dir)).find((d) => d.startsWith('chrome-headless-shell'))!;
  return join(at, dir, inner, 'chrome-headless-shell');
};

export async function host() {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error('Run npm run build first.');
  const server = createServer((q, r) => {
    const path = new URL(q.url!, 'http://x').pathname, file = path.startsWith('/app/3f2a/dev/') ? join(DIST, path.slice(14)) : null;
    if (path === '/jira') { r.setHeader('Content-Type', 'text/html'); r.end(HOST); return; }
    if (!file || !file.startsWith(DIST) || !existsSync(file)) { r.statusCode = 403; r.end(); return; }
    r.setHeader('Content-Type', TYPE[extname(file)] ?? 'application/octet-stream'); r.setHeader('Content-Security-Policy', CSP); r.end(readFileSync(file));
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let browser: Browser | null = null;
  /** Everything that went wrong in any page: refused files, broken scripts, missing pictures. */
  const trouble: string[] = [];

  async function show(jira: Jira, where: Where = {}, { wait = 0, dark = false, expectErrors = false } = {}): Promise<Shown> {
    browser ??= await chromium.launch({ executablePath: shell() });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? 'dark' : 'light', timezoneId: 'Europe/Berlin' });
    const page = await context.newPage(), went: string[] = [], { person = 'boss', project = 'KET', task, width = task ? 340 : 1200, colours = 'light', launch } = where;
    page.setDefaultTimeout(8000);
    if (!expectErrors) { page.on('pageerror', (e) => trouble.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') trouble.push(m.text()); }); }
    page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) trouble.push(`${r.status()} ${r.url()}`); });
    await context.clock.install({ time: new Date(`${TODAY}T09:00:00Z`) });
    await context.exposeFunction('stillOnInvoke', async (name: string, payload: unknown) => {
      if (wait) await new Promise((done) => { setTimeout(done, wait); });
      try { return { back: await jira.ask(person, name, payload, { project, task }) }; } catch (error) { return { error: String(error) }; }
    });
    await context.exposeFunction('stillOnWent', (url: string, type: string) => { went.push(`${type} ${url}`); });
    await context.addInitScript(() => {
      if (!location.pathname.startsWith('/app/')) return;
      const w = window as any, here = JSON.parse(decodeURIComponent(location.search.slice(1)));
      document.addEventListener('securitypolicyviolation', (e) => { console.error(`refused by the security policy: ${e.violatedDirective} ${e.blockedURI} ${e.sample}`); });
      w.__bridge = { callBridge: async (what: string, data: any) => {
        if (what === 'getContext') return { accountId: here.person, siteUrl: 'https://one.atlassian.net', locale: 'en-US', moduleKey: here.task ? 'still-on-task' : 'still-on-page', extension: { type: here.task ? 'jira:issueContext' : 'jira:projectPage', project: { key: here.project }, ...(here.task ? { issue: { key: here.task } } : {}), location: `https://one.atlassian.net/jira/apps/x${here.launch ? `?launch=${here.launch}` : ''}` } };
        if (what === 'enableTheming') { document.documentElement.setAttribute('data-theme', 'dark:dark light:light'); document.documentElement.setAttribute('data-color-mode', here.colours); return undefined; }
        if (what === 'navigate') return w.stillOnWent(data.url, data.type);
        if (what !== 'invoke') throw new Error(`The made-up bridge doesn't know ${what}.`);
        const r = await w.stillOnInvoke(data.functionKey, data.payload);
        if (r.error) throw new Error(r.error);
        return r.back;
      } };
    });
    const open = async () => { await page.goto(`${base}/jira#${encodeURIComponent(JSON.stringify({ person, project, task, width, colours, launch }))}`); };
    await open();
    const frame = async () => { const f = page.frames().find((x) => x.url().includes('/app/')) ?? await page.waitForEvent('framenavigated', (x) => x.url().includes('/app/')); return f; };
    const shown: Shown = {
      page, went, app: await frame(), heights: () => page.evaluate(() => (window as any).heights),
      async reload() { await page.reload(); shown.app = await frame(); }, close: () => context.close(),
    };
    return shown;
  }
  return { show, trouble, async close() { await browser?.close(); server.close(); } };
}
