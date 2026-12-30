import { confirmDialog } from './dialogs.js';
import {
  TTP_CATEGORY_META,
  TTP_KIT_META,
  PAD_UP_TRANSITION_TEMPLATE,
  inferDrillKitLevel,
  analyzeSessionKitFlow,
  TTP_VENUE_LABELS,
  TTP_LEVEL_LABELS,
  TTP_PHASE_GUIDES,
  COACH_TRAINING_LIBRARY,
  formatDrillAgeBadge,
  COACHING_PHILOSOPHY_PRESETS,
  DEFAULT_COACHING_PHILOSOPHY,
  PHILOSOPHY_FIELDS
} from '../data/teamDrillLibrary.js';
import {
  fetchCoachingWorkspace,
  fetchPlayCricketTeamRoster,
  fetchCoachTeamDetail,
  clearCoachTeamDetailCache,
  classifyMatchResult,
  toggleFavoriteTeam,
  saveCoachTeam,
  deleteCoachTeam,
  saveTeamTrainingPlan,
  saveTeamPlayerPlans,
  normalizePlayerPlans,
  getTeamPlayerPlan,
  saveCustomDrillLibrary,
  saveCoachingPhilosophy
} from '../data/coachingData.js';
import { resolveRecordingPlaybackUrl } from '../data/supabaseClient.js';
import { generateAiTeamSessionDraft, hasGeminiApiKey } from '../data/aiAnalysis.js';
import { findClipsForStat, findClipsForMatchDate } from '../data/statVideoBridge.js';
import { getActiveShareToken } from '../data/authSession.js';
import { createMatchExplorerPanel } from './matchExplorerPanel.js';
import { buildDrillVisualAid } from './drillDiagrams.js';
import {
  BATTING_ORDER_ROLES,
  BOWLING_ROLES,
  classifyBlockOrderRole,
  classifyBlockBowlingFocus,
  buildNetRotationSchedule,
  buildSessionBattingSchedule,
  isBattingOpportunityModule,
  formatRotationScheduleText,
  shortPlayerLabel
} from '../data/netRotationEngine.js';
import {
  COACH_TRACK_META,
  POD_OPTIONS,
  fmtMinLabel,
  getAvailableTracks,
  computeSessionTimeline
} from '../data/sessionTimelineEngine.js';
import {
  renderGanttAndScrubber,
  renderByCoachView,
  renderByPlayerView
} from './sessionTimelineView.js';

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function formatMinOffset(totalMins) {
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

function getTodayISO() {
  return new Date().toISOString().slice(0, 10);
}

function combinePrepNotes(inboxText, memoText) {
  const a = String(inboxText || '').trim();
  const b = String(memoText || '').trim();
  if (a && b && a.toLowerCase() !== b.toLowerCase()) return `${a}\n\n${b}`;
  return a || b;
}

function stableHashInt(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildTeamRoleMaps(team, detail, players) {
  const orderSums = new Map();
  for (const match of (detail?.matches || [])) {
    for (const b of (match?.batting || [])) {
      const nm = String(b?.name || '').trim();
      const ord = Number(b?.battingOrder);
      if (!nm || !Number.isFinite(ord) || ord <= 0 || ord > 12) continue;
      if (!orderSums.has(nm)) orderSums.set(nm, { sum: 0, cnt: 0 });
      const rec = orderSums.get(nm);
      rec.sum += ord;
      rec.cnt += 1;
    }
  }
  const statsByName = new Map();
  for (const ps of (detail?.playersStats || [])) {
    const nm = String(ps?.name || '').trim().toLowerCase();
    if (nm) statsByName.set(nm, ps);
  }
  const batRoles = {};
  const bowlRoles = {};
  players.forEach((nm, idx) => {
    const planRec = getTeamPlayerPlan(team, nm);
    if (planRec.battingRole) {
      batRoles[nm] = planRec.battingRole;
    } else if (orderSums.has(nm)) {
      const avgOrd = orderSums.get(nm).sum / orderSums.get(nm).cnt;
      batRoles[nm] = avgOrd <= 3.5 ? 'top' : (avgOrd <= 6.5 ? 'middle' : 'lower');
    } else {
      const frac = players.length ? idx / players.length : 0.5;
      batRoles[nm] = frac < 0.32 ? 'top' : (frac < 0.72 ? 'middle' : 'lower');
    }
    if (planRec.bowlingRole) {
      bowlRoles[nm] = planRec.bowlingRole;
    } else {
      const st = statsByName.get(nm.toLowerCase());
      if (st) {
        const bType = String(st.bowlingType || '').toLowerCase();
        const wkPlays = (Number(st.catchesWk) || 0) + (Number(st.stumpings) || 0);
        const bowled = Number(st.ballsBowled) || 0;
        if (bType === 'spin') bowlRoles[nm] = 'spin';
        else if (wkPlays >= 2 && bowled === 0) bowlRoles[nm] = 'wk';
        else if (bowled > 0) bowlRoles[nm] = 'pace';
        else bowlRoles[nm] = 'field';
      } else {
        bowlRoles[nm] = 'pace';
      }
    }
  });
  return { batRoles, bowlRoles };
}

function buildAutoRotationBundle(sess, team, detail) {
  const mods = Array.isArray(sess?.modules) ? sess.modules : [];
  const savedMeta = sess?.battingScheduleMeta || {};
  const rawPool = Array.from(new Set([
    ...(Array.isArray(savedMeta.attending) && savedMeta.attending.length ? savedMeta.attending : []),
    ...(Array.isArray(team?.players) ? team.players : [])
  ].map((x) => String(x || '').trim()).filter(Boolean)));
  if (rawPool.length < 2) return null;
  const seed = String(sess?.id || sess?.date || sess?.title || 'sess');
  const { batRoles, bowlRoles } = buildTeamRoleMaps(team, detail, rawPool);
  const roleRank = (nm) => (batRoles[nm] === 'top' ? 1 : (batRoles[nm] === 'middle' ? 2 : 3));
  const ordered = Array.isArray(savedMeta.attending) && savedMeta.attending.length
    ? rawPool.filter((p) => savedMeta.attending.includes(p))
    : [...rawPool].sort((a, b) => (roleRank(a) - roleRank(b)) || (stableHashInt(`${seed}:${a}`) - stableHashInt(`${seed}:${b}`)));
  const finalPlayers = ordered.length >= 2 ? ordered : rawPool;
  const plan = buildSessionBattingSchedule({
    modules: mods,
    players: finalPlayers,
    playerRoles: { ...batRoles, ...(savedMeta.roles || {}) },
    bowlerRoles: { ...bowlRoles, ...(savedMeta.bowlerRoles || {}) },
    venue: sess?.venue || 'nets',
    rotationMode: savedMeta.rotationMode || 'auto',
    nets: Number(savedMeta.nets) || 2,
    targetStintMin: Number(savedMeta.targetStintMin) || 0,
    padUpLeadMin: Number(savedMeta.padUpLeadMin) || 3
  });
  return {
    plan,
    players: finalPlayers,
    batRoles: { ...batRoles, ...(savedMeta.roles || {}) },
    bowlRoles: { ...bowlRoles, ...(savedMeta.bowlerRoles || {}) }
  };
}

function buildRunSheetText(team, session) {
  const lines = [];
  const tl = computeSessionTimeline(session);
  lines.push(`${team.name} — ${session.title || 'Training Session'}`);
  lines.push(`Date: ${session.date} · Venue: ${TTP_VENUE_LABELS[session.venue] || session.venue || 'Nets'} · Level: ${TTP_LEVEL_LABELS[session.level] || session.level || 'Youth'} · Coaches: ${tl.coachesCount}`);
  if (session.prepNotes) {
    lines.push(`Prep Notes: ${session.prepNotes}`);
  }
  lines.push('');
  const ordered = [...tl.items].sort((a, b) => a.startMin - b.startMin || a.track.localeCompare(b.track) || a.idx - b.idx);
  for (const it of ordered) {
    const m = it.mod;
    const cat = TTP_CATEGORY_META[m.category]?.label || m.category;
    const kitLbl = TTP_KIT_META[it.kit]?.label || 'No Kit';
    const trackLbl = it.track !== 'all' ? `${COACH_TRACK_META[it.track]?.label || it.track} (${it.pod}) · ` : '';
    lines.push(`${fmtMinLabel(it.startMin)}–${fmtMinLabel(it.endMin)} (${it.durationMin}m) [${trackLbl}${cat} · ${kitLbl}] ${m.title}`);
    if (m.setup) lines.push(`  Setup: ${m.setup}`);
    if (m.cues) lines.push(`  Cues: ${m.cues}`);
    if (m.rotationPlan?.rounds?.length) {
      lines.push(...formatRotationScheduleText(m.rotationPlan));
    }
  }
  lines.push('');
  lines.push(`Total Timeline Span: ${tl.maxEndMin} min (Target: ${session.targetMin || 90} min)`);
  if (session.reviewNotes) {
    lines.push('');
    lines.push(`Review Notes: ${session.reviewNotes}`);
  }
  return lines.join('\n');
}

export function createCoachingHub(container, {
  onJumpToPlayer,
  onJumpToVideo,
  onAssignDrillToPlayer,
  onOpenAiSettings,
  onToast
}) {
  const ch = {
    appState: null,
    loaded: false,
    loading: false,
    subTab: 'teams', // 'teams' | 'explorer' | 'library' | 'philosophy'
    teams: [],
    seasons: [],
    customDrills: [],
    philosophy: { ...DEFAULT_COACHING_PHILOSOPHY },
    teamSearch: '',
    browserSeason: 'all',
    browserStarredOnly: false,
    selectedTeamKey: '',
    selectedSessionId: '',
    editingTeam: null, // null | { mode: 'new' | 'edit', id, name, description, players: Set, isPlayCricket }
    addingSession: false,
    aiDraftOpen: false,
    aiDraftBusy: false,
    aiDraftResult: null,
    aiDraftInputs: {
      phase: 'in_season',
      venue: 'nets',
      level: 'youth',
      targetMin: 90,
      coachesCount: 1,
      memo: ''
    },
    addingCustomBlock: false,
    customBlockDefaults: null,
    editingModuleId: '',
    drillPicker: null, // null | { mode: 'swap' | 'insert_after', targetModId, targetIdx, search, category, matchVenue, keepDuration }
    sessionViewMode: 'timeline', // 'timeline' | 'coach' | 'player'
    scrubMinute: 0,
    expandedModules: new Set(),
    // Drill library filters
    libSearch: '',
    libCategory: 'all',
    libVenue: 'all',
    libLevel: 'all',
    libCustomOnly: false,
    addingCustomDrill: false,
    // Philosophy draft
    philDraft: { ...DEFAULT_COACHING_PHILOSOPHY },
    philSaving: false,
    // PlayCricket team results, scorecards, season stats & player inspector
    selectedSeasonByTeam: new Map(),
    teamDetails: new Map(),
    loadingDetailKey: '',
    rosterSort: 'runs', // legacy unused
    statsView: 'batting', // 'batting' | 'bowling'
    selectedStatsPlayer: '',
    selectedMatchKey: '',
    showResults: false,
    showSeasonStats: false,
    showPrepNotes: false,
    showSessions: false,
    showTeamRoster: false,
    expandedTeamPlayers: new Set(),
    teamRosterSearch: '',
    teamRosterFilter: 'all', // 'all' | 'active'
    scratchpadDrafts: new Map(),
    moveNotesOnCreate: true,
    aiDraftDate: getTodayISO()
  };

  function getTeamScratchpadText(team) {
    if (!team) return '';
    const key = team.name.toLowerCase();
    return ch.scratchpadDrafts.has(key) ? ch.scratchpadDrafts.get(key) : String(team.scratchpad || '');
  }

  function buildTeamStatsPromptSummary(team, detail, activeSeason) {
    if (!detail || ((!detail.matches || !detail.matches.length) && (!detail.playersStats || !detail.playersStats.length))) {
      return '';
    }
    const lines = [];
    const seasonLabel = activeSeason === 'all' ? 'All Seasons' : activeSeason;
    const sum = detail.teamSummary || {};
    const recParts = [];
    if (sum.wins) recParts.push(`${sum.wins}W`);
    if (sum.losses) recParts.push(`${sum.losses}L`);
    if (sum.draws) recParts.push(`${sum.draws}D`);
    if (sum.ties) recParts.push(`${sum.ties}T`);
    lines.push(`Season: ${seasonLabel} · ${sum.matchesCount || 0} matches${recParts.length ? ` (${recParts.join('-')})` : ''}`);

    const recent = (detail.matches || []).slice(0, 5);
    if (recent.length) {
      lines.push('Recent Results:');
      for (const m of recent) {
        lines.push(`- ${m.match_date || m.date_display || ''} vs ${m.opponent || 'Opponent'}: ${m.result || 'Pending'}`);
      }
    }

    const stats = detail.playersStats || [];
    if (stats.length) {
      const disTotals = new Map();
      const wmTotals = new Map();
      let totalWides = 0;
      let totalNoBalls = 0;
      for (const p of stats) {
        totalWides += Number(p.wides || 0);
        totalNoBalls += Number(p.noBalls || 0);
        for (const d of (p.dismissals || [])) {
          disTotals.set(d.type, (disTotals.get(d.type) || 0) + Number(d.count || 0));
        }
        for (const w of (p.wicketModes || [])) {
          wmTotals.set(w.type, (wmTotals.get(w.type) || 0) + Number(w.count || 0));
        }
      }

      const disSum = Array.from(disTotals.values()).reduce((a, b) => a + b, 0);
      const topDis = Array.from(disTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([t, c]) => `${t} ${c} (${disSum ? Math.round((c / disSum) * 100) : 0}%)`);
      lines.push(`Team Batting: ${sum.totalRuns || 0} runs (${sum.totalFours || 0}×4, ${sum.totalSixes || 0}×6)${topDis.length ? ` · Dismissals: ${topDis.join(', ')}` : ''}`);

      const wmSum = Array.from(wmTotals.values()).reduce((a, b) => a + b, 0);
      const topWm = Array.from(wmTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([t, c]) => `${t} ${c} (${wmSum ? Math.round((c / wmSum) * 100) : 0}%)`);
      lines.push(`Team Bowling: ${sum.totalWickets || 0} wkts in ${sum.totalOversText || '0.0'} ov · Extras: ${totalWides} Wd / ${totalNoBalls} NB${topWm.length ? ` · Wicket Modes: ${topWm.join(', ')}` : ''}`);

      const topBat = [...stats].filter((p) => p.runs > 0).sort((a, b) => b.runs - a.runs).slice(0, 3);
      if (topBat.length) {
        lines.push(`Top Batters: ${topBat.map((p) => `${p.name}: ${p.runs}r (Avg ${p.batAvg != null ? p.batAvg.toFixed(1) : '—'}, SR ${p.strikeRate != null ? p.strikeRate.toFixed(0) : '—'})`).join(' · ')}`);
      }
      const topBowl = [...stats].filter((p) => p.wickets > 0).sort((a, b) => b.wickets - a.wickets || (a.economy ?? 999) - (b.economy ?? 999)).slice(0, 3);
      if (topBowl.length) {
        lines.push(`Top Bowlers: ${topBowl.map((p) => `${p.name}: ${p.wickets}w (Econ ${p.economy != null ? p.economy.toFixed(2) : '—'})`).join(' · ')}`);
      }
    }
    return lines.join('\n');
  }

  function getActiveSeason(team) {
    if (!team) return 'all';
    const key = team.name.toLowerCase();
    if (ch.selectedSeasonByTeam.has(key)) return ch.selectedSeasonByTeam.get(key);
    return team.latestSeason || 'all';
  }

  function getTeamDetailKey(team, season) {
    if (!team) return '';
    return `${season || 'all'}|${team.name.toLowerCase()}`;
  }

  function getActiveTeamDetail(team) {
    if (!team || !team.isPlayCricket) return null;
    const key = getTeamDetailKey(team, getActiveSeason(team));
    return ch.teamDetails.get(key) || null;
  }

  function getMatchKey(m) {
    if (!m) return '';
    if (m.id != null && m.id !== '') return String(m.id);
    if (m.match_key != null && m.match_key !== '') return String(m.match_key);
    return `${String(m.match_date || '').trim()}|${String(m.opponent || '').trim().toLowerCase()}`;
  }

  function findScorecardForMatch(detail, m) {
    if (!detail || !m || !detail.matchScorecards) return null;
    const candidates = [
      m.id != null && m.id !== '' ? String(m.id) : '',
      m.match_key != null && m.match_key !== '' ? String(m.match_key) : '',
      `${String(m.match_date || '').trim()}|${String(m.opponent || '').trim().toLowerCase()}`
    ].filter(Boolean);
    for (const k of candidates) {
      if (detail.matchScorecards.has(k)) return detail.matchScorecards.get(k);
    }
    return null;
  }

  function makeVideoBridgeBtn(hit, contextLabel = '') {
    if (!hit) {
      const span = document.createElement('span');
      span.textContent = '—';
      span.style.color = 'var(--subtle)';
      return span;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `video-bridge-btn ${hit.matchKind === 'exact' ? 'exact' : (hit.matchKind === 'nearby' ? 'nearby' : 'library')}`;
    btn.textContent = `${hit.label} →`;
    btn.title = hit.matchKind === 'exact'
      ? `Open ${hit.matchedPlayer} · ${hit.dateKey} in Studio`
      : (hit.matchKind === 'nearby'
          ? `Open nearest clips (${hit.dateKey}) for ${hit.matchedPlayer}`
          : `Open ${hit.matchedPlayer}'s clip library in Studio`);
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onJumpToVideo?.({
        playerName: hit.matchedPlayer,
        dateKey: hit.dateKey,
        discipline: hit.discipline,
        clipId: hit.firstClipId,
        contextLabel: contextLabel || `${hit.matchedPlayer}${hit.dateKey !== 'all' ? ` · ${hit.dateKey}` : ''}`
      });
    });
    return btn;
  }

  function getActiveTeamContext() {
    const activeTeam = ch.teams.find((t) => t.name.toLowerCase() === ch.selectedTeamKey) || null;
    if (!activeTeam) return { teamName: '', season: '' };
    return {
      teamName: activeTeam.isPlayCricket ? activeTeam.name : '',
      season: activeTeam.isPlayCricket ? getActiveSeason(activeTeam) : ''
    };
  }

  const matchExplorer = createMatchExplorerPanel({
    getAppState: () => ch.appState,
    getActiveTeamContext,
    onJumpToVideo,
    onOpenAiSettings,
    onSendToPrepNotes: async (noteText) => {
      const team = getSelectedTeam();
      const txt = String(noteText || '').trim();
      if (!team || !txt) {
        onToast?.('Select a team first.');
        return;
      }
      const line = `[Analytics ${getTodayISO()}] ${txt}`;
      const existing = getTeamScratchpadText(team).trim();
      if (existing.includes(txt)) {
        onToast?.('Already in Next Session Prep Notes');
        return;
      }
      const nextPad = existing ? `${existing}\n${line}` : line;
      try {
        const saved = await saveTeamTrainingPlan(team, team.trainingSessions || [], nextPad);
        upsertTeamLocal(saved);
        ch.scratchpadDrafts.delete(team.name.toLowerCase());
        onToast?.(`Added to ${team.name} Prep Notes`);
      } catch (err) {
        onToast?.(`Save failed: ${err?.message || 'Unknown error'}`);
      }
    },
    onToast
  });
  matchExplorer.setOnStateChange(() => {
    if (ch.subTab === 'explorer') render();
  });

  async function ensureTeamDetailLoaded(team) {
    if (!team || !team.isPlayCricket) return;
    const season = getActiveSeason(team);
    const cacheKey = getTeamDetailKey(team, season);
    if (ch.teamDetails.has(cacheKey) || ch.loadingDetailKey === cacheKey) return;
    ch.loadingDetailKey = cacheKey;
    const studioPlayers = (ch.appState?.players || []).map((p) => p.name).filter(Boolean);
    if (ch.selectedTeamKey === team.name.toLowerCase()) render();
    try {
      const detail = await fetchCoachTeamDetail(team.name, season, studioPlayers);
      ch.teamDetails.set(cacheKey, detail);
      if (detail.rosterNames && detail.rosterNames.length > 0 && season === (team.latestSeason || 'all')) {
        team.players = detail.rosterNames;
        team.rosterLoaded = true;
      } else if (!team.rosterLoaded && detail.rosterNames && detail.rosterNames.length > 0) {
        team.players = detail.rosterNames;
        team.rosterLoaded = true;
      }
    } catch (err) {
      onToast?.(`Failed to load team stats: ${err.message}`);
    } finally {
      if (ch.loadingDetailKey === cacheKey) ch.loadingDetailKey = '';
      if (ch.selectedTeamKey === team.name.toLowerCase()) render();
    }
  }

  function focusPlayerStats(playerName, shouldScroll = true) {
    if (!playerName) return;
    const same = ch.selectedStatsPlayer.toLowerCase() === playerName.toLowerCase();
    ch.selectedStatsPlayer = same ? '' : playerName;
    render();
    if (!same && shouldScroll) {
      setTimeout(() => {
        container.querySelector('#coachPlayerStatsPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 25);
    }
  }

  function getSelectedTeam() {
    if (!ch.teams.length) return null;
    if (ch.selectedTeamKey) {
      const hit = ch.teams.find((t) => t.name.toLowerCase() === ch.selectedTeamKey);
      if (hit) return hit;
    }
    return ch.teams[0];
  }

  function getSelectedSession(team) {
    if (!team || !Array.isArray(team.trainingSessions) || !team.trainingSessions.length) return null;
    if (ch.selectedSessionId) {
      const hit = team.trainingSessions.find((s) => s.id === ch.selectedSessionId);
      if (hit) return hit;
    }
    return team.trainingSessions[0];
  }

  function upsertTeamLocal(savedTeam) {
    const key = savedTeam.name.toLowerCase();
    const idx = ch.teams.findIndex((t) => t.name.toLowerCase() === key || (savedTeam.id && t.id === savedTeam.id));
    if (idx >= 0) {
      const prev = ch.teams[idx];
      ch.teams[idx] = {
        ...prev,
        ...savedTeam,
        seasons: savedTeam.seasons?.length ? savedTeam.seasons : (prev.seasons || []),
        latestSeason: savedTeam.latestSeason || prev.latestSeason || '',
        matchCount: savedTeam.matchCount || prev.matchCount || 0,
        playerCount: Math.max(savedTeam.players?.length || 0, prev.playerCount || 0),
        rosterLoaded: Boolean(prev.rosterLoaded || savedTeam.players?.length),
        fieldPlans: Array.isArray(savedTeam.fieldPlans) ? savedTeam.fieldPlans : (prev.fieldPlans || []),
        gameDays: Array.isArray(savedTeam.gameDays) ? savedTeam.gameDays : (prev.gameDays || []),
        playerPlans: savedTeam.playerPlans ? normalizePlayerPlans(savedTeam.playerPlans) : normalizePlayerPlans(prev.playerPlans),
        isFavorite: prev.isFavorite
      };
    } else {
      ch.teams.unshift(savedTeam);
    }
    ch.selectedTeamKey = key;
  }

  const browserDialog = document.createElement('dialog');
  browserDialog.id = 'coachTeamBrowserDialog';
  browserDialog.className = 'cmd-dialog ai-dialog team-browser-dialog';
  const browserBody = document.createElement('div');
  browserBody.className = 'ai-dialog-body';
  browserDialog.appendChild(browserBody);
  document.body.appendChild(browserDialog);
  browserDialog.addEventListener('click', (e) => {
    if (e.target === browserDialog) browserDialog.close();
  });

  function selectTeam(t) {
    if (!t) return;
    ch.selectedTeamKey = t.name.toLowerCase();
    ch.selectedSessionId = t.trainingSessions?.[0]?.id || '';
    ch.editingTeam = null;
    ch.addingSession = false;
    ch.aiDraftOpen = false;
    ch.aiDraftResult = null;
    ch.addingCustomBlock = false;
    ch.editingModuleId = '';
    ch.selectedStatsPlayer = '';
    ch.selectedMatchKey = '';
    render();
    if (t.isPlayCricket) {
      ensureTeamDetailLoaded(t);
      if (!t.rosterLoaded && !t.rosterLoading) {
        loadTeamRosterIfNeeded(t);
      }
    }
  }

  async function loadTeamRosterIfNeeded(t) {
    if (!t || !t.isPlayCricket || t.rosterLoaded || t.rosterLoading) return;
    t.rosterLoading = true;
    if (ch.selectedTeamKey === t.name.toLowerCase()) render();
    try {
      const roster = await fetchPlayCricketTeamRoster(t.name, t.latestSeason || '');
      if (roster.length) t.players = roster;
      t.rosterLoaded = true;
    } catch {
      t.rosterLoaded = true;
    } finally {
      t.rosterLoading = false;
      if (ch.selectedTeamKey === t.name.toLowerCase()) render();
    }
  }

  function handleToggleStar(t, rerenderBrowser = false) {
    if (!t) return;
    const { added } = toggleFavoriteTeam(t.name);
    t.isFavorite = added;
    ch.teams.sort((a, b) => {
      if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
      if (a.isPlayCricket !== b.isPlayCricket) return a.isPlayCricket ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
    onToast?.(added ? `Pinned "${t.name}" to My Teams` : `Unpinned "${t.name}"`);
    if (rerenderBrowser) renderTeamBrowser();
    render();
  }

  function buildBrowserTeamRow(t) {
    const activeTeam = getSelectedTeam();
    const isActive = activeTeam && t.name.toLowerCase() === activeTeam.name.toLowerCase();
    const row = document.createElement('div');
    row.className = 'team-browser-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `coaching-team-item${isActive ? ' active' : ''}`;
    const top = document.createElement('div');
    top.className = 'finding-top';
    const nm = document.createElement('span');
    nm.className = 'drill-name';
    nm.textContent = t.name;
    const src = document.createElement('span');
    src.className = `pill ${t.isPlayCricket ? 'pill-accent' : ''}`;
    src.textContent = t.isPlayCricket ? (t.latestSeason || 'PlayCricket') : 'Custom';
    top.append(nm, src);

    const metaBits = [];
    const pCnt = Math.max(t.players?.length || 0, Number(t.playerCount || 0));
    if (pCnt) metaBits.push(`${pCnt} players`);
    if (t.matchCount) metaBits.push(`${t.matchCount} matches`);
    if (t.trainingSessions?.length) metaBits.push(`${t.trainingSessions.length} plan${t.trainingSessions.length === 1 ? '' : 's'}`);
    const meta = document.createElement('div');
    meta.className = 'finding-meta';
    meta.textContent = metaBits.join(' · ') || (t.description || 'Team');

    btn.append(top, meta);
    btn.addEventListener('click', () => {
      browserDialog.close();
      selectTeam(t);
    });

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `team-star-btn${t.isFavorite ? ' starred' : ''}`;
    starBtn.textContent = t.isFavorite ? '★' : '☆';
    starBtn.title = t.isFavorite ? `Unpin ${t.name} from My Teams` : `Star ${t.name} to pin at top`;
    starBtn.setAttribute('aria-label', starBtn.title);
    starBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      handleToggleStar(t, true);
    });

    row.append(btn, starBtn);
    return row;
  }

  function renderTeamBrowser() {
    browserBody.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'ai-dialog-title';
    title.textContent = 'Browse & Star Teams';
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = 'Search all PlayCricket & custom teams. Star (★) your regular teams to pin them at the top.';
    titleWrap.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => browserDialog.close());
    head.append(titleWrap, closeBtn);
    browserBody.appendChild(head);

    const ctrls = document.createElement('div');
    ctrls.className = 'explorer-controls';
    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'ctrl-input explorer-search';
    searchIn.placeholder = 'Search teams (e.g. North Shore U13/1)...';
    searchIn.value = ch.teamSearch;
    searchIn.addEventListener('input', () => {
      const pos = searchIn.selectionStart;
      ch.teamSearch = searchIn.value;
      renderTeamBrowser();
      const next = browserBody.querySelector('input[type="search"]');
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch {}
      }
    });

    const seasonSel = document.createElement('select');
    seasonSel.className = 'ctrl-select';
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'All Seasons';
    seasonSel.appendChild(allOpt);
    for (const sn of ch.seasons) {
      const o = document.createElement('option');
      o.value = sn;
      o.textContent = sn;
      if (ch.browserSeason === sn) o.selected = true;
      seasonSel.appendChild(o);
    }
    seasonSel.addEventListener('change', () => {
      ch.browserSeason = seasonSel.value;
      renderTeamBrowser();
    });

    const starOnlyBtn = document.createElement('button');
    starOnlyBtn.type = 'button';
    starOnlyBtn.className = `btn${ch.browserStarredOnly ? ' btn-primary' : ''}`;
    starOnlyBtn.textContent = 'Starred Only';
    starOnlyBtn.addEventListener('click', () => {
      ch.browserStarredOnly = !ch.browserStarredOnly;
      renderTeamBrowser();
    });
    ctrls.append(searchIn, seasonSel, starOnlyBtn);
    browserBody.appendChild(ctrls);

    const q = ch.teamSearch.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = ch.teams.filter((t) => {
      if (ch.browserStarredOnly && !t.isFavorite) return false;
      if (ch.browserSeason !== 'all' && t.isPlayCricket) {
        if (!(t.seasons || []).includes(ch.browserSeason)) return false;
      }
      if (tokens.length) {
        const hay = `${t.name} ${t.description} ${(t.seasons || []).join(' ')}`.toLowerCase();
        if (!tokens.every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });

    const starredMatches = matches.filter((t) => t.isFavorite);
    if (!ch.browserStarredOnly && starredMatches.length && !q) {
      const sLbl = document.createElement('span');
      sLbl.className = 'section-label';
      sLbl.textContent = `My Starred Teams (${starredMatches.length})`;
      browserBody.appendChild(sLbl);
      const sList = document.createElement('div');
      sList.className = 'team-browser-list';
      sList.style.maxHeight = '160px';
      for (const t of starredMatches) sList.appendChild(buildBrowserTeamRow(t));
      browserBody.appendChild(sList);
    }

    const aLbl = document.createElement('span');
    aLbl.className = 'section-label';
    aLbl.textContent = q
      ? `Matching Teams (${matches.length})`
      : `All PlayCricket & Custom Teams (${matches.length})`;
    browserBody.appendChild(aLbl);

    const listEl = document.createElement('div');
    listEl.className = 'team-browser-list';
    if (!matches.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = ch.loading ? 'Loading teams...' : 'No teams match your search.';
      listEl.appendChild(emp);
    } else {
      for (const t of matches) {
        listEl.appendChild(buildBrowserTeamRow(t));
      }
    }
    browserBody.appendChild(listEl);
  }

  function openTeamBrowser() {
    renderTeamBrowser();
    if (typeof browserDialog.showModal === 'function') browserDialog.showModal();
    else browserDialog.setAttribute('open', '');
    setTimeout(() => {
      browserBody.querySelector('input[type="search"]')?.focus();
    }, 30);
  }

  async function refresh() {
    ch.loading = true;
    render();
    try {
      const data = await fetchCoachingWorkspace();
      ch.teams = data.teams;
      ch.seasons = data.seasons || [];
      ch.customDrills = data.customDrills;
      ch.philosophy = data.philosophy;
      ch.philDraft = { ...data.philosophy };
      ch.loaded = true;
      const team = getSelectedTeam();
      if (team) {
        ch.selectedTeamKey = team.name.toLowerCase();
        const sess = getSelectedSession(team);
        ch.selectedSessionId = sess?.id || '';
        if (team.isPlayCricket) {
          ensureTeamDetailLoaded(team);
          if (!team.rosterLoaded && !team.players.length) {
            loadTeamRosterIfNeeded(team);
          }
        }
      }
    } catch (err) {
      onToast?.(`Failed to load coaching hub: ${err.message}`);
    } finally {
      ch.loading = false;
      render();
      if (browserDialog.open) renderTeamBrowser();
    }
  }

  async function addDrillModuleToActiveSession(drill) {
    const team = getSelectedTeam();
    if (!team) {
      onToast?.('Create or select a team first.');
      ch.subTab = 'teams';
      render();
      return;
    }
    let sessions = Array.isArray(team.trainingSessions) ? [...team.trainingSessions] : [];
    let activeSess = getSelectedSession(team);
    if (!activeSess) {
      activeSess = {
        id: makeId('ttp'),
        date: getTodayISO(),
        title: 'Training Session',
        targetMin: 90,
        venue: 'nets',
        level: 'youth',
        modules: [],
        reviewNotes: ''
      };
      sessions = [activeSess, ...sessions];
      ch.selectedSessionId = activeSess.id;
    }
    const newMod = {
      id: makeId('mod'),
      sourceDrillId: drill.sourceDrillId || drill.id || '',
      title: drill.title,
      category: drill.category || 'batting',
      kit: inferDrillKitLevel(drill),
      durationMin: Math.max(3, Number(drill.durationMin) || 15),
      players: drill.players || 'Full squad',
      equipment: drill.equipment || '',
      setup: drill.setup || '',
      cues: drill.cues || '',
      mediaUrl: drill.mediaUrl || ''
    };
    const nextSessions = sessions.map((s) => (
      s.id === activeSess.id
        ? { ...s, modules: [...(s.modules || []), newMod] }
        : s
    ));
    try {
      const saved = await saveTeamTrainingPlan(team, nextSessions, team.scratchpad);
      upsertTeamLocal(saved);
      ch.selectedSessionId = activeSess.id;
      onToast?.(`Added "${drill.title}" to ${team.name} · ${activeSess.date}`);
      render();
    } catch (err) {
      onToast?.(`Could not save session: ${err.message}`);
    }
  }

  function renderTeamEditor(allPlayerNames) {
    const ed = ch.editingTeam;
    const card = document.createElement('div');
    card.className = 'brief-expand-panel';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const t = document.createElement('strong');
    t.textContent = ed.mode === 'new' ? 'Create Custom Team' : `Edit Team — ${ed.name}`;
    const cBtn = document.createElement('button');
    cBtn.type = 'button';
    cBtn.className = 'link-btn';
    cBtn.textContent = 'Cancel';
    cBtn.addEventListener('click', () => {
      ch.editingTeam = null;
      render();
    });
    head.append(t, cBtn);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'plan-form-grid';

    const nameWrap = document.createElement('label');
    nameWrap.className = 'ai-field';
    const nameLbl = document.createElement('span');
    nameLbl.className = 'section-label';
    nameLbl.textContent = 'Team Name';
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'ctrl-input';
    nameIn.placeholder = 'e.g. U14 Div 1 Squad';
    nameIn.value = ed.name;
    nameIn.addEventListener('input', () => { ed.name = nameIn.value; });
    nameWrap.append(nameLbl, nameIn);

    const descWrap = document.createElement('label');
    descWrap.className = 'ai-field';
    descWrap.style.gridColumn = 'span 2';
    const descLbl = document.createElement('span');
    descLbl.className = 'section-label';
    descLbl.textContent = 'Description / Age Group';
    const descIn = document.createElement('input');
    descIn.type = 'text';
    descIn.className = 'ctrl-input';
    descIn.placeholder = 'e.g. Thursday night nets · 2026-27';
    descIn.value = ed.description;
    descIn.addEventListener('input', () => { ed.description = descIn.value; });
    descWrap.append(descLbl, descIn);

    grid.append(nameWrap, descWrap);
    card.appendChild(grid);

    // Add arbitrary player input
    const addRow = document.createElement('div');
    addRow.className = 'coaching-inline-row';
    const addIn = document.createElement('input');
    addIn.type = 'text';
    addIn.className = 'ctrl-input';
    addIn.placeholder = 'Add player name to squad...';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn';
    addBtn.textContent = '+ Add Player';
    const doAddPlayer = () => {
      const val = addIn.value.trim();
      if (!val) return;
      ed.players.add(val);
      addIn.value = '';
      render();
    };
    addBtn.addEventListener('click', doAddPlayer);
    addIn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); doAddPlayer(); }
    });
    addRow.append(addIn, addBtn);
    card.appendChild(addRow);

    // Roster checkboxes
    const unionPlayers = Array.from(new Set([...allPlayerNames, ...Array.from(ed.players)]))
      .sort((a, b) => a.localeCompare(b));
    if (unionPlayers.length) {
      const chkGrid = document.createElement('div');
      chkGrid.className = 'coaching-roster-checks';
      for (const pName of unionPlayers) {
        const lbl = document.createElement('label');
        lbl.className = 'split-check-label coaching-chk-pill';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = ed.players.has(pName);
        chk.addEventListener('change', () => {
          if (chk.checked) ed.players.add(pName);
          else ed.players.delete(pName);
        });
        lbl.append(chk, document.createTextNode(pName));
        chkGrid.appendChild(lbl);
      }
      card.appendChild(chkGrid);
    }

    const foot = document.createElement('div');
    foot.className = 'plan-card-actions';
    const leftActs = document.createElement('div');
    leftActs.className = 'btn-group';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = 'Save Team';
    saveBtn.addEventListener('click', async () => {
      if (!ed.name.trim()) {
        onToast?.('Enter a team name first.');
        nameIn.focus();
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        const existingTeam = ed.mode === 'edit' ? getSelectedTeam() : null;
        const saved = await saveCoachTeam({
          id: ed.id || '',
          name: ed.name.trim(),
          description: ed.description.trim(),
          players: Array.from(ed.players),
          trainingSessions: existingTeam?.trainingSessions || [],
          scratchpad: existingTeam?.scratchpad || '',
          fieldPlans: existingTeam?.fieldPlans || [],
          gameDays: existingTeam?.gameDays || [],
          playerPlans: normalizePlayerPlans(existingTeam?.playerPlans),
          isPlayCricket: Boolean(ed.isPlayCricket)
        });
        upsertTeamLocal(saved);
        ch.editingTeam = null;
        onToast?.(`Saved team "${saved.name}"`);
        render();
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Team';
        onToast?.(`Save failed: ${err.message}`);
      }
    });
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', () => {
      ch.editingTeam = null;
      render();
    });
    leftActs.append(saveBtn, cancelBtn);
    foot.appendChild(leftActs);

    if (ed.mode === 'edit' && ed.id && !ed.isPlayCricket) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger-soft';
      delBtn.textContent = 'Delete Team';
      delBtn.addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete custom team "${ed.name}"?`, { danger: true, title: 'Delete Custom Team' }))) return;
        try {
          await deleteCoachTeam(ed.id);
          ch.teams = ch.teams.filter((x) => x.id !== ed.id);
          ch.editingTeam = null;
          ch.selectedTeamKey = ch.teams[0]?.name.toLowerCase() || '';
          onToast?.('Team deleted');
          render();
        } catch (err) {
          onToast?.(`Delete failed: ${err.message}`);
        }
      });
      foot.appendChild(delBtn);
    }

    card.appendChild(foot);
    return card;
  }

  function renderStatKv(label, value) {
    const row = document.createElement('div');
    row.className = 'coaching-stat-kv';
    const k = document.createElement('span');
    k.textContent = label;
    const v = document.createElement('strong');
    v.textContent = value;
    row.append(k, v);
    return row;
  }

  function renderSelectedPlayerPanel(activeTeam, detail, activeSeason, isLoading, playerNameSet) {
    const pName = ch.selectedStatsPlayer;
    const pLower = pName.toLowerCase();
    const pStats = detail?.statsByPlayer?.get(pLower) || null;
    const hasClips = playerNameSet.has(pLower);

    const panel = document.createElement('div');
    panel.id = 'coachPlayerStatsPanel';
    panel.className = 'brief-expand-panel coaching-player-panel';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const title = document.createElement('strong');
    title.style.fontSize = '0.98rem';
    title.textContent = pStats?.name || pName;
    const sPill = document.createElement('span');
    sPill.className = 'pill pill-accent';
    sPill.textContent = activeSeason === 'all' ? 'All Seasons' : `Season ${activeSeason}`;
    titleWrap.append(title, sPill);
    if (pStats?.matchesCount) {
      const mPill = document.createElement('span');
      mPill.className = 'pill';
      mPill.textContent = `${pStats.matchesCount} match${pStats.matchesCount === 1 ? '' : 'es'}`;
      titleWrap.appendChild(mPill);
    }
    if (pStats?.bowlingType) {
      const btPill = document.createElement('span');
      btPill.className = 'pill pill-bowling';
      btPill.textContent = pStats.bowlingType;
      titleWrap.appendChild(btPill);
    }

    const acts = document.createElement('div');
    acts.className = 'btn-group';
    if (hasClips) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn btn-primary';
      jumpBtn.textContent = 'Open in Studio →';
      jumpBtn.addEventListener('click', () => onJumpToPlayer?.(pStats?.name || pName));
      acts.appendChild(jumpBtn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => {
      ch.selectedStatsPlayer = '';
      render();
    });
    acts.appendChild(closeBtn);
    head.append(titleWrap, acts);
    panel.appendChild(head);

    if (isLoading && !pStats) {
      const ld = document.createElement('div');
      ld.className = 'kpi-sub';
      ld.textContent = `Loading PlayCricket season stats for ${pName}...`;
      panel.appendChild(ld);
      return panel;
    }

    if (!pStats) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = activeTeam.isPlayCricket
        ? `No PlayCricket stats recorded for ${pName} in ${activeTeam.name} (${activeSeason === 'all' ? 'All Seasons' : activeSeason}).`
        : 'Season stats are only available for PlayCricket teams.';
      panel.appendChild(emp);
      return panel;
    }

    // 3-column Batting / Bowling / Fielding Breakdown
    const grid = document.createElement('div');
    grid.className = 'coaching-player-stat-grid';

    // Batting Card
    const batCard = document.createElement('div');
    batCard.className = 'coaching-stat-card';
    const batLbl = document.createElement('span');
    batLbl.className = 'section-label';
    batLbl.textContent = 'Batting';
    batCard.appendChild(batLbl);
    const batKv = document.createElement('div');
    batKv.className = 'coaching-stat-kv-grid';
    const hsText = pStats.highScore != null ? `${pStats.highScore}${pStats.highScoreNotOut ? '*' : ''}` : '—';
    batKv.append(
      renderStatKv('Runs', String(pStats.runs)),
      renderStatKv('Innings (NO)', `${pStats.inningsBatted} (${pStats.notOuts})`),
      renderStatKv('Average', pStats.batAvg != null ? pStats.batAvg.toFixed(1) : (pStats.inningsBatted > 0 && pStats.notOuts === pStats.inningsBatted ? `${pStats.runs}*` : '—')),
      renderStatKv('Strike Rate', pStats.strikeRate != null ? pStats.strikeRate.toFixed(1) : '—'),
      renderStatKv('High Score', hsText),
      renderStatKv('4s / 6s', `${pStats.fours} / ${pStats.sixes}`),
      renderStatKv('50s / 100s', `${pStats.fifties} / ${pStats.hundreds}`),
      renderStatKv('Dot %', pStats.dotPctBat != null ? `${Math.round(pStats.dotPctBat)}%` : '—')
    );
    batCard.appendChild(batKv);
    if (pStats.dismissals.length) {
      const dLbl = document.createElement('span');
      dLbl.className = 'kpi-sub';
      dLbl.textContent = 'Dismissed by:';
      const dRow = document.createElement('div');
      dRow.className = 'coaching-breakdown-pills';
      for (const d of pStats.dismissals) {
        const pill = document.createElement('span');
        pill.className = 'pill';
        pill.textContent = `${d.type} ${d.count} (${d.pct}%)`;
        dRow.appendChild(pill);
      }
      batCard.append(dLbl, dRow);
    }
    grid.appendChild(batCard);

    // Bowling Card
    const bowlCard = document.createElement('div');
    bowlCard.className = 'coaching-stat-card';
    const bowlLbl = document.createElement('span');
    bowlLbl.className = 'section-label';
    bowlLbl.textContent = 'Bowling';
    bowlCard.appendChild(bowlLbl);
    const bowlKv = document.createElement('div');
    bowlKv.className = 'coaching-stat-kv-grid';
    bowlKv.append(
      renderStatKv('Wickets', String(pStats.wickets)),
      renderStatKv('Overs (M)', `${pStats.oversText} (${pStats.maidens})`),
      renderStatKv('Average', pStats.bowlAvg != null ? pStats.bowlAvg.toFixed(1) : '—'),
      renderStatKv('Economy', pStats.economy != null ? pStats.economy.toFixed(2) : '—'),
      renderStatKv('Best', pStats.bestFigures),
      renderStatKv('Runs Conc.', String(pStats.runsConceded)),
      renderStatKv('Wd / NB', `${pStats.wides} / ${pStats.noBalls}`),
      renderStatKv('Dot %', pStats.dotPctBowl != null ? `${Math.round(pStats.dotPctBowl)}%` : '—')
    );
    bowlCard.appendChild(bowlKv);
    if (pStats.wicketModes.length) {
      const wLbl = document.createElement('span');
      wLbl.className = 'kpi-sub';
      wLbl.textContent = 'Wicket modes:';
      const wRow = document.createElement('div');
      wRow.className = 'coaching-breakdown-pills';
      for (const w of pStats.wicketModes) {
        const pill = document.createElement('span');
        pill.className = 'pill';
        pill.textContent = `${w.type} ${w.count} (${w.pct}%)`;
        wRow.appendChild(pill);
      }
      bowlCard.append(wLbl, wRow);
    }
    grid.appendChild(bowlCard);

    // Fielding Card
    const fldCard = document.createElement('div');
    fldCard.className = 'coaching-stat-card';
    const fldLbl = document.createElement('span');
    fldLbl.className = 'section-label';
    fldLbl.textContent = 'Fielding';
    fldCard.appendChild(fldLbl);
    const fldKv = document.createElement('div');
    fldKv.className = 'coaching-stat-kv-grid';
    fldKv.append(
      renderStatKv('Total', String(pStats.totalFielding)),
      renderStatKv('Catches', String(pStats.catches)),
      renderStatKv('WK Catches', String(pStats.catchesWk)),
      renderStatKv('Run Outs', String(pStats.runOuts)),
      renderStatKv('Stumpings', String(pStats.stumpings))
    );
    fldCard.appendChild(fldKv);
    grid.appendChild(fldCard);

    panel.appendChild(grid);

    // Match-by-Match Log Table
    if (pStats.matchLog && pStats.matchLog.length > 0) {
      const logLbl = document.createElement('span');
      logLbl.className = 'section-label';
      logLbl.textContent = `Match Log (${pStats.matchLog.length})`;
      panel.appendChild(logLbl);

      const wrap = document.createElement('div');
      wrap.className = 'coaching-stats-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'coaching-stats-table';
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const col of ['Date', 'Opponent', 'Bat', 'Dismissal', 'Bowl', 'Field', 'Video']) {
        const th = document.createElement('th');
        th.textContent = col;
        hr.appendChild(th);
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = document.createElement('tbody');
      for (const ml of pStats.matchLog) {
        const tr = document.createElement('tr');
        const tdDate = document.createElement('td');
        tdDate.textContent = ml.date || '—';

        const tdOpp = document.createElement('td');
        const oppBtn = document.createElement('button');
        oppBtn.type = 'button';
        oppBtn.className = 'coaching-table-link';
        oppBtn.textContent = ml.opponent || 'Opponent';
        oppBtn.title = 'Open match scorecard in Recent Results';
        oppBtn.addEventListener('click', () => {
          const hit = (detail?.matches || []).find((m) => (
            getMatchKey(m) === ml.matchKey
            || (String(m.match_date || '').trim() === ml.date && String(m.opponent || '').trim().toLowerCase() === String(ml.opponent || '').toLowerCase())
          ));
          if (hit) {
            ch.selectedMatchKey = getMatchKey(hit);
            ch.showResults = true;
            render();
            setTimeout(() => {
              container.querySelector('#coachResultsCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 25);
          }
        });
        tdOpp.appendChild(oppBtn);

        const tdBat = document.createElement('td');
        tdBat.textContent = ml.batted ? `${ml.runs}${ml.notOut ? '*' : ''}${ml.balls ? ` (${ml.balls}b)` : ''}` : 'DNB';

        const tdDis = document.createElement('td');
        tdDis.textContent = ml.batted ? (ml.notOut ? 'not out' : (ml.dismissal || 'out')) : '—';

        const tdBowl = document.createElement('td');
        tdBowl.textContent = ml.bowled ? `${ml.wickets}/${ml.runsConceded} (${ml.oversText})` : '—';

        const fldBits = [];
        if (ml.catches) fldBits.push(`${ml.catches}c`);
        if (ml.catchesWk) fldBits.push(`${ml.catchesWk}wk`);
        if (ml.runOuts) fldBits.push(`${ml.runOuts}ro`);
        if (ml.stumpings) fldBits.push(`${ml.stumpings}st`);
        const tdFld = document.createElement('td');
        tdFld.textContent = fldBits.join(' ') || '—';

        const tdVid = document.createElement('td');
        const vHit = findClipsForStat({
          clipIndex: ch.appState?.clipIndex,
          playerName: pStats.name,
          matchDate: ml.date,
          discipline: ml.batted && !ml.bowled ? 'batting' : (!ml.batted && ml.bowled ? 'bowling' : 'all')
        });
        tdVid.appendChild(
          vHit && (vHit.matchKind === 'exact' || vHit.matchKind === 'nearby')
            ? makeVideoBridgeBtn(vHit, `${pStats.name} vs ${ml.opponent || 'Opponent'} · ${vHit.dateKey}`)
            : makeVideoBridgeBtn(null)
        );

        tr.append(tdDate, tdOpp, tdBat, tdDis, tdBowl, tdFld, tdVid);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      panel.appendChild(wrap);
    }

    return panel;
  }

  function renderMatchScorecard(match, detail) {
    const box = document.createElement('div');
    box.className = 'coaching-scorecard-box';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex; flex-direction:column; gap:2px;';
    const title = document.createElement('strong');
    title.textContent = `${match.round ? `Rd ${match.round} · ` : ''}${match.match_date || match.date_display || ''} vs ${match.opponent || 'Opponent'}`;
    const sub = document.createElement('span');
    sub.className = 'kpi-sub';
    sub.textContent = [match.result, match.grade, match.venue].filter(Boolean).join(' · ') || 'Match details';
    titleWrap.append(title, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close Scorecard';
    closeBtn.addEventListener('click', () => {
      ch.selectedMatchKey = '';
      render();
    });
    head.append(titleWrap, closeBtn);
    box.appendChild(head);

    const innMeta = detail?.matchInningsMap?.get(String(match.id || '').trim());
    if (innMeta && Array.isArray(innMeta.innings) && innMeta.innings.length) {
      const strip = document.createElement('div');
      strip.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px; margin-top:4px;';
      for (const inn of innMeta.innings) {
        const pill = document.createElement('span');
        pill.className = `pill ${inn.isStage1 ? 'pill-batting' : 'pill-accent'}`;
        pill.textContent = inn.isStage1
          ? `${inn.battingTeam}: ${inn.displayScore} (${inn.oversText} ov)${inn.bonusRuns ? ` · ${inn.rawScore}+${inn.bonusRuns} from ${inn.oppWickets}w` : ''}`
          : `${inn.battingTeam}: ${inn.displayScore}/${inn.ownWickets} (${inn.oversText} ov)`;
        strip.appendChild(pill);
      }
      if (innMeta.isStage1) {
        const s1Tag = document.createElement('span');
        s1Tag.className = 'pill';
        s1Tag.textContent = 'Stage 1 (+4 bonus per opp wicket)';
        strip.appendChild(s1Tag);
      }
      box.appendChild(strip);
    }

    const sc = findScorecardForMatch(detail, match);
    if (!sc || (!sc.batting.length && !sc.bowling.length)) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No ball-by-ball player scorecard rows found for this match.';
      box.appendChild(emp);
      return box;
    }

    const scGrid = document.createElement('div');
    scGrid.className = 'coaching-scorecard-grid';

    // Batting Scorecard
    const batSec = document.createElement('div');
    batSec.style.cssText = 'display:flex; flex-direction:column; gap:6px; min-width:0;';
    const batLbl = document.createElement('span');
    batLbl.className = 'section-label';
    batLbl.textContent = `Batting (${sc.batting.length})`;
    batSec.appendChild(batLbl);
    const batWrap = document.createElement('div');
    batWrap.className = 'coaching-stats-wrap';
    batWrap.tabIndex = 0;
    batWrap.setAttribute('role', 'region');
    batWrap.setAttribute('aria-label', 'Batting scorecard');
    const batTbl = document.createElement('table');
    batTbl.className = 'coaching-stats-table';
    batTbl.innerHTML = '<thead><tr><th>Batter</th><th>Dismissal</th><th class="num">R</th><th class="num">B</th><th class="num">4s</th><th class="num">6s</th><th class="num">SR</th><th>Video</th></tr></thead>';
    const batTb = document.createElement('tbody');
    for (const b of sc.batting) {
      const tr = document.createElement('tr');
      const tdN = document.createElement('td');
      const bBtn = document.createElement('button');
      bBtn.type = 'button';
      bBtn.className = 'coaching-table-link';
      bBtn.textContent = b.name;
      bBtn.addEventListener('click', () => focusPlayerStats(b.name, true));
      tdN.appendChild(bBtn);

      const tdD = document.createElement('td');
      tdD.textContent = b.dismissal;
      tdD.style.color = 'var(--muted)';
      const tdR = document.createElement('td');
      tdR.className = 'num';
      tdR.textContent = `${b.runs}${b.notOut ? '*' : ''}`;
      const tdB = document.createElement('td');
      tdB.className = 'num';
      tdB.textContent = String(b.balls);
      const td4 = document.createElement('td');
      td4.className = 'num';
      td4.textContent = String(b.fours);
      const td6 = document.createElement('td');
      td6.className = 'num';
      td6.textContent = String(b.sixes);
      const tdSR = document.createElement('td');
      tdSR.className = 'num';
      tdSR.textContent = b.sr != null ? b.sr.toFixed(0) : '—';
      const tdV = document.createElement('td');
      const bHit = findClipsForStat({
        clipIndex: ch.appState?.clipIndex,
        playerName: b.name,
        matchDate: match.match_date,
        discipline: 'batting'
      });
      tdV.appendChild(makeVideoBridgeBtn(bHit, `${b.name} batting vs ${match.opponent || 'Opponent'}`));
      tr.append(tdN, tdD, tdR, tdB, td4, td6, tdSR, tdV);
      batTb.appendChild(tr);
    }
    batTbl.appendChild(batTb);
    batWrap.appendChild(batTbl);
    batSec.appendChild(batWrap);

    // Bowling Scorecard
    const bowlSec = document.createElement('div');
    bowlSec.style.cssText = 'display:flex; flex-direction:column; gap:6px; min-width:0;';
    const bowlLbl = document.createElement('span');
    bowlLbl.className = 'section-label';
    bowlLbl.textContent = `Bowling (${sc.bowling.length})`;
    bowlSec.appendChild(bowlLbl);
    const bowlWrap = document.createElement('div');
    bowlWrap.className = 'coaching-stats-wrap';
    bowlWrap.tabIndex = 0;
    bowlWrap.setAttribute('role', 'region');
    bowlWrap.setAttribute('aria-label', 'Bowling scorecard');
    const bowlTbl = document.createElement('table');
    bowlTbl.className = 'coaching-stats-table';
    bowlTbl.innerHTML = '<thead><tr><th>Bowler</th><th class="num">O</th><th class="num">M</th><th class="num">R</th><th class="num">W</th><th class="num">Econ</th><th class="num">Wd/NB</th><th>Video</th></tr></thead>';
    const bowlTb = document.createElement('tbody');
    for (const bw of sc.bowling) {
      const tr = document.createElement('tr');
      const tdN = document.createElement('td');
      const bBtn = document.createElement('button');
      bBtn.type = 'button';
      bBtn.className = 'coaching-table-link';
      bBtn.textContent = bw.name;
      bBtn.addEventListener('click', () => focusPlayerStats(bw.name, true));
      tdN.appendChild(bBtn);

      const tdO = document.createElement('td');
      tdO.className = 'num';
      tdO.textContent = bw.oversText;
      const tdM = document.createElement('td');
      tdM.className = 'num';
      tdM.textContent = String(bw.maidens);
      const tdR = document.createElement('td');
      tdR.className = 'num';
      tdR.textContent = String(bw.runsConceded);
      const tdW = document.createElement('td');
      tdW.className = 'num';
      tdW.textContent = String(bw.wickets);
      const tdE = document.createElement('td');
      tdE.className = 'num';
      tdE.textContent = bw.econ != null ? bw.econ.toFixed(2) : '—';
      const tdEx = document.createElement('td');
      tdEx.className = 'num';
      tdEx.textContent = `${bw.wides}/${bw.noBalls}`;
      const tdV = document.createElement('td');
      const bwHit = findClipsForStat({
        clipIndex: ch.appState?.clipIndex,
        playerName: bw.name,
        matchDate: match.match_date,
        discipline: 'bowling'
      });
      tdV.appendChild(makeVideoBridgeBtn(bwHit, `${bw.name} bowling vs ${match.opponent || 'Opponent'}`));
      tr.append(tdN, tdO, tdM, tdR, tdW, tdE, tdEx, tdV);
      bowlTb.appendChild(tr);
    }
    bowlTbl.appendChild(bowlTb);
    bowlWrap.appendChild(bowlTbl);
    bowlSec.appendChild(bowlWrap);

    scGrid.append(batSec, bowlSec);
    box.appendChild(scGrid);
    return box;
  }

  function renderRecentResultsCard(activeTeam, detail, activeSeason, isLoading) {
    const card = document.createElement('div');
    card.id = 'coachResultsCard';
    card.className = 'brief-expand-panel';

    const matches = detail?.matches || [];
    const sum = detail?.teamSummary;
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const left = document.createElement('div');
    left.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const title = document.createElement('strong');
    title.textContent = `Recent Results (${matches.length})`;
    left.appendChild(title);
    if (sum && (sum.wins || sum.losses || sum.draws || sum.ties)) {
      const recParts = [];
      if (sum.wins) recParts.push(`${sum.wins}W`);
      if (sum.losses) recParts.push(`${sum.losses}L`);
      if (sum.draws) recParts.push(`${sum.draws}D`);
      if (sum.ties) recParts.push(`${sum.ties}T`);
      const recPill = document.createElement('span');
      recPill.className = 'pill pill-accent';
      recPill.textContent = recParts.join(' · ');
      left.appendChild(recPill);
    }

    const togBtn = document.createElement('button');
    togBtn.type = 'button';
    togBtn.className = 'btn';
    togBtn.textContent = ch.showResults ? 'Hide' : 'Show';
    togBtn.addEventListener('click', () => {
      ch.showResults = !ch.showResults;
      render();
    });
    head.append(left, togBtn);
    card.appendChild(head);

    if (!ch.showResults) return card;

    if (isLoading && !detail) {
      const ld = document.createElement('div');
      ld.className = 'kpi-sub';
      ld.textContent = `Loading match results for ${activeTeam.name} (${activeSeason === 'all' ? 'All Seasons' : activeSeason})...`;
      card.appendChild(ld);
      return card;
    }

    if (!matches.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = `No PlayCricket matches found for ${activeTeam.name} (${activeSeason === 'all' ? 'All Seasons' : activeSeason}).`;
      card.appendChild(emp);
      return card;
    }

    const strip = document.createElement('div');
    strip.className = 'coaching-results-strip';
    let selectedMatchObj = null;

    for (const m of matches.slice(0, 30)) {
      const mk = getMatchKey(m);
      const isAct = ch.selectedMatchKey === mk;
      if (isAct) selectedMatchObj = m;
      const outcome = classifyMatchResult(m.result, activeTeam.name, m.opponent);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `coaching-result-card${outcome !== 'other' ? ` res-${outcome}` : ''}${isAct ? ' active' : ''}`;
      btn.title = 'Click to view batting & bowling scorecard';

      const top = document.createElement('div');
      top.className = 'finding-top';
      const metaTop = document.createElement('span');
      metaTop.className = 'finding-meta';
      metaTop.textContent = `${m.round ? `Rd ${m.round} · ` : ''}${m.match_date || m.date_display || ''}`;
      top.appendChild(metaTop);
      if (outcome !== 'other') {
        const rp = document.createElement('span');
        rp.className = `coaching-res-pill ${outcome}`;
        rp.textContent = outcome === 'win' ? 'W' : outcome === 'loss' ? 'L' : outcome === 'tie' ? 'T' : 'D';
        top.appendChild(rp);
      }

      const dateVidHit = findClipsForMatchDate({
        clipIndex: ch.appState?.clipIndex,
        matchDate: m.match_date,
        rosterNames: detail?.rosterNames || []
      });

      const opp = document.createElement('strong');
      opp.style.fontSize = '0.84rem';
      opp.textContent = `vs ${m.opponent || 'Opponent'}`;

      const resLine = document.createElement('span');
      resLine.style.cssText = 'font-size:0.75rem; color:var(--text);';
      resLine.textContent = m.result || 'Result pending';

      const innMetaCard = detail?.matchInningsMap?.get(mk);
      let scoreSummaryEl = null;
      if (innMetaCard?.innings?.length) {
        scoreSummaryEl = document.createElement('div');
        scoreSummaryEl.style.cssText = 'display:flex; flex-direction:column; gap:2px; font-size:0.78rem; font-variant-numeric:tabular-nums; color:var(--text);';
        for (const inn of innMetaCard.innings) {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex; justify-content:space-between; gap:8px;';
          const tName = document.createElement('span');
          tName.style.cssText = 'color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
          tName.textContent = inn.battingTeam || 'Team';
          const sc = document.createElement('strong');
          sc.style.whiteSpace = 'nowrap';
          sc.textContent = inn.isStage1
            ? `${inn.displayScore} (${inn.oversText})`
            : `${inn.displayScore}/${inn.ownWickets} (${inn.oversText})`;
          row.append(tName, sc);
          scoreSummaryEl.appendChild(row);
        }
      }

      const foot = document.createElement('span');
      foot.className = 'finding-meta';
      foot.textContent = [m.grade, m.venue, isAct ? 'Hide scorecard' : 'Scorecard'].filter(Boolean).join(' · ');
      if (dateVidHit) {
        const vDot = document.createElement('span');
        vDot.className = 'coaching-video-dot';
        vDot.textContent = `Video (${dateVidHit.count})`;
        vDot.title = `Clips found on ${dateVidHit.dateKey}`;
        foot.appendChild(document.createTextNode(' '));
        foot.appendChild(vDot);
      }

      if (scoreSummaryEl) btn.append(top, opp, scoreSummaryEl, resLine, foot);
      else btn.append(top, opp, resLine, foot);
      btn.addEventListener('click', () => {
        ch.selectedMatchKey = isAct ? '' : mk;
        render();
      });
      strip.appendChild(btn);
    }

    card.appendChild(strip);

    if (selectedMatchObj) {
      card.appendChild(renderMatchScorecard(selectedMatchObj, detail));
    }

    return card;
  }

  function renderTeamSeasonStatsCard(activeTeam, detail, activeSeason, isLoading, playerNameSet) {
    const card = document.createElement('div');
    card.className = 'brief-expand-panel';

    const seasonLabel = activeSeason === 'all' ? 'All Seasons' : activeSeason;
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const title = document.createElement('strong');
    title.textContent = `Team Season Stats — ${seasonLabel}`;

    const right = document.createElement('div');
    right.className = 'btn-group';
    if (ch.showSeasonStats && detail?.playersStats?.length) {
      const sortSeg = document.createElement('div');
      sortSeg.className = 'segmented';
      for (const [val, lbl] of [['batting', 'Batting'], ['bowling', 'Bowling']]) {
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.className = `seg-btn${ch.statsView === val ? ' active' : ''}`;
        sb.textContent = lbl;
        sb.addEventListener('click', () => {
          ch.statsView = val;
          render();
        });
        sortSeg.appendChild(sb);
      }
      right.appendChild(sortSeg);
    }
    const togBtn = document.createElement('button');
    togBtn.type = 'button';
    togBtn.className = 'btn';
    togBtn.textContent = ch.showSeasonStats ? 'Hide' : 'Show';
    togBtn.addEventListener('click', () => {
      ch.showSeasonStats = !ch.showSeasonStats;
      render();
    });
    right.appendChild(togBtn);
    head.append(title, right);
    card.appendChild(head);

    if (!ch.showSeasonStats) return card;

    if (isLoading && !detail) {
      const ld = document.createElement('div');
      ld.className = 'kpi-sub';
      ld.textContent = `Calculating season leaderboard for ${activeTeam.name}...`;
      card.appendChild(ld);
      return card;
    }

    const stats = detail?.playersStats ? [...detail.playersStats] : [];
    const sum = detail?.teamSummary;
    if (!stats.length || !sum) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = `No season stats recorded for ${activeTeam.name} (${seasonLabel}).`;
      card.appendChild(emp);
      return card;
    }

    // 4-tile KPI Strip with subtle discipline accents
    const kpiStrip = document.createElement('div');
    kpiStrip.className = 'coaching-kpi-strip';

    const makeKpi = (lbl, val, sub, accentCls = '') => {
      const tile = document.createElement('div');
      tile.className = `coaching-kpi-tile${accentCls ? ` ${accentCls}` : ''}`;
      const l = document.createElement('span');
      l.className = 'section-label';
      l.textContent = lbl;
      const v = document.createElement('span');
      v.className = 'coaching-kpi-val';
      v.textContent = val;
      const s = document.createElement('span');
      s.className = 'kpi-sub';
      s.textContent = sub;
      tile.append(l, v, s);
      return tile;
    };

    const recBits = [];
    if (sum.wins) recBits.push(`${sum.wins}W`);
    if (sum.losses) recBits.push(`${sum.losses}L`);
    if (sum.draws) recBits.push(`${sum.draws}D`);
    if (sum.ties) recBits.push(`${sum.ties}T`);

    const leadersSub = [
      sum.topBat ? `Bat: ${sum.topBat.name} (${sum.topBat.runs})` : 'Bat: —',
      sum.topBowl ? `Bowl: ${sum.topBowl.name} (${sum.topBowl.wickets}w)` : 'Bowl: —'
    ].join(' · ');

    kpiStrip.append(
      makeKpi('Matches', String(sum.matchesCount), recBits.length ? recBits.join(' · ') : `${stats.length} squad players`, 'kpi-sky'),
      makeKpi('Team Runs', String(sum.totalRuns), `${sum.totalFours} fours · ${sum.totalSixes} sixes`, 'kpi-emerald'),
      makeKpi('Team Wickets', String(sum.totalWickets), `${sum.totalOversText} overs · ${sum.totalFielding} fielding`, 'kpi-amber'),
      makeKpi('Season Leaders', sum.topBat ? `${sum.topBat.runs}r / ${sum.topBowl ? `${sum.topBowl.wickets}w` : '0w'}` : '—', leadersSub, 'kpi-violet')
    );
    card.appendChild(kpiStrip);

    // Filter & sort for dedicated Batting / Bowling view
    const isBowlingView = ch.statsView === 'bowling';

    // Stacked Team Dismissal / Wicket-Mode Breakdown Bar
    const breakdownMap = new Map();
    for (const p of stats) {
      const list = isBowlingView ? (p.wicketModes || []) : (p.dismissals || []);
      for (const item of list) {
        const cnt = Number(item.count || 0);
        if (cnt > 0) breakdownMap.set(item.type, (breakdownMap.get(item.type) || 0) + cnt);
      }
    }
    const breakdownEntries = Array.from(breakdownMap.entries()).sort((a, b) => b[1] - a[1]);
    const breakdownTotal = breakdownEntries.reduce((acc, x) => acc + x[1], 0);
    if (breakdownTotal > 0) {
      const stackedBox = document.createElement('div');
      stackedBox.className = 'coaching-stacked-box';
      const sHead = document.createElement('div');
      sHead.className = 'expand-top-row';
      const sLbl = document.createElement('span');
      sLbl.className = 'section-label';
      sLbl.textContent = isBowlingView
        ? `Team Wicket Modes (${breakdownTotal})`
        : `Team Dismissal Breakdown (${breakdownTotal})`;
      sHead.appendChild(sLbl);
      stackedBox.appendChild(sHead);

      const sBar = document.createElement('div');
      sBar.className = 'coaching-stacked-bar';
      const sLeg = document.createElement('div');
      sLeg.className = 'coaching-stacked-legend';
      breakdownEntries.slice(0, 6).forEach(([type, count], idx) => {
        const pct = Math.round((count / breakdownTotal) * 100);
        const seg = document.createElement('div');
        seg.className = `coaching-stacked-seg seg-${idx}`;
        seg.style.flex = String(count);
        seg.title = `${type}: ${count} (${pct}%)`;
        sBar.appendChild(seg);

        const legItem = document.createElement('span');
        legItem.className = 'coaching-legend-item';
        const dot = document.createElement('span');
        dot.className = `coaching-legend-dot seg-${idx}`;
        legItem.append(dot, document.createTextNode(`${type} ${count} (${pct}%)`));
        sLeg.appendChild(legItem);
      });
      stackedBox.append(sBar, sLeg);
      card.appendChild(stackedBox);
    }

    let rowsToShow = stats;
    if (isBowlingView) {
      const bowlers = stats.filter((p) => p.inningsBowled > 0 || p.ballsBowled > 0 || p.wickets > 0);
      rowsToShow = bowlers.length ? bowlers : stats;
      rowsToShow.sort((a, b) => (
        (b.wickets - a.wickets)
        || ((a.economy ?? 999) - (b.economy ?? 999))
        || ((a.bowlAvg ?? 999) - (b.bowlAvg ?? 999))
        || a.name.localeCompare(b.name)
      ));
    } else {
      const batters = stats.filter((p) => p.inningsBatted > 0);
      rowsToShow = batters.length ? batters : stats;
      rowsToShow.sort((a, b) => (
        (b.runs - a.runs)
        || ((b.batAvg ?? -1) - (a.batAvg ?? -1))
        || ((b.strikeRate ?? -1) - (a.strikeRate ?? -1))
        || a.name.localeCompare(b.name)
      ));
    }

    const wrap = document.createElement('div');
    wrap.className = 'coaching-stats-wrap';
    const tbl = document.createElement('table');
    tbl.className = 'coaching-stats-table';
    tbl.innerHTML = isBowlingView
      ? '<thead><tr><th>#</th><th>Player</th><th class="num">Mat</th><th class="num">Inn</th><th class="num">Overs</th><th class="num">M</th><th class="num">Runs</th><th class="num">Wkts</th><th class="num">Avg</th><th class="num">Econ</th><th class="num">Best</th><th></th></tr></thead>'
      : '<thead><tr><th>#</th><th>Player</th><th class="num">Mat</th><th class="num">Inn</th><th class="num">NO</th><th class="num">Runs</th><th class="num">Avg</th><th class="num">SR</th><th class="num">HS</th><th class="num">4s</th><th class="num">6s</th><th></th></tr></thead>';
    const tbody = document.createElement('tbody');

    const maxRuns = Math.max(1, ...rowsToShow.map((p) => Number(p.runs || 0)));
    const maxWickets = Math.max(1, ...rowsToShow.map((p) => Number(p.wickets || 0)));

    rowsToShow.forEach((p, idx) => {
      const isSel = ch.selectedStatsPlayer && ch.selectedStatsPlayer.toLowerCase() === p.name.toLowerCase();
      const hasClips = playerNameSet.has(p.name.toLowerCase());
      const tr = document.createElement('tr');
      tr.className = `clickable-row${isSel ? ' selected' : ''}`;
      tr.title = `Click to inspect ${p.name}'s full season stats & match log`;
      tr.addEventListener('click', () => focusPlayerStats(p.name, true));

      const cells = isBowlingView
        ? [
          { cls: 'num', text: String(idx + 1) },
          { cls: '', text: p.name },
          { cls: 'num', text: String(p.matchesCount) },
          { cls: 'num', text: String(p.inningsBowled) },
          { cls: 'num', text: p.inningsBowled > 0 || p.ballsBowled > 0 ? p.oversText : '—' },
          { cls: 'num', text: String(p.maidens) },
          { cls: 'num', text: String(p.runsConceded) },
          { cls: 'num', text: String(p.wickets) },
          { cls: 'num', text: p.bowlAvg != null ? p.bowlAvg.toFixed(1) : '—' },
          { cls: 'num', text: p.economy != null ? p.economy.toFixed(2) : '—' },
          { cls: 'num', text: p.bestFigures }
        ]
        : [
          { cls: 'num', text: String(idx + 1) },
          { cls: '', text: p.name },
          { cls: 'num', text: String(p.matchesCount) },
          { cls: 'num', text: String(p.inningsBatted) },
          { cls: 'num', text: String(p.notOuts) },
          { cls: 'num', text: String(p.runs) },
          { cls: 'num', text: p.batAvg != null ? p.batAvg.toFixed(1) : (p.inningsBatted > 0 && p.notOuts === p.inningsBatted ? `${p.runs}*` : '—') },
          { cls: 'num', text: p.strikeRate != null ? p.strikeRate.toFixed(1) : '—' },
          { cls: 'num', text: p.highScore != null ? `${p.highScore}${p.highScoreNotOut ? '*' : ''}` : '—' },
          { cls: 'num', text: String(p.fours) },
          { cls: 'num', text: String(p.sixes) }
        ];
      cells.forEach((c, ci) => {
        const td = document.createElement('td');
        if (c.cls) td.className = c.cls;
        if (ci === 1) {
          const strong = document.createElement('strong');
          strong.textContent = c.text;
          td.appendChild(strong);
          if (isBowlingView && p.bowlingType) {
            const bt = document.createElement('span');
            bt.className = 'kpi-sub';
            bt.style.marginLeft = '6px';
            bt.textContent = p.bowlingType;
            td.appendChild(bt);
          }
        } else if ((!isBowlingView && ci === 5) || (isBowlingView && ci === 7)) {
          const val = Number(isBowlingView ? p.wickets : p.runs) || 0;
          const pct = Math.max(0, Math.min(100, Math.round((val / (isBowlingView ? maxWickets : maxRuns)) * 100)));
          const barCell = document.createElement('div');
          barCell.className = 'coaching-bar-cell';
          if (val > 0) {
            const fill = document.createElement('span');
            fill.className = `coaching-bar-fill ${isBowlingView ? 'bowl' : 'bat'}`;
            fill.style.width = `${pct}%`;
            barCell.appendChild(fill);
          }
          const txt = document.createElement('span');
          txt.className = 'coaching-bar-val';
          txt.textContent = c.text;
          barCell.appendChild(txt);
          td.appendChild(barCell);
        } else {
          td.textContent = c.text;
        }
        tr.appendChild(td);
      });

      const tdAct = document.createElement('td');
      if (hasClips) {
        const sBtn = document.createElement('button');
        sBtn.type = 'button';
        sBtn.className = 'link-btn';
        sBtn.textContent = 'Studio →';
        sBtn.title = `Open ${p.name} in Player Portal Studio`;
        sBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onJumpToPlayer?.(p.name);
        });
        tdAct.appendChild(sBtn);
      }
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    card.appendChild(wrap);
    return card;
  }

  async function mutateTeamPlayerPlan(team, playerName, mutateFn, toastMsg = '') {
    if (!team || !playerName) return false;
    const cleanName = String(playerName).trim();
    const pKey = cleanName.toLowerCase();
    const nextPlans = normalizePlayerPlans(team.playerPlans);
    const cur = getTeamPlayerPlan(team, cleanName);
    const copy = {
      name: cur.name || cleanName,
      battingRole: cur.battingRole || '',
      bowlingRole: cur.bowlingRole || '',
      focusAreas: [...cur.focusAreas],
      drills: [...cur.drills],
      notes: [...cur.notes]
    };
    mutateFn(copy);
    nextPlans[pKey] = copy;
    try {
      const saved = await saveTeamPlayerPlans(team, nextPlans);
      upsertTeamLocal(saved);
      if (toastMsg) onToast?.(toastMsg);
      render();
      return true;
    } catch (err) {
      onToast?.(`Save failed: ${err?.message || 'Unknown error'}`);
      return false;
    }
  }

  function formatVoiceDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function renderTeamMembersDropdown(activeTeam, activeDetail, displayRoster, isDetailLoading, playerNameSet) {
    const card = document.createElement('div');
    card.className = 'brief-expand-panel team-roster-dropdown';

    const statsByLower = new Map();
    for (const s of (activeDetail?.playersStats || [])) {
      if (s?.name) statsByLower.set(s.name.toLowerCase(), s);
    }

    // Union of roster + any player with saved team plans so nobody's notes/drills ever hide
    const seen = new Set();
    const rosterList = [];
    const addName = (nm) => {
      const clean = String(nm || '').trim();
      const low = clean.toLowerCase();
      if (!clean || seen.has(low)) return;
      seen.add(low);
      rosterList.push(clean);
    };
    for (const nm of (displayRoster || [])) addName(nm);
    for (const plan of Object.values(activeTeam.playerPlans || {})) {
      if (plan?.name) addName(plan.name);
    }
    rosterList.sort((a, b) => a.localeCompare(b));

    let totalDrills = 0;
    let totalFocus = 0;
    let totalNotes = 0;
    for (const pName of rosterList) {
      const pl = getTeamPlayerPlan(activeTeam, pName);
      totalDrills += pl.drills.filter((d) => d.status !== 'done').length;
      totalFocus += pl.focusAreas.length;
      totalNotes += pl.notes.length;
    }

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const title = document.createElement('strong');
    title.textContent = 'Team';
    const cntPill = document.createElement('span');
    cntPill.className = 'pill';
    cntPill.textContent = `${rosterList.length} player${rosterList.length === 1 ? '' : 's'}`;
    titleWrap.append(title, cntPill);
    if (totalDrills > 0) {
      const dp = document.createElement('span');
      dp.className = 'pill pill-batting';
      dp.textContent = `${totalDrills} drill${totalDrills === 1 ? '' : 's'}`;
      titleWrap.appendChild(dp);
    }
    if (totalFocus > 0) {
      const fp = document.createElement('span');
      fp.className = 'pill pill-accent';
      fp.textContent = `${totalFocus} focus`;
      titleWrap.appendChild(fp);
    }
    if (totalNotes > 0) {
      const np = document.createElement('span');
      np.className = 'pill pill-bowling';
      np.textContent = `${totalNotes} note${totalNotes === 1 ? '' : 's'}`;
      titleWrap.appendChild(np);
    }

    const hActs = document.createElement('div');
    hActs.className = 'btn-group';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn';
    toggleBtn.textContent = ch.showTeamRoster ? 'Hide' : 'Show';
    toggleBtn.addEventListener('click', () => {
      ch.showTeamRoster = !ch.showTeamRoster;
      render();
    });
    hActs.appendChild(toggleBtn);
    head.append(titleWrap, hActs);
    card.appendChild(head);

    if (!ch.showTeamRoster) return card;

    if (!rosterList.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.textContent = (activeTeam.rosterLoading || isDetailLoading)
        ? `Loading ${activeTeam.name} squad roster from PlayCricket...`
        : 'No players linked to this team yet — click Edit Team to add players.';
      card.appendChild(emp);
      return card;
    }

    // Filter toolbar
    const filterBar = document.createElement('div');
    filterBar.className = 'team-roster-toolbar';
    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'ctrl-input';
    searchIn.placeholder = 'Filter team members...';
    searchIn.value = ch.teamRosterSearch;
    searchIn.addEventListener('input', () => {
      ch.teamRosterSearch = searchIn.value;
      render();
    });

    const fSeg = document.createElement('div');
    fSeg.className = 'segmented';
    for (const [val, lbl] of [['all', 'All'], ['active', 'With Drills / Notes']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${ch.teamRosterFilter === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        ch.teamRosterFilter = val;
        render();
      });
      fSeg.appendChild(b);
    }

    const expAllBtn = document.createElement('button');
    expAllBtn.type = 'button';
    expAllBtn.className = 'btn';
    const anyExpanded = rosterList.some((nm) => ch.expandedTeamPlayers.has(nm.toLowerCase()));
    expAllBtn.textContent = anyExpanded ? 'Collapse All' : 'Expand All';
    expAllBtn.addEventListener('click', () => {
      if (anyExpanded) ch.expandedTeamPlayers.clear();
      else rosterList.forEach((nm) => ch.expandedTeamPlayers.add(nm.toLowerCase()));
      render();
    });

    filterBar.append(searchIn, fSeg, expAllBtn);
    card.appendChild(filterBar);

    const subHint = document.createElement('div');
    subHint.className = 'kpi-sub';
    subHint.textContent = 'Coach Portal team drills, focus areas & notes are stored per team and stay separate from Player Portal training plans.';
    card.appendChild(subHint);

    const q = ch.teamRosterSearch.trim().toLowerCase();
    const visiblePlayers = rosterList.filter((pName) => {
      if (q && !pName.toLowerCase().includes(q)) return false;
      if (ch.teamRosterFilter === 'active') {
        const pl = getTeamPlayerPlan(activeTeam, pName);
        if (!pl.drills.length && !pl.focusAreas.length && !pl.notes.length) return false;
      }
      return true;
    });

    if (!visiblePlayers.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = ch.teamRosterFilter === 'active'
        ? 'No team members have assigned drills, focus areas, or notes yet.'
        : 'No team members match your filter.';
      card.appendChild(emp);
      return card;
    }

    const allLibraryDrills = [
      ...(ch.customDrills || []).map((d) => ({ ...d, isCustom: true })),
      ...COACH_TRAINING_LIBRARY
    ];

    const listWrap = document.createElement('div');
    listWrap.className = 'team-member-list';

    for (const pName of visiblePlayers) {
      const pKey = pName.toLowerCase();
      const isExpanded = ch.expandedTeamPlayers.has(pKey);
      const pStats = statsByLower.get(pKey) || null;
      const plan = getTeamPlayerPlan(activeTeam, pName);
      const hasClips = playerNameSet.has(pKey);

      const mCard = document.createElement('div');
      mCard.className = `team-member-card${isExpanded ? ' expanded' : ''}`;

      // Accordion Header
      const mHead = document.createElement('div');
      mHead.className = 'team-member-head';

      const toggleArea = document.createElement('button');
      toggleArea.type = 'button';
      toggleArea.className = 'team-member-toggle';
      toggleArea.setAttribute('aria-expanded', String(isExpanded));

      const chev = document.createElement('span');
      chev.className = 'drill-card-chev';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = isExpanded ? '▾' : '▸';

      const nameEl = document.createElement('span');
      nameEl.className = 'team-member-name';
      nameEl.textContent = pName;

      const pillsWrap = document.createElement('span');
      pillsWrap.className = 'team-member-pills';

      if (pStats) {
        if (pStats.inningsBatted > 0 || pStats.runs > 0) {
          const batP = document.createElement('span');
          batP.className = 'pill';
          const avgTxt = pStats.batAvg != null ? ` · Avg ${pStats.batAvg.toFixed(1)}` : '';
          batP.textContent = `${pStats.runs}r${avgTxt}`;
          pillsWrap.appendChild(batP);
        }
        if (pStats.inningsBowled > 0 || pStats.ballsBowled > 0 || pStats.wickets > 0) {
          const bowlP = document.createElement('span');
          bowlP.className = 'pill';
          const econTxt = pStats.economy != null ? ` · Ec ${pStats.economy.toFixed(1)}` : '';
          bowlP.textContent = `${pStats.wickets}w${econTxt}`;
          pillsWrap.appendChild(bowlP);
        }
      }

      const activeDrillsCnt = plan.drills.filter((d) => d.status !== 'done').length;
      if (activeDrillsCnt > 0) {
        const dp = document.createElement('span');
        dp.className = 'pill pill-batting';
        dp.textContent = `${activeDrillsCnt} drill${activeDrillsCnt === 1 ? '' : 's'}`;
        pillsWrap.appendChild(dp);
      }
      if (plan.focusAreas.length > 0) {
        const fp = document.createElement('span');
        fp.className = 'pill pill-accent';
        fp.textContent = `${plan.focusAreas.length} focus`;
        pillsWrap.appendChild(fp);
      }
      if (plan.notes.length > 0) {
        const voiceCnt = plan.notes.filter((n) => n.kind === 'voice').length;
        const np = document.createElement('span');
        np.className = 'pill pill-bowling';
        np.textContent = voiceCnt > 0
          ? `${plan.notes.length} note${plan.notes.length === 1 ? '' : 's'} (${voiceCnt} voice)`
          : `${plan.notes.length} note${plan.notes.length === 1 ? '' : 's'}`;
        pillsWrap.appendChild(np);
      }

      const curRoleKey = plan.battingRole || '';
      const roleMeta = curRoleKey ? BATTING_ORDER_ROLES[curRoleKey] : null;
      const rolePill = document.createElement('button');
      rolePill.type = 'button';
      rolePill.className = `rot-role-tag ${curRoleKey ? `role-${curRoleKey}` : ''}`;
      if (!curRoleKey) {
        rolePill.style.background = 'rgba(148, 163, 184, 0.16)';
        rolePill.style.color = 'var(--muted)';
      }
      rolePill.textContent = roleMeta ? roleMeta.label : 'Bat?';
      rolePill.title = roleMeta
        ? `Central batting position: ${roleMeta.fullLabel} — click to cycle Top -> Mid -> Low`
        : 'Set central batting position (Top / Mid / Low)';
      rolePill.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextRole = roleMeta ? roleMeta.next : 'top';
        mutateTeamPlayerPlan(
          activeTeam,
          pName,
          (copy) => { copy.battingRole = nextRole; },
          `${pName} set to ${BATTING_ORDER_ROLES[nextRole].fullLabel}`
        );
      });

      const curBowlKey = plan.bowlingRole || '';
      const bowlMeta = curBowlKey ? BOWLING_ROLES[curBowlKey] : null;
      const bowlRolePill = document.createElement('button');
      bowlRolePill.type = 'button';
      bowlRolePill.className = `rot-role-tag ${curBowlKey ? `bowl-${curBowlKey}` : ''}`;
      if (!curBowlKey) {
        bowlRolePill.style.background = 'rgba(148, 163, 184, 0.16)';
        bowlRolePill.style.color = 'var(--muted)';
      }
      bowlRolePill.textContent = bowlMeta ? bowlMeta.label : 'Bowl?';
      bowlRolePill.title = bowlMeta
        ? `Central bowling role: ${bowlMeta.fullLabel} — click to cycle Opener -> Change -> Pace -> Spin -> WK -> Field`
        : 'Set central bowling role (Opener / Change / Pace / Spin / WK / Field)';
      bowlRolePill.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextBowl = bowlMeta ? bowlMeta.next : 'opener';
        mutateTeamPlayerPlan(
          activeTeam,
          pName,
          (copy) => { copy.bowlingRole = nextBowl; },
          `${pName} set to ${BOWLING_ROLES[nextBowl].fullLabel}`
        );
      });

      toggleArea.append(chev, nameEl, pillsWrap);
      toggleArea.addEventListener('click', () => {
        if (ch.expandedTeamPlayers.has(pKey)) ch.expandedTeamPlayers.delete(pKey);
        else ch.expandedTeamPlayers.add(pKey);
        render();
      });

      const roleControls = document.createElement('div');
      roleControls.className = 'team-member-role-pills';
      roleControls.append(rolePill, bowlRolePill);

      const portalBtn = document.createElement('button');
      portalBtn.type = 'button';
      portalBtn.className = hasClips ? 'btn btn-sm btn-primary' : 'btn btn-sm';
      portalBtn.textContent = 'Player Portal →';
      portalBtn.title = hasClips
        ? `Open ${pName} in Player Portal`
        : `No Studio clips found for ${pName} yet`;
      if (!hasClips) portalBtn.style.opacity = '0.6';
      portalBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onJumpToPlayer?.(pName);
      });

      mHead.append(toggleArea, roleControls, portalBtn);
      mCard.appendChild(mHead);

      if (isExpanded) {
        const body = document.createElement('div');
        body.className = 'team-member-body';

        // 0. Central Batting & Bowling Role Pickers
        const rolesBar = document.createElement('div');
        rolesBar.className = 'team-member-roles-bar';

        const batGroup = document.createElement('div');
        batGroup.className = 'team-member-role-group';
        const batLbl = document.createElement('span');
        batLbl.className = 'kpi-sub';
        batLbl.textContent = 'Batting:';
        batGroup.appendChild(batLbl);
        for (const rKey of ['top', 'middle', 'lower']) {
          const rm = BATTING_ORDER_ROLES[rKey];
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `rot-role-tag ${curRoleKey === rKey ? `role-${rKey}` : 'role-unselected'}`;
          b.textContent = rm.label;
          b.title = `Set ${pName} batting order to ${rm.fullLabel}`;
          b.addEventListener('click', () => {
            mutateTeamPlayerPlan(
              activeTeam,
              pName,
              (copy) => { copy.battingRole = rKey; },
              `${pName} set to ${rm.fullLabel}`
            );
          });
          batGroup.appendChild(b);
        }

        const bowlGroup = document.createElement('div');
        bowlGroup.className = 'team-member-role-group';
        const bowlLbl = document.createElement('span');
        bowlLbl.className = 'kpi-sub';
        bowlLbl.textContent = 'Bowling:';
        bowlGroup.appendChild(bowlLbl);
        for (const bKey of ['opener', 'change', 'pace', 'spin', 'wk', 'field']) {
          const bm = BOWLING_ROLES[bKey];
          const b = document.createElement('button');
          b.type = 'button';
          b.className = `rot-role-tag ${curBowlKey === bKey ? `bowl-${bKey}` : 'role-unselected'}`;
          b.textContent = bm.label;
          b.title = `Set ${pName} bowling role to ${bm.fullLabel}`;
          b.addEventListener('click', () => {
            mutateTeamPlayerPlan(
              activeTeam,
              pName,
              (copy) => { copy.bowlingRole = bKey; },
              `${pName} set to ${bm.fullLabel}`
            );
          });
          bowlGroup.appendChild(b);
        }

        rolesBar.append(batGroup, bowlGroup);
        body.appendChild(rolesBar);

        // 1. Relevant Stats Bar
        const statsRow = document.createElement('div');
        statsRow.className = 'team-member-stats-row';
        if (pStats) {
          const statBits = [
            `Matches: ${pStats.matchesCount}`,
            pStats.inningsBatted > 0 ? `Bat: ${pStats.runs} runs (${pStats.inningsBatted} inn, Avg ${pStats.batAvg != null ? pStats.batAvg.toFixed(1) : '—'}, SR ${pStats.strikeRate != null ? pStats.strikeRate.toFixed(0) : '—'}, HS ${pStats.highScore != null ? `${pStats.highScore}${pStats.highScoreNotOut ? '*' : ''}` : '—'})` : '',
            (pStats.inningsBowled > 0 || pStats.ballsBowled > 0) ? `Bowl: ${pStats.wickets} wkts (${pStats.oversText} ov, Econ ${pStats.economy != null ? pStats.economy.toFixed(2) : '—'}, Best ${pStats.bestFigures})` : ''
          ].filter(Boolean);
          for (const txt of statBits) {
            const sp = document.createElement('span');
            sp.className = 'pill';
            sp.textContent = txt;
            statsRow.appendChild(sp);
          }
          const logBtn = document.createElement('button');
          logBtn.type = 'button';
          logBtn.className = 'link-btn';
          logBtn.textContent = 'Full Match Log →';
          logBtn.addEventListener('click', () => focusPlayerStats(pName, false));
          statsRow.appendChild(logBtn);
        } else {
          const sp = document.createElement('span');
          sp.className = 'kpi-sub';
          sp.textContent = 'No season match stats recorded for this selection yet.';
          statsRow.appendChild(sp);
        }
        body.appendChild(statsRow);

        const sectionsGrid = document.createElement('div');
        sectionsGrid.className = 'team-member-sections';

        // 2. Focus Areas Section
        const focusSec = document.createElement('div');
        focusSec.className = 'team-member-section';
        const focusHdr = document.createElement('div');
        focusHdr.className = 'team-member-sec-title';
        focusHdr.textContent = `Focus Areas (${plan.focusAreas.length})`;
        focusSec.appendChild(focusHdr);

        if (plan.focusAreas.length) {
          const fList = document.createElement('div');
          fList.className = 'team-member-item-list';
          for (const f of plan.focusAreas) {
            const row = document.createElement('div');
            row.className = 'team-member-item';
            const left = document.createElement('div');
            left.className = 'team-member-item-main';
            if (f.category) {
              const cp = document.createElement('span');
              const cm = TTP_CATEGORY_META[f.category] || { label: f.category, cls: 'pill' };
              cp.className = `pill ${cm.cls}`;
              cp.textContent = cm.label;
              left.appendChild(cp);
            }
            const tx = document.createElement('span');
            tx.textContent = f.text || '';
            left.appendChild(tx);

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-sm btn-danger-soft';
            del.textContent = '×';
            del.title = 'Remove focus area';
            del.addEventListener('click', () => {
              mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
                pl.focusAreas = pl.focusAreas.filter((x) => x.id !== f.id);
              }, 'Focus area removed');
            });
            row.append(left, del);
            fList.appendChild(row);
          }
          focusSec.appendChild(fList);
        } else {
          const emp = document.createElement('div');
          emp.className = 'kpi-sub';
          emp.textContent = 'No focus areas yet.';
          focusSec.appendChild(emp);
        }

        const focusForm = document.createElement('div');
        focusForm.className = 'team-member-inline-form';
        const fCatSel = document.createElement('select');
        fCatSel.className = 'ctrl-select';
        for (const [val, lbl] of [['batting', 'Batting'], ['bowling', 'Bowling'], ['fielding', 'Fielding'], ['match', 'Game Sense'], ['fitness', 'Fitness']]) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = lbl;
          fCatSel.appendChild(o);
        }
        const fIn = document.createElement('input');
        fIn.type = 'text';
        fIn.className = 'ctrl-input';
        fIn.placeholder = `Add focus area for ${pName.split(' ')[0]}...`;
        const fAddBtn = document.createElement('button');
        fAddBtn.type = 'button';
        fAddBtn.className = 'btn btn-sm btn-primary';
        fAddBtn.textContent = '+ Add';
        const submitFocus = () => {
          const txt = fIn.value.trim();
          if (!txt) return;
          mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
            pl.focusAreas.unshift({
              id: `fa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              category: fCatSel.value,
              text: txt,
              createdAt: new Date().toISOString()
            });
          }, `Added focus area for ${pName}`);
        };
        fAddBtn.addEventListener('click', submitFocus);
        fIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitFocus(); } });
        focusForm.append(fCatSel, fIn, fAddBtn);
        focusSec.appendChild(focusForm);

        // 3. Assigned Team Drills Section (separate from Player Portal)
        const drillSec = document.createElement('div');
        drillSec.className = 'team-member-section';
        const drillHdr = document.createElement('div');
        drillHdr.className = 'team-member-sec-title';
        drillHdr.textContent = `Team Drills (${plan.drills.length})`;
        drillSec.appendChild(drillHdr);

        if (plan.drills.length) {
          const dList = document.createElement('div');
          dList.className = 'team-member-item-list';
          for (const dr of plan.drills) {
            const isDone = dr.status === 'done';
            const row = document.createElement('div');
            row.className = `team-member-item${isDone ? ' is-done' : ''}`;
            const left = document.createElement('div');
            left.className = 'team-member-item-main';
            const cm = TTP_CATEGORY_META[dr.category] || { label: dr.category || 'Drill', cls: 'pill' };
            const cp = document.createElement('span');
            cp.className = `pill ${cm.cls}`;
            cp.textContent = cm.label;
            const titleBox = document.createElement('div');
            const st = document.createElement('strong');
            st.textContent = dr.title || 'Drill';
            titleBox.appendChild(st);
            if (dr.cues || dr.note) {
              const sub = document.createElement('div');
              sub.className = 'kpi-sub';
              sub.textContent = dr.note ? `${dr.note}${dr.cues ? ` · ${dr.cues}` : ''}` : dr.cues;
              titleBox.appendChild(sub);
            }
            left.append(cp, titleBox);

            const acts = document.createElement('div');
            acts.className = 'btn-group';
            const doneBtn = document.createElement('button');
            doneBtn.type = 'button';
            doneBtn.className = `btn btn-sm${isDone ? ' btn-primary' : ''}`;
            doneBtn.textContent = isDone ? 'Done' : 'Mark Done';
            doneBtn.addEventListener('click', () => {
              mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
                const hit = pl.drills.find((x) => x.id === dr.id);
                if (hit) hit.status = hit.status === 'done' ? 'active' : 'done';
              });
            });
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-sm btn-danger-soft';
            del.textContent = '×';
            del.title = 'Remove team drill';
            del.addEventListener('click', () => {
              mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
                pl.drills = pl.drills.filter((x) => x.id !== dr.id);
              }, 'Team drill removed');
            });
            acts.append(doneBtn, del);
            row.append(left, acts);
            dList.appendChild(row);
          }
          drillSec.appendChild(dList);
        } else {
          const emp = document.createElement('div');
          emp.className = 'kpi-sub';
          emp.textContent = 'No team drills assigned yet.';
          drillSec.appendChild(emp);
        }

        const drillForm = document.createElement('div');
        drillForm.className = 'team-member-inline-form';
        const dSel = document.createElement('select');
        dSel.className = 'ctrl-select';
        const customOpt = document.createElement('option');
        customOpt.value = '__custom__';
        customOpt.textContent = 'Custom drill (type below)...';
        dSel.appendChild(customOpt);
        for (const [catKey, catMeta] of Object.entries(TTP_CATEGORY_META)) {
          const groupDrills = allLibraryDrills.filter((d) => d.category === catKey);
          if (!groupDrills.length) continue;
          const og = document.createElement('optgroup');
          og.label = catMeta.label;
          for (const libD of groupDrills) {
            const o = document.createElement('option');
            o.value = libD.id || libD.title;
            o.textContent = `${libD.title} (${formatDrillAgeBadge(libD.levels)})`;
            og.appendChild(o);
          }
          dSel.appendChild(og);
        }
        const dNoteIn = document.createElement('input');
        dNoteIn.type = 'text';
        dNoteIn.className = 'ctrl-input';
        dNoteIn.placeholder = 'Custom drill name or coaching note...';
        const dAddBtn = document.createElement('button');
        dAddBtn.type = 'button';
        dAddBtn.className = 'btn btn-sm btn-primary';
        dAddBtn.textContent = '+ Assign Drill';
        const submitDrill = () => {
          const val = dSel.value;
          const noteTxt = dNoteIn.value.trim();
          if (val === '__custom__') {
            if (!noteTxt) {
              onToast?.('Select a library drill or type a custom drill name.');
              dNoteIn.focus();
              return;
            }
            mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
              pl.drills.unshift({
                id: `td_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                drillId: '',
                title: noteTxt,
                category: 'batting',
                durationMin: 15,
                cues: '',
                note: '',
                status: 'active',
                assignedAt: new Date().toISOString()
              });
            }, `Assigned "${noteTxt}" to ${pName}`);
            return;
          }
          const libD = allLibraryDrills.find((x) => (x.id || x.title) === val);
          if (!libD) return;
          mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
            pl.drills.unshift({
              id: `td_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              drillId: libD.id || '',
              title: libD.title,
              category: libD.category || 'batting',
              durationMin: Number(libD.durationMin) || 15,
              cues: libD.cues || libD.cue || '',
              note: noteTxt,
              status: 'active',
              assignedAt: new Date().toISOString()
            });
          }, `Assigned "${libD.title}" to ${pName}`);
        };
        dAddBtn.addEventListener('click', submitDrill);
        dNoteIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitDrill(); } });
        drillForm.append(dSel, dNoteIn, dAddBtn);
        drillSec.appendChild(drillForm);

        // 4. Notes & Voice Memos Section (Coach Portal + Field Mode)
        const notesSec = document.createElement('div');
        notesSec.className = 'team-member-section team-member-section-full';
        const notesHdr = document.createElement('div');
        notesHdr.className = 'team-member-sec-title';
        notesHdr.textContent = `Notes & Voice Memos (${plan.notes.length})`;
        notesSec.appendChild(notesHdr);

        if (plan.notes.length) {
          const nList = document.createElement('div');
          nList.className = 'team-member-item-list';
          for (const note of plan.notes) {
            const isVoice = note.kind === 'voice';
            const row = document.createElement('div');
            row.className = 'team-member-item';
            const left = document.createElement('div');
            left.className = 'team-member-item-main';
            left.style.flexDirection = 'column';
            left.style.alignItems = 'flex-start';

            const metaRow = document.createElement('div');
            metaRow.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
            const kindPill = document.createElement('span');
            kindPill.className = `pill ${isVoice ? 'pill-bowling' : 'pill-accent'}`;
            kindPill.textContent = isVoice
              ? `Voice ${note.durationSec ? `· ${formatVoiceDuration(note.durationSec)}` : ''}`.trim()
              : (note.author || 'Note');
            metaRow.appendChild(kindPill);
            if (note.dateKey) {
              const dt = document.createElement('span');
              dt.className = 'finding-meta';
              dt.textContent = note.dateKey;
              metaRow.appendChild(dt);
            }
            if (Array.isArray(note.tags)) {
              for (const tg of note.tags) {
                const tp = document.createElement('span');
                tp.className = 'pill';
                tp.textContent = tg;
                metaRow.appendChild(tp);
              }
            }
            left.appendChild(metaRow);

            if (isVoice) {
              if (note.title) {
                const vt = document.createElement('strong');
                vt.textContent = note.title;
                left.appendChild(vt);
              }
              if (note.text) {
                const vc = document.createElement('div');
                vc.className = 'kpi-sub';
                vc.textContent = note.text;
                left.appendChild(vc);
              }
              const playerSlot = document.createElement('div');
              playerSlot.style.marginTop = '4px';
              const playBtn = document.createElement('button');
              playBtn.type = 'button';
              playBtn.className = 'btn btn-sm';
              playBtn.textContent = 'Play Voice Note';
              playBtn.addEventListener('click', async () => {
                playBtn.disabled = true;
                playBtn.textContent = 'Loading audio...';
                try {
                  const resolved = await resolveRecordingPlaybackUrl(note);
                  const url = resolved?.url || note.url || '';
                  if (!url) throw new Error('Audio file unavailable');
                  const audio = document.createElement('audio');
                  audio.controls = true;
                  audio.autoplay = true;
                  audio.src = url;
                  audio.style.maxWidth = '100%';
                  playerSlot.innerHTML = '';
                  playerSlot.appendChild(audio);
                } catch (err) {
                  playBtn.disabled = false;
                  playBtn.textContent = 'Play Voice Note';
                  onToast?.(err?.message || 'Could not load voice note audio');
                }
              });
              playerSlot.appendChild(playBtn);
              left.appendChild(playerSlot);
            } else {
              const tx = document.createElement('div');
              tx.textContent = note.text || '';
              left.appendChild(tx);
            }

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-sm btn-danger-soft';
            del.textContent = '×';
            del.title = 'Delete note';
            del.addEventListener('click', () => {
              mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
                pl.notes = pl.notes.filter((x) => x.id !== note.id);
              }, 'Note deleted');
            });
            row.append(left, del);
            nList.appendChild(row);
          }
          notesSec.appendChild(nList);
        } else {
          const emp = document.createElement('div');
          emp.className = 'kpi-sub';
          emp.textContent = 'No notes yet — add one below or record a voice/text note in Field Mode.';
          notesSec.appendChild(emp);
        }

        const noteForm = document.createElement('div');
        noteForm.className = 'team-member-inline-form';
        const nIn = document.createElement('input');
        nIn.type = 'text';
        nIn.className = 'ctrl-input';
        nIn.placeholder = `Add a coach note for ${pName.split(' ')[0]}...`;
        const nAddBtn = document.createElement('button');
        nAddBtn.type = 'button';
        nAddBtn.className = 'btn btn-sm btn-primary';
        nAddBtn.textContent = '+ Add Note';
        const submitNote = () => {
          const txt = nIn.value.trim();
          if (!txt) return;
          mutateTeamPlayerPlan(activeTeam, pName, (pl) => {
            pl.notes.unshift({
              id: `tn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              kind: 'text',
              text: txt,
              tags: [],
              dateKey: getTodayISO(),
              author: 'Coach',
              createdAt: new Date().toISOString()
            });
          }, `Saved note for ${pName}`);
        };
        nAddBtn.addEventListener('click', submitNote);
        nIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitNote(); } });
        noteForm.append(nIn, nAddBtn);
        notesSec.appendChild(noteForm);

        sectionsGrid.append(focusSec, drillSec, notesSec);
        body.appendChild(sectionsGrid);
        mCard.appendChild(body);
      }

      listWrap.appendChild(mCard);
    }

    card.appendChild(listWrap);
    return card;
  }

  function renderTeamsTab() {
    const main = document.createElement('div');
    main.className = 'coaching-main';

    const studioPlayers = (ch.appState?.players || []).map((p) => p.name).filter(Boolean);
    const playerNameSet = new Set(studioPlayers.map((n) => n.toLowerCase()));
    const activeTeam = getSelectedTeam();

    // === PINNED TOP "MY TEAMS" SWITCHER BAR ===
    const pinnedBar = document.createElement('div');
    pinnedBar.className = 'coaching-pinned-bar';

    const pinnedLeft = document.createElement('div');
    pinnedLeft.className = 'coaching-pinned-list';
    const lbl = document.createElement('span');
    lbl.className = 'section-label';
    lbl.textContent = 'My Teams';
    pinnedLeft.appendChild(lbl);

    const pinnedTeams = ch.teams.filter((t) => t.isFavorite || !t.isPlayCricket);
    const showActiveExtra = activeTeam && !pinnedTeams.some((t) => t.name.toLowerCase() === activeTeam.name.toLowerCase());
    if (!pinnedTeams.length && !showActiveExtra) {
      const hint = document.createElement('span');
      hint.className = 'kpi-sub';
      hint.textContent = ch.loading
        ? 'Loading teams...'
        : 'No starred teams yet — click Browse Teams to find & star your regular teams.';
      pinnedLeft.appendChild(hint);
    } else {
      for (const t of pinnedTeams) {
        const isAct = activeTeam && t.name.toLowerCase() === activeTeam.name.toLowerCase();
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn${isAct ? ' btn-primary' : ''}`;
        btn.textContent = `${t.isFavorite ? '★ ' : ''}${t.name}`;
        btn.addEventListener('click', () => selectTeam(t));
        pinnedLeft.appendChild(btn);
      }
      if (showActiveExtra) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-primary';
        btn.textContent = activeTeam.name;
        pinnedLeft.appendChild(btn);
      }
    }

    const pinnedRight = document.createElement('div');
    pinnedRight.className = 'btn-group';
    const browseBtn = document.createElement('button');
    browseBtn.type = 'button';
    browseBtn.className = 'btn btn-primary';
    browseBtn.textContent = `Browse Teams (${ch.teams.length})`;
    browseBtn.title = 'Search all PlayCricket teams & star favorites';
    browseBtn.addEventListener('click', openTeamBrowser);

    const newTeamBtn = document.createElement('button');
    newTeamBtn.type = 'button';
    newTeamBtn.className = 'btn';
    newTeamBtn.textContent = '+ New Custom Team';
    newTeamBtn.addEventListener('click', () => {
      ch.editingTeam = {
        mode: 'new',
        id: '',
        name: '',
        description: '',
        players: new Set(),
        isPlayCricket: false
      };
      render();
    });
    pinnedRight.append(browseBtn, newTeamBtn);
    pinnedBar.append(pinnedLeft, pinnedRight);
    main.appendChild(pinnedBar);

    if (ch.editingTeam) {
      main.appendChild(renderTeamEditor(studioPlayers));
    }

    if (!activeTeam) {
      if (!ch.editingTeam) {
        const emp = document.createElement('div');
        emp.className = 'empty-box';
        emp.textContent = ch.loading
          ? 'Loading teams & training plans from Supabase...'
          : 'Click "Browse Teams" to find your PlayCricket team (e.g. North Shore U13/1) or create a custom team.';
        main.appendChild(emp);
      }
      return main;
    }

    // Team Hero Header & Roster Strip
    const activeSeason = getActiveSeason(activeTeam);
    const activeDetail = getActiveTeamDetail(activeTeam);
    const isDetailLoading = activeTeam.isPlayCricket && ch.loadingDetailKey === getTeamDetailKey(activeTeam, activeSeason);

    const teamCard = document.createElement('div');
    teamCard.className = 'brief-expand-panel coaching-hero-card';

    // Subtle geometric cricket oval & pitch watermark
    const svgNs = 'http://www.w3.org/2000/svg';
    const wm = document.createElementNS(svgNs, 'svg');
    wm.setAttribute('viewBox', '0 0 240 160');
    wm.setAttribute('aria-hidden', 'true');
    wm.setAttribute('class', 'coaching-hero-watermark');
    const ellipse1 = document.createElementNS(svgNs, 'ellipse');
    ellipse1.setAttribute('cx', '160');
    ellipse1.setAttribute('cy', '80');
    ellipse1.setAttribute('rx', '96');
    ellipse1.setAttribute('ry', '66');
    ellipse1.setAttribute('fill', 'none');
    ellipse1.setAttribute('stroke', '#10b981');
    ellipse1.setAttribute('stroke-width', '1.5');
    const ellipse2 = document.createElementNS(svgNs, 'ellipse');
    ellipse2.setAttribute('cx', '160');
    ellipse2.setAttribute('cy', '80');
    ellipse2.setAttribute('rx', '46');
    ellipse2.setAttribute('ry', '32');
    ellipse2.setAttribute('fill', 'none');
    ellipse2.setAttribute('stroke', '#10b981');
    ellipse2.setAttribute('stroke-dasharray', '4 4');
    ellipse2.setAttribute('stroke-width', '1.2');
    const pitchRect = document.createElementNS(svgNs, 'rect');
    pitchRect.setAttribute('x', '151');
    pitchRect.setAttribute('y', '60');
    pitchRect.setAttribute('width', '18');
    pitchRect.setAttribute('height', '40');
    pitchRect.setAttribute('fill', 'rgba(16,185,129,0.22)');
    pitchRect.setAttribute('stroke', '#10b981');
    pitchRect.setAttribute('stroke-width', '1');
    wm.append(ellipse1, ellipse2, pitchRect);
    teamCard.appendChild(wm);

    const tHead = document.createElement('div');
    tHead.className = 'expand-top-row';
    const tTitleWrap = document.createElement('div');
    tTitleWrap.style.cssText = 'display:flex; align-items:center; gap:9px; flex-wrap:wrap;';
    const tTitle = document.createElement('strong');
    tTitle.className = 'coaching-hero-title';
    tTitle.textContent = activeTeam.name;
    const tBadge = document.createElement('span');
    tBadge.className = `pill ${activeTeam.isPlayCricket ? 'pill-accent' : ''}`;
    tBadge.textContent = activeTeam.isPlayCricket ? 'PlayCricket' : 'Custom Team';
    tTitleWrap.append(tTitle, tBadge);

    if (activeTeam.isPlayCricket && activeDetail?.matches?.length) {
      const formMatches = activeDetail.matches.slice(0, 5);
      const formStrip = document.createElement('div');
      formStrip.className = 'coaching-form-strip';
      formStrip.title = 'Recent form (left = latest match)';
      for (const m of formMatches) {
        const out = classifyMatchResult(m.result, activeTeam.name, m.opponent);
        const dot = document.createElement('span');
        dot.className = `coaching-form-dot ${out}`;
        dot.textContent = out === 'win' ? 'W' : out === 'loss' ? 'L' : out === 'tie' ? 'T' : out === 'draw' ? 'D' : '·';
        dot.title = `${m.round ? `Rd ${m.round} · ` : ''}${m.match_date || ''} vs ${m.opponent || 'Opponent'} — ${m.result || 'Pending'}`;
        formStrip.appendChild(dot);
      }
      tTitleWrap.appendChild(formStrip);
    }

    if (activeTeam.description) {
      const descSpan = document.createElement('span');
      descSpan.className = 'finding-meta';
      descSpan.textContent = activeTeam.description;
      tTitleWrap.appendChild(descSpan);
    }
    const tActs = document.createElement('div');
    tActs.className = 'btn-group';

    if (activeTeam.isPlayCricket && Array.isArray(activeTeam.seasons) && activeTeam.seasons.length > 0) {
      const seasonSel = document.createElement('select');
      seasonSel.className = 'ctrl-select';
      seasonSel.setAttribute('aria-label', `Select season for ${activeTeam.name}`);
      seasonSel.title = 'Switch PlayCricket season for results & stats';
      for (const sn of activeTeam.seasons) {
        const o = document.createElement('option');
        o.value = sn;
        o.textContent = sn;
        if (activeSeason === sn) o.selected = true;
        seasonSel.appendChild(o);
      }
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = 'All Seasons';
      if (activeSeason === 'all') allOpt.selected = true;
      seasonSel.appendChild(allOpt);
      seasonSel.addEventListener('change', () => {
        ch.selectedSeasonByTeam.set(activeTeam.name.toLowerCase(), seasonSel.value);
        ch.selectedMatchKey = '';
        render();
        ensureTeamDetailLoaded(activeTeam);
      });
      tActs.appendChild(seasonSel);
    }

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `btn${activeTeam.isFavorite ? ' btn-primary' : ''}`;
    starBtn.textContent = activeTeam.isFavorite ? '★ Starred' : '☆ Pin to Top';
    starBtn.addEventListener('click', () => handleToggleStar(activeTeam, false));

    const mxBtn = document.createElement('button');
    mxBtn.type = 'button';
    mxBtn.className = 'btn';
    mxBtn.textContent = 'Match Explorer →';
    mxBtn.title = `Open Match Explorer scoped to ${activeTeam.name}`;
    mxBtn.addEventListener('click', () => {
      ch.subTab = 'explorer';
      matchExplorer.ensureLoaded();
      render();
    });

    const editTeamBtn = document.createElement('button');
    editTeamBtn.type = 'button';
    editTeamBtn.className = 'btn';
    editTeamBtn.textContent = 'Edit Team';
    editTeamBtn.addEventListener('click', () => {
      ch.editingTeam = {
        mode: 'edit',
        id: activeTeam.id || '',
        name: activeTeam.name,
        description: activeTeam.description || '',
        players: new Set(activeTeam.players || []),
        isPlayCricket: Boolean(activeTeam.isPlayCricket)
      };
      render();
    });
    tActs.append(starBtn, mxBtn, editTeamBtn);
    tHead.append(tTitleWrap, tActs);
    teamCard.appendChild(tHead);

    const displayRoster = (activeTeam.isPlayCricket && activeDetail?.rosterNames?.length)
      ? activeDetail.rosterNames
      : (activeTeam.players || []);
    main.appendChild(teamCard);

    // === COLLAPSIBLE TEAM MEMBERS DROPDOWN (STATS, DRILLS, FOCUS AREAS, NOTES, PORTAL LINK) ===
    main.appendChild(renderTeamMembersDropdown(activeTeam, activeDetail, displayRoster, isDetailLoading, playerNameSet));

    // === INLINE PLAYER SEASON STATS & MATCH LOG INSPECTOR ===
    if (ch.selectedStatsPlayer) {
      main.appendChild(renderSelectedPlayerPanel(activeTeam, activeDetail, activeSeason, isDetailLoading, playerNameSet));
    }

    // === NEXT SESSION PREP NOTES INBOX ===
    const teamKeyLower = activeTeam.name.toLowerCase();
    const currentNotesVal = getTeamScratchpadText(activeTeam);
    const savedNotesVal = String(activeTeam.scratchpad || '');
    const isNotesDirty = currentNotesVal.trim() !== savedNotesVal.trim();

    const notesCard = document.createElement('div');
    notesCard.className = 'brief-expand-panel';

    const nHead = document.createElement('div');
    nHead.className = 'expand-top-row';
    const nTitleWrap = document.createElement('div');
    nTitleWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const nTitle = document.createElement('strong');
    nTitle.textContent = 'Next Session Prep Notes';
    const nPill = document.createElement('span');
    if (!ch.showPrepNotes) {
      if (currentNotesVal.trim()) {
        nPill.className = 'pill pill-accent';
        nPill.textContent = isNotesDirty ? 'Unsaved notes' : 'Notes ready';
      } else {
        nPill.className = 'pill';
        nPill.textContent = 'Empty';
      }
    } else {
      nPill.className = 'pill pill-accent';
      nPill.textContent = 'Moves into next session';
    }
    nTitleWrap.append(nTitle, nPill);

    const nActs = document.createElement('div');
    nActs.className = 'btn-group';
    const nClearBtn = document.createElement('button');
    nClearBtn.type = 'button';
    nClearBtn.className = 'btn';
    nClearBtn.textContent = 'Clear';
    nClearBtn.style.display = currentNotesVal.trim() ? '' : 'none';

    const nSaveBtn = document.createElement('button');
    nSaveBtn.type = 'button';
    nSaveBtn.className = `btn${isNotesDirty ? ' btn-primary' : ''}`;
    nSaveBtn.textContent = isNotesDirty ? 'Save Notes*' : 'Save Notes';

    const nTa = document.createElement('textarea');
    nTa.className = 'comment-textarea';
    nTa.rows = 4;
    nTa.placeholder = 'Jot down match observations, priorities, or player notes for your next training session — auto-fed to AI Draft and archived onto the session date when created...';
    nTa.value = currentNotesVal;
    nTa.addEventListener('input', () => {
      ch.scratchpadDrafts.set(teamKeyLower, nTa.value);
      const dirty = nTa.value.trim() !== String(activeTeam.scratchpad || '').trim();
      nSaveBtn.className = `btn${dirty ? ' btn-primary' : ''}`;
      nSaveBtn.textContent = dirty ? 'Save Notes*' : 'Save Notes';
      nClearBtn.style.display = nTa.value.trim() ? '' : 'none';
    });

    nClearBtn.addEventListener('click', async () => {
      nTa.value = '';
      ch.scratchpadDrafts.delete(teamKeyLower);
      nClearBtn.style.display = 'none';
      if (String(activeTeam.scratchpad || '').trim()) {
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, activeTeam.trainingSessions, '');
          upsertTeamLocal(saved);
          onToast?.('Prep notes inbox cleared');
        } catch (err) {
          onToast?.(`Clear failed: ${err.message}`);
        }
      }
      render();
    });

    nSaveBtn.addEventListener('click', async () => {
      nSaveBtn.disabled = true;
      nSaveBtn.textContent = 'Saving...';
      try {
        const saved = await saveTeamTrainingPlan(activeTeam, activeTeam.trainingSessions, nTa.value.trim());
        upsertTeamLocal(saved);
        ch.scratchpadDrafts.delete(teamKeyLower);
        onToast?.('Next session prep notes saved');
        render();
      } catch (err) {
        nSaveBtn.disabled = false;
        nSaveBtn.textContent = 'Save Notes*';
        onToast?.(`Save failed: ${err.message}`);
      }
    });

    const nToggleBtn = document.createElement('button');
    nToggleBtn.type = 'button';
    nToggleBtn.className = 'btn';
    nToggleBtn.textContent = ch.showPrepNotes ? 'Hide' : 'Show';
    nToggleBtn.addEventListener('click', () => {
      ch.showPrepNotes = !ch.showPrepNotes;
      render();
    });

    if (ch.showPrepNotes) {
      nActs.append(nClearBtn, nSaveBtn);
    }
    nActs.appendChild(nToggleBtn);
    nHead.append(nTitleWrap, nActs);
    notesCard.appendChild(nHead);
    if (ch.showPrepNotes) {
      notesCard.appendChild(nTa);
    }

    // 2-column rhythm: Recent Results beside Next Session Prep Notes (expands full width when a scorecard is open)
    if (activeTeam.isPlayCricket) {
      const twoCol = document.createElement('div');
      twoCol.className = `coaching-two-col${ch.selectedMatchKey ? ' full-stack' : ''}`;
      twoCol.append(
        renderRecentResultsCard(activeTeam, activeDetail, activeSeason, isDetailLoading),
        notesCard
      );
      main.appendChild(twoCol);
      main.appendChild(renderTeamSeasonStatsCard(activeTeam, activeDetail, activeSeason, isDetailLoading, playerNameSet));
    } else {
      main.appendChild(notesCard);
    }

    // Session Date Pills Bar
    const sessCard = document.createElement('div');
    sessCard.className = 'brief-expand-panel';

    const sHead = document.createElement('div');
    sHead.className = 'expand-top-row';
    const sLbl = document.createElement('strong');
    sLbl.textContent = `Team Training Sessions (${activeTeam.trainingSessions.length})`;
    const sActs = document.createElement('div');
    sActs.className = 'btn-group';
    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = `btn${ch.aiDraftOpen ? ' btn-primary' : ''}`;
    aiBtn.textContent = 'AI Draft Session';
    aiBtn.addEventListener('click', () => {
      ch.aiDraftOpen = !ch.aiDraftOpen;
      if (ch.aiDraftOpen) {
        ch.addingSession = false;
        ch.showSessions = true;
      }
      render();
    });
    const newSessBtn = document.createElement('button');
    newSessBtn.type = 'button';
    newSessBtn.className = `btn${ch.addingSession ? '' : ' btn-primary'}`;
    newSessBtn.textContent = ch.addingSession ? 'Cancel' : '+ New Session';
    newSessBtn.addEventListener('click', () => {
      ch.addingSession = !ch.addingSession;
      if (ch.addingSession) {
        ch.aiDraftOpen = false;
        ch.showSessions = true;
      }
      render();
    });
    const sessToggleBtn = document.createElement('button');
    sessToggleBtn.type = 'button';
    sessToggleBtn.className = 'btn';
    sessToggleBtn.textContent = ch.showSessions ? 'Hide' : 'Show';
    sessToggleBtn.addEventListener('click', () => {
      ch.showSessions = !ch.showSessions;
      render();
    });
    sActs.append(aiBtn, newSessBtn, sessToggleBtn);
    sHead.append(sLbl, sActs);
    sessCard.appendChild(sHead);

    const activeSess = getSelectedSession(activeTeam);
    if (ch.showSessions && activeTeam.trainingSessions.length) {
      const pillRow = document.createElement('div');
      pillRow.className = 'coaching-session-pills';
      for (const sess of activeTeam.trainingSessions) {
        const totalMin = (sess.modules || []).reduce((acc, m) => acc + (Number(m.durationMin) || 0), 0);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn${activeSess && sess.id === activeSess.id ? ' btn-primary' : ''}`;
        btn.textContent = `${sess.date}${sess.title ? ` · ${sess.title}` : ''} (${totalMin}m)`;
        btn.addEventListener('click', () => {
          ch.selectedSessionId = sess.id;
          ch.addingCustomBlock = false;
          ch.editingModuleId = '';
          render();
        });
        pillRow.appendChild(btn);
      }
      sessCard.appendChild(pillRow);

      const trackedSessions = activeTeam.trainingSessions.filter(
        (s) => Array.isArray(s.attendance) && s.attendance.length > 0
      );
      if (trackedSessions.length) {
        const counts = new Map();
        const squad = Array.isArray(activeTeam.players) ? activeTeam.players : [];
        for (const p of squad) counts.set(p, 0);
        for (const sess of trackedSessions) {
          for (const raw of sess.attendance) {
            const nm = String(raw || '').trim();
            if (!nm) continue;
            counts.set(nm, (counts.get(nm) || 0) + 1);
          }
        }
        const rows = Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const attDet = document.createElement('details');
        attDet.className = 'att-rollup-details';
        const attSum = document.createElement('summary');
        attSum.textContent = `Season Attendance (${trackedSessions.length} tracked session${trackedSessions.length === 1 ? '' : 's'})`;
        const attGrid = document.createElement('div');
        attGrid.className = 'att-rollup-grid';
        for (const [nm, n] of rows) {
          const pct = Math.round((n / trackedSessions.length) * 100);
          const chip = document.createElement('div');
          chip.className = 'att-rollup-item';
          const nameEl = document.createElement('span');
          nameEl.className = 'att-rollup-name';
          nameEl.textContent = nm;
          const statEl = document.createElement('span');
          statEl.className = `att-rollup-pct${pct >= 75 ? ' high' : (pct >= 40 ? ' mid' : ' low')}`;
          statEl.textContent = `${n}/${trackedSessions.length} (${pct}%)`;
          chip.append(nameEl, statEl);
          attGrid.appendChild(chip);
        }
        attDet.append(attSum, attGrid);
        sessCard.appendChild(attDet);
      }
    }

    // Inline + New Session Form
    if (ch.showSessions && ch.addingSession) {
      const form = document.createElement('form');
      form.className = 'plan-form';
      const fGrid = document.createElement('div');
      fGrid.className = 'plan-form-grid';

      const dIn = document.createElement('input');
      dIn.type = 'date';
      dIn.className = 'ctrl-input';
      dIn.value = getTodayISO();
      const dWrap = document.createElement('label');
      dWrap.className = 'ai-field';
      const dLbl = document.createElement('span');
      dLbl.className = 'section-label';
      dLbl.textContent = 'Date';
      dWrap.append(dLbl, dIn);

      const tIn = document.createElement('input');
      tIn.type = 'text';
      tIn.className = 'ctrl-input';
      tIn.placeholder = 'e.g. Pre-Match Nets';
      const tWrap = document.createElement('label');
      tWrap.className = 'ai-field';
      const tLbl = document.createElement('span');
      tLbl.className = 'section-label';
      tLbl.textContent = 'Title';
      tWrap.append(tLbl, tIn);

      const mSel = document.createElement('select');
      mSel.className = 'ctrl-select';
      for (const m of [60, 75, 90, 120]) {
        const o = document.createElement('option');
        o.value = String(m);
        o.textContent = `Target: ${m} min`;
        if (m === 90) o.selected = true;
        mSel.appendChild(o);
      }
      const mWrap = document.createElement('label');
      mWrap.className = 'ai-field';
      const mLbl = document.createElement('span');
      mLbl.className = 'section-label';
      mLbl.textContent = 'Target Duration';
      mWrap.append(mLbl, mSel);

      const vSel = document.createElement('select');
      vSel.className = 'ctrl-select';
      for (const [val, txt] of Object.entries(TTP_VENUE_LABELS)) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        vSel.appendChild(o);
      }
      const vWrap = document.createElement('label');
      vWrap.className = 'ai-field';
      const vLbl = document.createElement('span');
      vLbl.className = 'section-label';
      vLbl.textContent = 'Venue';
      vWrap.append(vLbl, vSel);

      const lSel = document.createElement('select');
      lSel.className = 'ctrl-select';
      for (const [val, txt] of Object.entries(TTP_LEVEL_LABELS)) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (val === 'youth') o.selected = true;
        lSel.appendChild(o);
      }
      const lWrap = document.createElement('label');
      lWrap.className = 'ai-field';
      const lLbl = document.createElement('span');
      lLbl.className = 'section-label';
      lLbl.textContent = 'Level';
      lWrap.append(lLbl, lSel);

      const cSelNew = document.createElement('select');
      cSelNew.className = 'ctrl-select';
      for (const n of [1, 2, 3, 4]) {
        const o = document.createElement('option');
        o.value = String(n);
        o.textContent = `${n} Coach${n > 1 ? 'es' : ''}`;
        cSelNew.appendChild(o);
      }
      const cWrapNew = document.createElement('label');
      cWrapNew.className = 'ai-field';
      const cLblNew = document.createElement('span');
      cLblNew.className = 'section-label';
      cLblNew.textContent = 'Coaches';
      cWrapNew.append(cLblNew, cSelNew);

      fGrid.append(dWrap, tWrap, mWrap, vWrap, lWrap, cWrapNew);
      form.appendChild(fGrid);

      if (getTeamScratchpadText(activeTeam).trim()) {
        const moveLbl = document.createElement('label');
        moveLbl.className = 'split-check-label';
        const moveChk = document.createElement('input');
        moveChk.type = 'checkbox';
        moveChk.checked = Boolean(ch.moveNotesOnCreate);
        moveChk.addEventListener('change', () => {
          ch.moveNotesOnCreate = moveChk.checked;
        });
        moveLbl.append(moveChk, document.createTextNode('Move Next Session Prep Notes into this session & clear inbox'));
        form.appendChild(moveLbl);
      }

      const btns = document.createElement('div');
      btns.className = 'btn-group';
      const createBtn = document.createElement('button');
      createBtn.type = 'submit';
      createBtn.className = 'btn btn-primary';
      createBtn.textContent = 'Create Session';
      btns.appendChild(createBtn);
      form.appendChild(btns);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!dIn.value) return;
        const inboxNotes = getTeamScratchpadText(activeTeam).trim();
        const shouldMove = Boolean(inboxNotes && ch.moveNotesOnCreate);
        const newSess = {
          id: makeId('ttp'),
          date: dIn.value,
          title: tIn.value.trim(),
          targetMin: Number(mSel.value) || 90,
          venue: vSel.value,
          level: lSel.value,
          coachesCount: Math.max(1, Math.min(4, Number(cSelNew.value) || 1)),
          modules: [],
          prepNotes: shouldMove ? inboxNotes : '',
          reviewNotes: ''
        };
        const nextSessions = [newSess, ...(activeTeam.trainingSessions || [])];
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, shouldMove ? '' : activeTeam.scratchpad);
          upsertTeamLocal(saved);
          if (shouldMove) ch.scratchpadDrafts.delete(teamKeyLower);
          ch.selectedSessionId = newSess.id;
          ch.addingSession = false;
          onToast?.(shouldMove ? `Created session ${newSess.date} & archived prep notes` : `Created session ${newSess.date}`);
          render();
        } catch (err) {
          onToast?.(`Could not create session: ${err.message}`);
        }
      });
      sessCard.appendChild(form);
    }

    // Collapsible AI Draft Session Drawer
    if (ch.showSessions && ch.aiDraftOpen) {
      const box = document.createElement('div');
      box.className = 'plan-form';
      const g = document.createElement('div');
      g.className = 'plan-form-grid';

      const phSel = document.createElement('select');
      phSel.className = 'ctrl-select';
      for (const [k, info] of Object.entries(TTP_PHASE_GUIDES)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = info.label;
        if (ch.aiDraftInputs.phase === k) o.selected = true;
        phSel.appendChild(o);
      }
      phSel.addEventListener('change', () => { ch.aiDraftInputs.phase = phSel.value; });
      const phWrap = document.createElement('label');
      phWrap.className = 'ai-field';
      const phLbl = document.createElement('span');
      phLbl.className = 'section-label';
      phLbl.textContent = 'Season Phase';
      phWrap.append(phLbl, phSel);

      const vSel = document.createElement('select');
      vSel.className = 'ctrl-select';
      for (const [k, txt] of Object.entries(TTP_VENUE_LABELS)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = txt;
        if (ch.aiDraftInputs.venue === k) o.selected = true;
        vSel.appendChild(o);
      }
      vSel.addEventListener('change', () => { ch.aiDraftInputs.venue = vSel.value; });
      const vWrap = document.createElement('label');
      vWrap.className = 'ai-field';
      const vLbl = document.createElement('span');
      vLbl.className = 'section-label';
      vLbl.textContent = 'Venue';
      vWrap.append(vLbl, vSel);

      const lSel = document.createElement('select');
      lSel.className = 'ctrl-select';
      for (const [k, txt] of Object.entries(TTP_LEVEL_LABELS)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = txt;
        if (ch.aiDraftInputs.level === k) o.selected = true;
        lSel.appendChild(o);
      }
      lSel.addEventListener('change', () => { ch.aiDraftInputs.level = lSel.value; });
      const lWrap = document.createElement('label');
      lWrap.className = 'ai-field';
      const lLbl = document.createElement('span');
      lLbl.className = 'section-label';
      lLbl.textContent = 'Level';
      lWrap.append(lLbl, lSel);

      const durSel = document.createElement('select');
      durSel.className = 'ctrl-select';
      for (const m of [60, 75, 90, 120]) {
        const o = document.createElement('option');
        o.value = String(m);
        o.textContent = `${m} minutes`;
        if (Number(ch.aiDraftInputs.targetMin) === m) o.selected = true;
        durSel.appendChild(o);
      }
      durSel.addEventListener('change', () => { ch.aiDraftInputs.targetMin = Number(durSel.value) || 90; });
      const durWrap = document.createElement('label');
      durWrap.className = 'ai-field';
      const durLbl = document.createElement('span');
      durLbl.className = 'section-label';
      durLbl.textContent = 'Target Duration';
      durWrap.append(durLbl, durSel);

      const aiCoachSel = document.createElement('select');
      aiCoachSel.className = 'ctrl-select';
      for (const n of [1, 2, 3, 4]) {
        const o = document.createElement('option');
        o.value = String(n);
        o.textContent = n === 1 ? '1 Coach (Sequential)' : `${n} Coaches (Parallel Stations)`;
        if (Number(ch.aiDraftInputs.coachesCount || 1) === n) o.selected = true;
        aiCoachSel.appendChild(o);
      }
      aiCoachSel.addEventListener('change', () => { ch.aiDraftInputs.coachesCount = Number(aiCoachSel.value) || 1; });
      const aiCoachWrap = document.createElement('label');
      aiCoachWrap.className = 'ai-field';
      const aiCoachLbl = document.createElement('span');
      aiCoachLbl.className = 'section-label';
      aiCoachLbl.textContent = 'Coaches Available';
      aiCoachWrap.append(aiCoachLbl, aiCoachSel);

      g.append(phWrap, vWrap, lWrap, durWrap, aiCoachWrap);

      const memoTa = document.createElement('textarea');
      memoTa.className = 'comment-textarea';
      memoTa.rows = 3;
      memoTa.placeholder = 'Optional focus notes: e.g. Struggled against short ball on Saturday, sharpen backing up & slip catching, 2 bowlers on workload cap.';
      memoTa.value = ch.aiDraftInputs.memo;
      memoTa.addEventListener('input', () => { ch.aiDraftInputs.memo = memoTa.value; });

      const prevReviewForCtx = activeTeam.trainingSessions.find((s) => s.reviewNotes)?.reviewNotes || '';
      const scratchpadForCtx = getTeamScratchpadText(activeTeam).trim();
      const ctxRow = document.createElement('div');
      ctxRow.className = 'coaching-roster-strip';
      ctxRow.style.alignItems = 'center';
      const ctxLbl = document.createElement('span');
      ctxLbl.className = 'kpi-sub';
      ctxLbl.textContent = 'AI Context:';
      ctxRow.appendChild(ctxLbl);
      const addCtxPill = (txt, accent = true) => {
        const pill = document.createElement('span');
        pill.className = `pill${accent ? ' pill-accent' : ''}`;
        pill.textContent = txt;
        ctxRow.appendChild(pill);
      };
      if (scratchpadForCtx) addCtxPill('Next Session Prep Notes');
      if (prevReviewForCtx) addCtxPill('Last Review');
      if (activeDetail && (activeDetail.matches?.length || activeDetail.playersStats?.length)) {
        addCtxPill(`PlayCricket Stats (${activeDetail.matches?.length || 0}m)`);
      } else if (activeTeam.isPlayCricket && isDetailLoading) {
        addCtxPill('Loading PlayCricket Stats...', false);
      }
      addCtxPill('Coaching Philosophy');

      const actRow = document.createElement('div');
      actRow.className = 'btn-group';
      const draftBtn = document.createElement('button');
      draftBtn.type = 'button';
      draftBtn.className = 'btn btn-primary';
      draftBtn.textContent = ch.aiDraftBusy ? 'Drafting...' : 'Draft with Gemini';
      draftBtn.disabled = ch.aiDraftBusy;
      draftBtn.addEventListener('click', async () => {
        if (!hasGeminiApiKey()) {
          onOpenAiSettings?.();
          onToast?.('Add your Gemini API key first.');
          return;
        }
        ch.aiDraftBusy = true;
        render();
        try {
          const prevReview = activeTeam.trainingSessions.find((s) => s.reviewNotes)?.reviewNotes || '';
          const teamScratchpad = getTeamScratchpadText(activeTeam).trim();
          const teamStatsContext = buildTeamStatsPromptSummary(activeTeam, activeDetail, activeSeason);
          const draft = await generateAiTeamSessionDraft({
            teamName: activeTeam.name,
            players: activeTeam.players || [],
            phase: ch.aiDraftInputs.phase,
            venue: ch.aiDraftInputs.venue,
            level: ch.aiDraftInputs.level,
            targetMin: ch.aiDraftInputs.targetMin,
            coachesCount: ch.aiDraftInputs.coachesCount || 1,
            memo: ch.aiDraftInputs.memo,
            previousReview: prevReview,
            teamScratchpad,
            teamStatsContext,
            philosophy: ch.philosophy
          });
          ch.aiDraftResult = draft;
          onToast?.(`AI drafted ${draft.modules.length} timed modules`);
        } catch (err) {
          onToast?.(`AI draft failed: ${err.message}`);
        } finally {
          ch.aiDraftBusy = false;
          render();
        }
      });
      actRow.appendChild(draftBtn);
      box.append(g, memoTa, ctxRow, actRow);

      if (ch.aiDraftResult) {
        const res = ch.aiDraftResult;
        const draftTl = computeSessionTimeline(res);
        const preview = document.createElement('div');
        preview.className = 'coaching-draft-preview';
        const pHead = document.createElement('div');
        pHead.className = 'expand-top-row';
        const pTitle = document.createElement('strong');
        pTitle.textContent = `Draft: ${res.title} (${draftTl.maxEndMin}m timeline · ${res.modules.length} blocks · ${res.coachesCount || 1} coach${(res.coachesCount || 1) > 1 ? 'es' : ''})`;
        pHead.appendChild(pTitle);
        preview.appendChild(pHead);
        if (res.focusSummary) {
          const fs = document.createElement('div');
          fs.className = 'kpi-sub';
          fs.textContent = res.focusSummary;
          preview.appendChild(fs);
        }
        const ul = document.createElement('div');
        ul.className = 'drill-list';
        for (const it of draftTl.items) {
          const m = it.mod;
          const row = document.createElement('div');
          row.className = 'finding-meta';
          const trk = it.track !== 'all' ? `${COACH_TRACK_META[it.track]?.short || it.track} (${it.pod}) · ` : '';
          row.textContent = `[${fmtMinLabel(it.startMin)}–${fmtMinLabel(it.endMin)} · ${trk}${TTP_CATEGORY_META[m.category]?.label || m.category}] ${m.title}`;
          ul.appendChild(row);
        }
        preview.appendChild(ul);

        const applyMeta = document.createElement('div');
        applyMeta.className = 'coaching-inline-row';
        const dLblWrap = document.createElement('label');
        dLblWrap.className = 'coaching-inline-row';
        dLblWrap.style.gap = '6px';
        const dSpan = document.createElement('span');
        dSpan.className = 'section-label';
        dSpan.textContent = 'Session Date';
        const draftDateIn = document.createElement('input');
        draftDateIn.type = 'date';
        draftDateIn.className = 'ctrl-input';
        draftDateIn.value = ch.aiDraftDate || getTodayISO();
        draftDateIn.addEventListener('change', () => {
          ch.aiDraftDate = draftDateIn.value || getTodayISO();
        });
        dLblWrap.append(dSpan, draftDateIn);
        applyMeta.appendChild(dLblWrap);

        if (getTeamScratchpadText(activeTeam).trim()) {
          const moveLbl = document.createElement('label');
          moveLbl.className = 'split-check-label';
          const moveChk = document.createElement('input');
          moveChk.type = 'checkbox';
          moveChk.checked = Boolean(ch.moveNotesOnCreate);
          moveChk.addEventListener('change', () => {
            ch.moveNotesOnCreate = moveChk.checked;
          });
          moveLbl.append(moveChk, document.createTextNode('Move Next Session Prep Notes into this session & clear inbox'));
          applyMeta.appendChild(moveLbl);
        }
        preview.appendChild(applyMeta);

        const applyRow = document.createElement('div');
        applyRow.className = 'btn-group';
        const newFromDraftBtn = document.createElement('button');
        newFromDraftBtn.type = 'button';
        newFromDraftBtn.className = 'btn btn-primary';
        newFromDraftBtn.textContent = 'Create as New Session';
        newFromDraftBtn.addEventListener('click', async () => {
          const inboxNotes = getTeamScratchpadText(activeTeam).trim();
          const shouldMove = Boolean(inboxNotes && ch.moveNotesOnCreate);
          const mergedPrep = combinePrepNotes(shouldMove ? inboxNotes : '', ch.aiDraftInputs.memo.trim());
          const attachAutoRotations = (sessObj) => {
            const bundle = buildAutoRotationBundle(sessObj, activeTeam, activeDetail);
            if (!bundle || !Object.keys(bundle.plan?.blockPlans || {}).length) return sessObj;
            const nextM = (sessObj.modules || []).map((modItem, i) => (
              bundle.plan.blockPlans[i] ? { ...modItem, rotationPlan: bundle.plan.blockPlans[i] } : modItem
            ));
            return {
              ...sessObj,
              modules: nextM,
              battingScheduleMeta: {
                ...(sessObj.battingScheduleMeta || {}),
                rotationMode: sessObj.battingScheduleMeta?.rotationMode || 'auto',
                nets: Number(sessObj.battingScheduleMeta?.nets) || 2,
                targetStintMin: Number(sessObj.battingScheduleMeta?.targetStintMin) || 0,
                padUpLeadMin: Number(sessObj.battingScheduleMeta?.padUpLeadMin) || 3,
                roles: bundle.batRoles,
                bowlerRoles: bundle.bowlRoles,
                attending: bundle.players,
                players: bundle.players
              }
            };
          };

          const newSess = attachAutoRotations({
            id: makeId('ttp'),
            date: ch.aiDraftDate || getTodayISO(),
            title: res.title,
            targetMin: res.targetMin,
            venue: res.venue,
            level: res.level,
            coachesCount: res.coachesCount || ch.aiDraftInputs.coachesCount || 1,
            modules: res.modules,
            prepNotes: mergedPrep,
            reviewNotes: ''
          });
          const saved = await saveTeamTrainingPlan(activeTeam, [newSess, ...activeTeam.trainingSessions], shouldMove ? '' : activeTeam.scratchpad);
          upsertTeamLocal(saved);
          if (shouldMove) ch.scratchpadDrafts.delete(teamKeyLower);
          ch.aiDraftInputs.memo = '';
          ch.selectedSessionId = newSess.id;
          ch.aiDraftOpen = false;
          ch.aiDraftResult = null;
          onToast?.(shouldMove ? `Saved "${newSess.title}" (${newSess.date}) & archived prep notes` : `Saved AI session "${newSess.title}"`);
          render();
        });
        applyRow.appendChild(newFromDraftBtn);

        if (activeSess) {
          const appBtn = document.createElement('button');
          appBtn.type = 'button';
          appBtn.className = 'btn';
          appBtn.textContent = `Replace Modules in ${activeSess.date}`;
          appBtn.addEventListener('click', async () => {
            const inboxNotes = getTeamScratchpadText(activeTeam).trim();
            const shouldMove = Boolean(inboxNotes && ch.moveNotesOnCreate);
            const incomingPrep = combinePrepNotes(shouldMove ? inboxNotes : '', ch.aiDraftInputs.memo.trim());
            const nextSessions = activeTeam.trainingSessions.map((s) => {
              if (s.id !== activeSess.id) return s;
              const updatedBase = {
                ...s,
                title: s.title || res.title,
                targetMin: res.targetMin,
                venue: res.venue,
                level: res.level,
                coachesCount: res.coachesCount || ch.aiDraftInputs.coachesCount || s.coachesCount || 1,
                modules: res.modules,
                prepNotes: incomingPrep ? combinePrepNotes(s.prepNotes, incomingPrep) : (s.prepNotes || '')
              };
              const bundle = buildAutoRotationBundle(updatedBase, activeTeam, activeDetail);
              if (!bundle || !Object.keys(bundle.plan?.blockPlans || {}).length) return updatedBase;
              return {
                ...updatedBase,
                modules: updatedBase.modules.map((modItem, i) => (
                  bundle.plan.blockPlans[i] ? { ...modItem, rotationPlan: bundle.plan.blockPlans[i] } : modItem
                )),
                battingScheduleMeta: {
                  ...(s.battingScheduleMeta || {}),
                  rotationMode: s.battingScheduleMeta?.rotationMode || 'auto',
                  nets: Number(s.battingScheduleMeta?.nets) || 2,
                  targetStintMin: Number(s.battingScheduleMeta?.targetStintMin) || 0,
                  padUpLeadMin: Number(s.battingScheduleMeta?.padUpLeadMin) || 3,
                  roles: bundle.batRoles,
                  bowlerRoles: bundle.bowlRoles,
                  attending: bundle.players,
                  players: bundle.players
                }
              };
            });
            const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, shouldMove ? '' : activeTeam.scratchpad);
            upsertTeamLocal(saved);
            if (shouldMove) ch.scratchpadDrafts.delete(teamKeyLower);
            ch.aiDraftInputs.memo = '';
            ch.aiDraftOpen = false;
            ch.aiDraftResult = null;
            onToast?.(shouldMove ? `Updated ${activeSess.date} & archived prep notes` : `Updated session ${activeSess.date}`);
            render();
          });
          applyRow.appendChild(appBtn);
        }
        preview.appendChild(applyRow);
        box.appendChild(preview);
      }
      sessCard.appendChild(box);
    }

    main.appendChild(sessCard);

    // Active Session Run-Sheet Editor
    if (ch.showSessions && activeSess) {
      const sheet = document.createElement('div');
      sheet.className = 'brief-expand-panel';

      const mods = Array.isArray(activeSess.modules) ? activeSess.modules : [];
      const hasUnplannedBatBlock = mods.some((m) => isBattingOpportunityModule(m) && !m?.rotationPlan?.rounds?.length);
      const autoBundle = hasUnplannedBatBlock ? buildAutoRotationBundle(activeSess, activeTeam, activeDetail) : null;
      const effectiveMods = autoBundle
        ? mods.map((m, i) => (
            (!m?.rotationPlan?.rounds?.length && autoBundle.plan?.blockPlans?.[i])
              ? { ...m, rotationPlan: { ...autoBundle.plan.blockPlans[i], isAutoPreview: true } }
              : m
          ))
        : mods;
      const effectiveSess = autoBundle ? { ...activeSess, modules: effectiveMods } : activeSess;
      const timeline = computeSessionTimeline(effectiveSess);
      const schedMin = timeline.maxEndMin;
      const targetMin = timeline.targetMin;
      const squadForViews = (Array.isArray(activeSess.battingScheduleMeta?.attending) && activeSess.battingScheduleMeta.attending.length)
        ? activeSess.battingScheduleMeta.attending
        : (Array.isArray(activeTeam.players) ? activeTeam.players : []);

      const shHead = document.createElement('div');
      shHead.className = 'expand-top-row';
      const shLeft = document.createElement('div');
      shLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
      const shTitle = document.createElement('strong');
      shTitle.textContent = `${activeSess.date}${activeSess.title ? ` — ${activeSess.title}` : ''}`;
      shLeft.appendChild(shTitle);
      if (activeSess.venue) {
        const vp = document.createElement('span');
        vp.className = 'pill';
        vp.textContent = TTP_VENUE_LABELS[activeSess.venue] || activeSess.venue;
        shLeft.appendChild(vp);
      }
      if (activeSess.level) {
        const lp = document.createElement('span');
        lp.className = 'pill';
        lp.textContent = TTP_LEVEL_LABELS[activeSess.level] || activeSess.level;
        shLeft.appendChild(lp);
      }
      const coachSelHdr = document.createElement('select');
      coachSelHdr.className = 'ctrl-select';
      coachSelHdr.style.cssText = 'padding:3px 8px; font-size:0.78rem; width:auto;';
      coachSelHdr.title = 'Number of coaches available for this session (unlocks parallel tracks)';
      for (const n of [1, 2, 3, 4]) {
        const o = document.createElement('option');
        o.value = String(n);
        o.textContent = `${n} Coach${n > 1 ? 'es' : ''}`;
        if (timeline.coachesCount === n) o.selected = true;
        coachSelHdr.appendChild(o);
      }
      coachSelHdr.addEventListener('change', async () => {
        const nextCoaches = Math.max(1, Math.min(4, Number(coachSelHdr.value) || 1));
        const nextSessions = activeTeam.trainingSessions.map((s) => (
          s.id === activeSess.id ? { ...s, coachesCount: nextCoaches } : s
        ));
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
          upsertTeamLocal(saved);
          onToast?.(`Session updated to ${nextCoaches} coach${nextCoaches > 1 ? 'es' : ''}`);
          render();
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      });
      shLeft.appendChild(coachSelHdr);

      const durPill = document.createElement('span');
      durPill.className = `pill ${schedMin > targetMin ? 'pill-risk' : 'pill-accent'}`;
      durPill.textContent = `${schedMin} / ${targetMin} min`;
      shLeft.appendChild(durPill);

      const shActs = document.createElement('div');
      shActs.className = 'btn-group';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = 'Copy Run-Sheet';
      copyBtn.addEventListener('click', async () => {
        const txt = buildRunSheetText(activeTeam, effectiveSess);
        try {
          await navigator.clipboard.writeText(txt);
          onToast?.('Run-sheet copied to clipboard');
        } catch {
          onToast?.('Could not copy run-sheet');
        }
      });
      const delSessBtn = document.createElement('button');
      delSessBtn.type = 'button';
      delSessBtn.className = 'btn btn-danger-soft';
      delSessBtn.textContent = 'Delete Session';
      delSessBtn.addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete session ${activeSess.date}?`, { danger: true, title: 'Delete Session' }))) return;
        const nextSessions = activeTeam.trainingSessions.filter((s) => s.id !== activeSess.id);
        const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
        upsertTeamLocal(saved);
        ch.selectedSessionId = saved.trainingSessions[0]?.id || '';
        onToast?.('Session deleted');
        render();
      });
      const fieldTimerLink = document.createElement('a');
      fieldTimerLink.className = 'btn';
      const tok = getActiveShareToken();
      const qs = [
        'tab=timer',
        `team=${encodeURIComponent(activeTeam.name)}`,
        `session=${encodeURIComponent(activeSess.id)}`
      ];
      if (tok) qs.push(`token=${encodeURIComponent(tok)}`);
      fieldTimerLink.href = `./field/#${qs.join('&')}`;
      fieldTimerLink.textContent = 'Field Timer →';
      fieldTimerLink.title = 'Open this session inside offline-first Field Mode Timer';
      shActs.append(fieldTimerLink, copyBtn, delSessBtn);
      shHead.append(shLeft, shActs);
      sheet.appendChild(shHead);

      // View Mode Switcher (Timeline & Outline | By Coach | By Player)
      const viewRow = document.createElement('div');
      viewRow.className = 'stl-view-bar';
      const viewSeg = document.createElement('div');
      viewSeg.className = 'segmented';
      for (const [vk, vlbl] of [
        ['timeline', 'Timeline & Outline'],
        ['coach', `By Coach (${timeline.coachesCount})`],
        ['player', `By Player (${squadForViews.length})`]
      ]) {
        const vb = document.createElement('button');
        vb.type = 'button';
        vb.className = `seg-btn${ch.sessionViewMode === vk ? ' active' : ''}`;
        vb.textContent = vlbl;
        vb.addEventListener('click', () => {
          ch.sessionViewMode = vk;
          render();
        });
        viewSeg.appendChild(vb);
      }
      viewRow.appendChild(viewSeg);

      if (ch.sessionViewMode === 'timeline' && mods.length > 0) {
        const expRow = document.createElement('div');
        expRow.className = 'btn-group';
        const expAllBtn = document.createElement('button');
        expAllBtn.type = 'button';
        expAllBtn.className = 'btn btn-sm';
        const allOpen = mods.every((m) => ch.expandedModules.has(m.id));
        expAllBtn.textContent = allOpen ? 'Collapse All' : 'Expand All';
        expAllBtn.addEventListener('click', () => {
          if (allOpen) ch.expandedModules.clear();
          else mods.forEach((m) => ch.expandedModules.add(m.id));
          render();
        });
        expRow.appendChild(expAllBtn);
        viewRow.appendChild(expRow);
      }
      sheet.appendChild(viewRow);

      if (mods.length > 0 && ch.sessionViewMode === 'timeline') {
        sheet.appendChild(renderGanttAndScrubber({
          timeline,
          squadPlayers: squadForViews,
          scrubMinute: ch.scrubMinute,
          selectedModuleId: ch.editingModuleId || Array.from(ch.expandedModules)[0] || '',
          onScrubChange: (m) => { ch.scrubMinute = m; },
          onSelectModule: (modId) => {
            if (ch.expandedModules.has(modId)) ch.expandedModules.delete(modId);
            else {
              ch.expandedModules.clear();
              ch.expandedModules.add(modId);
            }
            render();
            requestAnimationFrame(() => {
              const elTarget = sheet.querySelector(`[data-mod-id="${modId}"]`);
              elTarget?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
          }
        }));
      } else if (ch.sessionViewMode === 'coach') {
        sheet.appendChild(renderByCoachView({
          timeline,
          session: activeSess,
          teamName: activeTeam.name,
          onToast
        }));
      } else if (ch.sessionViewMode === 'player') {
        sheet.appendChild(renderByPlayerView({
          timeline,
          squadPlayers: squadForViews
        }));
      }

      if (activeSess.prepNotes && activeSess.prepNotes.trim()) {
        const prepCallout = document.createElement('div');
        prepCallout.className = 'coaching-ctx-banner';
        const pStrong = document.createElement('strong');
        pStrong.textContent = 'Prep Notes: ';
        prepCallout.append(pStrong, document.createTextNode(activeSess.prepNotes.trim()));
        sheet.appendChild(prepCallout);
      }

      const kitFlow = analyzeSessionKitFlow(mods);
      if (mods.length) {
        const kfBar = document.createElement('div');
        kfBar.className = `kit-flow-banner${kitFlow.pingPonging ? ' kit-flow-warn' : ''}`;
        const kfLeft = document.createElement('span');
        const bits = [`Active drills: ${kitFlow.activeMin}m`];
        if (kitFlow.transitionMin > 0) bits.push(`Pad-Up / Drinks: ${kitFlow.transitionMin}m`);
        if (kitFlow.unbufferedPadUpMin > 0) {
          bits.push(`Est. staggered pad-up buffer: +${kitFlow.unbufferedPadUpMin}m (Real time ~${kitFlow.effectiveTotalMin}m)`);
        }
        kfLeft.textContent = bits.join(' · ');
        const kfRight = document.createElement('span');
        kfRight.className = 'kpi-sub';
        kfRight.textContent = kitFlow.pingPonging
          ? `Heads-up: ${kitFlow.fullKitRunCount} separate Full-Kit blocks — group them together to avoid padding up twice`
          : (kitFlow.fullKitRunCount === 1
              ? 'Clean 1-transition kit flow (batch No-Kit first, strip pads in debrief)'
              : 'No Full-Kit pad-up needed in this plan');
        kfBar.append(kfLeft, kfRight);
        sheet.appendChild(kfBar);
      }

      const saveModules = async (nextMods, msg = 'Session updated', extraSessFields = null, nextPlayerPlans = null) => {
        const nextSessions = activeTeam.trainingSessions.map((s) => (
          s.id === activeSess.id ? { ...s, ...(extraSessFields || {}), modules: nextMods } : s
        ));
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad, nextPlayerPlans);
          upsertTeamLocal(saved);
          if (msg) onToast?.(msg);
          render();
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      };

      const battingOppCount = mods.filter((m) => isBattingOpportunityModule(m)).length;
      if (battingOppCount > 0) {
        const sessSchedDet = document.createElement('details');
        sessSchedDet.className = 'drill-session-diagram';
        const plannedBlocksCount = mods.filter((m) => m.rotationPlan?.rounds?.length).length;
        const sessSchedSum = document.createElement('summary');
        sessSchedSum.className = 'drill-session-diagram-sum';
        sessSchedSum.textContent = plannedBlocksCount
          ? `Session-Wide Batting & Pad-Up Schedule (${plannedBlocksCount}/${battingOppCount} blocks planned)`
          : `Plan Session-Wide Batting & Pad-Up Schedule (${battingOppCount} batting block${battingOppCount === 1 ? '' : 's'})`;
        sessSchedDet.appendChild(sessSchedSum);

        const panel = document.createElement('div');
        panel.className = 'rot-panel';

        // Auto-infer Top / Mid / Low batting roles: Central Team setting -> Session meta -> PlayCricket match batting order
        const inferredRoles = {};
        const orderSums = new Map();
        const detail = activeDetail;
        for (const match of (detail?.matches || [])) {
          for (const b of (match?.batting || [])) {
            const nm = String(b?.name || '').trim();
            const ord = Number(b?.battingOrder);
            if (!nm || !Number.isFinite(ord) || ord <= 0 || ord > 12) continue;
            if (!orderSums.has(nm)) orderSums.set(nm, { sum: 0, cnt: 0 });
            const rec = orderSums.get(nm);
            rec.sum += ord;
            rec.cnt += 1;
          }
        }
        const savedMeta = activeSess.battingScheduleMeta || {};
        const rawPool = Array.from(new Set([
          ...(Array.isArray(savedMeta.players) ? savedMeta.players : []),
          ...(Array.isArray(activeTeam.players) ? activeTeam.players : [])
        ].map((x) => String(x || '').trim()).filter(Boolean)));

        const avgOrderOf = (nm) => (orderSums.has(nm) ? (orderSums.get(nm).sum / orderSums.get(nm).cnt) : 99);
        const centralRoleRank = (nm) => {
          const r = getTeamPlayerPlan(activeTeam, nm).battingRole;
          return r === 'top' ? 1 : (r === 'middle' ? 2 : (r === 'lower' ? 3 : 4));
        };
        const shuffleCopy = (arr) => {
          const copy = [...arr];
          for (let k = copy.length - 1; k > 0; k--) {
            const j = Math.floor(Math.random() * (k + 1));
            [copy[k], copy[j]] = [copy[j], copy[k]];
          }
          return copy;
        };
        const rosterPool = Array.isArray(savedMeta.players) && savedMeta.players.length
          ? rawPool
          : shuffleCopy(rawPool).sort((a, b) => centralRoleRank(a) - centralRoleRank(b));

        const statsByName = new Map();
        for (const ps of (detail?.playersStats || [])) {
          const nm = String(ps?.name || '').trim().toLowerCase();
          if (nm) statsByName.set(nm, ps);
        }
        const inferredBowlRoles = {};
        rosterPool.forEach((nm, idx) => {
          const planRec = getTeamPlayerPlan(activeTeam, nm);
          if (planRec.battingRole) {
            inferredRoles[nm] = planRec.battingRole;
          } else if (savedMeta.roles?.[nm]) {
            inferredRoles[nm] = savedMeta.roles[nm];
          } else if (orderSums.has(nm)) {
            const avgOrd = avgOrderOf(nm);
            inferredRoles[nm] = avgOrd <= 3.5 ? 'top' : (avgOrd <= 6.5 ? 'middle' : 'lower');
          } else {
            const frac = rosterPool.length ? idx / rosterPool.length : 0.5;
            inferredRoles[nm] = frac < 0.32 ? 'top' : (frac < 0.72 ? 'middle' : 'lower');
          }

          if (planRec.bowlingRole) {
            inferredBowlRoles[nm] = planRec.bowlingRole;
          } else if (savedMeta.bowlerRoles?.[nm]) {
            inferredBowlRoles[nm] = savedMeta.bowlerRoles[nm];
          } else {
            const st = statsByName.get(nm.toLowerCase());
            if (st) {
              const bType = String(st.bowlingType || '').toLowerCase();
              const wkPlays = (Number(st.catchesWk) || 0) + (Number(st.stumpings) || 0);
              const bowled = Number(st.ballsBowled) || 0;
              if (bType === 'spin') inferredBowlRoles[nm] = 'spin';
              else if (wkPlays >= 2 && bowled === 0) inferredBowlRoles[nm] = 'wk';
              else if (bowled > 0) inferredBowlRoles[nm] = 'pace';
              else inferredBowlRoles[nm] = 'field';
            } else {
              inferredBowlRoles[nm] = 'pace';
            }
          }
        });

        const mergeCentralRolesIntoPlayerPlans = (batRolesMap, bowlRolesMap) => {
          const merged = normalizePlayerPlans(activeTeam.playerPlans);
          const allNames = new Set([...Object.keys(batRolesMap || {}), ...Object.keys(bowlRolesMap || {})]);
          for (const nm of allNames) {
            const key = String(nm || '').trim().toLowerCase();
            if (!key) continue;
            const cur = getTeamPlayerPlan(activeTeam, nm);
            const batVal = batRolesMap?.[nm];
            const bowlVal = bowlRolesMap?.[nm];
            merged[key] = {
              ...cur,
              name: cur.name || nm,
              battingRole: ['top', 'middle', 'lower'].includes(batVal) ? batVal : cur.battingRole,
              bowlingRole: ['opener', 'change', 'pace', 'spin', 'wk', 'field'].includes(bowlVal) ? bowlVal : cur.bowlingRole
            };
          }
          return merged;
        };

        let schedRotMode = savedMeta.rotationMode || 'auto';
        let schedNets = Number(savedMeta.nets) || 2;
        let schedStint = Number(savedMeta.targetStintMin) || 0; // 0 = auto 10-15m
        let schedLead = Number(savedMeta.padUpLeadMin) || 3;
        const schedRoles = { ...inferredRoles };
        const schedBowlRoles = { ...inferredBowlRoles };
        const schedSelected = new Set(
          Array.isArray(savedMeta.attending) && savedMeta.attending.length
            ? savedMeta.attending
            : rosterPool
        );
        const schedAllPlayers = [...rosterPool];

        const renderSessSchedBody = () => {
          panel.innerHTML = '';
          const ctrls = document.createElement('div');
          ctrls.className = 'rot-controls-row';

          const rotModeSel = document.createElement('select');
          rotModeSel.className = 'ctrl-select';
          const isCentreSess = String(activeSess.venue || '').toLowerCase() === 'centre_wicket';
          for (const [val, lbl] of [
            ['auto', isCentreSess ? 'Rotation: Auto (Centre Wicket Pairs)' : 'Rotation: Auto (Nets / Pairs)'],
            ['pairs', 'Rotation: Centre Wicket (Pairs)'],
            ['nets', 'Rotation: Nets (1 batter/net)']
          ]) {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = lbl;
            if (schedRotMode === val) o.selected = true;
            rotModeSel.appendChild(o);
          }
          rotModeSel.addEventListener('change', () => {
            schedRotMode = rotModeSel.value || 'auto';
            renderSessSchedBody();
          });
          ctrls.appendChild(rotModeSel);

          const showNetsPicker = schedRotMode === 'nets' || (schedRotMode === 'auto' && !isCentreSess);
          if (showNetsPicker) {
            const netSel = document.createElement('select');
            netSel.className = 'ctrl-select';
            for (const n of [1, 2, 3, 4]) {
              const o = document.createElement('option');
              o.value = String(n);
              o.textContent = `${n} Net${n > 1 ? 's' : ''} / Lane${n > 1 ? 's' : ''}`;
              if (schedNets === n) o.selected = true;
              netSel.appendChild(o);
            }
            netSel.addEventListener('change', () => {
              schedNets = Number(netSel.value) || 2;
              renderSessSchedBody();
            });
            ctrls.appendChild(netSel);
          }

          const shufSessBtn = document.createElement('button');
          shufSessBtn.type = 'button';
          shufSessBtn.className = 'btn btn-sm';
          shufSessBtn.textContent = 'Shuffle Within Roles';
          shufSessBtn.title = 'Randomise batting order within Top / Mid / Low groups so different players open each week';
          shufSessBtn.addEventListener('click', () => {
            for (let k = schedAllPlayers.length - 1; k > 0; k--) {
              const j = Math.floor(Math.random() * (k + 1));
              [schedAllPlayers[k], schedAllPlayers[j]] = [schedAllPlayers[j], schedAllPlayers[k]];
            }
            renderSessSchedBody();
          });

          const stintSel = document.createElement('select');
          stintSel.className = 'ctrl-select';
          for (const [val, lbl] of [[0, 'Target Stint: Auto (10–15m)'], [8, 'Target Stint: 8m'], [10, 'Target Stint: 10m'], [12, 'Target Stint: 12m'], [15, 'Target Stint: 15m']]) {
            const o = document.createElement('option');
            o.value = String(val);
            o.textContent = lbl;
            if (schedStint === val) o.selected = true;
            stintSel.appendChild(o);
          }
          stintSel.addEventListener('change', () => {
            schedStint = Number(stintSel.value) || 0;
            renderSessSchedBody();
          });

          const leadSel = document.createElement('select');
          leadSel.className = 'ctrl-select';
          for (const [val, lbl] of [[3, 'Pad-Up Lead: 3m'], [4, 'Pad-Up Lead: 4m'], [5, 'Pad-Up Lead: 5m']]) {
            const o = document.createElement('option');
            o.value = String(val);
            o.textContent = lbl;
            if (schedLead === val) o.selected = true;
            leadSel.appendChild(o);
          }
          leadSel.addEventListener('change', () => {
            schedLead = Number(leadSel.value) || 3;
            renderSessSchedBody();
          });

          ctrls.append(stintSel, leadSel, shufSessBtn);
          panel.appendChild(ctrls);

          const hint = document.createElement('div');
          hint.className = 'kpi-sub';
          hint.textContent = `Attending Squad (${schedSelected.size} selected) — tap name for attendance, tap Top/Mid/Low (batting) or Opener/Change/Pace/Spin/WK/Field (bowling — Field still bowls in nets) to update central team roles:`;
          panel.appendChild(hint);

          const chips = document.createElement('div');
          chips.className = 'rot-chips';
          for (const nm of schedAllPlayers) {
            const on = schedSelected.has(nm);
            const roleKey = schedRoles[nm] || 'middle';
            const rMeta = BATTING_ORDER_ROLES[roleKey] || BATTING_ORDER_ROLES.middle;
            const bowlKey = schedBowlRoles[nm] || 'pace';
            const bMeta = BOWLING_ROLES[bowlKey] || BOWLING_ROLES.pace;
            const chip = document.createElement('span');
            chip.className = `rot-role-chip${on ? ' active' : ''}`;
            const nmBtn = document.createElement('button');
            nmBtn.type = 'button';
            nmBtn.className = 'rot-role-name-btn';
            nmBtn.textContent = shortPlayerLabel(nm);
            nmBtn.title = on ? `${nm} (attending — click to mark away)` : `${nm} (away — click to include)`;
            nmBtn.addEventListener('click', () => {
              if (schedSelected.has(nm)) schedSelected.delete(nm);
              else schedSelected.add(nm);
              renderSessSchedBody();
            });
            const roleBtn = document.createElement('button');
            roleBtn.type = 'button';
            roleBtn.className = `rot-role-tag role-${roleKey}`;
            roleBtn.textContent = rMeta.label;
            roleBtn.title = `${rMeta.fullLabel} — click to cycle Top -> Mid -> Low`;
            roleBtn.addEventListener('click', () => {
              schedRoles[nm] = rMeta.next;
              renderSessSchedBody();
            });
            const bowlBtn = document.createElement('button');
            bowlBtn.type = 'button';
            bowlBtn.className = `rot-role-tag bowl-${bowlKey}`;
            bowlBtn.textContent = bMeta.label;
            bowlBtn.title = `${bMeta.fullLabel} — click to cycle Opener -> Change -> Pace -> Spin -> WK -> Field`;
            bowlBtn.addEventListener('click', () => {
              schedBowlRoles[nm] = bMeta.next;
              renderSessSchedBody();
            });
            chip.append(nmBtn, roleBtn, bowlBtn);
            chips.appendChild(chip);
          }
          panel.appendChild(chips);

          const activeAttending = schedAllPlayers.filter((p) => schedSelected.has(p));
          const sessPlan = buildSessionBattingSchedule({
            modules: mods,
            players: activeAttending,
            playerRoles: schedRoles,
            bowlerRoles: schedBowlRoles,
            venue: activeSess.venue || 'nets',
            rotationMode: schedRotMode,
            nets: schedNets,
            targetStintMin: schedStint,
            padUpLeadMin: schedLead
          });

          const sumEl = document.createElement('div');
          sumEl.className = 'kpi-sub';
          sumEl.style.fontWeight = '700';
          sumEl.textContent = sessPlan.summary;
          panel.appendChild(sumEl);

          for (const w of sessPlan.warnings) {
            const wb = document.createElement('div');
            wb.className = 'rot-warn-box';
            wb.textContent = w;
            panel.appendChild(wb);
          }

          if (sessPlan.playerStats.length) {
            const strip = document.createElement('div');
            strip.className = 'rot-minutes-strip';
            for (const ps of sessPlan.playerStats) {
              const p = document.createElement('span');
              p.className = `pill ${ps.stints > 0 ? 'pill-accent' : ''}`;
              const rLbl = BATTING_ORDER_ROLES[ps.role]?.label || 'Mid';
              const bLbl = BOWLING_ROLES[schedBowlRoles[ps.name]]?.short || '';
              p.textContent = `${shortPlayerLabel(ps.name)} (${rLbl}${bLbl ? '/' + bLbl : ''}): ${Math.round(ps.totalMin)}m`;
              p.title = ps.blocks.length ? ps.blocks.join(' · ') : 'Bowling/fielding only in this plan';
              strip.appendChild(p);
            }
            panel.appendChild(strip);
          }

          const actRow = document.createElement('div');
          actRow.className = 'btn-group';
          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = 'btn btn-primary btn-sm';
          applyBtn.textContent = `Apply Across All ${battingOppCount} Batting Block${battingOppCount === 1 ? '' : 's'}`;
          applyBtn.disabled = !Object.keys(sessPlan.blockPlans).length;
          applyBtn.addEventListener('click', async () => {
            const nextMods = mods.map((m, i) => (
              sessPlan.blockPlans[i] ? { ...m, rotationPlan: sessPlan.blockPlans[i] } : m
            ));
            const nextPlayerPlans = mergeCentralRolesIntoPlayerPlans(schedRoles, schedBowlRoles);
            await saveModules(nextMods, `Applied schedule & saved central team roles (${sessPlan.summary})`, {
              battingScheduleMeta: {
                rotationMode: schedRotMode,
                nets: schedNets,
                targetStintMin: schedStint,
                padUpLeadMin: schedLead,
                roles: schedRoles,
                bowlerRoles: schedBowlRoles,
                attending: activeAttending,
                players: schedAllPlayers
              }
            }, nextPlayerPlans);
          });
          const saveRolesBtn = document.createElement('button');
          saveRolesBtn.type = 'button';
          saveRolesBtn.className = 'btn btn-sm';
          saveRolesBtn.textContent = 'Save Roles to Team';
          saveRolesBtn.title = 'Save Batting (Top/Mid/Low) and Bowling (Pace/Spin/WK/Field) roles centrally on this team';
          saveRolesBtn.addEventListener('click', async () => {
            try {
              const nextPlayerPlans = mergeCentralRolesIntoPlayerPlans(schedRoles, schedBowlRoles);
              const saved = await saveTeamPlayerPlans(activeTeam, nextPlayerPlans);
              upsertTeamLocal(saved);
              onToast?.(`Saved central batting & bowling roles for ${activeTeam.name}`);
              render();
            } catch (err) {
              onToast?.(`Could not save roles: ${err.message}`);
            }
          });
          actRow.append(applyBtn, saveRolesBtn);
          panel.appendChild(actRow);
        };

        renderSessSchedBody();
        sessSchedDet.appendChild(panel);
        sheet.appendChild(sessSchedDet);
      }

      const modActs = document.createElement('div');
      modActs.className = 'btn-group';
      const fromLibBtn = document.createElement('button');
      fromLibBtn.type = 'button';
      fromLibBtn.className = 'btn btn-primary';
      fromLibBtn.textContent = '+ Add from Drill Library';
      fromLibBtn.addEventListener('click', () => {
        ch.subTab = 'library';
        render();
      });
      const addBlkBtn = document.createElement('button');
      addBlkBtn.type = 'button';
      addBlkBtn.className = 'btn';
      addBlkBtn.textContent = ch.addingCustomBlock ? 'Cancel Block' : '+ Add Custom Block';
      addBlkBtn.addEventListener('click', () => {
        ch.addingCustomBlock = !ch.addingCustomBlock;
        ch.customBlockDefaults = null;
        ch.editingModuleId = '';
        render();
      });
      const splitBtn = document.createElement('button');
      splitBtn.type = 'button';
      splitBtn.className = 'btn';
      splitBtn.textContent = '+ Parallel Station';
      splitBtn.title = 'Add a concurrent drill on Coach 2 track running alongside an existing block';
      splitBtn.addEventListener('click', () => {
        const refItem = timeline.items.find((it) => ch.scrubMinute >= it.startMin && ch.scrubMinute < it.endMin)
          || timeline.items[timeline.items.length - 1]
          || null;
        ch.sessionViewMode = 'timeline';
        ch.addingCustomBlock = true;
        ch.editingModuleId = '';
        ch.customBlockDefaults = {
          startMin: refItem ? refItem.startMin : 0,
          durationMin: refItem ? refItem.durationMin : 20,
          track: 'coach_2',
          pod: 'Pod B -> A',
          category: 'fielding'
        };
        render();
      });
      const addPadBtn = document.createElement('button');
      addPadBtn.type = 'button';
      addPadBtn.className = 'btn';
      addPadBtn.textContent = '+ 5m Pad-Up / Drinks';
      addPadBtn.title = 'Insert a timed 5-minute Drinks & Staggered Pad-Up transition block';
      addPadBtn.addEventListener('click', async () => {
        const newTrans = { id: makeId('mod'), ...PAD_UP_TRANSITION_TEMPLATE };
        const firstFullIdx = mods.findIndex((x) => inferDrillKitLevel(x) === 'full_kit');
        let nextMods;
        if (firstFullIdx > 0 && mods[firstFullIdx - 1]?.category !== 'transition') {
          nextMods = [...mods.slice(0, firstFullIdx), newTrans, ...mods.slice(firstFullIdx)];
        } else {
          nextMods = [...mods, newTrans];
        }
        await saveModules(nextMods, 'Added 5m Pad-Up / Drinks transition block');
      });
      modActs.append(fromLibBtn, addBlkBtn, splitBtn, addPadBtn);
      if (ch.sessionViewMode === 'timeline') {
        sheet.appendChild(modActs);
      }

      const renderModuleForm = (initial = null, onDone) => {
        const form = document.createElement('form');
        form.className = 'plan-form';
        const fg = document.createElement('div');
        fg.className = 'plan-form-grid';

        const titleIn = document.createElement('input');
        titleIn.type = 'text';
        titleIn.className = 'ctrl-input';
        titleIn.placeholder = 'Block / drill title';
        titleIn.value = initial?.title || '';
        titleIn.required = true;
        const tw = document.createElement('label');
        tw.className = 'ai-field';
        const tl = document.createElement('span');
        tl.className = 'section-label';
        tl.textContent = 'Title';
        tw.append(tl, titleIn);

        const cSel = document.createElement('select');
        cSel.className = 'ctrl-select';
        for (const [k, meta] of Object.entries(TTP_CATEGORY_META)) {
          const o = document.createElement('option');
          o.value = k;
          o.textContent = meta.label;
          if ((initial?.category || 'batting') === k) o.selected = true;
          cSel.appendChild(o);
        }
        const cw = document.createElement('label');
        cw.className = 'ai-field';
        const cl = document.createElement('span');
        cl.className = 'section-label';
        cl.textContent = 'Category';
        cw.append(cl, cSel);

        const stIn = document.createElement('input');
        stIn.type = 'number';
        stIn.min = '0';
        stIn.max = '240';
        stIn.step = '5';
        stIn.className = 'ctrl-input';
        stIn.placeholder = 'Auto';
        stIn.value = (initial?.startMin !== undefined && initial?.startMin !== null && initial?.startMin !== '') ? String(initial.startMin) : '';
        const stw = document.createElement('label');
        stw.className = 'ai-field';
        const stl = document.createElement('span');
        stl.className = 'section-label';
        stl.textContent = 'Start Min (blank = auto)';
        stw.append(stl, stIn);

        const dIn = document.createElement('input');
        dIn.type = 'number';
        dIn.min = '3';
        dIn.max = '90';
        dIn.step = '5';
        dIn.className = 'ctrl-input';
        dIn.value = String(initial?.durationMin || 15);
        const dw = document.createElement('label');
        dw.className = 'ai-field';
        const dl = document.createElement('span');
        dl.className = 'section-label';
        dl.textContent = 'Duration (min)';
        dw.append(dl, dIn);

        const trkSel = document.createElement('select');
        trkSel.className = 'ctrl-select';
        const availTracks = getAvailableTracks(Math.max(timeline.coachesCount, initial?.track && initial.track !== 'all' ? 2 : 1));
        for (const tk of availTracks) {
          const o = document.createElement('option');
          o.value = tk;
          o.textContent = COACH_TRACK_META[tk]?.label || tk;
          if ((initial?.track || 'all') === tk) o.selected = true;
          trkSel.appendChild(o);
        }
        const trkw = document.createElement('label');
        trkw.className = 'ai-field';
        const trkl = document.createElement('span');
        trkl.className = 'section-label';
        trkl.textContent = 'Coach Track';
        trkw.append(trkl, trkSel);

        const podSel = document.createElement('select');
        podSel.className = 'ctrl-select';
        for (const pk of POD_OPTIONS) {
          const o = document.createElement('option');
          o.value = pk;
          o.textContent = pk;
          if ((initial?.pod || 'All') === pk) o.selected = true;
          podSel.appendChild(o);
        }
        const podw = document.createElement('label');
        podw.className = 'ai-field';
        const podl = document.createElement('span');
        podl.className = 'section-label';
        podl.textContent = 'Squad / Pod';
        podw.append(podl, podSel);

        const pIn = document.createElement('input');
        pIn.type = 'text';
        pIn.className = 'ctrl-input';
        pIn.placeholder = 'e.g. Pairs / Full squad';
        pIn.value = initial?.players || '';
        const pw = document.createElement('label');
        pw.className = 'ai-field';
        const pl = document.createElement('span');
        pl.className = 'section-label';
        pl.textContent = 'Players';
        pw.append(pl, pIn);

        const eqIn = document.createElement('input');
        eqIn.type = 'text';
        eqIn.className = 'ctrl-input';
        eqIn.placeholder = 'Cones, stumps, balls';
        eqIn.value = initial?.equipment || '';
        const ew = document.createElement('label');
        ew.className = 'ai-field';
        const el = document.createElement('span');
        el.className = 'section-label';
        el.textContent = 'Equipment';
        ew.append(el, eqIn);

        const cuIn = document.createElement('input');
        cuIn.type = 'text';
        cuIn.className = 'ctrl-input';
        cuIn.placeholder = 'Key coaching cues';
        cuIn.value = initial?.cues || '';
        const cuw = document.createElement('label');
        cuw.className = 'ai-field';
        const cul = document.createElement('span');
        cul.className = 'section-label';
        cul.textContent = 'Cues';
        cuw.append(cul, cuIn);

        fg.append(tw, cw, stw, dw, trkw, podw, pw, ew, cuw);

        const sTa = document.createElement('textarea');
        sTa.className = 'comment-textarea';
        sTa.rows = 2;
        sTa.placeholder = 'Setup & rules...';
        sTa.value = initial?.setup || '';

        const btns = document.createElement('div');
        btns.className = 'btn-group';
        const sv = document.createElement('button');
        sv.type = 'submit';
        sv.className = 'btn btn-primary';
        sv.textContent = initial?.id ? 'Save Block' : 'Add Block';
        const cn = document.createElement('button');
        cn.type = 'button';
        cn.className = 'btn';
        cn.textContent = 'Cancel';
        cn.addEventListener('click', () => {
          ch.addingCustomBlock = false;
          ch.customBlockDefaults = null;
          ch.editingModuleId = '';
          render();
        });
        btns.append(sv, cn);
        form.append(fg, sTa, btns);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (!titleIn.value.trim()) return;
          const rawSt = stIn.value.trim();
          const parsedStart = rawSt !== '' && Number.isFinite(Number(rawSt)) ? Math.max(0, Math.round(Number(rawSt))) : undefined;
          await onDone({
            ...(initial || {}),
            id: initial?.id || makeId('mod'),
            title: titleIn.value.trim(),
            category: cSel.value,
            startMin: parsedStart,
            durationMin: Math.max(3, Number(dIn.value) || 15),
            track: trkSel.value || 'all',
            pod: podSel.value || 'All',
            players: pIn.value.trim(),
            equipment: eqIn.value.trim(),
            setup: sTa.value.trim(),
            cues: cuIn.value.trim()
          });
        });
        return form;
      };

      if (ch.sessionViewMode === 'timeline' && ch.addingCustomBlock) {
        const insertAfterIdx = Number.isInteger(ch.customBlockDefaults?.insertAfterIdx)
          ? ch.customBlockDefaults.insertAfterIdx
          : -1;
        sheet.appendChild(renderModuleForm(ch.customBlockDefaults || null, async (mod) => {
          const { insertAfterIdx: _dropIdx, ...cleanMod } = mod;
          ch.addingCustomBlock = false;
          ch.customBlockDefaults = null;
          const needsMoreCoaches = cleanMod.track && cleanMod.track !== 'all' && timeline.coachesCount < 2;
          ch.expandedModules.add(cleanMod.id);
          const nextMods = insertAfterIdx >= 0 && insertAfterIdx < mods.length
            ? [...mods.slice(0, insertAfterIdx + 1), cleanMod, ...mods.slice(insertAfterIdx + 1)]
            : [...mods, cleanMod];
          await saveModules(nextMods, `Added "${cleanMod.title}"`, needsMoreCoaches ? { coachesCount: 2 } : null);
        }));
      }

      const renderInlineDrillPicker = (picker, tlItem, targetIdx) => {
        const isSwap = picker.mode === 'swap';
        const box = document.createElement('div');
        box.className = 'stl-picker-panel';

        const hdr = document.createElement('div');
        hdr.className = 'stl-picker-head';
        const titleEl = document.createElement('strong');
        titleEl.textContent = isSwap
          ? `Swap "${tlItem.title}" with Library Drill`
          : `Insert Library Drill After "${tlItem.title}"`;
        const hBtns = document.createElement('div');
        hBtns.className = 'btn-group';
        const customHereBtn = document.createElement('button');
        customHereBtn.type = 'button';
        customHereBtn.className = 'btn btn-sm';
        customHereBtn.textContent = '+ Custom Drill Here';
        customHereBtn.addEventListener('click', () => {
          ch.drillPicker = null;
          ch.addingCustomBlock = true;
          ch.editingModuleId = '';
          ch.customBlockDefaults = {
            insertAfterIdx: targetIdx,
            startMin: tlItem.track !== 'all' ? tlItem.endMin : undefined,
            durationMin: 15,
            track: tlItem.track || 'all',
            pod: tlItem.pod || 'All',
            category: tlItem.category || 'batting'
          };
          render();
        });
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'btn btn-sm';
        closeBtn.textContent = 'Close';
        closeBtn.addEventListener('click', () => {
          ch.drillPicker = null;
          render();
        });
        hBtns.append(customHereBtn, closeBtn);
        hdr.append(titleEl, hBtns);
        box.appendChild(hdr);

        const filtRow = document.createElement('div');
        filtRow.className = 'stl-picker-filters';
        const sIn = document.createElement('input');
        sIn.type = 'search';
        sIn.className = 'ctrl-input';
        sIn.placeholder = 'Search drills by name, skill, or setup...';
        sIn.value = picker.search || '';

        const catSel = document.createElement('select');
        catSel.className = 'ctrl-select';
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'All Categories';
        catSel.appendChild(allOpt);
        for (const [ck, cm] of Object.entries(TTP_CATEGORY_META)) {
          if (ck === 'transition') continue;
          const o = document.createElement('option');
          o.value = ck;
          o.textContent = cm.label;
          if (picker.category === ck) o.selected = true;
          catSel.appendChild(o);
        }
        filtRow.append(sIn, catSel);

        if (activeSess.venue) {
          const venLbl = document.createElement('label');
          venLbl.className = 'split-check-label';
          const venChk = document.createElement('input');
          venChk.type = 'checkbox';
          venChk.checked = Boolean(picker.matchVenue);
          venChk.addEventListener('change', () => {
            picker.matchVenue = venChk.checked;
            renderPickerList();
          });
          venLbl.append(venChk, document.createTextNode(`${TTP_VENUE_LABELS[activeSess.venue] || activeSess.venue} drills only`));
          filtRow.appendChild(venLbl);
        }

        if (isSwap) {
          const durLbl = document.createElement('label');
          durLbl.className = 'split-check-label';
          const durChk = document.createElement('input');
          durChk.type = 'checkbox';
          durChk.checked = picker.keepDuration !== false;
          durChk.addEventListener('change', () => {
            picker.keepDuration = durChk.checked;
          });
          durLbl.append(durChk, document.createTextNode(`Keep slot duration (${tlItem.durationMin}m)`));
          filtRow.appendChild(durLbl);
        }
        box.appendChild(filtRow);

        const listEl = document.createElement('div');
        listEl.className = 'stl-picker-list';
        box.appendChild(listEl);

        const allDrills = [
          ...(ch.customDrills || []).map((d) => ({ ...d, isCustom: true })),
          ...COACH_TRAINING_LIBRARY
        ];

        const renderPickerList = () => {
          listEl.innerHTML = '';
          const q = String(picker.search || '').trim().toLowerCase();
          const sessVenue = String(activeSess.venue || '').toLowerCase();
          const filtered = allDrills.filter((d) => {
            if (picker.category && picker.category !== 'all' && d.category !== picker.category) return false;
            if (picker.matchVenue && sessVenue && Array.isArray(d.venues) && d.venues.length && !d.venues.includes(sessVenue)) return false;
            if (q) {
              const hay = `${d.title || ''} ${d.setup || ''} ${d.cues || ''} ${d.equipment || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });

          if (!filtered.length) {
            const emp = document.createElement('div');
            emp.className = 'kpi-sub';
            emp.style.padding = '8px 4px';
            emp.textContent = 'No matching drills found. Try clearing filters or unchecking venue filter.';
            listEl.appendChild(emp);
            return;
          }

          for (const d of filtered.slice(0, 40)) {
            const row = document.createElement('div');
            row.className = 'stl-picker-row';
            const info = document.createElement('div');
            info.className = 'stl-picker-info';
            const rTop = document.createElement('div');
            rTop.className = 'stl-picker-top';
            const nm = document.createElement('strong');
            nm.textContent = d.title;
            const cMeta = TTP_CATEGORY_META[d.category] || { label: d.category, cls: 'pill' };
            const cp = document.createElement('span');
            cp.className = `pill ${cMeta.cls}`;
            cp.textContent = cMeta.label;
            const kMeta = TTP_KIT_META[inferDrillKitLevel(d)] || TTP_KIT_META.none;
            const kp = document.createElement('span');
            kp.className = `pill ${kMeta.cls}`;
            kp.textContent = kMeta.label;
            const dp = document.createElement('span');
            dp.className = 'pill';
            dp.textContent = `${Math.max(3, Number(d.durationMin) || 15)}m`;
            rTop.append(nm, cp, kp, dp);
            info.appendChild(rTop);
            if (d.setup) {
              const sub = document.createElement('div');
              sub.className = 'kpi-sub';
              sub.textContent = d.setup.length > 130 ? `${d.setup.slice(0, 127)}...` : d.setup;
              info.appendChild(sub);
            }

            const pickBtn = document.createElement('button');
            pickBtn.type = 'button';
            pickBtn.className = 'btn btn-primary btn-sm';
            pickBtn.textContent = isSwap ? 'Swap In' : 'Insert';
            pickBtn.addEventListener('click', async () => {
              const orig = mods[targetIdx];
              const newId = isSwap ? (orig?.id || makeId('mod')) : makeId('mod');
              const built = {
                id: newId,
                sourceDrillId: d.sourceDrillId || d.id || '',
                title: d.title,
                category: d.category || 'batting',
                kit: inferDrillKitLevel(d),
                durationMin: (isSwap && picker.keepDuration !== false)
                  ? tlItem.durationMin
                  : Math.max(3, Number(d.durationMin) || 15),
                players: d.players || 'Full squad',
                equipment: d.equipment || '',
                setup: d.setup || '',
                cues: d.cues || '',
                mediaUrl: d.mediaUrl || '',
                track: tlItem.track || 'all',
                pod: tlItem.pod || 'All',
                startMin: isSwap
                  ? (orig?.startMin != null ? orig.startMin : (tlItem.track !== 'all' ? tlItem.startMin : undefined))
                  : (tlItem.track !== 'all' ? tlItem.endMin : undefined)
              };
              ch.drillPicker = null;
              ch.expandedModules.add(built.id);
              const nextMods = isSwap
                ? mods.map((x, i) => (i === targetIdx ? built : x))
                : [...mods.slice(0, targetIdx + 1), built, ...mods.slice(targetIdx + 1)];
              await saveModules(
                nextMods,
                isSwap ? `Swapped in "${d.title}"` : `Inserted "${d.title}" after "${tlItem.title}"`
              );
            });

            row.append(info, pickBtn);
            listEl.appendChild(row);
          }
        };

        sIn.addEventListener('input', () => {
          picker.search = sIn.value;
          renderPickerList();
        });
        catSel.addEventListener('change', () => {
          picker.category = catSel.value;
          renderPickerList();
        });
        renderPickerList();
        return box;
      };

      if (ch.sessionViewMode === 'timeline' && !mods.length) {
        const emp = document.createElement('div');
        emp.className = 'empty-box';
        emp.textContent = 'No blocks in this session yet — click "+ Add from Drill Library", "+ Add Custom Block", or "AI Draft Session".';
        sheet.appendChild(emp);
      } else if (ch.sessionViewMode === 'timeline') {
        const modList = document.createElement('div');
        modList.className = 'coaching-module-list';

        for (const win of timeline.windows) {
          const winContainer = win.isParallel ? document.createElement('div') : modList;
          if (win.isParallel) {
            winContainer.className = 'stl-window-group';
            const wHead = document.createElement('div');
            wHead.className = 'stl-window-head';
            const wL = document.createElement('span');
            wL.innerHTML = `<strong>${fmtMinLabel(win.startMin)}–${fmtMinLabel(win.endMin)}</strong> · Split Stations (${win.items.length} parallel drills)`;
            wHead.appendChild(wL);
            if (win.overlays.length) {
              const ovP = document.createElement('span');
              ovP.className = 'pill pill-kit-full';
              ovP.textContent = `${win.overlays.length} Pad-Up Overlap${win.overlays.length > 1 ? 's' : ''}`;
              wHead.appendChild(ovP);
            }
            winContainer.appendChild(wHead);
            modList.appendChild(winContainer);
          }

          win.items.forEach((tlItem) => {
          const m = tlItem.mod;
          const idx = tlItem.idx;
          const dur = tlItem.durationMin;
          const startStr = fmtMinLabel(tlItem.startMin);
          const endStr = fmtMinLabel(tlItem.endMin);
          const isExpanded = ch.expandedModules.has(m.id) || ch.editingModuleId === m.id;

          const card = document.createElement('div');
          card.className = `coaching-module-card cat-${String(m.category || 'batting').toLowerCase()}${isExpanded ? ' stl-expanded' : ' stl-collapsed'}`;
          card.dataset.modId = m.id;
          if (ch.editingModuleId === m.id) {
            card.appendChild(renderModuleForm({ ...m, startMin: tlItem.startMin, track: tlItem.track, pod: tlItem.pod }, async (updated) => {
              ch.editingModuleId = '';
              const nextMods = mods.map((x, i) => (i === idx ? updated : x));
              await saveModules(nextMods, 'Block updated');
            }));
            winContainer.appendChild(card);
            return;
          }

          const top = document.createElement('div');
          top.className = 'finding-top stl-mod-summary';
          top.title = isExpanded ? 'Click to collapse drill details' : 'Click to expand drill diagram, setup, rotation & controls';
          top.addEventListener('click', (ev) => {
            if (ev.target.closest('button, select, input')) return;
            if (ch.expandedModules.has(m.id)) ch.expandedModules.delete(m.id);
            else ch.expandedModules.add(m.id);
            ch.scrubMinute = tlItem.startMin;
            render();
          });
          const left = document.createElement('div');
          left.style.cssText = 'display:flex; align-items:center; gap:7px; flex-wrap:wrap;';
          const chevEl = document.createElement('span');
          chevEl.className = 'drill-card-chev';
          chevEl.textContent = isExpanded ? '▾' : '▸';
          const timeBadge = document.createElement('span');
          timeBadge.className = 'coaching-module-time';
          timeBadge.textContent = `${startStr}–${endStr} · ${dur}m`;
          const catMeta = TTP_CATEGORY_META[m.category] || { label: m.category, cls: 'pill' };
          const catPill = document.createElement('span');
          catPill.className = `pill ${catMeta.cls}`;
          catPill.textContent = catMeta.label;
          const kitKey = inferDrillKitLevel(m);
          const kitMeta = TTP_KIT_META[kitKey] || TTP_KIT_META.none;
          const kitBtn = document.createElement('button');
          kitBtn.type = 'button';
          kitBtn.className = `pill pill-clickable ${kitMeta.cls}`;
          kitBtn.textContent = kitMeta.label;
          kitBtn.title = 'Click to cycle kit level (No Kit -> Bat / Gloves -> Full Kit)';
          kitBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const nextMods = mods.map((x, i) => (i === idx ? { ...x, kit: kitMeta.next } : x));
            saveModules(nextMods, '');
          });
          left.append(chevEl, timeBadge);
          if (timeline.coachesCount > 1 || tlItem.track !== 'all') {
            const trkMeta = COACH_TRACK_META[tlItem.track] || COACH_TRACK_META.all;
            const trkPill = document.createElement('span');
            trkPill.className = 'pill';
            trkPill.style.borderColor = trkMeta.color;
            trkPill.textContent = tlItem.pod && tlItem.pod !== 'All' ? `${trkMeta.short} · ${tlItem.pod}` : trkMeta.label;
            left.appendChild(trkPill);
          }
          const titleEl = document.createElement('span');
          titleEl.className = 'drill-name';
          titleEl.textContent = m.title;
          left.append(catPill, kitBtn, titleEl);
          if (m.rotationPlan?.rounds?.length) {
            const rotBadge = document.createElement('span');
            rotBadge.className = 'pill pill-accent';
            rotBadge.textContent = `${m.rotationPlan.rounds.length} rnd${m.rotationPlan.rounds.length > 1 ? 's' : ''}`;
            left.appendChild(rotBadge);
          }
          top.appendChild(left);
          card.appendChild(top);

          if (!isExpanded) {
            winContainer.appendChild(card);
            return;
          }

          if (kitFlow.padUpPromptIndices.has(idx)) {
            const nextMod = mods[idx + 1];
            const leadM = Number(nextMod?.rotationPlan?.padUpLeadMin) || 3;
            const namedFirst = nextMod?.rotationPlan?.preBlockPadUp?.length
              ? nextMod.rotationPlan.preBlockPadUp.map(shortPlayerLabel).join(', ')
              : 'Pair 1 (2–4 batters)';
            const stag = document.createElement('div');
            stag.className = 'kit-stagger-callout';
            stag.textContent = `Staggered Pad-Up: Send ${namedFirst} to pad up ${leadM}m before this block ends`;
            card.appendChild(stag);
          }

          const metaBits = [m.players, m.equipment ? `Gear: ${m.equipment}` : ''].filter(Boolean).join(' · ');
          if (metaBits) {
            const mt = document.createElement('div');
            mt.className = 'finding-meta';
            mt.textContent = metaBits;
            card.appendChild(mt);
          }
          if (m.setup) {
            const st = document.createElement('div');
            st.className = 'kpi-sub';
            st.textContent = m.setup;
            card.appendChild(st);
          }
          if (m.cues) {
            const cue = document.createElement('div');
            cue.className = 'plan-cue';
            cue.textContent = `Cues: ${m.cues}`;
            card.appendChild(cue);
          }

          const toggleRow = document.createElement('div');
          toggleRow.className = 'drill-module-toggles';
          const modAid = buildDrillVisualAid(m);
          if (modAid) {
            const det = document.createElement('details');
            det.className = 'drill-session-diagram';
            const sum = document.createElement('summary');
            sum.className = 'drill-session-diagram-sum';
            sum.textContent = 'Show Tactical Diagram';
            det.append(sum, modAid);
            toggleRow.appendChild(det);
          }

          const showRotPlanner = ['batting', 'bowling', 'match'].includes(String(m.category || '').toLowerCase()) || kitKey === 'full_kit' || Boolean(m.rotationPlan?.rounds?.length);
          if (showRotPlanner) {
            const rotDet = document.createElement('details');
            rotDet.className = 'drill-session-diagram';
            const hasSavedRot = Boolean(m.rotationPlan?.rounds?.length);
            if (hasSavedRot) rotDet.open = true;
            const rotSum = document.createElement('summary');
            rotSum.className = 'drill-session-diagram-sum';
            rotSum.textContent = hasSavedRot
              ? `Rotation & Pad-Up Schedule (${m.rotationPlan.rounds.length} round${m.rotationPlan.rounds.length === 1 ? '' : 's'})`
              : 'Plan Block Rotation';
            rotDet.appendChild(rotSum);

            const rotBody = document.createElement('div');
            rotBody.className = 'rot-panel';

            const otherStints = new Map();
            mods.forEach((om, oIdx) => {
              if (oIdx === idx || !om?.rotationPlan?.rounds?.length) return;
              for (const r of om.rotationPlan.rounds) {
                for (const bName of (r.batters || [])) {
                  const k = String(bName || '').trim().toLowerCase();
                  if (k) otherStints.set(k, (otherStints.get(k) || 0) + 1);
                }
              }
            });

            const squadPool = Array.from(new Set([
              ...(Array.isArray(activeTeam.players) ? activeTeam.players : []),
              ...(Array.isArray(m.rotationPlan?.players) ? m.rotationPlan.players : [])
            ].map((x) => String(x || '').trim()).filter(Boolean)));

            const isCentreSessBlock = String(activeSess.venue || '').toLowerCase() === 'centre_wicket';
            const isCentreText = /centre[\s-]*wicket/i.test(`${m.title || ''} ${m.setup || ''}`);
            let draftMode = m.rotationPlan?.mode
              || ((isCentreSessBlock || isCentreText || String(m.category || '').toLowerCase() === 'match') ? 'pairs' : 'nets');
            let draftNets = m.rotationPlan?.nets || 2;
            const blockRoleMaps = buildTeamRoleMaps(activeTeam, activeDetail, squadPool);
            const blockBowlerRoles = {
              ...blockRoleMaps.bowlRoles,
              ...(activeSess.battingScheduleMeta?.bowlerRoles || {})
            };
            const shuffledSquad = [...squadPool];
            for (let k = shuffledSquad.length - 1; k > 0; k--) {
              const j = Math.floor(Math.random() * (k + 1));
              [shuffledSquad[k], shuffledSquad[j]] = [shuffledSquad[j], shuffledSquad[k]];
            }
            let draftOrder = hasSavedRot
              ? [...m.rotationPlan.players]
              : shuffledSquad.sort((a, b) => (otherStints.get(a.toLowerCase()) || 0) - (otherStints.get(b.toLowerCase()) || 0));
            const selectedSet = new Set(draftOrder);
            let editingRot = !hasSavedRot;

            const buildTableEl = (plan) => {
              const leadM = Number(plan.padUpLeadMin) || 3;
              const wrapT = document.createElement('div');
              wrapT.className = 'rot-table-wrap';
              const tbl = document.createElement('table');
              tbl.className = 'rot-table';
              const bowlColTitle = plan.mode === 'pairs' ? 'Bowling / Fielding' : 'Bowling (Nets)';
              tbl.innerHTML = `<thead><tr><th>Round & Time</th><th>Batting Now</th><th>Pad Up (${leadM}m Early)</th><th>${bowlColTitle}</th><th>Strip Pads</th></tr></thead>`;
              const tb = document.createElement('tbody');
              if (plan.preBlockPadUp?.length) {
                const tr0 = document.createElement('tr');
                tr0.className = 'rot-pre-row';
                tr0.innerHTML = `<td><strong>Pre-Block (-${leadM}m)</strong></td><td>—</td><td class="rot-pad-cell"></td><td>Finish previous drill</td><td>—</td>`;
                tr0.children[2].textContent = plan.preBlockPadUp.map(shortPlayerLabel).join(', ');
                tb.appendChild(tr0);
              }
              for (const r of (plan.rounds || [])) {
                const tr = document.createElement('tr');
                const tdR = document.createElement('td');
                tdR.innerHTML = `<strong>R${r.roundNum}</strong> <span class="kpi-sub">(${r.timeLabel})</span>`;
                const tdBat = document.createElement('td');
                tdBat.className = 'rot-bat-cell';
                tdBat.textContent = r.battingAssignments.map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`).join(' · ');
                const tdPad = document.createElement('td');
                tdPad.className = 'rot-pad-cell';
                tdPad.textContent = r.padUpNext.length
                  ? `${r.padUpTriggerLabel ? `At ${r.padUpTriggerLabel}: ` : ''}${r.padUpNext.map(shortPlayerLabel).join(', ')}`
                  : 'Done (strip in debrief)';
                const tdBowl = document.createElement('td');
                tdBowl.textContent = r.bowlingAssignments
                  .filter((a) => a.bowlers.length)
                  .map((a) => (plan.mode === 'pairs' ? a.bowlers.map(shortPlayerLabel).join(', ') : `${a.station}: ${a.bowlers.map(shortPlayerLabel).join(', ')}`))
                  .join(' · ') || '—';
                const tdStrip = document.createElement('td');
                tdStrip.className = 'rot-strip-cell';
                tdStrip.textContent = r.stripPads.length ? r.stripPads.map(shortPlayerLabel).join(', ') : '—';
                tr.append(tdR, tdBat, tdPad, tdBowl, tdStrip);
                tb.appendChild(tr);
              }
              tbl.appendChild(tb);
              wrapT.appendChild(tbl);
              return wrapT;
            };

            const renderRotBody = () => {
              rotBody.innerHTML = '';
              if (!editingRot && m.rotationPlan?.rounds?.length) {
                const isAuto = Boolean(m.rotationPlan.isAutoPreview);
                const headR = document.createElement('div');
                headR.className = 'rot-controls-row';
                const sumTxt = document.createElement('span');
                sumTxt.className = 'kpi-sub';
                sumTxt.textContent = isAuto
                  ? `Auto Schedule · ${m.rotationPlan.summary || ''}`
                  : (m.rotationPlan.summary || '');
                headR.appendChild(sumTxt);
                if (isAuto) {
                  const lockBtn = document.createElement('button');
                  lockBtn.type = 'button';
                  lockBtn.className = 'btn btn-primary btn-sm';
                  lockBtn.textContent = 'Lock / Save';
                  lockBtn.title = 'Save this auto-generated rotation & pad-up schedule onto the session';
                  lockBtn.addEventListener('click', () => {
                    const { isAutoPreview, ...cleanPlan } = m.rotationPlan;
                    const nextMods = mods.map((x, i) => (i === idx ? { ...x, rotationPlan: cleanPlan } : x));
                    saveModules(nextMods, 'Rotation schedule locked & saved');
                  });
                  headR.appendChild(lockBtn);
                }
                const edBtn = document.createElement('button');
                edBtn.type = 'button';
                edBtn.className = 'btn btn-sm';
                edBtn.textContent = 'Edit Attendance / Rotation';
                edBtn.addEventListener('click', () => {
                  editingRot = true;
                  renderRotBody();
                });
                headR.appendChild(edBtn);
                if (!isAuto) {
                  const clrBtn = document.createElement('button');
                  clrBtn.type = 'button';
                  clrBtn.className = 'btn btn-sm btn-danger-soft';
                  clrBtn.textContent = 'Clear';
                  clrBtn.addEventListener('click', () => {
                    const nextMods = mods.map((x, i) => (i === idx ? { ...x, rotationPlan: null } : x));
                    saveModules(nextMods, 'Rotation schedule cleared');
                  });
                  headR.appendChild(clrBtn);
                }
                rotBody.append(headR, buildTableEl(m.rotationPlan));
                return;
              }

              const ctrls = document.createElement('div');
              ctrls.className = 'rot-controls-row';
              const modeSel = document.createElement('select');
              modeSel.className = 'ctrl-select';
              modeSel.innerHTML = '<option value="nets">Nets (1 batter per net)</option><option value="pairs">Centre Wicket (Pairs)</option>';
              modeSel.value = draftMode;
              modeSel.addEventListener('change', () => {
                draftMode = modeSel.value;
                renderRotBody();
              });
              ctrls.appendChild(modeSel);

              if (draftMode === 'nets') {
                const netSel = document.createElement('select');
                netSel.className = 'ctrl-select';
                for (const n of [1, 2, 3, 4]) {
                  const o = document.createElement('option');
                  o.value = String(n);
                  o.textContent = `${n} Net${n > 1 ? 's' : ''}`;
                  if (draftNets === n) o.selected = true;
                  netSel.appendChild(o);
                }
                netSel.addEventListener('change', () => {
                  draftNets = Number(netSel.value) || 2;
                  renderRotBody();
                });
                ctrls.appendChild(netSel);
              }

              const shufBtn = document.createElement('button');
              shufBtn.type = 'button';
              shufBtn.className = 'btn btn-sm';
              shufBtn.textContent = 'Shuffle Batting Order';
              shufBtn.addEventListener('click', () => {
                for (let k = draftOrder.length - 1; k > 0; k--) {
                  const j = Math.floor(Math.random() * (k + 1));
                  [draftOrder[k], draftOrder[j]] = [draftOrder[j], draftOrder[k]];
                }
                renderRotBody();
              });
              ctrls.appendChild(shufBtn);
              rotBody.appendChild(ctrls);

              const attLbl = document.createElement('div');
              attLbl.className = 'kpi-sub';
              attLbl.textContent = `Attending Players (${Array.from(selectedSet).length} selected — tap to toggle attendance):`;
              rotBody.appendChild(attLbl);

              const chips = document.createElement('div');
              chips.className = 'rot-chips';
              const allKnown = Array.from(new Set([...draftOrder, ...squadPool]));
              for (const nm of allKnown) {
                const c = document.createElement('button');
                c.type = 'button';
                const on = selectedSet.has(nm);
                c.className = `rot-chip${on ? ' active' : ''}`;
                c.textContent = shortPlayerLabel(nm);
                c.title = on ? `${nm} (attending — tap to mark away)` : `${nm} (away — tap to include)`;
                c.addEventListener('click', () => {
                  if (selectedSet.has(nm)) {
                    selectedSet.delete(nm);
                  } else {
                    selectedSet.add(nm);
                    if (!draftOrder.includes(nm)) draftOrder.push(nm);
                  }
                  renderRotBody();
                });
                chips.appendChild(c);
              }
              rotBody.appendChild(chips);

              const guestRow = document.createElement('div');
              guestRow.className = 'rot-controls-row';
              const gIn = document.createElement('input');
              gIn.type = 'text';
              gIn.className = 'ctrl-input';
              gIn.placeholder = 'Add player / guest name...';
              gIn.style.maxWidth = '210px';
              const gBtn = document.createElement('button');
              gBtn.type = 'button';
              gBtn.className = 'btn btn-sm';
              gBtn.textContent = '+ Add';
              const addGuest = () => {
                const val = gIn.value.trim();
                if (!val) return;
                if (!draftOrder.includes(val)) draftOrder.push(val);
                selectedSet.add(val);
                gIn.value = '';
                renderRotBody();
              };
              gBtn.addEventListener('click', addGuest);
              gIn.addEventListener('keydown', (ev) => {
                if (ev.key === 'Enter') { ev.preventDefault(); addGuest(); }
              });
              guestRow.append(gIn, gBtn);
              rotBody.appendChild(guestRow);

              const activePlayers = draftOrder.filter((p) => selectedSet.has(p));
              const previewPlan = buildNetRotationSchedule({
                players: activePlayers,
                bowlerRoles: blockBowlerRoles,
                durationMin: dur,
                mode: draftMode,
                nets: draftNets,
                padUpLeadMin: Number(activeSess.battingScheduleMeta?.padUpLeadMin) || 3,
                blockRole: classifyBlockOrderRole(m),
                bowlingFocus: classifyBlockBowlingFocus(m)
              });
              const pSum = document.createElement('div');
              pSum.className = 'kpi-sub';
              pSum.textContent = previewPlan.summary;
              rotBody.appendChild(pSum);
              if (previewPlan.rounds.length) {
                rotBody.appendChild(buildTableEl(previewPlan));
              }

              const saveRow = document.createElement('div');
              saveRow.className = 'btn-group';
              const svRotBtn = document.createElement('button');
              svRotBtn.type = 'button';
              svRotBtn.className = 'btn btn-primary btn-sm';
              svRotBtn.textContent = 'Save Rotation Schedule';
              svRotBtn.disabled = !previewPlan.rounds.length;
              svRotBtn.addEventListener('click', async () => {
                const nextMods = mods.map((x, i) => (i === idx ? { ...x, rotationPlan: previewPlan } : x));
                await saveModules(nextMods, `Saved ${previewPlan.rounds.length}-round rotation schedule`);
              });
              saveRow.appendChild(svRotBtn);
              if (hasSavedRot) {
                const cBtn = document.createElement('button');
                cBtn.type = 'button';
                cBtn.className = 'btn btn-sm';
                cBtn.textContent = 'Cancel';
                cBtn.addEventListener('click', () => {
                  editingRot = false;
                  renderRotBody();
                });
                saveRow.appendChild(cBtn);
              }
              rotBody.appendChild(saveRow);
            };

            renderRotBody();
            rotDet.appendChild(rotBody);
            toggleRow.appendChild(rotDet);
          }

          if (toggleRow.children.length) {
            card.appendChild(toggleRow);
          }

          const acts = document.createElement('div');
          acts.className = 'plan-card-actions';
          const lActs = document.createElement('div');
          lActs.className = 'btn-group';
          const rebuildRotForDur = (modObj, newDur) => {
            if (!modObj?.rotationPlan?.players?.length) return modObj.rotationPlan || null;
            const roleMaps = buildTeamRoleMaps(activeTeam, activeDetail, modObj.rotationPlan.players);
            return buildNetRotationSchedule({
              players: modObj.rotationPlan.players,
              bowlerRoles: { ...roleMaps.bowlRoles, ...(activeSess.battingScheduleMeta?.bowlerRoles || {}) },
              durationMin: newDur,
              mode: modObj.rotationPlan.mode,
              nets: modObj.rotationPlan.nets,
              padUpLeadMin: modObj.rotationPlan.padUpLeadMin || 3,
              blockRole: modObj.rotationPlan.blockRole || classifyBlockOrderRole(modObj),
              bowlingFocus: modObj.rotationPlan.bowlingFocus || classifyBlockBowlingFocus(modObj)
            });
          };
          const minus5 = document.createElement('button');
          minus5.type = 'button';
          minus5.className = 'btn';
          minus5.textContent = '-5m';
          minus5.disabled = dur <= 5;
          minus5.addEventListener('click', () => {
            const nd = Math.max(5, dur - 5);
            const nextMods = mods.map((x, i) => (i === idx ? { ...x, durationMin: nd, rotationPlan: rebuildRotForDur(x, nd) } : x));
            saveModules(nextMods, '');
          });
          const plus5 = document.createElement('button');
          plus5.type = 'button';
          plus5.className = 'btn';
          plus5.textContent = '+5m';
          plus5.addEventListener('click', () => {
            const nd = Math.min(90, dur + 5);
            const nextMods = mods.map((x, i) => (i === idx ? { ...x, durationMin: nd, rotationPlan: rebuildRotForDur(x, nd) } : x));
            saveModules(nextMods, '');
          });
          lActs.append(minus5, plus5);

          if (timeline.coachesCount > 1 || tlItem.track !== 'all') {
            const qTrk = document.createElement('select');
            qTrk.className = 'ctrl-select';
            qTrk.style.cssText = 'padding:3px 6px; font-size:0.75rem; width:auto;';
            qTrk.title = 'Assign coach track';
            for (const tk of getAvailableTracks(Math.max(timeline.coachesCount, 2))) {
              const o = document.createElement('option');
              o.value = tk;
              o.textContent = COACH_TRACK_META[tk]?.label || tk;
              if (tlItem.track === tk) o.selected = true;
              qTrk.appendChild(o);
            }
            qTrk.addEventListener('change', () => {
              const nextTrack = qTrk.value;
              const nextMods = mods.map((x, i) => (i === idx ? {
                ...x,
                track: nextTrack,
                startMin: nextTrack !== 'all' ? tlItem.startMin : x.startMin,
                pod: nextTrack === 'all' ? 'All' : (x.pod && x.pod !== 'All' ? x.pod : (nextTrack === 'coach_1' ? 'Pod A -> B' : 'Pod B -> A'))
              } : x));
              saveModules(nextMods, '');
            });

            const qPod = document.createElement('select');
            qPod.className = 'ctrl-select';
            qPod.style.cssText = 'padding:3px 6px; font-size:0.75rem; width:auto;';
            qPod.title = 'Assign squad pod';
            for (const pk of POD_OPTIONS) {
              const o = document.createElement('option');
              o.value = pk;
              o.textContent = pk;
              if (tlItem.pod === pk) o.selected = true;
              qPod.appendChild(o);
            }
            qPod.addEventListener('change', () => {
              const nextMods = mods.map((x, i) => (i === idx ? { ...x, pod: qPod.value } : x));
              saveModules(nextMods, '');
            });
            lActs.append(qTrk, qPod);
          }

          const isPickerSwap = ch.drillPicker?.targetModId === m.id && ch.drillPicker?.mode === 'swap';
          const isPickerInsert = ch.drillPicker?.targetModId === m.id && ch.drillPicker?.mode === 'insert_after';

          const swapBtn = document.createElement('button');
          swapBtn.type = 'button';
          swapBtn.className = `btn${isPickerSwap ? ' btn-primary' : ''}`;
          swapBtn.textContent = isPickerSwap ? 'Close Swap' : 'Swap Drill';
          swapBtn.title = `Replace "${m.title}" in place with another drill from the library`;
          swapBtn.addEventListener('click', () => {
            ch.addingCustomBlock = false;
            ch.editingModuleId = '';
            ch.drillPicker = isPickerSwap ? null : {
              mode: 'swap',
              targetModId: m.id,
              targetIdx: idx,
              search: '',
              category: m.category && m.category !== 'transition' ? m.category : 'all',
              matchVenue: Boolean(activeSess.venue),
              keepDuration: true
            };
            render();
          });

          const insBtn = document.createElement('button');
          insBtn.type = 'button';
          insBtn.className = `btn${isPickerInsert ? ' btn-primary' : ''}`;
          insBtn.textContent = isPickerInsert ? 'Close Insert' : '+ Insert After';
          insBtn.title = `Insert a library or custom drill immediately after "${m.title}"`;
          insBtn.addEventListener('click', () => {
            ch.addingCustomBlock = false;
            ch.editingModuleId = '';
            ch.drillPicker = isPickerInsert ? null : {
              mode: 'insert_after',
              targetModId: m.id,
              targetIdx: idx,
              search: '',
              category: 'all',
              matchVenue: Boolean(activeSess.venue),
              keepDuration: false
            };
            render();
          });

          const parBtn = document.createElement('button');
          parBtn.type = 'button';
          parBtn.className = 'btn';
          parBtn.textContent = '+ Run Parallel';
          parBtn.title = `Add another coach station starting at ${startStr} alongside "${m.title}"`;
          parBtn.addEventListener('click', () => {
            ch.drillPicker = null;
            ch.addingCustomBlock = true;
            ch.editingModuleId = '';
            ch.customBlockDefaults = {
              startMin: tlItem.startMin,
              durationMin: dur,
              track: tlItem.track === 'coach_2' ? 'coach_1' : 'coach_2',
              pod: tlItem.pod === 'Pod B -> A' ? 'Pod A -> B' : 'Pod B -> A',
              category: m.category === 'batting' ? 'fielding' : 'batting'
            };
            render();
          });
          lActs.append(swapBtn, insBtn, parBtn);

          const rActs = document.createElement('div');
          rActs.className = 'btn-group';
          const up = document.createElement('button');
          up.type = 'button';
          up.className = 'btn';
          up.textContent = '↑';
          up.disabled = idx === 0;
          up.addEventListener('click', () => {
            const next = [...mods];
            const tmp = next[idx - 1];
            next[idx - 1] = next[idx];
            next[idx] = tmp;
            saveModules(next, '');
          });
          const dn = document.createElement('button');
          dn.type = 'button';
          dn.className = 'btn';
          dn.textContent = '↓';
          dn.disabled = idx === mods.length - 1;
          dn.addEventListener('click', () => {
            const next = [...mods];
            const tmp = next[idx + 1];
            next[idx + 1] = next[idx];
            next[idx] = tmp;
            saveModules(next, '');
          });
          const edBtn = document.createElement('button');
          edBtn.type = 'button';
          edBtn.className = 'btn';
          edBtn.textContent = 'Edit';
          edBtn.addEventListener('click', () => {
            ch.drillPicker = null;
            ch.editingModuleId = m.id;
            ch.addingCustomBlock = false;
            render();
          });
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'btn btn-danger-soft';
          rmBtn.textContent = 'Remove';
          rmBtn.addEventListener('click', () => {
            if (ch.drillPicker?.targetModId === m.id) ch.drillPicker = null;
            saveModules(mods.filter((_, i) => i !== idx), 'Block removed');
          });
          rActs.append(up, dn, edBtn, rmBtn);
          acts.append(lActs, rActs);
          card.appendChild(acts);
          if (ch.drillPicker && ch.drillPicker.targetModId === m.id) {
            card.appendChild(renderInlineDrillPicker(ch.drillPicker, tlItem, idx));
          }
          winContainer.appendChild(card);
        });
        }
        sheet.appendChild(modList);
      }

      // Archived Prep Notes & Post-Session Review for this dated session
      const notesGrid = document.createElement('div');
      notesGrid.className = 'coaching-notes-grid';

      const prepBox = document.createElement('div');
      prepBox.className = 'ai-field';
      const prepHead = document.createElement('div');
      prepHead.className = 'expand-top-row';
      const prepLbl = document.createElement('span');
      prepLbl.className = 'section-label';
      prepLbl.textContent = `Session Prep Notes (${activeSess.date})`;
      const prepHint = document.createElement('span');
      prepHint.className = 'kpi-sub';
      prepHint.textContent = 'Archived record of what guided this session.';
      prepHead.append(prepLbl, prepHint);
      const prepTa = document.createElement('textarea');
      prepTa.className = 'comment-textarea';
      prepTa.rows = 3;
      prepTa.placeholder = 'Goals and notes that guided this session...';
      prepTa.value = activeSess.prepNotes || '';
      const prepSave = document.createElement('button');
      prepSave.type = 'button';
      prepSave.className = 'btn';
      prepSave.style.alignSelf = 'flex-start';
      prepSave.textContent = 'Save Prep Notes';
      prepSave.addEventListener('click', async () => {
        const nextSessions = activeTeam.trainingSessions.map((s) => (
          s.id === activeSess.id ? { ...s, prepNotes: prepTa.value.trim() } : s
        ));
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
          upsertTeamLocal(saved);
          onToast?.('Session prep notes saved');
          render();
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      });
      prepBox.append(prepHead, prepTa, prepSave);

      const revBox = document.createElement('div');
      revBox.className = 'ai-field';
      const revHead = document.createElement('div');
      revHead.className = 'expand-top-row';
      const revLbl = document.createElement('span');
      revLbl.className = 'section-label';
      revLbl.textContent = `Post-Session Review (${activeSess.date})`;
      const revHint = document.createElement('span');
      revHint.className = 'kpi-sub';
      revHint.textContent = 'Auto-fed into next AI Draft.';
      revHead.append(revLbl, revHint);
      const revTa = document.createElement('textarea');
      revTa.className = 'comment-textarea';
      revTa.rows = 3;
      revTa.placeholder = 'What worked well? What to carry forward to next week?';
      revTa.value = activeSess.reviewNotes || '';
      const revSave = document.createElement('button');
      revSave.type = 'button';
      revSave.className = 'btn';
      revSave.style.alignSelf = 'flex-start';
      revSave.textContent = 'Save Review Notes';
      revSave.addEventListener('click', async () => {
        const nextSessions = activeTeam.trainingSessions.map((s) => (
          s.id === activeSess.id ? { ...s, reviewNotes: revTa.value.trim() } : s
        ));
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
          upsertTeamLocal(saved);
          onToast?.('Review notes saved');
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      });
      revBox.append(revHead, revTa, revSave);

      notesGrid.append(prepBox, revBox);
      sheet.appendChild(notesGrid);
      main.appendChild(sheet);
    } else if (ch.showSessions) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No training sessions planned for this team yet. Click "+ New Session" or "AI Draft Session" above.';
      main.appendChild(emp);
    }

    return main;
  }

  function renderLibraryTab() {
    const wrap = document.createElement('div');
    wrap.className = 'coaching-main';

    const activeTeam = getSelectedTeam();
    const activeSess = getSelectedSession(activeTeam);
    if (activeTeam) {
      const ctxBar = document.createElement('div');
      ctxBar.className = 'coaching-ctx-banner';
      const txt = document.createElement('span');
      txt.textContent = activeSess
        ? `Adding drills to: ${activeTeam.name} · ${activeSess.date}${activeSess.title ? ` (${activeSess.title})` : ''}`
        : `Active team: ${activeTeam.name} (adding a drill will create a session for today)`;
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'btn';
      backBtn.textContent = 'Back to Session Plan';
      backBtn.addEventListener('click', () => {
        ch.subTab = 'teams';
        render();
      });
      ctxBar.append(txt, backBtn);
      wrap.appendChild(ctxBar);
    }

    // Filter Toolbar
    const bar = document.createElement('div');
    bar.className = 'explorer-bar';
    const controls = document.createElement('div');
    controls.className = 'explorer-controls';

    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'ctrl-input explorer-search';
    searchIn.placeholder = 'Search drills by title, setup, cues, source...';
    searchIn.value = ch.libSearch;
    searchIn.addEventListener('input', () => {
      const pos = searchIn.selectionStart;
      ch.libSearch = searchIn.value;
      render();
      const next = container.querySelector('.explorer-search');
      if (next) {
        next.focus();
        try { next.setSelectionRange(pos, pos); } catch {}
      }
    });

    const catSel = document.createElement('select');
    catSel.className = 'ctrl-select';
    const allC = document.createElement('option');
    allC.value = 'all';
    allC.textContent = 'All Categories';
    catSel.appendChild(allC);
    for (const [k, m] of Object.entries(TTP_CATEGORY_META)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = m.label;
      if (ch.libCategory === k) o.selected = true;
      catSel.appendChild(o);
    }
    catSel.addEventListener('change', () => { ch.libCategory = catSel.value; render(); });

    const venSel = document.createElement('select');
    venSel.className = 'ctrl-select';
    const allV = document.createElement('option');
    allV.value = 'all';
    allV.textContent = 'All Venues';
    venSel.appendChild(allV);
    for (const [k, txt] of Object.entries(TTP_VENUE_LABELS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = txt;
      if (ch.libVenue === k) o.selected = true;
      venSel.appendChild(o);
    }
    venSel.addEventListener('change', () => { ch.libVenue = venSel.value; render(); });

    const lvlSel = document.createElement('select');
    lvlSel.className = 'ctrl-select';
    const allL = document.createElement('option');
    allL.value = 'all';
    allL.textContent = 'All Levels';
    lvlSel.appendChild(allL);
    for (const [k, txt] of Object.entries(TTP_LEVEL_LABELS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = txt;
      if (ch.libLevel === k) o.selected = true;
      lvlSel.appendChild(o);
    }
    lvlSel.addEventListener('change', () => { ch.libLevel = lvlSel.value; render(); });

    const custBtn = document.createElement('button');
    custBtn.type = 'button';
    custBtn.className = `btn${ch.libCustomOnly ? ' btn-primary' : ''}`;
    custBtn.textContent = `Custom Only (${ch.customDrills.length})`;
    custBtn.addEventListener('click', () => { ch.libCustomOnly = !ch.libCustomOnly; render(); });

    const addDrillBtn = document.createElement('button');
    addDrillBtn.type = 'button';
    addDrillBtn.className = `btn${ch.addingCustomDrill ? '' : ' btn-primary'}`;
    addDrillBtn.textContent = ch.addingCustomDrill ? 'Cancel' : '+ Add Custom Drill';
    addDrillBtn.addEventListener('click', () => { ch.addingCustomDrill = !ch.addingCustomDrill; render(); });

    controls.append(searchIn, catSel, venSel, lvlSel, custBtn, addDrillBtn);
    bar.appendChild(controls);
    wrap.appendChild(bar);

    if (ch.addingCustomDrill) {
      const form = document.createElement('form');
      form.className = 'plan-form';
      const fg = document.createElement('div');
      fg.className = 'plan-form-grid';

      const tIn = document.createElement('input');
      tIn.type = 'text';
      tIn.className = 'ctrl-input';
      tIn.placeholder = 'Drill name';
      tIn.required = true;
      const tw = document.createElement('label');
      tw.className = 'ai-field';
      const tl = document.createElement('span');
      tl.className = 'section-label';
      tl.textContent = 'Title';
      tw.append(tl, tIn);

      const cSel = document.createElement('select');
      cSel.className = 'ctrl-select';
      for (const [k, m] of Object.entries(TTP_CATEGORY_META)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = m.label;
        cSel.appendChild(o);
      }
      const cw = document.createElement('label');
      cw.className = 'ai-field';
      const cl = document.createElement('span');
      cl.className = 'section-label';
      cl.textContent = 'Category';
      cw.append(cl, cSel);

      const dIn = document.createElement('input');
      dIn.type = 'number';
      dIn.min = '5';
      dIn.max = '90';
      dIn.step = '5';
      dIn.className = 'ctrl-input';
      dIn.value = '15';
      const dw = document.createElement('label');
      dw.className = 'ai-field';
      const dl = document.createElement('span');
      dl.className = 'section-label';
      dl.textContent = 'Duration (min)';
      dw.append(dl, dIn);

      const pIn = document.createElement('input');
      pIn.type = 'text';
      pIn.className = 'ctrl-input';
      pIn.placeholder = 'e.g. Pairs or 6–10';
      const pw = document.createElement('label');
      pw.className = 'ai-field';
      const pl = document.createElement('span');
      pl.className = 'section-label';
      pl.textContent = 'Players';
      pw.append(pl, pIn);

      const eqIn = document.createElement('input');
      eqIn.type = 'text';
      eqIn.className = 'ctrl-input';
      eqIn.placeholder = 'Cones, balls, stumps';
      const ew = document.createElement('label');
      ew.className = 'ai-field';
      const el = document.createElement('span');
      el.className = 'section-label';
      el.textContent = 'Equipment';
      ew.append(el, eqIn);

      const cuIn = document.createElement('input');
      cuIn.type = 'text';
      cuIn.className = 'ctrl-input';
      cuIn.placeholder = 'Short external cues';
      const cuw = document.createElement('label');
      cuw.className = 'ai-field';
      const cul = document.createElement('span');
      cul.className = 'section-label';
      cul.textContent = 'Coaching Cues';
      cuw.append(cul, cuIn);

      const mIn = document.createElement('input');
      mIn.type = 'url';
      mIn.className = 'ctrl-input';
      mIn.placeholder = 'https://... (diagram image or YouTube/video link)';
      const mw = document.createElement('label');
      mw.className = 'ai-field';
      const ml = document.createElement('span');
      ml.className = 'section-label';
      ml.textContent = 'Visual / Video URL (optional)';
      mw.append(ml, mIn);

      fg.append(tw, cw, dw, pw, ew, cuw, mw);

      const sTa = document.createElement('textarea');
      sTa.className = 'comment-textarea';
      sTa.rows = 2;
      sTa.placeholder = 'Setup & rules...';

      const venueSet = new Set(['nets', 'oval']);
      const levelSet = new Set(['junior', 'youth', 'senior']);
      const tagRow = document.createElement('div');
      tagRow.className = 'coaching-inline-row';
      for (const [k, txt] of Object.entries(TTP_VENUE_LABELS)) {
        const l = document.createElement('label');
        l.className = 'split-check-label';
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.checked = venueSet.has(k);
        c.addEventListener('change', () => { c.checked ? venueSet.add(k) : venueSet.delete(k); });
        l.append(c, document.createTextNode(txt));
        tagRow.appendChild(l);
      }
      for (const [k, txt] of Object.entries(TTP_LEVEL_LABELS)) {
        const l = document.createElement('label');
        l.className = 'split-check-label';
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.checked = levelSet.has(k);
        c.addEventListener('change', () => { c.checked ? levelSet.add(k) : levelSet.delete(k); });
        l.append(c, document.createTextNode(txt));
        tagRow.appendChild(l);
      }

      const svRow = document.createElement('div');
      svRow.className = 'btn-group';
      const svBtn = document.createElement('button');
      svBtn.type = 'submit';
      svBtn.className = 'btn btn-primary';
      svBtn.textContent = 'Save Custom Drill';
      svRow.appendChild(svBtn);

      form.append(fg, sTa, tagRow, svRow);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!tIn.value.trim()) return;
        const item = {
          id: makeId('cust'),
          title: tIn.value.trim(),
          category: cSel.value,
          durationMin: Math.max(5, Number(dIn.value) || 15),
          players: pIn.value.trim() || 'Squad',
          equipment: eqIn.value.trim(),
          setup: sTa.value.trim(),
          cues: cuIn.value.trim(),
          mediaUrl: mIn.value.trim(),
          venues: Array.from(venueSet),
          levels: Array.from(levelSet),
          source: 'Custom',
          isCustom: true
        };
        try {
          const next = [item, ...ch.customDrills];
          await saveCustomDrillLibrary(next);
          ch.customDrills = next;
          ch.addingCustomDrill = false;
          onToast?.(`Saved "${item.title}" to custom library`);
          render();
        } catch (err) {
          onToast?.(`Could not save custom drill: ${err.message}`);
        }
      });
      wrap.appendChild(form);
    }

    const customItems = ch.customDrills.map((d) => ({
      ...d,
      category: String(d.category || 'batting').toLowerCase(),
      venues: Array.isArray(d.venues) ? d.venues : ['nets', 'oval'],
      levels: Array.isArray(d.levels) ? d.levels : ['junior', 'youth', 'senior'],
      durationMin: Number(d.durationMin) || 15,
      isCustom: true
    }));
    const allDrills = ch.libCustomOnly ? customItems : [...customItems, ...COACH_TRAINING_LIBRARY];
    const q = ch.libSearch.trim().toLowerCase();
    const filtered = allDrills.filter((d) => {
      if (ch.libCategory !== 'all' && d.category !== ch.libCategory) return false;
      if (ch.libVenue !== 'all' && !(d.venues || []).includes(ch.libVenue)) return false;
      if (ch.libLevel !== 'all' && !(d.levels || []).includes(ch.libLevel)) return false;
      if (q) {
        const hay = `${d.title} ${d.equipment || ''} ${d.setup || ''} ${d.cues || ''} ${d.cue || ''} ${d.source || ''}`.toLowerCase();
        if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });

    if (!filtered.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No drills match the current filters.';
      wrap.appendChild(emp);
      return wrap;
    }

    const grid = document.createElement('div');
    grid.className = 'coaching-drill-grid';
    const studioPlayer = ch.appState?.selectedPlayer || '';
    for (const d of filtered) {
      const card = document.createElement('div');
      card.className = `plan-card drill-lib-card drill-collapsed cat-${String(d.category || 'batting').toLowerCase()}`;

      const hasDetails = Boolean(
        (d.venues && d.venues.length) || d.players || d.equipment || d.setup || d.cues || d.cue || d.mediaUrl
      );

      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'finding-top drill-card-head-btn';
      head.setAttribute('aria-expanded', 'false');
      head.title = hasDetails ? 'Tap to expand drill diagram, setup and cues' : d.title;

      const titleWrap = document.createElement('span');
      titleWrap.className = 'drill-card-title-wrap';
      const chev = document.createElement('span');
      chev.className = 'drill-card-chev';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = '▸';
      const title = document.createElement('span');
      title.className = 'drill-name';
      title.textContent = d.title;
      titleWrap.append(chev, title);

      const badges = document.createElement('span');
      badges.className = 'finding-top-meta';
      const cm = TTP_CATEGORY_META[d.category] || { label: d.category, cls: 'pill' };
      const cp = document.createElement('span');
      cp.className = `pill ${cm.cls}`;
      cp.textContent = cm.label;
      const km = TTP_KIT_META[inferDrillKitLevel(d)] || TTP_KIT_META.none;
      const kp = document.createElement('span');
      kp.className = `pill ${km.cls}`;
      kp.textContent = km.label;
      const ap = document.createElement('span');
      ap.className = 'pill';
      ap.textContent = formatDrillAgeBadge(d.levels);
      ap.title = (d.levels || []).map((lv) => TTP_LEVEL_LABELS[lv] || lv).join(' · ');
      const dp = document.createElement('span');
      dp.className = 'pill';
      dp.textContent = `${d.durationMin}m`;
      const sp = document.createElement('span');
      sp.className = `pill ${d.isCustom ? 'pill-batting' : ''}`;
      sp.textContent = d.isCustom ? 'Custom' : (d.source || 'Library');
      badges.append(cp, kp, ap, dp, sp);
      head.append(titleWrap, badges);
      card.appendChild(head);

      const detailsBox = document.createElement('div');
      detailsBox.className = 'drill-card-details';
      const visualSlot = document.createElement('div');
      visualSlot.className = 'drill-visual-slot';
      let visualMounted = false;
      const metaBits = [
        (d.levels || []).map((lv) => TTP_LEVEL_LABELS[lv] || lv).join(' · '),
        (d.venues || []).map((v) => TTP_VENUE_LABELS[v] || v).join(' / '),
        d.players || ''
      ].filter(Boolean).join(' · ');
      if (metaBits) {
        const mt = document.createElement('div');
        mt.className = 'finding-meta';
        mt.textContent = metaBits;
        detailsBox.appendChild(mt);
      }
      detailsBox.appendChild(visualSlot);
      if (d.equipment) {
        const eq = document.createElement('div');
        eq.className = 'finding-meta';
        eq.textContent = `Equipment: ${d.equipment}`;
        detailsBox.appendChild(eq);
      }
      if (d.setup) {
        const st = document.createElement('div');
        st.className = 'kpi-sub';
        st.textContent = d.setup;
        detailsBox.appendChild(st);
      }
      if (d.cues || d.cue) {
        const cue = document.createElement('div');
        cue.className = 'plan-cue';
        cue.textContent = `Cues: ${d.cues || d.cue}`;
        detailsBox.appendChild(cue);
      }
      if (hasDetails) {
        card.appendChild(detailsBox);
        head.addEventListener('click', () => {
          const isCollapsed = card.classList.toggle('drill-collapsed');
          head.setAttribute('aria-expanded', String(!isCollapsed));
          chev.textContent = isCollapsed ? '▸' : '▾';
          if (!isCollapsed && !visualMounted) {
            visualMounted = true;
            const aid = buildDrillVisualAid(d);
            if (aid) visualSlot.appendChild(aid);
          }
        });
      } else {
        chev.style.display = 'none';
      }

      const acts = document.createElement('div');
      acts.className = 'plan-card-actions';
      const lActs = document.createElement('div');
      lActs.className = 'btn-group';
      const addSessBtn = document.createElement('button');
      addSessBtn.type = 'button';
      addSessBtn.className = 'btn btn-primary';
      addSessBtn.textContent = '+ Add to Session';
      addSessBtn.addEventListener('click', () => addDrillModuleToActiveSession(d));
      lActs.appendChild(addSessBtn);

      if (studioPlayer) {
        const assignBtn = document.createElement('button');
        assignBtn.type = 'button';
        assignBtn.className = 'btn';
        assignBtn.textContent = `+ Assign to ${studioPlayer.split(' ')[0]}`;
        assignBtn.title = `Add this drill to ${studioPlayer}'s individual Training Plan`;
        assignBtn.addEventListener('click', () => {
          onAssignDrillToPlayer?.({
            name: d.title,
            category: d.category,
            why: d.setup || '',
            cue: d.cues || d.cue || '',
            volume: `${d.durationMin} min`
          }, d.category);
        });
        lActs.appendChild(assignBtn);
      }
      acts.appendChild(lActs);

      if (d.isCustom) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-soft';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          if (!(await confirmDialog(`Delete custom drill "${d.title}"?`, { danger: true, title: 'Delete Custom Drill' }))) return;
          const next = ch.customDrills.filter((x) => x.id !== d.id);
          await saveCustomDrillLibrary(next);
          ch.customDrills = next;
          onToast?.('Custom drill deleted');
          render();
        });
        acts.appendChild(delBtn);
      }
      card.appendChild(acts);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  function renderPhilosophyTab() {
    const panel = document.createElement('div');
    panel.className = 'brief-expand-panel';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.style.fontSize = '1rem';
    title.textContent = 'Coaching Philosophy & AI Directives';
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = 'Guides Gemini clip analysis, Session Summaries, and AI Team Session Drafts. Synced via Supabase.';
    titleWrap.append(title, sub);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = ch.philSaving ? 'Saving...' : 'Save Philosophy';
    saveBtn.disabled = ch.philSaving;
    saveBtn.addEventListener('click', async () => {
      ch.philSaving = true;
      render();
      try {
        const saved = await saveCoachingPhilosophy(ch.philDraft);
        ch.philosophy = saved;
        ch.philDraft = { ...saved };
        onToast?.('Coaching philosophy saved to Supabase');
      } catch (err) {
        onToast?.(`Save failed: ${err.message}`);
      } finally {
        ch.philSaving = false;
        render();
      }
    });
    head.append(titleWrap, saveBtn);
    panel.appendChild(head);

    // Preset Cards
    const pRow = document.createElement('div');
    pRow.className = 'philosophy-presets';
    for (const [key, preset] of Object.entries(COACHING_PHILOSOPHY_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = ch.philDraft.presetName === preset.presetName;
      btn.className = `btn${active ? ' btn-primary' : ''}`;
      btn.textContent = preset.presetName;
      btn.addEventListener('click', () => {
        ch.philDraft = {
          ...ch.philDraft,
          ...preset
        };
        render();
      });
      btn.dataset.preset = key;
      pRow.appendChild(btn);
    }
    panel.appendChild(pRow);

    // Grouped Select Fields
    const groups = ['Batting', 'Bowling', 'Training & Feedback', 'Match Approach'];
    for (const grp of groups) {
      const gLbl = document.createElement('span');
      gLbl.className = 'section-label';
      gLbl.textContent = grp;
      panel.appendChild(gLbl);
      const grid = document.createElement('div');
      grid.className = 'philosophy-grid';
      for (const field of PHILOSOPHY_FIELDS.filter((f) => f.group === grp)) {
        const wrap = document.createElement('label');
        wrap.className = 'ai-field';
        const lbl = document.createElement('span');
        lbl.className = 'finding-meta';
        lbl.textContent = field.label;
        const sel = document.createElement('select');
        sel.className = 'ctrl-select';
        for (const [val, txt] of field.options) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          if (ch.philDraft[field.key] === val) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener('change', () => {
          ch.philDraft[field.key] = sel.value;
          ch.philDraft.presetName = 'Custom';
        });
        wrap.append(lbl, sel);
        grid.appendChild(wrap);
      }
      panel.appendChild(grid);
    }

    const tradeLbl = document.createElement('label');
    tradeLbl.className = 'split-check-label';
    const tradeChk = document.createElement('input');
    tradeChk.type = 'checkbox';
    tradeChk.checked = Boolean(ch.philDraft.flagTradeoffs);
    tradeChk.addEventListener('change', () => {
      ch.philDraft.flagTradeoffs = tradeChk.checked;
    });
    tradeLbl.append(tradeChk, document.createTextNode('Ask AI to flag biomechanical trade-offs (e.g. power vs consistency, pace vs load safety)'));
    panel.appendChild(tradeLbl);

    const dirWrap = document.createElement('label');
    dirWrap.className = 'ai-field';
    const dirLbl = document.createElement('span');
    dirLbl.className = 'section-label';
    dirLbl.textContent = 'Custom AI Directives';
    const dirTa = document.createElement('textarea');
    dirTa.className = 'comment-textarea';
    dirTa.rows = 4;
    dirTa.placeholder = 'e.g. Never suggest drastic grip changes mid-season. Prioritize head stability, enjoyment, and CA junior bowling caps.';
    dirTa.value = ch.philDraft.customDirectives || '';
    dirTa.addEventListener('input', () => {
      ch.philDraft.customDirectives = dirTa.value;
    });
    dirWrap.append(dirLbl, dirTa);
    panel.appendChild(dirWrap);

    return panel;
  }

  function render() {
    container.innerHTML = '';
    const shell = document.createElement('section');
    shell.className = 'coaching-shell';

    const head = document.createElement('div');
    head.className = 'coaching-head';

    const seg = document.createElement('div');
    seg.className = 'segmented';
    const pinnedCount = ch.teams.filter((t) => t.isFavorite || !t.isPlayCricket).length;
    for (const [val, lbl] of [
      ['teams', `Teams & Plans (${pinnedCount})`],
      ['explorer', 'Match Explorer']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${ch.subTab === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        ch.subTab = val;
        if (val === 'explorer') matchExplorer.ensureLoaded();
        render();
      });
      seg.appendChild(b);
    }

    const headLeft = document.createElement('div');
    headLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    headLeft.appendChild(seg);
    if (ch.subTab === 'library' || ch.subTab === 'philosophy') {
      const ctxPill = document.createElement('span');
      ctxPill.className = 'pill pill-accent';
      ctxPill.textContent = ch.subTab === 'library'
        ? `Settings · Drill Library (${COACH_TRAINING_LIBRARY.length + ch.customDrills.length})`
        : 'Settings · Coaching Philosophy & AI';
      headLeft.appendChild(ctxPill);
    }

    const rActs = document.createElement('div');
    rActs.className = 'btn-group';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'btn';
    refBtn.textContent = ch.loading ? 'Syncing...' : 'Refresh Coaching';
    refBtn.disabled = ch.loading;
    refBtn.addEventListener('click', refresh);
    rActs.appendChild(refBtn);

    head.append(headLeft, rActs);
    shell.appendChild(head);

    if (ch.subTab === 'teams') shell.appendChild(renderTeamsTab());
    else if (ch.subTab === 'explorer') shell.appendChild(matchExplorer.render());
    else if (ch.subTab === 'library') shell.appendChild(renderLibraryTab());
    else shell.appendChild(renderPhilosophyTab());

    container.appendChild(shell);
  }

  function openSubTab(tab, { prompt = '', autoRun = false } = {}) {
    const allowed = new Set(['teams', 'explorer', 'library', 'philosophy']);
    const next = allowed.has(tab) ? tab : 'teams';
    ch.subTab = next;
    if (next === 'explorer') {
      matchExplorer.ensureLoaded();
      if (prompt) matchExplorer.setPrompt(prompt, autoRun);
    }
    render();
  }

  function setContext({ state } = {}) {
    ch.appState = state;
    if (!ch.loaded && !ch.loading) {
      refresh();
    } else {
      render();
    }
  }

  function reset() {
    ch.loaded = false;
    ch.loading = false;
    ch.teams = [];
    ch.seasons = [];
    ch.customDrills = [];
    ch.philosophy = { ...DEFAULT_COACHING_PHILOSOPHY };
    ch.philDraft = { ...DEFAULT_COACHING_PHILOSOPHY };
    ch.teamDetails.clear();
    ch.selectedTeamKey = '';
    ch.selectedSessionId = '';
    ch.editingTeam = null;
    ch.addingSession = false;
    ch.aiDraftOpen = false;
    ch.aiDraftResult = null;
    ch.loadingDetailKey = '';
    matchExplorer.reset();
    clearCoachTeamDetailCache();
    container.innerHTML = '';
  }

  return { setContext, openSubTab, refresh, render, reset };
}
