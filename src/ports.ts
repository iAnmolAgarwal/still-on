/**
 * What the Forge side needs from the outside world. The real versions live in forge.ts;
 * the tests plug in a fake Jira and an in-memory store.
 */
import type { PersonId, TaskId } from '../core/types';

/** 'user' sees and does only what the signed-in person may. 'app' is Still On itself. */
export type As = 'user' | 'app';
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** A path whose variable parts are encoded. Only `path` makes one, so text from Jira can't change a URL. */
export type Path = string & { readonly __path: true };
export function path(parts: TemplateStringsArray, ...values: (string | number)[]): Path {
  return parts.reduce((all, part, i) => all + part + (i < values.length ? encodeURIComponent(String(values[i])) : ''), '') as Path;
}

export interface HttpReply { status: number; retryAfter: string | null; body: any }
export interface HttpRequest { as: As; product: 'jira' | 'confluence'; method: Method; path: Path; body?: unknown }

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  getMany<T>(keys: string[]): Promise<Map<string, T>>;
  set(key: string, value: unknown): Promise<void>;
  /** Writes only if the key is new. False when somebody was first. */
  claim(key: string, value: unknown): Promise<boolean>;
  remove(keys: string[]): Promise<void>;
  /** May lag a little behind writes, so it is only for background work and clean-up. */
  list(prefix: string): Promise<string[]>;
}

export interface World {
  http(request: HttpRequest): Promise<HttpReply>;
  store: Store;
  now(): Date;
  sleep(ms: number): Promise<void>;
  id(): string;
  /** The parts of the page's address that only Forge knows. Null where there is no page, as in the tests. */
  app(): { id: string; environment: string } | null;
}

/** Who is calling and through which door. An AI door opens fewer calls (see calls.ts). */
export interface Caller {
  world: World;
  person: PersonId;
  /** 'background' is nobody: it sees what the app sees, tells people nothing about it, and changes nothing. */
  via: 'page' | 'ai' | 'background';
  projectKey: string | null;
  issueKey: TaskId | null;
  /** Calls to Jira stop being retried after this moment, so an answer always gets back in time. */
  deadline: number;
  /**
   * What was read during this one call, so nothing is read twice. It lives as long as the call and never longer:
   * a running function serves the next person, and even another site, with the same memory.
   */
  once?: Map<string, Promise<unknown>>;
}
/** Does `work` the first time it is asked for under this name in a call, and gives the same result after that. */
export function once<T>(caller: Caller, name: string, work: () => Promise<T>): Promise<T> {
  const known = caller.once?.get(name) as Promise<T> | undefined;
  if (known) return known;
  const result = work();
  caller.once?.set(name, result);
  // A failure is not worth remembering.
  result.catch(() => caller.once?.delete(name));
  return result;
}
