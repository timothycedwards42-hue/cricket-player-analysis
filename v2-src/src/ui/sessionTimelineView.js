// Interactive Multi-Track Gantt Timeline, "Who's Doing What" Time Scrubber,
// and By-Coach / By-Player Extract Views for the Coach Portal Training Plan Builder.

import { TTP_CATEGORY_META, TTP_KIT_META } from '../data/teamDrillLibrary.js';
import { shortPlayerLabel } from '../data/netRotationEngine.js';
import {
  COACH_TRACK_META,
  fmtMinLabel,
  getTimelineSnapshotAtMinute,
  buildCoachExtracts,
  buildPlayerItineraries
} from '../data/sessionTimelineEngine.js';

/**
 * Renders the Gantt multi-track timeline + interactive Time Scrubber ("Who's Doing What at Minute X?").
 */
export function renderGanttAndScrubber({
  timeline,
  squadPlayers = [],
  scrubMinute = 0,
  selectedModuleId = '',
  onSelectModule,
  onScrubChange
}) {
  const wrap = document.createElement('div');
  wrap.className = 'stl-shell';

  const span = Math.max(15, timeline.totalSpanMin || 90);
  let curMin = Math.max(0, Math.min(span, Math.round(Number(scrubMinute) || 0)));

  // --- 1. Horizontal Multi-Track Gantt Chart ---
  const gantt = document.createElement('div');
  gantt.className = 'stl-gantt';

  // Ruler row
  const rulerRow = document.createElement('div');
  rulerRow.className = 'stl-track-row stl-ruler-row';
  const rLbl = document.createElement('div');
  rLbl.className = 'stl-track-label';
  rLbl.textContent = 'Timeline';
  const rLane = document.createElement('div');
  rLane.className = 'stl-track-lane stl-ruler-lane';
  const step = span <= 60 ? 10 : 15;
  for (let m = 0; m <= span; m += step) {
    const tick = document.createElement('button');
    tick.type = 'button';
    tick.className = 'stl-ruler-tick';
    tick.style.left = `${(m / span) * 100}%`;
    tick.textContent = fmtMinLabel(m);
    tick.title = `Inspect squad at ${fmtMinLabel(m)}`;
    tick.addEventListener('click', () => updateScrub(m));
    rLane.appendChild(tick);
  }
  rulerRow.append(rLbl, rLane);
  gantt.appendChild(rulerRow);

  const playheadEls = [];
  const makePlayhead = () => {
    const ph = document.createElement('div');
    ph.className = 'stl-playhead';
    ph.style.left = `${(curMin / span) * 100}%`;
    playheadEls.push(ph);
    return ph;
  };

  // Coach / Squad Tracks
  for (const trackId of timeline.tracks) {
    const tMeta = COACH_TRACK_META[trackId] || { label: trackId, color: '#38bdf8' };
    const row = document.createElement('div');
    row.className = 'stl-track-row';

    const lbl = document.createElement('div');
    lbl.className = 'stl-track-label';
    const dot = document.createElement('span');
    dot.className = 'stl-track-dot';
    dot.style.background = tMeta.color;
    lbl.append(dot, document.createTextNode(tMeta.label));

    const lane = document.createElement('div');
    lane.className = 'stl-track-lane';
    lane.addEventListener('click', (ev) => {
      if (ev.target !== lane) return;
      const rect = lane.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      updateScrub(Math.round(ratio * span));
    });

    const trackItems = timeline.items.filter((it) => it.track === trackId);
    for (const it of trackItems) {
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = `stl-bar cat-${it.category}${selectedModuleId === it.id ? ' selected' : ''}`;
      bar.style.left = `${(it.startMin / span) * 100}%`;
      bar.style.width = `${Math.max(2.5, (it.durationMin / span) * 100)}%`;
      const kitLbl = TTP_KIT_META[it.kit]?.label || '';
      const podTxt = it.pod && it.pod !== 'All' ? ` · ${it.pod}` : '';
      bar.title = `${fmtMinLabel(it.startMin)}–${fmtMinLabel(it.endMin)} (${it.durationMin}m) · ${it.title}${podTxt}${kitLbl ? ` · ${kitLbl}` : ''}`;

      const txt = document.createElement('span');
      txt.className = 'stl-bar-txt';
      txt.textContent = it.title;
      bar.appendChild(txt);
      if (it.kit === 'full_kit') {
        const kDot = document.createElement('span');
        kDot.className = 'stl-kit-flag';
        kDot.textContent = 'KIT';
        bar.appendChild(kDot);
      }

      bar.addEventListener('click', (ev) => {
        ev.stopPropagation();
        updateScrub(it.startMin);
        onSelectModule?.(it.id);
      });
      lane.appendChild(bar);
    }

    lane.appendChild(makePlayhead());
    row.append(lbl, lane);
    gantt.appendChild(row);
  }

  // Pad-Up / Gear Overlay Track (only when overlays exist)
  if (timeline.padUpOverlays.length) {
    const pRow = document.createElement('div');
    pRow.className = 'stl-track-row stl-padup-row';
    const pLbl = document.createElement('div');
    pLbl.className = 'stl-track-label';
    const pDot = document.createElement('span');
    pDot.className = 'stl-track-dot';
    pDot.style.background = '#f59e0b';
    pLbl.append(pDot, document.createTextNode('Pad-Up / Gear'));

    const pLane = document.createElement('div');
    pLane.className = 'stl-track-lane stl-padup-lane';
    for (const ov of timeline.padUpOverlays) {
      const ovDur = Math.max(2, ov.endMin - ov.startMin);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'stl-padup-bar';
      pill.style.left = `${(ov.startMin / span) * 100}%`;
      pill.style.width = `${Math.max(2.2, (ovDur / span) * 100)}%`;
      pill.title = `${fmtMinLabel(ov.startMin)}–${fmtMinLabel(ov.endMin)} · ${ov.label}`;
      pill.textContent = ov.players?.length ? ov.players.map(shortPlayerLabel).join(', ') : 'Pad Up';
      pill.addEventListener('click', () => updateScrub(Math.floor(ov.startMin)));
      pLane.appendChild(pill);
    }
    pLane.appendChild(makePlayhead());
    pRow.append(pLbl, pLane);
    gantt.appendChild(pRow);
  }

  wrap.appendChild(gantt);

  // --- 2. Interactive Time Scrubber & "Who's Doing What at Minute X?" Snapshot ---
  const scrubBox = document.createElement('div');
  scrubBox.className = 'stl-scrubber-box';

  const scrubHead = document.createElement('div');
  scrubHead.className = 'stl-scrubber-head';
  const scrubTitle = document.createElement('strong');
  scrubTitle.textContent = 'Squad Snapshot at ';
  const timePill = document.createElement('span');
  timePill.className = 'pill pill-accent';
  timePill.textContent = fmtMinLabel(curMin);
  scrubTitle.appendChild(timePill);

  const nudgeGrp = document.createElement('div');
  nudgeGrp.className = 'btn-group';
  const m5Btn = document.createElement('button');
  m5Btn.type = 'button';
  m5Btn.className = 'btn btn-sm';
  m5Btn.textContent = '-5m';
  m5Btn.addEventListener('click', () => updateScrub(Math.max(0, curMin - 5)));
  const p5Btn = document.createElement('button');
  p5Btn.type = 'button';
  p5Btn.className = 'btn btn-sm';
  p5Btn.textContent = '+5m';
  p5Btn.addEventListener('click', () => updateScrub(Math.min(span, curMin + 5)));
  nudgeGrp.append(m5Btn, p5Btn);
  scrubHead.append(scrubTitle, nudgeGrp);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(span);
  slider.step = '1';
  slider.value = String(curMin);
  slider.className = 'stl-slider';
  slider.setAttribute('aria-label', 'Inspect who is doing what at minute');
  slider.addEventListener('input', () => updateScrub(Number(slider.value) || 0));

  // Quick-jump chips for each window start
  const jumps = document.createElement('div');
  jumps.className = 'stl-jump-chips';
  const uniqueMarks = Array.from(new Set(timeline.windows.map((w) => w.startMin))).sort((a, b) => a - b);
  for (const mk of uniqueMarks) {
    const jb = document.createElement('button');
    jb.type = 'button';
    jb.className = 'pill pill-clickable';
    jb.textContent = fmtMinLabel(mk);
    jb.title = `Jump snapshot to ${fmtMinLabel(mk)}`;
    jb.addEventListener('click', () => updateScrub(mk));
    jumps.appendChild(jb);
  }

  const snapBody = document.createElement('div');
  snapBody.className = 'stl-snapshot-body';

  function renderSnapshot() {
    timePill.textContent = fmtMinLabel(curMin);
    slider.value = String(curMin);
    const pct = `${(curMin / span) * 100}%`;
    for (const ph of playheadEls) ph.style.left = pct;

    const snap = getTimelineSnapshotAtMinute(timeline, curMin, squadPlayers);
    snapBody.innerHTML = '';

    if (!snap.activeModules.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.textContent = `No drill scheduled at ${snap.timeLabel}. Drag the slider or click a timeline bar to inspect.`;
      snapBody.appendChild(emp);
      return;
    }

    const cards = document.createElement('div');
    cards.className = 'stl-snap-grid';
    for (const am of snap.activeModules) {
      const sc = document.createElement('div');
      sc.className = `stl-snap-card cat-${am.item.category}`;
      const st = document.createElement('div');
      st.className = 'stl-snap-card-top';
      const tBadge = document.createElement('span');
      tBadge.className = 'pill';
      tBadge.style.borderColor = COACH_TRACK_META[am.item.track]?.color || '#38bdf8';
      tBadge.textContent = am.trackLabel;
      const ttl = document.createElement('strong');
      ttl.textContent = am.item.title;
      st.append(tBadge, ttl);
      sc.appendChild(st);

      if (am.source === 'rotation') {
        const rLine = document.createElement('div');
        rLine.className = 'kpi-sub';
        rLine.textContent = `Round ${am.roundNum} of ${am.totalRounds}`;
        const batLine = document.createElement('div');
        batLine.className = 'stl-snap-line stl-bat';
        batLine.textContent = `Batting: ${am.battingText}`;
        const bowlLine = document.createElement('div');
        bowlLine.className = 'stl-snap-line';
        const isPairsMode = am.item?.mod?.rotationPlan?.mode === 'pairs';
        bowlLine.textContent = `${isPairsMode ? 'Bowl / Field' : 'Bowling'}: ${am.bowlingText || '—'}`;
        sc.append(rLine, batLine, bowlLine);
      } else {
        const podLine = document.createElement('div');
        podLine.className = 'stl-snap-line';
        const pList = am.assignedAll.length ? am.assignedAll.map(shortPlayerLabel).join(', ') : 'All attending players';
        podLine.textContent = `${am.podActiveLabel}: ${pList}`;
        sc.appendChild(podLine);
      }
      cards.appendChild(sc);
    }
    snapBody.appendChild(cards);

    if (snap.paddingUpNow.length || snap.activeOverlays.length) {
      const pBanner = document.createElement('div');
      pBanner.className = 'kit-stagger-callout';
      const who = snap.paddingUpNow.length
        ? snap.paddingUpNow.map(shortPlayerLabel).join(', ')
        : snap.activeOverlays.map((o) => o.label).join(' · ');
      pBanner.textContent = `Padding Up Now (${snap.timeLabel}): ${who}`;
      snapBody.appendChild(pBanner);
    }
    if (snap.strippingPadsNow.length) {
      const sLine = document.createElement('div');
      sLine.className = 'kpi-sub';
      sLine.textContent = `Stripping Pads: ${snap.strippingPadsNow.map(shortPlayerLabel).join(', ')}`;
      snapBody.appendChild(sLine);
    }
    if (snap.doubleBooked.length) {
      const warn = document.createElement('div');
      warn.className = 'rot-warn-box';
      warn.textContent = `Double-booked at ${snap.timeLabel}: ${snap.doubleBooked.map(shortPlayerLabel).join(', ')} — check Pod assignments on parallel tracks.`;
      snapBody.appendChild(warn);
    }
    if (snap.unassigned.length) {
      const warn = document.createElement('div');
      warn.className = 'rot-warn-box';
      warn.textContent = `Unassigned / Idle at ${snap.timeLabel}: ${snap.unassigned.map(shortPlayerLabel).join(', ')}`;
      snapBody.appendChild(warn);
    }
  }

  function updateScrub(nextMin) {
    curMin = Math.max(0, Math.min(span, Math.round(Number(nextMin) || 0)));
    onScrubChange?.(curMin);
    renderSnapshot();
  }

  scrubBox.append(scrubHead, slider, jumps, snapBody);
  wrap.appendChild(scrubBox);
  renderSnapshot();
  return wrap;
}

/**
 * Renders the "By Coach" extract view with one-click per-coach run-sheet copy.
 */
export function renderByCoachView({ timeline, session, teamName, onToast }) {
  const wrap = document.createElement('div');
  wrap.className = 'stl-extract-grid';
  const extracts = buildCoachExtracts(timeline, session, teamName);

  for (const ex of extracts) {
    const card = document.createElement('div');
    card.className = 'stl-coach-card';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const left = document.createElement('div');
    left.style.cssText = 'display:flex; align-items:center; gap:8px;';
    const dot = document.createElement('span');
    dot.className = 'stl-track-dot';
    dot.style.background = ex.color;
    const ttl = document.createElement('strong');
    ttl.textContent = `${ex.label} Run-Sheet`;
    const meta = document.createElement('span');
    meta.className = 'pill';
    meta.textContent = `${ex.blocks.length} block${ex.blocks.length === 1 ? '' : 's'} · ${ex.totalMin}m`;
    left.append(dot, ttl, meta);

    const cpBtn = document.createElement('button');
    cpBtn.type = 'button';
    cpBtn.className = 'btn btn-sm';
    cpBtn.textContent = `Copy ${ex.label} Sheet`;
    cpBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(ex.textRunSheet);
        onToast?.(`Copied ${ex.label} run-sheet to clipboard`);
      } catch {
        onToast?.('Could not copy run-sheet');
      }
    });
    head.append(left, cpBtn);
    card.appendChild(head);

    if (!ex.blocks.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.textContent = `No blocks assigned to ${ex.label} yet — assign a drill to ${ex.label} in Timeline & Outline.`;
      card.appendChild(emp);
    } else {
      const list = document.createElement('div');
      list.className = 'stl-coach-list';
      for (const b of ex.blocks) {
        const row = document.createElement('div');
        row.className = `stl-coach-row cat-${b.category}`;
        const rTop = document.createElement('div');
        rTop.className = 'stl-coach-row-top';
        const tm = document.createElement('span');
        tm.className = 'coaching-module-time';
        tm.textContent = `${fmtMinLabel(b.startMin)}–${fmtMinLabel(b.endMin)} · ${b.durationMin}m`;
        const scopeP = document.createElement('span');
        scopeP.className = 'pill';
        scopeP.textContent = b.track === 'all' ? 'Whole Squad' : b.pod;
        const nm = document.createElement('strong');
        nm.textContent = b.title;
        rTop.append(tm, scopeP, nm);
        row.appendChild(rTop);
        if (b.mod?.equipment) {
          const eq = document.createElement('div');
          eq.className = 'finding-meta';
          eq.textContent = `Gear: ${b.mod.equipment}`;
          row.appendChild(eq);
        }
        if (b.mod?.cues) {
          const cu = document.createElement('div');
          cu.className = 'kpi-sub';
          cu.textContent = `Cues: ${b.mod.cues}`;
          row.appendChild(cu);
        }
        list.appendChild(row);
      }
      card.appendChild(list);
    }

    wrap.appendChild(card);
  }
  return wrap;
}

/**
 * Renders the "By Player" itinerary table showing every attending kid's entire night.
 */
export function renderByPlayerView({ timeline, squadPlayers = [] }) {
  const wrap = document.createElement('div');
  wrap.className = 'rot-table-wrap';
  const rows = buildPlayerItineraries(timeline, squadPlayers);

  if (!rows.length) {
    const emp = document.createElement('div');
    emp.className = 'empty-box';
    emp.textContent = 'No squad players linked to this team yet — add players in the Team panel or Session Batting Scheduler.';
    wrap.appendChild(emp);
    return wrap;
  }

  const tbl = document.createElement('table');
  tbl.className = 'rot-table';
  tbl.innerHTML = '<thead><tr><th>Player</th><th>Pod</th><th>Bat Time</th><th>Session Timeline Itinerary</th></tr></thead>';
  const tb = document.createElement('tbody');

  for (const r of rows) {
    const tr = document.createElement('tr');
    const tdN = document.createElement('td');
    tdN.innerHTML = `<strong>${r.shortName}</strong>`;
    const tdP = document.createElement('td');
    tdP.textContent = r.pod;
    const tdB = document.createElement('td');
    tdB.className = r.totalBatMin > 0 ? 'rot-bat-cell' : 'rot-strip-cell';
    tdB.textContent = r.totalBatMin > 0 ? `${r.totalBatMin}m` : '—';
    const tdSlots = document.createElement('td');
    const slotWrap = document.createElement('div');
    slotWrap.className = 'stl-player-slots';
    for (const s of r.slots) {
      const p = document.createElement('span');
      p.className = `stl-slot-pill kind-${s.kind}`;
      p.textContent = `${s.timeLabel} · ${s.activity}${s.station && s.station !== 'All' ? ` (${s.station})` : ''}`;
      slotWrap.appendChild(p);
    }
    tdSlots.appendChild(slotWrap);
    tr.append(tdN, tdP, tdB, tdSlots);
    tb.appendChild(tr);
  }
  tbl.appendChild(tb);
  wrap.appendChild(tbl);
  return wrap;
}
