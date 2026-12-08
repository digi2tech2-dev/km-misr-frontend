export const LOCAL_LOGOUT_KEY = 'auth:local-logout';
const browserStorage = () => {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
};
export const markLocalLogout = (storage = browserStorage()) => {
  try { storage?.setItem(LOCAL_LOGOUT_KEY, '1'); } catch { /* Local auth state is still cleared. */ }
};
export const clearLocalLogout = (storage = browserStorage()) => {
  try { storage?.removeItem(LOCAL_LOGOUT_KEY); } catch { /* Storage may be disabled. */ }
};
export const wasLocallyLoggedOut = (storage = browserStorage()) => {
  try { return storage?.getItem(LOCAL_LOGOUT_KEY) === '1'; } catch { return true; }
};

export const sanitizeAuthUrl = (location, history) => {
  const params = new URLSearchParams(location.search || '');
  const reset = params.get('mode') === 'reset-password';
  const credentialKey = key => /^(token|access_?token|refresh_?token|tempToken|twoFactorToken|completion_?token)$/i.test(key);
  let removed = false;
  for (const key of [...params.keys()]) {
    if (credentialKey(key) && !(key === 'token' && reset && !/^[^.]+\.[^.]+\.[^.]+$/.test(params.get(key)))) {
      params.delete(key);
      removed = true;
    }
  }
  let hash = location.hash || '';
  const fragment = new URLSearchParams(hash.slice(1));
  for (const key of [...fragment.keys()]) {
    if (credentialKey(key)) { fragment.delete(key); removed = true; }
  }
  if (hash && [...new URLSearchParams(hash.slice(1)).keys()].some(credentialKey)) {
    hash = fragment.size ? `#${fragment}` : '';
  }
  if (removed) {
    params.delete('status');
    params.set('method', 'email');
  }
  const search = params.size ? `?${params}` : '';
  if (removed) history?.replaceState(null, '', `${location.pathname}${search}${hash}`);
  return { removed, search };
};

export const revokeAndClearSession = async ({ revoke, clear }) => {
  clear();
  try {
    await revoke();
    return { success: true, localLogout: true, serverRevoked: true };
  } catch (error) {
    return { success: false, localLogout: true, serverRevoked: false,
      code: 'SERVER_REVOCATION_FAILED', error: error?.message || 'Server session revocation failed.' };
  }
};
