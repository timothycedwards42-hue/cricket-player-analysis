import { confirmDialog, promptDialog } from '../ui/dialogs.js';
import {
  MATCH_FORMAT_PRESETS,
  DEFAULT_MATCH_CHECKLIST,
  createMatchRecord,
  computeInningsStats
} from './scorebookEngine.js';
import {
  formatBallsToOvers,
  summarizeDeliveries,
  isStage1MatchFeed,
  computeStage1InningsDisplay,
  getLocalIsoDate,
  classifyMatchState,
  fetchTeamPlayCricketMatches,
  fetchTeamSeasonRoster,
  fetchLiveMatchFeed,
  computeBowlingSpellsPlan
} from './liveFeedEngine.js';

const ROSTER_CACHE_KEY = 'cpa_field_season_rosters_v1';

function readCachedRoster(teamName) {
  try {
    const raw = localStorage.getItem(ROSTER_CACHE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    const key = String(teamName || '').trim().toLowerCase();
    return Array.isArray(obj?.[key]) ? obj[key] : null;
  } catch {
    return null;
  }
}

function writeCachedRoster(teamName, names) {
  try {
    const key = String(teamName || '').trim().toLowerCase();
    if (!key) return;
    const raw = localStorage.getItem(ROSTER_CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    obj[key] = Array.isArray(names) ? names : [];
    localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify(obj));
  } catch {}
}

function getTodayISO() {
  return new Date().toISOString().slice(0, 10);
}

function inferFormatIdFromFixture(fx) {
  const hay = `${fx?.grade || ''} ${fx?.team || ''} ${fx?.opponent || ''}`;
  if (/\b(stage\s*1|s1|u10|u11|t20|20\s*over)\b/i.test(hay)) return 't20';
  if (/\b(30\s*over|u12)\b/i.test(hay)) return 'sca_u12_30';
  if (/\b(40\s*over|u13|u14|u15)\b/i.test(hay)) return 'sca_u14_40';
  if (/\b(50\s*over|one\s*day)\b/i.test(hay)) return 'od_50';
  return MATCH_FORMAT_PRESETS[0]?.id || 'sca_u14_40';
}

function getSquadNames(team, seasonRoster = [], match = null) {
  const fromSeason = Array.isArray(seasonRoster) ? seasonRoster : [];
  const fromTeam = Array.isArray(team?.players) ? team.players : [];
  const fromCustom = Array.isArray(match?.customPlayers) ? match.customPlayers : [];
  const fromSelected = Array.isArray(match?.selectedPlayers) ? match.selectedPlayers : [];
  const seen = new Set();
  const out = [];
  for (const nm of [...fromSeason, ...fromTeam, ...fromCustom, ...fromSelected]) {
    const clean = String(nm || '').trim();
    const low = clean.toLowerCase();
    if (!clean || seen.has(low)) continue;
    seen.add(low);
    out.push(clean);
  }
  return out;
}

export function createGameDayPanel(container, {
  getState,
  onSelectMatch,
  onSaveMatch,
  onOpenScorebook,
  onToast
} = {}) {
  const local = {
    teamName: '',
    creating: false,
    importingUpcoming: false,
    rosterLoadingKey: '',
    seasonRosterByTeam: new Map(),
    spellsOpen: true,
    newSpellBowler: '',
    newSpellOvers: 2,
    checklistOpen: true,
    rotationOpen: true,
    liveLoading: false,
    liveMatch: null,
    liveFeed: null,
    liveTeamKey: '',
    liveError: ''
  };

  function getLoadedSeasonRoster(teamName) {
    const key = String(teamName || '').trim().toLowerCase();
    if (!key) return [];
    if (local.seasonRosterByTeam.has(key)) {
      return local.seasonRosterByTeam.get(key) || [];
    }
    const cached = readCachedRoster(key);
    return Array.isArray(cached) ? cached : [];
  }

  async function ensureSeasonRoster(team, { force = false } = {}) {
    const name = String(team?.name || '').trim();
    const key = name.toLowerCase();
    if (!key) return [];
    if (!force && local.seasonRosterByTeam.has(key)) {
      return local.seasonRosterByTeam.get(key) || [];
    }
    if (local.rosterLoadingKey === key) return getLoadedSeasonRoster(name);
    if (getState?.().online === false) {
      const cached = readCachedRoster(key) || [];
      local.seasonRosterByTeam.set(key, cached);
      return cached;
    }
    local.rosterLoadingKey = key;
    try {
      const names = await fetchTeamSeasonRoster(name);
      local.seasonRosterByTeam.set(key, names);
      if (names.length) writeCachedRoster(name, names);
      return names;
    } catch {
      const cached = readCachedRoster(key) || [];
      local.seasonRosterByTeam.set(key, cached);
      return cached;
    } finally {
      if (local.rosterLoadingKey === key) local.rosterLoadingKey = '';
      render();
    }
  }

  async function importUpcomingFixtures(team) {
    if (!team || !team.name) return;
    const online = getState?.().online !== false;
    if (!online) {
      onToast?.('Connect online to import upcoming PlayCricket fixtures');
      return;
    }
    local.importingUpcoming = true;
    render();
    try {
      const [pcMatches, seasonRoster] = await Promise.all([
        fetchTeamPlayCricketMatches(team.name, 30),
        ensureSeasonRoster(team)
      ]);
      const todayIso = getLocalIsoDate();
      const upcoming = pcMatches
        .filter((m) => classifyMatchState(m, { todayIso }).state === 'upcoming')
        .sort((a, b) => String(a.match_date || '').localeCompare(String(b.match_date || '')));

      if (!upcoming.length) {
        onToast?.(`No upcoming PlayCricket fixtures found for ${team.name}`);
        return;
      }

      const existing = Array.isArray(team.gameDays) ? team.gameDays : [];
      const existingKeys = new Set(
        existing.map((m) => `${String(m.date || '').slice(0, 10)}|${String(m.opponent || '').trim().toLowerCase()}`)
      );

      let addedCount = 0;
      let firstAddedId = '';
      const defaultXI = getSquadNames(team, seasonRoster).slice(0, 11);

      for (const fx of upcoming) {
        const dt = String(fx.match_date || '').slice(0, 10) || todayIso;
        const opp = String(fx.opponent || 'Opposition').trim();
        const key = `${dt}|${opp.toLowerCase()}`;
        if (existingKeys.has(key)) continue;

        const rec = createMatchRecord({
          teamName: team.name,
          opponent: opp,
          venue: fx.venue || '',
          date: dt,
          formatId: inferFormatIdFromFixture(fx),
          selectedPlayers: defaultXI
        });
        if (fx.match_id) rec.playCricketMatchId = fx.match_id;
        if (fx.round) rec.round = fx.round;

        await onSaveMatch?.(team.name, rec, 'upsert', true);
        if (!firstAddedId) firstAddedId = rec.id;
        existingKeys.add(key);
        addedCount += 1;
      }

      if (addedCount > 0) {
        if (firstAddedId) onSelectMatch?.(team.name, firstAddedId);
        onToast?.(`Imported ${addedCount} upcoming PlayCricket fixture${addedCount === 1 ? '' : 's'}`);
      } else {
        onToast?.('All upcoming PlayCricket fixtures are already in GameDay');
      }
    } catch (err) {
      onToast?.(err?.message || 'Could not import upcoming fixtures');
    } finally {
      local.importingUpcoming = false;
      render();
    }
  }

  function buildTeamSheetText(team, match) {
    if (!match) return '';
    const teamName = team?.name || match.teamName || 'Team';
    const opp = match.opponent || 'Opposition';
    const isS1 = /\b(stage\s*1|s1|u10)\b/i.test(`${teamName} ${opp}`);
    const lines = [];
    lines.push(`${teamName} vs ${opp}`);
    const meta = [
      match.date || '',
      match.round ? `Round ${match.round}` : '',
      match.venue || ''
    ].filter(Boolean).join(' · ');
    if (meta) lines.push(meta);
    lines.push('');

    const xi = Array.isArray(match.selectedPlayers) ? match.selectedPlayers : [];
    if (xi.length) {
      lines.push(isS1 ? `Playing Squad & Batting Pairs (${xi.length}):` : `Playing XI / Batting Order (${xi.length}):`);
      xi.forEach((nm, idx) => {
        const roles = [nm === match.captain ? 'C' : '', nm === match.keeper ? 'WK' : ''].filter(Boolean).join('/');
        const pairTag = isS1 ? ` [Pair ${Math.floor(idx / 2) + 1}]` : '';
        lines.push(`${idx + 1}. ${nm}${roles ? ` (${roles})` : ''}${pairTag}`);
      });
    } else {
      lines.push('Playing XI: TBC');
    }

    if (match.maxOversPerBowler) {
      lines.push('');
      lines.push(`Max overs per bowler: ${match.maxOversPerBowler}`);
    }
    if (match.notes && String(match.notes).trim()) {
      lines.push('');
      lines.push('Coach Notes:');
      lines.push(String(match.notes).trim());
    }
    return lines.join('\n').trim();
  }

  function parseOversToBalls(oversText) {
    const parts = String(oversText || '0').split('.');
    const ov = Math.max(0, parseInt(parts[0], 10) || 0);
    const b = Math.max(0, Math.min(5, parseInt(parts[1], 10) || 0));
    return ov * 6 + b;
  }

  function normInitialKey(raw) {
    const parts = String(raw || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return '';
    if (parts.length === 1) return parts[0];
    return `${parts[0][0]} ${parts[parts.length - 1]}`;
  }

  async function pullLiveRotationForTeam(team, match = null) {
    if (!team || !team.name) return;
    const online = getState?.().online !== false;
    if (!online) {
      onToast?.('Connect online to pull live PlayCricket stats');
      return;
    }
    local.liveLoading = true;
    local.liveError = '';
    render();
    try {
      const pcMatches = await fetchTeamPlayCricketMatches(team.name, 20);
      let target = null;
      if (match) {
        if (match.playCricketMatchId) {
          target = pcMatches.find((m) => String(m.match_id || '') === String(match.playCricketMatchId)) || null;
        }
        if (!target && match.date) {
          const dt = String(match.date).slice(0, 10);
          const oppLow = String(match.opponent || '').trim().toLowerCase();
          target = pcMatches.find((m) => String(m.match_date || '').slice(0, 10) === dt && (!oppLow || String(m.opponent || '').trim().toLowerCase() === oppLow)) || null;
        }
      }
      if (!target) target = pcMatches[0] || null;
      if (!target) {
        local.liveMatch = null;
        local.liveFeed = null;
        local.liveTeamKey = team.name.toLowerCase();
        onToast?.('No PlayCricket matches found for this team');
        return;
      }
      const feed = await fetchLiveMatchFeed(target.id);
      local.liveMatch = target;
      local.liveFeed = feed;
      local.liveTeamKey = team.name.toLowerCase();
      onToast?.(`Loaded live rotation vs ${target.opponent || 'Opposition'}`);
    } catch (err) {
      local.liveError = err?.message || 'Could not pull live PlayCricket stats.';
      onToast?.(local.liveError);
    } finally {
      local.liveLoading = false;
      render();
    }
  }

  function getSelectedTeamAndMatch() {
    const st = getState?.() || {};
    const teams = Array.isArray(st.teams) ? st.teams : [];
    const preferred = st.activeMatchTeam || local.teamName;
    let team = null;
    if (preferred) {
      const needle = preferred.toLowerCase();
      team = teams.find((t) => t && String(t.name || '').toLowerCase() === needle) || null;
    }
    if (!team && teams.length) {
      team = teams.find((t) => t?.isFavorite) || teams[0];
    }
    if (team) local.teamName = team.name;
    const matches = Array.isArray(team?.gameDays) ? team.gameDays : [];
    let match = matches.find((m) => m && m.id === st.activeMatchId) || null;
    if (!match && matches.length) {
      match = matches[0];
    }
    return { st, teams, team, matches, match };
  }

  function buildPlayerRotationMap(match, team) {
    const byExact = new Map();
    const byInit = new Map();
    const upsert = (rawName, patch) => {
      const clean = String(rawName || '').trim();
      if (!clean) return;
      const exact = clean.toLowerCase();
      const init = normInitialKey(clean);
      const prev = byExact.get(exact) || byInit.get(init) || { batted: false, batSummary: '', bowledOvers: '0.0', wickets: 0 };
      const next = { ...prev, ...patch };
      byExact.set(exact, next);
      if (init) byInit.set(init, next);
    };

    // Prefer live PlayCricket feed data when loaded for this team
    if (local.liveFeed && team && local.liveTeamKey === team.name.toLowerCase()) {
      const pms = Array.isArray(local.liveFeed.playerStats) ? local.liveFeed.playerStats : [];
      const teamLow = team.name.toLowerCase();
      for (const p of pms) {
        if (!p || String(p.team || '').toLowerCase() !== teamLow) continue;
        const patch = {};
        if (p.batted) {
          patch.batted = true;
          patch.batSummary = `${Number(p.runs) || 0}(${Number(p.balls) || 0})`;
        }
        if (p.bowled) {
          patch.bowledOvers = formatBallsToOvers(p.balls_bowled);
          patch.wickets = Number(p.wickets) || 0;
        }
        upsert(p.player_name, patch);
      }

      // Overlay any live deliveries (if player_match_stats isn't populated mid-game)
      const delivs = Array.isArray(local.liveFeed.deliveries) ? local.liveFeed.deliveries : [];
      for (const innNum of [1, 2]) {
        const subset = delivs.filter((d) => Number(d.innings_number) === innNum);
        if (!subset.length) continue;
        const sum = summarizeDeliveries(subset);
        for (const b of sum.batters) {
          if (!byExact.has(b.name.toLowerCase()) && !byInit.has(normInitialKey(b.name))) {
            upsert(b.name, { batted: true, batSummary: `${b.runs}(${b.balls})` });
          }
        }
        for (const bw of sum.bowlers) {
          if (!byExact.has(bw.name.toLowerCase()) && !byInit.has(normInitialKey(bw.name))) {
            upsert(bw.name, { bowledOvers: bw.oversText, wickets: bw.wickets });
          }
        }
      }
      return {
        get(name) {
          const clean = String(name || '').trim();
          return byExact.get(clean.toLowerCase()) || byInit.get(normInitialKey(clean)) || null;
        },
        entries: () => byExact.entries()
      };
    }

    if (!match || !Array.isArray(match.innings)) {
      return { get: () => null, entries: () => [][Symbol.iterator]() };
    }
    for (const inn of match.innings) {
      const stats = computeInningsStats(inn);
      for (const b of stats.batters) {
        if (b.balls > 0 || b.runs > 0 || b.dismissed || b.retired) {
          upsert(b.name, {
            batted: true,
            batSummary: `${b.runs}(${b.balls})${b.retired ? ' ret' : ''}`
          });
        }
      }
      for (const bw of stats.bowlers) {
        upsert(bw.name, {
          bowledOvers: bw.oversText,
          wickets: bw.wickets
        });
      }
    }
    return {
      get(name) {
        const clean = String(name || '').trim();
        return byExact.get(clean.toLowerCase()) || byInit.get(normInitialKey(clean)) || null;
      },
      entries: () => byExact.entries()
    };
  }

  function render() {
    const { st, teams, team, matches, match } = getSelectedTeamAndMatch();
    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Selector card
    const selCard = document.createElement('section');
    selCard.className = 'card';
    const selRow = document.createElement('div');
    selRow.className = 'field-row';

    const teamLbl = document.createElement('label');
    teamLbl.className = 'field-label';
    teamLbl.textContent = 'Team';
    const teamSel = document.createElement('select');
    teamSel.className = 'ctrl-select';
    teamSel.setAttribute('aria-label', 'Select team for GameDay');
    if (!teams.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No cached teams';
      teamSel.appendChild(o);
      teamSel.disabled = true;
    } else {
      for (const t of teams) {
        const o = document.createElement('option');
        o.value = t.name;
        const cnt = Array.isArray(t.gameDays) ? t.gameDays.length : 0;
        o.textContent = `${t.isFavorite ? '★ ' : ''}${t.name}${cnt ? ` (${cnt})` : ''}`;
        if (team && t.name === team.name) o.selected = true;
        teamSel.appendChild(o);
      }
    }
    teamSel.addEventListener('change', () => {
      local.teamName = teamSel.value;
      const nextTeam = teams.find((t) => t.name === teamSel.value);
      const firstMatchId = nextTeam?.gameDays?.[0]?.id || '';
      onSelectMatch?.(teamSel.value, firstMatchId);
      render();
    });
    teamLbl.appendChild(teamSel);

    const matchLbl = document.createElement('label');
    matchLbl.className = 'field-label';
    matchLbl.textContent = 'Match';
    const matchSel = document.createElement('select');
    matchSel.className = 'ctrl-select';
    matchSel.setAttribute('aria-label', 'Select match');
    if (!matches.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No matches yet';
      matchSel.appendChild(o);
      matchSel.disabled = true;
    } else {
      for (const m of matches) {
        const o = document.createElement('option');
        o.value = m.id;
        o.textContent = `${m.date || 'Undated'} vs ${m.opponent || 'Opposition'}`;
        if (match && m.id === match.id) o.selected = true;
        matchSel.appendChild(o);
      }
    }
    matchSel.addEventListener('change', () => {
      onSelectMatch?.(team?.name || '', matchSel.value);
      render();
    });
    matchLbl.appendChild(matchSel);

    selRow.append(teamLbl, matchLbl);

    const acts = document.createElement('div');
    acts.className = 'btn-group';
    const syncUpBtn = document.createElement('button');
    syncUpBtn.type = 'button';
    syncUpBtn.className = 'btn btn-primary';
    syncUpBtn.textContent = local.importingUpcoming ? 'Syncing Upcoming...' : 'Sync Upcoming';
    syncUpBtn.disabled = !team || local.importingUpcoming || st.online === false;
    syncUpBtn.title = 'Pull upcoming PlayCricket fixtures into GameDay to set Playing XI and checklist';
    syncUpBtn.addEventListener('click', () => importUpcomingFixtures(team));
    acts.appendChild(syncUpBtn);

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'btn';
    newBtn.textContent = local.creating ? 'Cancel' : '+ New Match';
    newBtn.disabled = !team;
    newBtn.addEventListener('click', () => {
      local.creating = !local.creating;
      render();
    });
    acts.appendChild(newBtn);

    if (match) {
      const openScoreBtn = document.createElement('button');
      openScoreBtn.type = 'button';
      openScoreBtn.className = 'btn btn-emerald';
      openScoreBtn.textContent = 'Open Live Feed →';
      openScoreBtn.addEventListener('click', () => {
        onSelectMatch?.(team.name, match.id);
        onOpenScorebook?.();
      });
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'btn btn-primary';
      shareBtn.textContent = 'Share Team Sheet';
      shareBtn.title = 'Share Playing XI / Batting Order and match details';
      shareBtn.addEventListener('click', async () => {
        const text = buildTeamSheetText(team, match);
        const title = `${team?.name || 'Team'} vs ${match.opponent || 'Opposition'}`;
        if (typeof navigator.share === 'function') {
          try {
            await navigator.share({ title, text });
            return;
          } catch (err) {
            if (err?.name === 'AbortError') return;
          }
        }
        try {
          await navigator.clipboard.writeText(text);
          onToast?.('Team sheet copied — ready to paste');
        } catch {
          onToast?.('Could not share team sheet');
        }
      });
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = 'Copy Team Sheet';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(buildTeamSheetText(team, match));
          onToast?.('Team sheet copied');
        } catch {
          onToast?.('Could not copy team sheet');
        }
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger-soft';
      delBtn.textContent = 'Delete Match';
      delBtn.addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete match vs ${match.opponent || 'Opposition'} (${match.date || 'undated'})?`, { danger: true, title: 'Delete Match' }))) return;
        await onSaveMatch?.(team.name, match, 'delete', true);
        onSelectMatch?.(team.name, '');
        render();
      });
      acts.append(openScoreBtn, shareBtn, copyBtn, delBtn);
    }

    selCard.append(selRow, acts);

    if (local.creating && team) {
      const form = document.createElement('form');
      form.className = 'outbox-item';
      const r1 = document.createElement('div');
      r1.className = 'field-row';

      const oppIn = document.createElement('input');
      oppIn.type = 'text';
      oppIn.className = 'ctrl-input';
      oppIn.placeholder = 'Opponent (e.g. Suburbs U13 Gold)';
      oppIn.required = true;
      const oppL = document.createElement('label');
      oppL.className = 'field-label';
      oppL.textContent = 'Opponent';
      oppL.appendChild(oppIn);

      const venIn = document.createElement('input');
      venIn.type = 'text';
      venIn.className = 'ctrl-input';
      venIn.placeholder = 'Oval / ground';
      const venL = document.createElement('label');
      venL.className = 'field-label';
      venL.textContent = 'Venue';
      venL.appendChild(venIn);

      const dtIn = document.createElement('input');
      dtIn.type = 'date';
      dtIn.className = 'ctrl-input';
      dtIn.value = getTodayISO();
      const dtL = document.createElement('label');
      dtL.className = 'field-label';
      dtL.textContent = 'Date';
      dtL.appendChild(dtIn);

      const fmtSel = document.createElement('select');
      fmtSel.className = 'ctrl-select';
      for (const p of MATCH_FORMAT_PRESETS) {
        const o = document.createElement('option');
        o.value = p.id;
        o.textContent = `${p.label} (max ${p.maxOversPerBowler} ov/bwl)`;
        fmtSel.appendChild(o);
      }
      const fmtL = document.createElement('label');
      fmtL.className = 'field-label';
      fmtL.textContent = 'Format Rules';
      fmtL.appendChild(fmtSel);

      r1.append(oppL, venL, dtL, fmtL);

      const createBtn = document.createElement('button');
      createBtn.type = 'submit';
      createBtn.className = 'btn btn-emerald';
      createBtn.textContent = 'Create Match';
      form.append(r1, createBtn);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!oppIn.value.trim()) return;
        const nextMatch = createMatchRecord({
          teamName: team.name,
          opponent: oppIn.value.trim(),
          venue: venIn.value.trim(),
          date: dtIn.value || getTodayISO(),
          formatId: fmtSel.value,
          selectedPlayers: getSquadNames(team, getLoadedSeasonRoster(team.name)).slice(0, 11)
        });
        local.creating = false;
        onSelectMatch?.(team.name, nextMatch.id);
        await onSaveMatch?.(team.name, nextMatch, 'upsert', true);
        render();
      });
      selCard.appendChild(form);
    }

    wrap.appendChild(selCard);

    if (!team) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Connect online once to cache your teams for offline GameDay planning.';
      wrap.appendChild(emp);
      container.appendChild(wrap);
      return;
    }

    if (!match) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = `No GameDay matches yet for ${team.name}. Tap "Sync Upcoming" to pull your PlayCricket fixtures, or "+ New Match" to set up your Playing XI, checklist, and match notes.`;
      wrap.appendChild(emp);
      container.appendChild(wrap);
      return;
    }

    const persistMatch = (patch, immediate = false) => {
      const updated = {
        ...match,
        ...patch,
        updatedAt: new Date().toISOString()
      };
      onSaveMatch?.(team.name, updated, 'upsert', immediate);
      return updated;
    };

    const grid = document.createElement('div');
    grid.className = 'gameday-grid';

    // Left Column: Match Details + Checklist
    const leftCol = document.createElement('div');
    leftCol.className = 'field-panel-wrap';

    // Match Details card
    const detCard = document.createElement('section');
    detCard.className = 'card';
    const dTitle = document.createElement('span');
    dTitle.className = 'section-label';
    dTitle.textContent = 'Match Details';
    const dGrid = document.createElement('div');
    dGrid.className = 'field-row';

    const oppEdit = document.createElement('input');
    oppEdit.type = 'text';
    oppEdit.className = 'ctrl-input';
    oppEdit.value = match.opponent || '';
    oppEdit.addEventListener('change', () => {
      const nextOpp = oppEdit.value.trim() || 'Opposition';
      const nextInns = Array.isArray(match.innings) ? match.innings.map((inn, i) => (
        i === 0 ? { ...inn, bowlingTeam: nextOpp } : { ...inn, battingTeam: nextOpp }
      )) : [];
      persistMatch({ opponent: nextOpp, innings: nextInns }, true);
      render();
    });
    const oppLbl = document.createElement('label');
    oppLbl.className = 'field-label';
    oppLbl.textContent = 'Opponent';
    oppLbl.appendChild(oppEdit);

    const venEdit = document.createElement('input');
    venEdit.type = 'text';
    venEdit.className = 'ctrl-input';
    venEdit.value = match.venue || '';
    venEdit.placeholder = 'Oval / ground';
    venEdit.addEventListener('change', () => { persistMatch({ venue: venEdit.value.trim() }, true); });
    const venLbl = document.createElement('label');
    venLbl.className = 'field-label';
    venLbl.textContent = 'Venue';
    venLbl.appendChild(venEdit);

    const maxBwlIn = document.createElement('input');
    maxBwlIn.type = 'number';
    maxBwlIn.className = 'ctrl-input';
    maxBwlIn.min = '1';
    maxBwlIn.max = '50';
    maxBwlIn.value = String(match.maxOversPerBowler || 4);
    maxBwlIn.addEventListener('change', () => {
      persistMatch({ maxOversPerBowler: Math.max(1, Number(maxBwlIn.value) || 4) }, true);
      render();
    });
    const maxBwlLbl = document.createElement('label');
    maxBwlLbl.className = 'field-label';
    maxBwlLbl.textContent = 'Max Ov / Bowler';
    maxBwlLbl.appendChild(maxBwlIn);

    dGrid.append(oppLbl, venLbl, maxBwlLbl);
    detCard.append(dTitle, dGrid);
    leftCol.appendChild(detCard);

    // Bowling Spells Planner (ordered spells with live bowled vs remaining overs accounting)
    const teamKeyLowEarly = String(team?.name || '').trim().toLowerCase();
    if (team && teamKeyLowEarly && !local.seasonRosterByTeam.has(teamKeyLowEarly) && local.rosterLoadingKey !== teamKeyLowEarly) {
      ensureSeasonRoster(team);
    }
    const seasonRosterEarly = getLoadedSeasonRoster(team?.name);
    const squadEarly = getSquadNames(team, seasonRosterEarly, match);
    const xiOrdered = Array.isArray(match.selectedPlayers) && match.selectedPlayers.length
      ? match.selectedPlayers.filter(Boolean)
      : squadEarly;
    const rotMapEarly = buildPlayerRotationMap(match, team);
    const rawSpells = Array.isArray(match.bowlingSpells) ? match.bowlingSpells : [];
    const bowledBallsByBowler = new Map();
    if (typeof rotMapEarly?.entries === 'function') {
      for (const [nm, info] of rotMapEarly.entries()) {
        const b = parseOversToBalls(info?.bowledOvers);
        if (b > 0) bowledBallsByBowler.set(nm.toLowerCase(), b);
      }
    }
    for (const sp of rawSpells) {
      const nm = String(sp?.bowler || '').trim();
      if (!nm) continue;
      const low = nm.toLowerCase();
      if (!bowledBallsByBowler.has(low)) {
        const info = rotMapEarly?.get?.(nm);
        const b = parseOversToBalls(info?.bowledOvers);
        if (b > 0) bowledBallsByBowler.set(low, b);
      }
    }
    const totalInningsOvers = Math.max(1, Number(match.oversLimit) || 20);
    const maxBowlerOv = Math.max(1, Number(match.maxOversPerBowler) || 4);
    const spellsPlan = computeBowlingSpellsPlan({
      spells: rawSpells,
      totalOvers: totalInningsOvers,
      maxOversPerBowler: maxBowlerOv,
      bowledBallsByBowler
    });

    const spCard = document.createElement('section');
    spCard.className = 'card';
    const spDet = document.createElement('details');
    spDet.className = 'field-details';
    spDet.open = Boolean(local.spellsOpen);
    spDet.addEventListener('toggle', () => { local.spellsOpen = spDet.open; });
    const spSum = document.createElement('summary');
    const fillBadgeTxt = spellsPlan.unassignedBalls === 0
      ? `All ${totalInningsOvers} ov planned`
      : spellsPlan.overAllocated
        ? `+${spellsPlan.unassignedText} ov over`
        : `${spellsPlan.unassignedText} ov to fill`;
    spSum.textContent = `Bowling Spells Plan (${fillBadgeTxt})`;
    spDet.appendChild(spSum);

    const spBody = document.createElement('div');
    spBody.className = 'gd-spells-body';

    // Top summary pills + Innings Overs + Refresh Live + Copy Plan
    const spHeaderRow = document.createElement('div');
    spHeaderRow.className = 'gd-spells-top';

    const spStats = document.createElement('div');
    spStats.className = 'btn-group';
    const pBowled = document.createElement('span');
    pBowled.className = `pill ${spellsPlan.totalBowledBalls > 0 ? 'pill-ok' : ''}`;
    pBowled.textContent = `Bowled: ${spellsPlan.totalBowledText}/${totalInningsOvers}`;
    const pRem = document.createElement('span');
    pRem.className = 'pill pill-accent';
    pRem.textContent = `Planned Rem: ${spellsPlan.plannedRemainingText} ov`;
    const pFill = document.createElement('span');
    pFill.className = `pill ${spellsPlan.unassignedBalls === 0 ? 'pill-ok' : spellsPlan.overAllocated ? 'pill-err' : 'pill-warn'}`;
    pFill.textContent = spellsPlan.unassignedBalls === 0
      ? '0 ov left to fill'
      : spellsPlan.overAllocated
        ? `Over by ${spellsPlan.unassignedText} ov`
        : `To Fill: ${spellsPlan.unassignedText} ov`;
    spStats.append(pBowled, pRem, pFill);

    const spTools = document.createElement('div');
    spTools.className = 'gd-spells-tools';
    const ovTotWrap = document.createElement('label');
    ovTotWrap.className = 'gd-inline-num-lbl';
    ovTotWrap.textContent = 'Total ov';
    const ovTotIn = document.createElement('input');
    ovTotIn.type = 'number';
    ovTotIn.className = 'ctrl-input gd-inline-num';
    ovTotIn.min = '1';
    ovTotIn.max = '90';
    ovTotIn.value = String(totalInningsOvers);
    ovTotIn.setAttribute('aria-label', 'Total innings overs');
    ovTotIn.addEventListener('change', () => {
      const val = Math.max(1, Math.min(90, Number(ovTotIn.value) || 20));
      persistMatch({ oversLimit: val }, true);
      render();
    });
    ovTotWrap.appendChild(ovTotIn);

    const spSyncBtn = document.createElement('button');
    spSyncBtn.type = 'button';
    spSyncBtn.className = 'btn';
    spSyncBtn.disabled = local.liveLoading || st.online === false;
    spSyncBtn.textContent = local.liveLoading ? 'Syncing...' : 'Sync Bowled';
    spSyncBtn.title = 'Pull live overs bowled from PlayCricket to update completed vs remaining spells';
    spSyncBtn.addEventListener('click', () => pullLiveRotationForTeam(team, match));

    spTools.append(ovTotWrap, spSyncBtn);

    if (spellsPlan.spells.length) {
      const copyPlanBtn = document.createElement('button');
      copyPlanBtn.type = 'button';
      copyPlanBtn.className = 'btn';
      copyPlanBtn.textContent = 'Copy Plan';
      copyPlanBtn.addEventListener('click', async () => {
        const lines = [
          `Bowling Spells — ${team.name} vs ${match.opponent || 'Opposition'} (${totalInningsOvers} ov, max ${maxBowlerOv}/bowler)`,
          `Bowled: ${spellsPlan.totalBowledText}/${totalInningsOvers} · Planned Rem: ${spellsPlan.plannedRemainingText} · ${spellsPlan.unassignedBalls === 0 ? 'All overs filled' : spellsPlan.overAllocated ? `Over by ${spellsPlan.unassignedText}` : `To fill: ${spellsPlan.unassignedText}`}`,
          ''
        ];
        spellsPlan.spells.forEach((sp, i) => {
          const stTxt = sp.status === 'done'
            ? 'DONE'
            : sp.status === 'active'
              ? `${sp.bowledText} bowled, ${sp.remainingText} rem`
              : `${sp.overs} ov`;
          lines.push(`${i + 1}. ${sp.bowler} — ${sp.overs} ov (${stTxt})`);
        });
        try {
          await navigator.clipboard.writeText(lines.join('\n'));
          onToast?.('Bowling spells plan copied');
        } catch {
          onToast?.('Could not copy bowling plan');
        }
      });
      spTools.appendChild(copyPlanBtn);
    }

    spHeaderRow.append(spStats, spTools);
    spBody.appendChild(spHeaderRow);

    const saveSpells = (nextSpells) => {
      persistMatch({ bowlingSpells: nextSpells }, true);
      render();
    };

    if (!spellsPlan.spells.length) {
      const emp = document.createElement('p');
      emp.className = 'muted';
      emp.style.margin = '0';
      emp.textContent = `Add bowling spells below in order to allocate all ${totalInningsOvers} overs. As overs are bowled, spells update automatically to show remaining overs.`;
      spBody.appendChild(emp);
    } else {
      const spList = document.createElement('div');
      spList.className = 'gd-order-list';
      spellsPlan.spells.forEach((sp, idx) => {
        const row = document.createElement('div');
        row.className = `gd-spell-row${sp.status === 'done' ? ' spell-done' : sp.status === 'active' ? ' spell-active' : ''}`;

        const left = document.createElement('div');
        left.className = 'gd-spell-main';
        const num = document.createElement('span');
        num.className = 'gd-order-num';
        num.textContent = `${idx + 1}.`;
        const bName = document.createElement('strong');
        bName.className = 'gd-order-name';
        bName.textContent = sp.bowler;
        const stPill = document.createElement('span');
        stPill.className = `pill gd-pair-pill ${sp.status === 'done' ? 'pill-ok' : sp.status === 'active' ? 'pill-warn' : ''}`;
        stPill.textContent = sp.status === 'done'
          ? `Done (${sp.bowledText}/${sp.overs})`
          : sp.status === 'active'
            ? `${sp.bowledText} bowled · ${sp.remainingText} rem`
            : `${sp.overs} ov rem`;
        left.append(num, bName, stPill);
        if (sp.bowlerOverQuota) {
          const qWarn = document.createElement('span');
          qWarn.className = 'pill pill-err gd-pair-pill';
          qWarn.textContent = `>${maxBowlerOv} max`;
          left.appendChild(qWarn);
        }

        const ctrl = document.createElement('div');
        ctrl.className = 'gd-order-btns';

        const decB = document.createElement('button');
        decB.type = 'button';
        decB.className = 'btn gd-ord-btn';
        decB.textContent = '−';
        decB.setAttribute('aria-label', `Decrease overs for ${sp.bowler}`);
        decB.disabled = sp.overs <= 1;
        decB.addEventListener('click', () => {
          const next = rawSpells.map((item, i) => (i === idx ? { ...item, overs: Math.max(1, (Number(item.overs) || 1) - 1) } : item));
          saveSpells(next);
        });

        const ovDisp = document.createElement('span');
        ovDisp.className = 'gd-spell-ov';
        ovDisp.textContent = `${sp.overs}ov`;

        const incB = document.createElement('button');
        incB.type = 'button';
        incB.className = 'btn gd-ord-btn';
        incB.textContent = '+';
        incB.setAttribute('aria-label', `Increase overs for ${sp.bowler}`);
        incB.disabled = sp.overs >= totalInningsOvers;
        incB.addEventListener('click', () => {
          const next = rawSpells.map((item, i) => (i === idx ? { ...item, overs: Math.min(totalInningsOvers, (Number(item.overs) || 1) + 1) } : item));
          saveSpells(next);
        });

        const upB = document.createElement('button');
        upB.type = 'button';
        upB.className = 'btn gd-ord-btn';
        upB.textContent = '↑';
        upB.setAttribute('aria-label', `Move spell ${idx + 1} up`);
        upB.disabled = idx === 0;
        upB.addEventListener('click', () => {
          const next = [...rawSpells];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          saveSpells(next);
        });

        const dnB = document.createElement('button');
        dnB.type = 'button';
        dnB.className = 'btn gd-ord-btn';
        dnB.textContent = '↓';
        dnB.setAttribute('aria-label', `Move spell ${idx + 1} down`);
        dnB.disabled = idx === rawSpells.length - 1;
        dnB.addEventListener('click', () => {
          const next = [...rawSpells];
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          saveSpells(next);
        });

        const rmB = document.createElement('button');
        rmB.type = 'button';
        rmB.className = 'btn btn-danger-soft gd-ord-btn';
        rmB.textContent = '×';
        rmB.setAttribute('aria-label', `Remove spell ${idx + 1}`);
        rmB.addEventListener('click', () => {
          saveSpells(rawSpells.filter((_, i) => i !== idx));
        });

        ctrl.append(decB, ovDisp, incB, upB, dnB, rmB);
        row.append(left, ctrl);
        spList.appendChild(row);
      });
      spBody.appendChild(spList);
    }

    // Add Spell bar
    const addRow = document.createElement('div');
    addRow.className = 'gd-spell-add-row';

    const bSel = document.createElement('select');
    bSel.className = 'ctrl-select';
    bSel.setAttribute('aria-label', 'Select bowler for spell');
    if (!xiOrdered.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'Select players in Squad first';
      bSel.appendChild(o);
      bSel.disabled = true;
    } else {
      for (const nm of xiOrdered) {
        const o = document.createElement('option');
        o.value = nm;
        const bt = spellsPlan.bowlerTotals.get(nm.toLowerCase());
        const plannedOv = bt ? formatBallsToOvers(bt.effectiveBalls) : '0';
        o.textContent = `${nm} (${plannedOv}/${maxBowlerOv} ov)`;
        if (local.newSpellBowler === nm) o.selected = true;
        bSel.appendChild(o);
      }
      if (!local.newSpellBowler || !xiOrdered.includes(local.newSpellBowler)) {
        local.newSpellBowler = xiOrdered[0];
      }
    }
    bSel.addEventListener('change', () => { local.newSpellBowler = bSel.value; });

    const ovSel = document.createElement('select');
    ovSel.className = 'ctrl-select gd-spell-ov-sel';
    ovSel.setAttribute('aria-label', 'Overs for spell');
    const maxChoice = Math.min(10, Math.max(maxBowlerOv, 4));
    for (let n = 1; n <= maxChoice; n++) {
      const o = document.createElement('option');
      o.value = String(n);
      o.textContent = `${n} ov`;
      if (Number(local.newSpellOvers) === n) o.selected = true;
      ovSel.appendChild(o);
    }
    ovSel.addEventListener('change', () => { local.newSpellOvers = Number(ovSel.value) || 2; });

    const addSpBtn = document.createElement('button');
    addSpBtn.type = 'button';
    addSpBtn.className = 'btn btn-primary';
    addSpBtn.textContent = '+ Add Spell';
    addSpBtn.disabled = !xiOrdered.length;
    addSpBtn.addEventListener('click', () => {
      const bowler = (bSel.value || local.newSpellBowler || '').trim();
      if (!bowler) return;
      const overs = Math.max(1, Number(ovSel.value) || Number(local.newSpellOvers) || 2);
      const next = [
        ...rawSpells,
        { id: `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, bowler, overs }
      ];
      saveSpells(next);
    });

    addRow.append(bSel, ovSel, addSpBtn);
    spBody.appendChild(addRow);

    spDet.appendChild(spBody);
    spCard.appendChild(spDet);
    leftCol.appendChild(spCard);

    // Pre-Match Checklist
    const chkCard = document.createElement('section');
    chkCard.className = 'card';
    const chkDet = document.createElement('details');
    chkDet.className = 'field-details';
    chkDet.open = Boolean(local.checklistOpen);
    chkDet.addEventListener('toggle', () => { local.checklistOpen = chkDet.open; });
    const chkList = Array.isArray(match.checklist) && match.checklist.length
      ? match.checklist
      : DEFAULT_MATCH_CHECKLIST;
    const chkDone = chkList.filter((c) => c.done).length;
    const chkSum = document.createElement('summary');
    chkSum.textContent = `Pre-Match Checklist (${chkDone}/${chkList.length})`;
    chkDet.appendChild(chkSum);
    const chkWrap = document.createElement('div');
    chkWrap.className = 'drill-queue';
    chkList.forEach((item, idx) => {
      const lbl = document.createElement('label');
      lbl.className = `check-pill${item.done ? ' done-pill' : ''}`;
      lbl.style.justifyContent = 'flex-start';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(item.done);
      cb.addEventListener('change', () => {
        const nextChk = chkList.map((c, i) => (i === idx ? { ...c, done: cb.checked } : c));
        persistMatch({ checklist: nextChk }, true);
        render();
      });
      lbl.append(cb, document.createTextNode(item.label));
      chkWrap.appendChild(lbl);
    });
    chkDet.appendChild(chkWrap);
    chkCard.appendChild(chkDet);
    leftCol.appendChild(chkCard);

    // Right Column: Match-Day XI, Captain/Keeper, Fair Rotation & Notes
    const rightCol = document.createElement('div');
    rightCol.className = 'field-panel-wrap';

    const xiCard = document.createElement('section');
    xiCard.className = 'card';
    const teamKeyLow = String(team?.name || '').trim().toLowerCase();
    if (team && teamKeyLow && !local.seasonRosterByTeam.has(teamKeyLow) && local.rosterLoadingKey !== teamKeyLow) {
      ensureSeasonRoster(team);
    }
    const seasonRoster = getLoadedSeasonRoster(team?.name);
    const squad = getSquadNames(team, seasonRoster, match);
    const xiSet = new Set(Array.isArray(match.selectedPlayers) ? match.selectedPlayers : []);
    const xiHead = document.createElement('div');
    xiHead.className = 'card-head';
    const xiTitle = document.createElement('span');
    xiTitle.className = 'section-label';
    xiTitle.textContent = local.rosterLoadingKey === teamKeyLow
      ? `Match-Day Squad (${xiSet.size} selected · Loading season squad...)`
      : `Match-Day Squad (${xiSet.size}/${squad.length} selected)`;

    const addPlayerBtn = document.createElement('button');
    addPlayerBtn.type = 'button';
    addPlayerBtn.className = 'btn';
    addPlayerBtn.textContent = '+ Add Player';
    addPlayerBtn.addEventListener('click', async () => {
      const entered = await promptDialog({
        title: 'Add Custom Player',
        message: `Add a fill-in or custom player to ${team.name} for this match:`,
        placeholder: 'Player name',
        confirmLabel: 'Add Player'
      });
      const clean = String(entered || '').trim();
      if (!clean) return;
      const nextCustom = Array.isArray(match.customPlayers) ? [...match.customPlayers] : [];
      if (!nextCustom.some((n) => n.toLowerCase() === clean.toLowerCase())) {
        nextCustom.push(clean);
      }
      const nextSelected = Array.isArray(match.selectedPlayers) ? [...match.selectedPlayers] : [];
      if (!nextSelected.some((n) => n.toLowerCase() === clean.toLowerCase())) {
        nextSelected.push(clean);
      }
      persistMatch({ customPlayers: nextCustom, selectedPlayers: nextSelected }, true);
      onToast?.(`Added ${clean} to match squad`);
      render();
    });
    xiHead.append(xiTitle, addPlayerBtn);
    xiCard.appendChild(xiHead);

    const roleRow = document.createElement('div');
    roleRow.className = 'field-row';
    const capSel = document.createElement('select');
    capSel.className = 'ctrl-select';
    const wkSel = document.createElement('select');
    wkSel.className = 'ctrl-select';
    for (const [sel, currentVal] of [[capSel, match.captain || ''], [wkSel, match.keeper || '']]) {
      const none = document.createElement('option');
      none.value = '';
      none.textContent = 'Not set';
      sel.appendChild(none);
      for (const nm of squad) {
        const o = document.createElement('option');
        o.value = nm;
        o.textContent = nm;
        if (nm === currentVal) o.selected = true;
        sel.appendChild(o);
      }
    }
    capSel.addEventListener('change', () => { persistMatch({ captain: capSel.value }, true); });
    wkSel.addEventListener('change', () => { persistMatch({ keeper: wkSel.value }, true); });
    const capLbl = document.createElement('label');
    capLbl.className = 'field-label';
    capLbl.textContent = 'Captain (C)';
    capLbl.appendChild(capSel);
    const wkLbl = document.createElement('label');
    wkLbl.className = 'field-label';
    wkLbl.textContent = 'Wicketkeeper (WK)';
    wkLbl.appendChild(wkSel);
    roleRow.append(capLbl, wkLbl);
    xiCard.appendChild(roleRow);

    if (!squad.length) {
      const emp = document.createElement('p');
      emp.className = 'muted';
      emp.style.margin = '0';
      emp.textContent = 'No squad roster loaded for this team yet.';
      xiCard.appendChild(emp);
    } else {
      const chipWrap = document.createElement('div');
      chipWrap.className = 'chip-grid';
      for (const nm of squad) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isOn = xiSet.has(nm);
        chip.className = `tap-chip${isOn ? ' selected' : ''}`;
        chip.setAttribute('aria-pressed', String(isOn));
        const suffix = [nm === match.captain ? 'C' : '', nm === match.keeper ? 'WK' : ''].filter(Boolean).join('/');
        chip.textContent = suffix ? `${nm} (${suffix})` : nm;
        chip.addEventListener('click', () => {
          const next = new Set(Array.isArray(match.selectedPlayers) ? match.selectedPlayers : []);
          if (next.has(nm)) next.delete(nm);
          else next.add(nm);
          persistMatch({ selectedPlayers: Array.from(next) }, true);
          render();
        });
        chipWrap.appendChild(chip);
      }
      xiCard.appendChild(chipWrap);
    }

    const xiArr = Array.isArray(match.selectedPlayers) ? match.selectedPlayers.filter(Boolean) : [];
    if (xiArr.length) {
      const isStage1Team = /\b(stage\s*1|s1|u10)\b/i.test(`${team?.name || ''} ${match.opponent || ''}`);
      const ordWrap = document.createElement('div');
      ordWrap.className = 'gd-order-wrap';
      const ordLbl = document.createElement('span');
      ordLbl.className = 'section-label';
      ordLbl.textContent = isStage1Team ? 'Batting Order & Pairs' : 'Batting Order';
      ordWrap.appendChild(ordLbl);

      const ordList = document.createElement('div');
      ordList.className = 'gd-order-list';
      xiArr.forEach((nm, idx) => {
        const row = document.createElement('div');
        row.className = 'gd-order-row';
        const num = document.createElement('span');
        num.className = 'gd-order-num';
        num.textContent = `${idx + 1}.`;
        const nameEl = document.createElement('span');
        nameEl.className = 'gd-order-name';
        const roles = [nm === match.captain ? 'C' : '', nm === match.keeper ? 'WK' : ''].filter(Boolean).join('/');
        nameEl.textContent = roles ? `${nm} (${roles})` : nm;
        row.append(num, nameEl);

        if (isStage1Team) {
          const pTag = document.createElement('span');
          pTag.className = 'pill gd-pair-pill';
          pTag.textContent = `Pair ${Math.floor(idx / 2) + 1}`;
          row.appendChild(pTag);
        }

        const btns = document.createElement('div');
        btns.className = 'gd-order-btns';
        const upB = document.createElement('button');
        upB.type = 'button';
        upB.className = 'btn gd-ord-btn';
        upB.textContent = '↑';
        upB.setAttribute('aria-label', `Move ${nm} up`);
        upB.disabled = idx === 0;
        upB.addEventListener('click', () => {
          const next = [...xiArr];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          persistMatch({ selectedPlayers: next }, true);
          render();
        });
        const dnB = document.createElement('button');
        dnB.type = 'button';
        dnB.className = 'btn gd-ord-btn';
        dnB.textContent = '↓';
        dnB.setAttribute('aria-label', `Move ${nm} down`);
        dnB.disabled = idx === xiArr.length - 1;
        dnB.addEventListener('click', () => {
          const next = [...xiArr];
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          persistMatch({ selectedPlayers: next }, true);
          render();
        });
        btns.append(upB, dnB);
        row.appendChild(btns);
        ordList.appendChild(row);
      });
      ordWrap.appendChild(ordList);
      xiCard.appendChild(ordWrap);
    }
    rightCol.appendChild(xiCard);

    // Fair Rotation Board (pulls live from PlayCricket feed)
    const rotCard = document.createElement('section');
    rotCard.className = 'card';
    const rotDet = document.createElement('details');
    rotDet.className = 'field-details';
    rotDet.open = Boolean(local.rotationOpen);
    rotDet.addEventListener('toggle', () => { local.rotationOpen = rotDet.open; });
    const maxBowlerOvers = Math.max(1, Number(match.maxOversPerBowler) || 4);
    const rotSum = document.createElement('summary');
    rotSum.textContent = `Fair Rotation & Overs Board (Max ${maxBowlerOvers} ov/bowler)`;
    rotDet.appendChild(rotSum);

    const rotActs = document.createElement('div');
    rotActs.className = 'card-head';
    rotActs.style.marginBottom = '8px';
    const rotInfo = document.createElement('span');
    rotInfo.className = 'muted';
    const hasLiveForTeam = Boolean(local.liveMatch && local.liveTeamKey === team.name.toLowerCase());
    if (hasLiveForTeam) {
      const m = local.liveMatch;
      const stage1 = isStage1MatchFeed(m, local.liveFeed?.innings || []);
      let scoreTxt = '';
      if (local.liveFeed?.innings?.length) {
        const inn1 = local.liveFeed.innings.find((r) => Number(r.innings_number) === 1) || null;
        const inn2 = local.liveFeed.innings.find((r) => Number(r.innings_number) === 2) || null;
        const d1 = inn1 ? computeStage1InningsDisplay({
          stage1, inningsNumber: 1, innRow: inn1,
          innSummary: summarizeDeliveries((local.liveFeed.deliveries || []).filter((d) => Number(d.innings_number) === 1)),
          oppRow: inn2,
          oppSummary: summarizeDeliveries((local.liveFeed.deliveries || []).filter((d) => Number(d.innings_number) === 2))
        }) : null;
        const d2 = inn2 ? computeStage1InningsDisplay({
          stage1, inningsNumber: 2, innRow: inn2,
          innSummary: summarizeDeliveries((local.liveFeed.deliveries || []).filter((d) => Number(d.innings_number) === 2)),
          oppRow: inn1,
          oppSummary: summarizeDeliveries((local.liveFeed.deliveries || []).filter((d) => Number(d.innings_number) === 1))
        }) : null;
        scoreTxt = [d1, d2].filter(Boolean).map((x) => stage1 ? `${x.displayScore}` : `${x.displayScore}/${x.ownWicketsLost}`).join(' vs ');
      }
      rotInfo.textContent = `Live: vs ${m.opponent || 'Opp'}${m.match_date ? ` (${m.match_date})` : ''}${scoreTxt ? ` · ${scoreTxt}` : ''}`;
    } else {
      rotInfo.textContent = 'Pull live PlayCricket batting & bowling figures to track fair overs.';
    }
    const pullBtn = document.createElement('button');
    pullBtn.type = 'button';
    pullBtn.className = 'btn btn-primary';
    pullBtn.disabled = local.liveLoading || st.online === false;
    pullBtn.textContent = local.liveLoading ? 'Pulling...' : (hasLiveForTeam ? 'Refresh Live' : 'Pull Live Stats');
    pullBtn.addEventListener('click', () => pullLiveRotationForTeam(team, match));
    rotActs.append(rotInfo, pullBtn);
    rotDet.appendChild(rotActs);

    const rotMap = buildPlayerRotationMap(match, team);
    if (!xiArr.length) {
      const emp = document.createElement('p');
      emp.className = 'muted';
      emp.style.margin = '0';
      emp.textContent = 'Select players above to track batting and bowling fairness during the match.';
      rotDet.appendChild(emp);
    } else {
      const maxBalls = maxBowlerOvers * 6;
      const list = document.createElement('div');
      list.className = 'drill-queue';
      for (const nm of xiArr) {
        const info = rotMap.get(nm) || { batted: false, batSummary: '', bowledOvers: '0.0', wickets: 0 };
        const ballsBowled = parseOversToBalls(info.bowledOvers);
        const atMax = ballsBowled >= maxBalls;
        const nearMax = !atMax && ballsBowled >= Math.max(6, maxBalls - 6);
        const row = document.createElement('div');
        row.className = 'drill-item';
        const head = document.createElement('div');
        head.className = 'drill-item-head';
        const leftN = document.createElement('strong');
        leftN.textContent = nm;
        const pills = document.createElement('div');
        pills.className = 'btn-group';
        const batP = document.createElement('span');
        batP.className = `pill ${info.batted ? 'pill-ok' : ''}`;
        batP.textContent = info.batted ? `Bat: ${info.batSummary}` : 'Yet to bat';
        const bowlP = document.createElement('span');
        bowlP.className = `pill ${atMax ? 'pill-err' : nearMax ? 'pill-warn' : (ballsBowled > 0 ? 'pill-accent' : '')}`;
        bowlP.textContent = ballsBowled > 0
          ? `Bowl: ${info.bowledOvers}/${maxBowlerOvers} ov (${info.wickets}w)${atMax ? ' · MAX' : ''}`
          : `0/${maxBowlerOvers} ov`;
        pills.append(batP, bowlP);
        head.append(leftN, pills);
        row.appendChild(head);
        list.appendChild(row);
      }
      rotDet.appendChild(list);
    }
    rotCard.appendChild(rotDet);
    rightCol.appendChild(rotCard);

    // Notes card
    const noteCard = document.createElement('section');
    noteCard.className = 'card';
    const noteLbl = document.createElement('label');
    noteLbl.className = 'field-label';
    noteLbl.textContent = 'GameDay & Post-Match Notes';
    const noteTa = document.createElement('textarea');
    noteTa.className = 'ctrl-textarea';
    noteTa.placeholder = 'Bowling plan, batting order reminders, post-match highlights...';
    noteTa.value = match.notes || '';
    noteLbl.appendChild(noteTa);
    const saveNoteBtn = document.createElement('button');
    saveNoteBtn.type = 'button';
    saveNoteBtn.className = 'btn btn-primary';
    saveNoteBtn.textContent = 'Save Notes';
    saveNoteBtn.addEventListener('click', () => {
      persistMatch({ notes: noteTa.value.trim() }, true);
      onToast?.('GameDay notes saved');
    });
    noteCard.append(noteLbl, saveNoteBtn);
    rightCol.appendChild(noteCard);

    grid.append(leftCol, rightCol);
    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  function destroy() {}

  return { render, destroy };
}
