const SHARE_TOKEN_SESSION_KEY = 'cpa_v2_share_token';

let authClient = null;
let activeShareToken = '';
let currentAccess = {
  status: 'loading', // 'loading' | 'ready' | 'auth_required' | 'invalid_token' | 'unauthorized_user'
  backendMode: 'legacy', // 'legacy' | 'phase1' | 'hardened'
  source: 'legacy_open', // 'auth' | 'token' | 'legacy_open' | 'none'
  role: 'owner', // 'owner' | 'coach' | 'player' | 'none'
  user: null,
  tokenInfo: null,
  hasOwnerSession: false,
  errorMessage: ''
};

try {
  const saved = sessionStorage.getItem(SHARE_TOKEN_SESSION_KEY);
  if (saved) activeShareToken = saved.trim();
} catch {}

export function initAuthClient(client) {
  authClient = client;
}

function getClient() {
  if (!authClient) {
    throw new Error('Auth client is not initialized yet.');
  }
  return authClient;
}

export function getActiveShareToken() {
  return activeShareToken;
}

export function setActiveShareToken(tok) {
  const clean = String(tok || '').trim();
  activeShareToken = clean;
  try {
    if (clean) sessionStorage.setItem(SHARE_TOKEN_SESSION_KEY, clean);
    else sessionStorage.removeItem(SHARE_TOKEN_SESSION_KEY);
  } catch {}
  return clean;
}

export function clearActiveShareToken() {
  return setActiveShareToken('');
}

export function getCurrentAccess() {
  return currentAccess;
}

export function setCurrentAccess(acc) {
  if (acc && typeof acc === 'object') {
    currentAccess = acc;
  }
  return currentAccess;
}

/**
 * Wraps fetch to attach x-share-token ONLY on requests targeting our Supabase
 * origin so share tokens are never leaked to third-party APIs (e.g. Gemini).
 */
export function createAuthorizedFetch(supabaseUrl) {
  const baseOrigin = (() => {
    try {
      return new URL(String(supabaseUrl || '')).origin.toLowerCase();
    } catch {
      return String(supabaseUrl || '').trim().toLowerCase().replace(/\/+$/, '');
    }
  })();

  return (input, init = {}) => {
    const token = activeShareToken;
    if (!token || !baseOrigin) {
      return fetch(input, init);
    }

    const rawUrl = typeof input === 'string'
      ? input
      : (input && typeof input.url === 'string' ? input.url : String(input || ''));
    let targetMatches = false;
    try {
      targetMatches = new URL(rawUrl, window.location.href).origin.toLowerCase() === baseOrigin;
    } catch {
      targetMatches = rawUrl.toLowerCase().startsWith(baseOrigin);
    }

    if (!targetMatches) {
      return fetch(input, init);
    }

    const baseHeaders = init.headers || (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined);
    const headers = new Headers(baseHeaders);
    if (!headers.has('x-share-token')) {
      headers.set('x-share-token', token);
    }
    return fetch(input, { ...init, headers });
  };
}

export function isSupabaseAuthCallbackHash(rawHash) {
  const h = String(rawHash || '').replace(/^#/, '');
  if (!h) return false;
  if (/(?:^|&)(access_token|refresh_token|provider_token|error_description)=/i.test(h)) {
    return true;
  }
  if (/(?:^|&)type=(recovery|magiclink|invite|signup|email_change)\b/i.test(h)) {
    return true;
  }
  return false;
}

export function isMissingRpcError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err.details || err.hint || '');
  if (code === 'PGRST202' || code === '42883') return true;
  return /could not find the function|function .* does not exist/i.test(msg);
}

function getRedirectUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

export async function checkHasOwnerAuthSession() {
  const sb = getClient();
  try {
    const { data: sessData } = await sb.auth.getSession();
    if (!sessData?.session) return false;
    const { data, error } = await sb.rpc('cpa_is_owner');
    if (error) return false;
    return Boolean(data);
  } catch {
    return false;
  }
}

export async function resolveAccessSession({ hashToken = '', hashShare = '' } = {}) {
  const sb = getClient();
  const cleanHashToken = String(hashToken || '').trim();
  const cleanHashShare = hashShare === 'player' || hashShare === 'coach' ? hashShare : '';

  if (cleanHashToken) {
    setActiveShareToken(cleanHashToken);
    const hasOwnerSession = await checkHasOwnerAuthSession();
    try {
      const { data, error } = await sb.rpc('cpa_resolve_share_token', { p_token: cleanHashToken });
      if (error) {
        if (isMissingRpcError(error)) {
          return {
            status: 'invalid_token',
            backendMode: 'legacy',
            source: 'none',
            role: 'none',
            user: null,
            tokenInfo: null,
            hasOwnerSession: false,
            errorMessage: 'Secure share links require Option G Step 1 SQL to be installed in Supabase.'
          };
        }
        return {
          status: 'invalid_token',
          backendMode: 'phase1',
          source: 'none',
          role: 'none',
          user: null,
          tokenInfo: null,
          hasOwnerSession,
          errorMessage: error.message || 'Could not validate this share link.'
        };
      }

      if (!data?.valid || (data.role !== 'player' && data.role !== 'coach')) {
        return {
          status: 'invalid_token',
          backendMode: data?.requires_auth ? 'hardened' : 'phase1',
          source: 'none',
          role: 'none',
          user: null,
          tokenInfo: null,
          hasOwnerSession,
          errorMessage: 'This share link is invalid, expired, or has been revoked. Ask your coach for a new link or sign in.'
        };
      }

      return {
        status: 'ready',
        backendMode: data.requires_auth ? 'hardened' : 'phase1',
        source: 'token',
        role: data.role,
        user: null,
        tokenInfo: {
          role: data.role,
          playerName: String(data.player_name || '').trim(),
          label: String(data.label || '').trim(),
          expiresAt: data.expires_at || null
        },
        hasOwnerSession,
        errorMessage: ''
      };
    } catch (err) {
      return {
        status: 'invalid_token',
        backendMode: 'phase1',
        source: 'none',
        role: 'none',
        user: null,
        tokenInfo: null,
        hasOwnerSession,
        errorMessage: err?.message || 'Could not reach Supabase to verify this share link.'
      };
    }
  }

  // No share token in URL: clear any stale token header before checking session.
  clearActiveShareToken();

  try {
    await sb.auth.getSession();
  } catch {}

  try {
    const { data, error } = await sb.rpc('cpa_whoami');
    if (error) {
      if (isMissingRpcError(error)) {
        return {
          status: 'ready',
          backendMode: 'legacy',
          source: 'legacy_open',
          role: cleanHashShare || 'owner',
          user: null,
          tokenInfo: null,
          hasOwnerSession: false,
          errorMessage: ''
        };
      }
      throw error;
    }

    const backendMode = data?.requires_auth ? 'hardened' : 'phase1';

    if (data?.authenticated) {
      const authRole = String(data.role || 'none').toLowerCase();
      if (authRole === 'owner' || authRole === 'coach' || authRole === 'player') {
        return {
          status: 'ready',
          backendMode,
          source: 'auth',
          role: authRole,
          user: {
            id: data.user_id || '',
            email: String(data.email || '').trim(),
            displayName: String(data.display_name || '').trim(),
            allowedPlayers: Array.isArray(data.allowed_players) ? data.allowed_players.filter(Boolean) : []
          },
          tokenInfo: null,
          hasOwnerSession: authRole === 'owner',
          errorMessage: ''
        };
      }

      return {
        status: 'unauthorized_user',
        backendMode,
        source: 'auth',
        role: 'none',
        user: {
          id: data.user_id || '',
          email: String(data.email || '').trim(),
          displayName: '',
          allowedPlayers: []
        },
        tokenInfo: null,
        hasOwnerSession: false,
        errorMessage: 'Your account is signed in, but no Cricket Studio role has been assigned yet. Ask the owner to add your email in Team Access.'
      };
    }

    if (data?.requires_auth) {
      return {
        status: 'auth_required',
        backendMode: 'hardened',
        source: 'none',
        role: 'none',
        user: null,
        tokenInfo: null,
        hasOwnerSession: false,
        errorMessage: cleanHashShare
          ? 'Legacy unsigned share links are disabled now that server-side security is active. Ask your coach for a secure share link or sign in.'
          : ''
      };
    }

    return {
      status: 'ready',
      backendMode: 'phase1',
      source: 'legacy_open',
      role: cleanHashShare || 'owner',
      user: null,
      tokenInfo: null,
      hasOwnerSession: false,
      errorMessage: ''
    };
  } catch (err) {
    // If Supabase failed unexpectedly (e.g. network hiccup), degrade safely to auth gate on hardened error
    return {
      status: 'auth_required',
      backendMode: 'phase1',
      source: 'none',
      role: 'none',
      user: null,
      tokenInfo: null,
      hasOwnerSession: false,
      errorMessage: err?.message || 'Could not verify your session with Supabase.'
    };
  }
}

export async function signInWithPassword(email, password) {
  const sb = getClient();
  const { data, error } = await sb.auth.signInWithPassword({
    email: String(email || '').trim(),
    password: String(password || '')
  });
  if (error) throw error;
  return data;
}

export async function signInWithMagicLink(email) {
  const sb = getClient();
  const { data, error } = await sb.auth.signInWithOtp({
    email: String(email || '').trim(),
    options: {
      emailRedirectTo: getRedirectUrl(),
      shouldCreateUser: false
    }
  });
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email) {
  const sb = getClient();
  const { data, error } = await sb.auth.resetPasswordForEmail(
    String(email || '').trim(),
    { redirectTo: getRedirectUrl() }
  );
  if (error) throw error;
  return data;
}

export async function updateCurrentPassword(newPassword) {
  const sb = getClient();
  const { data, error } = await sb.auth.updateUser({
    password: String(newPassword || '')
  });
  if (error) throw error;
  return data;
}

export async function signOut() {
  clearActiveShareToken();
  const sb = getClient();
  const { error } = await sb.auth.signOut();
  if (error) throw error;
}

export function subscribeAuthChanges(handler) {
  const sb = getClient();
  const { data } = sb.auth.onAuthStateChange((event, session) => {
    handler?.(event, session);
  });
  return () => data?.subscription?.unsubscribe?.();
}

// --- Owner Admin RPCs ---

export async function createShareToken({ role, playerName = '', label = '', expiresInDays = null } = {}) {
  const sb = getClient();
  const daysNum = Number(expiresInDays);
  const { data, error } = await sb.rpc('cpa_create_share_token', {
    p_role: role,
    p_player_name: playerName || '',
    p_label: label || '',
    p_expires_in_days: Number.isFinite(daysNum) && daysNum > 0 ? Math.round(daysNum) : null
  });
  if (error) throw error;
  return data;
}

export async function listShareTokens() {
  const sb = getClient();
  const { data, error } = await sb.rpc('cpa_list_share_tokens');
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export async function revokeShareToken(id) {
  const sb = getClient();
  const { data, error } = await sb.rpc('cpa_revoke_share_token', { p_id: id });
  if (error) throw error;
  return Boolean(data);
}

export async function listUserRoles() {
  const sb = getClient();
  const { data, error } = await sb.rpc('cpa_list_user_roles');
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export async function upsertUserRole({ email, role, displayName = '', allowedPlayers = [] } = {}) {
  const sb = getClient();
  const { data, error } = await sb.rpc('cpa_upsert_user_role', {
    p_email: String(email || '').trim().toLowerCase(),
    p_role: role,
    p_display_name: String(displayName || '').trim(),
    p_allowed_players: Array.isArray(allowedPlayers) ? allowedPlayers.filter(Boolean) : []
  });
  if (error) throw error;
  return data;
}

export async function deleteUserRole(id) {
  const sb = getClient();
  const { data, error } = await sb.rpc('cpa_delete_user_role', { p_id: id });
  if (error) throw error;
  return Boolean(data);
}
