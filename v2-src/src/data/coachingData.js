import { supabase } from './supabaseClient.js';
import { SUPABASE_TABLE } from '../config.js';
import { DEFAULT_COACHING_PHILOSOPHY } from './teamDrillLibrary.js';

export const COACHING_PHILOSOPHY_STORAGE_KEY = 'cpa_coaching_philosophy_v1';
export const TTP_PLANS_KEY = 'cpa_team_training_plans_v1';
export const COACH_FAVORITE_TEAMS_KEY = 'cpa_coach_favorite_teams_v1';
const CUSTOM_DRILLS_RECORD_ID = 'custom_drill_library';
const PHILOSOPHY_RECORD_ID = 'coach_philosophy_global';

export function getFavoriteTeamNames() {
  try {
    const raw = JSON.parse(localStorage.getItem(COACH_FAVORITE_TEAMS_KEY) || '[]');
    return Array.isArray(raw) ? raw.map((s) => String(s || '').trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function isFavoriteTeam(teamName) {
  const needle = String(teamName || '').trim().toLowerCase();
  if (!needle) return false;
  return getFavoriteTeamNames().some((n) => n.toLowerCase() === needle);
}

export function toggleFavoriteTeam(teamName) {
  const clean = String(teamName || '').trim();
  if (!clean) return { added: false, favorites: getFavoriteTeamNames() };
  const list = getFavoriteTeamNames();
  const idx = list.findIndex((n) => n.toLowerCase() === clean.toLowerCase());
  let added = false;
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(clean);
    added = true;
  }
  try {
    localStorage.setItem(COACH_FAVORITE_TEAMS_KEY, JSON.stringify(list));
  } catch {}
  return { added, favorites: list };
}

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

export async function fetchPlayCricketTeamRoster(teamName, season = '') {
  const cleanTeam = String(teamName || '').trim();
  if (!cleanTeam) return [];
  const names = new Set();

  try {
    let q = supabase
      .from('player_season_stats')
      .select('player_name')
      .eq('team', cleanTeam)
      .limit(500);
    if (season && season !== 'all') q = q.eq('season', season);
    const { data, error } = await q;
    if (!error && Array.isArray(data)) {
      for (const r of data) {
        const nm = String(r.player_name || '').trim();
        if (nm) names.add(nm);
      }
    }
  } catch {}

  if (!names.size) {
    try {
      let q2 = supabase
        .from('player_match_stats')
        .select('player_name')
        .eq('team', cleanTeam)
        .limit(1000);
      if (season && season !== 'all') q2 = q2.eq('season', season);
      const { data, error } = await q2;
      if (!error && Array.isArray(data)) {
        for (const r of data) {
          const nm = String(r.player_name || '').trim();
          if (nm) names.add(nm);
        }
      }
    } catch {}
  }

  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

export async function fetchCoachingWorkspace() {
  const catalogSql = "select season, team, count(distinct match_key)::int as match_count, count(distinct lower(left(trim(player_name), 1) || ' ' || split_part(trim(player_name), ' ', array_length(string_to_array(trim(player_name), ' '), 1))))::int as player_count from player_match_stats where team is not null and season is not null group by season, team order by season desc, team asc limit 500";

  const [rowsRes, rpcRes] = await Promise.allSettled([
    supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag, report')
      .in('discipline', ['coach_team', 'custom_drills', 'coach_philosophy'])
      .order('saved_at', { ascending: false })
      .limit(200),
    supabase.rpc('run_readonly_query', {
      query_sql: catalogSql,
      max_rows: 500
    })
  ]);

  const rows = rowsRes.status === 'fulfilled' && !rowsRes.value.error && Array.isArray(rowsRes.value.data)
    ? rowsRes.value.data
    : [];

  let catalogRows = rpcRes.status === 'fulfilled' && !rpcRes.value.error && Array.isArray(rpcRes.value.data)
    ? rpcRes.value.data
    : [];

  const fallbackRosters = new Map(); // teamLower -> Map(season -> Set(names))
  if (!catalogRows.length) {
    const [mRes, ssRes] = await Promise.allSettled([
      supabase.from('matches').select('team, season').order('match_date', { ascending: false }).limit(1000),
      supabase.from('player_season_stats').select('team, season, player_name').order('season', { ascending: false }).limit(1000)
    ]);
    const matchRows = mRes.status === 'fulfilled' && !mRes.value.error && Array.isArray(mRes.value.data) ? mRes.value.data : [];
    const ssRows = ssRes.status === 'fulfilled' && !ssRes.value.error && Array.isArray(ssRes.value.data) ? ssRes.value.data : [];
    const agg = new Map();
    for (const r of matchRows) {
      const tm = String(r.team || '').trim();
      const sn = String(r.season || '').trim();
      if (!tm || !sn) continue;
      const k = `${sn}|${tm.toLowerCase()}`;
      if (!agg.has(k)) agg.set(k, { season: sn, team: tm, match_count: 0, player_count: 0 });
      agg.get(k).match_count += 1;
    }
    for (const r of ssRows) {
      const tm = String(r.team || '').trim();
      const sn = String(r.season || '').trim();
      const pName = String(r.player_name || '').trim();
      if (!tm || !sn) continue;
      const tl = tm.toLowerCase();
      const k = `${sn}|${tl}`;
      if (!agg.has(k)) agg.set(k, { season: sn, team: tm, match_count: 0, player_count: 0 });
      if (!fallbackRosters.has(tl)) fallbackRosters.set(tl, new Map());
      const bySeason = fallbackRosters.get(tl);
      if (!bySeason.has(sn)) bySeason.set(sn, new Set());
      if (pName) bySeason.get(sn).add(pName);
      agg.get(k).player_count = bySeason.get(sn).size;
    }
    catalogRows = Array.from(agg.values());
  }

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
      const playersArr = Array.isArray(tm.players) ? [...tm.players].sort((a, b) => String(a).localeCompare(String(b))) : [];
      teamMap.set(key, {
        id: row.id,
        name,
        description: String(tm.description || row.session_tag || '').trim(),
        players: playersArr,
        rosterLoaded: playersArr.length > 0,
        playerCount: playersArr.length,
        matchCount: 0,
        seasons: [],
        latestSeason: '',
        trainingSessions: mergedSessions,
        scratchpad: String(tm.scratchpad || ''),
        isPlayCricket: row.id.startsWith('team_pc_'),
        isFavorite: isFavoriteTeam(name),
        savedAt: row.saved_at || ''
      });
    }
  }

  // Group ALL PlayCricket catalog rows by team name (lowercase)
  const pcByTeam = new Map();
  const allSeasonsSet = new Set();
  for (const r of catalogRows) {
    const tm = String(r.team || '').trim();
    const sn = String(r.season || '').trim();
    if (!tm || !sn) continue;
    allSeasonsSet.add(sn);
    const key = tm.toLowerCase();
    if (!pcByTeam.has(key)) {
      pcByTeam.set(key, { name: tm, seasonMap: new Map() });
    }
    const entry = pcByTeam.get(key);
    entry.seasonMap.set(sn, {
      season: sn,
      matchCount: Number(r.match_count || 0),
      playerCount: Number(r.player_count || 0)
    });
  }

  for (const [key, entry] of pcByTeam.entries()) {
    const seasons = Array.from(entry.seasonMap.keys()).sort((a, b) => b.localeCompare(a));
    const latestSeason = seasons[0] || '';
    const latestMeta = entry.seasonMap.get(latestSeason) || { matchCount: 0, playerCount: 0 };
    const fbRoster = fallbackRosters.get(key)?.get(latestSeason);
    const fbPlayers = fbRoster ? Array.from(fbRoster).sort((a, b) => a.localeCompare(b)) : [];

    if (teamMap.has(key)) {
      const existing = teamMap.get(key);
      existing.seasons = seasons;
      existing.latestSeason = latestSeason;
      existing.matchCount = latestMeta.matchCount;
      existing.playerCount = Math.max(existing.players.length, latestMeta.playerCount);
      if (!existing.players.length && fbPlayers.length) {
        existing.players = fbPlayers;
        existing.rosterLoaded = true;
      }
      if (!existing.description && latestSeason) {
        existing.description = `PlayCricket · ${latestSeason}`;
      }
      existing.isPlayCricket = true;
    } else {
      teamMap.set(key, {
        id: '',
        name: entry.name,
        description: latestSeason ? `PlayCricket · ${latestSeason}` : 'PlayCricket Team',
        players: fbPlayers,
        rosterLoaded: fbPlayers.length > 0,
        playerCount: latestMeta.playerCount || fbPlayers.length,
        matchCount: latestMeta.matchCount,
        seasons,
        latestSeason,
        trainingSessions: mergeSessions([], localTtp[key]),
        scratchpad: '',
        isPlayCricket: true,
        isFavorite: isFavoriteTeam(entry.name),
        savedAt: ''
      });
    }
  }

  const teams = Array.from(teamMap.values()).sort((a, b) => {
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    if (a.isPlayCricket !== b.isPlayCricket) return a.isPlayCricket ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  const seasons = Array.from(allSeasonsSet).sort((a, b) => b.localeCompare(a));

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

  return { teams, seasons, customDrills, philosophy };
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
