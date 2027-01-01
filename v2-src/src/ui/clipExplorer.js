import {
  extractRecordedDateFromVideoFile,
  getLocalTodayDateKey
} from '../data/videoCapture.js';

function normalizeTone(raw) {
  const c = String(raw || '').toLowerCase();
  if (c === 'strength' || c === 'positive') return 'positive';
  if (c === 'risk') return 'risk';
  return 'issue';
}

function normalizeFlagKey(label) {
  return String(label || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function extractClipFlags(clip) {
  const rep = clip?.report && typeof clip.report === 'object' ? clip.report : {};
  const disc = clip?.role === 'bowling' ? 'bowling' : 'batting';
  const out = [];

  const coachFlags = Array.isArray(rep._frameFlags) ? rep._frameFlags : [];
  for (const cf of coachFlags) {
    const label = String(cf?.label || '').trim();
    if (!label) continue;
    const tone = normalizeTone(cf.tone);
    const labelKey = normalizeFlagKey(label);
    out.push({
      key: `${disc}::${tone}::${labelKey}`,
      role: disc,
      label,
      tone,
      bucket: tone,
      pillar: 'Coach Flags',
      impactScore: null,
      source: 'coach',
      frameIdx: Number.isFinite(Number(cf.frameIdx)) ? Number(cf.frameIdx) : null,
      timestampSec: cf.timestampSec !== null && cf.timestampSec !== undefined && Number.isFinite(Number(cf.timestampSec))
        ? Number(cf.timestampSec)
        : null,
      timestamp: ''
    });
  }

  const findings = Array.isArray(rep.rankedFindings) ? rep.rankedFindings : [];
  for (const f of findings) {
    const label = String(f?.themeKey || f?.title || '').trim();
    if (!label) continue;
    const tone = normalizeTone(f.category);
    const impRaw = f?.impactScore;
    const impactScore = impRaw !== null && impRaw !== undefined && impRaw !== '' && Number.isFinite(Number(impRaw))
      ? Number(impRaw)
      : null;
    const bucket = tone;
    const pillar = String(f?.pillar || '').trim() || 'General';
    const labelKey = normalizeFlagKey(label);
    out.push({
      key: `${disc}::${bucket}::${labelKey}`,
      role: disc,
      label,
      tone,
      bucket,
      pillar,
      impactScore,
      source: 'ai',
      frameIdx: null,
      timestampSec: null,
      timestamp: String(f.timestamp || '').trim()
    });
  }

  return out;
}

function buildClipSearchText(clip, flags) {
  const rep = clip?.report && typeof clip.report === 'object' ? clip.report : {};
  const commentsTxt = Array.isArray(rep._comments) ? rep._comments.map((c) => c?.text || '').join(' ') : '';
  const legacyNote = String(rep._meta?.coachNotes || rep._note || '');
  return [
    clip.clipType,
    clip.sessionTag,
    clip.role,
    clip.footwork,
    clip.cameraAngle,
    clip.dateKey,
    flags.map((f) => f.label).join(' '),
    commentsTxt,
    legacyNote
  ].join(' ').toLowerCase();
}

function buildSparklineSvg(ratedChrono, onOpenClip) {
  const ns = 'http://www.w3.org/2000/svg';
  const W = 560;
  const H = 156;
  const padL = 32;
  const padR = 18;
  const padT = 18;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const ratings = ratedChrono.map((c) => Math.max(0, Math.min(10, Number(c.rating || 0))));
  const rawMin = Math.min(...ratings);
  const rawMax = Math.max(...ratings);

  // Tight dynamic Y-axis around actual min/max (0.5 step padding, minimum span 2.0)
  let yMin = Math.max(0, Math.floor((rawMin - 0.4) * 2) / 2);
  let yMax = Math.min(10, Math.ceil((rawMax + 0.4) * 2) / 2);
  if (yMax - yMin < 2.0) {
    const mid = (rawMin + rawMax) / 2;
    yMin = Math.max(0, Math.floor((mid - 1.0) * 2) / 2);
    yMax = Math.min(10, yMin + 2.0);
    if (yMax === 10) yMin = Math.max(0, 10 - 2.0);
  }
  const span = Math.max(0.5, yMax - yMin);
  const step = span <= 3.0 ? 0.5 : (span <= 6.0 ? 1.0 : 2.0);
  const ticks = [];
  for (let v = yMin; v <= yMax + 0.001; v += step) {
    ticks.push(Number(v.toFixed(1)));
  }

  const yFor = (val) => padT + innerH * (1 - (val - yMin) / span);

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.classList.add('explorer-sparkline');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Rating trend across filtered clips (scale ${yMin.toFixed(1)} to ${yMax.toFixed(1)})`);

  // Subtle area fill gradient
  const defs = document.createElementNS(ns, 'defs');
  const gradId = `exp-spark-grad-${Math.random().toString(36).slice(2, 7)}`;
  const grad = document.createElementNS(ns, 'linearGradient');
  grad.setAttribute('id', gradId);
  grad.setAttribute('x1', '0');
  grad.setAttribute('y1', '0');
  grad.setAttribute('x2', '0');
  grad.setAttribute('y2', '1');
  const st1 = document.createElementNS(ns, 'stop');
  st1.setAttribute('offset', '0%');
  st1.setAttribute('stop-color', '#38bdf8');
  st1.setAttribute('stop-opacity', '0.22');
  const st2 = document.createElementNS(ns, 'stop');
  st2.setAttribute('offset', '100%');
  st2.setAttribute('stop-color', '#38bdf8');
  st2.setAttribute('stop-opacity', '0.01');
  grad.append(st1, st2);
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Horizontal guide lines
  for (const val of ticks) {
    const y = yFor(val);
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(padL));
    line.setAttribute('x2', String(W - padR));
    line.setAttribute('y1', y.toFixed(1));
    line.setAttribute('y2', y.toFixed(1));
    line.setAttribute('stroke', 'rgba(148, 163, 184, 0.16)');
    line.setAttribute('stroke-dasharray', val % 1 !== 0 ? '2 3' : '');
    svg.appendChild(line);

    const lbl = document.createElementNS(ns, 'text');
    lbl.setAttribute('x', String(padL - 6));
    lbl.setAttribute('y', (y + 3).toFixed(1));
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('fill', '#94a3b8');
    lbl.setAttribute('font-size', '9.5');
    lbl.textContent = step < 1 ? val.toFixed(1) : String(Math.round(val));
    svg.appendChild(lbl);
  }

  const pts = ratedChrono.map((c, idx) => {
    const x = ratedChrono.length === 1
      ? padL + innerW / 2
      : padL + (idx / (ratedChrono.length - 1)) * innerW;
    const clamped = ratings[idx];
    const y = yFor(clamped);
    return { x, y, clip: c, rating: clamped };
  });

  if (pts.length >= 2) {
    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const baseY = (padT + innerH).toFixed(1);
    const areaD = `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`;
    const area = document.createElementNS(ns, 'path');
    area.setAttribute('d', areaD);
    area.setAttribute('fill', `url(#${gradId})`);
    svg.appendChild(area);

    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', lineD);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#38bdf8');
    path.setAttribute('stroke-width', '2.2');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-linecap', 'round');
    svg.appendChild(path);
  }

  const showPointLabels = pts.length <= 18;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const color = p.rating >= 7.3 ? '#10b981' : (p.rating >= 5.5 ? '#f59e0b' : '#ef4444');
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', p.x.toFixed(1));
    dot.setAttribute('cy', p.y.toFixed(1));
    dot.setAttribute('r', '4.8');
    dot.setAttribute('fill', color);
    dot.setAttribute('stroke', '#0b0f14');
    dot.setAttribute('stroke-width', '1.5');
    dot.style.cursor = 'pointer';
    const title = document.createElementNS(ns, 'title');
    title.textContent = `${p.clip.dateKey} · ${p.clip.clipType || p.clip.role} · ${p.rating.toFixed(1)}/10 (click to open)`;
    dot.appendChild(title);
    dot.addEventListener('click', () => onOpenClip?.(p.clip.id, {}));
    svg.appendChild(dot);

    if (showPointLabels) {
      const valLbl = document.createElementNS(ns, 'text');
      valLbl.setAttribute('x', p.x.toFixed(1));
      const placeBelow = p.y < padT + 14;
      valLbl.setAttribute('y', (placeBelow ? p.y + 14 : p.y - 8).toFixed(1));
      valLbl.setAttribute('text-anchor', 'middle');
      valLbl.setAttribute('fill', '#cbd5e1');
      valLbl.setAttribute('font-size', '8.5');
      valLbl.setAttribute('font-weight', '600');
      valLbl.style.pointerEvents = 'none';
      valLbl.textContent = p.rating.toFixed(1);
      svg.appendChild(valLbl);
    }
  }

  // First & last session date labels along bottom X-axis
  if (pts.length >= 1) {
    const firstDate = String(pts[0].clip.dateKey || '').trim();
    const lastDate = String(pts[pts.length - 1].clip.dateKey || '').trim();
    if (firstDate) {
      const d1 = document.createElementNS(ns, 'text');
      d1.setAttribute('x', String(padL));
      d1.setAttribute('y', String(H - 6));
      d1.setAttribute('text-anchor', 'start');
      d1.setAttribute('fill', '#64748b');
      d1.setAttribute('font-size', '9');
      d1.textContent = firstDate;
      svg.appendChild(d1);
    }
    if (lastDate && lastDate !== firstDate) {
      const d2 = document.createElementNS(ns, 'text');
      d2.setAttribute('x', String(W - padR));
      d2.setAttribute('y', String(H - 6));
      d2.setAttribute('text-anchor', 'end');
      d2.setAttribute('fill', '#64748b');
      d2.setAttribute('font-size', '9');
      d2.textContent = lastDate;
      svg.appendChild(d2);
    }
  }

  return svg;
}

export function createClipExplorer(container, {
  onOpenClip,
  onCompareSplit,
  onSelectDiscipline,
  onBulkUpdateClipDates,
  onToast
}) {
  let currentState = null;
  let lastPlayer = '';
  let batchDateOpen = false;
  let batchDateValue = '';
  let batchDateBusy = false;
  const filters = {
    search: '',
    selectedFlagKey: '',
    sourceFilter: 'all', // 'all' | 'coach' | 'ai'
    toneFilter: 'all', // 'all' | 'positive' | 'issue' | 'risk'
    shotFilter: 'all',
    dateFilter: 'all',
    sortBy: 'newest', // 'newest' | 'oldest' | 'highest' | 'lowest' | 'flagged'
    onlyFlagged: false,
    onlyRated: false,
    onlyNotes: false
  };
  let flagViewMode = 'grouped'; // 'grouped' | 'flat'
  const expandedTones = new Set(); // starts fully collapsed (3 compact rows)
  const expandedPillars = new Set(); // `${bucket}::${pillar}`

  function hasActiveFilter() {
    return Boolean(
      (currentState && currentState.discipline && currentState.discipline !== 'all')
      || filters.search.trim()
      || filters.selectedFlagKey
      || filters.sourceFilter !== 'all'
      || filters.toneFilter !== 'all'
      || filters.shotFilter !== 'all'
      || filters.dateFilter !== 'all'
      || filters.onlyFlagged
      || filters.onlyRated
      || filters.onlyNotes
    );
  }

  function resetFilters() {
    filters.search = '';
    filters.selectedFlagKey = '';
    filters.sourceFilter = 'all';
    filters.toneFilter = 'all';
    filters.shotFilter = 'all';
    filters.dateFilter = 'all';
    filters.onlyFlagged = false;
    filters.onlyRated = false;
    filters.onlyNotes = false;
    if (currentState && currentState.discipline !== 'all' && typeof onSelectDiscipline === 'function') {
      onSelectDiscipline('all');
      return;
    }
    render();
  }

  function render() {
    container.innerHTML = '';
    const st = currentState;
    if (!st) return;

    const shell = document.createElement('div');
    shell.className = 'explorer-shell';

    const rawClips = Array.isArray(st.workspace?.clips) ? st.workspace.clips : [];
    const discClips = rawClips.filter((c) => st.discipline === 'all' || c.role === st.discipline);
    const enriched = discClips.map((clip) => {
      const flags = extractClipFlags(clip);
      return { clip, flags, hay: buildClipSearchText(clip, flags) };
    });

    const shotOptions = Array.from(
      new Set(discClips.map((c) => c.clipType).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
    const dateOptions = Array.from(
      new Set(discClips.map((c) => c.dateKey).filter((d) => d && d !== 'unknown'))
    ).sort((a, b) => b.localeCompare(a));

    if (filters.shotFilter !== 'all' && !shotOptions.includes(filters.shotFilter)) {
      filters.shotFilter = 'all';
    }
    if (filters.dateFilter !== 'all' && !dateOptions.includes(filters.dateFilter)) {
      filters.dateFilter = 'all';
    }

    // Build flag cloud & 3-level hierarchy (Tone/Bucket -> Pillar -> Theme)
    const cloudMap = new Map();
    const treeMap = new Map(); // bucket -> { clipIds: Set, pillars: Map(pillar -> { clipIds: Set, themes: Map(key -> entry) }) }
    const qTokens = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);

    for (const item of enriched) {
      if (filters.shotFilter !== 'all' && item.clip.clipType !== filters.shotFilter) continue;
      if (filters.dateFilter !== 'all' && item.clip.dateKey !== filters.dateFilter) continue;
      const seenInClip = new Set();
      const seenBucketClip = new Set();
      const seenPillarClip = new Set();
      const seenThemeBucketClip = new Set();
      for (const fl of item.flags) {
        if (filters.sourceFilter !== 'all' && fl.source !== filters.sourceFilter) continue;
        if (filters.toneFilter !== 'all' && fl.bucket !== filters.toneFilter) continue;
        if (qTokens.length && !qTokens.every((t) => item.hay.includes(t))) continue;

        if (!cloudMap.has(fl.key)) {
          cloudMap.set(fl.key, {
            key: fl.key,
            role: fl.role,
            label: fl.label,
            tone: fl.bucket,
            pillar: fl.pillar,
            coachCount: 0,
            aiCount: 0,
            clipCount: 0,
            impactSum: 0,
            impactCount: 0
          });
        }
        const entry = cloudMap.get(fl.key);
        if (fl.source === 'coach') entry.coachCount += 1;
        else entry.aiCount += 1;
        if (fl.impactScore !== null) {
          entry.impactSum += fl.impactScore;
          entry.impactCount += 1;
        }
        if (!seenInClip.has(fl.key)) {
          seenInClip.add(fl.key);
          entry.clipCount += 1;
        }

        // Populate 3-level tree bucket -> pillar -> theme
        const bKey = fl.bucket;
        if (!treeMap.has(bKey)) treeMap.set(bKey, { clipIds: new Set(), pillars: new Map() });
        const bNode = treeMap.get(bKey);
        if (!seenBucketClip.has(bKey)) {
          seenBucketClip.add(bKey);
          bNode.clipIds.add(item.clip.id);
        }
        const pKey = fl.pillar || 'General';
        if (!bNode.pillars.has(pKey)) bNode.pillars.set(pKey, { clipIds: new Set(), themes: new Map() });
        const pNode = bNode.pillars.get(pKey);
        const bpKey = `${bKey}::${pKey}`;
        if (!seenPillarClip.has(bpKey)) {
          seenPillarClip.add(bpKey);
          pNode.clipIds.add(item.clip.id);
        }
        if (!pNode.themes.has(fl.key)) {
          pNode.themes.set(fl.key, {
            key: fl.key,
            label: fl.label,
            tone: bKey,
            pillar: pKey,
            coachCount: 0,
            aiCount: 0,
            clipCount: 0,
            impactSum: 0,
            impactCount: 0
          });
        }
        const tEntry = pNode.themes.get(fl.key);
        if (fl.source === 'coach') tEntry.coachCount += 1;
        else tEntry.aiCount += 1;
        if (fl.impactScore !== null) {
          tEntry.impactSum += fl.impactScore;
          tEntry.impactCount += 1;
        }
        const bptKey = `${bpKey}::${fl.key}`;
        if (!seenThemeBucketClip.has(bptKey)) {
          seenThemeBucketClip.add(bptKey);
          tEntry.clipCount += 1;
        }
      }
    }
    const cloudItems = Array.from(cloudMap.values())
      .sort((a, b) => (b.clipCount - a.clipCount) || a.label.localeCompare(b.label));

    if (filters.selectedFlagKey && !cloudMap.has(filters.selectedFlagKey)) {
      filters.selectedFlagKey = '';
    }

    // Filter clips
    const matching = enriched.filter(({ clip, flags, hay }) => {
      if (filters.shotFilter !== 'all' && clip.clipType !== filters.shotFilter) return false;
      if (filters.dateFilter !== 'all' && clip.dateKey !== filters.dateFilter) return false;
      if (filters.onlyFlagged && !flags.length) return false;
      if (filters.onlyRated && clip.rating === null) return false;
      if (filters.onlyNotes && !(clip.commentCount > 0)) return false;
      if (filters.selectedFlagKey) {
        const hit = flags.some((fl) => (
          fl.key === filters.selectedFlagKey
          && (filters.sourceFilter === 'all' || fl.source === filters.sourceFilter)
          && (filters.toneFilter === 'all' || fl.bucket === filters.toneFilter)
        ));
        if (!hit) return false;
      } else if (filters.sourceFilter !== 'all' || filters.toneFilter !== 'all') {
        const hit = flags.some((fl) => (
          (filters.sourceFilter === 'all' || fl.source === filters.sourceFilter)
          && (filters.toneFilter === 'all' || fl.bucket === filters.toneFilter)
        ));
        if (!hit) return false;
      }
      if (qTokens.length && !qTokens.every((t) => hay.includes(t))) return false;
      return true;
    });

    // Sort clips
    matching.sort((a, b) => {
      const ta = new Date(a.clip.savedAt || 0).getTime();
      const tb = new Date(b.clip.savedAt || 0).getTime();
      if (filters.sortBy === 'oldest') return ta - tb;
      if (filters.sortBy === 'highest') return (b.clip.rating ?? -1) - (a.clip.rating ?? -1);
      if (filters.sortBy === 'lowest') return (a.clip.rating ?? 99) - (b.clip.rating ?? 99);
      if (filters.sortBy === 'flagged') return b.flags.length - a.flags.length || tb - ta;
      return tb - ta;
    });

    // === 1. Unified Filter Bar (all filters in one place, consistent counts) ===
    const bar = document.createElement('div');
    bar.className = 'explorer-bar';

    const dateScopedAll = filters.dateFilter !== 'all'
      ? rawClips.filter((c) => c.dateKey === filters.dateFilter)
      : rawClips;
    const batCount = dateScopedAll.filter((c) => c.role === 'batting').length;
    const bowlCount = dateScopedAll.filter((c) => c.role === 'bowling').length;
    const otherCount = Math.max(0, dateScopedAll.length - batCount - bowlCount);
    const scopeTotal = st.discipline === 'batting'
      ? batCount
      : (st.discipline === 'bowling' ? bowlCount : dateScopedAll.length);

    const barTop = document.createElement('div');
    barTop.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const h = document.createElement('strong');
    h.textContent = `Clip Explorer — ${st.selectedPlayer || 'Player'}`;
    const cntPill = document.createElement('span');
    cntPill.className = 'pill pill-accent';
    cntPill.textContent = `${matching.length} of ${scopeTotal} clips`;
    titleWrap.append(h, cntPill);
    barTop.appendChild(titleWrap);

    if (hasActiveFilter()) {
      const rstBtn = document.createElement('button');
      rstBtn.type = 'button';
      rstBtn.className = 'link-btn';
      rstBtn.textContent = 'Reset filters';
      rstBtn.addEventListener('click', resetFilters);
      barTop.appendChild(rstBtn);
    }

    // Row 1: Search, Discipline, Session Date, Shot/Type, Sort
    const controls = document.createElement('div');
    controls.className = 'explorer-controls';

    const searchIn = document.createElement('input');
    searchIn.type = 'search';
    searchIn.className = 'ctrl-input explorer-search';
    searchIn.placeholder = 'Search themes, flags, shots, footwork, notes...';
    searchIn.value = filters.search;
    searchIn.addEventListener('input', () => {
      const pos = searchIn.selectionStart;
      filters.search = searchIn.value;
      render();
      const nextIn = container.querySelector('.explorer-search');
      if (nextIn) {
        nextIn.focus();
        try { nextIn.setSelectionRange(pos, pos); } catch {}
      }
    });

    const discSeg = document.createElement('div');
    discSeg.className = 'segmented';
    discSeg.setAttribute('role', 'group');
    discSeg.setAttribute('aria-label', 'Filter discipline');
    const discOpts = [
      ['all', `All (${dateScopedAll.length})`],
      ['batting', `Batting (${batCount})`],
      ['bowling', `Bowling (${bowlCount})`]
    ];
    for (const [val, lbl] of discOpts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${st.discipline === val ? ' active' : ''}`;
      b.textContent = lbl;
      if (val === 'all' && otherCount > 0) {
        b.title = `Includes ${otherCount} other clip${otherCount === 1 ? '' : 's'} (e.g. fielding/LBW)`;
      }
      b.setAttribute('aria-pressed', String(st.discipline === val));
      b.addEventListener('click', () => {
        if (typeof onSelectDiscipline === 'function') {
          onSelectDiscipline(val);
        } else {
          st.discipline = val;
          render();
        }
      });
      discSeg.appendChild(b);
    }

    const dateSel = document.createElement('select');
    dateSel.className = 'ctrl-select';
    dateSel.setAttribute('aria-label', 'Filter by session date');
    const allDate = document.createElement('option');
    allDate.value = 'all';
    allDate.textContent = `All Sessions (${discClips.length})`;
    dateSel.appendChild(allDate);
    for (const dk of dateOptions) {
      const dkCount = discClips.filter((c) => c.dateKey === dk).length;
      const o = document.createElement('option');
      o.value = dk;
      o.textContent = `${dk} (${dkCount})`;
      if (filters.dateFilter === dk) o.selected = true;
      dateSel.appendChild(o);
    }
    dateSel.addEventListener('change', () => {
      filters.dateFilter = dateSel.value;
      render();
    });

    const shotSel = document.createElement('select');
    shotSel.className = 'ctrl-select';
    shotSel.setAttribute('aria-label', 'Filter by shot or clip type');
    const allShot = document.createElement('option');
    allShot.value = 'all';
    allShot.textContent = 'All Shots / Types';
    shotSel.appendChild(allShot);
    for (const s of shotOptions) {
      const o = document.createElement('option');
      o.value = s;
      o.textContent = s;
      if (filters.shotFilter === s) o.selected = true;
      shotSel.appendChild(o);
    }
    shotSel.addEventListener('change', () => {
      filters.shotFilter = shotSel.value;
      render();
    });

    const sortSel = document.createElement('select');
    sortSel.className = 'ctrl-select';
    sortSel.setAttribute('aria-label', 'Sort clips');
    for (const [val, lbl] of [
      ['newest', 'Sort: Newest'],
      ['oldest', 'Sort: Oldest'],
      ['highest', 'Sort: Highest Rated'],
      ['lowest', 'Sort: Lowest Rated'],
      ['flagged', 'Sort: Most Flagged']
    ]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (filters.sortBy === val) o.selected = true;
      sortSel.appendChild(o);
    }
    sortSel.addEventListener('change', () => {
      filters.sortBy = sortSel.value;
      render();
    });

    controls.append(searchIn, discSeg, dateSel, shotSel, sortSel);

    // Row 2: Severity, Source, Theme / Flag dropdown, and quick toggles
    const controlsRow2 = document.createElement('div');
    controlsRow2.className = 'explorer-controls explorer-controls-sub';

    const toneSeg = document.createElement('div');
    toneSeg.className = 'segmented';
    toneSeg.setAttribute('role', 'group');
    toneSeg.setAttribute('aria-label', 'Filter severity');
    for (const [val, lbl] of [['all', 'All'], ['positive', 'Strengths'], ['issue', 'Weaknesses'], ['risk', 'Risks']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${filters.toneFilter === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.setAttribute('aria-pressed', String(filters.toneFilter === val));
      b.addEventListener('click', () => {
        filters.toneFilter = val;
        render();
      });
      toneSeg.appendChild(b);
    }

    const srcSeg = document.createElement('div');
    srcSeg.className = 'segmented';
    srcSeg.setAttribute('role', 'group');
    srcSeg.setAttribute('aria-label', 'Filter theme source');
    for (const [val, lbl] of [['all', 'All'], ['coach', 'Coach'], ['ai', 'AI']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${filters.sourceFilter === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.setAttribute('aria-pressed', String(filters.sourceFilter === val));
      b.addEventListener('click', () => {
        filters.sourceFilter = val;
        render();
      });
      srcSeg.appendChild(b);
    }

    // Grouped Theme / Flag dropdown
    const themeSel = document.createElement('select');
    themeSel.className = 'ctrl-select explorer-theme-select';
    themeSel.setAttribute('aria-label', 'Filter by theme or coach flag');
    const allThemeOpt = document.createElement('option');
    allThemeOpt.value = '';
    allThemeOpt.textContent = `All Themes / Flags (${cloudItems.length})`;
    themeSel.appendChild(allThemeOpt);
    const bucketDefs = [
      ['risk', 'Risks'],
      ['issue', 'Weaknesses'],
      ['positive', 'Strengths']
    ];
    const discPrefix = (role) => (st.disciplineFilter === 'all'
      ? `${role === 'bowling' ? 'Bowling' : 'Batting'} · `
      : '');

    for (const [bKey, bLabel] of bucketDefs) {
      const bucketItems = cloudItems.filter((it) => it.tone === bKey);
      if (!bucketItems.length) continue;
      const og = document.createElement('optgroup');
      og.label = `${bLabel} (${bucketItems.length})`;
      for (const it of bucketItems) {
        const o = document.createElement('option');
        o.value = it.key;
        const impTxt = it.impactCount > 0 ? ` · Imp ${(it.impactSum / it.impactCount).toFixed(1)}` : '';
        o.textContent = `${discPrefix(it.role)}${it.label} (${it.clipCount}${impTxt})`;
        if (filters.selectedFlagKey === it.key) o.selected = true;
        og.appendChild(o);
      }
      themeSel.appendChild(og);
    }
    themeSel.addEventListener('change', () => {
      filters.selectedFlagKey = themeSel.value;
      render();
    });

    const toggleFlagged = document.createElement('button');
    toggleFlagged.type = 'button';
    toggleFlagged.className = `btn${filters.onlyFlagged ? ' btn-primary' : ''}`;
    toggleFlagged.textContent = 'Flagged';
    toggleFlagged.addEventListener('click', () => {
      filters.onlyFlagged = !filters.onlyFlagged;
      render();
    });

    const toggleRated = document.createElement('button');
    toggleRated.type = 'button';
    toggleRated.className = `btn${filters.onlyRated ? ' btn-primary' : ''}`;
    toggleRated.textContent = 'Rated';
    toggleRated.addEventListener('click', () => {
      filters.onlyRated = !filters.onlyRated;
      render();
    });

    const toggleNotes = document.createElement('button');
    toggleNotes.type = 'button';
    toggleNotes.className = `btn${filters.onlyNotes ? ' btn-primary' : ''}`;
    toggleNotes.textContent = 'Has Notes';
    toggleNotes.addEventListener('click', () => {
      filters.onlyNotes = !filters.onlyNotes;
      render();
    });

    controlsRow2.append(toneSeg, srcSeg, themeSel, toggleFlagged, toggleRated, toggleNotes);

    if (typeof onBulkUpdateClipDates === 'function' && matching.length > 0) {
      const fixDatesBtn = document.createElement('button');
      fixDatesBtn.type = 'button';
      fixDatesBtn.className = `btn${batchDateOpen ? ' btn-primary' : ''}`;
      fixDatesBtn.textContent = batchDateOpen ? 'Close Fix Dates' : 'Fix Dates';
      fixDatesBtn.title = 'Bulk-correct the recorded date on all currently filtered clips';
      fixDatesBtn.addEventListener('click', () => {
        batchDateOpen = !batchDateOpen;
        if (batchDateOpen && !batchDateValue) {
          batchDateValue = (filters.dateFilter !== 'all' && /^\d{4}-\d{2}-\d{2}$/.test(filters.dateFilter))
            ? filters.dateFilter
            : (matching[0]?.clip?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(matching[0].clip.dateKey)
                ? matching[0].clip.dateKey
                : getLocalTodayDateKey());
        }
        render();
      });
      controlsRow2.appendChild(fixDatesBtn);
    }

    bar.append(barTop, controls, controlsRow2);

    if (batchDateOpen && typeof onBulkUpdateClipDates === 'function' && matching.length > 0) {
      const bdRow = document.createElement('div');
      bdRow.className = 'explorer-controls explorer-controls-sub';
      bdRow.style.cssText = 'padding:8px 10px; border-radius:8px; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.35);';

      const bdLbl = document.createElement('span');
      bdLbl.className = 'section-label';
      bdLbl.textContent = `Set Recorded Date for ${matching.length} Shown Clip${matching.length === 1 ? '' : 's'}`;

      const bdInput = document.createElement('input');
      bdInput.type = 'date';
      bdInput.className = 'ctrl-input';
      bdInput.style.maxWidth = '170px';
      bdInput.value = batchDateValue || getLocalTodayDateKey();
      bdInput.disabled = batchDateBusy;
      bdInput.addEventListener('input', () => {
        batchDateValue = bdInput.value;
      });

      const fileIn = document.createElement('input');
      fileIn.type = 'file';
      fileIn.accept = 'video/*,.mov,.mp4,.m4v';
      fileIn.style.display = 'none';
      fileIn.addEventListener('change', async () => {
        const f = fileIn.files?.[0];
        fileIn.value = '';
        if (!f) return;
        const info = await extractRecordedDateFromVideoFile(f);
        if (info?.dateKey) {
          batchDateValue = info.dateKey;
          bdInput.value = info.dateKey;
          onToast?.(info.source === 'video'
            ? `Read recorded date ${info.dateKey} from video metadata`
            : `Inferred date ${info.dateKey} (${info.source})`);
        }
      });

      const readVidBtn = document.createElement('button');
      readVidBtn.type = 'button';
      readVidBtn.className = 'btn';
      readVidBtn.textContent = 'Read from Video';
      readVidBtn.title = 'Pick the original iPhone .mov/.mp4 video to auto-fill its recorded date';
      readVidBtn.disabled = batchDateBusy;
      readVidBtn.addEventListener('click', () => fileIn.click());

      const applyBdBtn = document.createElement('button');
      applyBdBtn.type = 'button';
      applyBdBtn.className = 'btn btn-primary';
      applyBdBtn.textContent = batchDateBusy
        ? 'Updating...'
        : `Update ${matching.length} Clip${matching.length === 1 ? '' : 's'}`;
      applyBdBtn.disabled = batchDateBusy;
      applyBdBtn.addEventListener('click', async () => {
        const targetDate = String(bdInput.value || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
          onToast?.('Pick a valid recorded date first.');
          return;
        }
        batchDateBusy = true;
        render();
        try {
          await onBulkUpdateClipDates(matching.map((m) => m.clip), targetDate);
          if (filters.dateFilter !== 'all') filters.dateFilter = targetDate;
          batchDateOpen = false;
        } finally {
          batchDateBusy = false;
          render();
        }
      });

      bdRow.append(bdLbl, bdInput, readVidBtn, fileIn, applyBdBtn);
      bar.appendChild(bdRow);
    }

    // Compact single-row Top 5 recurring themes
    if (cloudItems.length) {
      const topRow = document.createElement('div');
      topRow.className = 'explorer-top-themes';
      const topLbl = document.createElement('span');
      topLbl.className = 'section-label';
      topLbl.textContent = 'Top Themes';
      topRow.appendChild(topLbl);

      const top5 = cloudItems.slice(0, 5);
      const selectedInTop5 = top5.some((it) => it.key === filters.selectedFlagKey);
      const pillItems = [...top5];
      if (filters.selectedFlagKey && !selectedInTop5) {
        const selItem = cloudItems.find((it) => it.key === filters.selectedFlagKey);
        if (selItem) pillItems.unshift(selItem);
      }

      for (const item of pillItems) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isActive = filters.selectedFlagKey === item.key;
        chip.className = `explorer-flag-chip compact ${item.tone}${isActive ? ' active' : ''}`;
        chip.textContent = `${discPrefix(item.role)}${item.label} · ${item.clipCount}`;
        const impTitle = item.impactCount > 0 ? ` · avg impact ${(item.impactSum / item.impactCount).toFixed(1)}/10` : '';
        const roleLabel = item.role === 'bowling' ? 'Bowling' : 'Batting';
        chip.title = `${roleLabel} · ${item.label} (${item.clipCount} clip${item.clipCount === 1 ? '' : 's'}${impTitle})`;
        chip.addEventListener('click', () => {
          filters.selectedFlagKey = isActive ? '' : item.key;
          render();
        });
        topRow.appendChild(chip);
      }
      bar.appendChild(topRow);
    }

    shell.appendChild(bar);

    // === 2. Rating Trend & Summary Strip ===
    const trendCard = document.createElement('div');
    trendCard.className = 'explorer-trend-card';
    const ratedChrono = matching
      .map((m) => m.clip)
      .filter((c) => c.rating !== null)
      .sort((a, b) => {
        const dkA = a.dateKey && a.dateKey !== 'unknown' ? a.dateKey : '';
        const dkB = b.dateKey && b.dateKey !== 'unknown' ? b.dateKey : '';
        if (dkA !== dkB) return dkA.localeCompare(dkB);
        const tA = new Date(a.savedAt || 0).getTime() || 0;
        const tB = new Date(b.savedAt || 0).getTime() || 0;
        if (tA !== tB) return tA - tB;
        return String(a.id || '').localeCompare(String(b.id || ''));
      });
    const flaggedClipsCount = matching.filter((m) => m.flags.length > 0).length;

    const kpiRow = document.createElement('div');
    kpiRow.className = 'explorer-kpi-row';

    const makeKpi = (label, value, sub = '', deltaCls = '') => {
      const box = document.createElement('div');
      box.className = 'explorer-kpi';
      const l = document.createElement('span');
      l.className = 'section-label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = 'explorer-kpi-val';
      v.textContent = value;
      if (sub) {
        const s = document.createElement('span');
        s.className = `explorer-kpi-sub ${deltaCls}`;
        s.textContent = sub;
        v.appendChild(s);
      }
      box.append(l, v);
      return box;
    };

    let avgStr = '—';
    let deltaStr = '';
    let deltaCls = '';
    if (ratedChrono.length) {
      const avg = ratedChrono.reduce((acc, c) => acc + Number(c.rating || 0), 0) / ratedChrono.length;
      avgStr = `${avg.toFixed(1)}/10`;
      if (ratedChrono.length >= 4) {
        const mid = Math.floor(ratedChrono.length / 2);
        const firstAvg = ratedChrono.slice(0, mid).reduce((a, c) => a + Number(c.rating || 0), 0) / mid;
        const lastAvg = ratedChrono.slice(mid).reduce((a, c) => a + Number(c.rating || 0), 0) / (ratedChrono.length - mid);
        const delta = lastAvg - firstAvg;
        deltaStr = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`;
        deltaCls = delta > 0.05 ? 'delta-pos' : (delta < -0.05 ? 'delta-neg' : 'delta-flat');
      }
    }

    const topFlag = cloudItems[0];
    kpiRow.append(
      makeKpi('Matching Clips', String(matching.length)),
      makeKpi('Avg Rating', avgStr, deltaStr, deltaCls),
      makeKpi('Flagged Clips', String(flaggedClipsCount)),
      makeKpi('Top Recurring Flag', topFlag ? `${discPrefix(topFlag.role)}${topFlag.label}` : '—', topFlag ? `(${topFlag.clipCount})` : '')
    );
    trendCard.appendChild(kpiRow);

    if (ratedChrono.length) {
      const chartWrap = document.createElement('div');
      chartWrap.className = 'explorer-chart-wrap';
      const chartLbl = document.createElement('div');
      chartLbl.className = 'section-label';
      chartLbl.style.marginBottom = '4px';
      chartLbl.textContent = 'Rating Trend (chronological · cards below follow Sort)';
      chartWrap.append(chartLbl, buildSparklineSvg(ratedChrono, onOpenClip));
      trendCard.appendChild(chartWrap);
    }
    shell.appendChild(trendCard);

    // === 4. Matching Clips Grid ===
    if (!matching.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = discClips.length
        ? 'No clips match your active filters. Try clearing a flag or search term.'
        : (st.loadingWorkspace ? 'Loading player clips...' : 'No clips loaded for this player yet.');
      shell.appendChild(emp);
    } else {
      const grid = document.createElement('div');
      grid.className = 'explorer-grid';
      for (const { clip, flags } of matching) {
        const card = document.createElement('div');
        card.className = 'explorer-clip-card';

        const thumb = document.createElement('button');
        thumb.type = 'button';
        thumb.className = 'explorer-clip-thumb';
        if (clip.thumbnail) {
          const img = document.createElement('img');
          img.src = clip.thumbnail;
          img.alt = clip.clipType || clip.role;
          img.loading = 'lazy';
          thumb.appendChild(img);
        } else {
          thumb.textContent = 'No thumbnail';
        }
        const dateBadge = document.createElement('span');
        dateBadge.className = 'clip-date-badge';
        dateBadge.textContent = clip.dateKey;
        thumb.appendChild(dateBadge);
        if (clip.rating !== null) {
          const rBadge = document.createElement('span');
          rBadge.className = 'clip-rating-badge';
          rBadge.textContent = clip.rating.toFixed(1);
          thumb.appendChild(rBadge);
        }
        const matchedFlag = filters.selectedFlagKey
          ? flags.find((fl) => fl.key === filters.selectedFlagKey) || null
          : null;
        const openClipTarget = () => {
          if (matchedFlag) {
            if (matchedFlag.source === 'coach' && matchedFlag.frameIdx !== null) {
              onOpenClip?.(clip.id, { frameIdx: matchedFlag.frameIdx });
              return;
            }
            if (matchedFlag.timestamp) {
              onOpenClip?.(clip.id, { timestamp: matchedFlag.timestamp });
              return;
            }
          }
          onOpenClip?.(clip.id, {});
        };
        thumb.addEventListener('click', openClipTarget);

        const info = document.createElement('div');
        info.className = 'explorer-clip-info';
        const top = document.createElement('div');
        top.className = 'finding-top';
        const title = document.createElement('span');
        title.className = 'drill-name';
        title.textContent = clip.clipType || (clip.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
        const rPill = document.createElement('span');
        rPill.className = `pill ${clip.role === 'bowling' ? 'pill-bowling' : 'pill-batting'}`;
        rPill.textContent = clip.role;
        top.append(title, rPill);

        const meta = document.createElement('div');
        meta.className = 'finding-meta';
        meta.textContent = [
          clip.footwork,
          clip.cameraAngle,
          clip.commentCount > 0 ? `${clip.commentCount} note${clip.commentCount === 1 ? '' : 's'}` : ''
        ].filter(Boolean).join(' · ') || 'Saved clip';

        info.append(top, meta);

        if (flags.length) {
          const flRow = document.createElement('div');
          flRow.className = 'explorer-clip-flags';
          const orderedFlags = filters.selectedFlagKey
            ? [...flags].sort((a, b) => Number(b.key === filters.selectedFlagKey) - Number(a.key === filters.selectedFlagKey))
            : flags;
          for (const fl of orderedFlags.slice(0, 6)) {
            const chip = document.createElement('button');
            chip.type = 'button';
            const isMatch = Boolean(filters.selectedFlagKey && fl.key === filters.selectedFlagKey);
            chip.className = `explorer-flag-chip compact ${fl.bucket}${isMatch ? ' active' : ''}`;
            chip.textContent = fl.source === 'coach' && fl.frameIdx !== null
              ? `${fl.label} (F${fl.frameIdx + 1})`
              : (fl.timestamp ? `${fl.label} (${fl.timestamp})` : fl.label);
            chip.title = fl.source === 'coach'
              ? 'Jump directly to this flagged frame in Studio'
              : 'Jump directly to this AI finding timestamp in Studio';
            chip.addEventListener('click', () => {
              if (fl.source === 'coach' && fl.frameIdx !== null) {
                onOpenClip?.(clip.id, { frameIdx: fl.frameIdx });
              } else {
                onOpenClip?.(clip.id, { timestamp: fl.timestamp || '' });
              }
            });
            flRow.appendChild(chip);
          }
          if (orderedFlags.length > 6) {
            const more = document.createElement('span');
            more.className = 'pill';
            more.textContent = `+${orderedFlags.length - 6}`;
            flRow.appendChild(more);
          }
          info.appendChild(flRow);
        }

        const foot = document.createElement('div');
        foot.className = 'explorer-clip-foot';
        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn btn-primary';
        openBtn.textContent = 'Open in Studio';
        openBtn.addEventListener('click', openClipTarget);
        const splitBtn = document.createElement('button');
        splitBtn.type = 'button';
        splitBtn.className = 'btn';
        splitBtn.textContent = 'Split Compare';
        splitBtn.addEventListener('click', () => onCompareSplit?.(clip.id, ''));
        foot.append(openBtn, splitBtn);

        card.append(thumb, info, foot);
        grid.appendChild(card);
      }
      shell.appendChild(grid);
    }

    container.appendChild(shell);
  }

  function setContext({ state }) {
    currentState = state;
    const pName = state?.selectedPlayer || '';
    if (pName !== lastPlayer) {
      lastPlayer = pName;
      filters.shotFilter = 'all';
      filters.dateFilter = 'all';
      filters.selectedFlagKey = '';
    }
    render();
  }

  return { setContext, render };
}
