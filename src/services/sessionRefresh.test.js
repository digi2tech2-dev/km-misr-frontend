import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionRefresh as createRefresh, readSessionClaims } from './sessionRefresh.js';
const memoryLease = (initial) => {
  let value = initial;
  return { change: async update => {
    const next = update(value);
    if (next.value !== undefined) value = next.value;
    return next.result;
  } };
};
const createSessionRefresh = options => createRefresh({ leaseStore: memoryLease(), ...options });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const token = claims => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

test('bootstrap, timer and concurrent 401s share one refresh promise', async () => {
  let count = 0;
  let resolve;
  const refresh = createSessionRefresh({ readToken: () => null,
    request: () => { count++; return new Promise(done => { resolve = done; }); } });
  const requests = Array.from({ length: 20 }, () => refresh());
  await tick();
  assert.equal(count, 1);
  resolve('new-access');
  assert.deepEqual(await Promise.all(requests), Array(20).fill('new-access'));
});

test('a failed network request allows a later retry', async () => {
  let count = 0;
  const refresh = createSessionRefresh({ readToken: () => null, request: async () => {
    if (++count === 1) throw new Error('offline');
    return 'recovered';
  } });
  await assert.rejects(refresh(), /offline/);
  assert.equal(await refresh(), 'recovered');
});

test('tab waiting for a lock uses the access token already refreshed by another tab', async () => {
  let current = 'old';
  let calls = 0;
  const fresh = token({ exp: Math.floor(Date.now() / 1000) + 900 });
  const refresh = createSessionRefresh({ readToken: () => current, request: () => { calls++; },
    locks: { request: async (_name, perform) => { current = fresh; return perform(); } } });
  assert.equal(await refresh(), fresh);
  assert.equal(calls, 0);
});

test('legacy claims stay distinguishable; malformed tokens never crash bootstrap', () => {
  assert.equal(readSessionClaims(token({ exp: 123 })).sessionVersion, undefined);
  assert.equal(readSessionClaims(token({ sessionVersion: 1 })).sessionVersion, 1);
  assert.deepEqual(readSessionClaims('bad-token'), {});
});

test('two tabs without Web Locks share the result through an atomic lease and BroadcastChannel', async () => {
  const leaseStore = memoryLease();
  const listeners = [];
  let broadcasts = 0;
  const createChannel = () => {
    const channel = { postMessage: () => { broadcasts++; listeners.forEach(c => { if (c !== channel) c.onmessage?.(); }); } };
    listeners.push(channel);
    return channel;
  };
  let current = 'old', requests = 0;
  const request = async () => {
    requests++;
    await new Promise(resolve => setTimeout(resolve, 10));
    current = token({ exp: Math.floor(Date.now() / 1000) + 900 });
    return current;
  };
  const options = { readToken: () => current, request, leaseStore, createChannel };
  const tabA = createRefresh(options), tabB = createRefresh(options);
  const [a, b] = await Promise.all([tabA(), tabB()]);
  assert.equal(a, b);
  assert.equal(requests, 1);
  assert.ok(broadcasts >= 1);
});

test('a crashed tab lease expires and the next tab resumes the same operation', async () => {
  const operationId = 'a'.repeat(64);
  const leaseStore = memoryLease({ owner: 'crashed-tab', expiresAt: Date.now() - 1,
    operationId, operationAt: Date.now() - 100 });
  let resumed;
  const refresh = createRefresh({ leaseStore, readToken: () => null,
    request: async id => { resumed = id; return 'recovered'; } });
  assert.equal(await refresh(), 'recovered');
  assert.equal(resumed, operationId);
});

test('lost response retry keeps the operation id; an ancient stale lease starts a new operation', async () => {
  const leaseStore = memoryLease();
  const ids = [];
  const refresh = createRefresh({ leaseStore, readToken: () => null, request: async id => {
    ids.push(id);
    if (ids.length === 1) throw new Error('response lost');
    return 'recovered';
  } });
  await assert.rejects(refresh(), /response lost/);
  await refresh();
  assert.equal(ids[0], ids[1]);
  const stale = createRefresh({ leaseStore: memoryLease({ owner: 'dead', expiresAt: 0,
    operationId: ids[0], operationAt: Date.now() - 60000 }), readToken: () => null,
    request: async id => id });
  assert.notEqual(await stale(), ids[0]);
});

test('heartbeat keeps an in-flight tab lease alive and unsupported storage fails closed', async () => {
  let renewals = 0;
  const memory = memoryLease();
  const refresh = createRefresh({ leaseMs: 30, readToken: () => null,
    leaseStore: { change: update => { renewals++; return memory.change(update); } },
    request: async () => { await new Promise(resolve => setTimeout(resolve, 45)); return 'access'; } });
  await refresh();
  assert.ok(renewals > 2);
  let sent = false;
  const unavailable = createRefresh({ readToken: () => null,
    leaseStore: { change: async () => { throw new Error('storage unavailable'); } },
    request: async () => { sent = true; } });
  await assert.rejects(unavailable(), /storage unavailable/);
  assert.equal(sent, false);
});
