import { supabase } from './supabaseClient.js';
import { SUPABASE_TABLE } from '../config.js';
import { DEFAULT_COACHING_PHILOSOPHY } from './teamDrillLibrary.js';

export const COACHING_PHILOSOPHY_STORAGE_KEY = 'cpa_coaching_philosophy_v1';
export const TTP_PLANS_KEY = 'cpa_team_training_plans_v1';
const CUSTOM_DRILLS_RECORD_ID = 'custom_drill_library';
const PHILOSOPHY_RECORD_ID = 'coach_philosophy_global';

function makeFileStamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function readLocalTtpMap() {
  try {
    const raw = localStorage.getItem(TTP_PLANS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalTtpSessions(teamName, sessions) {
  try {
    const clean = String(teamName || '').trim().toLowerCase();
    if (!clean) return;
    const all = readLocalTtpMap();
    all[clean] = Array.isArray(sessions) ? sessions : [];
    localStorage.setItem(TTP_PLANS_KEY, JSON.stringify(all));
  } catch {}
}

function readLocalPhilosophy() {
  try {
    const raw = localStorage.getItem(COACHING_PHILOSOPHY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function mergeSessions(cloudList = [], localList = []) {
  const map = new Map();
  for (const s of [...(Array.isArray(cloudList) ? cloudList : []), ...(Array.isArray(localList) ? localList : [])]) {
    if (!s || typeof s !== 'object') continue;
    const id = s.id || `${s.date || 'unknown'}_${s.title || 'session'}`;
    if (!map.has(id)) map.set(id, { ...s, id, modules: Array.isArray(s.modules) ? s.modules : [] });
  }
  return Array.from(map.values()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

export function getCanonicalTeamRecordId(teamName, isPlayCricket = false) {
  const slug = String(teamName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'team';
  return isPlayCricket ? `team_pc_${slug}` : `team_${slug}_${Date.now().toString(36).slice(-4)}`;
}

export async function fetchCoachingWorkspace() {
  const [rowsRes, statsRes] = await Promise.allSettled([
    supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag, report')
      .in('discipline', ['coach_team', 'custom_drills', 'coach_philosophy'])
      .order('saved_at', { ascending: false })
      .limit(200),
    supabase
      .from('player_match_stats')
      .select('team, season, player_name')
      .order('match_date', { ascending: false })
      .limit(800)
  ]);

  const rows = rowsRes.status === 'fulfilled' && !rowsRes.value.error && Array.isArray(rowsRes.value.data)
    ? rowsRes.value.data
    : [];
  const statsRows = statsRes.status === 'fulfilled' && !statsRes.value.error && Array.isArray(statsRes.value.data)
    ? statsRes.value.data
    : [];

  const localTtp = readLocalTtpMap();
  const teamMap = new Map();
  let customDrills = [];
  let cloudPhilosophy = null;

  for (const row of rows) {
    const rep = row.report && typeof row.report === 'object' ? row.report : {};
    const disc = String(row.discipline || '').toLowerCase();

    if (disc === 'custom_drills' || rep._customDrillsLib || row.id === CUSTOM_DRILLS_RECORD_ID) {
      if (!customDrills.length && Array.isArray(rep.items)) {
        customDrills = rep.items;
      }
      continue;
    }

    if (disc === 'coach_philosophy' || rep._coachPhilosophy || row.id === PHILOSOPHY_RECORD_ID) {
      if (!cloudPhilosophy && rep.philosophy && typeof rep.philosophy === 'object') {
        cloudPhilosophy = rep.philosophy;
      }
      continue;
    }

    if (disc === 'coach_team' || rep._coachTeam) {
      const tm = rep.teamMeta && typeof rep.teamMeta === 'object' ? rep.teamMeta : {};
      const name = String(tm.name || row.player_name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (teamMap.has(key)) continue;
      const mergedSessions = mergeSessions(tm.trainingSessions, localTtp[key]);
      teamMap.set(key, {
        id: row.id,
        name,
        description: String(tm.description || row.session_tag || '').trim(),
        players: Array.isArray(tm.players) ? [...tm.players].sort((a, b) => String(a).localeCompare(String(b))) : [],
        trainingSessions: mergedSessions,
        scratchpad: String(tm.scratchpad || ''),
        isPlayCricket: row.id.startsWith('team_pc_'),
        savedAt: row.saved_at || ''
      });
    }
  }

  // Discover PlayCricket teams & latest season rosters
  const pcLatestSeason = new Map();
  const pcTeamData = new Map();
  for (const r of statsRows) {
    const tm = String(r.team || '').trim();
    const season = String(r.season || '').trim();
    const pName = String(r.player_name || '').trim();
    if (!tm) continue;
    const key = tm.toLowerCase();
    if (!pcLatestSeason.has(key) || season > pcLatestSeason.get(key)) {
      pcLatestSeason.set(key, season);
    }
    if (!pcTeamData.has(key)) pcTeamData.set(key, { name: tm, bySeason: new Map() });
    const entry = pcTeamData.get(key);
    if (!entry.bySeason.has(season)) entry.bySeason.set(season, new Set());
    if (pName) entry.bySeason.get(season).add(pName);
  }

  for (const [key, entry] of pcTeamData.entries()) {
    const latestSeason = pcLatestSeason.get(key) || '';
    const roster = Array.from(entry.bySeason.get(latestSeason) || []).sort((a, b) => a.localeCompare(b));
    if (teamMap.has(key)) {
      const existing = teamMap.get(key);
      if (!existing.players.length && roster.length) existing.players = roster;
      if (!existing.description && latestSeason) existing.description = `PlayCricket · ${latestSeason}`;
      existing.isPlayCricket = true;
    } else {
      teamMap.set(key, {
        id: '',
        name: entry.name,
        description: latestSeason ? `PlayCricket · ${latestSeason}` : 'PlayCricket Team',
        players: roster,
        trainingSessions: mergeSessions([], localTtp[key]),
        scratchpad: '',
        isPlayCricket: true,
        savedAt: ''
      });
    }
  }

  const teams = Array.from(teamMap.values()).sort((a, b) => {
    if (a.trainingSessions.length !== b.trainingSessions.length) {
      return b.trainingSessions.length - a.trainingSessions.length;
    }
    return a.name.localeCompare(b.name);
  });

  const localPhil = readLocalPhilosophy();
  const philosophy = {
    ...DEFAULT_COACHING_PHILOSOPHY,
    ...(localPhil || {}),
    ...(cloudPhilosophy || {})
  };
  try {
    if (cloudPhilosophy) {
      localStorage.setItem(COACHING_PHILOSOPHY_STORAGE_KEY, JSON.stringify(philosophy));
    }
  } catch {}

  return { teams, customDrills, philosophy };
}

export async function saveCoachTeam({ id = '', name, description = '', players = [], trainingSessions = [], scratchpad = '', isPlayCricket = false }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Team name is required.');
  const recId = id || getCanonicalTeamRecordId(cleanName, isPlayCricket);
  const now = new Date();
  const nowIso = now.toISOString();
  const cleanPlayers = Array.from(new Set(
    (Array.isArray(players) ? players : []).map((p) => String(p || '').trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b));
  const cleanSessions = Array.isArray(trainingSessions) ? trainingSessions : [];
  const teamMeta = {
    name: cleanName,
    description: String(description || '').trim(),
    players: cleanPlayers,
    trainingSessions: cleanSessions,
    scratchpad: String(scratchpad || '')
  };

  const payload = {
    id: recId,
    player_name: cleanName,
    discipline: 'coach_team',
    session_tag: teamMeta.description || 'Custom Team',
    file_stamp: makeFileStamp(now),
    saved_at: nowIso,
    handedness: '',
    style: '',
    thumbnail: null,
    clips_meta: [],
    report: { _coachTeam: true, teamMeta }
  };

  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert(payload, { onConflict: 'id' });
  if (error) throw error;

  writeLocalTtpSessions(cleanName, cleanSessions);

  return {
    id: recId,
    name: cleanName,
    description: teamMeta.description,
    players: cleanPlayers,
    trainingSessions: cleanSessions,
    scratchpad: teamMeta.scratchpad,
    isPlayCricket: Boolean(isPlayCricket || recId.startsWith('team_pc_')),
    savedAt: nowIso
  };
}

export async function deleteCoachTeam(teamId) {
  if (!teamId) return;
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .delete()
    .eq('id', teamId);
  if (error) throw error;
}

export async function saveTeamTrainingPlan(team, nextSessions, nextScratchpad) {
  if (!team || !team.name) throw new Error('Select a team first.');
  return saveCoachTeam({
    id: team.id || '',
    name: team.name,
    description: team.description || '',
    players: team.players || [],
    trainingSessions: Array.isArray(nextSessions) ? nextSessions : (team.trainingSessions || []),
    scratchpad: nextScratchpad !== undefined ? String(nextScratchpad || '') : String(team.scratchpad || ''),
    isPlayCricket: Boolean(team.isPlayCricket)
  });
}

export async function saveCustomDrillLibrary(items) {
  const cleanItems = Array.isArray(items) ? items : [];
  const now = new Date();
  const payload = {
    id: CUSTOM_DRILLS_RECORD_ID,
    player_name: '__custom_drills__',
    discipline: 'custom_drills',
    session_tag: 'Custom Drill Library',
    file_stamp: makeFileStamp(now),
    saved_at: now.toISOString(),
    handedness: '',
    style: '',
    thumbnail: null,
    clips_meta: [],
    report: { _customDrillsLib: true, items: cleanItems }
  };
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert(payload, { onConflict: 'id' });
  if (error) throw error;
  return cleanItems;
}

export async function saveCoachingPhilosophy(philObj) {
  const now = new Date();
  const clean = {
    ...DEFAULT_COACHING_PHILOSOPHY,
    ...(philObj || {}),
    updatedAt: now.toISOString()
  };
  try {
    localStorage.setItem(COACHING_PHILOSOPHY_STORAGE_KEY, JSON.stringify(clean));
  } catch {}
  const payload = {
    id: PHILOSOPHY_RECORD_ID,
    player_name: '__COACH_PHILOSOPHY__',
    discipline: 'coach_philosophy',
    session_tag: clean.presetName || 'Custom Coaching Philosophy',
    file_stamp: makeFileStamp(now),
    saved_at: clean.updatedAt,
    handedness: '',
    style: '',
    thumbnail: null,
    clips_meta: [],
    report: { _coachPhilosophy: true, philosophy: clean }
  };
  const { error } = await supabase
    .from(SUPABASE_TABLE)
    .upsert(payload, { onConflict: 'id' });
  if (error) throw error;
  return clean;
}
