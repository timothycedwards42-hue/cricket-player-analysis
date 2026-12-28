import { confirmDialog } from '../ui/dialogs.js';
import {
  BOUNDARY_RADIUS,
  INNER_RING_RADIUS,
  PITCH_HALF_W,
  PITCH_HALF_H,
  BATTER_Y,
  FIELD_PRESETS,
  clonePresetFielders,
  clampToFieldBounds,
  classifyFieldPosition,
  flipFieldForHand,
  analyzeFieldSetup
} from './fieldGeometry.js';
import { fetchTeamSeasonRoster } from './liveFeedEngine.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function shortName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  if (parts.length === 1) return parts[0].slice(0, 10);
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

function makePlanId() {
  return `fp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createFieldPlannerPanel(container, { getState, onSaveTeamFieldPlan, onToast } = {}) {
  const local = {
    teamName: '',
    presetId: FIELD_PRESETS[0].id,
    activePlanId: '',
    planName: '',
    batterHand: 'rhb',
    fielders: clonePresetFielders(FIELD_PRESETS[0].id),
    selectedId: 'f1',
    showPositions: true,
    showNames: true,
    showRing: true
  };

  let svgNode = null;
  let announcerEl = null;
  let metricsWrap = null;
  let selectedPanel = null;
  let dragState = null;
  let justDragged = false;

  function announce(msg) {
    if (announcerEl) announcerEl.textContent = msg;
  }

  function getSelectedTeam() {
    const st = getState?.() || {};
    const teams = st.teams || [];
    if (!teams.length) return { teams: [], team: null };
    const preferred = st.activeTeamName || local.teamName;
    if (preferred) {
      const needle = preferred.toLowerCase();
      const found = teams.find((t) => t && String(t.name || '').toLowerCase() === needle);
      if (found) {
        if (found.name !== local.teamName) {
          local.teamName = found.name;
          local.activePlanId = '';
        }
        return { teams, team: found };
      }
    }
    const fav = teams.find((t) => t?.isFavorite);
    const pick = fav || teams[0];
    if (pick.name !== local.teamName) {
      local.teamName = pick.name;
      local.activePlanId = '';
    }
    return { teams, team: pick };
  }

  const seasonRosterByTeam = new Map();
  let rosterLoadingKey = '';

  function readCachedRoster(teamName) {
    try {
      const raw = localStorage.getItem(`cpa_gd_season_roster_v1:${String(teamName || '').trim().toLowerCase()}`);
      const arr = raw ? JSON.parse(raw) : null;
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function ensureSeasonRoster(team) {
    const name = String(team?.name || '').trim();
    const key = name.toLowerCase();
    if (!key || seasonRosterByTeam.has(key) || rosterLoadingKey === key) return;
    const cached = readCachedRoster(name);
    if (getState?.().online === false) {
      seasonRosterByTeam.set(key, cached);
      return;
    }
    rosterLoadingKey = key;
    fetchTeamSeasonRoster(name)
      .then((names) => {
        const list = Array.isArray(names) && names.length ? names : cached;
        seasonRosterByTeam.set(key, list);
        if (list.length) {
          try { localStorage.setItem(`cpa_gd_season_roster_v1:${key}`, JSON.stringify(list)); } catch {}
        }
      })
      .catch(() => {
        seasonRosterByTeam.set(key, cached);
      })
      .finally(() => {
        if (rosterLoadingKey === key) rosterLoadingKey = '';
        updateSelectedInspector();
      });
  }

  function getSquadNames(team) {
    if (!team) return [];
    const key = String(team.name || '').trim().toLowerCase();
    const fromTeam = Array.isArray(team.players) ? team.players : [];
    const fromSeason = seasonRosterByTeam.has(key)
      ? (seasonRosterByTeam.get(key) || [])
      : readCachedRoster(team.name);
    const fromGameDays = [];
    if (Array.isArray(team.gameDays)) {
      for (const m of team.gameDays) {
        if (Array.isArray(m?.selectedPlayers)) fromGameDays.push(...m.selectedPlayers);
        if (Array.isArray(m?.customPlayers)) fromGameDays.push(...m.customPlayers);
      }
    }
    ensureSeasonRoster(team);
    const seen = new Set();
    const out = [];
    for (const nm of [...fromTeam, ...fromSeason, ...fromGameDays]) {
      const clean = String(nm || '').trim();
      const low = clean.toLowerCase();
      if (!clean || seen.has(low)) continue;
      seen.add(low);
      out.push(clean);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }

  function getFielder(id) {
    return local.fielders.find((f) => f.id === id) || null;
  }

  function getTokenLabel(f) {
    if (f.role === 'wk') return 'WK';
    if (f.role === 'bowler') return 'BWL';
    return String(f.num || '');
  }

  function getFielderPositionText(f) {
    if (f.role === 'wk') return 'Wicketkeeper';
    if (f.role === 'bowler') return 'Bowler';
    return classifyFieldPosition(f.x, f.y, local.batterHand);
  }

  function updateMetricsUi() {
    if (!metricsWrap) return;
    metricsWrap.innerHTML = '';
    const stats = analyzeFieldSetup(local.fielders, local.batterHand);

    const makePill = (text, cls = 'pill') => {
      const p = document.createElement('span');
      p.className = cls;
      p.textContent = text;
      return p;
    };

    metricsWrap.append(
      makePill(`Inside 30yd: ${stats.insideCircle}`, stats.powerplayOk ? 'pill pill-ok' : 'pill'),
      makePill(`Outside 30yd: ${stats.outsideCircle}`, stats.outsideCircle <= 2 ? 'pill pill-ok' : stats.outsideCircle <= 4 ? 'pill pill-accent' : 'pill pill-warn'),
      makePill(`Off / Leg: ${stats.offSide} / ${stats.legSide}`, stats.legalField ? 'pill' : 'pill pill-err')
    );

    for (const w of stats.warnings) {
      metricsWrap.appendChild(makePill(w, 'pill pill-warn'));
    }
  }

  function updateSelectedPanelUi() {
    if (!selectedPanel) return;
    const { team } = getSelectedTeam();
    const f = getFielder(local.selectedId);
    selectedPanel.innerHTML = '';
    if (!f) {
      const p = document.createElement('div');
      p.className = 'muted';
      p.textContent = 'Tap a fielder token on the oval to inspect, assign a player, or nudge position.';
      selectedPanel.appendChild(p);
      return;
    }

    const head = document.createElement('div');
    head.className = 'card-head';
    const left = document.createElement('div');
    left.className = 'btn-group';
    const tokPill = document.createElement('span');
    tokPill.className = `pill ${f.role === 'wk' ? 'pill-ok' : f.role === 'bowler' ? 'pill-warn' : 'pill-accent'}`;
    tokPill.textContent = getTokenLabel(f);
    const posStrong = document.createElement('strong');
    posStrong.textContent = getFielderPositionText(f);
    left.append(tokPill, posStrong);

    if (f.role === 'fielder') {
      const r = Math.hypot(f.x, f.y);
      const ringPill = document.createElement('span');
      ringPill.className = 'pill';
      ringPill.textContent = r <= INNER_RING_RADIUS + 0.015 ? 'Inside 30yd' : 'Outside 30yd';
      head.append(left, ringPill);
    } else {
      head.appendChild(left);
    }

    const assignLbl = document.createElement('label');
    assignLbl.className = 'field-label';
    assignLbl.textContent = 'Assigned Player';
    const sel = document.createElement('select');
    sel.className = 'ctrl-select';
    sel.setAttribute('aria-label', 'Assign player to selected fielder');
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'Unassigned';
    sel.appendChild(noneOpt);
    const squad = getSquadNames(team);
    for (const nm of squad) {
      const o = document.createElement('option');
      o.value = nm;
      o.textContent = nm;
      if (f.playerName === nm) o.selected = true;
      sel.appendChild(o);
    }
    if (f.playerName && !squad.some((nm) => nm === f.playerName)) {
      const customOpt = document.createElement('option');
      customOpt.value = f.playerName;
      customOpt.textContent = f.playerName;
      customOpt.selected = true;
      sel.appendChild(customOpt);
    }
    sel.addEventListener('change', () => {
      f.playerName = sel.value;
      updateTokenDom(f);
      announce(`Assigned ${f.playerName || 'Unassigned'} to ${getFielderPositionText(f)}`);
    });
    assignLbl.appendChild(sel);

    const hint = document.createElement('div');
    hint.className = 'muted';
    hint.textContent = 'Drag a token, tap the grass to move the selected fielder, or use Arrow keys (hold Shift for fine nudge).';

    selectedPanel.append(head, assignLbl, hint);
  }

  function updateTokenDom(f) {
    if (!svgNode || !f) return;
    const g = svgNode.querySelector(`[data-fielder-id="${f.id}"]`);
    if (!g) return;
    const sx = (f.x * 100).toFixed(2);
    const sy = (f.y * 100).toFixed(2);
    g.setAttribute('transform', `translate(${sx} ${sy})`);
    g.classList.toggle('selected', f.id === local.selectedId);
    const pos = getFielderPositionText(f);
    g.setAttribute('aria-label', `${getTokenLabel(f)} ${pos}${f.playerName ? `, ${f.playerName}` : ''}`);
    const posLbl = g.querySelector('.tok-pos');
    if (posLbl) {
      posLbl.textContent = f.role === 'fielder' ? pos : '';
      posLbl.setAttribute('display', local.showPositions && f.role === 'fielder' ? '' : 'none');
    }
    const nmLbl = g.querySelector('.tok-name');
    if (nmLbl) {
      nmLbl.textContent = shortName(f.playerName);
      nmLbl.setAttribute('display', local.showNames && f.playerName ? '' : 'none');
    }
  }

  function clientToNormalized(clientX, clientY) {
    if (!svgNode) return { x: 0, y: 0 };
    const pt = svgNode.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svgNode.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x / 100, y: p.y / 100 };
  }

  function buildOvalSvg() {
    const svg = svgEl('svg', {
      viewBox: '-100 -100 200 200',
      class: 'oval-svg',
      role: 'img',
      'aria-label': 'Interactive cricket field diagram'
    });

    // Outer ground & mowed rings
    svg.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 99, fill: '#0d151d' }));
    svg.appendChild(svgEl('circle', { cx: 0, cy: 0, r: BOUNDARY_RADIUS * 100, fill: '#143326', stroke: '#e2e8f0', 'stroke-width': 1.1 }));
    svg.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 74, fill: '#163a2b' }));
    svg.appendChild(svgEl('circle', { cx: 0, cy: 0, r: 58, fill: '#143326' }));

    // Off / Leg split subtle guide
    svg.appendChild(svgEl('line', {
      x1: 0,
      y1: -BOUNDARY_RADIUS * 100,
      x2: 0,
      y2: BOUNDARY_RADIUS * 100,
      stroke: 'rgba(226, 232, 240, 0.14)',
      'stroke-width': 0.7,
      'stroke-dasharray': '2.5 3'
    }));

    // Side labels for current batter hand
    const leftSideText = local.batterHand === 'lhb' ? 'LEG SIDE' : 'OFF SIDE';
    const rightSideText = local.batterHand === 'lhb' ? 'OFF SIDE' : 'LEG SIDE';
    for (const [tx, label] of [[-70, leftSideText], [70, rightSideText]]) {
      const t = svgEl('text', {
        x: tx,
        y: -76,
        fill: 'rgba(226, 232, 240, 0.35)',
        'font-size': 4.1,
        'font-weight': 700,
        'text-anchor': 'middle',
        'letter-spacing': '0.08em'
      });
      t.textContent = label;
      svg.appendChild(t);
    }

    // 30-yard dashed circle
    if (local.showRing) {
      svg.appendChild(svgEl('circle', {
        cx: 0,
        cy: 0,
        r: INNER_RING_RADIUS * 100,
        fill: 'rgba(16, 185, 129, 0.05)',
        stroke: 'rgba(226, 232, 240, 0.65)',
        'stroke-width': 0.9,
        'stroke-dasharray': '3.5 3'
      }));
    }

    // Pitch strip & creases
    const pw = PITCH_HALF_W * 100;
    const ph = PITCH_HALF_H * 100;
    svg.appendChild(svgEl('rect', {
      x: -pw,
      y: -ph,
      width: pw * 2,
      height: ph * 2,
      rx: 1.5,
      fill: '#a68b67',
      stroke: 'rgba(248, 250, 252, 0.45)',
      'stroke-width': 0.4
    }));
    // Creases
    for (const cy of [BATTER_Y * 100, -BATTER_Y * 100]) {
      svg.appendChild(svgEl('line', { x1: -pw - 1.5, y1: cy, x2: pw + 1.5, y2: cy, stroke: '#f8fafc', 'stroke-width': 0.5 }));
    }
    // Batter marker at top facing down
    svg.appendChild(svgEl('circle', { cx: 0, cy: BATTER_Y * 100, r: 2.2, fill: '#f8fafc', stroke: '#0f172a', 'stroke-width': 0.5 }));
    svg.appendChild(svgEl('path', {
      d: `M 0 ${BATTER_Y * 100 + 3} L -1.8 ${BATTER_Y * 100 + 6.2} L 1.8 ${BATTER_Y * 100 + 6.2} Z`,
      fill: 'rgba(248, 250, 252, 0.75)'
    }));

    // Tap grass to move selected fielder
    svg.addEventListener('click', (ev) => {
      if (justDragged) {
        justDragged = false;
        return;
      }
      if (ev.target.closest?.('.fielder-token')) return;
      const sel = getFielder(local.selectedId);
      if (!sel) return;
      const norm = clientToNormalized(ev.clientX, ev.clientY);
      const clamped = clampToFieldBounds(norm.x, norm.y);
      sel.x = clamped.x;
      sel.y = clamped.y;
      updateTokenDom(sel);
      updateMetricsUi();
      updateSelectedPanelUi();
      announce(`Moved ${getTokenLabel(sel)} to ${getFielderPositionText(sel)}`);
    });

    // Tokens
    for (const f of local.fielders) {
      const fill = f.role === 'wk' ? '#10b981' : f.role === 'bowler' ? '#f59e0b' : '#38bdf8';
      const g = svgEl('g', {
        class: `fielder-token${f.id === local.selectedId ? ' selected' : ''}`,
        'data-fielder-id': f.id,
        transform: `translate(${(f.x * 100).toFixed(2)} ${(f.y * 100).toFixed(2)})`,
        tabindex: 0,
        role: 'button',
        'aria-label': `${getTokenLabel(f)} ${getFielderPositionText(f)}${f.playerName ? `, ${f.playerName}` : ''}`
      });

      g.appendChild(svgEl('circle', { class: 'token-ring', cx: 0, cy: 0, r: 6.4, fill, stroke: '#0b0f14', 'stroke-width': 1.1 }));

      const numTxt = svgEl('text', {
        x: 0,
        y: 0.3,
        fill: '#0b0f14',
        'font-size': f.role === 'bowler' ? 3.5 : 4.2,
        'font-weight': 800,
        'text-anchor': 'middle',
        'dominant-baseline': 'central'
      });
      numTxt.textContent = getTokenLabel(f);
      g.appendChild(numTxt);

      const posLbl = svgEl('text', {
        class: 'tok-pos',
        x: 0,
        y: -8.6,
        fill: '#f1f5f9',
        'font-size': 3.5,
        'font-weight': 700,
        'text-anchor': 'middle',
        stroke: '#0b0f14',
        'stroke-width': 0.9,
        'paint-order': 'stroke',
        display: local.showPositions && f.role === 'fielder' ? '' : 'none'
      });
      posLbl.textContent = f.role === 'fielder' ? getFielderPositionText(f) : '';
      g.appendChild(posLbl);

      const nmLbl = svgEl('text', {
        class: 'tok-name',
        x: 0,
        y: 9.8,
        fill: '#bae6fd',
        'font-size': 3.4,
        'font-weight': 700,
        'text-anchor': 'middle',
        stroke: '#0b0f14',
        'stroke-width': 0.85,
        'paint-order': 'stroke',
        display: local.showNames && f.playerName ? '' : 'none'
      });
      nmLbl.textContent = shortName(f.playerName);
      g.appendChild(nmLbl);

      g.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        local.selectedId = f.id;
        for (const other of local.fielders) updateTokenDom(other);
        updateSelectedPanelUi();
        dragState = {
          id: f.id,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false
        };
        g.classList.add('dragging');
        try { g.setPointerCapture(ev.pointerId); } catch {}
      });

      g.addEventListener('pointermove', (ev) => {
        if (!dragState || dragState.pointerId !== ev.pointerId || dragState.id !== f.id) return;
        if (Math.hypot(ev.clientX - dragState.startX, ev.clientY - dragState.startY) > 3) {
          dragState.moved = true;
        }
        const norm = clientToNormalized(ev.clientX, ev.clientY);
        const clamped = clampToFieldBounds(norm.x, norm.y);
        f.x = clamped.x;
        f.y = clamped.y;
        updateTokenDom(f);
        updateMetricsUi();
      });

      const endDrag = (ev) => {
        if (!dragState || dragState.pointerId !== ev.pointerId) return;
        if (dragState.moved) justDragged = true;
        dragState = null;
        g.classList.remove('dragging');
        updateSelectedPanelUi();
        announce(`Placed ${getTokenLabel(f)} at ${getFielderPositionText(f)}`);
      };
      g.addEventListener('pointerup', endDrag);
      g.addEventListener('pointercancel', endDrag);
      g.addEventListener('lostpointercapture', endDrag);

      g.addEventListener('keydown', (ev) => {
        const step = ev.shiftKey ? 0.01 : 0.04;
        let dx = 0;
        let dy = 0;
        if (ev.key === 'ArrowLeft') dx = -step;
        else if (ev.key === 'ArrowRight') dx = step;
        else if (ev.key === 'ArrowUp') dy = -step;
        else if (ev.key === 'ArrowDown') dy = step;
        else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          local.selectedId = f.id;
          for (const other of local.fielders) updateTokenDom(other);
          updateSelectedPanelUi();
          return;
        } else {
          return;
        }
        ev.preventDefault();
        local.selectedId = f.id;
        const clamped = clampToFieldBounds(f.x + dx, f.y + dy);
        f.x = clamped.x;
        f.y = clamped.y;
        updateTokenDom(f);
        updateMetricsUi();
        updateSelectedPanelUi();
        announce(`Moved ${getTokenLabel(f)} to ${getFielderPositionText(f)}`);
      });

      svg.appendChild(g);
    }

    return svg;
  }

  function exportPng() {
    if (!svgNode) return;
    const { team } = getSelectedTeam();
    const serializer = new XMLSerializer();
    const svgCopy = svgNode.cloneNode(true);
    svgCopy.setAttribute('width', '960');
    svgCopy.setAttribute('height', '960');
    const svgStr = serializer.serializeAsString(svgCopy);
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 1040;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0b0f14';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#e6edf6';
      ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const title = local.planName.trim() || FIELD_PRESETS.find((p) => p.id === local.presetId)?.name || 'Field Plan';
      ctx.fillText(`${team?.name ? `${team.name} — ` : ''}${title} (${local.batterHand.toUpperCase()})`, 36, 48);
      ctx.drawImage(img, 0, 72, 960, 960);
      URL.revokeObjectURL(url);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `field-plan-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
      a.click();
      onToast?.('Field plan PNG downloaded');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      onToast?.('Could not export PNG.');
    };
    img.src = url;
  }

  function render() {
    const { teams, team } = getSelectedTeam();
    const savedPlans = Array.isArray(team?.fieldPlans) ? team.fieldPlans : [];

    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Top controls card
    const ctrlCard = document.createElement('section');
    ctrlCard.className = 'card';
    const topRow = document.createElement('div');
    topRow.className = 'field-row';

    const presetLbl = document.createElement('label');
    presetLbl.className = 'field-label';
    presetLbl.textContent = 'Preset';
    const presetSel = document.createElement('select');
    presetSel.className = 'ctrl-select';
    presetSel.setAttribute('aria-label', 'Select field preset');
    for (const p of FIELD_PRESETS) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      if (p.id === local.presetId) o.selected = true;
      presetSel.appendChild(o);
    }
    presetSel.addEventListener('change', () => {
      local.presetId = presetSel.value;
      local.activePlanId = '';
      const cloned = clonePresetFielders(local.presetId);
      local.fielders = local.batterHand === 'lhb' ? flipFieldForHand(cloned, 'rhb', 'lhb') : cloned;
      announce(`Loaded ${presetSel.options[presetSel.selectedIndex]?.text || 'preset'}`);
      render();
    });
    presetLbl.appendChild(presetSel);
    topRow.append(presetLbl);

    const bar2 = document.createElement('div');
    bar2.className = 'card-head';

    const leftBar = document.createElement('div');
    leftBar.className = 'btn-group';
    const handSeg = document.createElement('div');
    handSeg.className = 'segmented';
    for (const [hVal, hLbl] of [['rhb', 'RHB'], ['lhb', 'LHB']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${local.batterHand === hVal ? ' active' : ''}`;
      b.textContent = hLbl;
      b.addEventListener('click', () => {
        if (local.batterHand === hVal) return;
        local.fielders = flipFieldForHand(local.fielders, local.batterHand, hVal);
        local.batterHand = hVal;
        announce(`Flipped field for ${hLbl}`);
        render();
      });
      handSeg.appendChild(b);
    }
    leftBar.appendChild(handSeg);

    const makeCheck = (lblText, val, onCh) => {
      const l = document.createElement('label');
      l.className = 'check-pill';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = val;
      cb.addEventListener('change', () => onCh(cb.checked));
      l.append(cb, document.createTextNode(lblText));
      return l;
    };
    leftBar.append(
      makeCheck('Positions', local.showPositions, (v) => { local.showPositions = v; local.fielders.forEach(updateTokenDom); }),
      makeCheck('Names', local.showNames, (v) => { local.showNames = v; local.fielders.forEach(updateTokenDom); }),
      makeCheck('30yd Ring', local.showRing, (v) => { local.showRing = v; render(); })
    );

    const rightBar = document.createElement('div');
    rightBar.className = 'btn-group';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn';
    resetBtn.textContent = 'Reset Preset';
    resetBtn.addEventListener('click', () => {
      const cloned = clonePresetFielders(local.presetId);
      local.fielders = local.batterHand === 'lhb' ? flipFieldForHand(cloned, 'rhb', 'lhb') : cloned;
      local.activePlanId = '';
      render();
    });
    const expBtn = document.createElement('button');
    expBtn.type = 'button';
    expBtn.className = 'btn btn-primary';
    expBtn.textContent = 'Export PNG';
    expBtn.addEventListener('click', exportPng);
    rightBar.append(resetBtn, expBtn);

    bar2.append(leftBar, rightBar);

    metricsWrap = document.createElement('div');
    metricsWrap.className = 'metric-strip';

    ctrlCard.append(topRow, bar2, metricsWrap);
    wrap.appendChild(ctrlCard);

    // Main planner grid
    const grid = document.createElement('div');
    grid.className = 'planner-grid';

    const stageCard = document.createElement('div');
    stageCard.className = 'oval-stage';
    svgNode = buildOvalSvg();
    stageCard.appendChild(svgNode);

    const sideCol = document.createElement('div');
    sideCol.className = 'field-panel-wrap';

    // Selected Fielder card
    const selCard = document.createElement('section');
    selCard.className = 'card';
    const selTitle = document.createElement('span');
    selTitle.className = 'section-label';
    selTitle.textContent = 'Selected Fielder';
    selectedPanel = document.createElement('div');
    selectedPanel.className = 'field-panel-wrap';
    selCard.append(selTitle, selectedPanel);
    sideCol.appendChild(selCard);

    // Save Plan card
    const saveCard = document.createElement('section');
    saveCard.className = 'card';
    const svTitle = document.createElement('span');
    svTitle.className = 'section-label';
    svTitle.textContent = 'Saved Team Plans';

    const saveForm = document.createElement('form');
    saveForm.className = 'btn-group';
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'ctrl-input';
    nameIn.style.flex = '1 1 160px';
    nameIn.placeholder = 'Bowler / Phase name';
    nameIn.value = local.planName;
    nameIn.addEventListener('input', () => { local.planName = nameIn.value; });
    const svBtn = document.createElement('button');
    svBtn.type = 'submit';
    svBtn.className = 'btn btn-emerald';
    svBtn.textContent = 'Save Plan';
    svBtn.disabled = !team;
    saveForm.append(nameIn, svBtn);
    saveForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!team) return;
      const planLabel = local.planName.trim() || FIELD_PRESETS.find((p) => p.id === local.presetId)?.name || 'Field Plan';
      const plan = {
        id: local.activePlanId || makePlanId(),
        name: planLabel,
        presetId: local.presetId,
        batterHand: local.batterHand,
        fielders: local.fielders.map((f) => ({ ...f })),
        updatedAt: new Date().toISOString()
      };
      local.activePlanId = plan.id;
      local.planName = plan.name;
      await onSaveTeamFieldPlan?.(team.name, plan, 'upsert');
      render();
    });

    saveCard.append(svTitle, saveForm);

    if (savedPlans.length) {
      const strip = document.createElement('div');
      strip.className = 'saved-plans-strip';
      for (const p of savedPlans) {
        const chip = document.createElement('span');
        chip.className = 'plan-chip';
        const loadBtn = document.createElement('button');
        loadBtn.type = 'button';
        loadBtn.textContent = `${p.name} (${String(p.batterHand || 'rhb').toUpperCase()})`;
        loadBtn.addEventListener('click', () => {
          local.activePlanId = p.id;
          local.planName = p.name || '';
          local.presetId = p.presetId || FIELD_PRESETS[0].id;
          local.batterHand = p.batterHand === 'lhb' ? 'lhb' : 'rhb';
          local.fielders = Array.isArray(p.fielders) && p.fielders.length
            ? p.fielders.map((f) => ({ ...f }))
            : clonePresetFielders(local.presetId);
          announce(`Loaded saved plan ${p.name}`);
          render();
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'del';
        delBtn.setAttribute('aria-label', `Delete plan ${p.name}`);
        delBtn.textContent = '×';
        delBtn.addEventListener('click', async () => {
          if (!team || !(await confirmDialog(`Delete field plan "${p.name}"?`, { danger: true, title: 'Delete Field Plan' }))) return;
          if (local.activePlanId === p.id) local.activePlanId = '';
          await onSaveTeamFieldPlan?.(team.name, p, 'delete');
          render();
        });
        chip.append(loadBtn, delBtn);
        strip.appendChild(chip);
      }
      saveCard.appendChild(strip);
    } else {
      const emp = document.createElement('div');
      emp.className = 'muted';
      emp.textContent = 'No saved plans for this team yet.';
      saveCard.appendChild(emp);
    }

    sideCol.appendChild(saveCard);
    grid.append(stageCard, sideCol);
    wrap.appendChild(grid);

    announcerEl = document.createElement('div');
    announcerEl.className = 'visually-hidden';
    announcerEl.setAttribute('aria-live', 'polite');
    wrap.appendChild(announcerEl);

    container.appendChild(wrap);
    updateMetricsUi();
    updateSelectedPanelUi();
  }

  function destroy() {
    dragState = null;
  }

  return { render, destroy };
}
