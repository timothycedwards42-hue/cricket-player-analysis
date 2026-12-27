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

  // Overflow Tools menu for secondary Owner/Coach/Auth controls
  const menuWrap = document.createElement('div');
  menuWrap.className = 'topbar-menu-wrap';
  const pendingJobs = Number(state.pendingBatchJobs || 0);
  const menuBtn = document.createElement('button');
  menuBtn.type = 'button';
  menuBtn.className = `btn topbar-menu-trigger${pendingJobs > 0 ? ' btn-primary' : ''}`;
  menuBtn.setAttribute('aria-haspopup', 'menu');
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.textContent = pendingJobs > 0 ? `Tools (${pendingJobs}) ▾` : 'Tools ▾';
  menuBtn.title = 'Open tools, Field Mode, Capture, Access & account menu';

  const menuPanel = document.createElement('div');
  menuPanel.className = 'topbar-menu-panel';
  menuPanel.setAttribute('role', 'menu');
  menuPanel.hidden = true;

  const closeMenu = () => {
    menuPanel.hidden = true;
    menuBtn.setAttribute('aria-expanded', 'false');
  };

  const addMenuButton = (label, onClick, { title = '', dotClass = '', primary = false, danger = false } = {}) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `topbar-menu-item${primary ? ' primary' : ''}${danger ? ' danger' : ''}`;
    item.setAttribute('role', 'menuitem');
    if (title) item.title = title;
    if (dotClass) {
      const s = document.createElement('span');
      s.className = `status-dot ${dotClass}`;
      item.appendChild(s);
    }
    item.appendChild(document.createTextNode(label));
    item.addEventListener('click', () => {
      closeMenu();
      onClick?.();
    });
    menuPanel.appendChild(item);
    return item;
  };

  if (audience.canSeeCoachingHub) {
    const fieldLink = document.createElement('a');
    fieldLink.className = 'topbar-menu-item';
    fieldLink.setAttribute('role', 'menuitem');
    const tok = getActiveShareToken();
    fieldLink.href = tok ? `./field/#token=${encodeURIComponent(tok)}` : './field/';
    fieldLink.textContent = 'Field Mode';
    fieldLink.title = 'Open offline-first Field Mode PWA (Timer, Voice Memos & Field Planner)';
    fieldLink.addEventListener('click', () => closeMenu());
    menuPanel.appendChild(fieldLink);
  }

  if (audience.canUseCapture) {
    addMenuButton('Capture & Cut', () => handlers.onSelectView('capture'), {
      title: 'Open video ingest, YouTube bridge & Auto-Find cutter',
      primary: state.activeView === 'capture'
    });
  }

  if (audience.canShare) {
    addMenuButton('Access', () => handlers.onOpenShare?.(), {
      title: 'Manage share links and team access control'
    });
  }

  if (audience.canGoLive && !liveActive) {
    addMenuButton('Go Live', () => handlers.onStartLive?.(), {
      title: 'Start a live synced coaching room with voice'
    });
  }

  if (audience.canRunAi) {
    const sep = document.createElement('div');
    sep.className = 'topbar-menu-sep';
    menuPanel.appendChild(sep);

    addMenuButton('AI Key', () => handlers.onOpenAiSettings?.(), {
      title: state.hasAiKey ? 'Gemini API key configured — click to edit' : 'Add Gemini API key for AI analysis & summaries',
      dotClass: state.hasAiKey ? 'ok' : ''
    });

    addMenuButton(pendingJobs > 0 ? `Batch Jobs (${pendingJobs})` : 'Batch Jobs', () => handlers.onOpenBatchJobs?.(), {
      title: 'Manage Gemini Batch API (50% Off) jobs',
      primary: pendingJobs > 0
    });
  }

  if (state.access?.source === 'auth') {
    const sep = document.createElement('div');
    sep.className = 'topbar-menu-sep';
    menuPanel.appendChild(sep);

    const accMeta = document.createElement('div');
    accMeta.className = 'topbar-menu-meta';
    accMeta.textContent = `${audience.label}${state.access.user?.email ? ` · ${state.access.user.email}` : ''}`;
    menuPanel.appendChild(accMeta);

    addMenuButton('Sign Out', () => handlers.onSignOut?.(), { danger: true });
  } else if (state.access?.source === 'legacy_open' && !state.lockedShareMode) {
    const sep = document.createElement('div');
    sep.className = 'topbar-menu-sep';
    menuPanel.appendChild(sep);
    addMenuButton('Sign In', () => handlers.onOpenSignIn?.(), {
      title: 'Sign in as Owner or Coach'
    });
  }

  if (menuPanel.children.length > 0) {
    menuBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = menuPanel.hidden;
      menuPanel.hidden = !willOpen;
      menuBtn.setAttribute('aria-expanded', String(willOpen));
    });
    menuPanel.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeMenu();
        menuBtn.focus();
      }
    });
    outsideClickHandler = (ev) => {
      if (!menuWrap.contains(ev.target)) closeMenu();
    };
    document.addEventListener('click', outsideClickHandler);
    menuWrap.append(menuBtn, menuPanel);
  }

  right.append(cmdBtn, dot, refBtn);
  if (menuWrap.children.length > 0) right.appendChild(menuWrap);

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
