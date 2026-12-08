export const readSessionClaims = token => {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); }
  catch { return {}; }
};

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let database;
const openDatabase = () => {
  if (!database) database = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('Safe session coordination is unavailable.'));
    const request = indexedDB.open('km-session-coordination', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('leases');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Safe session coordination is unavailable.'));
    request.onblocked = () => reject(new Error('Session coordination is blocked.'));
  }).catch(error => { database = null; throw error; });
  return database;
};

// IndexedDB read/write transactions serialize acquisition across tabs, unlike a
// localStorage read-then-write lease. Never fall back to an uncoordinated request.
export const createRefreshLeaseStore = (key = 'refresh') => ({
  async change(update) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('leases', 'readwrite');
      const store = tx.objectStore('leases');
      const read = store.get(key);
      let result;
      read.onsuccess = () => {
        const next = update(read.result);
        result = next.result;
        if (next.value === null) store.delete(key);
        else if (next.value !== undefined) store.put(next.value, key);
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(new Error('Session coordination failed.'));
    });
  },
});

// Share one promise across bootstrap, the timer and all failed API requests.
export const createSessionRefresh = ({ request, readToken, locks, onReuse,
  leaseStore = createRefreshLeaseStore(),
  createChannel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? () => new BroadcastChannel('km-session-refresh') : null,
  now = Date.now, sleep = wait, leaseMs = 15000, retryMs = 30000,
}) => {
  let pending = null;
  let channel;
  try { channel = createChannel?.(); } catch { /* IndexedDB plus polling still coordinates safely. */ }
  let wake;
  if (channel) channel.onmessage = () => wake?.();
  const notify = () => channel?.postMessage({ type: 'session-refresh-updated' });
  const pause = () => Promise.race([sleep(150), new Promise(resolve => { wake = resolve; })]).finally(() => { wake = null; });
  const coordinate = async previous => {
    const owner = randomId();
    for (;;) {
      const acquired = await leaseStore.change(current => {
        if (current?.owner && current.expiresAt > now()) return { result: null };
        const recover = current?.operationAt && now() - current.operationAt < retryMs;
        const value = { owner, expiresAt: now() + leaseMs,
          operationId: recover ? current.operationId : randomId(), operationAt: recover ? current.operationAt : now() };
        return { value, result: value };
      });
      if (!acquired) { await pause(); continue; }
      let completed = false;
      const heartbeat = setInterval(() => {
        void leaseStore.change(current => current?.owner === owner
          ? { value: { ...current, expiresAt: now() + leaseMs, operationAt: now() } } : {}).catch(() => {});
      }, Math.max(10, Math.floor(leaseMs / 3)));
      try {
        const current = readToken();
        if (current && current !== previous && readSessionClaims(current).exp * 1000 > now() + 60000) {
          onReuse?.(current);
          completed = true;
          return current;
        }
        const token = await request(acquired.operationId);
        completed = true;
        return token;
      } finally {
        clearInterval(heartbeat);
        await leaseStore.change(current => current?.owner !== owner ? {} : {
          value: completed ? null : { ...current, owner: null, expiresAt: 0 },
        });
        notify();
      }
    }
  };
  return () => {
    if (!pending) {
      const previous = readToken();
      pending = Promise.resolve().then(() => locks
        ? locks.request('km-session-refresh', () => coordinate(previous)) : coordinate(previous))
        .finally(() => { pending = null; });
    }
    return pending;
  };
};
