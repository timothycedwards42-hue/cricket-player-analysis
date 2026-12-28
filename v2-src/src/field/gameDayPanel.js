import { confirmDialog, promptDialog } from '../ui/dialogs.js';
import {
  MATCH_FORMAT_PRESETS,
  TOSS_OPTIONS,
  DEFAULT_MATCH_CHECKLIST,
  getFormatPreset,
  createMatchRecord,
  computeInningsStats,
  buildScorecardText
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
  fetchLiveMatchFeed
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

  function normInitialKey(raw) {
    const parts = String(raw || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return '';
    if (parts.length === 1) return parts[0];
    return `${parts[0][0]} ${parts[parts.length - 1]}`;
  }

  async function pullLiveRotationForTeam(team) {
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
      const pcMatches = await fetchTeamPlayCricketMatches(team.name, 10);
      const latest = pcMatches[0] || null;
      if (!latest) {
        local.liveMatch = null;
        local.liveFeed = null;
        local.liveTeamKey = team.name.toLowerCase();
        onToast?.('No PlayCricket matches found for this team');
        return;
      }
      const feed = await fetchLiveMatchFeed(latest.id);
      local.liveMatch = latest;
      local.liveFeed = feed;
      local.liveTeamKey = team.name.toLowerCase();
      onToast?.(`Loaded live stats vs ${latest.opponent || 'Opposition'}`);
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
        }
      };
    }

    if (!match || !Array.isArray(match.innings)) {
      return { get: () => null };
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
      }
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
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = 'Copy Summary';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(buildScorecardText(match));
          onToast?.('Match summary copied');
        } catch {
          onToast?.('Could not copy summary');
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
      acts.append(openScoreBtn, copyBtn, delBtn);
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

    // Left Column: Match Setup + Live Score Snapshot + Checklist
    const leftCol = document.createElement('div');
    leftCol.className = 'field-panel-wrap';

    // Mini Score Snapshot (prefers live PlayCricket feed with Stage 1 +4 adjustment)
    const snapCard = document.createElement('section');
    snapCard.className = 'card score-hero';
    const liveMatchesTeam = local.liveFeed && local.liveTeamKey === String(team.name || '').toLowerCase();
    const liveInningsList = liveMatchesTeam && Array.isArray(local.liveFeed.innings) ? local.liveFeed.innings : [];
    const liveStage1 = liveMatchesTeam ? isStage1MatchFeed(local.liveFeed) : false;

    const buildScoreBox = (label, scoreText, metaText) => {
      const box = document.createElement('div');
      box.className = 'gd-inn-box';
      const lbl = document.createElement('span');
      lbl.className = 'section-label';
      lbl.textContent = label;
      const num = document.createElement('strong');
      num.className = 'gd-score-num';
      num.textContent = scoreText;
      const meta = document.createElement('span');
      meta.className = 'muted';
      meta.textContent = metaText;
      box.append(lbl, num, meta);
      return box;
    };

    const snapHead = document.createElement('div');
    snapHead.className = 'card-head';
    const vsTitle = document.createElement('strong');
    vsTitle.textContent = liveMatchesTeam && local.liveMatch?.opponent
      ? `${team.name} vs ${local.liveMatch.opponent}`
      : `${team.name} vs ${match.opponent || 'Opposition'}`;
    const fmtPill = document.createElement('span');
    fmtPill.className = `pill ${liveMatchesTeam ? 'pill-batting' : 'pill-accent'}`;
    fmtPill.textContent = liveMatchesTeam
      ? (liveStage1 ? 'Live · Stage 1' : 'Live PlayCricket')
      : getFormatPreset(match.formatId).label;
    snapHead.append(vsTitle, fmtPill);
    snapCard.appendChild(snapHead);

    const scoreRow = document.createElement('div');
    scoreRow.className = 'gd-innings-strip';
    if (liveInningsList.length) {
      const delivs = Array.isArray(local.liveFeed.deliveries) ? local.liveFeed.deliveries : [];
      liveInningsList.slice(0, 2).forEach((inn, idx) => {
        const oppInn = liveInningsList[idx === 0 ? 1 : 0] || null;
        const batName = inn.batting_team || (idx === 0 ? team.name : (local.liveMatch?.opponent || match.opponent || 'Opp'));
        const calc = computeStage1InningsDisplay(inn, delivs, {
          isStage1: liveStage1,
          oppInningsNumber: oppInn?.innings_number
        });
        const bonusNote = calc.bonusRuns > 0 ? ` (+${calc.bonusRuns} bonus)` : '';
        const ovText = inn.overs_faced ?? (calc.legalBalls ? formatBallsToOvers(calc.legalBalls) : '0.0');
        scoreRow.appendChild(
          buildScoreBox(
            `${idx === 0 ? '1st' : '2nd'} · ${batName}`,
            `${calc.displayScore}/${calc.displayWickets}`,
            `${ovText} ov${bonusNote}`
          )
        );
      });
    } else {
      const inn0 = computeInningsStats(match.innings?.[0]);
      const inn1 = computeInningsStats(match.innings?.[1]);
      scoreRow.append(
        buildScoreBox(
          `1st · ${match.innings?.[0]?.battingTeam || team.name}`,
          `${inn0.runs}/${inn0.wickets}`,
          `${inn0.oversText} ov · CRR ${inn0.crr}`
        ),
        buildScoreBox(
          `2nd · ${match.innings?.[1]?.battingTeam || match.opponent || 'Opp'}`,
          `${inn1.runs}/${inn1.wickets}`,
          `${inn1.oversText} ov · CRR ${inn1.crr}`
        )
      );
    }
    snapCard.appendChild(scoreRow);
    leftCol.appendChild(snapCard);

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

    const tossSel = document.createElement('select');
    tossSel.className = 'ctrl-select';
    for (const t of TOSS_OPTIONS) {
      const o = document.createElement('option');
      o.value = t.id;
      o.textContent = t.label;
      if ((match.toss || '') === t.id) o.selected = true;
      tossSel.appendChild(o);
    }
    tossSel.addEventListener('change', () => {
      const val = tossSel.value;
      // Auto-align batting/bowling order if no balls bowled yet
      const hasBalls = (match.innings || []).some((inn) => Array.isArray(inn?.balls) && inn.balls.length > 0);
      let nextInns = match.innings;
      if (!hasBalls && val) {
        const weBatFirst = val === 'won_bat' || val === 'lost_bat';
        nextInns = [
          { ...(match.innings?.[0] || {}), battingTeam: weBatFirst ? team.name : (match.opponent || 'Opp'), bowlingTeam: weBatFirst ? (match.opponent || 'Opp') : team.name },
          { ...(match.innings?.[1] || {}), battingTeam: weBatFirst ? (match.opponent || 'Opp') : team.name, bowlingTeam: weBatFirst ? team.name : (match.opponent || 'Opp') }
        ];
      }
      persistMatch({ toss: val, innings: nextInns }, true);
      render();
    });
    const tossLbl = document.createElement('label');
    tossLbl.className = 'field-label';
    tossLbl.textContent = 'Toss';
    tossLbl.appendChild(tossSel);

    const statusSel = document.createElement('select');
    statusSel.className = 'ctrl-select';
    for (const [val, lbl] of [['pre_match', 'Pre-Match'], ['in_progress', 'In Progress'], ['complete', 'Complete']]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if ((match.status || 'pre_match') === val) o.selected = true;
      statusSel.appendChild(o);
    }
    statusSel.addEventListener('change', () => { persistMatch({ status: statusSel.value }, true); });
    const statusLbl = document.createElement('label');
    statusLbl.className = 'field-label';
    statusLbl.textContent = 'Status';
    statusLbl.appendChild(statusSel);

    const ovIn = document.createElement('input');
    ovIn.type = 'number';
    ovIn.className = 'ctrl-input';
    ovIn.min = '1';
    ovIn.max = '90';
    ovIn.value = String(match.oversLimit || 20);
    ovIn.addEventListener('change', () => {
      const val = Math.max(1, Number(ovIn.value) || 20);
      const nextInns = (match.innings || []).map((inn) => ({ ...inn, oversLimit: val }));
      persistMatch({ oversLimit: val, innings: nextInns }, true);
    });
    const ovLbl = document.createElement('label');
    ovLbl.className = 'field-label';
    ovLbl.textContent = 'Overs Limit';
    ovLbl.appendChild(ovIn);

    const maxBwlIn = document.createElement('input');
    maxBwlIn.type = 'number';
    maxBwlIn.className = 'ctrl-input';
    maxBwlIn.min = '1';
    maxBwlIn.max = '50';
    maxBwlIn.value = String(match.maxOversPerBowler || 4);
    maxBwlIn.addEventListener('change', () => {
      persistMatch({ maxOversPerBowler: Math.max(1, Number(maxBwlIn.value) || 4) }, true);
    });
    const maxBwlLbl = document.createElement('label');
    maxBwlLbl.className = 'field-label';
    maxBwlLbl.textContent = 'Max Ov / Bowler';
    maxBwlLbl.appendChild(maxBwlIn);

    const retIn = document.createElement('input');
    retIn.type = 'number';
    retIn.className = 'ctrl-input';
    retIn.min = '0';
    retIn.max = '200';
    retIn.value = String(match.retireBalls || 0);
    retIn.addEventListener('change', () => {
      persistMatch({ retireBalls: Math.max(0, Number(retIn.value) || 0) }, true);
    });
    const retLbl = document.createElement('label');
    retLbl.className = 'field-label';
    retLbl.textContent = 'Retire Balls (0 = off)';
    retLbl.appendChild(retIn);

    dGrid.append(oppLbl, venLbl, tossLbl, statusLbl, ovLbl, maxBwlLbl, retLbl);
    detCard.append(dTitle, dGrid);
    leftCol.appendChild(detCard);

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
    rightCol.appendChild(xiCard);

    // Fair Rotation Board (pulls live from PlayCricket feed)
    const rotCard = document.createElement('section');
    rotCard.className = 'card';
    const rotDet = document.createElement('details');
    rotDet.className = 'field-details';
    rotDet.open = Boolean(local.rotationOpen);
    rotDet.addEventListener('toggle', () => { local.rotationOpen = rotDet.open; });
    const rotSum = document.createElement('summary');
    rotSum.textContent = 'Fair Rotation & Overs Board (Live)';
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
      rotInfo.textContent = 'Pull live PlayCricket batting & bowling figures for this team.';
    }
    const pullBtn = document.createElement('button');
    pullBtn.type = 'button';
    pullBtn.className = 'btn btn-primary';
    pullBtn.disabled = local.liveLoading || st.online === false;
    pullBtn.textContent = local.liveLoading ? 'Pulling...' : (hasLiveForTeam ? 'Refresh Live' : 'Pull Live Stats');
    pullBtn.addEventListener('click', () => pullLiveRotationForTeam(team));
    rotActs.append(rotInfo, pullBtn);
    rotDet.appendChild(rotActs);

    const rotMap = buildPlayerRotationMap(match, team);
    const xiArr = Array.from(xiSet);
    if (!xiArr.length) {
      const emp = document.createElement('p');
      emp.className = 'muted';
      emp.style.margin = '0';
      emp.textContent = 'Select players above to track batting and bowling fairness during the match.';
      rotDet.appendChild(emp);
    } else {
      const list = document.createElement('div');
      list.className = 'drill-queue';
      for (const nm of xiArr) {
        const info = rotMap.get(nm) || { batted: false, batSummary: '', bowledOvers: '0.0', wickets: 0 };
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
        bowlP.className = `pill ${info.bowledOvers !== '0.0' ? 'pill-warn' : ''}`;
        bowlP.textContent = info.bowledOvers !== '0.0' ? `Bowl: ${info.bowledOvers} ov (${info.wickets}w)` : '0.0 ov';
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
