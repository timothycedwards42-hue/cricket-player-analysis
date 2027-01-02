import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_TABLE,
  getSupabaseConfig,
  getLocalJson,
  setLocalJson
} from '../config.js';
import {
  getCachedFrames,
  setCachedFrames,
  getLocalRecordingBlob,
  putLocalRecordingBlob,
  deleteLocalRecordingBlob
} from './localCache.js';

const RECORDINGS_BUCKET = 'coach-recordings';
const MAX_CLOUD_ROW_BLOB_BYTES = 8 * 1024 * 1024;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read recording'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl, fallbackMime = 'video/webm') {
  const s = String(dataUrl || '');
  const comma = s.indexOf(',');
  if (comma < 0) return null;
  const header = s.slice(0, comma);
  const b64 = s.slice(comma + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
import {
  buildCoachNotesMirror,
  getCommentAuthor,
  createCommentId
} from '../ui/commentThread.js';
import {
  createAuthorizedFetch,
  getActiveShareToken,
  getCurrentAccess,
  initAuthClient,
  isMissingRpcError
} from './authSession.js';

const { url: sbUrl, key: sbKey } = getSupabaseConfig();
export const supabase = createClient(sbUrl, sbKey, {
  auth: {
    detectSessionInUrl: true,
    persistSession: true,
    autoRefreshToken: true
  },
  global: {
    fetch: createAuthorizedFetch(sbUrl)
  }
});
initAuthClient(supabase);

function shouldUsePlayerRpc() {
  const acc = getCurrentAccess();
  return Boolean(acc && acc.role === 'player' && acc.backendMode !== 'legacy');
}

function shouldUseWorkspaceRpc() {
  const acc = getCurrentAccess();
  return Boolean(acc && acc.backendMode !== 'legacy' && (acc.role === 'player' || acc.source === 'auth' || acc.source === 'token'));
}

export function normalizePlayerKey(name) {
  return String(name || '').trim().toLowerCase();
}

export function escapeLikePattern(val) {
  return String(val || '').replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function buildMatchNameVariants(playerName) {
  const parts = String(playerName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const full = parts.join(' ');
  const out = [full];
  if (parts.length >= 2) {
    const firstInit = parts[0][0];
    const last = parts[parts.length - 1];
    if (firstInit && last) {
      out.push(`${firstInit} ${last}`, `${firstInit}. ${last}`);
    }
  }
  const seen = new Set();
  const deduped = [];
  for (const v of out) {
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(v);
  }
  return deduped;
}

const playerRawVariants = new Map();

const EXCLUDED_ROLES = new Set([
  'live_training',
  'custom_drills',
  'coach_team',
  'coach_philosophy',
  'model_vault',
  'progress_report'
]);

const GENERIC_PLAYER_NAMES = new Set([
  '',
  'model / reference',
  'pro reference',
  'ideal reference',
  'unassigned',
  'test',
  'demo'
]);

function normalizeDateKey(fileStamp, savedAt) {
  const s = String(fileStamp || savedAt || '').trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const dmy = s.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  if (savedAt) {
    const dt = new Date(savedAt);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  }
  return 'unknown';
}

function parseTimestampSec(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*s\b/i) || s.match(/^(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]);
  const mmss = s.match(/(\d+):(\d+(?:\.\d+)?)/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  return null;
}

export async function fetchDirectoryIndex() {
  if (shouldUsePlayerRpc()) {
    const acc = getCurrentAccess();
    const names = acc?.source === 'token'
      ? (acc.tokenInfo?.playerName ? [acc.tokenInfo.playerName] : [])
      : (Array.isArray(acc?.user?.allowedPlayers) ? acc.user.allowedPlayers.filter(Boolean) : []);
    const players = names.map((name) => ({ name, clipCount: 0, lastSavedAt: '' }));
    return { players, totalClips: 0, rows: [] };
  }

  const PAGE_SIZE = 500;
  const MAX_PAGES = 4;
  const rows = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag')
      .order('saved_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = Array.isArray(data) ? data : [];
    for (const r of batch) {
      if (EXCLUDED_ROLES.has(String(r.discipline || '').toLowerCase())) continue;
      rows.push(r);
    }
    if (batch.length < PAGE_SIZE) break;
  }

  playerRawVariants.clear();
  const playerMap = new Map();
  let totalClips = 0;

  for (const r of rows) {
    const rawName = String(r.player_name || '');
    const name = rawName.trim();
    const low = normalizePlayerKey(name);
    if (GENERIC_PLAYER_NAMES.has(low)) continue;
    if (!playerRawVariants.has(low)) playerRawVariants.set(low, new Set());
    const variantSet = playerRawVariants.get(low);
    if (rawName) variantSet.add(rawName);
    variantSet.add(name);
    const disc = String(r.discipline || 'batting').toLowerCase();
    const isClip = disc === 'batting' || disc === 'bowling' || disc === 'lbw' || disc === 'fielding';
    if (!playerMap.has(low)) {
      playerMap.set(low, { name, clipCount: 0, lastSavedAt: r.saved_at || '' });
    }
    const entry = playerMap.get(low);
    if (entry.name === entry.name.toLowerCase() && name !== name.toLowerCase()) {
      entry.name = name;
    }
    if (isClip) {
      entry.clipCount += 1;
      totalClips += 1;
    }
    if (String(r.saved_at || '') > String(entry.lastSavedAt || '')) {
      entry.lastSavedAt = r.saved_at || '';
    }
  }

  const players = Array.from(playerMap.values()).sort((a, b) => {
    if (b.clipCount !== a.clipCount) return b.clipCount - a.clipCount;
    return a.name.localeCompare(b.name);
  });

  return { players, totalClips, rows };
}

export function getTrainingPlanRecordId(playerName) {
  return `plan_${String(playerName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
}

export async function savePlayerTrainingPlan(playerName, drills, legacyIds = []) {
  const clean = String(playerName || '').trim();
  if (!clean) throw new Error('Select a player first.');
  const canonicalId = getTrainingPlanRecordId(clean);
  const cleanDrills = Array.isArray(drills) ? drills : [];
  const now = new Date();
  const nowIso = now.toISOString();
  const pad = (n) => String(n).padStart(2, '0');
  const fileStamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  const payload = {
    id: canonicalId,
    player_name: clean,
    discipline: 'training_plan',
    session_tag: 'Training Plan',
    file_stamp: fileStamp,
    saved_at: nowIso,
    handedness: '',
    style: '',
    thumbnail: null,
    clips_meta: [],
    report: { _trainingPlan: true, drills: cleanDrills }
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert(payload, { onConflict: 'id' });
  if (error) throw error;

  const dupIds = Array.isArray(legacyIds)
    ? legacyIds.filter((id) => id && id !== canonicalId)
    : [];
  for (const dupId of dupIds) {
    try {
      await supabase.from(SUPABASE_TABLE).delete().eq('id', dupId);
    } catch {}
  }

  return cleanDrills;
}

export async function logDrillPractice(playerName, drillId, dateStr = '') {
  const clean = String(playerName || '').trim();
  if (!clean) throw new Error('Select a player first.');
  const { data, error } = await supabase.rpc('cpa_log_drill_practice', {
    p_player_name: clean,
    p_drill_id: String(drillId || ''),
    p_date: dateStr || null,
    p_token: getActiveShareToken() || null
  });
  if (error) throw error;
  return data;
}

export async function fetchPlayerWorkspace(playerName) {
  const clean = String(playerName || '').trim();
  const low = normalizePlayerKey(clean);
  if (!clean) {
    return { profile: null, trainingPlan: [], coachingSessions: [], playerReports: [], clips: [], modelClipCount: 0 };
  }

  let data;
  let error;
  let useDirect = !shouldUseWorkspaceRpc();

  if (!useDirect) {
    const res = await supabase.rpc('cpa_player_workspace', {
      p_player_name: clean,
      p_token: getActiveShareToken() || null
    });
    if (res.error && !shouldUsePlayerRpc() && isMissingRpcError(res.error)) {
      useDirect = true;
    } else {
      data = res.data;
      error = res.error;
    }
  }

  if (useDirect) {
    const rawSet = playerRawVariants.get(low);
    const variants = Array.from(new Set([...(rawSet ? Array.from(rawSet) : []), clean].filter(Boolean)));
    let query = supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag, handedness, style, thumbnail, report');
    if (variants.length > 1 || (variants.length === 1 && variants[0] !== clean)) {
      query = query.in('player_name', variants);
    } else {
      query = query.ilike('player_name', escapeLikePattern(clean));
    }
    const res = await query
      .order('saved_at', { ascending: false })
      .limit(400);
    data = res.data;
    error = res.error;
  }

  if (error) throw error;
  const rows = (Array.isArray(data) ? data : []).filter((row) => !low || normalizePlayerKey(row?.player_name) === low);

  const canonicalPlanId = getTrainingPlanRecordId(clean);
  let profile = null;
  const planRows = [];
  const coachingSessions = [];
  const playerReports = [];
  const clips = [];
  let modelClipCount = 0;

  for (const row of rows) {
    const rep = row.report && typeof row.report === 'object' ? row.report : {};
    const disc = String(row.discipline || 'batting').toLowerCase();

    if (disc === 'custom_drills' || rep._customDrillsLib || disc === 'coach_team' || rep._coachTeam || disc === 'coach_philosophy' || rep._coachPhilosophy || disc === 'model_vault' || rep._modelVault || disc === 'progress_report' || rep._progressReport || disc === 'live_training') {
      continue;
    }
    if (disc === 'player_profile' || rep._playerProfile) {
      if (!profile) profile = rep.profile || {};
      continue;
    }
    if (disc === 'training_plan' || rep._trainingPlan) {
      planRows.push({ id: row.id, drills: Array.isArray(rep.drills) ? rep.drills : [] });
      continue;
    }
    if (disc === 'player_report' || rep._playerReport) {
      playerReports.push({
        id: row.id,
        savedAt: row.saved_at,
        dateKey: normalizeDateKey(row.file_stamp, row.saved_at),
        playerName: row.player_name || clean,
        title: String(rep.title || row.session_tag || 'Player Review Report').trim(),
        report: rep
      });
      continue;
    }
    if (disc === 'coaching_session' || rep._coachingSession) {
      coachingSessions.push({
        id: row.id,
        savedAt: row.saved_at,
        dateKey: normalizeDateKey(row.file_stamp, row.saved_at),
        sessionMeta: rep.sessionMeta || {}
      });
      continue;
    }
    if (rep._modelMeta && rep._modelMeta.isModelClip) {
      modelClipCount += 1;
      continue;
    }

    const isFramesOnly = Boolean(rep._framesOnly) || Object.keys(rep).length === 0;
    const ratingNum = !isFramesOnly && rep.overallRating !== undefined && rep.overallRating !== null && Number.isFinite(Number(rep.overallRating))
      ? Number(rep.overallRating)
      : null;

    const metaRole = String(rep._meta?.role || '').toLowerCase();
    const role = (disc.includes('bowl') || metaRole.includes('bowl'))
      ? 'bowling'
      : (disc === 'lbw' ? 'lbw' : 'batting');

    clips.push({
      id: row.id,
      savedAt: row.saved_at,
      fileStamp: row.file_stamp || '',
      dateKey: normalizeDateKey(row.file_stamp, row.saved_at),
      playerName: row.player_name,
      role,
      sessionTag: row.session_tag || '',
      handedness: row.handedness || '',
      style: row.style || '',
      thumbnail: row.thumbnail || '',
      hasAnalysis: !isFramesOnly,
      report: rep,
      rating: ratingNum,
      clipType: String(rep.clipType || row.session_tag || '').trim(),
      footwork: rep.footwork && rep.footwork !== 'n/a' ? String(rep.footwork) : '',
      cameraAngle: String(rep.cameraAngle || '').trim(),
      hasCorrection: Boolean(rep._aiCorrection?.savedAt),
      framesArchived: Boolean(rep._cloudFramesArchived),
      commentCount: (() => {
        const cArr = Array.isArray(rep._comments) ? rep._comments : [];
        if (cArr.length) return cArr.length;
        const fCount = rep._frameNotes && typeof rep._frameNotes === 'object' ? Object.keys(rep._frameNotes).length : 0;
        const hasLeg = Boolean(String(rep._meta?.coachNotes || rep._note || '').trim());
        return fCount + (hasLeg ? 1 : 0);
      })()
    });
  }

  // Merge drills across canonical and any legacy duplicate training_plan rows
  const trainingPlan = [];
  const trainingPlanLegacyIds = [];
  const seenDrillKeys = new Set();
  for (const pr of planRows) {
    if (pr.id && pr.id !== canonicalPlanId) trainingPlanLegacyIds.push(pr.id);
    for (const d of pr.drills) {
      if (!d || typeof d !== 'object') continue;
      const key = d.id || `${String(d.title || d.name || '').toLowerCase()}|${d.addedAt || ''}`;
      if (seenDrillKeys.has(key)) continue;
      seenDrillKeys.add(key);
      trainingPlan.push(d);
    }
  }

  return { profile, trainingPlan, trainingPlanLegacyIds, coachingSessions, playerReports, clips, modelClipCount };
}

export async function fetchClipFrames(sessionId) {
  if (!sessionId) return [];
  const cached = await getCachedFrames(sessionId);
  if (cached) return cached;

  let clipsMeta = [];
  let refFramesFromRpc = null;
  if (shouldUsePlayerRpc()) {
    const { data, error } = await supabase.rpc('cpa_clip_frames', {
      p_session_id: sessionId,
      p_token: getActiveShareToken() || null
    });
    if (error) throw error;
    clipsMeta = Array.isArray(data?.clips_meta) ? data.clips_meta : [];
    refFramesFromRpc = Array.isArray(data?.reference_frames) ? data.reference_frames : [];
  } else {
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select('clips_meta')
      .eq('id', sessionId)
      .single();
    if (error) throw error;
    clipsMeta = Array.isArray(data?.clips_meta) ? data.clips_meta : [];
  }
  const frames = [];

  for (let cIdx = 0; cIdx < clipsMeta.length; cIdx++) {
    const cm = clipsMeta[cIdx];
    const rawFrames = Array.isArray(cm?.frames) ? cm.frames : [];
    const duration = Number(cm?.duration || 0);
    for (let fIdx = 0; fIdx < rawFrames.length; fIdx++) {
      const f = rawFrames[fIdx];
      const dataUrl = typeof f === 'string' ? f : (f?.dataUrl || f?.url || '');
      if (!dataUrl) continue;
      let ts = parseTimestampSec(f?.timestampSec ?? f?.time ?? f?.ts ?? f?.timestamp);
      if (ts === null && f?.label) ts = parseTimestampSec(f.label);
      if (ts === null && duration > 0 && rawFrames.length > 1) {
        ts = Number(((fIdx / (rawFrames.length - 1)) * duration).toFixed(2));
      }
      frames.push({
        dataUrl,
        timestampSec: ts,
        label: f?.label || (ts !== null ? `${ts.toFixed(2)}s` : `F${frames.length + 1}`),
        clipIndex: cIdx + 1
      });
    }
  }

  if (!frames.length) {
    let refFrames = [];
    if (refFramesFromRpc !== null) {
      refFrames = refFramesFromRpc;
    } else {
      const refRes = await supabase
        .from(SUPABASE_TABLE)
        .select('report')
        .eq('id', sessionId)
        .single();
      if (!refRes.error) {
        refFrames = Array.isArray(refRes.data?.report?._referenceFrames)
          ? refRes.data.report._referenceFrames
          : [];
      }
    }
    for (let fIdx = 0; fIdx < refFrames.length; fIdx++) {
      const f = refFrames[fIdx];
      const dataUrl = typeof f === 'string' ? f : (f?.dataUrl || f?.url || '');
      if (!dataUrl) continue;
      let ts = parseTimestampSec(f?.timestampSec ?? f?.time ?? f?.ts ?? f?.timestamp);
      if (ts === null && f?.label) ts = parseTimestampSec(f.label);
      frames.push({
        dataUrl,
        timestampSec: ts,
        label: f?.label || (ts !== null ? `${ts.toFixed(2)}s` : `F${frames.length + 1}`),
        clipIndex: 1
      });
    }
  }

  if (frames.length) {
    await setCachedFrames(sessionId, frames);
  }
  return frames;
}

function buildNameTokens(playerName) {
  const parts = String(playerName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { full: '', firstInit: '', last: '' };
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  return {
    full: parts.join(' '),
    firstInit: first ? first[0] : '',
    last
  };
}

export async function fetchPlayerRecentMatches(playerName) {
  const clean = String(playerName || '').trim();
  if (!clean) return { matches: [], error: null };

  const variants = buildMatchNameVariants(clean);
  const selectCols = 'match_key, season, team, opponent, round, match_date, player_name, batted, runs, balls, fours, sixes, dismissal, dismissal_type, not_out, bowled, overs, balls_bowled, maidens, runs_conceded, wickets, wides, no_balls';

  try {
    let data;
    let error;
    if (shouldUsePlayerRpc()) {
      const res = await supabase.rpc('cpa_player_matches', {
        p_player_name: clean,
        p_token: getActiveShareToken() || null
      });
      data = res.data;
      error = res.error;
    } else {
      let query = supabase
        .from('player_match_stats')
        .select(selectCols);
      if (variants.length > 1) {
        const orFilter = variants
          .map((v) => `player_name.ilike."${escapeLikePattern(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
          .join(',');
        query = query.or(orFilter);
      } else {
        query = query.ilike('player_name', escapeLikePattern(variants[0] || clean));
      }
      const res = await query
        .order('match_date', { ascending: false })
        .limit(300);
      data = res.data;
      error = res.error;
      // If direct RLS-filtered query hits statement timeout, retry via SECURITY DEFINER RPC
      if (error && /statement timeout|canceling statement/i.test(String(error.message || ''))) {
        const fallback = await supabase.rpc('cpa_player_matches', {
          p_player_name: clean,
          p_token: getActiveShareToken() || null
        });
        if (!fallback.error) {
          data = fallback.data;
          error = null;
        }
      }
    }

    if (error) return { matches: [], error: error.message };

    const seen = new Set();
    const matches = [];
    for (const row of Array.isArray(data) ? data : []) {
      const k = row.match_key || `${row.match_date}_${row.opponent}_${row.team}`;
      if (seen.has(k)) continue;
      seen.add(k);
      matches.push(row);
    }
    return { matches, error: null };
  } catch (err) {
    return { matches: [], error: err.message };
  }
}

export async function saveClipCorrection(sessionId, existingReport, correction) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const nextReport = {
    ...baseReport,
    _aiCorrection: correction
  };
  if (correction.coachFootwork) nextReport.footwork = correction.coachFootwork;
  if (correction.cameraAngle) nextReport.cameraAngle = correction.cameraAngle;

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', sessionId);

  if (error) throw error;

  const list = getLocalJson('corrections', []);
  const filtered = Array.isArray(list) ? list.filter((x) => x && x.sessionId !== sessionId) : [];
  filtered.unshift(correction);
  setLocalJson('corrections', filtered.slice(0, 100));

  return nextReport;
}

export async function fetchModelClips() {
  let data;
  let error;
  if (shouldUsePlayerRpc()) {
    const res = await supabase.rpc('cpa_model_clips', {
      p_token: getActiveShareToken() || null
    });
    data = res.data;
    error = res.error;
  } else {
    const res = await supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag, handedness, style, thumbnail, report')
      .eq('report->_modelMeta->>isModelClip', 'true')
      .order('saved_at', { ascending: false })
      .limit(200);
    data = res.data;
    error = res.error;
  }

  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];

  return rows.map((row) => {
    const rep = row.report && typeof row.report === 'object' ? row.report : {};
    const mm = rep._modelMeta && typeof rep._modelMeta === 'object' ? rep._modelMeta : {};
    const disc = String(row.discipline || 'batting').toLowerCase();
    return {
      id: row.id,
      savedAt: row.saved_at,
      fileStamp: row.file_stamp || '',
      dateKey: normalizeDateKey(row.file_stamp, row.saved_at),
      role: disc.includes('bowl') ? 'bowling' : 'batting',
      handedness: row.handedness || '',
      style: row.style || '',
      thumbnail: row.thumbnail || '',
      report: rep,
      idealShotKey: String(mm.idealShotKey || '').trim(),
      idealAngleKey: String(mm.idealAngleKey || '').trim(),
      modelNote: String(mm.modelNote || '').trim(),
      modelPillars: Array.isArray(mm.modelPillars) ? mm.modelPillars : [],
      isModelClip: true
    };
  });
}

export async function updateModelClipTags(clipId, existingReport, { idealShotKey = '', idealAngleKey = '', autoLabel = '' } = {}) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const prevMeta = baseReport._modelMeta && typeof baseReport._modelMeta === 'object' ? baseReport._modelMeta : {};
  const nextReport = {
    ...baseReport,
    _modelMeta: {
      ...prevMeta,
      isModelClip: true,
      idealShotKey: String(idealShotKey || '').trim(),
      idealAngleKey: String(idealAngleKey || '').trim(),
      modelShotType: String(autoLabel || '').trim()
    }
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', clipId);

  if (error) throw error;
  return nextReport;
}

export async function removeModelClipFromLibrary(clipId, existingReport) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const nextReport = { ...baseReport };
  delete nextReport._modelMeta;

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', clipId);

  if (error) throw error;
  return nextReport;
}

export async function saveClipComments(sessionId, existingReport, nextComments) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const cleanComments = Array.isArray(nextComments) ? nextComments : [];
  const mirror = buildCoachNotesMirror(cleanComments);
  const nextReport = {
    ...baseReport,
    _comments: cleanComments,
    _note: mirror,
    _meta: {
      ...(baseReport._meta && typeof baseReport._meta === 'object' ? baseReport._meta : {}),
      coachNotes: mirror
    }
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', sessionId);

  if (error) throw error;
  return nextReport;
}

export async function saveClipFrameFlags(sessionId, existingReport, nextFlags) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const cleanFlags = Array.isArray(nextFlags) ? nextFlags : [];
  const nextReport = {
    ...baseReport,
    _frameFlags: cleanFlags
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', sessionId);

  if (error) throw error;
  return nextReport;
}

export async function saveClipDrawings(sessionId, existingReport, nextDrawings) {
  const baseReport = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const cleanDrawings = Array.isArray(nextDrawings) ? nextDrawings : [];
  const nextReport = {
    ...baseReport,
    _drawings: cleanDrawings
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', sessionId);

  if (error) throw error;
  return nextReport;
}

export async function saveClipAiReport(sessionId, existingReport, aiReport) {
  const base = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const preservedMeta = base._meta && typeof base._meta === 'object' ? { ...base._meta } : {};
  const nextReport = {
    ...aiReport,
    _meta: {
      ...preservedMeta,
      ...(aiReport?._meta && typeof aiReport._meta === 'object' ? aiReport._meta : {})
    }
  };
  if (preservedMeta.coachNotes && !nextReport._meta.coachNotes) {
    nextReport._meta.coachNotes = preservedMeta.coachNotes;
  }
  if (Array.isArray(base._comments)) nextReport._comments = base._comments;
  if (Array.isArray(base._frameFlags)) nextReport._frameFlags = base._frameFlags;
  if (Array.isArray(base._drawings)) nextReport._drawings = base._drawings;
  if (Array.isArray(base._coachPhases)) nextReport._coachPhases = base._coachPhases;
  if (base._aiCorrection) nextReport._aiCorrection = base._aiCorrection;
  if (base._modelMeta) nextReport._modelMeta = base._modelMeta;
  if (base._note !== undefined) nextReport._note = base._note;
  if (base._cloudFramesArchived) nextReport._cloudFramesArchived = base._cloudFramesArchived;
  if (base._archivedLocally) nextReport._archivedLocally = base._archivedLocally;
  if (base._archiveFilePath) nextReport._archiveFilePath = base._archiveFilePath;
  delete nextReport._framesOnly;

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({ report: nextReport })
    .eq('id', sessionId);

  if (error) throw error;
  return nextReport;
}

export async function saveSessionAiSummary(playerName, dateKey, existingSessionRecord, aiSummary) {
  const cleanName = String(playerName || '').trim();
  const cleanDate = String(dateKey || '').trim();
  if (!cleanName || !cleanDate || cleanDate === 'all') {
    throw new Error('Select a valid player and session date first.');
  }
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const recId = existingSessionRecord?.id || `session_${slug}_${cleanDate}`;
  const mergedMeta = {
    dateKey: cleanDate,
    title: '',
    focusAreas: [],
    plan: '',
    outcomes: '',
    comments: [],
    ...(existingSessionRecord?.sessionMeta || {}),
    aiSummary
  };
  const reportObj = { _coachingSession: true, sessionMeta: mergedMeta };
  const savedAt = existingSessionRecord?.savedAt || `${cleanDate}T12:00:00.000Z`;

  if (existingSessionRecord?.id) {
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .update({ report: reportObj })
      .eq('id', recId);
    if (error) throw error;
  } else {
    const payload = {
      id: recId,
      player_name: cleanName,
      discipline: 'coaching_session',
      session_tag: mergedMeta.title || `Session ${cleanDate}`,
      file_stamp: `${cleanDate} 12:00`,
      saved_at: savedAt,
      handedness: '',
      style: '',
      thumbnail: null,
      clips_meta: [],
      report: reportObj
    };
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .upsert(payload, { onConflict: 'id' });
    if (error) throw error;
  }

  return {
    id: recId,
    savedAt,
    dateKey: cleanDate,
    sessionMeta: mergedMeta
  };
}

export async function saveSessionVoiceovers(playerName, dateKey, existingSessionRecord, nextVoiceovers) {
  const cleanName = String(playerName || '').trim();
  const cleanDate = String(dateKey || '').trim();
  if (!cleanName || !cleanDate || cleanDate === 'all') {
    throw new Error('Select a valid player and session date first.');
  }
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const recId = existingSessionRecord?.id || `session_${slug}_${cleanDate}`;
  const cleanList = Array.isArray(nextVoiceovers) ? nextVoiceovers : [];
  const mergedMeta = {
    dateKey: cleanDate,
    title: '',
    focusAreas: [],
    plan: '',
    outcomes: '',
    aiSummary: null,
    comments: [],
    ...(existingSessionRecord?.sessionMeta || {}),
    coachVoiceovers: cleanList
  };
  const reportObj = { _coachingSession: true, sessionMeta: mergedMeta };
  const savedAt = existingSessionRecord?.savedAt || `${cleanDate}T12:00:00.000Z`;

  if (existingSessionRecord?.id) {
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .update({ report: reportObj })
      .eq('id', recId);
    if (error) throw error;
  } else {
    const payload = {
      id: recId,
      player_name: cleanName,
      discipline: 'coaching_session',
      session_tag: mergedMeta.title || `Session ${cleanDate}`,
      file_stamp: `${cleanDate} 12:00`,
      saved_at: savedAt,
      handedness: '',
      style: '',
      thumbnail: null,
      clips_meta: [],
      report: reportObj
    };
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .upsert(payload, { onConflict: 'id' });
    if (error) throw error;
  }

  return {
    id: recId,
    savedAt,
    dateKey: cleanDate,
    sessionMeta: mergedMeta
  };
}

export async function uploadRecordingMedia(recId, blob, { playerName = '', clipId = '', dateKey = '', fileName = '' } = {}) {
  await putLocalRecordingBlob(recId, blob, { fileName, playerName, clipId, dateKey });

  const safeSlug = String(playerName || 'player').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'player';
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || (blob?.type?.includes('mp4') ? 'mp4' : 'webm');
  const storagePath = `${safeSlug}/${dateKey || 'general'}/${recId}.${ext}`;

  // Tier 1 (<= 8 MB): Companion cloud row so player share links can stream
  // securely through cpa_recording_blob even when Storage bucket is private.
  if (blob && blob.size <= MAX_CLOUD_ROW_BLOB_BYTES) {
    try {
      const dataUrl = await blobToDataUrl(blob);
      const blobRowId = `vo_blob_${recId}`;
      const cleanDate = dateKey || new Date().toISOString().slice(0, 10);
      const payload = {
        id: blobRowId,
        player_name: String(playerName || 'Recording').trim(),
        discipline: 'live_training',
        session_tag: 'coach_recording_blob',
        file_stamp: cleanDate,
        saved_at: new Date().toISOString(),
        handedness: '',
        style: '',
        thumbnail: null,
        clips_meta: [{ dataUrl, mimeType: blob.type || 'video/webm' }],
        report: { _recordingBlob: true, recordingId: recId, clipId, dateKey: cleanDate }
      };
      const { error } = await supabase
        .from(SUPABASE_TABLE)
        .upsert(payload, { onConflict: 'id' });
      if (!error) {
        return {
          storageMode: 'cloud_row',
          storageBucket: '',
          storagePath: '',
          storageUrl: '',
          cloudBlobRowId: blobRowId
        };
      }
    } catch {}
  }

  // Tier 2 (> 8 MB or fallback): Supabase Storage bucket (private under Option G Step 2).
  try {
    const { error } = await supabase.storage
      .from(RECORDINGS_BUCKET)
      .upload(storagePath, blob, {
        contentType: blob?.type || 'video/webm',
        upsert: true
      });
    if (!error) {
      let storageUrl = '';
      try {
        const { data: pub } = supabase.storage.from(RECORDINGS_BUCKET).getPublicUrl(storagePath);
        if (pub?.publicUrl) storageUrl = pub.publicUrl;
      } catch {}
      return {
        storageMode: 'storage',
        storageBucket: RECORDINGS_BUCKET,
        storagePath,
        storageUrl,
        cloudBlobRowId: ''
      };
    }
  } catch {}

  // Tier 3: Local IndexedDB only
  return {
    storageMode: 'local',
    storageBucket: '',
    storagePath: '',
    storageUrl: '',
    cloudBlobRowId: ''
  };
}

export async function resolveRecordingPlaybackUrl(rec) {
  if (!rec || !rec.id) return null;
  const localBlob = await getLocalRecordingBlob(rec.id);
  if (localBlob) {
    return { url: URL.createObjectURL(localBlob), blob: localBlob, revoke: true };
  }
  if (rec.cloudBlobRowId) {
    try {
      let clipsMeta = null;
      if (shouldUsePlayerRpc()) {
        const { data, error } = await supabase.rpc('cpa_recording_blob', {
          p_blob_row_id: rec.cloudBlobRowId,
          p_token: getActiveShareToken() || null
        });
        if (error) return null;
        clipsMeta = Array.isArray(data) ? data : null;
      } else {
        const { data, error } = await supabase
          .from(SUPABASE_TABLE)
          .select('clips_meta')
          .eq('id', rec.cloudBlobRowId)
          .single();
        if (error) return null;
        clipsMeta = Array.isArray(data?.clips_meta) ? data.clips_meta : null;
      }
      const meta = clipsMeta ? clipsMeta[0] : null;
      if (!meta?.dataUrl) return null;
      const blob = dataUrlToBlob(meta.dataUrl, meta.mimeType || rec.mimeType || 'video/webm');
      if (!blob) return null;
      await putLocalRecordingBlob(rec.id, blob, { fileName: rec.fileName || '', dateKey: rec.dateKey || '' });
      return { url: URL.createObjectURL(blob), blob, revoke: true };
    } catch {
      return null;
    }
  }
  if (rec.storageBucket && rec.storagePath) {
    if (getCurrentAccess()?.source === 'auth') {
      try {
        const { data, error } = await supabase.storage
          .from(rec.storageBucket)
          .createSignedUrl(rec.storagePath, 3600);
        if (!error && data?.signedUrl) {
          return { url: data.signedUrl, blob: null, revoke: false };
        }
      } catch {}
    }
  }
  if (rec.storageUrl) {
    return { url: rec.storageUrl, blob: null, revoke: false };
  }
  return null;
}

export async function deleteRecordingMedia(rec) {
  if (!rec) return;
  if (rec.id) await deleteLocalRecordingBlob(rec.id);
  if (rec.storageBucket && rec.storagePath) {
    try {
      await supabase.storage.from(rec.storageBucket).remove([rec.storagePath]);
    } catch {}
  }
  if (rec.cloudBlobRowId) {
    try {
      await supabase.from(SUPABASE_TABLE).delete().eq('id', rec.cloudBlobRowId);
    } catch {}
  }
}

export async function saveSessionComments(playerName, dateKey, existingSessionRecord, nextComments) {
  const cleanName = String(playerName || '').trim();
  const cleanDate = String(dateKey || '').trim();
  if (!cleanName || !cleanDate || cleanDate === 'all') {
    throw new Error('Select a valid player and session date first.');
  }
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const recId = existingSessionRecord?.id || `session_${slug}_${cleanDate}`;
  const cleanComments = Array.isArray(nextComments) ? nextComments : [];
  const mergedMeta = {
    dateKey: cleanDate,
    title: '',
    focusAreas: [],
    plan: '',
    outcomes: '',
    aiSummary: null,
    ...(existingSessionRecord?.sessionMeta || {}),
    comments: cleanComments
  };
  const reportObj = { _coachingSession: true, sessionMeta: mergedMeta };
  const savedAt = existingSessionRecord?.savedAt || `${cleanDate}T12:00:00.000Z`;

  if (existingSessionRecord?.id) {
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .update({ report: reportObj })
      .eq('id', recId);
    if (error) throw error;
  } else {
    const payload = {
      id: recId,
      player_name: cleanName,
      discipline: 'coaching_session',
      session_tag: mergedMeta.title || `Session ${cleanDate}`,
      file_stamp: `${cleanDate} 12:00`,
      saved_at: savedAt,
      handedness: '',
      style: '',
      thumbnail: null,
      clips_meta: [],
      report: reportObj
    };
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .upsert(payload, { onConflict: 'id' });
    if (error) throw error;
  }

  return {
    id: recId,
    savedAt,
    dateKey: cleanDate,
    sessionMeta: mergedMeta
  };
}

export async function createStoredClip({
  playerName = '',
  role = 'batting',
  dateKey = '',
  sessionTag = '',
  note = '',
  handedness = '',
  style = '',
  frames = [],
  thumbnail = '',
  duration = 0,
  saveAsModel = false,
  phases = []
} = {}) {
  if (!Array.isArray(frames) || !frames.length) {
    throw new Error('No frames extracted for this clip.');
  }
  const cleanRole = String(role || 'batting').toLowerCase().includes('bowl') ? 'bowling' : 'batting';
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '').trim())
    ? String(dateKey).trim()
    : new Date().toISOString().slice(0, 10);
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const fileStamp = `${cleanDate} ${hh}:${mm}`;
  const savedAt = now.toISOString();
  const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanNote = String(note || '').trim();
  const cleanTag = String(sessionTag || '').trim();
  const cleanPlayer = saveAsModel
    ? 'Model / Reference'
    : String(playerName || '').trim();

  if (!saveAsModel && !cleanPlayer) {
    throw new Error('Choose or enter a player name first.');
  }

  const normalizedFrames = frames.map((f, idx) => {
    const t = Number.isFinite(Number(f.timestampSec ?? f.time))
      ? Number(Number(f.timestampSec ?? f.time).toFixed(2))
      : idx;
    return {
      dataUrl: f.dataUrl,
      time: t,
      timestampSec: t,
      label: f.label || `${t.toFixed(2)}s`
    };
  });

  const normalizedPhases = Array.isArray(phases)
    ? phases
        .filter((p) => p && String(p.phase || '').trim() && Number.isFinite(Number(p.timestampSec)))
        .map((p) => {
          const t = Number(Math.max(0, Number(p.timestampSec)).toFixed(2));
          const lbl = String(p.phase).trim();
          return {
            phase: lbl,
            timestamp: `${t.toFixed(2)}s`,
            timestampSec: t,
            observation: String(p.observation || `Coach-tagged ${lbl}`).trim()
          };
        })
    : [];

  const clipTitle = cleanTag || (saveAsModel ? 'Model Reference Clip' : `${cleanRole === 'bowling' ? 'Bowling' : 'Batting'} Clip`);
  const clipsMeta = [
    {
      name: clipTitle,
      angle: 'Auto-detect',
      duration: Number(Number(duration || 0).toFixed(2)),
      notes: cleanNote,
      frames: normalizedFrames
    }
  ];

  let report;
  if (saveAsModel) {
    report = {
      _framesOnly: true,
      ...(normalizedPhases.length ? { phases: normalizedPhases, _coachPhases: normalizedPhases } : {}),
      _modelMeta: {
        isModelClip: true,
        idealShotKey: '',
        idealAngleKey: '',
        modelShotType: '',
        modelNote: cleanNote,
        modelPillars: []
      }
    };
  } else {
    const comments = cleanNote
      ? [
          {
            id: createCommentId(),
            author: getCommentAuthor(),
            text: cleanNote,
            createdAt: savedAt,
            frameIdx: null,
            timestampSec: null
          }
        ]
      : [];
    const mirror = buildCoachNotesMirror(comments);
    report = {
      _framesOnly: true,
      _meta: {
        role: cleanRole,
        ...(mirror ? { coachNotes: mirror } : {})
      },
      ...(mirror ? { _note: mirror } : {}),
      ...(comments.length ? { _comments: comments } : {}),
      ...(normalizedPhases.length ? { phases: normalizedPhases, _coachPhases: normalizedPhases } : {})
    };
  }

  const thumb = thumbnail || normalizedFrames[0]?.dataUrl || '';
  const payload = {
    id,
    player_name: cleanPlayer,
    discipline: cleanRole,
    session_tag: saveAsModel ? '' : cleanTag,
    file_stamp: fileStamp,
    saved_at: savedAt,
    handedness: String(handedness || '').trim(),
    style: String(style || '').trim(),
    thumbnail: thumb,
    clips_meta: clipsMeta,
    report
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .insert(payload);

  if (error) throw error;

  await setCachedFrames(
    id,
    normalizedFrames.map((f) => ({
      dataUrl: f.dataUrl,
      timestampSec: f.timestampSec,
      label: f.label,
      clipIndex: 1
    }))
  );

  if (saveAsModel) {
    return {
      isModel: true,
      clip: null,
      modelClip: {
        id,
        savedAt,
        fileStamp,
        dateKey: cleanDate,
        role: cleanRole,
        handedness: payload.handedness,
        style: payload.style,
        thumbnail: thumb,
        report,
        idealShotKey: '',
        idealAngleKey: '',
        modelNote: cleanNote,
        modelPillars: [],
        isModelClip: true
      }
    };
  }

  return {
    isModel: false,
    modelClip: null,
    clip: {
      id,
      savedAt,
      fileStamp,
      dateKey: cleanDate,
      playerName: cleanPlayer,
      role: cleanRole,
      sessionTag: cleanTag,
      handedness: payload.handedness,
      style: payload.style,
      thumbnail: thumb,
      hasAnalysis: false,
      report,
      rating: null,
      clipType: cleanTag,
      footwork: '',
      cameraAngle: '',
      hasCorrection: false,
      framesArchived: false,
      commentCount: Array.isArray(report._comments) ? report._comments.length : 0
    }
  };
}

export async function updateClipMetadata(
  sessionId,
  existingReport,
  { playerName = '', role = 'batting', dateKey = '', existingFileStamp = '', sessionTag = '' } = {}
) {
  if (!sessionId) throw new Error('Missing clip ID.');
  const cleanPlayer = String(playerName || '').trim();
  if (!cleanPlayer) throw new Error('Choose or enter a player name.');
  const cleanRole = String(role || 'batting').toLowerCase().includes('bowl') ? 'bowling' : 'batting';
  const rawDate = String(dateKey || '').trim();
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);
  const timeMatch = String(existingFileStamp || '').match(/(\d{2}:\d{2})/);
  const timePart = timeMatch ? timeMatch[1] : '12:00';
  const nextFileStamp = `${cleanDate} ${timePart}`;
  const cleanTag = String(sessionTag || '').trim();

  const base = existingReport && typeof existingReport === 'object' ? { ...existingReport } : {};
  const nextReport = {
    ...base,
    _meta: {
      ...(base._meta && typeof base._meta === 'object' ? base._meta : {}),
      role: cleanRole
    }
  };
  if (cleanTag) {
    nextReport.clipType = cleanTag;
  } else if (base.overallRating === undefined || base.overallRating === null) {
    delete nextReport.clipType;
  }

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .update({
      player_name: cleanPlayer,
      discipline: cleanRole,
      session_tag: cleanTag,
      file_stamp: nextFileStamp,
      report: nextReport
    })
    .eq('id', sessionId);

  if (error) throw error;

  return {
    playerName: cleanPlayer,
    role: cleanRole,
    dateKey: cleanDate,
    fileStamp: nextFileStamp,
    sessionTag: cleanTag,
    report: nextReport
  };
}

export async function bulkUpdateClipDates(clipsToUpdate, dateKey) {
  const cleanDate = String(dateKey || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Pick a valid recorded date (YYYY-MM-DD).');
  }
  const list = Array.isArray(clipsToUpdate) ? clipsToUpdate.filter((c) => c && c.id) : [];
  if (!list.length) return [];

  const updated = [];
  for (const clip of list) {
    const timeMatch = String(clip.fileStamp || '').match(/(\d{2}:\d{2})/);
    const timePart = timeMatch ? timeMatch[1] : '12:00';
    const nextFileStamp = `${cleanDate} ${timePart}`;
    const { error } = await supabase
      .from(SUPABASE_TABLE)
      .update({ file_stamp: nextFileStamp })
      .eq('id', clip.id);
    if (error) throw error;
    updated.push({ id: clip.id, dateKey: cleanDate, fileStamp: nextFileStamp });
  }
  return updated;
}

export async function deleteStoredClip(sessionId) {
  if (!sessionId) throw new Error('Missing clip ID.');
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .delete()
    .eq('id', sessionId);

  if (error) throw error;
}

export async function fetchClipRowForBatch(sessionId) {
  if (!sessionId) throw new Error('Missing clip ID.');
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('id, discipline, report')
    .eq('id', sessionId)
    .single();

  if (error) throw error;
  return data;
}

export async function savePlayerReport(playerName, reportDoc) {
  const cleanPlayer = String(playerName || '').trim();
  if (!cleanPlayer) throw new Error('Missing player name.');
  const doc = reportDoc && typeof reportDoc === 'object' ? reportDoc : {};
  const slug = cleanPlayer.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'player';
  const id = String(doc.id || '').trim() || `player_report_${slug}_${Date.now()}`;
  const nowIso = new Date().toISOString();
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(doc.dateKey || ''))
    ? String(doc.dateKey)
    : nowIso.slice(0, 10);
  const title = String(doc.title || 'Player Review Report').trim() || 'Player Review Report';

  const payload = {
    ...doc,
    id,
    title,
    dateKey,
    playerName: cleanPlayer,
    updatedAt: nowIso,
    createdAt: doc.createdAt || nowIso,
    _playerReport: true
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert({
      id,
      saved_at: nowIso,
      file_stamp: `${dateKey} 12:00`,
      player_name: cleanPlayer,
      discipline: 'player_report',
      session_tag: title,
      report: payload
    }, { onConflict: 'id' });

  if (error) throw error;
  return {
    id,
    savedAt: nowIso,
    dateKey,
    playerName: cleanPlayer,
    title,
    report: payload
  };
}

export async function deletePlayerReport(reportId) {
  if (!reportId) throw new Error('Missing report ID.');
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .delete()
    .eq('id', reportId);
  if (error) throw error;
}

export async function savePlayerBaselineClips(playerName, existingProfile, baselineClips) {
  const cleanPlayer = String(playerName || '').trim();
  if (!cleanPlayer) throw new Error('Missing player name.');
  const slug = cleanPlayer.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'player';
  const id = `player_profile_${slug}`;
  const nowIso = new Date().toISOString();
  const baseProf = existingProfile && typeof existingProfile === 'object' ? { ...existingProfile } : {};
  const nextProfile = {
    ...baseProf,
    baselineClips: {
      ...(baseProf.baselineClips && typeof baseProf.baselineClips === 'object' ? baseProf.baselineClips : {}),
      ...(baselineClips && typeof baselineClips === 'object' ? baselineClips : {})
    }
  };
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert({
      id,
      saved_at: nowIso,
      file_stamp: `${nowIso.slice(0, 10)} 12:00`,
      player_name: cleanPlayer,
      discipline: 'player_profile',
      session_tag: 'Profile',
      report: {
        _playerProfile: true,
        profile: nextProfile
      }
    }, { onConflict: 'id' });
  if (error) throw error;
  return nextProfile;
}


