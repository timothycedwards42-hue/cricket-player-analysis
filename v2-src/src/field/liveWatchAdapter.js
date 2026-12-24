import { supabase } from '../data/supabaseClient.js';
import { SUPABASE_TABLE } from '../config.js';

export const LIVE_WATCH_CONTROL_ID = 'live_watch_control';
export const LIVE_WATCH_ADAPTER_URL_KEY = 'cpa_live_watch_adapter_url';
export const DEFAULT_LIVE_WATCH_ADAPTER_URL = 'https://ovrjwhbtkndfmamwxvci.supabase.co/functions/v1/hyper-processor';
export const LIVE_WATCH_WORKFLOW_URL = 'https://github.com/timothycedwards42-hue/sca-scorebook-generator/actions/workflows/watch-live-match.yml';

export function extractPlayCricketMatchId(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const urlMatch = s.match(/play\.cricket\.com\.au\/match\/([a-f0-9-]{8,})/i);
  if (urlMatch) return urlMatch[1];
  const qpMatch = s.match(/[?&]matchId=([a-f0-9-]{8,})/i);
  if (qpMatch) return qpMatch[1];
  return s.replace(/\s+/g, '');
}

export function getSavedAdapterUrl() {
  try {
    const saved = String(localStorage.getItem(LIVE_WATCH_ADAPTER_URL_KEY) || '').trim();
    return saved || DEFAULT_LIVE_WATCH_ADAPTER_URL;
  } catch {
    return DEFAULT_LIVE_WATCH_ADAPTER_URL;
  }
}

export function setSavedAdapterUrl(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(LIVE_WATCH_ADAPTER_URL_KEY, clean);
    else localStorage.removeItem(LIVE_WATCH_ADAPTER_URL_KEY);
  } catch {}
  return clean;
}

export async function fetchLiveWatchControl() {
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('id, saved_at, session_tag, report')
    .eq('id', LIVE_WATCH_CONTROL_ID)
    .maybeSingle();
  if (error) throw error;
  if (!data || !data.report || typeof data.report !== 'object') {
    return null;
  }
  return {
    id: data.id,
    savedAt: data.saved_at || '',
    ...data.report
  };
}

export async function saveLiveWatchControl(patch = {}) {
  const now = new Date();
  const nowIso = now.toISOString();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const cleanMatchId = extractPlayCricketMatchId(patch.matchUrl || patch.matchId || '');
  const report = {
    _liveWatchControl: true,
    teamName: String(patch.teamName || '').trim(),
    matchUrl: String(patch.matchUrl || '').trim(),
    matchId: cleanMatchId,
    intervalSec: Math.max(20, Number(patch.intervalSec) || 60),
    maxMinutes: Math.max(15, Number(patch.maxMinutes) || 360),
    status: String(patch.status || 'idle'),
    requestedAt: patch.requestedAt || nowIso,
    requestedBy: String(patch.requestedBy || '').trim(),
    lastPollAt: patch.lastPollAt || '',
    lastSummary: String(patch.lastSummary || '').trim(),
    error: String(patch.error || '').trim(),
    runUrl: String(patch.runUrl || '').trim()
  };

  const payload = {
    id: LIVE_WATCH_CONTROL_ID,
    player_name: '__live_watch_control__',
    discipline: 'live_training',
    session_tag: report.teamName ? `Live Watch · ${report.teamName}` : 'Live Watch Control',
    file_stamp: stamp,
    saved_at: nowIso,
    handedness: '',
    style: '',
    thumbnail: null,
    clips_meta: [],
    report
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert(payload, { onConflict: 'id' });
  if (error) throw error;
  return { id: LIVE_WATCH_CONTROL_ID, savedAt: nowIso, ...report };
}

/**
 * Calls the optional server-side dispatch relay (e.g. Supabase Edge Function or
 * Cloud Run adapter) to trigger or cancel the GitHub Actions workflow without
 * ever storing a GitHub token in browser code.
 */
export async function callLiveWatchRelay(adapterUrl, action, body = {}) {
  const base = String(adapterUrl || '').trim().replace(/\/+$/, '');
  if (!base) return { dispatched: false, reason: 'no_adapter_url' };

  const headers = { 'Content-Type': 'application/json' };
  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data?.session?.access_token;
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
  } catch {}

  const res = await fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action, ...body })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || json.message || `Adapter returned HTTP ${res.status}`);
  }
  return { dispatched: true, ...json };
}
