/** The real outside world: Forge's Jira, Confluence, storage and clock. */
import api, { assumeTrustedRoute, getAppContext, NeedsAuthenticationError } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import type { HttpReply, HttpRequest, Store, World } from './ports';

async function http({ as, product, method, path, body }: HttpRequest): Promise<HttpReply> {
  const client = as === 'app' ? api.asApp() : api.asUser();
  const init = { method, headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
  try {
    const route = assumeTrustedRoute(path);
    const response = await (product === 'jira' ? client.requestJira(route, init) : client.requestConfluence(route, init));
    const text = await response.text();
    return { status: response.status, retryAfter: response.headers.get('Retry-After'), body: parse(text) };
  } catch (error) {
    // Forge shows its own "allow access" button for this one, so it has to get through.
    if (error instanceof NeedsAuthenticationError && product === 'jira') throw error;
    console.error(`${method} ${path.split('?')[0]} failed`, error instanceof Error ? error.message : error);
    return { status: 0, retryAfter: null, body: null };
  }
}
const parse = (text: string) => { try { return text ? JSON.parse(text) : null; } catch { return null; } };

const PER_BATCH = 25;
const batches = <T>(items: T[]) => Array.from({ length: Math.ceil(items.length / PER_BATCH) }, (_, i) => items.slice(i * PER_BATCH, (i + 1) * PER_BATCH));

const store: Store = {
  get: (key) => kvs.get(key),
  async getMany<T>(keys: string[]) {
    const found = new Map<string, T>();
    await Promise.all(batches([...new Set(keys)]).map(async (batch) => {
      const reply = await kvs.batchGet<T>(batch.map((key) => ({ key })));
      for (const { key, value } of reply.successfulKeys) if (value !== undefined && value !== null) found.set(key, value);
      // A key nobody wrote yet comes back as a failure. The docs call it NOT_FOUND; the real service says KEY_NOT_FOUND.
      const broken = reply.failedKeys.find((f) => !/^(KEY_)?NOT_FOUND$/.test(f.error.code));
      if (broken) throw new Error(`Storage could not read ${broken.key}: ${broken.error.code}`);
    }));
    return found;
  },
  set: (key, value) => kvs.set(key, value),
  async claim(key, value) {
    try { await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' }); return true; } catch (error) {
      if ((await kvs.get(key)) !== undefined) return false;
      throw error;
    }
  },
  async remove(keys) { for (const batch of batches(keys)) await kvs.batchDelete(batch.map((key) => ({ key }))); },
  async list(prefix) {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      const page = await (cursor ? query.cursor(cursor) : query).getMany();
      keys.push(...page.results.map((r) => r.key));
      cursor = page.nextCursor;
    } while (cursor);
    return keys;
  },
};

export const world: World = {
  http, store,
  now: () => new Date(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  id: () => randomUUID().replace(/-/g, '').slice(0, 12),
  // Only used for a link in a reply, and no reply should fail for want of a link.
  app: () => { try { const { appAri, environmentAri } = getAppContext(); return { id: appAri.appId, environment: environmentAri.environmentId }; } catch { return null; } },
};
