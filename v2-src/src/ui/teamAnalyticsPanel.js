import { fetchTeamAnalyticsBundle, clearTeamAnalyticsCache } from '../data/teamAnalyticsData.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text = '') {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  if (text !== '') el.textContent = text;
  return el;
}

function fmt(v, digits = 1, suffix = '') {
  const n = Number(v);
  if (v === null || v === undefined || !Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}${suffix}`;
}

function shortPlayerName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0][0]}. ${parts[parts.length - 1]}`;
}

function medianNum(arr) {
  const clean = arr.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!clean.length) return 0;
  const m = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[m] : (clean[m - 1] + clean[m]) / 2;
}

function pctClass(p) {
  if (p == null) return '';
  if (p >= 65) return 'va-good';
  if (p <= 35) return 'va-bad';
  return 'va-mid';
}

function buildRadarSvg(pillars) {
  const W = 280;
  const H = 240;
  const cx = W / 2;
  const cy = H / 2 + 4;
  const R = 78;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'va-radar-svg',
    role: 'img',
    'aria-label': 'Team 6-pillar cohort percentile radar'
  });

  const n = pillars.length || 6;
  const angleFor = (i) => (-Math.PI / 2) + (i * 2 * Math.PI) / n;

  // Grid rings at 25, 50 (cohort median), 75, 100
  for (const ring of [25, 50, 75, 100]) {
    const r = (ring / 100) * R;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = angleFor(i);
      pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    svg.appendChild(svgEl('polygon', {
      points: pts.join(' '),
      fill: ring === 50 ? 'rgba(148, 163, 184, 0.06)' : 'none',
      stroke: ring === 50 ? 'rgba(248, 250, 252, 0.42)' : 'rgba(148, 163, 184, 0.2)',
      'stroke-width': ring === 50 ? '1.3' : '1',
      'stroke-dasharray': ring === 50 ? '4 3' : ''
    }));
  }

  // Axis lines + labels
  pillars.forEach((p, i) => {
    const a = angleFor(i);
    const x2 = cx + R * Math.cos(a);
    const y2 = cy + R * Math.sin(a);
    svg.appendChild(svgEl('line', {
      x1: cx,
      y1: cy,
      x2: x2.toFixed(1),
      y2: y2.toFixed(1),
      stroke: 'rgba(148, 163, 184, 0.22)',
      'stroke-width': '1'
    }));
    const lx = cx + (R + 22) * Math.cos(a);
    const ly = cy + (R + 17) * Math.sin(a);
    const anchor = Math.abs(Math.cos(a)) < 0.2 ? 'middle' : (Math.cos(a) > 0 ? 'start' : 'end');
    const shortLbl = p.label.replace('Low Extras Discipline', 'Low Extras').replace('Wicket Preservation', 'Wkt Pres.').replace('Bowling Economy', 'Economy').replace('Fielding Impact', 'Fielding');
    svg.appendChild(svgEl('text', {
      x: lx.toFixed(1),
      y: ly.toFixed(1),
      'text-anchor': anchor,
      'dominant-baseline': 'middle',
      class: 'va-svg-label'
    }, shortLbl));
  });

  // Team polygon
  const teamPts = pillars.map((p, i) => {
    const val = p.percentile != null ? Math.max(8, p.percentile) : 50;
    const r = (val / 100) * R;
    const a = angleFor(i);
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), p };
  });
  svg.appendChild(svgEl('polygon', {
    points: teamPts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' '),
    fill: 'rgba(56, 189, 248, 0.24)',
    stroke: '#38bdf8',
    'stroke-width': '2'
  }));
  for (const pt of teamPts) {
    const dot = svgEl('circle', {
      cx: pt.x.toFixed(1),
      cy: pt.y.toFixed(1),
      r: '3.6',
      fill: pt.p.percentile >= 65 ? '#34d399' : (pt.p.percentile <= 35 ? '#f87171' : '#38bdf8'),
      stroke: '#0f172a',
      'stroke-width': '1.2'
    });
    const t = svgEl('title', {}, `${pt.p.label}: ${pt.p.format(pt.p.teamVal)} (${pt.p.percentile ?? '—'}th pct vs cohort ${pt.p.format(pt.p.cohortMed)})`);
    dot.appendChild(t);
    svg.appendChild(dot);
  }

  return svg;
}

function buildScatterSvg({
  points = [],
  xLabel = '',
  yLabel = '',
  xMed = 0,
  yMed = 0,
  invertY = false,
  invertX = false,
  quadLabels = ['Top-Left', 'Top-Right', 'Bottom-Left', 'Bottom-Right'],
  onSelectPoint = null,
  selectedName = ''
}) {
  const W = 460;
  const H = 270;
  const pad = { l: 44, r: 22, t: 22, b: 36 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'va-scatter-svg',
    role: 'img',
    'aria-label': `${yLabel} vs ${xLabel} quadrant scatter plot`
  });

  if (!points.length) {
    svg.appendChild(svgEl('text', {
      x: W / 2,
      y: H / 2,
      'text-anchor': 'middle',
      class: 'va-svg-muted'
    }, 'Not enough player data for this quadrant yet.'));
    return svg;
  }

  const xs = points.map((p) => p.x).concat(Number.isFinite(xMed) ? [xMed] : []);
  const ys = points.map((p) => p.y).concat(Number.isFinite(yMed) ? [yMed] : []);
  let xMin = Math.min(...xs);
  let xMax = Math.max(...xs);
  let yMin = Math.min(...ys);
  let yMax = Math.max(...ys);
  const xSpan = Math.max(1, xMax - xMin);
  const ySpan = Math.max(1, yMax - yMin);
  xMin -= xSpan * 0.14;
  xMax += xSpan * 0.14;
  yMin -= ySpan * 0.14;
  yMax += ySpan * 0.14;
  if (!invertX && xMin < 0) xMin = 0;
  if (!invertY && yMin < 0) yMin = 0;

  const sx = (v) => {
    const t = (v - xMin) / Math.max(1e-6, xMax - xMin);
    return pad.l + (invertX ? (1 - t) : t) * plotW;
  };
  const sy = (v) => {
    const t = (v - yMin) / Math.max(1e-6, yMax - yMin);
    return pad.t + (invertY ? t : (1 - t)) * plotH;
  };

  // Frame
  svg.appendChild(svgEl('rect', {
    x: pad.l,
    y: pad.t,
    width: plotW,
    height: plotH,
    fill: 'rgba(15, 23, 42, 0.35)',
    stroke: 'rgba(148, 163, 184, 0.25)',
    rx: '6'
  }));

  // Quadrant crosshairs at median
  const mx = sx(xMed);
  const my = sy(yMed);
  svg.appendChild(svgEl('line', {
    x1: mx.toFixed(1),
    y1: pad.t,
    x2: mx.toFixed(1),
    y2: pad.t + plotH,
    stroke: 'rgba(148, 163, 184, 0.45)',
    'stroke-dasharray': '4 4',
    'stroke-width': '1.2'
  }));
  svg.appendChild(svgEl('line', {
    x1: pad.l,
    y1: my.toFixed(1),
    x2: pad.l + plotW,
    y2: my.toFixed(1),
    stroke: 'rgba(148, 163, 184, 0.45)',
    'stroke-dasharray': '4 4',
    'stroke-width': '1.2'
  }));

  // Corner quadrant labels
  const qPos = [
    { x: pad.l + 6, y: pad.t + 12, anchor: 'start', text: quadLabels[0] },
    { x: pad.l + plotW - 6, y: pad.t + 12, anchor: 'end', text: quadLabels[1] },
    { x: pad.l + 6, y: pad.t + plotH - 6, anchor: 'start', text: quadLabels[2] },
    { x: pad.l + plotW - 6, y: pad.t + plotH - 6, anchor: 'end', text: quadLabels[3] }
  ];
  for (const qp of qPos) {
    svg.appendChild(svgEl('text', {
      x: qp.x,
      y: qp.y,
      'text-anchor': qp.anchor,
      class: 'va-quad-tag'
    }, qp.text));
  }

  // Axis ticks (min, med, max)
  for (const [val, xPos] of [[xMin, pad.l], [xMed, mx], [xMax, pad.l + plotW]]) {
    svg.appendChild(svgEl('text', {
      x: xPos.toFixed(1),
      y: H - 18,
      'text-anchor': 'middle',
      class: 'va-svg-tick'
    }, val.toFixed(val >= 20 ? 0 : 1)));
  }
  for (const [val, yPos] of [[yMin, invertY ? pad.t + 8 : pad.t + plotH], [yMed, my], [yMax, invertY ? pad.t + plotH : pad.t + 8]]) {
    svg.appendChild(svgEl('text', {
      x: pad.l - 6,
      y: yPos.toFixed(1),
      'text-anchor': 'end',
      'dominant-baseline': 'middle',
      class: 'va-svg-tick'
    }, val.toFixed(val >= 20 ? 0 : 1)));
  }

  // Axis labels
  svg.appendChild(svgEl('text', {
    x: pad.l + plotW / 2,
    y: H - 4,
    'text-anchor': 'middle',
    class: 'va-svg-axis'
  }, xLabel));
  svg.appendChild(svgEl('text', {
    x: 12,
    y: pad.t + plotH / 2,
    'text-anchor': 'middle',
    transform: `rotate(-90 12 ${pad.t + plotH / 2})`,
    class: 'va-svg-axis'
  }, yLabel));

  // Points
  for (const pt of points) {
    const px = sx(pt.x);
    const py = sy(pt.y);
    const isSel = selectedName && selectedName.toLowerCase() === pt.name.toLowerCase();
    const g = svgEl('g', { class: 'va-scatter-pt', style: 'cursor:pointer;' });
    const circle = svgEl('circle', {
      cx: px.toFixed(1),
      cy: py.toFixed(1),
      r: String(isSel ? (pt.r || 6) + 2 : (pt.r || 6)),
      fill: pt.color || '#38bdf8',
      'fill-opacity': isSel ? '1' : '0.82',
      stroke: isSel ? '#f8fafc' : '#0f172a',
      'stroke-width': isSel ? '2.2' : '1.3'
    });
    circle.appendChild(svgEl('title', {}, pt.tooltip || pt.name));
    g.appendChild(circle);

    const lbl = svgEl('text', {
      x: (px + (pt.r || 6) + 3).toFixed(1),
      y: (py + 3).toFixed(1),
      class: 'va-pt-label'
    }, shortPlayerName(pt.name));
    g.appendChild(lbl);

    if (onSelectPoint) {
      g.addEventListener('click', () => onSelectPoint(pt));
    }
    svg.appendChild(g);
  }

  return svg;
}

export function createTeamAnalyticsPanel({
  getActiveTeamContext,
  onSendToPrepNotes,
  onToast
} = {}) {
  const st = {
    cohortScope: 'grade', // 'grade' | 'level' | 'season'
    viewTab: 'all', // 'all' | 'overview' | 'quadrants' | 'phases' | 'extras' | 'pacespin' | 'order' | 'dismissals'
    batQuadMode: 'avg_sr', // 'avg_sr' | 'dot_sr'
    phaseMode: 'batting', // 'batting' | 'bowling'
    spellSubMode: 'spells', // 'spells' | 'fatigue'
    selectedBatPlayer: '',
    selectedBowlPlayer: '',
    loading: false,
    error: '',
    bundle: null,
    lastKey: '',
    onStateChange: null
  };

  function notify() {
    st.onStateChange?.();
  }

  function currentKey() {
    const ctx = getActiveTeamContext?.() || {};
    return `${String(ctx.teamName || '').trim().toLowerCase()}|${String(ctx.season || 'all').trim()}|${st.cohortScope}`;
  }

  async function load({ forceRefresh = false } = {}) {
    const ctx = getActiveTeamContext?.() || {};
    const teamName = String(ctx.teamName || '').trim();
    const season = String(ctx.season || 'all').trim() || 'all';
    if (!teamName) {
      st.bundle = null;
      st.error = '';
      st.lastKey = '';
      notify();
      return;
    }
    const key = `${teamName.toLowerCase()}|${season}|${st.cohortScope}`;
    if (!forceRefresh && st.bundle && st.lastKey === key) return;
    if (st.loading && st.lastKey === key) return;

    st.loading = true;
    st.error = '';
    st.lastKey = key;
    notify();

    try {
      const data = await fetchTeamAnalyticsBundle({
        teamName,
        season,
        cohortScope: st.cohortScope,
        forceRefresh
      });
      if (st.lastKey === key) {
        st.bundle = data;
      }
    } catch (err) {
      if (st.lastKey === key) {
        st.error = err?.message || 'Failed to load visual analytics.';
        st.bundle = null;
      }
    } finally {
      if (st.lastKey === key) {
        st.loading = false;
        notify();
      }
    }
  }

  function ensureLoaded() {
    const key = currentKey();
    if (!key.startsWith('|') && (st.lastKey !== key || (!st.bundle && !st.loading && !st.error))) {
      load({ forceRefresh: false });
    }
  }

  function makePrepNoteBtn(text, label = '+ Prep Notes') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-sm';
    btn.textContent = label;
    btn.title = 'Add this insight to Next Session Prep Notes';
    btn.addEventListener('click', () => {
      if (typeof onSendToPrepNotes === 'function') {
        onSendToPrepNotes(text);
      } else {
        onToast?.('Prep Notes callback unavailable.');
      }
    });
    return btn;
  }

  // --- SECTION 0: Cohort Profile & Biggest Gaps ---
  function renderOverviewCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = `Cohort Profile · ${b.ctx.teamName}`;
    const meta = document.createElement('span');
    meta.className = 'pill pill-accent';
    meta.textContent = `vs ${b.ctx.cohortLabel} (${b.cohortTeamCount} teams)`;
    head.append(ttl, meta);
    card.appendChild(head);

    if (!b.myTeamRow) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No completed innings found for this team in the selected season/cohort.';
      card.appendChild(emp);
      return card;
    }

    const grid = document.createElement('div');
    grid.className = 'va-overview-grid';

    // Left: Radar
    const radarWrap = document.createElement('div');
    radarWrap.className = 'va-radar-wrap';
    radarWrap.appendChild(buildRadarSvg(b.pillars));
    const rCap = document.createElement('div');
    rCap.className = 'kpi-sub';
    rCap.style.textAlign = 'center';
    rCap.textContent = 'Dashed ring = 50th percentile (Cohort Median) · Outer ring = Best in Cohort';
    radarWrap.appendChild(rCap);
    grid.appendChild(radarWrap);

    // Right: 6 Pillar Bullet Bars
    const barsWrap = document.createElement('div');
    barsWrap.className = 'va-pillars-list';
    for (const p of b.pillars) {
      const row = document.createElement('div');
      row.className = 'va-pillar-row';
      const top = document.createElement('div');
      top.className = 'va-pillar-top';
      const lbl = document.createElement('strong');
      lbl.textContent = p.label;
      const vals = document.createElement('span');
      vals.className = 'va-pillar-vals';
      vals.textContent = `Us ${p.format(p.teamVal)} · Med ${p.format(p.cohortMed)} ${p.unit}`;
      const pct = document.createElement('span');
      pct.className = `pill ${pctClass(p.percentile)}`;
      pct.textContent = p.percentile != null ? `${p.percentile}th pct` : '—';
      top.append(lbl, vals, pct);

      const track = document.createElement('div');
      track.className = 'va-bullet-track';
      const medMark = document.createElement('span');
      medMark.className = 'va-bullet-med';
      medMark.title = 'Cohort Median (50th percentile)';
      const fill = document.createElement('span');
      fill.className = `va-bullet-fill ${pctClass(p.percentile)}`;
      fill.style.width = `${Math.max(4, p.percentile ?? 50)}%`;
      track.append(fill, medMark);
      row.append(top, track);
      barsWrap.appendChild(row);
    }
    grid.appendChild(barsWrap);
    card.appendChild(grid);

    // Auto-surfaced Strengths & Priority Gaps
    if (b.strengths.length || b.gaps.length) {
      const callGrid = document.createElement('div');
      callGrid.className = 'va-callouts-grid';

      const strBox = document.createElement('div');
      strBox.className = 'va-callout va-callout-good';
      const sh = document.createElement('div');
      sh.className = 'team-member-sec-title';
      sh.textContent = 'Top Strengths vs Cohort';
      strBox.appendChild(sh);
      if (b.strengths.length) {
        for (const s of b.strengths) {
          const item = document.createElement('div');
          item.className = 'va-callout-item';
          item.textContent = `${s.label}: ${s.format(s.teamVal)} vs cohort ${s.format(s.cohortMed)} (${s.percentile}th pct)`;
          strBox.appendChild(item);
        }
      } else {
        const emp = document.createElement('div');
        emp.className = 'kpi-sub';
        emp.textContent = 'Hovering near cohort median across pillars.';
        strBox.appendChild(emp);
      }

      const gapBox = document.createElement('div');
      gapBox.className = 'va-callout va-callout-warn';
      const gh = document.createElement('div');
      gh.className = 'team-member-sec-title';
      gh.textContent = 'Biggest Gaps vs Cohort (Training Priorities)';
      gapBox.appendChild(gh);
      if (b.gaps.length) {
        for (const g of b.gaps) {
          const item = document.createElement('div');
          item.className = 'va-callout-item-row';
          const tx = document.createElement('span');
          tx.textContent = `${g.label}: ${g.format(g.teamVal)} vs cohort ${g.format(g.cohortMed)} (${g.percentile}th pct)`;
          const btn = makePrepNoteBtn(g.notePrompt(g.teamVal, g.cohortMed));
          item.append(tx, btn);
          gapBox.appendChild(item);
        }
      } else {
        const emp = document.createElement('div');
        emp.className = 'kpi-sub';
        emp.textContent = 'Ahead of cohort median across all tracked pillars.';
        gapBox.appendChild(emp);
      }

      callGrid.append(strBox, gapBox);
      card.appendChild(callGrid);
    }

    return card;
  }

  // --- VIEW 1: Player Quadrant Maps ---
  function renderQuadrantsCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '1. Player Quadrant Maps (Selection & Role Clarity)';
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [val, lbl] of [['avg_sr', 'Bat: SR vs Avg'], ['dot_sr', 'Bat: SR vs Dot %']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${st.batQuadMode === val ? ' active' : ''}`;
      btn.textContent = lbl;
      btn.addEventListener('click', () => {
        st.batQuadMode = val;
        notify();
      });
      seg.appendChild(btn);
    }
    head.append(ttl, seg);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'va-two-col';

    // Batting Quadrant
    const batBox = document.createElement('div');
    batBox.className = 'va-subcard';
    const batTtl = document.createElement('div');
    batTtl.className = 'team-member-sec-title';
    batTtl.textContent = st.batQuadMode === 'avg_sr'
      ? 'Batting Quadrant (Strike Rate vs Average · Min 10 Balls)'
      : 'Batting Tempo (Strike Rate vs Dot-Ball % · Min 10 Balls)';
    batBox.appendChild(batTtl);

    const batters = b.players.filter((p) => p.ballsFaced >= 10 && p.strikeRate != null);
    const batPts = batters.map((p) => {
      const xVal = st.batQuadMode === 'avg_sr' ? (p.batAvg ?? p.runs) : (p.batDotPct ?? 50);
      return {
        name: p.name,
        x: xVal,
        y: p.strikeRate,
        r: Math.max(5, Math.min(11, 4 + Math.sqrt(p.runs || 1) * 0.55)),
        color: '#34d399',
        raw: p,
        tooltip: `${p.name}: ${p.runs}r (${p.batInns} inn), Avg ${fmt(p.batAvg)}, SR ${fmt(p.strikeRate, 0)}, Dot ${fmt(p.batDotPct, 0, '%')}`
      };
    });
    const batXMed = medianNum(batPts.map((p) => p.x));
    const batYMed = medianNum(batPts.map((p) => p.y));
    batBox.appendChild(buildScatterSvg({
      points: batPts,
      xLabel: st.batQuadMode === 'avg_sr' ? 'Batting Average' : 'Dot-Ball % (Lower is Busier ->)',
      yLabel: 'Strike Rate',
      xMed: batXMed,
      yMed: batYMed,
      invertX: st.batQuadMode === 'dot_sr',
      quadLabels: st.batQuadMode === 'avg_sr'
        ? ['Busy Cameos', 'Match Winners', 'Rebuilders', 'Anchors (Rotate Strike)']
        : ['Boundary-or-Dot', 'Busy Scorers', 'Stuck / Pressure', 'Low-Risk Rotators'],
      selectedName: st.selectedBatPlayer,
      onSelectPoint: (pt) => {
        st.selectedBatPlayer = pt.name;
        notify();
      }
    }));
    const selBat = batPts.find((p) => p.name.toLowerCase() === st.selectedBatPlayer.toLowerCase()) || batPts[0];
    if (selBat) {
      const info = document.createElement('div');
      info.className = 'kpi-sub';
      info.textContent = `Selected: ${selBat.tooltip}`;
      batBox.appendChild(info);
    }

    // Bowling Quadrant
    const bowlBox = document.createElement('div');
    bowlBox.className = 'va-subcard';
    const bowlTtl = document.createElement('div');
    bowlTtl.className = 'team-member-sec-title';
    bowlTtl.textContent = b.ctx.isStage1
      ? 'Bowling Quadrant (Economy vs Wickets/Inn · Stage 1 defaults to Pace)'
      : 'Bowling Quadrant (Economy vs Wickets/Inn · Amber=Pace, Sky=Spin)';
    bowlBox.appendChild(bowlTtl);

    const bowlers = b.players.filter((p) => p.ballsBowled >= 12 && p.economy != null);
    const bowlPts = bowlers.map((p) => ({
      name: p.name,
      x: p.wktsPerInn ?? 0,
      y: p.economy,
      r: Math.max(5, Math.min(11, 4 + Math.sqrt(p.overs || 1) * 0.9)),
      color: p.bowlingType === 'spin' ? '#38bdf8' : '#f59e0b',
      raw: p,
      tooltip: `${p.name} (${p.bowlingType}): ${p.wickets}w in ${p.overs.toFixed(1)} ov, Econ ${fmt(p.economy, 2)}, ${fmt(p.wktsPerInn, 2)} w/inn, Extras ${fmt(p.extrasPct, 1, '%')}`
    }));
    const bowlXMed = medianNum(bowlPts.map((p) => p.x));
    const bowlYMed = medianNum(bowlPts.map((p) => p.y));
    bowlBox.appendChild(buildScatterSvg({
      points: bowlPts,
      xLabel: 'Wickets per Innings Bowled',
      yLabel: 'Economy (Lower is Better ^)',
      xMed: bowlXMed,
      yMed: bowlYMed,
      invertY: true,
      quadLabels: ['Restrictors', 'Strike + Economical', 'Developing / Expensive', 'Expensive Wicket-Takers'],
      selectedName: st.selectedBowlPlayer,
      onSelectPoint: (pt) => {
        st.selectedBowlPlayer = pt.name;
        notify();
      }
    }));
    const selBowl = bowlPts.find((p) => p.name.toLowerCase() === st.selectedBowlPlayer.toLowerCase()) || bowlPts[0];
    if (selBowl) {
      const info = document.createElement('div');
      info.className = 'kpi-sub';
      info.textContent = `Selected: ${selBowl.tooltip}`;
      bowlBox.appendChild(info);
    }

    grid.append(batBox, bowlBox);
    card.appendChild(grid);
    return card;
  }

  // --- VIEW 2: Innings Phase Heatmap ---
  function renderPhasesCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = `2. Innings Phase Heatmap (${b.ctx.phaseSubtitle || 'Overs 1–5 · 6–10 · 11–15 · 16+'})`;
    const seg = document.createElement('div');
    seg.className = 'segmented';
    for (const [val, lbl] of [['batting', 'Our Batting'], ['bowling', 'Our Bowling']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${st.phaseMode === val ? ' active' : ''}`;
      btn.textContent = lbl;
      btn.addEventListener('click', () => {
        st.phaseMode = val;
        notify();
      });
      seg.appendChild(btn);
    }
    head.append(ttl, seg);
    card.appendChild(head);

    if (!b.phases.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No ball-by-ball delivery data found for this team/season yet.';
      card.appendChild(emp);
      return card;
    }

    const isBowl = st.phaseMode === 'bowling';
    const wrap = document.createElement('div');
    wrap.className = 'coaching-stats-wrap';
    const tbl = document.createElement('table');
    tbl.className = 'coaching-stats-table va-heat-table';
    tbl.innerHTML = isBowl
      ? '<thead><tr><th>Phase</th><th class="num">Overs</th><th class="num">Econ vs Cohort</th><th class="num">Dot % vs Cohort</th><th class="num">Bdy %</th><th class="num">Wkts / 10 ov</th><th class="num">Wides+NB / ov</th></tr></thead>'
      : '<thead><tr><th>Phase</th><th class="num">Overs</th><th class="num">Run Rate vs Cohort</th><th class="num">Dot % vs Cohort</th><th class="num">Boundary %</th><th class="num">Wkts Lost / 10 ov</th></tr></thead>';
    const tbody = document.createElement('tbody');

    const heatCell = (mine, coh, { digits = 1, suffix = '', lowerIsBetter = false } = {}) => {
      const td = document.createElement('td');
      td.className = 'num';
      if (mine == null) {
        td.textContent = '—';
        return td;
      }
      const delta = coh != null ? mine - coh : null;
      let cls = '';
      if (delta != null && Math.abs(delta) > 0.05) {
        const good = lowerIsBetter ? delta < 0 : delta > 0;
        cls = good ? 'va-cell-good' : 'va-cell-bad';
      }
      td.className = `num ${cls}`;
      const main = document.createElement('strong');
      main.textContent = fmt(mine, digits, suffix);
      td.appendChild(main);
      if (coh != null) {
        const sub = document.createElement('div');
        sub.className = 'va-cell-sub';
        sub.textContent = `coh ${fmt(coh, digits, suffix)}`;
        td.appendChild(sub);
      }
      return td;
    };

    for (const ph of b.phases) {
      const tr = document.createElement('tr');
      const m = isBowl ? ph.myBowl : ph.myBat;
      const c = ph.cohort;

      const tdPh = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = ph.label;
      tdPh.appendChild(strong);

      const tdOv = document.createElement('td');
      tdOv.className = 'num';
      tdOv.textContent = m.overs > 0 ? m.overs.toFixed(1) : '—';

      tr.append(
        tdPh,
        tdOv,
        heatCell(m.rr, c.rr, { digits: 2, lowerIsBetter: isBowl }),
        heatCell(m.dotPct, c.dotPct, { digits: 0, suffix: '%', lowerIsBetter: !isBowl }),
        heatCell(m.bdyPct, c.bdyPct, { digits: 1, suffix: '%', lowerIsBetter: isBowl }),
        heatCell(m.wktsPer10, c.wktsPer10, { digits: 1, lowerIsBetter: !isBowl })
      );
      if (isBowl) {
        tr.appendChild(heatCell(m.extrasPerOv, c.extrasPerOv, { digits: 2, lowerIsBetter: true }));
      }
      tbody.appendChild(tr);
    }

    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    card.appendChild(wrap);
    return card;
  }

  // --- VIEW 3: Free Runs & Pressure (Extras & Dot-Ball Pressure) ---
  function renderExtrasCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const ex = b.extrasSummary;
    const diff = (ex.myTeam.total || 0) - (ex.cohort.total || 0);

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '3. Free Runs & Pressure (Extras & Dot-Ball Control)';
    const hRight = document.createElement('div');
    hRight.className = 'btn-group';
    const dPill = document.createElement('span');
    dPill.className = `pill ${diff > 1.5 ? 'va-bad' : (diff < -1.5 ? 'va-good' : 'va-mid')}`;
    dPill.textContent = diff >= 0
      ? `+${diff.toFixed(1)} extras/inn vs cohort`
      : `${diff.toFixed(1)} extras/inn vs cohort`;
    hRight.appendChild(dPill);
    if (diff > 1.5) {
      hRight.appendChild(makePrepNoteBtn(
        `Extras conceded: ${ex.myTeam.total.toFixed(1)}/inn (Wides ${ex.myTeam.wides.toFixed(1)}, NB ${ex.myTeam.noBalls.toFixed(1)}) vs cohort ${ex.cohort.total.toFixed(1)}/inn — focus on Bowling Accuracy Relay & No-Ball Line Check.`
      ));
    }
    head.append(ttl, hRight);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'va-two-col';

    // Left: Stacked Extras Bar + Dot-Ball Pressure
    const left = document.createElement('div');
    left.className = 'va-subcard';
    const lTtl = document.createElement('div');
    lTtl.className = 'team-member-sec-title';
    lTtl.textContent = 'Extras Conceded per Innings (Us vs Cohort)';
    left.appendChild(lTtl);

    const maxEx = Math.max(1, ex.myTeam.total, ex.cohort.total);
    const makeStackedRow = (label, row) => {
      const box = document.createElement('div');
      box.className = 'va-bar-row';
      const top = document.createElement('div');
      top.className = 'va-pillar-top';
      const nm = document.createElement('strong');
      nm.textContent = label;
      const tot = document.createElement('span');
      tot.className = 'va-pillar-vals';
      tot.textContent = `${row.total.toFixed(1)} / inn (Wd ${row.wides.toFixed(1)} · NB ${row.noBalls.toFixed(1)} · Byes ${(row.byes + row.legByes).toFixed(1)})`;
      top.append(nm, tot);

      const bar = document.createElement('div');
      bar.className = 'va-stacked-bar';
      const segs = [
        { v: row.wides, cls: 'va-seg-wide', lbl: `Wides ${row.wides.toFixed(1)}` },
        { v: row.noBalls, cls: 'va-seg-nb', lbl: `No-Balls ${row.noBalls.toFixed(1)}` },
        { v: row.byes + row.legByes, cls: 'va-seg-bye', lbl: `Byes/LB ${(row.byes + row.legByes).toFixed(1)}` }
      ];
      for (const s of segs) {
        if (s.v <= 0) continue;
        const el = document.createElement('span');
        el.className = `va-stacked-seg ${s.cls}`;
        el.style.width = `${(s.v / maxEx) * 100}%`;
        el.title = s.lbl;
        bar.appendChild(el);
      }
      box.append(top, bar);
      return box;
    };
    left.append(
      makeStackedRow(b.ctx.teamName, ex.myTeam),
      makeStackedRow('Cohort Average', ex.cohort)
    );

    const leg = document.createElement('div');
    leg.className = 'va-legend';
    leg.innerHTML = '<span><i class="va-dot va-seg-wide"></i>Wides</span><span><i class="va-dot va-seg-nb"></i>No-Balls</span><span><i class="va-dot va-seg-bye"></i>Byes &amp; LB</span>';
    left.appendChild(leg);

    // Dot-ball pressure pills
    const dotRow = document.createElement('div');
    dotRow.className = 'va-dot-pressure';
    const d1 = document.createElement('span');
    d1.className = 'pill';
    d1.textContent = `Our Batting Dot %: ${fmt(ex.myTeam.batDotPct, 0, '%')} (Cohort ${fmt(ex.cohort.batDotPct, 0, '%')})`;
    const d2 = document.createElement('span');
    d2.className = 'pill';
    d2.textContent = `Our Bowling Dot %: ${fmt(ex.myTeam.bowlDotPct, 0, '%')} (Cohort ${fmt(ex.cohort.bowlDotPct, 0, '%')})`;
    dotRow.append(d1, d2);
    left.appendChild(dotRow);

    // Right: Per-Bowler Extras % Leaderboard
    const right = document.createElement('div');
    right.className = 'va-subcard';
    const rTtl = document.createElement('div');
    rTtl.className = 'team-member-sec-title';
    rTtl.textContent = 'Bowler Extras % of Deliveries (Wides + No-Balls)';
    right.appendChild(rTtl);

    const bowlers = b.players
      .filter((p) => p.ballsBowled >= 6)
      .sort((a, b2) => b2.extrasPct - a.extrasPct || a.name.localeCompare(b2.name));
    if (!bowlers.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.textContent = 'No bowlers with 1+ over yet.';
      right.appendChild(emp);
    } else {
      const maxPct = Math.max(15, ...bowlers.map((x) => x.extrasPct));
      for (const bw of bowlers) {
        const row = document.createElement('div');
        row.className = 'va-mini-bar-row';
        const nm = document.createElement('span');
        nm.className = 'va-mini-name';
        nm.textContent = bw.name;
        const track = document.createElement('div');
        track.className = 'va-mini-track';
        const fill = document.createElement('span');
        fill.className = `va-mini-fill ${bw.extrasPct >= 14 ? 'va-bad' : (bw.extrasPct <= 6 ? 'va-good' : 'va-mid')}`;
        fill.style.width = `${Math.min(100, (bw.extrasPct / maxPct) * 100)}%`;
        track.appendChild(fill);
        const val = document.createElement('span');
        val.className = 'va-mini-val';
        val.textContent = `${bw.extrasPct.toFixed(1)}% (${bw.wides}w/${bw.noBalls}nb)`;
        row.append(nm, track, val);
        right.appendChild(row);
      }
    }

    grid.append(left, right);
    card.appendChild(grid);
    return card;
  }

  // --- VIEW 4: Pace vs Spin Matchup Matrix ---
  function renderPaceSpinCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '4. Pace vs Spin Matchup Matrix';
    const sumWrap = document.createElement('div');
    sumWrap.className = 'btn-group';
    const p1 = document.createElement('span');
    p1.className = 'pill pill-bowling';
    p1.textContent = `vs Pace: SR ${fmt(b.paceSpinTeam.pace.sr, 0)} (Coh ${fmt(b.paceSpinCohort.pace.sr, 0)})`;
    const p2 = document.createElement('span');
    p2.className = 'pill pill-accent';
    p2.textContent = `vs Spin: SR ${fmt(b.paceSpinTeam.spin.sr, 0)} (Coh ${fmt(b.paceSpinCohort.spin.sr, 0)})`;
    sumWrap.append(p1, p2);
    head.append(ttl, sumWrap);
    card.appendChild(head);

    if (b.ctx.isStage1) {
      const note = document.createElement('div');
      note.className = 'kpi-sub';
      note.textContent = 'Stage 1 / U10 defaults all bowlers to Pace (spin auto-detection requires 4+ consecutive overs in Stage 2+ formats).';
      card.appendChild(note);
    }

    if (!b.paceSpinBatters.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No tagged pace/spin delivery data for this team/season yet.';
      card.appendChild(emp);
      return card;
    }

    const maxSr = Math.max(
      100,
      ...b.paceSpinBatters.flatMap((x) => [x.pace?.sr || 0, x.spin?.sr || 0])
    );

    const list = document.createElement('div');
    list.className = 'va-ps-list';
    for (const bt of b.paceSpinBatters) {
      const row = document.createElement('div');
      row.className = 'va-ps-row';
      const nm = document.createElement('div');
      nm.className = 'va-ps-name';
      nm.textContent = bt.name;

      const bars = document.createElement('div');
      bars.className = 'va-ps-bars';

      const makeSplitBar = (label, data, cls) => {
        const line = document.createElement('div');
        line.className = 'va-ps-line';
        const tag = document.createElement('span');
        tag.className = 'va-ps-tag';
        tag.textContent = label;
        const track = document.createElement('div');
        track.className = 'va-mini-track';
        if (data && data.balls > 0) {
          const fill = document.createElement('span');
          fill.className = `va-mini-fill ${cls}`;
          fill.style.width = `${Math.min(100, ((data.sr || 0) / maxSr) * 100)}%`;
          track.appendChild(fill);
        }
        const stat = document.createElement('span');
        stat.className = 'va-ps-stat';
        stat.textContent = data && data.balls > 0
          ? `SR ${fmt(data.sr, 0)} · ${data.runs}r/${data.balls}b · ${data.outs}w · Dot ${fmt(data.dotPct, 0, '%')}`
          : 'No balls';
        line.append(tag, track, stat);
        return line;
      };

      bars.append(
        makeSplitBar('Pace', bt.pace, 'va-fill-pace'),
        makeSplitBar('Spin', bt.spin, 'va-fill-spin')
      );
      row.append(nm, bars);
      list.appendChild(row);
    }

    card.appendChild(list);
    return card;
  }

  // --- VIEW 5: Batting Order Efficiency ---
  function renderBattingOrderCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '5. Batting Order Efficiency (Avg Runs & Survival by Slot)';
    const leg = document.createElement('div');
    leg.className = 'va-legend';
    leg.innerHTML = '<span><i class="va-dot va-fill-bat"></i>Our Team</span><span><i class="va-dot va-fill-coh"></i>Cohort Avg</span>';
    head.append(ttl, leg);
    card.appendChild(head);

    const hasAny = b.battingOrder.some((s) => s.myInns > 0 || s.cohInns > 0);
    if (!hasAny) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No batting order data recorded for this team/season yet.';
      card.appendChild(emp);
      return card;
    }

    const maxRuns = Math.max(15, ...b.battingOrder.flatMap((s) => [s.myAvgRuns || 0, s.cohAvgRuns || 0]));
    const list = document.createElement('div');
    list.className = 'va-order-list';

    for (const s of b.battingOrder) {
      const row = document.createElement('div');
      row.className = 'va-order-row';
      const top = document.createElement('div');
      top.className = 'va-pillar-top';
      const lbl = document.createElement('strong');
      lbl.textContent = s.slot;
      const meta = document.createElement('span');
      meta.className = 'va-pillar-vals';
      meta.textContent = `Us: ${fmt(s.myAvgRuns, 1)}r / ${fmt(s.myAvgBalls, 0)}b (SR ${fmt(s.mySr, 0)}, ${s.myInns} inn) · Cohort: ${fmt(s.cohAvgRuns, 1)}r / ${fmt(s.cohAvgBalls, 0)}b`;
      top.append(lbl, meta);

      const pair = document.createElement('div');
      pair.className = 'va-pair-bars';
      const b1 = document.createElement('div');
      b1.className = 'va-mini-track';
      const f1 = document.createElement('span');
      f1.className = 'va-mini-fill va-fill-bat';
      f1.style.width = `${Math.min(100, ((s.myAvgRuns || 0) / maxRuns) * 100)}%`;
      b1.appendChild(f1);

      const b2 = document.createElement('div');
      b2.className = 'va-mini-track';
      const f2 = document.createElement('span');
      f2.className = 'va-mini-fill va-fill-coh';
      f2.style.width = `${Math.min(100, ((s.cohAvgRuns || 0) / maxRuns) * 100)}%`;
      b2.appendChild(f2);

      pair.append(b1, b2);
      row.append(top, pair);
      list.appendChild(row);
    }

    card.appendChild(list);
    return card;
  }

  // --- VIEW 6: Dismissal & Wicket-Mode DNA ---
  function renderDismissalsCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '6. Dismissal & Wicket-Mode DNA (Us vs Cohort)';

    // Smart coaching insight for bowled/LBW or run-outs
    const bowledLbwPct = b.battingDismissals
      .filter((d) => d.mode === 'Bowled' || d.mode === 'LBW')
      .reduce((a, d) => a + d.myPct, 0);
    const runOutPct = b.battingDismissals
      .filter((d) => d.mode === 'Run Out')
      .reduce((a, d) => a + d.myPct, 0);
    const hRight = document.createElement('div');
    hRight.className = 'btn-group';
    if (bowledLbwPct >= 42) {
      hRight.appendChild(makePrepNoteBtn(
        `${bowledLbwPct.toFixed(0)}% of our batting dismissals are Bowled/LBW — focus on Drop-Feed Straight Drive Gates & head-over-front-knee alignment.`,
        '+ Prep Notes (Bowled/LBW)'
      ));
    }
    if (runOutPct >= 12) {
      hRight.appendChild(makePrepNoteBtn(
        `${runOutPct.toFixed(0)}% of our dismissals are Run Outs — run Hit, Call & Slide the Bat + Running Between Wickets.`,
        '+ Prep Notes (Run Outs)'
      ));
    }
    head.append(ttl, hRight);
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'va-two-col';

    const MODE_COLORS = {
      Bowled: '#ef4444',
      LBW: '#f97316',
      'Caught Field': '#38bdf8',
      Caught: '#38bdf8',
      'Caught Behind': '#818cf8',
      'Run Out': '#eab308',
      Stumped: '#14b8a6',
      'Hit Wicket': '#ec4899',
      Other: '#64748b'
    };

    const buildDnaBox = (title, rows) => {
      const box = document.createElement('div');
      box.className = 'va-subcard';
      const t = document.createElement('div');
      t.className = 'team-member-sec-title';
      t.textContent = title;
      box.appendChild(t);

      if (!rows.length) {
        const emp = document.createElement('div');
        emp.className = 'kpi-sub';
        emp.textContent = 'No dismissal mode data yet.';
        box.appendChild(emp);
        return box;
      }

      const makeRow = (lbl, pctKey) => {
        const r = document.createElement('div');
        r.className = 'va-bar-row';
        const nm = document.createElement('div');
        nm.className = 'va-pillar-vals';
        nm.textContent = lbl;
        const bar = document.createElement('div');
        bar.className = 'va-stacked-bar';
        for (const item of rows) {
          const val = Number(item[pctKey] || 0);
          if (val <= 0) continue;
          const seg = document.createElement('span');
          seg.className = 'va-stacked-seg';
          seg.style.width = `${val}%`;
          seg.style.background = MODE_COLORS[item.mode] || '#64748b';
          seg.title = `${item.mode}: ${val.toFixed(0)}%`;
          bar.appendChild(seg);
        }
        r.append(nm, bar);
        return r;
      };

      box.append(
        makeRow(b.ctx.teamName, 'myPct'),
        makeRow('Cohort Average', 'cohPct')
      );

      const leg = document.createElement('div');
      leg.className = 'va-legend';
      for (const item of rows) {
        const sp = document.createElement('span');
        const dot = document.createElement('i');
        dot.className = 'va-dot';
        dot.style.background = MODE_COLORS[item.mode] || '#64748b';
        sp.append(dot, document.createTextNode(`${item.mode} ${item.myPct.toFixed(0)}% (coh ${item.cohPct.toFixed(0)}%)`));
        leg.appendChild(sp);
      }
      box.appendChild(leg);
      return box;
    };

    grid.append(
      buildDnaBox('How We Get Out (Batting)', b.battingDismissals),
      buildDnaBox('How We Take Wickets (Bowling & Fielding)', b.bowlingWicketModes)
    );
    card.appendChild(grid);
    return card;
  }

  // --- VIEW 7: Spell Management (1st vs 2nd+ Spell & 1st 2 vs Last 2 Overs) ---
  function renderSpellMgmtCard(b) {
    const card = document.createElement('section');
    card.className = 'va-card';
    const sm = b.spellMgmt;

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const ttl = document.createElement('strong');
    ttl.textContent = '7. Spell Management (1st vs 2nd Spell · 1st vs Last Over · 1st 2 vs Last 2)';
    const hRight = document.createElement('div');
    hRight.className = 'btn-group';

    const t1 = sm?.team?.firstSpell;
    const t2 = sm?.team?.secondSpell;
    const f1 = sm?.team?.firstOver;
    const l1 = sm?.team?.lastOver;
    const f2 = sm?.team?.first2Overs;
    const l2 = sm?.team?.last2Overs;
    if (t1?.econ != null && t2?.econ != null && (t2.econ - t1.econ) >= 0.7) {
      hRight.appendChild(makePrepNoteBtn(
        `2nd-spell bowling economy jumps to ${t2.econ.toFixed(2)} rpo (vs ${t1.econ.toFixed(2)} in 1st spells) — manage shorter return spells & death-over plans.`,
        '+ Prep Notes (2nd Spell)'
      ));
    } else if (f1?.econ != null && l1?.econ != null && (l1.econ - f1.econ) >= 0.7) {
      hRight.appendChild(makePrepNoteBtn(
        `Last over of spells leaks ${l1.econ.toFixed(2)} rpo vs ${f1.econ.toFixed(2)} in the 1st over — tighten spell-closing focus or shorten spells by 1 over.`,
        '+ Prep Notes (Last Over)'
      ));
    } else if (f2?.econ != null && l2?.econ != null && (l2.econ - f2.econ) >= 0.7) {
      hRight.appendChild(makePrepNoteBtn(
        `Late-spell fatigue: economy rises from ${f2.econ.toFixed(2)} (1st 2 overs) to ${l2.econ.toFixed(2)} (last 2 overs) — consider shorter 2–3 over bursts.`,
        '+ Prep Notes (Spell Length)'
      ));
    }
    head.append(ttl, hRight);
    card.appendChild(head);

    if (!sm || (!sm.team.allSpells.balls && !sm.cohort.allSpells.balls)) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No ball-by-ball bowling spell data found for this team/season yet.';
      card.appendChild(emp);
      return card;
    }

    const buildCompareCell = (mine, coh, { digits = 2, suffix = '', lowerIsBetter = true } = {}) => {
      const td = document.createElement('td');
      td.className = 'num';
      if (mine == null) {
        td.textContent = '—';
        return td;
      }
      let cls = '';
      if (coh != null && Math.abs(mine - coh) > 0.08) {
        const good = lowerIsBetter ? mine < coh : mine > coh;
        cls = good ? 'va-cell-good' : 'va-cell-bad';
      }
      td.className = `num ${cls}`;
      const main = document.createElement('strong');
      main.textContent = fmt(mine, digits, suffix);
      td.appendChild(main);
      if (coh != null) {
        const sub = document.createElement('div');
        sub.className = 'va-cell-sub';
        sub.textContent = `coh ${fmt(coh, digits, suffix)}`;
        td.appendChild(sub);
      }
      return td;
    };

    const buildSummaryTable = (title, rows) => {
      const box = document.createElement('div');
      box.className = 'va-subcard';
      const t = document.createElement('div');
      t.className = 'team-member-sec-title';
      t.textContent = title;
      box.appendChild(t);

      const wrap = document.createElement('div');
      wrap.className = 'coaching-stats-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'coaching-stats-table va-heat-table';
      tbl.innerHTML = '<thead><tr><th>Split</th><th class="num">Overs</th><th class="num">Econ vs Coh</th><th class="num">Avg vs Coh</th><th class="num">Wkts</th><th class="num">Dot %</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const r of rows) {
        const tr = document.createElement('tr');
        const tdL = document.createElement('td');
        const stEl = document.createElement('strong');
        stEl.textContent = r.label;
        tdL.appendChild(stEl);

        const tdOv = document.createElement('td');
        tdOv.className = 'num';
        tdOv.textContent = r.mine.overs > 0 ? r.mine.overs.toFixed(1) : '—';

        const tdW = document.createElement('td');
        tdW.className = 'num';
        tdW.textContent = r.mine.balls > 0 ? String(r.mine.wkts) : '—';

        tr.append(
          tdL,
          tdOv,
          buildCompareCell(r.mine.econ, r.coh.econ, { digits: 2, lowerIsBetter: true }),
          buildCompareCell(r.mine.avg, r.coh.avg, { digits: 1, lowerIsBetter: true }),
          tdW,
          buildCompareCell(r.mine.dotPct, r.coh.dotPct, { digits: 0, suffix: '%', lowerIsBetter: false })
        );
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      box.appendChild(wrap);
      return box;
    };

    const topGrid = document.createElement('div');
    topGrid.className = 'va-two-col';
    topGrid.append(
      buildSummaryTable('1st Spell vs 2nd+ Spell (Team vs All Cohort)', [
        { label: '1st Spell', mine: sm.team.firstSpell, coh: sm.cohort.firstSpell },
        { label: '2nd+ Spell', mine: sm.team.secondSpell, coh: sm.cohort.secondSpell },
        { label: 'All Spells', mine: sm.team.allSpells, coh: sm.cohort.allSpells }
      ]),
      buildSummaryTable('1st Over vs Last Over of a Spell (2+ Over Spells)', [
        { label: '1st Over', mine: sm.team.firstOver, coh: sm.cohort.firstOver },
        { label: 'Last Over', mine: sm.team.lastOver, coh: sm.cohort.lastOver }
      ])
    );
    card.appendChild(topGrid);

    card.appendChild(
      buildSummaryTable('1st 2 Overs vs Last 2 Overs of a Spell (3+ Over Spells)', [
        { label: '1st 2 Overs', mine: sm.team.first2Overs, coh: sm.cohort.first2Overs },
        { label: 'Last 2 Overs', mine: sm.team.last2Overs, coh: sm.cohort.last2Overs }
      ])
    );

    // Per-Bowler Spell Breakdown
    const bwCard = document.createElement('div');
    bwCard.className = 'va-subcard';
    const bwHead = document.createElement('div');
    bwHead.className = 'expand-top-row';
    const bwTitle = document.createElement('div');
    bwTitle.className = 'team-member-sec-title';
    bwTitle.textContent = 'Per-Bowler Spell Breakdown';
    const bwSeg = document.createElement('div');
    bwSeg.className = 'segmented';
    for (const [val, lbl] of [['spells', '1st vs 2nd Spell'], ['first_last', '1st vs Last Over'], ['fatigue', '1st 2 vs Last 2 Overs']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${st.spellSubMode === val ? ' active' : ''}`;
      btn.textContent = lbl;
      btn.addEventListener('click', () => {
        st.spellSubMode = val;
        notify();
      });
      bwSeg.appendChild(btn);
    }
    bwHead.append(bwTitle, bwSeg);
    bwCard.appendChild(bwHead);

    const isFatigue = st.spellSubMode === 'fatigue';
    const isFirstLast = st.spellSubMode === 'first_last';
    const rows = isFatigue
      ? sm.bowlerSpellPhases
      : (isFirstLast ? (sm.bowlerFirstLast || []) : sm.bowlerSpells);
    if (!rows.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.textContent = isFatigue
        ? 'No bowlers have 3+ over spells yet (common in Stage 1 / 2-over cap formats).'
        : (isFirstLast
            ? 'No bowlers have 2+ over spells yet.'
            : 'No bowlers with 2+ overs bowled yet.');
      bwCard.appendChild(emp);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'coaching-stats-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'coaching-stats-table';
      tbl.innerHTML = isFatigue
        ? '<thead><tr><th>Bowler</th><th class="num">1st 2 Ov (Econ / Avg)</th><th class="num">Last 2 Ov (Econ / Avg)</th><th class="num">Econ Shift</th></tr></thead>'
        : (isFirstLast
            ? '<thead><tr><th>Bowler</th><th class="num">1st Over (Ov · Econ / Avg)</th><th class="num">Last Over (Ov · Econ / Avg)</th><th class="num">Econ Shift</th></tr></thead>'
            : '<thead><tr><th>Bowler</th><th class="num">1st Spell (Ov · Econ / Avg)</th><th class="num">2nd+ Spell (Ov · Econ / Avg)</th><th class="num">Econ Shift</th></tr></thead>');
      const tbody = document.createElement('tbody');
      for (const bw of rows) {
        const a = isFatigue ? bw.first2 : (isFirstLast ? bw.first1 : bw.first);
        const b2 = isFatigue ? bw.last2 : (isFirstLast ? bw.last1 : bw.second);
        const tr = document.createElement('tr');

        const tdN = document.createElement('td');
        const stEl = document.createElement('strong');
        stEl.textContent = bw.name;
        tdN.appendChild(stEl);

        const fmtSplit = (s) => s.balls > 0
          ? `${s.overs.toFixed(1)} ov · ${fmt(s.econ, 2)} / ${s.avg != null ? fmt(s.avg, 1) : '—'} (${s.wkts}w)`
          : '—';

        const tdA = document.createElement('td');
        tdA.className = 'num';
        tdA.textContent = fmtSplit(a);

        const tdB = document.createElement('td');
        tdB.className = 'num';
        tdB.textContent = fmtSplit(b2);

        const tdD = document.createElement('td');
        tdD.className = 'num';
        if (a.econ != null && b2.econ != null) {
          const d = b2.econ - a.econ;
          const p = document.createElement('span');
          p.className = `pill ${d <= -0.4 ? 'va-good' : (d >= 0.6 ? 'va-bad' : 'va-mid')}`;
          p.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)} rpo`;
          tdD.appendChild(p);
        } else {
          tdD.textContent = '—';
        }

        tr.append(tdN, tdA, tdB, tdD);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      bwCard.appendChild(wrap);
    }

    card.appendChild(bwCard);
    return card;
  }

  function render() {
    ensureLoaded();
    const ctx = getActiveTeamContext?.() || {};
    const wrap = document.createElement('div');
    wrap.className = 'va-shell';

    // Top Cohort Controls Bar
    const bar = document.createElement('div');
    bar.className = 'va-controls-bar';

    const bCtx = st.bundle?.ctx || null;
    const gradeUnavailable = Boolean(bCtx && (!bCtx.grade || (bCtx.gradeTeamCnt != null && bCtx.gradeTeamCnt <= 1)));
    const levelUnavailable = Boolean(bCtx && !bCtx.competitionLevel);
    const activeScope = (!st.loading && bCtx?.effectiveScope) ? bCtx.effectiveScope : st.cohortScope;

    const left = document.createElement('div');
    left.className = 'va-controls-group';
    const scopeLbl = document.createElement('span');
    scopeLbl.className = 'kpi-sub';
    scopeLbl.textContent = 'Cohort Benchmark:';
    const scopeSeg = document.createElement('div');
    scopeSeg.className = 'segmented';
    for (const [val, lbl] of [['grade', 'Same Grade'], ['level', 'Same Level (Club/Rep)'], ['season', 'All Season Teams']]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isDisabled = (val === 'grade' && gradeUnavailable) || (val === 'level' && levelUnavailable);
      btn.className = `seg-btn${activeScope === val ? ' active' : ''}`;
      btn.textContent = lbl;
      if (isDisabled) {
        btn.disabled = true;
        btn.style.opacity = '0.45';
        btn.style.cursor = 'not-allowed';
        btn.title = val === 'grade'
          ? 'Only 1 team is synced in this grade — using Same Level instead'
          : 'No competition level metadata available for this team';
      }
      btn.addEventListener('click', () => {
        if (isDisabled || activeScope === val) return;
        st.cohortScope = val;
        load({ forceRefresh: false });
      });
      scopeSeg.appendChild(btn);
    }
    left.append(scopeLbl, scopeSeg);
    if (gradeUnavailable && bCtx?.effectiveScope && bCtx.effectiveScope !== 'grade') {
      const note = document.createElement('span');
      note.className = 'kpi-sub';
      note.textContent = `1 team synced in grade — showing ${bCtx.cohortLabel}`;
      left.appendChild(note);
    }

    const right = document.createElement('div');
    right.className = 'va-controls-group';
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'btn btn-sm';
    refBtn.textContent = st.loading ? 'Updating...' : 'Refresh Charts';
    refBtn.disabled = st.loading || !ctx.teamName;
    refBtn.addEventListener('click', () => {
      clearTeamAnalyticsCache();
      load({ forceRefresh: true });
    });
    right.appendChild(refBtn);
    bar.append(left, right);
    wrap.appendChild(bar);

    if (!ctx.teamName) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Select a PlayCricket team in the Teams & Plans tab first to load visual insights and cohort benchmarks.';
      wrap.appendChild(emp);
      return wrap;
    }

    // View Selector Pills
    const tabRow = document.createElement('div');
    tabRow.className = 'va-view-tabs';
    const tabs = [
      ['all', 'All 7 Views'],
      ['overview', 'Cohort Profile'],
      ['quadrants', '1. Quadrants'],
      ['phases', '2. Phases'],
      ['extras', '3. Free Runs & Extras'],
      ['pacespin', '4. Pace vs Spin'],
      ['order', '5. Batting Order'],
      ['dismissals', '6. Dismissal DNA'],
      ['spells', '7. Spell Management']
    ];
    for (const [id, lbl] of tabs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `pill pill-clickable${st.viewTab === id ? ' pill-active-player' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        st.viewTab = id;
        notify();
      });
      tabRow.appendChild(b);
    }
    wrap.appendChild(tabRow);

    if (st.loading && !st.bundle) {
      const ld = document.createElement('div');
      ld.className = 'empty-box';
      ld.textContent = `Crunching ball-by-ball stats & cohort benchmarks for ${ctx.teamName}...`;
      wrap.appendChild(ld);
      return wrap;
    }

    if (st.error) {
      const errBox = document.createElement('div');
      errBox.className = 'empty-box';
      errBox.textContent = `Could not load visual analytics: ${st.error}`;
      wrap.appendChild(errBox);
      return wrap;
    }

    const b = st.bundle;
    if (!b) return wrap;

    const show = (id) => st.viewTab === 'all' || st.viewTab === id;
    if (show('overview')) wrap.appendChild(renderOverviewCard(b));
    if (show('quadrants')) wrap.appendChild(renderQuadrantsCard(b));
    if (show('phases')) wrap.appendChild(renderPhasesCard(b));
    if (show('extras')) wrap.appendChild(renderExtrasCard(b));
    if (show('pacespin')) wrap.appendChild(renderPaceSpinCard(b));
    if (show('order')) wrap.appendChild(renderBattingOrderCard(b));
    if (show('dismissals')) wrap.appendChild(renderDismissalsCard(b));
    if (show('spells')) wrap.appendChild(renderSpellMgmtCard(b));

    return wrap;
  }

  return {
    render,
    ensureLoaded,
    refresh: () => load({ forceRefresh: true }),
    setOnStateChange: (fn) => { st.onStateChange = fn; },
    reset: () => {
      clearTeamAnalyticsCache();
      st.bundle = null;
      st.lastKey = '';
      st.error = '';
      st.loading = false;
    }
  };
}
