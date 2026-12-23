import {
  TTP_CATEGORY_META,
  TTP_VENUE_LABELS,
  TTP_LEVEL_LABELS,
  TTP_PHASE_GUIDES,
  COACH_TRAINING_LIBRARY,
  COACHING_PHILOSOPHY_PRESETS,
  DEFAULT_COACHING_PHILOSOPHY,
  PHILOSOPHY_FIELDS
} from '../data/teamDrillLibrary.js';
import {
  fetchCoachingWorkspace,
  fetchPlayCricketTeamRoster,
  toggleFavoriteTeam,
  saveCoachTeam,
  deleteCoachTeam,
  saveTeamTrainingPlan,
  saveCustomDrillLibrary,
  saveCoachingPhilosophy
} from '../data/coachingData.js';
import { generateAiTeamSessionDraft, hasGeminiApiKey } from '../data/aiAnalysis.js';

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

function buildRunSheetText(team, session) {
  const lines = [];
  lines.push(`${team.name} — ${session.title || 'Training Session'}`);
  lines.push(`Date: ${session.date} · Venue: ${TTP_VENUE_LABELS[session.venue] || session.venue || 'Nets'} · Level: ${TTP_LEVEL_LABELS[session.level] || session.level || 'Youth'}`);
  lines.push('');
  let cursor = 0;
  for (const m of (session.modules || [])) {
    const dur = Number(m.durationMin) || 0;
    const cat = TTP_CATEGORY_META[m.category]?.label || m.category;
    lines.push(`${formatMinOffset(cursor)}–${formatMinOffset(cursor + dur)} (${dur}m) [${cat}] ${m.title}`);
    if (m.setup) lines.push(`  Setup: ${m.setup}`);
    if (m.cues) lines.push(`  Cues: ${m.cues}`);
    cursor += dur;
  }
  lines.push('');
  lines.push(`Total Scheduled: ${cursor} min (Target: ${session.targetMin || 90} min)`);
  if (session.reviewNotes) {
    lines.push('');
    lines.push(`Review Notes: ${session.reviewNotes}`);
  }
  return lines.join('\n');
}

export function createCoachingHub(container, {
  onJumpToPlayer,
  onAssignDrillToPlayer,
  onOpenAiSettings,
  onToast
}) {
  const ch = {
    appState: null,
    loaded: false,
    loading: false,
    subTab: 'teams', // 'teams' | 'library' | 'philosophy'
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
      memo: ''
    },
    addingCustomBlock: false,
    editingModuleId: '',
    // Drill library filters
    libSearch: '',
    libCategory: 'all',
    libVenue: 'all',
    libLevel: 'all',
    libCustomOnly: false,
    addingCustomDrill: false,
    // Philosophy draft
    philDraft: { ...DEFAULT_COACHING_PHILOSOPHY },
    philSaving: false
  };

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
    if (idx >= 0) ch.teams[idx] = savedTeam;
    else ch.teams.unshift(savedTeam);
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
    render();
    if (t.isPlayCricket && !t.rosterLoaded && !t.rosterLoading) {
      loadTeamRosterIfNeeded(t);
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
        if (team.isPlayCricket && !team.rosterLoaded && !team.players.length) {
          loadTeamRosterIfNeeded(team);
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
      title: drill.title,
      category: drill.category || 'batting',
      durationMin: Math.max(5, Number(drill.durationMin) || 15),
      players: drill.players || 'Full squad',
      equipment: drill.equipment || '',
      setup: drill.setup || '',
      cues: drill.cues || ''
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
        if (!window.confirm(`Delete custom team "${ed.name}"?`)) return;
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

    // Team Header & Roster Strip
    const teamCard = document.createElement('div');
    teamCard.className = 'brief-expand-panel';

    const tHead = document.createElement('div');
    tHead.className = 'expand-top-row';
    const tTitleWrap = document.createElement('div');
    tTitleWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const tTitle = document.createElement('strong');
    tTitle.style.fontSize = '1rem';
    tTitle.textContent = activeTeam.name;
    const tBadge = document.createElement('span');
    tBadge.className = `pill ${activeTeam.isPlayCricket ? 'pill-accent' : ''}`;
    tBadge.textContent = activeTeam.isPlayCricket ? 'PlayCricket' : 'Custom Team';
    tTitleWrap.append(tTitle, tBadge);
    if (activeTeam.description) {
      const descSpan = document.createElement('span');
      descSpan.className = 'finding-meta';
      descSpan.textContent = activeTeam.description;
      tTitleWrap.appendChild(descSpan);
    }
    const tActs = document.createElement('div');
    tActs.className = 'btn-group';
    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `btn${activeTeam.isFavorite ? ' btn-primary' : ''}`;
    starBtn.textContent = activeTeam.isFavorite ? '★ Starred' : '☆ Pin to Top';
    starBtn.addEventListener('click', () => handleToggleStar(activeTeam, false));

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
    tActs.append(starBtn, editTeamBtn);
    tHead.append(tTitleWrap, tActs);
    teamCard.appendChild(tHead);

    if (activeTeam.players.length) {
      const rosterRow = document.createElement('div');
      rosterRow.className = 'coaching-roster-strip';
      for (const pName of activeTeam.players) {
        const hasClips = playerNameSet.has(pName.toLowerCase());
        const chip = document.createElement(hasClips ? 'button' : 'span');
        if (hasClips) {
          chip.type = 'button';
          chip.className = 'pill pill-clickable pill-batting';
          chip.title = `Open ${pName} in Studio`;
          chip.addEventListener('click', () => onJumpToPlayer?.(pName));
        } else {
          chip.className = 'pill';
          chip.title = 'No clips saved for this player yet';
        }
        chip.textContent = pName;
        rosterRow.appendChild(chip);
      }
      teamCard.appendChild(rosterRow);
    } else {
      const rEmp = document.createElement('div');
      rEmp.className = 'kpi-sub';
      rEmp.textContent = activeTeam.rosterLoading
        ? `Loading ${activeTeam.name} squad roster from PlayCricket...`
        : 'No players linked to this squad yet — click Edit Team to add players.';
      teamCard.appendChild(rEmp);
    }
    main.appendChild(teamCard);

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
      if (ch.aiDraftOpen) ch.addingSession = false;
      render();
    });
    const newSessBtn = document.createElement('button');
    newSessBtn.type = 'button';
    newSessBtn.className = `btn${ch.addingSession ? '' : ' btn-primary'}`;
    newSessBtn.textContent = ch.addingSession ? 'Cancel' : '+ New Session';
    newSessBtn.addEventListener('click', () => {
      ch.addingSession = !ch.addingSession;
      if (ch.addingSession) ch.aiDraftOpen = false;
      render();
    });
    sActs.append(aiBtn, newSessBtn);
    sHead.append(sLbl, sActs);
    sessCard.appendChild(sHead);

    const activeSess = getSelectedSession(activeTeam);
    if (activeTeam.trainingSessions.length) {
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
    }

    // Inline + New Session Form
    if (ch.addingSession) {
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

      fGrid.append(dWrap, tWrap, mWrap, vWrap, lWrap);
      const btns = document.createElement('div');
      btns.className = 'btn-group';
      const createBtn = document.createElement('button');
      createBtn.type = 'submit';
      createBtn.className = 'btn btn-primary';
      createBtn.textContent = 'Create Session';
      btns.appendChild(createBtn);
      form.append(fGrid, btns);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!dIn.value) return;
        const newSess = {
          id: makeId('ttp'),
          date: dIn.value,
          title: tIn.value.trim(),
          targetMin: Number(mSel.value) || 90,
          venue: vSel.value,
          level: lSel.value,
          modules: [],
          reviewNotes: ''
        };
        const nextSessions = [newSess, ...(activeTeam.trainingSessions || [])];
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
          upsertTeamLocal(saved);
          ch.selectedSessionId = newSess.id;
          ch.addingSession = false;
          onToast?.(`Created session ${newSess.date}`);
          render();
        } catch (err) {
          onToast?.(`Could not create session: ${err.message}`);
        }
      });
      sessCard.appendChild(form);
    }

    // Collapsible AI Draft Session Drawer
    if (ch.aiDraftOpen) {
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

      g.append(phWrap, vWrap, lWrap, durWrap);

      const memoTa = document.createElement('textarea');
      memoTa.className = 'comment-textarea';
      memoTa.rows = 3;
      memoTa.placeholder = 'Optional focus notes: e.g. Struggled against short ball on Saturday, sharpen backing up & slip catching, 2 bowlers on workload cap.';
      memoTa.value = ch.aiDraftInputs.memo;
      memoTa.addEventListener('input', () => { ch.aiDraftInputs.memo = memoTa.value; });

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
          const draft = await generateAiTeamSessionDraft({
            teamName: activeTeam.name,
            players: activeTeam.players || [],
            phase: ch.aiDraftInputs.phase,
            venue: ch.aiDraftInputs.venue,
            level: ch.aiDraftInputs.level,
            targetMin: ch.aiDraftInputs.targetMin,
            memo: ch.aiDraftInputs.memo,
            previousReview: prevReview,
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
      box.append(g, memoTa, actRow);

      if (ch.aiDraftResult) {
        const res = ch.aiDraftResult;
        const preview = document.createElement('div');
        preview.className = 'coaching-draft-preview';
        const pHead = document.createElement('div');
        pHead.className = 'expand-top-row';
        const pTitle = document.createElement('strong');
        const tot = res.modules.reduce((acc, m) => acc + (Number(m.durationMin) || 0), 0);
        pTitle.textContent = `Draft: ${res.title} (${tot}m · ${res.modules.length} blocks)`;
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
        for (const m of res.modules) {
          const row = document.createElement('div');
          row.className = 'finding-meta';
          row.textContent = `[${m.durationMin}m · ${TTP_CATEGORY_META[m.category]?.label || m.category}] ${m.title}`;
          ul.appendChild(row);
        }
        preview.appendChild(ul);

        const applyRow = document.createElement('div');
        applyRow.className = 'btn-group';
        const newFromDraftBtn = document.createElement('button');
        newFromDraftBtn.type = 'button';
        newFromDraftBtn.className = 'btn btn-primary';
        newFromDraftBtn.textContent = 'Create as New Session';
        newFromDraftBtn.addEventListener('click', async () => {
          const newSess = {
            id: makeId('ttp'),
            date: getTodayISO(),
            title: res.title,
            targetMin: res.targetMin,
            venue: res.venue,
            level: res.level,
            modules: res.modules,
            reviewNotes: ''
          };
          const saved = await saveTeamTrainingPlan(activeTeam, [newSess, ...activeTeam.trainingSessions], activeTeam.scratchpad);
          upsertTeamLocal(saved);
          ch.selectedSessionId = newSess.id;
          ch.aiDraftOpen = false;
          ch.aiDraftResult = null;
          onToast?.(`Saved AI session "${newSess.title}"`);
          render();
        });
        applyRow.appendChild(newFromDraftBtn);

        if (activeSess) {
          const appBtn = document.createElement('button');
          appBtn.type = 'button';
          appBtn.className = 'btn';
          appBtn.textContent = `Replace Modules in ${activeSess.date}`;
          appBtn.addEventListener('click', async () => {
            const nextSessions = activeTeam.trainingSessions.map((s) => (
              s.id === activeSess.id
                ? { ...s, title: s.title || res.title, targetMin: res.targetMin, venue: res.venue, level: res.level, modules: res.modules }
                : s
            ));
            const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
            upsertTeamLocal(saved);
            ch.aiDraftOpen = false;
            ch.aiDraftResult = null;
            onToast?.(`Updated session ${activeSess.date}`);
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
    if (activeSess) {
      const sheet = document.createElement('div');
      sheet.className = 'brief-expand-panel';

      const mods = Array.isArray(activeSess.modules) ? activeSess.modules : [];
      const schedMin = mods.reduce((acc, m) => acc + (Number(m.durationMin) || 0), 0);
      const targetMin = Math.max(15, Number(activeSess.targetMin) || 90);
      const pct = Math.min(100, Math.round((schedMin / targetMin) * 100));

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
        const txt = buildRunSheetText(activeTeam, activeSess);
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
        if (!window.confirm(`Delete session ${activeSess.date}?`)) return;
        const nextSessions = activeTeam.trainingSessions.filter((s) => s.id !== activeSess.id);
        const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
        upsertTeamLocal(saved);
        ch.selectedSessionId = saved.trainingSessions[0]?.id || '';
        onToast?.('Session deleted');
        render();
      });
      shActs.append(copyBtn, delSessBtn);
      shHead.append(shLeft, shActs);
      sheet.appendChild(shHead);

      const progTrack = document.createElement('div');
      progTrack.className = 'coaching-progress';
      const progFill = document.createElement('div');
      progFill.className = `coaching-progress-fill${schedMin > targetMin ? ' over' : ''}`;
      progFill.style.width = `${pct}%`;
      progTrack.appendChild(progFill);
      sheet.appendChild(progTrack);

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
        ch.editingModuleId = '';
        render();
      });
      modActs.append(fromLibBtn, addBlkBtn);
      sheet.appendChild(modActs);

      const saveModules = async (nextMods, msg = 'Session updated') => {
        const nextSessions = activeTeam.trainingSessions.map((s) => (
          s.id === activeSess.id ? { ...s, modules: nextMods } : s
        ));
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, nextSessions, activeTeam.scratchpad);
          upsertTeamLocal(saved);
          if (msg) onToast?.(msg);
          render();
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      };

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

        const dIn = document.createElement('input');
        dIn.type = 'number';
        dIn.min = '5';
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

        fg.append(tw, cw, dw, pw, ew, cuw);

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
        sv.textContent = initial ? 'Save Block' : 'Add Block';
        const cn = document.createElement('button');
        cn.type = 'button';
        cn.className = 'btn';
        cn.textContent = 'Cancel';
        cn.addEventListener('click', () => {
          ch.addingCustomBlock = false;
          ch.editingModuleId = '';
          render();
        });
        btns.append(sv, cn);
        form.append(fg, sTa, btns);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (!titleIn.value.trim()) return;
          await onDone({
            id: initial?.id || makeId('mod'),
            title: titleIn.value.trim(),
            category: cSel.value,
            durationMin: Math.max(5, Number(dIn.value) || 15),
            players: pIn.value.trim(),
            equipment: eqIn.value.trim(),
            setup: sTa.value.trim(),
            cues: cuIn.value.trim()
          });
        });
        return form;
      };

      if (ch.addingCustomBlock) {
        sheet.appendChild(renderModuleForm(null, async (mod) => {
          ch.addingCustomBlock = false;
          await saveModules([...mods, mod], `Added "${mod.title}"`);
        }));
      }

      if (!mods.length) {
        const emp = document.createElement('div');
        emp.className = 'empty-box';
        emp.textContent = 'No blocks in this session yet — click "+ Add from Drill Library", "+ Add Custom Block", or "AI Draft Session".';
        sheet.appendChild(emp);
      } else {
        const modList = document.createElement('div');
        modList.className = 'coaching-module-list';
        let cursor = 0;
        mods.forEach((m, idx) => {
          const dur = Number(m.durationMin) || 0;
          const startStr = formatMinOffset(cursor);
          const endStr = formatMinOffset(cursor + dur);
          cursor += dur;

          const card = document.createElement('div');
          card.className = 'coaching-module-card';
          if (ch.editingModuleId === m.id) {
            card.appendChild(renderModuleForm(m, async (updated) => {
              ch.editingModuleId = '';
              const nextMods = mods.map((x, i) => (i === idx ? updated : x));
              await saveModules(nextMods, 'Block updated');
            }));
            modList.appendChild(card);
            return;
          }

          const top = document.createElement('div');
          top.className = 'finding-top';
          const left = document.createElement('div');
          left.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
          const timeBadge = document.createElement('span');
          timeBadge.className = 'coaching-module-time';
          timeBadge.textContent = `${startStr}–${endStr} · ${dur}m`;
          const catMeta = TTP_CATEGORY_META[m.category] || { label: m.category, cls: 'pill' };
          const catPill = document.createElement('span');
          catPill.className = `pill ${catMeta.cls}`;
          catPill.textContent = catMeta.label;
          const titleEl = document.createElement('span');
          titleEl.className = 'drill-name';
          titleEl.textContent = m.title;
          left.append(timeBadge, catPill, titleEl);
          top.appendChild(left);
          card.appendChild(top);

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

          const acts = document.createElement('div');
          acts.className = 'plan-card-actions';
          const lActs = document.createElement('div');
          lActs.className = 'btn-group';
          const minus5 = document.createElement('button');
          minus5.type = 'button';
          minus5.className = 'btn';
          minus5.textContent = '-5m';
          minus5.disabled = dur <= 5;
          minus5.addEventListener('click', () => {
            const nextMods = mods.map((x, i) => (i === idx ? { ...x, durationMin: Math.max(5, dur - 5) } : x));
            saveModules(nextMods, '');
          });
          const plus5 = document.createElement('button');
          plus5.type = 'button';
          plus5.className = 'btn';
          plus5.textContent = '+5m';
          plus5.addEventListener('click', () => {
            const nextMods = mods.map((x, i) => (i === idx ? { ...x, durationMin: Math.min(90, dur + 5) } : x));
            saveModules(nextMods, '');
          });
          lActs.append(minus5, plus5);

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
            ch.editingModuleId = m.id;
            ch.addingCustomBlock = false;
            render();
          });
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'btn btn-danger-soft';
          rmBtn.textContent = 'Remove';
          rmBtn.addEventListener('click', () => {
            saveModules(mods.filter((_, i) => i !== idx), 'Block removed');
          });
          rActs.append(up, dn, edBtn, rmBtn);
          acts.append(lActs, rActs);
          card.appendChild(acts);
          modList.appendChild(card);
        });
        sheet.appendChild(modList);
      }

      // Review Notes & Team Scratchpad
      const notesGrid = document.createElement('div');
      notesGrid.className = 'coaching-notes-grid';

      const revBox = document.createElement('div');
      revBox.className = 'ai-field';
      const revLbl = document.createElement('span');
      revLbl.className = 'section-label';
      revLbl.textContent = `Post-Session Review (${activeSess.date})`;
      const revTa = document.createElement('textarea');
      revTa.className = 'comment-textarea';
      revTa.rows = 3;
      revTa.placeholder = 'What worked well? What to carry forward to next week?';
      revTa.value = activeSess.reviewNotes || '';
      const revSave = document.createElement('button');
      revSave.type = 'button';
      revSave.className = 'btn';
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
      revBox.append(revLbl, revTa, revSave);

      const spBox = document.createElement('div');
      spBox.className = 'ai-field';
      const spLbl = document.createElement('span');
      spLbl.className = 'section-label';
      spLbl.textContent = `${activeTeam.name} Scratchpad`;
      const spTa = document.createElement('textarea');
      spTa.className = 'comment-textarea';
      spTa.rows = 3;
      spTa.placeholder = 'Ongoing ideas, player availability, bowling load reminders...';
      spTa.value = activeTeam.scratchpad || '';
      const spSave = document.createElement('button');
      spSave.type = 'button';
      spSave.className = 'btn';
      spSave.textContent = 'Save Scratchpad';
      spSave.addEventListener('click', async () => {
        try {
          const saved = await saveTeamTrainingPlan(activeTeam, activeTeam.trainingSessions, spTa.value.trim());
          upsertTeamLocal(saved);
          onToast?.('Team scratchpad saved');
        } catch (err) {
          onToast?.(`Save failed: ${err.message}`);
        }
      });
      spBox.append(spLbl, spTa, spSave);

      notesGrid.append(revBox, spBox);
      sheet.appendChild(notesGrid);
      main.appendChild(sheet);
    } else {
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

      fg.append(tw, cw, dw, pw, ew, cuw);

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
        const hay = `${d.title} ${d.setup || ''} ${d.cues || ''} ${d.cue || ''} ${d.source || ''}`.toLowerCase();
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
      card.className = 'plan-card';

      const head = document.createElement('div');
      head.className = 'finding-top';
      const title = document.createElement('span');
      title.className = 'drill-name';
      title.textContent = d.title;
      const badges = document.createElement('span');
      badges.className = 'finding-top-meta';
      const cm = TTP_CATEGORY_META[d.category] || { label: d.category, cls: 'pill' };
      const cp = document.createElement('span');
      cp.className = `pill ${cm.cls}`;
      cp.textContent = cm.label;
      const dp = document.createElement('span');
      dp.className = 'pill';
      dp.textContent = `${d.durationMin}m`;
      const sp = document.createElement('span');
      sp.className = `pill ${d.isCustom ? 'pill-batting' : ''}`;
      sp.textContent = d.isCustom ? 'Custom' : (d.source || 'Library');
      badges.append(cp, dp, sp);
      head.append(title, badges);
      card.appendChild(head);

      const metaBits = [
        (d.venues || []).map((v) => TTP_VENUE_LABELS[v] || v).join(' / '),
        d.players || ''
      ].filter(Boolean).join(' · ');
      if (metaBits) {
        const mt = document.createElement('div');
        mt.className = 'finding-meta';
        mt.textContent = metaBits;
        card.appendChild(mt);
      }
      if (d.setup) {
        const st = document.createElement('div');
        st.className = 'kpi-sub';
        st.textContent = d.setup;
        card.appendChild(st);
      }
      if (d.cues || d.cue) {
        const cue = document.createElement('div');
        cue.className = 'plan-cue';
        cue.textContent = `Cues: ${d.cues || d.cue}`;
        card.appendChild(cue);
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
          if (!window.confirm(`Delete custom drill "${d.title}"?`)) return;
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
    sub.textContent = 'Guides Gemini clip analysis, Session Summaries, and AI Team Session Drafts. Synced with v1 via Supabase.';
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
        onToast?.('Coaching philosophy saved (synced with v1)');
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
    const libTotal = COACH_TRAINING_LIBRARY.length + ch.customDrills.length;
    for (const [val, lbl] of [
      ['teams', `Teams & Plans (${ch.teams.length})`],
      ['library', `Drill Library (${libTotal})`],
      ['philosophy', 'Philosophy & AI']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${ch.subTab === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        ch.subTab = val;
        render();
      });
      seg.appendChild(b);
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

    head.append(seg, rActs);
    shell.appendChild(head);

    if (ch.subTab === 'teams') shell.appendChild(renderTeamsTab());
    else if (ch.subTab === 'library') shell.appendChild(renderLibraryTab());
    else shell.appendChild(renderPhilosophyTab());

    container.appendChild(shell);
  }

  function setContext({ state } = {}) {
    ch.appState = state;
    if (!ch.loaded && !ch.loading) {
      refresh();
    } else {
      render();
    }
  }

  return { setContext, refresh, render };
}
