import { getAudienceCapabilities } from '../data/audience.js';
import { getActiveShareToken } from '../data/authSession.js';

export function renderTopBar(container, state, handlers) {
  const audience = state.audience || getAudienceCapabilities('owner');
  container.innerHTML = '';
  const bar = document.createElement('header');
  bar.className = 'topbar';

  // Left: Brand + Higher-Level Portal Switcher + Contextual Player Sub-Tabs
  const left = document.createElement('div');
  left.className = 'topbar-left';
  const brand = document.createElement('span');
  brand.className = 'brand';
  brand.textContent = 'Cricket Studio';
  const pill = document.createElement('span');
  pill.className = 'preview-pill';
  pill.textContent = audience.isOwner ? 'v2' : audience.label;

  const isCoachPortal = state.activeView === 'coaching';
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

  if (!isCoachPortal) {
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
    left.appendChild(viewSeg);
  }

  // Center: Contextual controls (Player filters in Player Portal, quick jump in Coach Portal)
  const center = document.createElement('div');
  center.className = 'topbar-center';

  if (isCoachPortal) {
    const jumpPlayer = state.selectedPlayer || state.players[0]?.name || '';
    if (jumpPlayer) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'btn';
      jumpBtn.textContent = `Open ${jumpPlayer} →`;
      jumpBtn.title = `Jump back to ${jumpPlayer} in Player Portal`;
      jumpBtn.addEventListener('click', () => handlers.onSelectPortal?.('player'));
      center.appendChild(jumpBtn);
    }
  } else {
    if (state.activeView === 'ideal' || state.activeView === 'capture') {
      center.style.opacity = '0.55';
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
      center.appendChild(playerSel);
    } else {
      const locked = document.createElement('span');
      locked.className = 'player-lock-pill';
      locked.textContent = state.selectedPlayer || 'Player';
      center.appendChild(locked);
    }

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

    center.append(seg, dateSel);
  }

  // Right: Capture & Cut utility + Share + Go Live + AI Key + Batch Jobs + Search Cmd+K + Status dot + Refresh
  const right = document.createElement('div');
  right.className = 'topbar-right';

  if (audience.canSeeCoachingHub) {
    const fieldLink = document.createElement('a');
    fieldLink.className = 'btn';
    const tok = getActiveShareToken();
    fieldLink.href = tok ? `./field/#token=${encodeURIComponent(tok)}` : './field/';
    fieldLink.textContent = 'Field Mode';
    fieldLink.title = 'Open offline-first Field Mode PWA (Timer, Voice Memos & Field Planner)';
    right.appendChild(fieldLink);
  }

  if (audience.canUseCapture) {
    const capBtn = document.createElement('button');
    capBtn.type = 'button';
    capBtn.className = `btn${state.activeView === 'capture' ? ' btn-primary' : ''}`;
    capBtn.textContent = 'Capture & Cut';
    capBtn.title = 'Open video ingest, YouTube bridge & Auto-Find cutter';
    capBtn.addEventListener('click', () => handlers.onSelectView('capture'));
    right.appendChild(capBtn);
  }

  if (!audience.isOwner) {
    const roleBadge = document.createElement('span');
    roleBadge.className = `pill ${audience.isPlayer ? 'pill-batting' : 'pill-accent'}`;
    roleBadge.textContent = audience.label;
    right.appendChild(roleBadge);
  }

  if (audience.canShare) {
    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'btn';
    shareBtn.textContent = 'Access';
    shareBtn.title = 'Manage share links and team access control';
    shareBtn.addEventListener('click', () => handlers.onOpenShare?.());
    right.appendChild(shareBtn);
  }

  if (audience.canGoLive) {
    const liveActive = Boolean(state.live?.active);
    const liveBtn = document.createElement('button');
    liveBtn.type = 'button';
    liveBtn.className = `btn${liveActive ? ' btn-live' : ''}`;
    liveBtn.textContent = liveActive
      ? `Live (${Math.max(1, state.live.peers?.length || 1)})`
      : 'Go Live';
    liveBtn.title = liveActive
      ? 'Copy live invite link'
      : 'Start a live synced coaching room with voice';
    liveBtn.addEventListener('click', () => {
      if (liveActive) handlers.onCopyLiveLink?.();
      else handlers.onStartLive?.();
    });
    right.appendChild(liveBtn);
  }

  if (audience.canRunAi) {
    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'btn';
    aiBtn.title = state.hasAiKey ? 'Gemini API key configured — click to edit' : 'Add Gemini API key for AI analysis & summaries';
    const aiDot = document.createElement('span');
    aiDot.className = `status-dot ${state.hasAiKey ? 'ok' : ''}`;
    aiBtn.append(aiDot, document.createTextNode('AI Key'));
    aiBtn.addEventListener('click', () => handlers.onOpenAiSettings?.());

    const pendingJobs = Number(state.pendingBatchJobs || 0);
    const jobsBtn = document.createElement('button');
    jobsBtn.type = 'button';
    jobsBtn.className = `btn${pendingJobs > 0 ? ' btn-primary' : ''}`;
    jobsBtn.textContent = pendingJobs > 0 ? `Batch Jobs (${pendingJobs})` : 'Batch Jobs';
    jobsBtn.title = 'Manage Gemini Batch API (50% Off) jobs';
    jobsBtn.addEventListener('click', () => handlers.onOpenBatchJobs?.());
    right.append(aiBtn, jobsBtn);
  }

  const cmdBtn = document.createElement('button');
  cmdBtn.type = 'button';
  cmdBtn.className = 'btn';
  cmdBtn.innerHTML = 'Search <span class="kbd">⌘K</span>';
  cmdBtn.addEventListener('click', () => handlers.onOpenPalette());

  const dot = document.createElement('span');
  const backendMode = state.access?.backendMode || 'legacy';
  const modeLabel = backendMode === 'hardened'
    ? 'Hardened RLS'
    : (backendMode === 'phase1' ? 'Phase 1 (Open)' : 'Legacy');
  dot.className = `status-dot ${state.syncError ? 'err' : (state.players.length || state.access?.status === 'ready' ? 'ok' : '')}`;
  dot.title = state.syncError ? `Supabase error: ${state.syncError}` : `Connected to Supabase (${modeLabel})`;

  if (state.access?.source === 'auth') {
    const accPill = document.createElement('span');
    accPill.className = 'pill account-pill';
    accPill.textContent = audience.label;
    accPill.title = state.access.user?.email || 'Signed in';
    const outBtn = document.createElement('button');
    outBtn.type = 'button';
    outBtn.className = 'btn';
    outBtn.textContent = 'Sign Out';
    outBtn.addEventListener('click', () => handlers.onSignOut?.());
    right.append(accPill, outBtn);
  } else if (state.access?.source === 'legacy_open' && !state.lockedShareMode) {
    const inBtn = document.createElement('button');
    inBtn.type = 'button';
    inBtn.className = 'btn';
    inBtn.textContent = 'Sign In';
    inBtn.title = 'Sign in as Owner or Coach';
    inBtn.addEventListener('click', () => handlers.onOpenSignIn?.());
    right.appendChild(inBtn);
  }

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'btn';
  refBtn.textContent = state.loadingWorkspace ? 'Syncing...' : 'Refresh';
  refBtn.disabled = state.loadingWorkspace;
  refBtn.addEventListener('click', () => handlers.onRefresh());

  right.append(cmdBtn, dot, refBtn);

  bar.append(left, center, right);
  container.appendChild(bar);
}
