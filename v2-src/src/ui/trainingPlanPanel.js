import { isDrillVisibleToAudience } from '../data/audience.js';
import { confirmDialog } from './dialogs.js';

const CATEGORIES = ['Batting', 'Bowling', 'Fielding', 'Fitness'];

function makeDrillId() {
  return `drill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function getDrillCategory(d) {
  const raw = String(d?.category || d?.discipline || '').trim().toLowerCase();
  if (raw.includes('bowl')) return 'Bowling';
  if (raw.includes('field')) return 'Fielding';
  if (raw.includes('fit') || raw.includes('s&c') || raw.includes('cond')) return 'Fitness';
  return 'Batting';
}

function getDrillVisibility(d) {
  return String(d?.visibility || 'player').toLowerCase() === 'coach' ? 'coach' : 'player';
}

export function buildDrillFromSuggested(drillObj, discipline = '') {
  const rawCat = discipline === 'bowling'
    ? 'Bowling'
    : (discipline === 'batting' ? 'Batting' : getDrillCategory(drillObj));
  const targetTheme = String(drillObj?.targetTheme || '').trim();
  const drillName = String(drillObj?.name || drillObj?.drill || drillObj?.title || 'Coaching Drill').trim();
  return {
    id: makeDrillId(),
    title: drillName,
    name: drillName,
    category: rawCat,
    discipline: (discipline || rawCat).toLowerCase(),
    targetTheme,
    subCategory: targetTheme ? targetTheme : 'Session AI Drill',
    why: String(drillObj?.why || drillObj?.purpose || '').trim(),
    description: String(drillObj?.why || drillObj?.description || drillObj?.purpose || '').trim(),
    steps: Array.isArray(drillObj?.steps) ? drillObj.steps.filter(Boolean) : [],
    cue: String(drillObj?.cue || '').trim(),
    reps: String(drillObj?.volume || drillObj?.reps || '3 × 10 reps').trim(),
    volume: String(drillObj?.volume || drillObj?.reps || '3 × 10 reps').trim(),
    videoSearchQuery: drillObj?.videoSearchQuery || `cricket coaching ${rawCat.toLowerCase()} drill ${drillName}`,
    visibility: 'player',
    source: 'Session AI Summary',
    mastered: false,
    practiceCount: 0,
    lastPracticedAt: '',
    addedAt: new Date().toISOString()
  };
}

function createDrillForm({ initial = null, submitLabel = 'Save Drill', onSubmit, onCancel }) {
  const form = document.createElement('form');
  form.className = 'plan-form';

  const grid = document.createElement('div');
  grid.className = 'plan-form-grid';

  const nameWrap = document.createElement('label');
  nameWrap.className = 'ai-field';
  const nameLbl = document.createElement('span');
  nameLbl.className = 'section-label';
  nameLbl.textContent = 'Drill Name';
  const nameIn = document.createElement('input');
  nameIn.type = 'text';
  nameIn.className = 'ctrl-input';
  nameIn.placeholder = 'e.g. Drop-feed front-foot check';
  nameIn.value = initial?.name || initial?.title || '';
  nameIn.required = true;
  nameWrap.append(nameLbl, nameIn);

  const catWrap = document.createElement('label');
  catWrap.className = 'ai-field';
  const catLbl = document.createElement('span');
  catLbl.className = 'section-label';
  catLbl.textContent = 'Discipline';
  const catSel = document.createElement('select');
  catSel.className = 'ctrl-select';
  const initCat = getDrillCategory(initial);
  for (const cat of CATEGORIES) {
    const o = document.createElement('option');
    o.value = cat;
    o.textContent = cat;
    if (cat === initCat) o.selected = true;
    catSel.appendChild(o);
  }
  catWrap.append(catLbl, catSel);

  const visWrap = document.createElement('label');
  visWrap.className = 'ai-field';
  const visLbl = document.createElement('span');
  visLbl.className = 'section-label';
  visLbl.textContent = 'Visibility';
  const visSel = document.createElement('select');
  visSel.className = 'ctrl-select';
  const initVis = getDrillVisibility(initial);
  for (const [val, txt] of [['player', 'Player & Coach'], ['coach', 'Coach Only']]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = txt;
    if (val === initVis) o.selected = true;
    visSel.appendChild(o);
  }
  visWrap.append(visLbl, visSel);

  const themeWrap = document.createElement('label');
  themeWrap.className = 'ai-field';
  const themeLbl = document.createElement('span');
  themeLbl.className = 'section-label';
  themeLbl.textContent = 'Target Theme / Focus';
  const themeIn = document.createElement('input');
  themeIn.type = 'text';
  themeIn.className = 'ctrl-input';
  themeIn.placeholder = 'e.g. Head stability, late movement';
  themeIn.value = initial?.targetTheme || initial?.focus || initial?.pillar || '';
  themeWrap.append(themeLbl, themeIn);

  const cueWrap = document.createElement('label');
  cueWrap.className = 'ai-field';
  const cueLbl = document.createElement('span');
  cueLbl.className = 'section-label';
  cueLbl.textContent = 'Coaching Cue';
  const cueIn = document.createElement('input');
  cueIn.type = 'text';
  cueIn.className = 'ctrl-input';
  cueIn.placeholder = 'e.g. Nose over toes on impact';
  cueIn.value = initial?.cue || '';
  cueWrap.append(cueLbl, cueIn);

  const repsWrap = document.createElement('label');
  repsWrap.className = 'ai-field';
  const repsLbl = document.createElement('span');
  repsLbl.className = 'section-label';
  repsLbl.textContent = 'Reps / Volume';
  const repsIn = document.createElement('input');
  repsIn.type = 'text';
  repsIn.className = 'ctrl-input';
  repsIn.placeholder = '3 × 10 reps';
  repsIn.value = initial?.reps || initial?.volume || '3 × 10 reps';
  repsWrap.append(repsLbl, repsIn);

  grid.append(nameWrap, catWrap, visWrap, themeWrap, cueWrap, repsWrap);

  const whyWrap = document.createElement('label');
  whyWrap.className = 'ai-field';
  const whyLbl = document.createElement('span');
  whyLbl.className = 'section-label';
  whyLbl.textContent = 'Why / Goal';
  const whyIn = document.createElement('input');
  whyIn.type = 'text';
  whyIn.className = 'ctrl-input';
  whyIn.placeholder = 'Short reason this drill matters right now';
  whyIn.value = initial?.why || initial?.description || '';
  whyWrap.append(whyLbl, whyIn);

  const stepsWrap = document.createElement('label');
  stepsWrap.className = 'ai-field';
  const stepsLbl = document.createElement('span');
  stepsLbl.className = 'section-label';
  stepsLbl.textContent = 'Steps (one per line)';
  const stepsTa = document.createElement('textarea');
  stepsTa.className = 'comment-textarea';
  stepsTa.rows = 3;
  stepsTa.placeholder = 'Set up cone marker on off stump\nFeed 10 underarm drops\nHold finish for 2 seconds';
  stepsTa.value = Array.isArray(initial?.steps) ? initial.steps.join('\n') : '';
  stepsWrap.append(stepsLbl, stepsTa);

  const acts = document.createElement('div');
  acts.className = 'btn-group';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = submitLabel;
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => onCancel?.());
  acts.append(saveBtn, cancelBtn);

  form.append(grid, whyWrap, stepsWrap, acts);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = nameIn.value.trim();
    if (!title) {
      nameIn.focus();
      return;
    }
    const category = catSel.value;
    const steps = stepsTa.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      await onSubmit({
        title,
        name: title,
        category,
        discipline: category.toLowerCase(),
        visibility: visSel.value === 'coach' ? 'coach' : 'player',
        targetTheme: themeIn.value.trim(),
        cue: cueIn.value.trim(),
        reps: repsIn.value.trim(),
        volume: repsIn.value.trim(),
        why: whyIn.value.trim(),
        description: whyIn.value.trim(),
        steps
      });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = submitLabel;
    }
  });

  return form;
}

export function renderTrainingPlanPanel(state, audience, handlers) {
  const allDrills = Array.isArray(state.workspace?.trainingPlan) ? state.workspace.trainingPlan : [];
  const visibleDrills = allDrills.filter((d) => isDrillVisibleToAudience(d, audience));
  const statusFilter = state.trainingPlanStatusFilter || 'active';
  const discFilter = state.trainingPlanDiscFilter || 'all';
  const visFilter = audience.canSeeCoachOnly ? (state.trainingPlanVisFilter || 'all') : 'all';

  const activeCount = visibleDrills.filter((d) => !d.mastered).length;
  const masteredCount = visibleDrills.filter((d) => Boolean(d.mastered)).length;
  const coachOnlyCount = visibleDrills.filter((d) => getDrillVisibility(d) === 'coach').length;

  const panel = document.createElement('div');
  panel.className = 'brief-expand-panel';

  // Header
  const topRow = document.createElement('div');
  topRow.className = 'expand-top-row';
  const leftHead = document.createElement('div');
  leftHead.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
  const title = document.createElement('strong');
  title.textContent = `Training Plan — ${state.selectedPlayer || 'Player'}`;
  const actPill = document.createElement('span');
  actPill.className = 'pill pill-batting';
  actPill.textContent = `${activeCount} Active`;
  const masPill = document.createElement('span');
  masPill.className = 'pill';
  masPill.textContent = `${masteredCount} Mastered`;
  leftHead.append(title, actPill, masPill);
  if (audience.canSeeCoachOnly && coachOnlyCount > 0) {
    const coPill = document.createElement('span');
    coPill.className = 'pill pill-bowling';
    coPill.textContent = `${coachOnlyCount} Coach Only`;
    leftHead.appendChild(coPill);
  }

  const rightHead = document.createElement('div');
  rightHead.className = 'btn-group';
  if (audience.canManageDrills) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = `btn${state.trainingPlanAdding ? '' : ' btn-primary'}`;
    addBtn.textContent = state.trainingPlanAdding ? 'Cancel Add' : '+ Add Drill';
    addBtn.addEventListener('click', () => {
      handlers.onTrainingPlanFilterChange?.({
        trainingPlanAdding: !state.trainingPlanAdding,
        trainingPlanEditingId: ''
      });
    });
    rightHead.appendChild(addBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'link-btn';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => handlers.onToggleTrainingPlan?.());
  rightHead.appendChild(closeBtn);
  topRow.append(leftHead, rightHead);
  panel.appendChild(topRow);

  // Filter Row
  const toolbar = document.createElement('div');
  toolbar.className = 'plan-toolbar';

  const statusSeg = document.createElement('div');
  statusSeg.className = 'segmented';
  for (const [val, lbl] of [
    ['active', `Active (${activeCount})`],
    ['mastered', `Mastered (${masteredCount})`],
    ['all', `All (${visibleDrills.length})`]
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `seg-btn${statusFilter === val ? ' active' : ''}`;
    b.textContent = lbl;
    b.addEventListener('click', () => handlers.onTrainingPlanFilterChange?.({ trainingPlanStatusFilter: val }));
    statusSeg.appendChild(b);
  }

  // Status + visibility scoped pool for per-discipline option counts
  const poolForDiscCounts = visibleDrills.filter((d) => {
    if (statusFilter === 'active' && d.mastered) return false;
    if (statusFilter === 'mastered' && !d.mastered) return false;
    if (visFilter !== 'all' && getDrillVisibility(d) !== visFilter) return false;
    return true;
  });

  const discSel = document.createElement('select');
  discSel.className = 'mini-select';
  discSel.setAttribute('aria-label', 'Filter drills by discipline');
  const allDiscOpt = document.createElement('option');
  allDiscOpt.value = 'all';
  allDiscOpt.textContent = `All Disciplines (${poolForDiscCounts.length})`;
  discSel.appendChild(allDiscOpt);
  for (const cat of CATEGORIES) {
    const cnt = poolForDiscCounts.filter((d) => getDrillCategory(d) === cat).length;
    const o = document.createElement('option');
    o.value = cat.toLowerCase();
    o.textContent = `${cat} (${cnt})`;
    if (discFilter === cat.toLowerCase()) o.selected = true;
    discSel.appendChild(o);
  }
  discSel.addEventListener('change', () => {
    handlers.onTrainingPlanFilterChange?.({ trainingPlanDiscFilter: discSel.value });
  });

  toolbar.append(statusSeg, discSel);

  if (audience.canSeeCoachOnly) {
    const visSeg = document.createElement('div');
    visSeg.className = 'segmented';
    for (const [val, lbl] of [['all', 'All'], ['player', 'Player Visible'], ['coach', 'Coach Only']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${visFilter === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => handlers.onTrainingPlanFilterChange?.({ trainingPlanVisFilter: val }));
      visSeg.appendChild(b);
    }
    toolbar.appendChild(visSeg);
  }
  panel.appendChild(toolbar);

  // Add Drill Form
  if (state.trainingPlanAdding && audience.canManageDrills) {
    const defaultCat = discFilter !== 'all'
      ? (CATEGORIES.find((c) => c.toLowerCase() === discFilter) || 'Batting')
      : 'Batting';
    const addForm = createDrillForm({
      initial: { category: defaultCat },
      submitLabel: 'Save Drill',
      onSubmit: async (fields) => {
        const nextDrill = {
          id: makeDrillId(),
          ...fields,
          source: 'Coach Studio v2',
          mastered: false,
          practiceCount: 0,
          lastPracticedAt: '',
          addedAt: new Date().toISOString()
        };
        const nextDrills = [nextDrill, ...allDrills];
        await handlers.onSaveTrainingPlan?.(nextDrills, 'Drill added to training plan', {
          trainingPlanAdding: false
        });
      },
      onCancel: () => handlers.onTrainingPlanFilterChange?.({ trainingPlanAdding: false })
    });
    panel.appendChild(addForm);
  }

  // Filter drills for display
  const filtered = visibleDrills.filter((d) => {
    if (statusFilter === 'active' && d.mastered) return false;
    if (statusFilter === 'mastered' && !d.mastered) return false;
    if (discFilter !== 'all' && getDrillCategory(d).toLowerCase() !== discFilter) return false;
    if (visFilter !== 'all' && getDrillVisibility(d) !== visFilter) return false;
    return true;
  });

  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = visibleDrills.length
      ? 'No drills match the current filters.'
      : (audience.canManageDrills
          ? 'No drills yet. Click "+ Add Drill" or add drills directly from a Session Summary.'
          : 'No player drills assigned yet.');
    panel.appendChild(empty);
    return panel;
  }

  const groups = CATEGORIES
    .map((cat) => ({
      cat,
      items: filtered.filter((d) => getDrillCategory(d) === cat)
    }))
    .filter((g) => g.items.length > 0);

  for (const group of groups) {
    const groupWrap = document.createElement('div');
    groupWrap.className = 'plan-group';

    const gHead = document.createElement('div');
    gHead.className = 'plan-group-head';
    const gPill = document.createElement('span');
    gPill.className = `pill ${group.cat === 'Batting' ? 'pill-batting' : (group.cat === 'Bowling' ? 'pill-bowling' : '')}`;
    gPill.textContent = group.cat;
    const gTitle = document.createElement('span');
    gTitle.className = 'plan-group-title';
    gTitle.textContent = `${group.cat} Drills (${group.items.length})`;
    gHead.append(gPill, gTitle);
    groupWrap.appendChild(gHead);

    const grid = document.createElement('div');
    grid.className = 'plan-grid';

    group.items.forEach((d, groupIdx) => {
      const rawIdx = allDrills.indexOf(d);
      const dKey = d.id || `idx_${rawIdx}`;
      const isEditing = audience.canManageDrills && state.trainingPlanEditingId && state.trainingPlanEditingId === dKey;

      const card = document.createElement('div');
      card.className = `plan-card${d.mastered ? ' mastered' : ''}`;

      if (isEditing) {
        const editForm = createDrillForm({
          initial: d,
          submitLabel: 'Save Changes',
          onSubmit: async (fields) => {
            const nextDrills = allDrills.map((item, i) => (
              i === rawIdx ? { ...item, ...fields, updatedAt: new Date().toISOString() } : item
            ));
            await handlers.onSaveTrainingPlan?.(nextDrills, 'Drill updated', {
              trainingPlanEditingId: ''
            });
          },
          onCancel: () => handlers.onTrainingPlanFilterChange?.({ trainingPlanEditingId: '' })
        });
        card.appendChild(editForm);
        grid.appendChild(card);
        return;
      }

      const cat = getDrillCategory(d);
      const vis = getDrillVisibility(d);
      const head = document.createElement('div');
      head.className = 'finding-top';
      const nameEl = document.createElement('span');
      nameEl.className = 'drill-name';
      nameEl.textContent = d.name || d.title || 'Drill';

      const badges = document.createElement('span');
      badges.className = 'finding-top-meta';
      const catPill = document.createElement('span');
      catPill.className = `pill ${cat === 'Batting' ? 'pill-batting' : (cat === 'Bowling' ? 'pill-bowling' : '')}`;
      catPill.textContent = cat;
      badges.appendChild(catPill);

      if (audience.canManageDrills) {
        const visBtn = document.createElement('button');
        visBtn.type = 'button';
        visBtn.className = `pill pill-clickable ${vis === 'coach' ? 'pill-bowling' : 'pill-batting'}`;
        visBtn.textContent = vis === 'coach' ? 'Coach Only' : 'Player';
        visBtn.title = 'Click to toggle between Player-visible and Coach Only';
        visBtn.addEventListener('click', () => {
          const nextVis = vis === 'coach' ? 'player' : 'coach';
          const nextDrills = allDrills.map((item, i) => (
            i === rawIdx ? { ...item, visibility: nextVis, updatedAt: new Date().toISOString() } : item
          ));
          handlers.onSaveTrainingPlan?.(
            nextDrills,
            nextVis === 'coach' ? 'Moved drill to Coach Only' : 'Shared drill with Player View'
          );
        });
        badges.appendChild(visBtn);
      }

      if (d.mastered) {
        const mp = document.createElement('span');
        mp.className = 'pill pill-accent';
        mp.textContent = 'Mastered';
        badges.appendChild(mp);
      }
      head.append(nameEl, badges);
      card.appendChild(head);

      const metaParts = [d.targetTheme || d.focus || d.pillar, d.reps || d.volume].filter(Boolean);
      if (metaParts.length) {
        const meta = document.createElement('div');
        meta.className = 'finding-meta';
        meta.textContent = metaParts.join(' · ');
        card.appendChild(meta);
      }

      if (d.cue) {
        const cueEl = document.createElement('div');
        cueEl.className = 'plan-cue';
        cueEl.textContent = `Cue: ${d.cue}`;
        card.appendChild(cueEl);
      }

      const pCount = Number(d.practiceCount || 0);
      if (pCount > 0 || d.lastPracticedAt) {
        const pLine = document.createElement('div');
        pLine.className = 'kpi-sub';
        pLine.textContent = [
          pCount > 0 ? `Practiced ${pCount}×` : '',
          d.lastPracticedAt ? `Last ${d.lastPracticedAt}` : ''
        ].filter(Boolean).join(' · ');
        card.appendChild(pLine);
      }

      const whyTxt = d.why || d.description || '';
      const stepsArr = Array.isArray(d.steps) ? d.steps.filter(Boolean) : [];
      const setupTxt = String(d.setup || '').trim();
      if (whyTxt || stepsArr.length || setupTxt) {
        const det = document.createElement('details');
        det.className = 'summary-drill-details';
        const sum = document.createElement('summary');
        sum.textContent = 'Why & Steps';
        det.appendChild(sum);
        if (whyTxt) {
          const p = document.createElement('div');
          p.className = 'kpi-sub';
          p.style.marginTop = '4px';
          p.textContent = whyTxt;
          det.appendChild(p);
        }
        if (setupTxt) {
          const p = document.createElement('div');
          p.className = 'kpi-sub';
          p.style.marginTop = '4px';
          p.textContent = `Setup: ${setupTxt}`;
          det.appendChild(p);
        }
        if (stepsArr.length) {
          const ol = document.createElement('ol');
          ol.className = 'summary-drill-steps';
          for (const step of stepsArr) {
            const li = document.createElement('li');
            li.textContent = step;
            ol.appendChild(li);
          }
          det.appendChild(ol);
        }
        card.appendChild(det);
      }

      // Actions row
      const actions = document.createElement('div');
      actions.className = 'plan-card-actions';

      const leftActs = document.createElement('div');
      leftActs.className = 'btn-group';
      if (audience.canLogPractice) {
        const pracBtn = document.createElement('button');
        pracBtn.type = 'button';
        pracBtn.className = 'btn';
        const today = new Date().toISOString().slice(0, 10);
        pracBtn.textContent = d.lastPracticedAt === today ? 'Practiced Again' : 'Practiced Today';
        pracBtn.addEventListener('click', () => {
          if (typeof handlers.onLogDrillPractice === 'function') {
            handlers.onLogDrillPractice(d, rawIdx, today);
            return;
          }
          const nextDrills = allDrills.map((item, i) => (
            i === rawIdx
              ? {
                  ...item,
                  practiceCount: Number(item.practiceCount || 0) + 1,
                  lastPracticedAt: today
                }
              : item
          ));
          handlers.onSaveTrainingPlan?.(nextDrills, `Logged practice for ${d.name || d.title || 'drill'}`);
        });
        leftActs.appendChild(pracBtn);
      }

      if (audience.canManageDrills) {
        const masBtn = document.createElement('button');
        masBtn.type = 'button';
        masBtn.className = 'btn';
        masBtn.textContent = d.mastered ? 'Reactivate' : 'Mark Mastered';
        masBtn.addEventListener('click', () => {
          const nextMastered = !d.mastered;
          const nextDrills = allDrills.map((item, i) => (
            i === rawIdx
              ? {
                  ...item,
                  mastered: nextMastered,
                  masteredAt: nextMastered ? new Date().toISOString() : ''
                }
              : item
          ));
          handlers.onSaveTrainingPlan?.(
            nextDrills,
            nextMastered ? 'Drill marked mastered' : 'Drill reactivated'
          );
        });
        leftActs.appendChild(masBtn);
      }

      actions.appendChild(leftActs);

      if (audience.canManageDrills) {
        const rightActs = document.createElement('div');
        rightActs.className = 'btn-group';

        const prevGroupDrill = groupIdx > 0 ? group.items[groupIdx - 1] : null;
        const prevRawIdx = prevGroupDrill ? allDrills.indexOf(prevGroupDrill) : -1;
        const nextGroupDrill = groupIdx < group.items.length - 1 ? group.items[groupIdx + 1] : null;
        const nextRawIdx = nextGroupDrill ? allDrills.indexOf(nextGroupDrill) : -1;

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn';
        upBtn.textContent = '↑';
        upBtn.title = `Move up within ${group.cat} drills`;
        upBtn.disabled = groupIdx <= 0 || prevRawIdx < 0;
        upBtn.addEventListener('click', () => {
          if (prevRawIdx < 0 || rawIdx < 0) return;
          const nextDrills = [...allDrills];
          const tmp = nextDrills[prevRawIdx];
          nextDrills[prevRawIdx] = nextDrills[rawIdx];
          nextDrills[rawIdx] = tmp;
          handlers.onSaveTrainingPlan?.(nextDrills, 'Drill order updated');
        });

        const dnBtn = document.createElement('button');
        dnBtn.type = 'button';
        dnBtn.className = 'btn';
        dnBtn.textContent = '↓';
        dnBtn.title = `Move down within ${group.cat} drills`;
        dnBtn.disabled = groupIdx >= group.items.length - 1 || nextRawIdx < 0;
        dnBtn.addEventListener('click', () => {
          if (nextRawIdx < 0 || rawIdx < 0) return;
          const nextDrills = [...allDrills];
          const tmp = nextDrills[nextRawIdx];
          nextDrills[nextRawIdx] = nextDrills[rawIdx];
          nextDrills[rawIdx] = tmp;
          handlers.onSaveTrainingPlan?.(nextDrills, 'Drill order updated');
        });

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => {
          handlers.onTrainingPlanFilterChange?.({
            trainingPlanEditingId: dKey,
            trainingPlanAdding: false
          });
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-soft';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async () => {
          const nm = d.name || d.title || 'this drill';
          if (!(await confirmDialog(`Delete "${nm}" from ${state.selectedPlayer || 'this player'}'s training plan?`, { danger: true, title: 'Delete Drill' }))) return;
          const nextDrills = allDrills.filter((_, i) => i !== rawIdx);
          handlers.onSaveTrainingPlan?.(nextDrills, 'Drill deleted');
        });

        rightActs.append(upBtn, dnBtn, editBtn, delBtn);
        actions.appendChild(rightActs);
      }

      card.appendChild(actions);
      grid.appendChild(card);
    });

    groupWrap.appendChild(grid);
    panel.appendChild(groupWrap);
  }
  return panel;
}
