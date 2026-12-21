function formatDismissalLabel(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (!k) return '';
  const map = {
    caught_field: 'Caught',
    caught_behind: 'Caught Behind',
    caught_and_bowled: 'C & B',
    caught: 'Caught',
    bowled: 'Bowled',
    lbw: 'LBW',
    stumped: 'Stumped',
    run_out: 'Run Out',
    hit_wicket: 'Hit Wicket',
    not_out: 'Not Out',
    retired_not_out: 'Retired NO'
  };
  return map[k] || k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatOvers(balls) {
  const b = Math.max(0, Number(balls || 0));
  const full = Math.floor(b / 6);
  const rem = b % 6;
  return rem === 0 ? `${full}` : `${full}.${rem}`;
}

function parseBallsFromRow(m) {
  const bb = Number(m.balls_bowled);
  if (Number.isFinite(bb) && bb > 0) return bb;
  const ov = String(m.overs || '').trim();
  if (!ov) return 0;
  const parts = ov.split('.');
  const full = parseInt(parts[0], 10) || 0;
  const rem = parseInt(parts[1], 10) || 0;
  return full * 6 + rem;
}

function formatBattingLine(m) {
  if (!m.batted) return '';
  const runs = Number(m.runs || 0);
  const balls = Number(m.balls || 0);
  const star = m.not_out ? '*' : '';
  return `${runs}${star} (${balls})`;
}

function formatBowlingLine(m) {
  if (!m.bowled) return '';
  const wk = Number(m.wickets || 0);
  const rc = Number(m.runs_conceded || 0);
  const ov = m.overs !== null && m.overs !== undefined && m.overs !== '' ? m.overs : '';
  return ov !== '' ? `${wk}/${rc} (${ov})` : `${wk}/${rc}`;
}

function computeMatchSummary(rows) {
  let innings = 0;
  let notOuts = 0;
  let runs = 0;
  let balls = 0;
  let hsRuns = -1;
  let hsNotOut = false;
  const dismissals = {};

  let bowledInnings = 0;
  let wickets = 0;
  let runsConceded = 0;
  let ballsBowled = 0;
  let bestWickets = -1;
  let bestRuns = 9999;

  for (const m of rows) {
    if (m.batted) {
      innings += 1;
      const r = Number(m.runs || 0);
      const b = Number(m.balls || 0);
      runs += r;
      balls += b;
      const isNo = Boolean(m.not_out);
      if (isNo) notOuts += 1;
      if (r > hsRuns || (r === hsRuns && isNo && !hsNotOut)) {
        hsRuns = r;
        hsNotOut = isNo;
      }
      const dLabel = isNo ? 'Not Out' : (formatDismissalLabel(m.dismissal_type) || 'Out');
      dismissals[dLabel] = (dismissals[dLabel] || 0) + 1;
    }
    if (m.bowled) {
      bowledInnings += 1;
      const w = Number(m.wickets || 0);
      const rc = Number(m.runs_conceded || 0);
      wickets += w;
      runsConceded += rc;
      ballsBowled += parseBallsFromRow(m);
      if (w > bestWickets || (w === bestWickets && rc < bestRuns)) {
        bestWickets = w;
        bestRuns = rc;
      }
    }
  }

  const outs = Math.max(0, innings - notOuts);
  return {
    matches: rows.length,
    bat: {
      innings,
      notOuts,
      outs,
      runs,
      balls,
      avg: outs > 0 ? runs / outs : null,
      sr: balls > 0 ? (runs * 100) / balls : null,
      hs: hsRuns >= 0 ? `${hsRuns}${hsNotOut ? '*' : ''}` : '—',
      dismissals
    },
    bowl: {
      innings: bowledInnings,
      wickets,
      runsConceded,
      ballsBowled,
      overs: formatOvers(ballsBowled),
      avg: wickets > 0 ? runsConceded / wickets : null,
      econ: ballsBowled > 0 ? (runsConceded * 6) / ballsBowled : null,
      best: bestWickets >= 0 ? `${bestWickets}/${bestRuns}` : '—'
    }
  };
}

function extractTopFocusCues(clips, maxCount = 20) {
  const seen = new Set();
  const out = [];
  for (const clip of clips) {
    if (!clip.hasAnalysis || !clip.report) continue;
    const findings = Array.isArray(clip.report.rankedFindings) ? clip.report.rankedFindings : [];
    for (const f of findings) {
      const cat = String(f.category || '').toLowerCase();
      if (cat === 'strength') continue;
      const key = String(f.themeKey || f.title || '').trim();
      if (!key || seen.has(key.toLowerCase())) continue;
      seen.add(key.toLowerCase());
      out.push({
        title: key,
        category: cat || 'weakness',
        summary: String(f.summary || ''),
        clipId: clip.id,
        clipLabel: clip.clipType || clip.dateKey,
        timestamp: f.timestamp || ''
      });
      if (out.length >= maxCount) return out;
    }
  }
  if (out.length < maxCount) {
    for (const clip of clips) {
      if (!clip.hasAnalysis || !clip.report) continue;
      const cues = Array.isArray(clip.report.quickCues) ? clip.report.quickCues : [];
      for (const q of cues) {
        const key = String(q.cue || q.title || '').trim();
        if (!key || seen.has(key.toLowerCase())) continue;
        seen.add(key.toLowerCase());
        out.push({
          title: key,
          category: 'weakness',
          summary: String(q.why || ''),
          clipId: clip.id,
          clipLabel: clip.clipType || clip.dateKey,
          timestamp: ''
        });
        if (out.length >= maxCount) return out;
      }
    }
  }
  return out;
}

export function renderCoachBrief(container, state, handlers) {
  container.innerHTML = '';
  const section = document.createElement('section');
  section.className = 'brief-section';

  // Header with Collapse/Show Brief toggle
  const header = document.createElement('div');
  header.className = 'brief-header';
  const titleWrap = document.createElement('div');
  titleWrap.style.cssText = 'display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;';
  const title = document.createElement('h1');
  title.className = 'brief-title';
  title.textContent = state.selectedPlayer
    ? `${state.selectedPlayer} — 60-Second Brief`
    : '60-Second Coach Brief';
  const meta = document.createElement('span');
  meta.className = 'brief-meta';
  const prof = state.workspace?.profile;
  const profParts = [];
  if (prof?.level) profParts.push(prof.level);
  if (prof?.battingHand) profParts.push(`${prof.battingHand} Bat`);
  if (prof?.bowlingStyle) profParts.push(prof.bowlingStyle);
  if (state.selectedDate !== 'all') profParts.push(`Session ${state.selectedDate}`);
  meta.textContent = profParts.join(' · ') || 'High-altitude snapshot from live Supabase data';
  titleWrap.append(title, meta);

  const toggleBriefBtn = document.createElement('button');
  toggleBriefBtn.type = 'button';
  toggleBriefBtn.className = 'btn';
  toggleBriefBtn.textContent = state.briefCollapsed ? 'Show Brief' : 'Collapse Brief';
  toggleBriefBtn.addEventListener('click', () => handlers.onToggleBrief());

  header.append(titleWrap, toggleBriefBtn);
  section.appendChild(header);

  if (!state.briefCollapsed) {
    const grid = document.createElement('div');
    grid.className = 'kpi-grid';

    // === Card 1: Match Stats (Season Totals & Averages) ===
    const allMatches = state.matchStats?.matches || [];
    const seasons = Array.from(new Set(allMatches.map((m) => m.season).filter(Boolean)))
      .sort((a, b) => String(b).localeCompare(String(a)));
    const activeSeason = state.statsSeason === 'all'
      ? 'all'
      : (seasons.includes(state.statsSeason) ? state.statsSeason : (seasons[0] || 'all'));
    const seasonRows = activeSeason === 'all'
      ? allMatches
      : allMatches.filter((m) => m.season === activeSeason);

    const c1 = document.createElement('div');
    c1.className = 'kpi-card';
    const c1Head = document.createElement('div');
    c1Head.className = 'card-head-row';
    const c1Lbl = document.createElement('span');
    c1Lbl.className = 'section-label';
    c1Lbl.textContent = 'Match Stats';
    c1Head.appendChild(c1Lbl);

    if (seasons.length > 0) {
      const seasonSel = document.createElement('select');
      seasonSel.className = 'mini-select';
      seasonSel.setAttribute('aria-label', 'Match stats season');
      for (const s of seasons) {
        const o = document.createElement('option');
        o.value = s;
        o.textContent = s;
        if (s === activeSeason) o.selected = true;
        seasonSel.appendChild(o);
      }
      if (seasons.length > 1) {
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'All Seasons';
        if (activeSeason === 'all') allOpt.selected = true;
        seasonSel.appendChild(allOpt);
      }
      seasonSel.addEventListener('change', () => handlers.onSelectStatsSeason(seasonSel.value));
      c1Head.appendChild(seasonSel);
    }
    c1.appendChild(c1Head);

    let seasonSummary = null;
    if (!allMatches.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = state.loadingMatches
        ? 'Loading PlayCricket stats...'
        : (state.matchStats?.error ? `Stats unavailable: ${state.matchStats.error}` : 'No PlayCricket matches linked yet.');
      c1.appendChild(empty);
    } else {
      seasonSummary = computeMatchSummary(seasonRows);
      const batLine = document.createElement('div');
      batLine.className = 'stat-line';
      const batAvgStr = seasonSummary.bat.avg !== null ? seasonSummary.bat.avg.toFixed(1) : '—';
      const batSrStr = seasonSummary.bat.sr !== null ? seasonSummary.bat.sr.toFixed(0) : '—';
      batLine.innerHTML = `<span class="stat-tag bat">BAT</span> <strong>${seasonSummary.bat.runs}</strong> runs · Avg <strong>${batAvgStr}</strong> · SR <strong>${batSrStr}</strong> · HS <strong>${seasonSummary.bat.hs}</strong>`;

      const bowlLine = document.createElement('div');
      bowlLine.className = 'stat-line';
      const bowlAvgStr = seasonSummary.bowl.avg !== null ? seasonSummary.bowl.avg.toFixed(1) : '—';
      const bowlEconStr = seasonSummary.bowl.econ !== null ? seasonSummary.bowl.econ.toFixed(2) : '—';
      bowlLine.innerHTML = `<span class="stat-tag bowl">BOWL</span> <strong>${seasonSummary.bowl.wickets}</strong> wkts · Avg <strong>${bowlAvgStr}</strong> · Econ <strong>${bowlEconStr}</strong> · Best <strong>${seasonSummary.bowl.best}</strong>`;

      const last = seasonRows[0];
      const lastSub = document.createElement('div');
      lastSub.className = 'kpi-sub';
      if (last) {
        const lastBat = formatBattingLine(last);
        const lastBowl = formatBowlingLine(last);
        const dism = last.batted && !last.not_out && last.dismissal_type
          ? ` (${formatDismissalLabel(last.dismissal_type)})`
          : '';
        lastSub.textContent = `Last: vs ${last.opponent || 'Match'} · ${[lastBat ? lastBat + dism : '', lastBowl].filter(Boolean).join(' · ')}`;
      }

      const expandMatchesBtn = document.createElement('button');
      expandMatchesBtn.type = 'button';
      expandMatchesBtn.className = 'link-btn';
      expandMatchesBtn.textContent = state.expandMatches
        ? 'Hide splits & match log'
        : `Show splits & match log (${seasonRows.length})`;
      expandMatchesBtn.addEventListener('click', () => handlers.onToggleMatches());

      c1.append(batLine, bowlLine, lastSub, expandMatchesBtn);
    }
    grid.appendChild(c1);

    // === Card 2: This Week's Focus ===
    const c2 = document.createElement('div');
    c2.className = 'kpi-card';
    const c2Head = document.createElement('div');
    c2Head.className = 'card-head-row';
    const c2Lbl = document.createElement('span');
    c2Lbl.className = 'section-label';
    c2Lbl.textContent = "This Week's Focus";
    c2Head.appendChild(c2Lbl);
    const allFocus = extractTopFocusCues(state.filteredClips, 20);
    if (allFocus.length > 2) {
      const fToggle = document.createElement('button');
      fToggle.type = 'button';
      fToggle.className = 'link-btn';
      fToggle.textContent = state.expandFocus ? 'Show top 2' : `Show all (${allFocus.length})`;
      fToggle.addEventListener('click', () => handlers.onToggleFocus());
      c2Head.appendChild(fToggle);
    }
    c2.appendChild(c2Head);

    if (!allFocus.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = 'No analyzed weaknesses or cues in this filter yet.';
      c2.appendChild(empty);
    } else {
      const shownFocus = state.expandFocus ? allFocus : allFocus.slice(0, 2);
      const list = document.createElement('div');
      list.className = 'drill-list';
      for (const item of shownFocus) {
        const box = document.createElement('div');
        box.className = `focus-item${item.category === 'risk' ? ' risk' : ''}`;
        const t = document.createElement('div');
        t.className = 'focus-item-title';
        t.textContent = item.title;
        const jump = document.createElement('button');
        jump.type = 'button';
        jump.className = 'focus-jump';
        jump.textContent = `Jump to ${item.clipLabel}${item.timestamp ? ` @ ${item.timestamp}` : ''}`;
        jump.addEventListener('click', () => handlers.onJumpToClip(item.clipId, item.timestamp));
        box.append(t, jump);
        list.appendChild(box);
      }
      c2.appendChild(list);
    }
    grid.appendChild(c2);

    // === Card 3: Active Drills ===
    const c3 = document.createElement('div');
    c3.className = 'kpi-card';
    const allDrills = Array.isArray(state.workspace?.trainingPlan) ? state.workspace.trainingPlan : [];
    const activeDrills = allDrills.filter((d) => !d.mastered);
    const c3Head = document.createElement('div');
    c3Head.className = 'card-head-row';
    const c3Lbl = document.createElement('span');
    c3Lbl.className = 'section-label';
    c3Lbl.textContent = `Active Drills (${activeDrills.length})`;
    c3Head.appendChild(c3Lbl);
    if (activeDrills.length > 3) {
      const dToggle = document.createElement('button');
      dToggle.type = 'button';
      dToggle.className = 'link-btn';
      dToggle.textContent = state.expandDrills ? 'Show top 3' : `Show all (${activeDrills.length})`;
      dToggle.addEventListener('click', () => handlers.onToggleDrills());
      c3Head.appendChild(dToggle);
    }
    c3.appendChild(c3Head);

    if (!activeDrills.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = 'No active training drills assigned yet.';
      c3.appendChild(empty);
    } else {
      const shownDrills = state.expandDrills ? activeDrills : activeDrills.slice(0, 3);
      const list = document.createElement('div');
      list.className = 'drill-list';
      for (const d of shownDrills) {
        const row = document.createElement('div');
        row.className = 'drill-row';
        const nm = document.createElement('span');
        nm.className = 'drill-name';
        nm.textContent = d.name || d.drill || 'Drill';
        const detailText = state.expandDrills
          ? [d.focus || d.pillar, d.cue, d.setup].filter(Boolean).join(' · ')
          : (d.focus || d.cue || d.pillar || '');
        const note = document.createElement('span');
        note.className = `drill-note${state.expandDrills ? ' expanded' : ''}`;
        note.textContent = detailText;
        row.append(nm);
        if (detailText) row.appendChild(note);
        list.appendChild(row);
      }
      c3.appendChild(list);
      if (!state.expandDrills && activeDrills.length > 3) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'link-btn';
        moreBtn.textContent = `+${activeDrills.length - 3} more — expand training plan`;
        moreBtn.addEventListener('click', () => handlers.onToggleDrills());
        c3.appendChild(moreBtn);
      }
    }
    grid.appendChild(c3);

    // === Card 4: Clip & Rating Pulse ===
    const c4 = document.createElement('div');
    c4.className = 'kpi-card';
    const c4Lbl = document.createElement('span');
    c4Lbl.className = 'section-label';
    c4Lbl.textContent = 'Clip & Rating Pulse';
    c4.appendChild(c4Lbl);

    const batCount = state.filteredClips.filter((c) => c.role === 'batting').length;
    const bowlCount = state.filteredClips.filter((c) => c.role === 'bowling').length;
    const rated = state.filteredClips.filter((c) => c.rating !== null);
    const correctedCount = state.filteredClips.filter((c) => c.hasCorrection).length;

    const pulsePrim = document.createElement('div');
    pulsePrim.className = 'kpi-primary';
    if (rated.length) {
      const avg = rated.reduce((acc, c) => acc + c.rating, 0) / rated.length;
      pulsePrim.textContent = `${avg.toFixed(1)} / 10`;
      if (rated.length >= 4) {
        const mid = Math.floor(rated.length / 2);
        const recentAvg = rated.slice(0, mid).reduce((a, c) => a + c.rating, 0) / mid;
        const olderAvg = rated.slice(mid).reduce((a, c) => a + c.rating, 0) / (rated.length - mid);
        const delta = recentAvg - olderAvg;
        const dSpan = document.createElement('span');
        dSpan.style.fontSize = '0.78rem';
        dSpan.style.marginLeft = '6px';
        dSpan.className = delta > 0.05 ? 'delta-pos' : (delta < -0.05 ? 'delta-neg' : 'delta-flat');
        dSpan.textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`;
        pulsePrim.appendChild(dSpan);
      }
    } else {
      pulsePrim.textContent = `${state.filteredClips.length} clip${state.filteredClips.length === 1 ? '' : 's'}`;
    }
    const pulseSub = document.createElement('div');
    pulseSub.className = 'kpi-sub';
    pulseSub.textContent = `${batCount} batting · ${bowlCount} bowling · ${rated.length} rated`;
    const pulseStrip = document.createElement('div');
    pulseStrip.className = 'mini-strip';
    const corrChip = document.createElement('span');
    corrChip.className = 'mini-chip';
    corrChip.textContent = `${correctedCount} corrected`;
    pulseStrip.appendChild(corrChip);
    if (state.workspace?.modelClipCount) {
      const mChip = document.createElement('span');
      mChip.className = 'mini-chip';
      mChip.textContent = `${state.workspace.modelClipCount} ref`;
      pulseStrip.appendChild(mChip);
    }
    c4.append(pulsePrim, pulseSub, pulseStrip);
    grid.appendChild(c4);

    section.appendChild(grid);

    // === Expandable Match Stats Splits & Match Log Panel ===
    if (state.expandMatches && seasonSummary && seasonRows.length) {
      const panel = document.createElement('div');
      panel.className = 'brief-expand-panel';

      const topRow = document.createElement('div');
      topRow.className = 'expand-top-row';
      const pTitle = document.createElement('strong');
      pTitle.textContent = `${activeSeason === 'all' ? 'All Seasons' : activeSeason} Breakdown — ${seasonRows.length} Matches (${seasonSummary.bat.innings} bat inn, ${seasonSummary.bat.notOuts} NO · ${seasonSummary.bowl.overs} ov bowled)`;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'link-btn';
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', () => handlers.onToggleMatches());
      topRow.append(pTitle, closeBtn);
      panel.appendChild(topRow);

      // Per-Team Splits
      const byTeam = new Map();
      for (const m of seasonRows) {
        const tm = String(m.team || 'Unknown Team').trim();
        if (!byTeam.has(tm)) byTeam.set(tm, []);
        byTeam.get(tm).push(m);
      }
      if (byTeam.size > 0) {
        const tLbl = document.createElement('span');
        tLbl.className = 'section-label';
        tLbl.textContent = 'Team Splits';
        panel.appendChild(tLbl);
        const tGrid = document.createElement('div');
        tGrid.className = 'team-splits-grid';
        for (const [tm, rows] of byTeam.entries()) {
          const ts = computeMatchSummary(rows);
          const card = document.createElement('div');
          card.className = 'team-split-card';
          const nameEl = document.createElement('div');
          nameEl.className = 'drill-name';
          nameEl.textContent = `${tm} (${rows.length} games)`;
          const bLine = document.createElement('div');
          bLine.className = 'kpi-sub';
          bLine.textContent = `Bat: ${ts.bat.runs} runs · ${ts.bat.innings} inn (${ts.bat.notOuts} NO) · Avg ${ts.bat.avg !== null ? ts.bat.avg.toFixed(1) : '—'} · SR ${ts.bat.sr !== null ? ts.bat.sr.toFixed(0) : '—'} · HS ${ts.bat.hs}`;
          const wLine = document.createElement('div');
          wLine.className = 'kpi-sub';
          wLine.textContent = `Bowl: ${ts.bowl.wickets} wkts · ${ts.bowl.overs} ov · Avg ${ts.bowl.avg !== null ? ts.bowl.avg.toFixed(1) : '—'} · Econ ${ts.bowl.econ !== null ? ts.bowl.econ.toFixed(2) : '—'} · Best ${ts.bowl.best}`;
          card.append(nameEl, bLine, wLine);
          tGrid.appendChild(card);
        }
        panel.appendChild(tGrid);
      }

      // Dismissal Breakdown chips
      const dismEntries = Object.entries(seasonSummary.bat.dismissals).sort((a, b) => b[1] - a[1]);
      if (dismEntries.length) {
        const dLbl = document.createElement('span');
        dLbl.className = 'section-label';
        dLbl.textContent = 'Dismissal Breakdown';
        panel.appendChild(dLbl);
        const dStrip = document.createElement('div');
        dStrip.className = 'mini-strip';
        for (const [lbl, count] of dismEntries) {
          const chip = document.createElement('span');
          chip.className = 'mini-chip';
          chip.textContent = `${lbl}: ${count}`;
          dStrip.appendChild(chip);
        }
        panel.appendChild(dStrip);
      }

      // Match Log Table
      const tblWrap = document.createElement('div');
      tblWrap.className = 'match-table-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'match-table';
      tbl.innerHTML = '<thead><tr><th>Date</th><th>Team</th><th>Opponent</th><th>Batting</th><th>Dismissal</th><th>Bowling</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const m of seasonRows) {
        const tr = document.createElement('tr');
        const cells = [
          m.match_date || '',
          m.team || '',
          m.opponent || '',
          formatBattingLine(m) || '—',
          m.batted ? (m.not_out ? 'Not Out' : (formatDismissalLabel(m.dismissal_type) || 'Out')) : '—',
          formatBowlingLine(m) || '—'
        ];
        for (const val of cells) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      panel.appendChild(tblWrap);
      section.appendChild(panel);
    }
  }

  // Recent Clips Filmstrip (always visible even when brief is collapsed)
  const stripWrap = document.createElement('div');
  stripWrap.className = 'filmstrip-wrap';
  const stripLbl = document.createElement('span');
  stripLbl.className = 'section-label';
  stripLbl.textContent = `Clips (${state.filteredClips.length})`;
  stripWrap.appendChild(stripLbl);

  if (!state.filteredClips.length) {
    const emp = document.createElement('div');
    emp.className = 'empty-box';
    emp.textContent = state.loadingWorkspace
      ? 'Loading player clips...'
      : 'No clips match the current filters.';
    stripWrap.appendChild(emp);
  } else {
    const strip = document.createElement('div');
    strip.className = 'filmstrip';
    for (const clip of state.filteredClips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const roleCls = clip.role === 'bowling' ? 'role-bowling' : 'role-batting';
      btn.className = `clip-tile ${roleCls}${clip.id === state.activeClipId ? ' active' : ''}`;

      const thumb = document.createElement('div');
      thumb.className = 'clip-thumb';
      if (clip.thumbnail) {
        const img = document.createElement('img');
        img.src = clip.thumbnail;
        img.alt = clip.clipType || 'Clip';
        img.loading = 'lazy';
        thumb.appendChild(img);
      } else {
        thumb.textContent = 'No thumbnail';
      }

      const body = document.createElement('div');
      body.className = 'clip-tile-body';
      const ct = document.createElement('div');
      ct.className = 'clip-tile-title';
      ct.textContent = clip.clipType || (clip.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');

      const metaRow = document.createElement('div');
      metaRow.className = 'clip-tile-meta';
      const dt = document.createElement('span');
      dt.textContent = clip.dateKey;
      const rightMeta = document.createElement('span');
      if (clip.rating !== null) {
        rightMeta.className = 'pill';
        rightMeta.textContent = clip.rating.toFixed(1);
      } else if (clip.footwork) {
        rightMeta.className = 'pill';
        rightMeta.textContent = clip.footwork;
      } else {
        rightMeta.textContent = clip.hasAnalysis ? 'Analyzed' : 'Frames';
      }
      metaRow.append(dt, rightMeta);
      body.append(ct, metaRow);
      btn.append(thumb, body);
      btn.addEventListener('click', () => handlers.onSelectClip(clip.id));
      strip.appendChild(btn);
    }
    stripWrap.appendChild(strip);
  }

  section.appendChild(stripWrap);
  container.appendChild(section);
}
