export const DEFAULT_SUPABASE_URL = 'https://ovrjwhbtkndfmamwxvci.supabase.co';
export const DEFAULT_SUPABASE_KEY = 'sb_publishable_14eR8bqUa0HUhiRIUt0exQ_dxwL7A9n';
export const SUPABASE_TABLE = 'cricket_analyses';
export const STORAGE_PREFIX = 'cpa_v2_';
export const IDB_NAME = 'CricketAnalysisV2';
export const IDB_STORE = 'frames_cache';
export const V1_URL = '../';

export function getSupabaseConfig() {
  try {
    const v2Url = localStorage.getItem(`${STORAGE_PREFIX}supabase_url`);
    const v2Key = localStorage.getItem(`${STORAGE_PREFIX}supabase_key`);
    if (v2Url && v2Key) return { url: v2Url.trim(), key: v2Key.trim() };
    // Read-only fallback to v1 connection keys if configured locally
    const v1Url = localStorage.getItem('cpa_supabase_url');
    const v1Key = localStorage.getItem('cpa_supabase_key');
    if (v1Url && v1Key) return { url: v1Url.trim(), key: v1Key.trim() };
  } catch {}
  return { url: DEFAULT_SUPABASE_URL, key: DEFAULT_SUPABASE_KEY };
}

export function getLocalItem(key, fallback = '') {
  try {
    const val = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function setLocalItem(key, value) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, String(value));
  } catch {}
}

export function getLocalJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function setLocalJson(key, value) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {}
}
