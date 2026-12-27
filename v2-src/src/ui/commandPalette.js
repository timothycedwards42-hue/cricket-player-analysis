import { getIdealClipAutoLabel, SHOT_LABELS, ANGLE_LABELS } from '../data/idealCatalog.js';
import { getAudienceCapabilities } from '../data/audience.js';
import { getActiveShareToken } from '../data/authSession.js';

export function createCommandPalette({ getState, handlers }) {
  const dialog = document.createElement('dialog');
  dialog.id = 'cmdPaletteDialog';
  dialog.className = 'cmd-dialog';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'cmd-input';
  input.placeholder = 'Jump to a player, clip, model reference, or view...';
  input.setAttribute('aria-label', 'Command palette search');

  const listEl = document.createElement('div');
  listEl.className = 'cmd-list';

  dialog.append(input, listEl);
  document.body.appendChild(dialog);

  let items = [];
  let selectedIdx = 0;

  // Light dismiss on backdrop click
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  function buildItems(query) {
    const state = getState();
    const audience = state.audience || getAudienceCapabilities('owner');
    const q = query.trim().toLowerCase();
    const out = [
      { label: 'Switch to Studio', sub: 'View', hay: 'switch studio home workbench brief', run: () => handlers.onSelectView('studio') },
      { label: 'Switch to Flag & Clip Explorer', sub: 'View', hay: 'switch explorer flag search filter trend clips', run: () => handlers.onSelectView('explorer') },
      { label: 'Switch to Split View', sub: 'View', hay: 'switch split view overlay compare side by side', run: () => handlers.onSelectView('split') },
      { label: 'Switch to Ideal Library', sub: 'View', hay: 'switch ideal library model reference stills', run: () => handlers.onSelectView('ideal') },
      {
        label: 'Open Training Plan',
        sub: 'Action',
        hay: 'open training plan drills manage practice',
        run: () => {
          handlers.onSelectView('studio');
          if (!state.expandTrainingPlan) handlers.onToggleTrainingPlan?.();
        }
      }
    ];
    if (audience.canSeeCoachingHub) {
      out.push({ label: 'Switch to Coaching Hub', sub: 'View', hay: 'switch coaching hub teams training plans drills philosophy', run: () => handlers.onSelectView('coaching') });
      out.push({ label: 'Open Match Explorer (Ball-by-Ball Query Lab)', sub: 'Coach Portal', hay: 'match explorer sql ball by ball stats query lab', run: () => handlers.onOpenMatchExplorer?.() });
      out.push({
        label: 'Open Field Mode (Offline Oval PWA)',
        sub: 'Coach Portal',
        hay: 'open field mode offline oval pwa timer voice memo field planner',
        run: () => {
          const tok = getActiveShareToken();
          window.location.href = tok ? `./field/#token=${encodeURIComponent(tok)}` : './field/';
        }
      });
      out.push({ label: 'Open Coaching Philosophy & AI', sub: 'Settings', hay: 'settings coaching philosophy ai directives prompt', run: () => handlers.onOpenCoachSettingsTab?.('philosophy') });
      out.push({ label: 'Open Drill Library', sub: 'Settings', hay: 'settings drill library custom drills training', run: () => handlers.onOpenCoachSettingsTab?.('library') });
    }
    if (audience.canUseCapture) {
      out.push({ label: 'Switch to Capture & Cut', sub: 'View', hay: 'switch capture cut youtube trim autofind', run: () => handlers.onSelectView('capture') });
    }

    if (audience.canSwitchPlayers) {
      for (const p of state.players) {
        out.push({
          label: p.name,
          sub: `Player · ${p.clipCount} clips`,
          hay: `${p.name} player`.toLowerCase(),
          run: () => {
            handlers.onSelectPlayer(p.name);
            if (state.activeView === 'ideal') handlers.onSelectView('studio');
          }
        });
      }
    }

    for (const c of state.workspace?.clips || []) {
      const title = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
      out.push({
        label: title,
        sub: `Clip · ${c.role} · ${c.dateKey}${c.footwork ? ` · ${c.footwork}` : ''}`,
        hay: `${title} ${c.role} ${c.dateKey} ${c.footwork} ${c.sessionTag}`.toLowerCase(),
        run: () => {
          handlers.onSelectClip(c.id);
          handlers.onSelectView('studio');
        }
      });
    }

    const modelClips = Array.isArray(state.modelClips) ? state.modelClips : [];
    for (const mc of modelClips) {
      const label = getIdealClipAutoLabel(mc, modelClips);
      const shotTxt = SHOT_LABELS[mc.idealShotKey] || '';
      const angTxt = ANGLE_LABELS[mc.idealAngleKey] || '';
      out.push({
        label,
        sub: 'Model / Reference · Open in Split View',
        hay: `${label} ${shotTxt} ${angTxt} ${mc.idealShotKey} ${mc.idealAngleKey} model reference ideal`.toLowerCase(),
        run: () => handlers.onCompareInSplit(state.activeClipId, mc.id)
      });
    }

    const actions = [
      { label: 'Filter: All Disciplines', sub: 'Action', hay: 'filter all discipline', run: () => handlers.onSelectDiscipline('all') },
      { label: 'Filter: Batting Only', sub: 'Action', hay: 'filter batting', run: () => handlers.onSelectDiscipline('batting') },
      { label: 'Filter: Bowling Only', sub: 'Action', hay: 'filter bowling', run: () => handlers.onSelectDiscipline('bowling') },
      { label: 'Refresh Cloud Data', sub: 'Action', hay: 'refresh sync reload cloud', run: () => handlers.onRefresh() }
    ];
    out.push(...actions);

    if (!q) return out.slice(0, 28);
    const tokens = q.split(/\s+/);
    return out.filter((it) => tokens.every((t) => it.hay.includes(t))).slice(0, 28);
  }

  function renderList() {
    listEl.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = 'No matching players, clips, model references, or actions.';
      listEl.appendChild(empty);
      return;
    }
    items.forEach((it, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-item${idx === selectedIdx ? ' selected' : ''}`;
      const left = document.createElement('span');
      left.textContent = it.label;
      const right = document.createElement('span');
      right.className = 'cmd-item-sub';
      right.textContent = it.sub;
      btn.append(left, right);
      btn.addEventListener('click', () => {
        dialog.close();
        it.run();
      });
      listEl.appendChild(btn);
    });
  }

  input.addEventListener('input', () => {
    items = buildItems(input.value);
    selectedIdx = 0;
    renderList();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) {
        selectedIdx = (selectedIdx + 1) % items.length;
        renderList();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) {
        selectedIdx = (selectedIdx - 1 + items.length) % items.length;
        renderList();
      }
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      e.preventDefault();
      const chosen = items[selectedIdx];
      dialog.close();
      chosen.run();
    }
  });

  function open() {
    input.value = '';
    items = buildItems('');
    selectedIdx = 0;
    renderList();
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    input.focus();
  }

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
  });

  return { open };
}
