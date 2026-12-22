/**
 * Two-level cache: an in-memory Map in front of IndexedDB. Values are structured-cloneable
 * (typed arrays included), so position chunks are stored already parsed and compact.
 * Each entry carries an expiry; `Infinity` for data that can no longer change (finished sessions).
 * IndexedDB being unavailable (private mode, quota) only disables persistence — never an error.
 */

const DB_NAME = 'slipstream-replay';
const STORE = 'entries';
const VERSION = 1;

interface Entry<T> {
  value: T;
  expires: number;
}

const memory = new Map<string, Entry<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet<T>(key: string): Promise<Entry<T> | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as Entry<T> | undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbPut<T>(key: string, entry: Entry<T>) {
  const d = await db();
  if (!d) return;
  try {
    d.transaction(STORE, 'readwrite').objectStore(STORE).put(entry, key);
  } catch {
    /* quota or closed db — keep the memory copy only */
  }
}

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  const now = Date.now();
  const m = memory.get(key) as Entry<T> | undefined;
  if (m && m.expires > now) return m.value;
  const e = await idbGet<T>(key);
  if (e && e.expires > now) {
    memory.set(key, e);
    return e.value;
  }
  return undefined;
}

export async function cacheSet<T>(key: string, value: T, ttlMs: number) {
  const entry: Entry<T> = { value, expires: ttlMs === Infinity ? Number.MAX_SAFE_INTEGER : Date.now() + ttlMs };
  memory.set(key, entry);
  await idbPut(key, entry);
}

/**
 * Get from cache or load once. Concurrent callers for the same key share one load; each caller
 * can abort its own wait, and the shared load is cancelled only when every caller has left
 * (an aborted load is dropped at once, so the next caller starts a fresh one).
 */
interface Inflight {
  p: Promise<unknown>;
  ac: AbortController;
  users: number;
}
const inflight = new Map<string, Inflight>();

export function cached<T>(key: string, ttl: (value: T) => number, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  let e = inflight.get(key);
  if (!e) {
    const ac = new AbortController();
    const entry: Inflight = { p: Promise.resolve(), ac, users: 0 };
    entry.p = (async () => {
      const hit = await cacheGet<T>(key);
      if (hit !== undefined) return hit;
      const value = await load(ac.signal);
      await cacheSet(key, value, ttl(value));
      return value;
    })().finally(() => {
      if (inflight.get(key) === entry) inflight.delete(key);
    });
    entry.p.catch(() => undefined); // a load nobody waits for any more must not surface as unhandled
    inflight.set(key, entry);
    e = entry;
  }
  const shared = e;
  shared.users += 1;
  return new Promise<T>((resolve, reject) => {
    const leave = () => {
      shared.users -= 1;
      if (shared.users <= 0) {
        if (inflight.get(key) === shared) inflight.delete(key);
        shared.ac.abort(signal?.reason);
      }
      reject(signal?.reason);
    };
    if (signal?.aborted) return leave();
    signal?.addEventListener('abort', leave, { once: true });
    shared.p.then(
      (v) => {
        signal?.removeEventListener('abort', leave);
        resolve(v as T);
      },
      (err) => {
        signal?.removeEventListener('abort', leave);
        reject(err);
      },
    );
  });
}
