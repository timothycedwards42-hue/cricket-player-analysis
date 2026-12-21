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
  const ov = m.overs !== null && m.overs !== undefined ? m.overs : '';
  return ov !== '' ? `${wk}/${rc} (${ov})` : `${wk}/${rc}`;
}

function extractTopFocusCues(clips) {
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
      if (out.length >= 2) return out;
    }
  }
  if (out.length < 2) {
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
        if (out.length >= 2) return out;
      }
    }
  }
  return out;
}

export function renderCoachBrief(container, state, handlers) {
  container.innerHTML = '';
  const section = document.createElement('section');
  section.className = 'brief-section';

  const header = document.createElement('div');
  header.className = 'brief-header';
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
  header.append(title, meta);
  section.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'kpi-grid';

  // Card 1: Last Match
  const c1 = document.createElement('div');
  c1.className = 'kpi-card';
  const c1Lbl = document.createElement('span');
  c1Lbl.className = 'section-label';
  c1Lbl.textContent = 'Last Match';
  c1.appendChild(c1Lbl);

  const matches = state.matchStats?.matches || [];
  if (!matches.length) {
    const empty = document.createElement('div');
    empty.className = 'kpi-sub';
    empty.textContent = state.loadingMatches
      ? 'Loading PlayCricket stats...'
      : (state.matchStats?.error ? `Stats unavailable: ${state.matchStats.error}` : 'No PlayCricket matches linked yet.');
    c1.appendChild(empty);
  } else {
    const last = matches[0];
    const lines = [formatBattingLine(last), formatBowlingLine(last)].filter(Boolean);
    const prim = document.createElement('div');
    prim.className = 'kpi-primary';
    prim.textContent = lines.join(' · ') || 'Played (no bat/bowl)';
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    const dism = last.batted && !last.not_out && last.dismissal_type ? ` · ${last.dismissal_type}` : '';
    sub.textContent = `${last.opponent ? `vs ${last.opponent}` : 'Match'} · ${last.match_date || ''}${dism}`;
    c1.append(prim, sub);

    const strip = document.createElement('div');
    strip.className = 'mini-strip';
    for (const m of matches.slice(0, 5)) {
      const chip = document.createElement('span');
      chip.className = 'mini-chip';
      const bat = m.batted ? `${Number(m.runs || 0)}${m.not_out ? '*' : ''}` : '';
      const bowl = m.bowled ? `${Number(m.wickets || 0)}/${Number(m.runs_conceded || 0)}` : '';
      chip.textContent = [bat, bowl].filter(Boolean).join(' | ') || '—';
      chip.title = `${m.match_date || ''} vs ${m.opponent || ''}`;
      strip.appendChild(chip);
    }
    c1.appendChild(strip);
  }
  grid.appendChild(c1);

  // Card 2: Top 2 Focus Cues
  const c2 = document.createElement('div');
  c2.className = 'kpi-card';
  const c2Lbl = document.createElement('span');
  c2Lbl.className = 'section-label';
  c2Lbl.textContent = "This Week's Focus";
  c2.appendChild(c2Lbl);
  const topFocus = extractTopFocusCues(state.filteredClips);
  if (!topFocus.length) {
    const empty = document.createElement('div');
    empty.className = 'kpi-sub';
    empty.textContent = 'No analyzed weaknesses or cues in this filter yet.';
    c2.appendChild(empty);
  } else {
    for (const item of topFocus) {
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
      c2.appendChild(box);
    }
  }
  grid.appendChild(c2);

  // Card 3: Active Drills
  const c3 = document.createElement('div');
  c3.className = 'kpi-card';
  const c3Lbl = document.createElement('span');
  c3Lbl.className = 'section-label';
  c3Lbl.textContent = 'Active Drills';
  c3.appendChild(c3Lbl);
  const activeDrills = (state.workspace?.trainingPlan || []).filter((d) => !d.mastered);
  if (!activeDrills.length) {
    const empty = document.createElement('div');
    empty.className = 'kpi-sub';
    empty.textContent = 'No active training drills assigned yet.';
    c3.appendChild(empty);
  } else {
    const list = document.createElement('div');
    list.className = 'drill-list';
    for (const d of activeDrills.slice(0, 3)) {
      const row = document.createElement('div');
      row.className = 'drill-row';
      const nm = document.createElement('span');
      nm.className = 'drill-name';
      nm.textContent = d.name || d.drill || 'Drill';
      const note = document.createElement('span');
      note.className = 'drill-note';
      note.textContent = d.focus || d.cue || d.pillar || '';
      row.append(nm, note);
      list.appendChild(row);
    }
    c3.appendChild(list);
    if (activeDrills.length > 3) {
      const more = document.createElement('div');
      more.className = 'kpi-sub';
      more.textContent = `+${activeDrills.length - 3} more in training plan`;
      c3.appendChild(more);
    }
  }
  grid.appendChild(c3);

  // Card 4: Clip & Rating Pulse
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

  // Recent Clips Filmstrip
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
