import { getAudienceCapabilities } from '../data/audience.js';
import { getActiveShareToken } from '../data/authSession.js';

let outsideClickHandler = null;

export function renderTopBar(container, state, handlers) {
  if (outsideClickHandler) {
    document.removeEventListener('click', outsideClickHandler);
    outsideClickHandler = null;
  }

  const audience = state.audience || getAudienceCapabilities('owner');
  container.innerHTML = '';
  const bar = document.createElement('header');
  bar.className = 'topbar topbar-structured';

  const isCoachPortal = state.activeView === 'coaching';

  // --- Row 1: Primary Navigation & Actions ---
  const mainRow = document.createElement('div');
  mainRow.className = 'topbar-row topbar-main';

  const left = document.createElement('div');
  left.className = 'topbar-left';
  const brand = document.createElement('span');
  brand.className = 'brand';
  brand.textContent = 'Cricket Studio';
  const pill = document.createElement('span');
  pill.className = 'preview-pill';
  pill.textContent = audience.isOwner ? 'v2' : audience.label;
  left.append(brand, pill);

  if (audience.canSeeCoachingHub) {
    const portalSeg = document.createElement('div');
    portalSeg.className = 'portal-switcher';
    portalSeg.setAttribute('role', 'tablist');
    portalSeg.setAttribute('aria-label', 'Switch portal');
    for (const [val, label] of [
      ['player', 'Player Portal'],
      ['coach', 'Coach Portal']
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'tab';
      const active = val === 'coach' ? isCoachPortal : !isCoachPortal;
      b.setAttribute('aria-selected', String(active));
      b.className = `portal-btn${active ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => handlers.onSelectPortal?.(val));
      portalSeg.appendChild(b);
    }
    left.appendChild(portalSeg);
  }

  if (isCoachPortal) {
    const jumpPlayer = state.selectedPlayer || state.players[0]?.name || '';
    if (jumpPlayer) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn';
      jumpBtn.textContent = `Open ${jumpPlayer} →`;
      jumpBtn.title = `Jump back to ${jumpPlayer} in Player Portal`;
      jumpBtn.addEventListener('click', () => handlers.onSelectPortal?.('player'));
      left.appendChild(jumpBtn);
    }
  }

  const right = document.createElement('div');
  right.className = 'topbar-right';

  // Keep live room badge visible when active so host never loses sight of it
  const liveActive = Boolean(state.live?.active);
  if (audience.canGoLive && liveActive) {
    const liveBtn = document.createElement('button');
    liveBtn.type = 'button';
    liveBtn.className = 'btn btn-live';
    liveBtn.textContent = `Live (${Math.max(1, state.live.peers?.length || 1)})`;
    liveBtn.title = 'Copy live invite link';
    liveBtn.addEventListener('click', () => handlers.onCopyLiveLink?.());
    right.appendChild(liveBtn);
  }

  if (!audience.isOwner) {
    const roleBadge = document.createElement('span');
    roleBadge.className = `pill ${audience.isPlayer ? 'pill-batting' : 'pill-accent'}`;
    roleBadge.textContent = audience.label;
    right.appendChild(roleBadge);
  }

  const cmdBtn = document.createElement('button');
  cmdBtn.type = 'button';
  cmdBtn.className = 'btn topbar-search-btn';
  cmdBtn.innerHTML = 'Search <span class="kbd">⌘K</span>';
  cmdBtn.addEventListener('click', () => handlers.onOpenPalette());

  const dot = document.createElement('span');
  const backendMode = state.access?.backendMode || 'legacy';
  const modeLabel = backendMode === 'hardened'
    ? 'Hardened RLS'
    : (backendMode === 'phase1' ? 'Phase 1 (Open)' : 'Legacy');
  dot.className = `status-dot ${state.syncError ? 'err' : (state.players.length || state.access?.status === 'ready' ? 'ok' : '')}`;
  dot.title = state.syncError ? `Supabase error: ${state.syncError}` : `Connected to Supabase (${modeLabel})`;

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'btn';
  refBtn.textContent = state.loadingWorkspace ? 'Syncing...' : 'Refresh';
  refBtn.disabled = state.loadingWorkspace;
  refBtn.addEventListener('click', () => handlers.onRefresh());

  // Dropdown menu builder (Tools for active workflows, Settings for configuration)
  const closeAllMenus = [];
  const createDropdown = (triggerLabel, { title = '', primary = false } = {}) => {
    const wrap = document.createElement('div');
    wrap.className = 'topbar-menu-wrap';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn topbar-menu-trigger${primary ? ' btn-primary' : ''}`;
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = triggerLabel;
    if (title) btn.title = title;

    const panel = document.createElement('div');
    panel.className = 'topbar-menu-panel';
    panel.setAttribute('role', 'menu');
    panel.hidden = true;

    const close = () => {
      panel.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    };
    closeAllMenus.push(close);

    const addButton = (label, onClick, { itemTitle = '', dotClass = '', itemPrimary = false, danger = false } = {}) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `topbar-menu-item${itemPrimary ? ' primary' : ''}${danger ? ' danger' : ''}`;
      item.setAttribute('role', 'menuitem');
      if (itemTitle) item.title = itemTitle;
      if (dotClass) {
        const s = document.createElement('span');
        s.className = `status-dot ${dotClass}`;
        item.appendChild(s);
      }
      item.appendChild(document.createTextNode(label));
      item.addEventListener('click', () => {
        close();
        onClick?.();
      });
      panel.appendChild(item);
      return item;
    };

    const addSep = () => {
      if (!panel.children.length) return;
      const sep = document.createElement('div');
      sep.className = 'topbar-menu-sep';
      panel.appendChild(sep);
    };

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = panel.hidden;
      closeAllMenus.forEach((fn) => fn());
      panel.hidden = !willOpen;
      btn.setAttribute('aria-expanded', String(willOpen));
    });
    panel.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        close();
        btn.focus();
      }
    });

    wrap.append(btn, panel);
    return { wrap, panel, close, addButton, addSep };
  };

  // 1. Tools menu (active workflows)
  const pendingJobs = Number(state.pendingBatchJobs || 0);
  const toolsMenu = createDropdown(pendingJobs > 0 ? `Tools (${pendingJobs}) ▾` : 'Tools ▾', {
    title: 'Active tools: Field Mode, Capture & Cut, Go Live, Batch Jobs',
    primary: pendingJobs > 0
  });

  if (audience.canSeeCoachingHub) {
    const fieldLink = document.createElement('a');
    fieldLink.className = 'topbar-menu-item';
    fieldLink.setAttribute('role', 'menuitem');
    const tok = getActiveShareToken();
    fieldLink.href = tok ? `./field/#token=${encodeURIComponent(tok)}` : './field/';
    fieldLink.textContent = 'Field Mode';
    fieldLink.title = 'Open offline-first Field Mode PWA (Timer, Voice Memos & Field Planner)';
    fieldLink.addEventListener('click', () => toolsMenu.close());
    toolsMenu.panel.appendChild(fieldLink);
  }

  if (audience.canUseCapture) {
    toolsMenu.addButton('Capture & Cut', () => handlers.onSelectView('capture'), {
      itemTitle: 'Open video ingest, YouTube bridge & Auto-Find cutter',
      itemPrimary: state.activeView === 'capture'
    });
  }

  if (audience.canGoLive && !liveActive) {
    toolsMenu.addButton('Go Live', () => handlers.onStartLive?.(), {
      itemTitle: 'Start a live synced coaching room with voice'
    });
  }

  if (audience.canRunAi) {
    toolsMenu.addSep();
    toolsMenu.addButton(pendingJobs > 0 ? `Batch Jobs (${pendingJobs})` : 'Batch Jobs', () => handlers.onOpenBatchJobs?.(), {
      itemTitle: 'Manage Gemini Batch API (50% Off) jobs',
      itemPrimary: pendingJobs > 0
    });
  }

  // 2. Settings menu (configuration & account)
  const settingsMenu = createDropdown('Settings ▾', {
    title: 'Coaching Philosophy & AI, Drill Library, AI Key, Access & Account'
  });

  if (audience.canSeeCoachingHub) {
    settingsMenu.addButton('Coaching Philosophy & AI', () => handlers.onOpenCoachSettingsTab?.('philosophy'), {
      itemTitle: 'Configure coaching philosophy and AI directives'
    });
    settingsMenu.addButton('Drill Library', () => handlers.onOpenCoachSettingsTab?.('library'), {
      itemTitle: 'Manage curated and custom coaching drills'
    });
  }

  if (audience.canRunAi || audience.canShare) {
    settingsMenu.addSep();
  }

  if (audience.canRunAi) {
    settingsMenu.addButton('AI Key', () => handlers.onOpenAiSettings?.(), {
      itemTitle: state.hasAiKey ? 'Gemini API key configured — click to edit' : 'Add Gemini API key for AI analysis & summaries',
      dotClass: state.hasAiKey ? 'ok' : ''
    });
  }

  if (audience.canShare) {
    settingsMenu.addButton('Access', () => handlers.onOpenShare?.(), {
      itemTitle: 'Manage share links and team access control'
    });
  }

  if (state.access?.source === 'auth') {
    settingsMenu.addSep();
    const accMeta = document.createElement('div');
    accMeta.className = 'topbar-menu-meta';
    accMeta.textContent = `${audience.label}${state.access.user?.email ? ` · ${state.access.user.email}` : ''}`;
    settingsMenu.panel.appendChild(accMeta);
    settingsMenu.addButton('Sign Out', () => handlers.onSignOut?.(), { danger: true });
  } else if (state.access?.source === 'legacy_open' && !state.lockedShareMode) {
    settingsMenu.addSep();
    settingsMenu.addButton('Sign In', () => handlers.onOpenSignIn?.(), {
      itemTitle: 'Sign in as Owner or Coach'
    });
  }

  outsideClickHandler = (ev) => {
    if (!toolsMenu.wrap.contains(ev.target)) toolsMenu.close();
    if (!settingsMenu.wrap.contains(ev.target)) settingsMenu.close();
  };
  document.addEventListener('click', outsideClickHandler);

  right.append(cmdBtn, dot, refBtn);
  if (toolsMenu.panel.children.length > 0) right.appendChild(toolsMenu.wrap);
  if (settingsMenu.panel.children.length > 0) right.appendChild(settingsMenu.wrap);

  mainRow.append(left, right);
  bar.appendChild(mainRow);

  // --- Row 2: Contextual Player Portal Sub-Bar (tabs + filters) ---
  if (!isCoachPortal) {
    const subRow = document.createElement('div');
    subRow.className = 'topbar-row topbar-sub';

    const viewSeg = document.createElement('div');
    viewSeg.className = 'segmented sub-tabs';
    viewSeg.setAttribute('role', 'tablist');
    viewSeg.setAttribute('aria-label', 'Player portal view');
    const modelCount = Array.isArray(state.modelClips) ? state.modelClips.length : 0;
    const viewTabs = [
      ['studio', 'Studio'],
      ['explorer', 'Explorer'],
      ['split', 'Split View'],
      ['ideal', `Ideal Library (${modelCount})`]
    ];

    for (const [val, label] of viewTabs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'tab';
      b.setAttribute('aria-selected', String(state.activeView === val));
      b.className = `seg-btn${state.activeView === val ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => handlers.onSelectView(val));
      viewSeg.appendChild(b);
    }

    const filters = document.createElement('div');
    filters.className = 'topbar-filters';
    if (state.activeView === 'ideal' || state.activeView === 'capture') {
      filters.style.opacity = '0.55';
    }

    if (audience.canSwitchPlayers) {
      const playerSel = document.createElement('select');
      playerSel.className = 'ctrl-select';
      playerSel.setAttribute('aria-label', 'Select player');
      if (!state.players.length) {
        const o = document.createElement('option');
        o.value = '';
        o.textContent = state.loadingIndex ? 'Loading players...' : 'No players';
        playerSel.appendChild(o);
      } else {
        const selLow = String(state.selectedPlayer || '').trim().toLowerCase();
        let matchedName = '';
        for (const p of state.players) {
          const o = document.createElement('option');
          o.value = p.name;
          o.textContent = `${p.name} (${p.clipCount})`;
          if (!matchedName && (p.name === state.selectedPlayer || p.name.toLowerCase() === selLow)) {
            o.selected = true;
            matchedName = p.name;
          }
          playerSel.appendChild(o);
        }
        if (matchedName) playerSel.value = matchedName;
      }
      playerSel.addEventListener('change', () => handlers.onSelectPlayer(playerSel.value));
      filters.appendChild(playerSel);
    } else {
      const locked = document.createElement('span');
      locked.className = 'player-lock-pill';
      locked.textContent = state.selectedPlayer || 'Player';
      filters.appendChild(locked);
    }

    if (state.activeView !== 'explorer') {
      const seg = document.createElement('div');
      seg.className = 'segmented';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Filter discipline');
      const allClips = state.workspace?.clips || [];
      const dateScopedClips = state.selectedDate && state.selectedDate !== 'all'
        ? allClips.filter((c) => c.dateKey === state.selectedDate)
        : allClips;
      const batCount = dateScopedClips.filter((c) => c.role === 'batting').length;
      const bowlCount = dateScopedClips.filter((c) => c.role === 'bowling').length;
      for (const [val, label] of [
        ['all', `All (${dateScopedClips.length})`],
        ['batting', `Batting (${batCount})`],
        ['bowling', `Bowling (${bowlCount})`]
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `seg-btn${state.discipline === val ? ' active' : ''}`;
        b.textContent = label;
        b.disabled = Boolean(state.loadingWorkspace);
        b.addEventListener('click', () => handlers.onSelectDiscipline(val));
        seg.appendChild(b);
      }

      const disciplineClips = allClips.filter((c) => state.discipline === 'all' || c.role === state.discipline);
      const dateSel = document.createElement('select');
      dateSel.className = 'ctrl-select';
      dateSel.setAttribute('aria-label', 'Filter session date');
      dateSel.disabled = Boolean(state.loadingWorkspace);
      const allOpt = document.createElement('option');
      allOpt.value = 'all';
      allOpt.textContent = `All Dates (${disciplineClips.length})`;
      if (state.selectedDate === 'all') allOpt.selected = true;
      dateSel.appendChild(allOpt);
      for (const dk of state.availableDates) {
        const dkCount = disciplineClips.filter((c) => c.dateKey === dk).length;
        const o = document.createElement('option');
        o.value = dk;
        o.textContent = `${dk} (${dkCount})`;
        if (dk === state.selectedDate) o.selected = true;
        dateSel.appendChild(o);
      }
      dateSel.addEventListener('change', () => handlers.onSelectDate(dateSel.value));

      filters.append(seg, dateSel);
    }
    subRow.append(viewSeg, filters);
    bar.appendChild(subRow);
  }

  container.appendChild(bar);
}
