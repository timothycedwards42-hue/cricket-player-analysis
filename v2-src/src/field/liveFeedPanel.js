import { loadFieldSnapshot, saveFieldSnapshot } from '../data/fieldStorage.js';
import {
  formatBallsToOvers,
  formatDeliveryChip,
  deliveryChipClass,
  summarizeDeliveries,
  getCurrentCreaseBatters,
  getCurrentBowler,
  computeLiveMatchInsights,
  buildWormSeries,
  isStage1MatchFeed,
  computeStage1InningsDisplay,
  buildLiveMatchSummaryText,
  classifyMatchState,
  mergeAndSortLiveMatches,
  fetchTeamPlayCricketMatches,
  fetchLiveMatchFeed
} from './liveFeedEngine.js';
import {
  LIVE_WATCH_WORKFLOW_URL,
  extractPlayCricketMatchId,
  getSavedAdapterUrl,
  fetchLiveWatchControl,
  saveLiveWatchControl,
  callLiveWatchRelay
} from './liveWatchAdapter.js';

const POLL_OPTIONS = [
  { label: '30s', ms: 30000 },
  { label: '60s', ms: 60000 },
  { label: '2m', ms: 120000 },
  { label: 'Paused', ms: 0 }
];

function formatTimeShort(ts) {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function buildScoreWormSvg(pts1, pts2) {
  const maxOver = Math.max(
    1,
    pts1.length ? pts1[pts1.length - 1].over : 0,
    pts2.length ? pts2[pts2.length - 1].over : 0
  );
  const maxRuns = Math.max(
    10,
    ...pts1.map((p) => p.runs),
    ...pts2.map((p) => p.runs)
  );
  const yCeil = Math.ceil(maxRuns / 20) * 20;
  const W = 360;
  const H = 152;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xFor = (ov) => padL + (ov / maxOver) * plotW;
  const yFor = (r) => padT + plotH - (r / yCeil) * plotH;

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'live-worm-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Score worm comparing innings cumulative runs over by over');

  const yTicks = [0, Math.round(yCeil / 2), yCeil];
  for (const r of yTicks) {
    const y = yFor(r);
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(padL));
    line.setAttribute('x2', String(W - padR));
    line.setAttribute('y1', y.toFixed(1));
    line.setAttribute('y2', y.toFixed(1));
    line.setAttribute('class', 'worm-grid');
    svg.appendChild(line);

    const lbl = document.createElementNS(ns, 'text');
    lbl.setAttribute('x', String(padL - 5));
    lbl.setAttribute('y', (y + 3).toFixed(1));
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('class', 'worm-axis-label');
    lbl.textContent = String(r);
    svg.appendChild(lbl);
  }

  const xStep = maxOver <= 10 ? 2 : maxOver <= 25 ? 5 : 10;
  for (let ov = 0; ov <= maxOver; ov += xStep) {
    const x = xFor(ov);
    const lbl = document.createElementNS(ns, 'text');
    lbl.setAttribute('x', x.toFixed(1));
    lbl.setAttribute('y', String(H - 6));
    lbl.setAttribute('text-anchor', 'middle');
    lbl.setAttribute('class', 'worm-axis-label');
    lbl.textContent = `${ov}`;
    svg.appendChild(lbl);
  }

  const drawSeries = (pts, strokeCls) => {
    if (pts.length < 2) return;
    const d = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xFor(p.over).toFixed(1)},${yFor(p.runs).toFixed(1)}`).join(' ');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('class', `worm-line ${strokeCls}`);
    svg.appendChild(path);

    for (const p of pts) {
      if (p.overWickets > 0) {
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', xFor(p.over).toFixed(1));
        dot.setAttribute('cy', yFor(p.runs).toFixed(1));
        dot.setAttribute('r', '3.3');
        dot.setAttribute('class', 'worm-wicket-dot');
        svg.appendChild(dot);
      }
    }
  };

  drawSeries(pts1, 'worm-inn1');
  drawSeries(pts2, 'worm-inn2');
  return svg;
}

export function createLiveFeedPanel(container, { getState, onToast } = {}) {
  const local = {
    teamName: '',
    teamFilter: '',
    matches: [],
    matchId: '',
    activeInnings: 1, // 1 | 2
    feed: { innings: [], deliveries: [], playerStats: [] },
    pollMs: 60000,
    loadingMatches: false,
    loadingFeed: false,
    lastUpdatedAt: 0,
    nextPollAt: 0,
    errorMsg: '',
    wormOpen: false,
    watcherOpen: false,
    watcherBusy: false,
    watcherControl: null,
    watcherTeam: '',
    watcherMatchUrl: '',
    watcherSeason: '2026-27',
    watcherIntervalSec: 60,
    watcherMaxMinutes: 360,
    adapterUrl: getSavedAdapterUrl()
  };

  let pollTimer = null;
  let tickTimer = null;
  let statusEl = null;
  let statePillEl = null;

  function getActiveMatch() {
    return local.matches.find((m) => m.id === local.matchId) || null;
  }

  function getActiveMatchState() {
    const m = getActiveMatch();
    if (!m) return null;
    return classifyMatchState(m, {
      feed: local.feed,
      watchControl: local.watcherControl
    });
  }

  function isWatcherActiveNow() {
    const st = String(local.watcherControl?.status || '').toLowerCase();
    return st === 'watching' || st === 'starting';
  }

  function getPlayCricketTeams() {
    const teams = getState?.().teams || [];
    const pc = teams.filter((t) => t?.isPlayCricket);
    return pc.length ? pc : teams;
  }

  function ensureTeam() {
    const teams = getPlayCricketTeams();
    if (!teams.length) return null;
    if (local.teamName) {
      const found = teams.find((t) => t.name.toLowerCase() === local.teamName.toLowerCase());
      if (found) return found;
    }
    const fav = teams.find((t) => t.isFavorite);
    const pick = fav || teams[0];
    local.teamName = pick.name;
    return pick;
  }

  function clearTimers() {
    if (pollTimer) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (tickTimer) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function formatAgeShort(ts) {
    if (!ts) return 'never';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    return `${diffHr}h ${diffMin % 60}m ago`;
  }

  function updateStatusText() {
    const mState = getActiveMatchState();
    if (statePillEl) {
      if (mState) {
        statePillEl.hidden = false;
        statePillEl.className = `pill ${mState.badgeClass}`;
        statePillEl.textContent = mState.label;
      } else {
        statePillEl.hidden = true;
      }
    }
    if (!statusEl) return;
    const online = getState?.().online !== false;
    const ageMs = local.lastUpdatedAt ? Date.now() - local.lastUpdatedAt : Infinity;
    const isStale = Boolean(mState?.state === 'live' && local.lastUpdatedAt && ageMs > 120000);
    statusEl.classList.toggle('feed-stale', !online || (mState?.state === 'live' && (local.pollMs <= 0 || isStale)));
    if (!online) {
      statusEl.textContent = `Offline · Last updated ${formatAgeShort(local.lastUpdatedAt)} (${formatTimeShort(local.lastUpdatedAt)})`;
      return;
    }
    if (local.loadingFeed || local.loadingMatches) {
      statusEl.textContent = 'Checking PlayCricket feed...';
      return;
    }
    if (mState?.state === 'upcoming' && !isWatcherActiveNow()) {
      statusEl.textContent = 'Waiting for match to begin · Switches to Live automatically once play starts';
      return;
    }
    if (mState?.state === 'completed' && !isWatcherActiveNow()) {
      statusEl.textContent = `Final scorecard · Auto-poll idle (Updated ${formatAgeShort(local.lastUpdatedAt)})`;
      return;
    }
    if (local.pollMs <= 0) {
      statusEl.textContent = `Auto-poll paused · Updated ${formatAgeShort(local.lastUpdatedAt)}`;
      return;
    }
    const secs = local.nextPollAt ? Math.max(0, Math.ceil((local.nextPollAt - Date.now()) / 1000)) : Math.round(local.pollMs / 1000);
    const staleTag = isStale ? ' (stale)' : '';
    statusEl.textContent = `Updated ${formatAgeShort(local.lastUpdatedAt)}${staleTag} · Next in ${secs}s`;
  }

  function scheduleNextPoll() {
    clearTimers();
    const online = getState?.().online !== false;
    const mState = getActiveMatchState();
    const shouldAutoPoll = Boolean(
      online
      && local.pollMs > 0
      && document.visibilityState === 'visible'
      && (mState?.state === 'live' || isWatcherActiveNow())
    );
    if (!shouldAutoPoll) {
      local.nextPollAt = 0;
      updateStatusText();
      return;
    }
    local.nextPollAt = Date.now() + local.pollMs;
    pollTimer = window.setTimeout(() => {
      pollTimer = null;
      loadFeed({ silent: true });
    }, local.pollMs);
    tickTimer = window.setInterval(updateStatusText, 1000);
    updateStatusText();
  }

  async function persistSnapshot() {
    try {
      await saveFieldSnapshot('live_feed_last', {
        teamName: local.teamName,
        matchId: local.matchId,
        matches: local.matches,
        feed: local.feed,
        lastUpdatedAt: local.lastUpdatedAt
      });
    } catch {}
  }

  async function loadMatches({ keepMatch = false } = {}) {
    const team = ensureTeam();
    if (!team) {
      local.matches = [];
      local.matchId = '';
      render();
      return;
    }
    const online = getState?.().online !== false;
    if (!online) {
      const snap = await loadFieldSnapshot('live_feed_last');
      if (snap?.teamName === team.name && Array.isArray(snap.matches)) {
        const merged = mergeAndSortLiveMatches(snap.matches, team.gameDays, {
          teamName: team.name,
          watchControl: local.watcherControl
        });
        local.matches = merged.matches;
        local.matchId = snap.matchId || merged.defaultMatchId || '';
        local.feed = snap.feed || { innings: [], deliveries: [], playerStats: [] };
        local.lastUpdatedAt = snap.lastUpdatedAt || 0;
      }
      render();
      return;
    }

    local.loadingMatches = true;
    local.errorMsg = '';
    updateStatusText();
    try {
      const [rows, ctrl] = await Promise.all([
        fetchTeamPlayCricketMatches(team.name, 25),
        fetchLiveWatchControl().catch(() => null)
      ]);
      if (ctrl) local.watcherControl = ctrl;
      const merged = mergeAndSortLiveMatches(rows, team.gameDays, {
        teamName: team.name,
        watchControl: local.watcherControl
      });
      local.matches = merged.matches;
      if (!keepMatch || !merged.matches.some((m) => m.id === local.matchId)) {
        local.matchId = merged.defaultMatchId;
      }
      if (local.matchId) {
        await loadFeed({ silent: true });
      } else {
        local.feed = { innings: [], deliveries: [], playerStats: [] };
        local.lastUpdatedAt = Date.now();
        await persistSnapshot();
      }
    } catch (err) {
      local.errorMsg = err?.message || 'Could not load PlayCricket matches.';
    } finally {
      local.loadingMatches = false;
      render();
      scheduleNextPoll();
    }
  }

  async function loadFeed({ silent = false } = {}) {
    if (!local.matchId) {
      scheduleNextPoll();
      return;
    }
    const online = getState?.().online !== false;
    if (!online) {
      scheduleNextPoll();
      return;
    }
    const active = getActiveMatch();
    if (active?.isLocalGameDay) {
      local.feed = { innings: [], deliveries: [], playerStats: [] };
      local.lastUpdatedAt = Date.now();
      render();
      scheduleNextPoll();
      return;
    }
    local.loadingFeed = true;
    local.errorMsg = '';
    updateStatusText();
    try {
      const [next, ctrl] = await Promise.all([
        fetchLiveMatchFeed(local.matchId),
        fetchLiveWatchControl().catch(() => null)
      ]);
      local.feed = next;
      if (ctrl) local.watcherControl = ctrl;
      local.lastUpdatedAt = Date.now();
      // Auto-select 2nd innings if it has deliveries and user hasn't explicitly viewed empty 2nd
      const hasInn2 = next.deliveries.some((d) => Number(d.innings_number) === 2) ||
        next.innings.some((r) => Number(r.innings_number) === 2 && Number(r.total_score) > 0);
      if (hasInn2 && silent && local.activeInnings === 1 && !next.deliveries.some((d) => Number(d.innings_number) === 1)) {
        local.activeInnings = 2;
      }
      await persistSnapshot();
      if (!silent) onToast?.('Feed updated');
    } catch (err) {
      local.errorMsg = err?.message || 'Could not refresh live feed.';
      if (!silent) onToast?.(local.errorMsg);
    } finally {
      local.loadingFeed = false;
      render();
      scheduleNextPoll();
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible') {
      if (getState?.().online !== false && local.pollMs > 0 && local.matchId) {
        loadFeed({ silent: true });
      }
    } else {
      clearTimers();
    }
  }
  document.addEventListener('visibilitychange', handleVisibilityChange);

  function render() {
    const teams = getPlayCricketTeams();
    const team = ensureTeam();
    const activeMatch = local.matches.find((m) => m.id === local.matchId) || null;
    const online = getState?.().online !== false;

    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Controls card
    const ctrlCard = document.createElement('section');
    ctrlCard.className = 'card';
    const selRow = document.createElement('div');
    selRow.className = 'field-row';

    const tLbl = document.createElement('div');
    tLbl.className = 'field-label';
    const tLblText = document.createElement('span');
    tLblText.textContent = 'PlayCricket Team';

    const tFilter = document.createElement('input');
    tFilter.type = 'search';
    tFilter.className = 'ctrl-input live-team-filter';
    tFilter.placeholder = 'Filter teams (e.g. Mosman, U10)...';
    tFilter.setAttribute('aria-label', 'Filter PlayCricket teams');
    tFilter.value = local.teamFilter;

    const tSel = document.createElement('select');
    tSel.className = 'ctrl-select';
    tSel.setAttribute('aria-label', 'Select PlayCricket team');

    const populateTeamOptions = () => {
      const q = String(local.teamFilter || '').trim().toLowerCase();
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const filtered = tokens.length
        ? teams.filter((t) => {
            const hay = String(t.name || '').toLowerCase();
            return tokens.every((tok) => hay.includes(tok));
          })
        : teams;

      tLblText.textContent = tokens.length
        ? `PlayCricket Team (${filtered.length}/${teams.length})`
        : 'PlayCricket Team';

      tSel.innerHTML = '';
      if (!teams.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = 'No cached teams';
        tSel.appendChild(o);
        tSel.disabled = true;
        return;
      }
      if (!filtered.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = `No teams match "${local.teamFilter.trim()}"`;
        tSel.appendChild(o);
        tSel.disabled = true;
        return;
      }

      tSel.disabled = false;
      const activeInFiltered = Boolean(team && filtered.some((t) => t.name === team.name));
      if (tokens.length && !activeInFiltered) {
        const ph = document.createElement('option');
        ph.value = '';
        ph.textContent = `Select matching team (${filtered.length})...`;
        ph.selected = true;
        tSel.appendChild(ph);
      }
      for (const t of filtered) {
        const o = document.createElement('option');
        o.value = t.name;
        o.textContent = `${t.isFavorite ? '★ ' : ''}${t.name}`;
        if (team && t.name === team.name) o.selected = true;
        tSel.appendChild(o);
      }
    };

    populateTeamOptions();

    tFilter.addEventListener('input', () => {
      local.teamFilter = tFilter.value;
      populateTeamOptions();
    });
    tFilter.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const realOpts = Array.from(tSel.options).filter((o) => o.value);
      if (realOpts.length === 1 && realOpts[0].value !== local.teamName) {
        e.preventDefault();
        local.teamName = realOpts[0].value;
        local.matchId = '';
        local.activeInnings = 1;
        loadMatches({ keepMatch: false });
      }
    });

    tSel.addEventListener('change', () => {
      if (!tSel.value) return;
      local.teamName = tSel.value;
      local.matchId = '';
      local.activeInnings = 1;
      loadMatches({ keepMatch: false });
    });
    tLbl.append(tLblText, tFilter, tSel);

    const mLbl = document.createElement('label');
    mLbl.className = 'field-label';
    mLbl.textContent = 'Match';
    const mSel = document.createElement('select');
    mSel.className = 'ctrl-select';
    mSel.setAttribute('aria-label', 'Select PlayCricket match');
    if (!local.matches.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = local.loadingMatches ? 'Loading matches...' : 'No matches found';
      mSel.appendChild(o);
      mSel.disabled = true;
    } else {
      for (const m of local.matches) {
        const o = document.createElement('option');
        o.value = m.id;
        const stTag = m._matchState?.state === 'live'
          ? '[Live] '
          : (m._matchState?.state === 'upcoming' ? '[Upcoming] ' : '');
        o.textContent = `${stTag}${m.match_date || m.date_display || 'Match'} vs ${m.opponent || 'Opp'}${m.round ? ` (R${m.round})` : ''}`;
        if (m.id === local.matchId) o.selected = true;
        mSel.appendChild(o);
      }
    }
    mSel.addEventListener('change', () => {
      local.matchId = mSel.value;
      local.activeInnings = 1;
      loadFeed({ silent: false });
    });
    mLbl.appendChild(mSel);
    selRow.append(tLbl, mLbl);

    // Poll interval bar + refresh
    const pollBar = document.createElement('div');
    pollBar.className = 'card-head';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const opt of POLL_OPTIONS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${local.pollMs === opt.ms ? ' active' : ''}`;
      b.textContent = opt.label;
      b.addEventListener('click', () => {
        local.pollMs = opt.ms;
        scheduleNextPoll();
        render();
      });
      seg.appendChild(b);
    }
    const rightActs = document.createElement('div');
    rightActs.className = 'btn-group';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'btn btn-primary';
    refBtn.textContent = local.loadingFeed ? 'Refreshing...' : 'Refresh Now';
    refBtn.disabled = !online || local.loadingFeed || !local.matchId;
    refBtn.addEventListener('click', () => loadFeed({ silent: false }));
    rightActs.appendChild(refBtn);

    if (activeMatch) {
      const getSummaryText = () => {
        const byInn = new Map();
        for (const d of local.feed.deliveries || []) {
          const k = Number(d.innings_number) || 1;
          if (!byInn.has(k)) byInn.set(k, []);
          byInn.get(k).push(d);
        }
        return buildLiveMatchSummaryText(activeMatch, local.feed.innings, byInn);
      };

      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'btn btn-primary';
      shareBtn.textContent = 'Share Summary';
      shareBtn.title = 'Share formatted scorecard summary to WhatsApp, Messages, or copy';
      shareBtn.addEventListener('click', async () => {
        const text = getSummaryText();
        const title = `${activeMatch.team || 'Match'} vs ${activeMatch.opponent || 'Opposition'}`;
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
          onToast?.('Scorecard summary copied — ready to paste');
        } catch {
          onToast?.('Could not share summary');
        }
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = 'Copy';
      copyBtn.title = 'Copy formatted scorecard summary';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(getSummaryText());
          onToast?.('Live summary copied');
        } catch {
          onToast?.('Could not copy summary');
        }
      });
      rightActs.append(shareBtn, copyBtn);
    }
    pollBar.append(seg, rightActs);

    const statusRow = document.createElement('div');
    statusRow.className = 'live-status-row';
    statePillEl = document.createElement('span');
    statePillEl.className = 'pill';
    statePillEl.hidden = true;
    statusEl = document.createElement('div');
    statusEl.className = 'muted';
    statusRow.append(statePillEl, statusEl);
    ctrlCard.append(selRow, pollBar, statusRow);
    wrap.appendChild(ctrlCard);

    // Live Match Watcher (PlayCricket -> sca-scorebook-generator -> Supabase)
    const wc = local.watcherControl;
    const wcStatus = String(wc?.status || 'idle');
    const isWatching = wcStatus === 'watching' || wcStatus === 'starting';
    const resolvedTeamName = (activeMatch?.team || team?.name || local.watcherTeam || wc?.teamName || '').trim();
    const resolvedMatchUrl = (
      local.watcherMatchUrl
      || (activeMatch?.match_id ? `https://play.cricket.com.au/match/${activeMatch.match_id}` : '')
      || wc?.matchUrl
      || ''
    ).trim();

    async function triggerStartLiveWatch({ teamName = resolvedTeamName, matchUrl = resolvedMatchUrl } = {}) {
      const cleanTeam = String(teamName || '').trim();
      const cleanUrl = String(matchUrl || '').trim();
      const matchId = extractPlayCricketMatchId(cleanUrl);
      if (!cleanTeam || !matchId) {
        local.watcherOpen = true;
        local.watcherAdvOpen = true;
        render();
        onToast?.('This fixture does not have a PlayCricket Match ID yet — paste the Match URL in Manual Override.');
        return;
      }
      local.watcherTeam = cleanTeam;
      local.watcherMatchUrl = cleanUrl;
      local.watcherBusy = true;
      render();
      try {
        const saved = await saveLiveWatchControl({
          teamName: cleanTeam,
          matchUrl: cleanUrl.startsWith('http') ? cleanUrl : `https://play.cricket.com.au/match/${matchId}`,
          matchId,
          intervalSec: local.watcherIntervalSec,
          maxMinutes: local.watcherMaxMinutes,
          status: 'starting',
          requestedBy: getState?.().access?.user?.email || 'Coach'
        });
        local.watcherControl = saved;

        const relayRes = await callLiveWatchRelay(local.adapterUrl, 'start', {
          team_name: cleanTeam,
          match_url: saved.matchUrl,
          season: local.watcherSeason,
          interval_sec: String(local.watcherIntervalSec),
          max_minutes: String(local.watcherMaxMinutes)
        });

        if (relayRes.dispatched) {
          onToast?.('Live watch started — updating every minute');
        } else {
          try {
            await navigator.clipboard.writeText(
              `team_name: ${cleanTeam}\nmatch_url: ${saved.matchUrl}\ninterval_sec: ${local.watcherIntervalSec}\nmax_minutes: ${local.watcherMaxMinutes}`
            );
          } catch {}
          onToast?.('Request saved & inputs copied — tap Open GitHub Action to start');
        }
      } catch (err) {
        onToast?.(err?.message || 'Could not start live watch');
      } finally {
        local.watcherBusy = false;
        render();
      }
    }

    const watchCard = document.createElement('section');
    watchCard.className = 'card';
    const wDet = document.createElement('details');
    wDet.className = 'field-details';
    wDet.open = Boolean(local.watcherOpen || isWatching);
    wDet.addEventListener('toggle', () => { local.watcherOpen = wDet.open; });
    const wSum = document.createElement('summary');
    wSum.textContent = `Live Watcher (${wcStatus === 'stop_requested' ? 'Stopping' : wcStatus.charAt(0).toUpperCase() + wcStatus.slice(1)})`;
    wDet.appendChild(wSum);

    const wBody = document.createElement('div');
    wBody.className = 'field-panel-wrap';

    const wStatusRow = document.createElement('div');
    wStatusRow.className = 'card-head';
    const stPill = document.createElement('span');
    stPill.className = `pill ${wcStatus === 'watching' ? 'pill-ok' : wcStatus === 'error' ? 'pill-err' : (wcStatus === 'starting' || wcStatus === 'stop_requested') ? 'pill-warn' : ''}`;
    stPill.textContent = wcStatus === 'stop_requested' ? 'Stop Requested' : wcStatus.toUpperCase();
    wStatusRow.appendChild(stPill);
    if (wc?.lastPollAt) {
      const lp = document.createElement('span');
      lp.className = 'muted';
      lp.textContent = `Last watcher poll: ${formatTimeShort(wc.lastPollAt)}`;
      wStatusRow.appendChild(lp);
    }
    wBody.appendChild(wStatusRow);

    if (activeMatch) {
      const tgtLine = document.createElement('div');
      tgtLine.className = 'muted';
      const hasId = Boolean(extractPlayCricketMatchId(resolvedMatchUrl));
      tgtLine.textContent = `Target: ${resolvedTeamName || 'Team'} vs ${activeMatch.opponent || 'Opposition'}${hasId ? ' · PlayCricket ID ready' : ' · Match ID not synced yet'}`;
      wBody.appendChild(tgtLine);
    }

    if (wc?.lastSummary) {
      const sm = document.createElement('div');
      sm.className = 'muted';
      sm.textContent = wc.lastSummary;
      wBody.appendChild(sm);
    }
    if (wc?.error) {
      const er = document.createElement('div');
      er.className = 'banner warn';
      er.textContent = `Watcher error: ${wc.error}`;
      wBody.appendChild(er);
    }

    const wActs = document.createElement('div');
    wActs.className = 'btn-group';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn btn-emerald';
    startBtn.disabled = !online || local.watcherBusy;
    startBtn.textContent = local.watcherBusy ? 'Starting...' : 'Start Live Watch';
    startBtn.addEventListener('click', () => triggerStartLiveWatch());

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-danger-soft';
    stopBtn.disabled = !online || local.watcherBusy;
    stopBtn.textContent = 'Stop Live Watch';
    stopBtn.addEventListener('click', async () => {
      local.watcherBusy = true;
      render();
      try {
        const saved = await saveLiveWatchControl({
          ...(local.watcherControl || {}),
          teamName: (resolvedTeamName || local.watcherControl?.teamName || '').trim(),
          matchUrl: (resolvedMatchUrl || local.watcherControl?.matchUrl || '').trim(),
          status: 'stop_requested'
        });
        local.watcherControl = saved;
        await callLiveWatchRelay(local.adapterUrl, 'stop', {
          match_id: saved.matchId || ''
        }).catch(() => {});
        onToast?.('Stop requested — watcher exits within ~10s');
      } catch (err) {
        onToast?.(err?.message || 'Could not stop live watch');
      } finally {
        local.watcherBusy = false;
        render();
      }
    });

    const ghLink = document.createElement('a');
    ghLink.className = 'btn';
    ghLink.href = wc?.runUrl || LIVE_WATCH_WORKFLOW_URL;
    ghLink.target = '_blank';
    ghLink.rel = 'noopener noreferrer';
    ghLink.textContent = wc?.runUrl ? 'View Live Run →' : 'GitHub Action →';

    wActs.append(startBtn, stopBtn, ghLink);
    wBody.appendChild(wActs);

    // Optional manual override & timing controls (collapsed by default)
    const advDet = document.createElement('details');
    advDet.className = 'field-details';
    advDet.open = Boolean(local.watcherAdvOpen);
    advDet.addEventListener('toggle', () => { local.watcherAdvOpen = advDet.open; });
    const advSum = document.createElement('summary');
    advSum.textContent = 'Manual Override & Timing';
    advDet.appendChild(advSum);

    const wGrid = document.createElement('div');
    wGrid.className = 'field-row';
    wGrid.style.marginTop = '8px';

    const wmIn = document.createElement('input');
    wmIn.type = 'text';
    wmIn.className = 'ctrl-input';
    wmIn.placeholder = 'Auto-detected from match (or paste URL / ID)';
    wmIn.value = local.watcherMatchUrl || (activeMatch?.match_id ? `https://play.cricket.com.au/match/${activeMatch.match_id}` : '');
    wmIn.addEventListener('input', () => { local.watcherMatchUrl = wmIn.value; });
    const wmLbl = document.createElement('label');
    wmLbl.className = 'field-label';
    wmLbl.textContent = 'Match URL / ID Override';
    wmLbl.appendChild(wmIn);

    const wiSel = document.createElement('select');
    wiSel.className = 'ctrl-select';
    for (const sec of [30, 60, 90, 120]) {
      const o = document.createElement('option');
      o.value = String(sec);
      o.textContent = `Every ${sec}s`;
      if (Number(local.watcherIntervalSec) === sec) o.selected = true;
      wiSel.appendChild(o);
    }
    wiSel.addEventListener('change', () => { local.watcherIntervalSec = Number(wiSel.value) || 60; });
    const wiLbl = document.createElement('label');
    wiLbl.className = 'field-label';
    wiLbl.textContent = 'Poll Interval';
    wiLbl.appendChild(wiSel);

    const wxSel = document.createElement('select');
    wxSel.className = 'ctrl-select';
    for (const [mins, lbl] of [[120, '2 hours'], [240, '4 hours'], [360, '6 hours'], [480, '8 hours']]) {
      const o = document.createElement('option');
      o.value = String(mins);
      o.textContent = lbl;
      if (Number(local.watcherMaxMinutes) === mins) o.selected = true;
      wxSel.appendChild(o);
    }
    wxSel.addEventListener('change', () => { local.watcherMaxMinutes = Number(wxSel.value) || 360; });
    const wxLbl = document.createElement('label');
    wxLbl.className = 'field-label';
    wxLbl.textContent = 'Auto-Stop After';
    wxLbl.appendChild(wxSel);

    wGrid.append(wmLbl, wiLbl, wxLbl);
    advDet.appendChild(wGrid);
    wBody.appendChild(advDet);

    wDet.appendChild(wBody);
    watchCard.appendChild(wDet);
    wrap.appendChild(watchCard);

    if (local.errorMsg) {
      const err = document.createElement('div');
      err.className = 'banner warn';
      err.textContent = local.errorMsg;
      wrap.appendChild(err);
    }

    if (!activeMatch) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Select a PlayCricket team to pull live match scores from Supabase every minute.';
      wrap.appendChild(emp);
      container.appendChild(wrap);
      updateStatusText();
      return;
    }

    const activeState = getActiveMatchState();
    const hasAnyScoreData = (local.feed.deliveries?.length || 0) > 0
      || (local.feed.innings || []).some((r) => Number(r.total_score) > 0 || Number(r.total_wickets) > 0 || Number(r.total_overs) > 0);
    if (activeState?.state === 'upcoming' && !hasAnyScoreData) {
      const upCard = document.createElement('section');
      upCard.className = 'card score-hero';
      const upHead = document.createElement('div');
      upHead.className = 'card-head';
      const upTitle = document.createElement('strong');
      upTitle.textContent = `${activeMatch.team || team?.name || 'Team'} vs ${activeMatch.opponent || 'Opposition'}`;
      const upPill = document.createElement('span');
      upPill.className = 'pill pill-accent';
      upPill.textContent = 'Upcoming';
      upHead.append(upTitle, upPill);

      const upMeta = document.createElement('div');
      upMeta.className = 'muted';
      upMeta.textContent = [
        activeMatch.match_date || activeMatch.date_display || 'Date TBC',
        activeMatch.round ? `Round ${activeMatch.round}` : '',
        activeMatch.venue || '',
        activeMatch.grade || ''
      ].filter(Boolean).join(' · ');

      const upNote = document.createElement('div');
      upNote.className = 'muted';
      upNote.style.marginTop = '8px';
      upNote.textContent = activeMatch.match_id
        ? 'This match has not started yet. Auto-polling stays idle until play begins — tap Start Live Watch on match day and the feed will switch to Live automatically.'
        : 'This match has not started yet. Auto-polling stays idle until play begins — once the next PlayCricket sync runs (or you paste the match link), tap Start Live Watch on match day.';

      const upActs = document.createElement('div');
      upActs.className = 'btn-group';
      upActs.style.marginTop = '10px';
      const watchBtn = document.createElement('button');
      watchBtn.type = 'button';
      watchBtn.className = 'btn btn-emerald';
      watchBtn.disabled = !online || local.watcherBusy;
      watchBtn.textContent = local.watcherBusy ? 'Starting...' : 'Start Live Watch';
      watchBtn.addEventListener('click', () => {
        triggerStartLiveWatch({
          teamName: activeMatch.team || team?.name || '',
          matchUrl: activeMatch.match_id ? `https://play.cricket.com.au/match/${activeMatch.match_id}` : local.watcherMatchUrl
        });
      });
      upActs.appendChild(watchBtn);

      if (activeMatch.match_id) {
        const pcLink = document.createElement('a');
        pcLink.className = 'btn';
        pcLink.href = `https://play.cricket.com.au/match/${activeMatch.match_id}`;
        pcLink.target = '_blank';
        pcLink.rel = 'noopener noreferrer';
        pcLink.textContent = 'Open on PlayCricket →';
        upActs.appendChild(pcLink);
      }

      upCard.append(upHead, upMeta, upNote, upActs);
      wrap.appendChild(upCard);
      container.appendChild(wrap);
      updateStatusText();
      return;
    }

    // Group deliveries by innings
    const delivsByInn = new Map([[1, []], [2, []]]);
    for (const d of local.feed.deliveries || []) {
      const k = Number(d.innings_number) === 2 ? 2 : 1;
      delivsByInn.get(k).push(d);
    }
    const innRow1 = local.feed.innings.find((r) => Number(r.innings_number) === 1) || null;
    const innRow2 = local.feed.innings.find((r) => Number(r.innings_number) === 2) || null;
    const sum1 = summarizeDeliveries(delivsByInn.get(1));
    const sum2 = summarizeDeliveries(delivsByInn.get(2));
    const stage1 = isStage1MatchFeed(activeMatch, local.feed.innings);

    const disp1 = computeStage1InningsDisplay({ stage1, inningsNumber: 1, innRow: innRow1, innSummary: sum1, oppRow: innRow2, oppSummary: sum2 });
    const disp2 = computeStage1InningsDisplay({ stage1, inningsNumber: 2, innRow: innRow2, innSummary: sum2, oppRow: innRow1, oppSummary: sum1 });
    const disp = local.activeInnings === 2 ? disp2 : disp1;

    const innRow = local.activeInnings === 2 ? innRow2 : innRow1;
    const sum = local.activeInnings === 2 ? sum2 : sum1;
    const innDelivs = delivsByInn.get(local.activeInnings) || [];

    const totalExtras = innRow && innRow.total_extras !== null && innRow.total_extras !== undefined ? Number(innRow.total_extras) : sum.extras;
    const batTeamName = innRow?.batting_team || (local.activeInnings === 1 ? activeMatch.team : activeMatch.opponent) || `Innings ${local.activeInnings}`;
    const pmsBat = (local.feed.playerStats || [])
      .filter((p) => p.batted && String(p.team || '').toLowerCase() === batTeamName.toLowerCase())
      .sort((a, b) => (Number(a.batting_order) || 99) - (Number(b.batting_order) || 99));
    const pmsBowlEarly = (local.feed.playerStats || [])
      .filter((p) => p.bowled && String(p.team || '').toLowerCase() !== batTeamName.toLowerCase());
    const creaseBatters = getCurrentCreaseBatters(innDelivs, sum, { stage1, fallbackBatters: pmsBat });
    const strikerName = creaseBatters.find((b) => b.onStrike)?.name || '';
    const currentBowler = getCurrentBowler(innDelivs, sum, { fallbackBowlers: pmsBowlEarly });
    const insights = computeLiveMatchInsights(innDelivs, sum, {
      stage1,
      creaseBatters,
      innRow,
      match: activeMatch
    });

    // Innings Hero
    const hero = document.createElement('section');
    hero.className = 'card score-hero';

    const innSeg = document.createElement('div');
    innSeg.className = 'card-head';
    const tabs = document.createElement('div');
    tabs.className = 'segmented';
    for (const [num, dObj] of [[1, disp1], [2, disp2]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${local.activeInnings === num ? ' active' : ''}`;
      b.textContent = stage1
        ? `${num === 1 ? '1st' : '2nd'} · ${dObj.displayScore}`
        : `${num === 1 ? '1st' : '2nd'} · ${dObj.displayScore}/${dObj.ownWicketsLost}`;
      b.addEventListener('click', () => {
        local.activeInnings = num;
        render();
      });
      tabs.appendChild(b);
    }
    const resPill = document.createElement('span');
    resPill.className = `pill ${activeMatch.result ? 'pill-accent' : 'pill-ok'}`;
    resPill.textContent = stage1
      ? (activeMatch.result ? `Stage 1 · ${activeMatch.result}` : 'Stage 1 Pairs')
      : (activeMatch.result || (local.pollMs > 0 ? 'Live Polling' : 'Snapshot'));
    innSeg.append(tabs, resPill);

    const scoreRow = document.createElement('div');
    scoreRow.className = 'score-big-row';
    const totalEl = document.createElement('div');
    totalEl.className = 'score-total';
    totalEl.textContent = stage1 ? String(disp.displayScore) : `${disp.displayScore}/${disp.ownWicketsLost}`;
    const ovEl = document.createElement('div');
    ovEl.className = 'score-overs';
    ovEl.textContent = `${disp.oversText} ov · ${batTeamName}`;
    scoreRow.append(totalEl, ovEl);

    const metaRow = document.createElement('div');
    metaRow.className = 'btn-group';
    if (stage1) {
      const bPill = document.createElement('span');
      bPill.className = 'pill pill-ok';
      bPill.textContent = `${disp.rawScore} runs + ${disp.bonusRuns} bonus (${disp.oppWicketsTaken}w × 4)`;
      metaRow.appendChild(bPill);
      if (disp.ownWicketsLost > 0) {
        const wLost = document.createElement('span');
        wLost.className = 'pill pill-warn';
        wLost.textContent = `${disp.ownWicketsLost} wkt${disp.ownWicketsLost === 1 ? '' : 's'} lost (+${disp.ownWicketsLost * 4} to opp)`;
        metaRow.appendChild(wLost);
      }
    }
    const crrP = document.createElement('span');
    crrP.className = 'pill pill-accent';
    crrP.textContent = `CRR ${sum.crr}`;
    const extP = document.createElement('span');
    extP.className = 'pill';
    extP.textContent = insights.extrasDetailText
      ? `Extras ${totalExtras} (${insights.extrasDetailText})`
      : `Extras ${totalExtras}`;
    metaRow.append(crrP, extP);
    if (activeMatch.venue) {
      const vp = document.createElement('span');
      vp.className = 'pill';
      vp.textContent = activeMatch.venue;
      metaRow.appendChild(vp);
    }
    if (activeMatch.match_id) {
      const pcA = document.createElement('a');
      pcA.className = 'pill live-pc-link';
      pcA.href = `https://play.cricket.com.au/match/${activeMatch.match_id}`;
      pcA.target = '_blank';
      pcA.rel = 'noopener noreferrer';
      pcA.textContent = 'PlayCricket →';
      metaRow.appendChild(pcA);
    }

    hero.append(innSeg, scoreRow, metaRow);

    if (activeMatch.toss) {
      const tossEl = document.createElement('div');
      tossEl.className = 'muted live-toss-line';
      tossEl.textContent = `Toss: ${activeMatch.toss}`;
      hero.appendChild(tossEl);
    }

    if (local.activeInnings === 2) {
      const firstScore = disp1.displayScore;
      if (firstScore > 0) {
        const target = firstScore + 1;
        const need = Math.max(0, target - disp2.displayScore);
        const chase = document.createElement('div');
        chase.className = 'banner';
        if (need === 0) {
          chase.textContent = `Target ${target} reached!`;
        } else if (insights.scheduledOvers) {
          const totalBallsSched = insights.scheduledOvers * 6;
          const ballsRem = Math.max(0, totalBallsSched - sum.legalBalls);
          const rrr = ballsRem > 0 ? (need / (ballsRem / 6)).toFixed(2) : null;
          chase.textContent = ballsRem > 0
            ? `Target ${target} · Need ${need} off ${ballsRem} ball${ballsRem === 1 ? '' : 's'} · RRR ${rrr}`
            : `Target ${target} · Need ${need} more run${need === 1 ? '' : 's'}`;
        } else {
          chase.textContent = `Target ${target} · Need ${need} more run${need === 1 ? '' : 's'}`;
        }
        hero.appendChild(chase);
      }
    }

    if (creaseBatters.length) {
      const creaseWrap = document.createElement('div');
      creaseWrap.className = 'live-crease-wrap';
      const creaseLbl = document.createElement('span');
      creaseLbl.className = 'section-label';
      creaseLbl.textContent = activeState?.state === 'completed' ? 'Batters at Close' : 'At the Crease';
      creaseWrap.appendChild(creaseLbl);

      const creaseRow = document.createElement('div');
      creaseRow.className = 'live-crease-row';
      for (const cb of creaseBatters) {
        const card = document.createElement('div');
        card.className = `live-batter-card${cb.onStrike ? ' striker' : ''}`;
        const nameRow = document.createElement('div');
        nameRow.className = 'live-batter-head';
        const nm = document.createElement('strong');
        nm.className = 'live-batter-name';
        nm.textContent = cb.onStrike ? `${cb.name} *` : cb.name;
        nameRow.appendChild(nm);
        if (cb.onStrike) {
          const stBadge = document.createElement('span');
          stBadge.className = 'pill pill-batting live-strike-pill';
          stBadge.textContent = 'On Strike';
          nameRow.appendChild(stBadge);
        }
        const statRow = document.createElement('div');
        statRow.className = 'live-batter-stats';
        const sc = document.createElement('span');
        sc.className = 'live-batter-score';
        sc.textContent = `${cb.runs}`;
        const bl = document.createElement('span');
        bl.className = 'live-batter-balls';
        bl.textContent = `(${cb.balls}b)`;
        statRow.append(sc, bl);
        if (cb.fours > 0 || cb.sixes > 0) {
          const bnd = document.createElement('span');
          bnd.className = 'muted live-batter-meta';
          bnd.textContent = [cb.fours ? `${cb.fours}×4` : '', cb.sixes ? `${cb.sixes}×6` : ''].filter(Boolean).join(' · ');
          statRow.appendChild(bnd);
        }
        card.append(nameRow, statRow);
        creaseRow.appendChild(card);
      }
      creaseWrap.appendChild(creaseRow);
      hero.appendChild(creaseWrap);
    }

    if (currentBowler) {
      const bowlBar = document.createElement('div');
      bowlBar.className = 'live-bowler-bar';
      const bLbl = document.createElement('span');
      bLbl.className = 'section-label';
      bLbl.textContent = activeState?.state === 'completed' ? 'Last Bowler' : 'Bowling';
      const bName = document.createElement('strong');
      bName.className = 'live-bowler-name';
      bName.textContent = currentBowler.name;
      const bFigs = document.createElement('span');
      bFigs.className = 'live-bowler-figs';
      bFigs.textContent = `${currentBowler.oversText}-${currentBowler.maidens}-${currentBowler.runs}-${currentBowler.wickets} (Econ ${currentBowler.econ})`;
      bowlBar.append(bLbl, bName, bFigs);
      hero.appendChild(bowlBar);
    }

    const insightChips = [];
    if (insights.partnership) {
      insightChips.push(`${insights.partnership.label}: ${insights.partnership.runs} (${insights.partnership.balls}b)`);
    }
    if (insights.recent3) {
      insightChips.push(`Last ${insights.recent3.overs} ov: ${insights.recent3.runs}/${insights.recent3.wickets}`);
    }
    if (insights.lastWicket) {
      const lw = insights.lastWicket;
      const batPart = lw.runs !== null ? ` ${lw.runs} (${lw.balls}b)` : '';
      insightChips.push(`Last Wkt: ${lw.batter}${batPart} · ${lw.oversText} ov`);
    }
    if (insightChips.length) {
      const insRow = document.createElement('div');
      insRow.className = 'live-insights-row';
      for (const txt of insightChips) {
        const sp = document.createElement('span');
        sp.className = 'live-insight-item';
        sp.textContent = txt;
        insRow.appendChild(sp);
      }
      hero.appendChild(insRow);
    }

    if (sum.overs.length) {
      const latestOv = sum.overs[sum.overs.length - 1];
      const ovStrip = document.createElement('div');
      ovStrip.className = 'over-strip';
      const ovL = document.createElement('span');
      ovL.className = 'section-label';
      ovL.textContent = `Over ${latestOv.overNumber}${latestOv.bowler ? ` · ${latestOv.bowler}` : ''}`;
      ovStrip.appendChild(ovL);
      for (const d of latestOv.balls) {
        const c = document.createElement('span');
        c.className = deliveryChipClass(d);
        c.textContent = formatDeliveryChip(d);
        ovStrip.appendChild(c);
      }
      hero.appendChild(ovStrip);
    }

    wrap.appendChild(hero);

    // Collapsible Score Worm (1st vs 2nd Innings)
    const worm1 = buildWormSeries(sum1);
    const worm2 = buildWormSeries(sum2);
    if (worm1.length >= 2 || worm2.length >= 2) {
      const wormCard = document.createElement('section');
      wormCard.className = 'card';
      const wDet = document.createElement('details');
      wDet.className = 'field-details';
      wDet.open = Boolean(local.wormOpen);
      wDet.addEventListener('toggle', () => { local.wormOpen = wDet.open; });
      const wSum = document.createElement('summary');
      wSum.textContent = 'Score Worm (Run Progression & Wickets)';
      wDet.appendChild(wSum);

      const wBody = document.createElement('div');
      wBody.className = 'live-worm-body';
      const legend = document.createElement('div');
      legend.className = 'live-worm-legend';
      const inn1Name = innRow1?.batting_team || activeMatch.team || '1st Innings';
      const inn2Name = innRow2?.batting_team || activeMatch.opponent || '2nd Innings';
      if (worm1.length >= 2) {
        const l1 = document.createElement('span');
        l1.className = 'worm-legend-item worm-leg-1';
        l1.textContent = `1st: ${inn1Name}`;
        legend.appendChild(l1);
      }
      if (worm2.length >= 2) {
        const l2 = document.createElement('span');
        l2.className = 'worm-legend-item worm-leg-2';
        l2.textContent = `2nd: ${inn2Name}`;
        legend.appendChild(l2);
      }
      const lw = document.createElement('span');
      lw.className = 'worm-legend-item worm-leg-w';
      lw.textContent = 'Red dot = Wicket';
      legend.appendChild(lw);

      wBody.append(legend, buildScoreWormSvg(worm1, worm2));
      wDet.appendChild(wBody);
      wormCard.appendChild(wDet);
      wrap.appendChild(wormCard);
    }

    if (!innDelivs.length && !innRow && !local.feed.playerStats.length) {
      const info = document.createElement('div');
      info.className = 'empty-box';
      info.textContent = 'No live deliveries or scorecard rows in Supabase for this match yet. As soon as PlayCricket data syncs into Supabase, this screen updates automatically.';
      wrap.appendChild(info);
      container.appendChild(wrap);
      updateStatusText();
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'gameday-grid';

    // Left: Recent Overs ball-by-ball
    const leftCol = document.createElement('div');
    leftCol.className = 'field-panel-wrap';

    const ovCard = document.createElement('section');
    ovCard.className = 'card';
    const ovHead = document.createElement('span');
    ovHead.className = 'section-label';
    ovHead.textContent = `Recent Overs (${sum.overs.length})`;
    ovCard.appendChild(ovHead);

    if (!sum.overs.length) {
      const emp = document.createElement('div');
      emp.className = 'muted';
      emp.textContent = 'No ball-by-ball deliveries recorded for this innings yet.';
      ovCard.appendChild(emp);
    } else {
      const ovList = document.createElement('div');
      ovList.className = 'drill-queue';
      for (const ov of sum.overs.slice().reverse().slice(0, 12)) {
        const item = document.createElement('div');
        item.className = 'drill-item';
        const h = document.createElement('div');
        h.className = 'drill-item-head';
        const l = document.createElement('strong');
        l.textContent = `Over ${ov.overNumber}${ov.bowler ? ` · ${ov.bowler}` : ''}`;
        const r = document.createElement('span');
        r.className = 'pill';
        r.textContent = `${ov.runs}r · ${ov.wickets}w (${formatBallsToOvers(ov.legalBalls)})`;
        h.append(l, r);
        const strip = document.createElement('div');
        strip.className = 'over-strip';
        for (const d of ov.balls) {
          const c = document.createElement('span');
          c.className = deliveryChipClass(d);
          c.textContent = formatDeliveryChip(d);
          strip.appendChild(c);
        }
        item.append(h, strip);
        ovList.appendChild(item);
      }
      ovCard.appendChild(ovList);
    }
    leftCol.appendChild(ovCard);

    if (sum.fow.length) {
      const fowCard = document.createElement('section');
      fowCard.className = 'card';
      const fl = document.createElement('span');
      fl.className = 'section-label';
      fl.textContent = stage1 ? 'Wickets Taken (+4 runs each to bowling team)' : 'Fall of Wickets';
      const fp = document.createElement('div');
      fp.className = 'muted';
      fp.textContent = sum.fow.map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.oversText})`).join(' · ');
      fowCard.append(fl, fp);
      leftCol.appendChild(fowCard);
    }

    // Right: Batting & Bowling scorecards (prefer official player_match_stats scorecard when available; fall back to deliveries summary)
    const rightCol = document.createElement('div');
    rightCol.className = 'field-panel-wrap';

    const batters = pmsBat.length
      ? pmsBat.map((p) => ({
          name: p.player_name,
          status: p.dismissal
            ? String(p.dismissal)
            : (p.not_out ? 'not out' : (stage1 ? 'not out (pairs)' : 'out')),
          runs: Number(p.runs) || 0,
          balls: Number(p.balls) || 0,
          fours: Number(p.fours) || 0,
          sixes: Number(p.sixes) || 0,
          sr: Number(p.balls) > 0 ? (((Number(p.runs) || 0) / Number(p.balls)) * 100).toFixed(1) : '0.0'
        }))
      : sum.batters.map((b) => (stage1 ? { ...b, status: 'not out (pairs)' } : b));

    const batCard = document.createElement('section');
    batCard.className = 'card';
    const batScroll = document.createElement('div');
    batScroll.className = 'table-scroll';
    const batTbl = document.createElement('table');
    batTbl.className = 'score-table';
    batTbl.innerHTML = '<caption>Batting Scorecard</caption><thead><tr><th scope="col">Batter</th><th scope="col">Status</th><th scope="col" class="num">R</th><th scope="col" class="num">B</th><th scope="col" class="num">4s</th><th scope="col" class="num">6s</th><th scope="col" class="num">SR</th></tr></thead>';
    const batBody = document.createElement('tbody');
    if (!batters.length) {
      batBody.innerHTML = '<tr><td colspan="7" class="muted">No batting entries yet.</td></tr>';
    } else {
      for (const b of batters) {
        const isStriker = Boolean(strikerName && b.name === strikerName);
        const tr = document.createElement('tr');
        if (isStriker) tr.className = 'striker-row';
        const tdN = document.createElement('td');
        const stN = document.createElement('strong');
        stN.textContent = isStriker ? `${b.name} *` : b.name;
        tdN.appendChild(stN);
        const tdS = document.createElement('td');
        tdS.className = 'muted';
        tdS.textContent = b.status;
        tr.append(tdN, tdS);
        for (const val of [b.runs, b.balls, b.fours, b.sixes, b.sr]) {
          const td = document.createElement('td');
          td.className = 'num';
          td.textContent = String(val);
          tr.appendChild(td);
        }
        batBody.appendChild(tr);
      }
    }
    batTbl.appendChild(batBody);
    batScroll.appendChild(batTbl);
    batCard.appendChild(batScroll);
    rightCol.appendChild(batCard);

    const pmsBowl = (local.feed.playerStats || [])
      .filter((p) => p.bowled && String(p.team || '').toLowerCase() !== batTeamName.toLowerCase());
    const bowlers = pmsBowl.length
      ? pmsBowl.map((p) => ({
          name: p.player_name,
          oversText: formatBallsToOvers(p.balls_bowled),
          runs: Number(p.runs_conceded) || 0,
          wickets: Number(p.wickets) || 0,
          econ: Number(p.balls_bowled) > 0 ? ((Number(p.runs_conceded) || 0) / (Number(p.balls_bowled) / 6)).toFixed(2) : '0.00',
          wides: Number(p.wides) || 0,
          noBalls: Number(p.no_balls) || 0
        }))
      : sum.bowlers;

    const bowlCard = document.createElement('section');
    bowlCard.className = 'card';
    const bowlScroll = document.createElement('div');
    bowlScroll.className = 'table-scroll';
    const bowlTbl = document.createElement('table');
    bowlTbl.className = 'score-table';
    bowlTbl.innerHTML = '<caption>Bowling Figures</caption><thead><tr><th scope="col">Bowler</th><th scope="col" class="num">O</th><th scope="col" class="num">R</th><th scope="col" class="num">W</th><th scope="col" class="num">Econ</th><th scope="col" class="num">WD</th><th scope="col" class="num">NB</th></tr></thead>';
    const bowlBody = document.createElement('tbody');
    if (!bowlers.length) {
      bowlBody.innerHTML = '<tr><td colspan="7" class="muted">No bowling entries yet.</td></tr>';
    } else {
      for (const bw of bowlers) {
        const tr = document.createElement('tr');
        const tdN = document.createElement('td');
        const stN = document.createElement('strong');
        stN.textContent = bw.name;
        tdN.appendChild(stN);
        tr.appendChild(tdN);
        for (const val of [bw.oversText, bw.runs, bw.wickets, bw.econ, bw.wides, bw.noBalls]) {
          const td = document.createElement('td');
          td.className = 'num';
          td.textContent = String(val);
          tr.appendChild(td);
        }
        bowlBody.appendChild(tr);
      }
    }
    bowlTbl.appendChild(bowlBody);
    bowlScroll.appendChild(bowlTbl);
    bowlCard.appendChild(bowlScroll);
    rightCol.appendChild(bowlCard);

    grid.append(leftCol, rightCol);
    wrap.appendChild(grid);
    container.appendChild(wrap);
    updateStatusText();
  }

  let initialLoaded = false;
  function ensureLoadedAndRender() {
    if (!initialLoaded) {
      initialLoaded = true;
      loadMatches({ keepMatch: false });
      return;
    }
    render();
    scheduleNextPoll();
  }

  function destroy() {
    clearTimers();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    render: ensureLoadedAndRender,
    refresh: () => loadFeed({ silent: false }),
    destroy
  };
}
