import { supabase } from './supabaseClient.js';
import { isMissingRpcError } from './authSession.js';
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

/**
 * When a coach_team record exists in Supabase with a trainingSessions array,
 * the cloud list is authoritative so sessions deleted on another device are
 * never resurrected from stale localStorage.
 */
export function reconcileCloudSessions(cloudList, localList = [], hasCloudRecord = false) {
  if (hasCloudRecord && Array.isArray(cloudList)) {
    return mergeSessions(cloudList, []);
  }
  return mergeSessions(cloudList, localList);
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

  const runCatalogQuery = async () => {
    const primary = await supabase.rpc('cpa_coach_readonly_query', {
      query_sql: catalogSql,
      max_rows: 500
    });
    if (!primary.error) return primary;
    if (isMissingRpcError(primary.error)) {
      return supabase.rpc('run_readonly_query', {
        query_sql: catalogSql,
        max_rows: 500
      });
    }
    return primary;
  };

  const [rowsRes, rpcRes] = await Promise.allSettled([
    supabase
      .from(SUPABASE_TABLE)
      .select('id, saved_at, file_stamp, player_name, discipline, session_tag, report')
      .in('discipline', ['coach_team', 'custom_drills', 'coach_philosophy'])
      .order('saved_at', { ascending: false })
      .limit(200),
    runCatalogQuery()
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
      const mergedSessions = reconcileCloudSessions(tm.trainingSessions, localTtp[key], true);
      if (Array.isArray(tm.trainingSessions)) {
        writeLocalTtpSessions(name, mergedSessions);
      }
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
        fieldPlans: Array.isArray(tm.fieldPlans) ? tm.fieldPlans : [],
        gameDays: Array.isArray(tm.gameDays) ? tm.gameDays : [],
        playerPlans: normalizePlayerPlans(tm.playerPlans),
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
        fieldPlans: [],
        gameDays: [],
        playerPlans: {},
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

export function normalizePlayerPlans(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim().toLowerCase();
    if (!key || !v || typeof v !== 'object') continue;
    const rawRole = String(v.battingRole || '').trim().toLowerCase();
    const rawBowl = String(v.bowlingRole || '').trim().toLowerCase();
    const validBowl = (b) => ['opener', 'change', 'pace', 'spin', 'wk', 'field'].includes(b);
    out[key] = {
      name: String(v.name || k || '').trim(),
      battingRole: (rawRole === 'top' || rawRole === 'middle' || rawRole === 'lower') ? rawRole : '',
      bowlingRole: validBowl(rawBowl) ? rawBowl : '',
      focusAreas: Array.isArray(v.focusAreas) ? v.focusAreas.filter((x) => x && typeof x === 'object') : [],
      drills: Array.isArray(v.drills) ? v.drills.filter((x) => x && typeof x === 'object') : [],
      notes: Array.isArray(v.notes) ? v.notes.filter((x) => x && typeof x === 'object') : []
    };
  }
  return out;
}

export function getTeamPlayerPlan(team, playerName) {
  const cleanName = String(playerName || '').trim();
  const key = cleanName.toLowerCase();
  const map = team?.playerPlans && typeof team.playerPlans === 'object' ? team.playerPlans : {};
  const existing = key ? map[key] : null;
  const rawRole = String(existing?.battingRole || '').trim().toLowerCase();
  const rawBowl = String(existing?.bowlingRole || '').trim().toLowerCase();
  return {
    name: existing?.name || cleanName,
    battingRole: (rawRole === 'top' || rawRole === 'middle' || rawRole === 'lower') ? rawRole : '',
    bowlingRole: ['opener', 'change', 'pace', 'spin', 'wk', 'field'].includes(rawBowl) ? rawBowl : '',
    focusAreas: Array.isArray(existing?.focusAreas) ? existing.focusAreas : [],
    drills: Array.isArray(existing?.drills) ? existing.drills : [],
    notes: Array.isArray(existing?.notes) ? existing.notes : []
  };
}

export async function saveCoachTeam({
  id = '',
  name,
  description = '',
  players = [],
  trainingSessions = [],
  scratchpad = '',
  fieldPlans = [],
  gameDays = [],
  playerPlans = {},
  isPlayCricket = false
}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Team name is required.');
  const recId = id || getCanonicalTeamRecordId(cleanName, isPlayCricket);
  const now = new Date();
  const nowIso = now.toISOString();
  const cleanPlayers = Array.from(new Set(
    (Array.isArray(players) ? players : []).map((p) => String(p || '').trim()).filter(Boolean)
  )).sort((a, b) => a.localeCompare(b));
  const cleanSessions = Array.isArray(trainingSessions) ? trainingSessions : [];
  const cleanFieldPlans = Array.isArray(fieldPlans) ? fieldPlans : [];
  const cleanGameDays = Array.isArray(gameDays) ? gameDays : [];
  const cleanPlayerPlans = normalizePlayerPlans(playerPlans);
  const teamMeta = {
    name: cleanName,
    description: String(description || '').trim(),
    players: cleanPlayers,
    trainingSessions: cleanSessions,
    scratchpad: String(scratchpad || ''),
    fieldPlans: cleanFieldPlans,
    gameDays: cleanGameDays,
    playerPlans: cleanPlayerPlans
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
    fieldPlans: cleanFieldPlans,
    gameDays: cleanGameDays,
    playerPlans: cleanPlayerPlans,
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

export async function saveTeamTrainingPlan(team, nextSessions, nextScratchpad, nextPlayerPlans = null) {
  if (!team || !team.name) throw new Error('Select a team first.');
  return saveCoachTeam({
    id: team.id || '',
    name: team.name,
    description: team.description || '',
    players: team.players || [],
    trainingSessions: Array.isArray(nextSessions) ? nextSessions : (team.trainingSessions || []),
    scratchpad: nextScratchpad !== undefined ? String(nextScratchpad || '') : String(team.scratchpad || ''),
    fieldPlans: Array.isArray(team.fieldPlans) ? team.fieldPlans : [],
    gameDays: Array.isArray(team.gameDays) ? team.gameDays : [],
    playerPlans: normalizePlayerPlans(nextPlayerPlans || team.playerPlans),
    isPlayCricket: Boolean(team.isPlayCricket)
  });
}

export async function saveTeamFieldPlans(team, nextFieldPlans) {
  if (!team || !team.name) throw new Error('Select a team first.');
  return saveCoachTeam({
    id: team.id || '',
    name: team.name,
    description: team.description || '',
    players: team.players || [],
    trainingSessions: Array.isArray(team.trainingSessions) ? team.trainingSessions : [],
    scratchpad: String(team.scratchpad || ''),
    fieldPlans: Array.isArray(nextFieldPlans) ? nextFieldPlans : [],
    gameDays: Array.isArray(team.gameDays) ? team.gameDays : [],
    playerPlans: normalizePlayerPlans(team.playerPlans),
    isPlayCricket: Boolean(team.isPlayCricket)
  });
}

export async function saveTeamGameDays(team, nextGameDays) {
  if (!team || !team.name) throw new Error('Select a team first.');
  return saveCoachTeam({
    id: team.id || '',
    name: team.name,
    description: team.description || '',
    players: team.players || [],
    trainingSessions: Array.isArray(team.trainingSessions) ? team.trainingSessions : [],
    scratchpad: String(team.scratchpad || ''),
    fieldPlans: Array.isArray(team.fieldPlans) ? team.fieldPlans : [],
    gameDays: Array.isArray(nextGameDays) ? nextGameDays : [],
    playerPlans: normalizePlayerPlans(team.playerPlans),
    isPlayCricket: Boolean(team.isPlayCricket)
  });
}

export async function saveTeamPlayerPlans(team, nextPlayerPlans) {
  if (!team || !team.name) throw new Error('Select a team first.');
  return saveCoachTeam({
    id: team.id || '',
    name: team.name,
    description: team.description || '',
    players: team.players || [],
    trainingSessions: Array.isArray(team.trainingSessions) ? team.trainingSessions : [],
    scratchpad: String(team.scratchpad || ''),
    fieldPlans: Array.isArray(team.fieldPlans) ? team.fieldPlans : [],
    gameDays: Array.isArray(team.gameDays) ? team.gameDays : [],
    playerPlans: normalizePlayerPlans(nextPlayerPlans),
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

const teamDetailCache = new Map();

export function clearCoachTeamDetailCache() {
  teamDetailCache.clear();
}

export function ballsToOversText(balls) {
  const b = Math.max(0, Number(balls) || 0);
  const ov = Math.floor(b / 6);
  const rem = b % 6;
  return `${ov}.${rem}`;
}

export function formatWicketKeyLabel(key) {
  const k = String(key || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (!k) return '';
  const map = {
    bowled: 'Bowled',
    lbw: 'LBW',
    caught_field: 'Caught',
    caught: 'Caught',
    caught_behind: 'Caught Behind',
    caught_and_bowled: 'C&B',
    c_and_b: 'C&B',
    stumped: 'Stumped',
    run_out: 'Run Out',
    hit_wicket: 'Hit Wicket',
    retired: 'Retired',
    retired_out: 'Retired Out',
    retired_not_out: 'Retired NO',
    obstructing_field: 'Obstructing'
  };
  if (map[k]) return map[k];
  return k.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function classifyDismissalText(text) {
  const s = String(text || '').trim().toLowerCase();
  if (!s || s === 'not out' || s === 'no') return '';
  if (s.includes('retired')) return '';
  if (s.includes('c & b') || s.includes('c&b') || s.includes('caught & bowled') || s.includes('caught and bowled')) return 'C&B';
  if (s.startsWith('st ') || s.includes('stumped')) return 'Stumped';
  if (s.includes('run out')) return 'Run Out';
  if (s.startsWith('lbw') || s.includes(' lbw')) return 'LBW';
  if (s.includes('hit wicket')) return 'Hit Wicket';
  if (s.startsWith('b ') || s.includes('bowled')) return 'Bowled';
  if (s.startsWith('c ') || s.includes('caught')) return 'Caught';
  return 'Other';
}

function normAlphaNum(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function distinctTokens(s) {
  const stop = new Set(['cc', 'cricket', 'club', 'team', 'the', 'and', 'div', 'division', 'grade', 'xi', 's', 'men', 'women', 'boys', 'girls', 'junior', 'juniors', 'youth', 'stage', 'comp', 'competition']);
  return normAlphaNum(s)
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !stop.has(tok) && !/^u\d+s?$/.test(tok) && !/^\d+s?$/.test(tok));
}

export function classifyMatchResult(resultText, teamName = '', opponent = '') {
  const raw = String(resultText || '').trim().toLowerCase();
  if (!raw || raw.includes('pending') || raw.includes('tbc')) return 'other';
  if (/\btied?\b/.test(raw)) return 'tie';
  if (/\b(draw|drawn|no result|abandoned|washout|washed out|cancelled|canceled)\b/.test(raw)) return 'draw';

  const wonIdx = raw.search(/\s+(won|defeated|def\.?|beat)\b/);
  if (wonIdx > 0) {
    const winnerPart = raw.slice(0, wonIdx).trim();
    const wNorm = normAlphaNum(winnerPart);
    const tNorm = normAlphaNum(teamName);
    const oNorm = normAlphaNum(opponent);
    if (tNorm && wNorm.includes(tNorm)) return 'win';
    if (oNorm && wNorm.includes(oNorm)) return 'loss';

    const wToks = new Set(distinctTokens(winnerPart));
    const tScore = distinctTokens(teamName).filter((t) => wToks.has(t)).length;
    const oScore = distinctTokens(opponent).filter((t) => wToks.has(t)).length;
    if (tScore > oScore) return 'win';
    if (oScore > tScore) return 'loss';
  }
  return 'other';
}

function parseNameParts(raw) {
  const parts = String(raw || '').trim().replace(/\./g, '').split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { first: parts[0] || '', last: '', isInitial: false };
  const first = parts[0];
  const last = parts[parts.length - 1];
  return { first, last, isInitial: first.length === 1 };
}

export function resolveCanonicalName(rawName, poolNames = []) {
  const clean = String(rawName || '').trim();
  if (!clean) return '';
  const exactPool = new Map();
  for (const p of poolNames) {
    const pn = String(p || '').trim();
    if (pn) exactPool.set(pn.toLowerCase(), pn);
  }
  const parts = parseNameParts(clean);
  if (!parts.isInitial || !parts.last) {
    return exactPool.get(clean.toLowerCase()) || clean;
  }
  const fi = parts.first.toLowerCase();
  const ln = parts.last.toLowerCase();
  const candidates = [];
  const seen = new Set();
  for (const p of poolNames) {
    const pn = String(p || '').trim();
    if (!pn) continue;
    const key = pn.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pp = parseNameParts(pn);
    if (!pp.isInitial && pp.first.toLowerCase().startsWith(fi) && pp.last.toLowerCase() === ln) {
      candidates.push(pn);
    }
  }
  if (candidates.length === 1) return candidates[0];
  return exactPool.get(clean.toLowerCase()) || clean;
}

function matchRowActivityScore(r) {
  if (!r) return 0;
  return (r.batted ? 4 : 0)
    + (r.bowled ? 4 : 0)
    + (Number(r.runs) || 0)
    + (Number(r.balls) || 0)
    + (Number(r.balls_bowled) || 0)
    + (Number(r.wickets) || 0) * 5
    + (Number(r.catches) || 0)
    + (Number(r.catches_wk) || 0)
    + (Number(r.run_outs) || 0)
    + (Number(r.stumpings) || 0);
}

function normalizeBowlingType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'spin') return 'Spin';
  if (s === 'pace') return 'Pace';
  return '';
}

function getSeasonRowWicketModes(ssRows) {
  const totals = new Map();
  const cols = [
    ['bowled', 'wickets_bowled'],
    ['lbw', 'wickets_lbw'],
    ['caught_field', 'wickets_caught_field'],
    ['caught_behind', 'wickets_caught_behind'],
    ['caught_and_bowled', 'wickets_caught_and_bowled'],
    ['stumped', 'wickets_stumped'],
    ['hit_wicket', 'wickets_hit_wicket']
  ];
  for (const ss of ssRows) {
    for (const [k, col] of cols) {
      const n = Number(ss?.[col] || 0);
      if (n > 0) {
        const lbl = formatWicketKeyLabel(k);
        totals.set(lbl, (totals.get(lbl) || 0) + n);
      }
    }
  }
  const sum = Array.from(totals.values()).reduce((a, b) => a + b, 0);
  return Array.from(totals.entries())
    .map(([type, count]) => ({ type, count, pct: sum > 0 ? Math.round((count / sum) * 100) : 0 }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

function parseOversToBalls(oversVal) {
  if (oversVal == null || oversVal === '') return 0;
  const s = String(oversVal).trim();
  const m = s.match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) return 0;
  return (Number(m[1]) || 0) * 6 + Math.min(5, Number(m[2] || 0));
}

export async function fetchCoachTeamDetail(teamName, season = '', knownPlayers = []) {
  const cleanTeam = String(teamName || '').trim();
  const normSeason = season && season !== 'all' ? String(season).trim() : 'all';
  const cacheKey = `${normSeason}|${cleanTeam.toLowerCase()}`;
  if (!cleanTeam) {
    return {
      teamName: '',
      season: normSeason,
      matches: [],
      rosterNames: [],
      playersStats: [],
      statsByPlayer: new Map(),
      matchScorecards: new Map(),
      teamSummary: {
        matchesCount: 0, wins: 0, losses: 0, draws: 0, ties: 0,
        totalRuns: 0, totalWickets: 0, totalBallsBowled: 0, totalOversText: '0.0',
        totalFours: 0, totalSixes: 0, totalFielding: 0, topBat: null, topBowl: null
      }
    };
  }
  if (teamDetailCache.has(cacheKey)) {
    return teamDetailCache.get(cacheKey);
  }

  let mQ = supabase
    .from('matches')
    .select('*')
    .eq('team', cleanTeam)
    .order('match_date', { ascending: false })
    .limit(250);
  let ssQ = supabase
    .from('player_season_stats')
    .select('*')
    .eq('team', cleanTeam)
    .limit(500);
  let pmQ = supabase
    .from('player_match_stats')
    .select('player_name, match_key, match_date, season, team, opponent, batted, batting_order, not_out, runs, balls, dot_balls_faced, fours, sixes, dismissal, dismissal_type, bowled, bowling_type, balls_bowled, dot_balls_bowled, maidens, runs_conceded, wickets, wickets_detail, wides, no_balls, catches, catches_wk, run_outs, stumpings')
    .eq('team', cleanTeam)
    .order('match_date', { ascending: false })
    .limit(1000);

  if (normSeason !== 'all') {
    mQ = mQ.eq('season', normSeason);
    ssQ = ssQ.eq('season', normSeason);
    pmQ = pmQ.eq('season', normSeason);
  }

  const [mRes, ssRes, pmRes] = await Promise.allSettled([mQ, ssQ, pmQ]);
  const matches = mRes.status === 'fulfilled' && !mRes.value.error && Array.isArray(mRes.value.data)
    ? mRes.value.data
    : [];
  const ssRows = ssRes.status === 'fulfilled' && !ssRes.value.error && Array.isArray(ssRes.value.data)
    ? ssRes.value.data
    : [];
  const pmRows = pmRes.status === 'fulfilled' && !pmRes.value.error && Array.isArray(pmRes.value.data)
    ? pmRes.value.data
    : [];

  // Fetch innings totals (and delivery wicket counts for Stage 1 matches) so scorecards
  // show accurate Stage 1 adjusted totals (+4 bonus runs per opponent wicket).
  const matchKeys = Array.from(new Set(matches.map((m) => String(m.id || '').trim()).filter(Boolean)));
  const inningsByMatch = new Map();
  const delivWicketsByMatchInn = new Map();
  if (matchKeys.length) {
    try {
      const { data: innData, error: innErr } = await supabase
        .from('innings')
        .select('match_key, innings_number, batting_team, bowling_team, total_score, total_wickets, total_overs, is_stage_1')
        .in('match_key', matchKeys.slice(0, 120))
        .order('innings_number', { ascending: true });
      if (innErr) {
        console.warn('[coachingData] innings fetch failed:', innErr.message);
      } else if (Array.isArray(innData)) {
        const s1MatchIds = new Set(
          matches
            .filter((m) => /\b(stage\s*1|s1)\b/i.test(`${m.grade || ''} ${m.team || ''} ${m.opponent || ''}`))
            .map((m) => String(m.id || '').trim())
        );
        for (const r of innData) {
          const mk = String(r.match_key || '').trim();
          if (!mk) continue;
          if (!inningsByMatch.has(mk)) inningsByMatch.set(mk, []);
          inningsByMatch.get(mk).push(r);
          if (r.is_stage_1) s1MatchIds.add(mk);
        }
        const s1Keys = Array.from(s1MatchIds).filter(Boolean).slice(0, 60);
        if (s1Keys.length) {
          const { data: wkData, error: wkErr } = await supabase
            .from('deliveries')
            .select('match_key, innings_number')
            .in('match_key', s1Keys)
            .eq('is_wicket', true)
            .limit(2000);
          if (wkErr) {
            console.warn('[coachingData] Stage 1 deliveries wicket fetch failed:', wkErr.message);
          } else if (Array.isArray(wkData)) {
            for (const w of wkData) {
              const k = `${String(w.match_key || '').trim()}|${Number(w.innings_number) || 1}`;
              delivWicketsByMatchInn.set(k, (delivWicketsByMatchInn.get(k) || 0) + 1);
            }
          }
        }
      }
    } catch {}
  }

  // Build canonical name pool (known Studio players + season stats + match stats)
  const fullPool = Array.from(new Set([
    ...(Array.isArray(knownPlayers) ? knownPlayers : []),
    ...ssRows.map((r) => String(r.player_name || '').trim()),
    ...pmRows.map((r) => String(r.player_name || '').trim())
  ].filter(Boolean)));

  // Deduplicate match stats per (canonicalPlayerLower, match_key)
  const dedupedByPlayerMatch = new Map();
  for (const r of pmRows) {
    const rawName = String(r.player_name || '').trim();
    if (!rawName) continue;
    const canon = resolveCanonicalName(rawName, fullPool) || rawName;
    const pLower = canon.toLowerCase();
    const mKey = String(r.match_key || `${r.match_date || ''}|${String(r.opponent || '').trim().toLowerCase()}`).trim();
    const compKey = `${pLower}||${mKey}`;
    const prev = dedupedByPlayerMatch.get(compKey);
    if (!prev || matchRowActivityScore(r) > matchRowActivityScore(prev.row)) {
      dedupedByPlayerMatch.set(compKey, { canon, pLower, mKey, row: r });
    }
  }

  // Group deduplicated rows by player and by match
  const pmByPlayer = new Map(); // pLower -> { name, rows[] }
  const matchRowsMap = new Map(); // matchKey -> array of { canon, row }
  const matchFallbackMap = new Map(); // `${date}|${oppLower}` -> canonical matchKey

  for (const item of dedupedByPlayerMatch.values()) {
    if (!pmByPlayer.has(item.pLower)) {
      pmByPlayer.set(item.pLower, { name: item.canon, rows: [] });
    }
    pmByPlayer.get(item.pLower).rows.push(item.row);

    if (!matchRowsMap.has(item.mKey)) matchRowsMap.set(item.mKey, []);
    matchRowsMap.get(item.mKey).push({ canon: item.canon, row: item.row });

    const fbKey = `${String(item.row.match_date || '').trim()}|${String(item.row.opponent || '').trim().toLowerCase()}`;
    if (fbKey !== '|' && !matchFallbackMap.has(fbKey)) {
      matchFallbackMap.set(fbKey, item.mKey);
    }
  }

  // Group season fallback rows by canonical player
  const ssByPlayer = new Map();
  for (const r of ssRows) {
    const rawName = String(r.player_name || '').trim();
    if (!rawName) continue;
    const canon = resolveCanonicalName(rawName, fullPool) || rawName;
    const pLower = canon.toLowerCase();
    if (!ssByPlayer.has(pLower)) ssByPlayer.set(pLower, { name: canon, rows: [] });
    ssByPlayer.get(pLower).rows.push(r);
  }

  // Build match scorecards map (reachable by match_key AND `${date}|${oppLower}`)
  const matchScorecards = new Map();
  for (const [mKey, entries] of matchRowsMap.entries()) {
    const batting = entries
      .filter((e) => e.row.batted)
      .map((e) => {
        const r = e.row;
        const runs = Number(r.runs || 0);
        const balls = Number(r.balls || 0);
        const dismissalRaw = String(r.dismissal || '').trim();
        return {
          name: e.canon,
          battingOrder: r.batting_order != null && r.batting_order !== '' ? Number(r.batting_order) : 99,
          dismissal: r.not_out ? (dismissalRaw || 'not out') : (dismissalRaw || formatWicketKeyLabel(r.dismissal_type) || 'out'),
          notOut: Boolean(r.not_out),
          runs,
          balls,
          fours: Number(r.fours || 0),
          sixes: Number(r.sixes || 0),
          sr: balls > 0 ? (runs * 100) / balls : null
        };
      })
      .sort((a, b) => a.battingOrder - b.battingOrder || b.runs - a.runs || a.name.localeCompare(b.name));

    const bowling = entries
      .filter((e) => e.row.bowled || Number(e.row.balls_bowled || 0) > 0 || Number(e.row.wickets || 0) > 0)
      .map((e) => {
        const r = e.row;
        const bb = Number(r.balls_bowled || 0);
        const rc = Number(r.runs_conceded || 0);
        return {
          name: e.canon,
          ballsBowled: bb,
          oversText: ballsToOversText(bb),
          maidens: Number(r.maidens || 0),
          runsConceded: rc,
          wickets: Number(r.wickets || 0),
          wides: Number(r.wides || 0),
          noBalls: Number(r.no_balls || 0),
          econ: bb > 0 ? (rc * 6) / bb : null
        };
      })
      .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name));

    const card = { matchKey: mKey, batting, bowling };
    matchScorecards.set(mKey, card);
    const sample = entries[0]?.row;
    if (sample) {
      const fbKey = `${String(sample.match_date || '').trim()}|${String(sample.opponent || '').trim().toLowerCase()}`;
      if (fbKey !== '|' && !matchScorecards.has(fbKey)) {
        matchScorecards.set(fbKey, card);
      }
    }
  }

  // Aggregate per-player season stats
  const allPlayerLowers = new Set([...pmByPlayer.keys(), ...ssByPlayer.keys()]);
  const playersStats = [];
  const statsByPlayer = new Map();

  for (const pLower of allPlayerLowers) {
    const pmEntry = pmByPlayer.get(pLower);
    const ssEntry = ssByPlayer.get(pLower);
    const name = pmEntry?.name || ssEntry?.name || pLower;
    const mRows = pmEntry ? [...pmEntry.rows].sort((a, b) => String(b.match_date || '').localeCompare(String(a.match_date || ''))) : [];
    const sRows = ssEntry ? ssEntry.rows : [];

    let matchesCount = 0;
    let inningsBatted = 0;
    let notOuts = 0;
    let runs = 0;
    let ballsFaced = 0;
    let highScore = null;
    let highScoreNotOut = false;
    let fours = 0;
    let sixes = 0;
    let dotBallsFaced = 0;
    let fifties = 0;
    let hundreds = 0;
    let inningsBowled = 0;
    let ballsBowled = 0;
    let maidens = 0;
    let runsConceded = 0;
    let wickets = 0;
    let wides = 0;
    let noBalls = 0;
    let dotBallsBowled = 0;
    let bestWickets = 0;
    let bestRuns = null;
    let catches = 0;
    let catchesWk = 0;
    let runOuts = 0;
    let stumpings = 0;
    let bowlingType = '';
    const dismissalMap = new Map();
    const wicketModeMap = new Map();
    const matchLog = [];

    if (mRows.length > 0) {
      const uniqueMatches = new Set();
      for (const r of mRows) {
        const mk = String(r.match_key || `${r.match_date || ''}|${r.opponent || ''}`);
        uniqueMatches.add(mk);

        if (!bowlingType) bowlingType = normalizeBowlingType(r.bowling_type);

        const rRuns = Number(r.runs || 0);
        const rBalls = Number(r.balls || 0);
        const rFours = Number(r.fours || 0);
        const rSixes = Number(r.sixes || 0);
        const rDotsBat = Number(r.dot_balls_faced || 0);
        const rNotOut = Boolean(r.not_out);
        if (r.batted) {
          inningsBatted += 1;
          runs += rRuns;
          ballsFaced += rBalls;
          fours += rFours;
          sixes += rSixes;
          dotBallsFaced += rDotsBat;
          if (rNotOut) notOuts += 1;
          if (rRuns >= 100) hundreds += 1;
          else if (rRuns >= 50) fifties += 1;
          if (highScore === null || rRuns > highScore || (rRuns === highScore && rNotOut && !highScoreNotOut)) {
            highScore = rRuns;
            highScoreNotOut = rNotOut;
          }
          if (!rNotOut) {
            const dt = (r.dismissal_type && String(r.dismissal_type).trim())
              ? formatWicketKeyLabel(r.dismissal_type)
              : classifyDismissalText(r.dismissal);
            if (dt) dismissalMap.set(dt, (dismissalMap.get(dt) || 0) + 1);
          }
        }

        const rBB = Number(r.balls_bowled || 0);
        const rMaidens = Number(r.maidens || 0);
        const rRC = Number(r.runs_conceded || 0);
        const rWkts = Number(r.wickets || 0);
        const rWides = Number(r.wides || 0);
        const rNoBalls = Number(r.no_balls || 0);
        const rDotsBowl = Number(r.dot_balls_bowled || 0);
        if (r.bowled || rBB > 0 || rWkts > 0) {
          inningsBowled += 1;
          ballsBowled += rBB;
          maidens += rMaidens;
          runsConceded += rRC;
          wickets += rWkts;
          wides += rWides;
          noBalls += rNoBalls;
          dotBallsBowled += rDotsBowl;
          if (rWkts > bestWickets || (rWkts === bestWickets && rWkts > 0 && (bestRuns === null || rRC < bestRuns))) {
            bestWickets = rWkts;
            bestRuns = rRC;
          }
          if (r.wickets_detail && typeof r.wickets_detail === 'object') {
            for (const [wk, cnt] of Object.entries(r.wickets_detail)) {
              const n = Number(cnt || 0);
              if (n > 0) {
                const lbl = formatWicketKeyLabel(wk);
                wicketModeMap.set(lbl, (wicketModeMap.get(lbl) || 0) + n);
              }
            }
          }
        }

        const rCatches = Number(r.catches || 0);
        const rCatchesWk = Number(r.catches_wk || 0);
        const rRO = Number(r.run_outs || 0);
        const rSt = Number(r.stumpings || 0);
        catches += rCatches;
        catchesWk += rCatchesWk;
        runOuts += rRO;
        stumpings += rSt;

        matchLog.push({
          matchKey: mk,
          date: String(r.match_date || '').trim(),
          season: String(r.season || '').trim(),
          opponent: String(r.opponent || '').trim(),
          batted: Boolean(r.batted),
          runs: rRuns,
          balls: rBalls,
          notOut: rNotOut,
          fours: rFours,
          sixes: rSixes,
          dismissal: String(r.dismissal || '').trim() || (rNotOut ? 'not out' : ''),
          bowled: Boolean(r.bowled || rBB > 0 || rWkts > 0),
          ballsBowled: rBB,
          oversText: ballsToOversText(rBB),
          maidens: rMaidens,
          runsConceded: rRC,
          wickets: rWkts,
          catches: rCatches,
          catchesWk: rCatchesWk,
          runOuts: rRO,
          stumpings: rSt
        });
      }
      matchesCount = uniqueMatches.size;
    } else if (sRows.length > 0) {
      for (const ss of sRows) {
        if (!bowlingType) bowlingType = normalizeBowlingType(ss.bowling_type);
        matchesCount += Number(ss.matches || 0);
        inningsBatted += Number(ss.innings_batted || 0);
        notOuts += Number(ss.not_outs || 0);
        runs += Number(ss.runs || 0);
        ballsFaced += Number(ss.balls_faced || 0);
        fours += Number(ss.fours || 0);
        sixes += Number(ss.sixes || 0);
        fifties += Number(ss.fifties || 0);
        hundreds += Number(ss.hundreds || 0);
        if (ss.high_score != null && ss.high_score !== '') {
          const hsStr = String(ss.high_score).trim();
          const hsNum = parseInt(hsStr, 10);
          const hsNo = hsStr.endsWith('*');
          if (Number.isFinite(hsNum) && (highScore === null || hsNum > highScore || (hsNum === highScore && hsNo && !highScoreNotOut))) {
            highScore = hsNum;
            highScoreNotOut = hsNo;
          }
        }
        inningsBowled += Number(ss.innings_bowled || 0);
        const ssBB = Number(ss.balls_bowled || 0) || parseOversToBalls(ss.overs_bowled);
        ballsBowled += ssBB;
        maidens += Number(ss.maidens || 0);
        runsConceded += Number(ss.runs_conceded || 0);
        wickets += Number(ss.wickets || 0);
        wides += Number(ss.wides || 0);
        noBalls += Number(ss.no_balls || 0);
        catches += Number(ss.catches || 0);
        catchesWk += Number(ss.catches_wk || 0);
        runOuts += Number(ss.run_outs || 0);
        stumpings += Number(ss.stumpings || 0);
      }
      if (!matchesCount) matchesCount = Math.max(inningsBatted, inningsBowled);
    }

    if (!bowlingType && sRows.length > 0) {
      for (const ss of sRows) {
        const bt = normalizeBowlingType(ss.bowling_type);
        if (bt) { bowlingType = bt; break; }
      }
    }
    const isStage1Team = /\b(stage\s*1|s1|u\s*9|u\s*10|u\s*11)\b/i.test(`${cleanTeam} ${(matches || []).map((m) => m.grade || '').join(' ')}`);
    if (inningsBowled > 0 || ballsBowled > 0) {
      if (isStage1Team) bowlingType = 'Pace';
      else if (!bowlingType) bowlingType = 'Pace';
    }

    const outs = Math.max(0, inningsBatted - notOuts);
    const totalDismissals = Array.from(dismissalMap.values()).reduce((a, b) => a + b, 0);
    const dismissals = Array.from(dismissalMap.entries())
      .map(([type, count]) => ({ type, count, pct: totalDismissals > 0 ? Math.round((count / totalDismissals) * 100) : 0 }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));

    let wicketModes = [];
    const totalWM = Array.from(wicketModeMap.values()).reduce((a, b) => a + b, 0);
    if (totalWM > 0) {
      wicketModes = Array.from(wicketModeMap.entries())
        .map(([type, count]) => ({ type, count, pct: Math.round((count / totalWM) * 100) }))
        .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
    } else if (sRows.length > 0) {
      wicketModes = getSeasonRowWicketModes(sRows);
    }

    const dotPctBat = ballsFaced > 0 ? (dotBallsFaced * 100) / ballsFaced : (
      sRows.length === 1 && sRows[0].dot_ball_pct_batting != null ? Number(sRows[0].dot_ball_pct_batting) : null
    );
    const dotPctBowl = ballsBowled > 0 ? (dotBallsBowled * 100) / ballsBowled : (
      sRows.length === 1 && sRows[0].dot_ball_pct_bowling != null ? Number(sRows[0].dot_ball_pct_bowling) : null
    );

    const bestFigures = bestWickets > 0 && bestRuns !== null
      ? `${bestWickets}/${bestRuns}`
      : (sRows.length === 1 && sRows[0].best_bowling ? String(sRows[0].best_bowling) : '—');

    const statObj = {
      name,
      matchesCount,
      bowlingType,
      inningsBatted,
      notOuts,
      runs,
      ballsFaced,
      highScore,
      highScoreNotOut,
      fours,
      sixes,
      dotBallsFaced,
      fifties,
      hundreds,
      batAvg: outs > 0 ? runs / outs : null,
      strikeRate: ballsFaced > 0 ? (runs * 100) / ballsFaced : null,
      dotPctBat,
      dismissals,
      inningsBowled,
      ballsBowled,
      oversText: ballsToOversText(ballsBowled),
      maidens,
      runsConceded,
      wickets,
      wides,
      noBalls,
      dotBallsBowled,
      bestWickets,
      bestRuns,
      bestFigures,
      bowlAvg: wickets > 0 ? runsConceded / wickets : null,
      economy: ballsBowled > 0 ? (runsConceded * 6) / ballsBowled : null,
      dotPctBowl,
      wicketModes,
      catches,
      catchesWk,
      runOuts,
      stumpings,
      totalFielding: catches + catchesWk + runOuts + stumpings,
      matchLog
    };
    playersStats.push(statObj);
    statsByPlayer.set(pLower, statObj);
  }

  playersStats.sort((a, b) => b.runs - a.runs || b.wickets - a.wickets || a.name.localeCompare(b.name));

  // Team summary
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let ties = 0;
  for (const m of matches) {
    const out = classifyMatchResult(m.result, cleanTeam, m.opponent);
    if (out === 'win') wins += 1;
    else if (out === 'loss') losses += 1;
    else if (out === 'draw') draws += 1;
    else if (out === 'tie') ties += 1;
  }

  let totalRuns = 0;
  let totalWickets = 0;
  let totalBallsBowled = 0;
  let totalFours = 0;
  let totalSixes = 0;
  let totalFielding = 0;
  let topBat = null;
  let topBowl = null;
  for (const p of playersStats) {
    totalRuns += p.runs;
    totalWickets += p.wickets;
    totalBallsBowled += p.ballsBowled;
    totalFours += p.fours;
    totalSixes += p.sixes;
    totalFielding += p.totalFielding;
    if (p.runs > 0 && (!topBat || p.runs > topBat.runs)) topBat = p;
    if (p.wickets > 0 && (!topBowl || p.wickets > topBowl.wickets || (p.wickets === topBowl.wickets && (p.bowlAvg ?? 9999) < (topBowl.bowlAvg ?? 9999)))) {
      topBowl = p;
    }
  }

  const matchInningsMap = new Map();
  for (const m of matches) {
    const mk = String(m.id || '').trim();
    const rawInns = inningsByMatch.get(mk) || [];
    if (!rawInns.length) continue;
    const isStage1 = rawInns.some((r) => Boolean(r.is_stage_1)) || /\b(stage\s*1|s1)\b/i.test(`${m.grade || ''} ${m.team || ''} ${m.opponent || ''}`);
    const inn1 = rawInns.find((r) => Number(r.innings_number) === 1) || rawInns[0] || null;
    const inn2 = rawInns.find((r) => Number(r.innings_number) === 2) || rawInns[1] || null;
    const buildSummary = (row, oppRow) => {
      if (!row) return null;
      const num = Number(row.innings_number) || 1;
      const oppNum = oppRow ? (Number(oppRow.innings_number) || (num === 1 ? 2 : 1)) : (num === 1 ? 2 : 1);
      const rawScore = Number(row.total_score || 0);
      const ownDelivW = delivWicketsByMatchInn.get(`${mk}|${num}`) || 0;
      const ownWickets = isStage1 ? Math.max(Number(row.total_wickets || 0), ownDelivW) : Number(row.total_wickets || 0);
      const oppDelivW = delivWicketsByMatchInn.get(`${mk}|${oppNum}`) || 0;
      const oppWickets = isStage1 ? Math.max(Number(oppRow?.total_wickets || 0), oppDelivW) : 0;
      const bonusRuns = isStage1 ? oppWickets * 4 : 0;
      return {
        inningsNumber: num,
        battingTeam: String(row.batting_team || '').trim(),
        bowlingTeam: String(row.bowling_team || '').trim(),
        rawScore,
        bonusRuns,
        oppWickets,
        ownWickets,
        displayScore: rawScore + bonusRuns,
        oversText: row.total_overs !== null && row.total_overs !== undefined ? String(row.total_overs) : '0',
        isStage1
      };
    };
    const items = [buildSummary(inn1, inn2), buildSummary(inn2, inn1)].filter(Boolean);
    matchInningsMap.set(mk, { isStage1, innings: items });
  }

  const todayIso = (() => {
    const d = new Date();
    const y = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${y}-${mo}-${da}`;
  })();

  const playedMatches = matches.filter((m) => {
    const id = String(m.id || '').trim();
    const hasInnings = matchInningsMap.has(id);
    const hasScorecard = matchScorecards.has(id);
    if (hasInnings || hasScorecard) return true;
    const res = String(m.result || '').trim();
    const hasRealResult = Boolean(res && !/^(upcoming|scheduled|fixture|tbc|pending)$/i.test(res));
    if (hasRealResult) return true;
    const md = String(m.match_date || '').trim();
    const isUpcomingPlaceholder = id.includes('/upcoming-');
    const isFutureOrUndated = !md || md >= todayIso;
    if (isUpcomingPlaceholder || isFutureOrUndated || !res) return false;
    return true;
  });

  const rosterNames = Array.from(new Set(playersStats.map((p) => p.name))).sort((a, b) => a.localeCompare(b));
  const detail = {
    teamName: cleanTeam,
    season: normSeason,
    matches: playedMatches,
    rosterNames,
    playersStats,
    statsByPlayer,
    matchScorecards,
    matchInningsMap,
    teamSummary: {
      matchesCount: playedMatches.length,
      wins,
      losses,
      draws,
      ties,
      totalRuns,
      totalWickets,
      totalBallsBowled,
      totalOversText: ballsToOversText(totalBallsBowled),
      totalFours,
      totalSixes,
      totalFielding,
      topBat,
      topBowl
    }
  };
  teamDetailCache.set(cacheKey, detail);
  return detail;
}
