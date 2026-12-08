import test from 'node:test';
import assert from 'node:assert/strict';
import { revokeAndClearSession, sanitizeAuthUrl, markLocalLogout, clearLocalLogout, wasLocallyLoggedOut } from './sessionSecurity.js';

test('server logout failure reports local logout only and always clears the device session', async () => {
  let localSession = true;
  const result = await revokeAndClearSession({ clear: () => { localSession = false; },
    revoke: async () => { assert.equal(localSession, false); throw new Error('offline'); } });
  assert.equal(localSession, false);
  assert.equal(result.success, false);
  assert.equal(result.localLogout, true);
  assert.equal(result.serverRevoked, false);
  assert.equal(result.error, 'offline');
});

test('full logout success requires server acknowledgment', async () => {
  let complete;
  const result = revokeAndClearSession({ clear: () => {}, revoke: () => new Promise(resolve => { complete = resolve; }) });
  complete();
  assert.deepEqual(await result, { success: true, localLogout: true, serverRevoked: true });
});

test('local logout remains effective after reload even if the server cookie could not be revoked', () => {
  const values = new Map();
  const storage = { setItem: (key, value) => values.set(key, value),
    getItem: key => values.get(key), removeItem: key => values.delete(key) };
  markLocalLogout(storage);
  assert.equal(wasLocallyLoggedOut(storage), true);
  // Only a fresh explicit login clears this marker; bootstrap does not clear it.
  clearLocalLogout(storage);
  assert.equal(wasLocallyLoggedOut(storage), false);
});

test('legacy OAuth credentials are removed from history before any profile fetch', () => {
  const location = { pathname: '/auth', search: '?token=old-access&refreshToken=old-refresh&tempToken=old-otp&completionToken=old-profile&status=LOGIN_COMPLETE' };
  const calls = [];
  const result = sanitizeAuthUrl(location, { replaceState: (_state, _title, url) => calls.push(url) });
  assert.equal(result.removed, true);
  assert.equal(calls[0], '/auth?method=email');
  assert.equal(result.search, '?method=email');
});

test('new cookie OAuth callback and password-reset links remain compatible', () => {
  assert.deepEqual(sanitizeAuthUrl({ pathname: '/auth', search: '?status=OAUTH_READY' }),
    { removed: false, search: '?status=OAUTH_READY' });
  assert.equal(sanitizeAuthUrl({ pathname: '/auth', search: '?mode=reset-password&token=reset-code' }).removed, false);
});

test('tokens in fragments and JWTs disguised as password-reset tokens are scrubbed', () => {
  const urls = [];
  const history = { replaceState: (_state, _title, url) => urls.push(url) };
  sanitizeAuthUrl({ pathname: '/auth', search: '', hash: '#access_token=secret&refresh_token=secret' }, history);
  sanitizeAuthUrl({ pathname: '/auth', search: '?mode=reset-password&token=header.payload.signature' }, history);
  assert.deepEqual(urls, ['/auth?method=email', '/auth?mode=reset-password&method=email']);
});
