import {
  DISMISSAL_TYPES,
  formatOvers,
  createMatchRecord,
  getTeamDisplayName,
  computeInningsStats,
  formatBallChip,
  recordBallEvent,
  undoLastBall,
  swapStrike,
  computeChaseInfo,
  buildScorecardText,
  buildScorecardCsv
} from './scorebookEngine.js';

function getPlayerPool(team, match, dirPlayers = []) {
  const xi = Array.isArray(match?.selectedPlayers) ? match.selectedPlayers : [];
  const squad = Array.isArray(team?.players) ? team.players : [];
  const dir = Array.isArray(dirPlayers) ? dirPlayers.map((p) => p?.name).filter(Boolean) : [];
  const seen = new Set();
  const out = [];
  for (const nm of [...xi, ...squad, ...dir]) {
    const clean = String(nm || '').trim();
    const low = clean.toLowerCase();
    if (!clean || seen.has(low)) continue;
    seen.add(low);
    out.push(clean);
  }
  return out;
}

export function createScorebookPanel(container, {
  getState,
  onSelectMatch,
  onSaveMatch,
  onToast
} = {}) {
  const local = {
    teamName: '',
    pendingAction: null, // null | { kind: 'wicket' | 'retire' | 'extra', extraType?: 'wd'|'nb'|'b'|'lb' }
    ballNote: '',
    showNoteInput: false
  };

  function getContext() {
    const st = getState?.() || {};
    const teams = Array.isArray(st.teams) ? st.teams : [];
    const preferred = st.activeMatchTeam || local.teamName;
    let team = null;
    if (preferred) {
      const needle = preferred.toLowerCase();
      team = teams.find((t) => t && String(t.name || '').toLowerCase() === needle) || null;
    }
    if (!team && teams.length) {
      team = teams.find((t) => t?.isFavorite) || teams[0];
    }
    if (team) local.teamName = team.name;
    const matches = Array.isArray(team?.gameDays) ? team.gameDays : [];
    let match = matches.find((m) => m && m.id === st.activeMatchId) || null;
    if (!match && matches.length) match = matches[0];
    const innIdx = match?.activeInnings === 1 ? 1 : 0;
    const innings = match?.innings?.[innIdx] || null;
    return { st, teams, team, matches, match, innIdx, innings };
  }

  function commitInnings(team, match, innIdx, nextInnings, immediate = false) {
    const nextInns = (match.innings || []).map((inn, i) => (i === innIdx ? nextInnings : inn));
    const status = match.status === 'pre_match' ? 'in_progress' : match.status;
    const updated = {
      ...match,
      status,
      innings: nextInns,
      updatedAt: new Date().toISOString()
    };
    onSaveMatch?.(team.name, updated, 'upsert', immediate);
  }

  function makeNameInputOrSelect(labelText, value, pool, placeholder, onChange) {
    const wrap = document.createElement('label');
    wrap.className = 'field-label';
    wrap.textContent = labelText;
    const listId = `sb_dl_${labelText.replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ctrl-input';
    input.value = value || '';
    input.placeholder = placeholder;
    if (pool.length) {
      input.setAttribute('list', listId);
      const dl = document.createElement('datalist');
      dl.id = listId;
      for (const nm of pool) {
        const o = document.createElement('option');
        o.value = nm;
        dl.appendChild(o);
      }
      wrap.append(input, dl);
    } else {
      wrap.appendChild(input);
    }
    input.addEventListener('change', () => onChange(input.value.trim()));
    return wrap;
  }

  function render() {
    const { st, teams, team, matches, match, innIdx, innings } = getContext();
    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Top selector card
    const topCard = document.createElement('section');
    topCard.className = 'card';
    const selRow = document.createElement('div');
    selRow.className = 'field-row';

    const teamLbl = document.createElement('label');
    teamLbl.className = 'field-label';
    teamLbl.textContent = 'Team';
    const teamSel = document.createElement('select');
    teamSel.className = 'ctrl-select';
    teamSel.setAttribute('aria-label', 'Select team for Scorebook');
    for (const t of teams) {
      const o = document.createElement('option');
      o.value = t.name;
      o.textContent = `${t.isFavorite ? '★ ' : ''}${t.name}`;
      if (team && t.name === team.name) o.selected = true;
      teamSel.appendChild(o);
    }
    if (!teams.length) teamSel.disabled = true;
    teamSel.addEventListener('change', () => {
      local.teamName = teamSel.value;
      const nextTeam = teams.find((t) => t.name === teamSel.value);
      onSelectMatch?.(teamSel.value, nextTeam?.gameDays?.[0]?.id || '');
      render();
    });
    teamLbl.appendChild(teamSel);

    const matchLbl = document.createElement('label');
    matchLbl.className = 'field-label';
    matchLbl.textContent = 'Match';
    const matchSel = document.createElement('select');
    matchSel.className = 'ctrl-select';
    matchSel.setAttribute('aria-label', 'Select match for Scorebook');
    if (!matches.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No matches yet';
      matchSel.appendChild(o);
      matchSel.disabled = true;
    } else {
      for (const m of matches) {
        const o = document.createElement('option');
        o.value = m.id;
        o.textContent = `${m.date || 'Undated'} vs ${m.opponent || 'Opp'}`;
        if (match && m.id === match.id) o.selected = true;
        matchSel.appendChild(o);
      }
    }
    matchSel.addEventListener('change', () => {
      local.pendingAction = null;
      onSelectMatch?.(team?.name || '', matchSel.value);
      render();
    });
    matchLbl.appendChild(matchSel);
    selRow.append(teamLbl, matchLbl);

    const barActs = document.createElement('div');
    barActs.className = 'btn-group';
    if (match) {
      const innSeg = document.createElement('div');
      innSeg.className = 'segmented';
      [0, 1].forEach((i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `seg-btn${innIdx === i ? ' active' : ''}`;
        b.textContent = `${i === 0 ? '1st' : '2nd'} · ${getTeamDisplayName(match.innings?.[i], i).slice(0, 14)}`;
        b.addEventListener('click', () => {
          local.pendingAction = null;
          onSaveMatch?.(team.name, { ...match, activeInnings: i, updatedAt: new Date().toISOString() }, 'upsert', true);
          render();
        });
        innSeg.appendChild(b);
      });
      barActs.appendChild(innSeg);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = 'Copy Card';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(buildScorecardText(match));
          onToast?.('Scorecard copied');
        } catch {
          onToast?.('Could not copy scorecard');
        }
      });

      const csvBtn = document.createElement('button');
      csvBtn.type = 'button';
      csvBtn.className = 'btn';
      csvBtn.textContent = 'Export CSV';
      csvBtn.addEventListener('click', () => {
        const blob = new Blob([buildScorecardCsv(match)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `scorecard-${(match.date || 'match')}-${(match.opponent || 'opp').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        onToast?.('CSV scorecard exported');
      });

      const syncBtn = document.createElement('button');
      syncBtn.type = 'button';
      syncBtn.className = 'btn btn-primary';
      syncBtn.textContent = 'Save Match';
      syncBtn.addEventListener('click', () => {
        onSaveMatch?.(team.name, { ...match, updatedAt: new Date().toISOString() }, 'upsert', true);
        onToast?.(st.online ? 'Match saved & syncing' : 'Match saved offline');
      });

      barActs.append(copyBtn, csvBtn, syncBtn);
    } else if (team) {
      const quickBtn = document.createElement('button');
      quickBtn.type = 'button';
      quickBtn.className = 'btn btn-emerald';
      quickBtn.textContent = '+ Quick 20ov Match';
      quickBtn.addEventListener('click', async () => {
        const m = createMatchRecord({
          teamName: team.name,
          opponent: 'Opposition',
          formatId: 'sca_jnr_20',
          selectedPlayers: Array.isArray(team.players) ? team.players.slice(0, 11) : []
        });
        onSelectMatch?.(team.name, m.id);
        await onSaveMatch?.(team.name, m, 'upsert', true);
        render();
      });
      barActs.appendChild(quickBtn);
    }

    topCard.append(selRow, barActs);
    wrap.appendChild(topCard);

    if (!team || !match || !innings) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Create a match in GameDay (or tap "+ Quick 20ov Match") to start scoring ball by ball.';
      wrap.appendChild(emp);
      container.appendChild(wrap);
      return;
    }

    const stats = computeInningsStats(innings);
    const pool = getPlayerPool(team, match, st.players);
    const maxBowlerBalls = Math.max(6, (Number(match.maxOversPerBowler) || 4) * 6);
    const currentBowlerStat = stats.bowlers.find((b) => b.name === innings.bowler) || null;
    const strikerStat = stats.batters.find((b) => b.name === innings.striker) || null;
    const nonStrikerStat = stats.batters.find((b) => b.name === innings.nonStriker) || null;

    // Live Scoreboard Hero
    const hero = document.createElement('section');
    hero.className = 'card score-hero';
    const heroTop = document.createElement('div');
    heroTop.className = 'card-head';
    const batName = document.createElement('strong');
    batName.textContent = getTeamDisplayName(innings, innIdx);
    const metaPills = document.createElement('div');
    metaPills.className = 'btn-group';
    const crrPill = document.createElement('span');
    crrPill.className = 'pill pill-accent';
    crrPill.textContent = `CRR ${stats.crr}`;
    const extPill = document.createElement('span');
    extPill.className = 'pill';
    extPill.textContent = `Extras ${stats.extras}`;
    metaPills.append(crrPill, extPill);
    heroTop.append(batName, metaPills);

    const scoreBig = document.createElement('div');
    scoreBig.className = 'score-big-row';
    const totalEl = document.createElement('div');
    totalEl.className = 'score-total';
    totalEl.textContent = `${stats.runs}/${stats.wickets}`;
    const ovEl = document.createElement('div');
    ovEl.className = 'score-overs';
    ovEl.textContent = `${stats.oversText} / ${innings.oversLimit || match.oversLimit || 20} ov`;
    scoreBig.append(totalEl, ovEl);
    hero.append(heroTop, scoreBig);

    if (innIdx === 1) {
      const chase = computeChaseInfo(match.innings?.[0], innings);
      const chaseBar = document.createElement('div');
      chaseBar.className = `banner${chase.won ? '' : ''}`;
      chaseBar.textContent = chase.won
        ? `${getTeamDisplayName(innings, 1)} reached the target (${chase.target})!`
        : `Target ${chase.target} · Need ${chase.runsNeeded} off ${chase.ballsRemaining} balls · RRR ${chase.rrr}`;
      hero.appendChild(chaseBar);
    }

    // Current Over chips
    const overRow = document.createElement('div');
    overRow.className = 'over-strip';
    const ovLabel = document.createElement('span');
    ovLabel.className = 'section-label';
    ovLabel.textContent = `Over ${stats.activeOverIdx + 1}`;
    overRow.appendChild(ovLabel);
    if (!stats.currentOverBalls.length) {
      const idle = document.createElement('span');
      idle.className = 'muted';
      idle.textContent = 'Ready for first ball';
      overRow.appendChild(idle);
    } else {
      for (const bl of stats.currentOverBalls) {
        const chip = document.createElement('span');
        const txt = formatBallChip(bl);
        chip.className = `ball-chip${bl.isWicket ? ' wicket' : (bl.batRuns === 4 || bl.batRuns === 6) ? ' boundary' : (bl.extraType ? ' extra' : '')}`;
        chip.textContent = txt;
        overRow.appendChild(chip);
      }
    }
    hero.appendChild(overRow);
    wrap.appendChild(hero);

    const grid = document.createElement('div');
    grid.className = 'gameday-grid';

    // Left: Crease + Ball Keypad
    const leftCol = document.createElement('div');
    leftCol.className = 'field-panel-wrap';

    const creaseCard = document.createElement('section');
    creaseCard.className = 'card';
    const creaseRow = document.createElement('div');
    creaseRow.className = 'field-row';

    creaseRow.append(
      makeNameInputOrSelect(
        `Striker *${strikerStat ? ` (${strikerStat.runs}/${strikerStat.balls}b)` : ''}`,
        innings.striker,
        pool,
        'Striker name',
        (val) => { commitInnings(team, match, innIdx, { ...innings, striker: val }, false); render(); }
      ),
      makeNameInputOrSelect(
        `Non-Striker${nonStrikerStat ? ` (${nonStrikerStat.runs}/${nonStrikerStat.balls}b)` : ''}`,
        innings.nonStriker,
        pool,
        'Non-striker name',
        (val) => { commitInnings(team, match, innIdx, { ...innings, nonStriker: val }, false); render(); }
      ),
      makeNameInputOrSelect(
        `Bowler${currentBowlerStat ? ` (${currentBowlerStat.oversText}-${currentBowlerStat.runs}-${currentBowlerStat.wickets})` : ''}`,
        innings.bowler,
        pool,
        'Bowler name',
        (val) => { commitInnings(team, match, innIdx, { ...innings, bowler: val }, false); render(); }
      )
    );
    creaseCard.appendChild(creaseRow);

    if (currentBowlerStat && currentBowlerStat.legalBalls >= maxBowlerBalls) {
      const warn = document.createElement('div');
      warn.className = 'banner warn';
      warn.textContent = `${currentBowlerStat.name} reached the ${match.maxOversPerBowler || 4}-over bowling cap.`;
      creaseCard.appendChild(warn);
    } else if (match.retireBalls > 0 && strikerStat && strikerStat.balls >= match.retireBalls && !strikerStat.retired) {
      const warn = document.createElement('div');
      warn.className = 'banner warn';
      warn.textContent = `${strikerStat.name} reached ${match.retireBalls} balls — consider Retire Batter.`;
      creaseCard.appendChild(warn);
    }

    const creaseActs = document.createElement('div');
    creaseActs.className = 'btn-group';
    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'btn';
    swapBtn.textContent = 'Swap Strike';
    swapBtn.addEventListener('click', () => {
      commitInnings(team, match, innIdx, swapStrike(innings), false);
      render();
    });
    const retBtn = document.createElement('button');
    retBtn.type = 'button';
    retBtn.className = 'btn btn-amber';
    retBtn.textContent = 'Retire Batter';
    retBtn.addEventListener('click', () => {
      local.pendingAction = local.pendingAction?.kind === 'retire' ? null : { kind: 'retire' };
      render();
    });
    const noteToggleBtn = document.createElement('button');
    noteToggleBtn.type = 'button';
    noteToggleBtn.className = 'btn';
    noteToggleBtn.textContent = local.showNoteInput ? 'Hide Note' : '+ Ball Note';
    noteToggleBtn.addEventListener('click', () => {
      local.showNoteInput = !local.showNoteInput;
      render();
    });
    creaseActs.append(swapBtn, retBtn, noteToggleBtn);
    creaseCard.appendChild(creaseActs);

    if (local.showNoteInput) {
      const nIn = document.createElement('input');
      nIn.type = 'text';
      nIn.className = 'ctrl-input';
      nIn.placeholder = 'Optional note for next ball (e.g. cover drive, dropped catch)';
      nIn.value = local.ballNote;
      nIn.addEventListener('input', () => { local.ballNote = nIn.value; });
      creaseCard.appendChild(nIn);
    }

    leftCol.appendChild(creaseCard);

    // Keypad card
    const padCard = document.createElement('section');
    padCard.className = 'card';
    const padTitle = document.createElement('span');
    padTitle.className = 'section-label';
    padTitle.textContent = 'Record Ball';
    padCard.appendChild(padTitle);

    const runPad = document.createElement('div');
    runPad.className = 'score-keypad';
    for (const r of [0, 1, 2, 3, 4, 6]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn score-key${r === 4 ? ' btn-primary' : r === 6 ? ' btn-emerald' : ''}`;
      b.textContent = String(r);
      b.addEventListener('click', () => {
        const nextInn = recordBallEvent(innings, { batRuns: r, note: local.ballNote });
        local.ballNote = '';
        local.pendingAction = null;
        const completedOver = stats.legalBalls % 6 === 5;
        commitInnings(team, match, innIdx, nextInn, completedOver);
        render();
      });
      runPad.appendChild(b);
    }

    const extraPad = document.createElement('div');
    extraPad.className = 'score-keypad-extras';
    for (const [ex, lbl] of [['wd', 'WD'], ['nb', 'NB'], ['b', 'B'], ['lb', 'LB']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn${local.pendingAction?.extraType === ex ? ' btn-amber' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        local.pendingAction = { kind: 'extra', extraType: ex };
        render();
      });
      extraPad.appendChild(b);
    }

    const wBtn = document.createElement('button');
    wBtn.type = 'button';
    wBtn.className = 'btn btn-danger-soft';
    wBtn.textContent = 'Wicket (W)';
    wBtn.addEventListener('click', () => {
      local.pendingAction = local.pendingAction?.kind === 'wicket' ? null : { kind: 'wicket' };
      render();
    });

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn';
    undoBtn.textContent = 'Undo Ball';
    undoBtn.disabled = !Array.isArray(innings.balls) || !innings.balls.length;
    undoBtn.addEventListener('click', () => {
      const nextInn = undoLastBall(innings);
      local.pendingAction = null;
      commitInnings(team, match, innIdx, nextInn, false);
      render();
    });

    extraPad.append(wBtn, undoBtn);
    padCard.append(runPad, extraPad);

    // Inline Extra / Wicket / Retire drawer
    if (local.pendingAction?.kind === 'extra') {
      const ex = local.pendingAction.extraType;
      const box = document.createElement('div');
      box.className = 'outbox-item';
      const lbl = document.createElement('strong');
      lbl.textContent = ex === 'wd' ? 'Wide' : ex === 'nb' ? 'No Ball' : ex === 'b' ? 'Byes' : 'Leg Byes';
      const row = document.createElement('div');
      row.className = 'btn-group';
      for (const n of [1, 2, 3, 4, 5]) {
        const eb = document.createElement('button');
        eb.type = 'button';
        eb.className = 'btn btn-amber';
        eb.textContent = `+${n} ${ex.toUpperCase()}`;
        eb.addEventListener('click', () => {
          const nextInn = recordBallEvent(innings, { extraType: ex, extraRuns: n, batRuns: 0, note: local.ballNote });
          local.ballNote = '';
          local.pendingAction = null;
          commitInnings(team, match, innIdx, nextInn, false);
          render();
        });
        row.appendChild(eb);
      }
      const cn = document.createElement('button');
      cn.type = 'button';
      cn.className = 'btn';
      cn.textContent = 'Cancel';
      cn.addEventListener('click', () => { local.pendingAction = null; render(); });
      row.appendChild(cn);
      box.append(lbl, row);
      padCard.appendChild(box);
    }

    if (local.pendingAction?.kind === 'wicket') {
      const form = document.createElement('form');
      form.className = 'outbox-item';
      const wTitle = document.createElement('strong');
      wTitle.textContent = 'Record Wicket';
      const wGrid = document.createElement('div');
      wGrid.className = 'field-row';

      const typeSel = document.createElement('select');
      typeSel.className = 'ctrl-select';
      for (const dt of DISMISSAL_TYPES) {
        const o = document.createElement('option');
        o.value = dt.id;
        o.textContent = dt.label;
        typeSel.appendChild(o);
      }
      const tLbl = document.createElement('label');
      tLbl.className = 'field-label';
      tLbl.textContent = 'Dismissal';
      tLbl.appendChild(typeSel);

      const outSel = document.createElement('select');
      outSel.className = 'ctrl-select';
      for (const nm of [innings.striker || 'Batter 1', innings.nonStriker || 'Batter 2'].filter(Boolean)) {
        const o = document.createElement('option');
        o.value = nm;
        o.textContent = nm;
        outSel.appendChild(o);
      }
      const oLbl = document.createElement('label');
      oLbl.className = 'field-label';
      oLbl.textContent = 'Batter Out';
      oLbl.appendChild(outSel);

      const fldIn = document.createElement('input');
      fldIn.type = 'text';
      fldIn.className = 'ctrl-input';
      fldIn.placeholder = 'Fielder (optional)';
      const fLbl = document.createElement('label');
      fLbl.className = 'field-label';
      fLbl.textContent = 'Fielder';
      fLbl.appendChild(fldIn);

      let newBatVal = '';
      const newBatWrap = makeNameInputOrSelect('Next Batter', '', pool, 'Next batter', (v) => { newBatVal = v; });
      const newBatInput = newBatWrap.querySelector('input');

      wGrid.append(tLbl, oLbl, fLbl, newBatWrap);
      const btns = document.createElement('div');
      btns.className = 'btn-group';
      const sv = document.createElement('button');
      sv.type = 'submit';
      sv.className = 'btn btn-danger-soft';
      sv.textContent = 'Confirm Wicket';
      const cn = document.createElement('button');
      cn.type = 'button';
      cn.className = 'btn';
      cn.textContent = 'Cancel';
      cn.addEventListener('click', () => { local.pendingAction = null; render(); });
      btns.append(sv, cn);
      form.append(wTitle, wGrid, btns);
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const nextBat = newBatInput ? newBatInput.value.trim() : newBatVal;
        const nextInn = recordBallEvent(innings, {
          isWicket: true,
          dismissalType: typeSel.value,
          outBatter: outSel.value,
          fielder: fldIn.value.trim(),
          newBatter: nextBat,
          note: local.ballNote
        });
        local.ballNote = '';
        local.pendingAction = null;
        commitInnings(team, match, innIdx, nextInn, true);
        render();
      });
      padCard.appendChild(form);
    }

    if (local.pendingAction?.kind === 'retire') {
      const form = document.createElement('form');
      form.className = 'outbox-item';
      const rTitle = document.createElement('strong');
      rTitle.textContent = 'Retire Batter (Not Out)';
      const rGrid = document.createElement('div');
      rGrid.className = 'field-row';
      const outSel = document.createElement('select');
      outSel.className = 'ctrl-select';
      for (const nm of [innings.striker || 'Batter 1', innings.nonStriker || 'Batter 2'].filter(Boolean)) {
        const o = document.createElement('option');
        o.value = nm;
        o.textContent = nm;
        outSel.appendChild(o);
      }
      const oLbl = document.createElement('label');
      oLbl.className = 'field-label';
      oLbl.textContent = 'Retiring Batter';
      oLbl.appendChild(outSel);

      const newBatWrap = makeNameInputOrSelect('Replacement Batter', '', pool, 'Incoming batter', () => {});
      const newBatInput = newBatWrap.querySelector('input');
      rGrid.append(oLbl, newBatWrap);

      const btns = document.createElement('div');
      btns.className = 'btn-group';
      const sv = document.createElement('button');
      sv.type = 'submit';
      sv.className = 'btn btn-amber';
      sv.textContent = 'Retire Batter';
      const cn = document.createElement('button');
      cn.type = 'button';
      cn.className = 'btn';
      cn.textContent = 'Cancel';
      cn.addEventListener('click', () => { local.pendingAction = null; render(); });
      btns.append(sv, cn);
      form.append(rTitle, rGrid, btns);
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const nextInn = recordBallEvent(innings, {
          type: 'retire',
          outBatter: outSel.value,
          newBatter: newBatInput ? newBatInput.value.trim() : ''
        });
        local.pendingAction = null;
        commitInnings(team, match, innIdx, nextInn, true);
        render();
      });
      padCard.appendChild(form);
    }

    leftCol.appendChild(padCard);

    // Right: Live Scorecard Tables
    const rightCol = document.createElement('div');
    rightCol.className = 'field-panel-wrap';

    // Batting table
    const batCard = document.createElement('section');
    batCard.className = 'card';
    const batScroll = document.createElement('div');
    batScroll.className = 'table-scroll';
    const batTbl = document.createElement('table');
    batTbl.className = 'score-table';
    batTbl.innerHTML = '<caption>Batting Scorecard</caption><thead><tr><th scope="col">Batter</th><th scope="col">Status</th><th scope="col" class="num">R</th><th scope="col" class="num">B</th><th scope="col" class="num">4s</th><th scope="col" class="num">6s</th><th scope="col" class="num">SR</th></tr></thead>';
    const batBody = document.createElement('tbody');
    if (!stats.batters.length) {
      batBody.innerHTML = '<tr><td colspan="7" class="muted">No batting entries yet.</td></tr>';
    } else {
      for (const b of stats.batters) {
        const tr = document.createElement('tr');
        const mark = b.name === innings.striker ? ' *' : '';
        tr.innerHTML = `<td><strong>${b.name}${mark}</strong></td><td class="muted">${b.status}</td><td class="num">${b.runs}</td><td class="num">${b.balls}</td><td class="num">${b.fours}</td><td class="num">${b.sixes}</td><td class="num">${b.sr}</td>`;
        batBody.appendChild(tr);
      }
    }
    batTbl.appendChild(batBody);
    batScroll.appendChild(batTbl);
    batCard.appendChild(batScroll);
    rightCol.appendChild(batCard);

    // Bowling table
    const bowlCard = document.createElement('section');
    bowlCard.className = 'card';
    const bowlScroll = document.createElement('div');
    bowlScroll.className = 'table-scroll';
    const bowlTbl = document.createElement('table');
    bowlTbl.className = 'score-table';
    bowlTbl.innerHTML = '<caption>Bowling Figures</caption><thead><tr><th scope="col">Bowler</th><th scope="col" class="num">O</th><th scope="col" class="num">M</th><th scope="col" class="num">R</th><th scope="col" class="num">W</th><th scope="col" class="num">Econ</th><th scope="col" class="num">WD</th><th scope="col" class="num">NB</th></tr></thead>';
    const bowlBody = document.createElement('tbody');
    if (!stats.bowlers.length) {
      bowlBody.innerHTML = '<tr><td colspan="8" class="muted">No bowling entries yet.</td></tr>';
    } else {
      for (const bw of stats.bowlers) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td><strong>${bw.name}</strong></td><td class="num">${bw.oversText}</td><td class="num">${bw.maidens}</td><td class="num">${bw.runs}</td><td class="num">${bw.wickets}</td><td class="num">${bw.econ}</td><td class="num">${bw.wides}</td><td class="num">${bw.noBalls}</td>`;
        bowlBody.appendChild(tr);
      }
    }
    bowlTbl.appendChild(bowlBody);
    bowlScroll.appendChild(bowlTbl);
    bowlCard.appendChild(bowlScroll);
    rightCol.appendChild(bowlCard);

    // Fall of Wickets & Over Summary
    if (stats.fow.length || stats.overSummaries.length) {
      const sumCard = document.createElement('section');
      sumCard.className = 'card';
      if (stats.fow.length) {
        const fowP = document.createElement('div');
        fowP.className = 'muted';
        fowP.textContent = `Fall of Wickets: ${stats.fow.map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.oversText})`).join(' · ')}`;
        sumCard.appendChild(fowP);
      }
      if (stats.overSummaries.length) {
        const ovTitle = document.createElement('span');
        ovTitle.className = 'section-label';
        ovTitle.textContent = `Over Summary (${stats.overSummaries.length})`;
        sumCard.appendChild(ovTitle);
        const ovList = document.createElement('div');
        ovList.className = 'drill-queue';
        for (const ov of stats.overSummaries.slice().reverse().slice(0, 8)) {
          const item = document.createElement('div');
          item.className = 'drill-item';
          const h = document.createElement('div');
          h.className = 'drill-item-head';
          const l = document.createElement('strong');
          l.textContent = `Ov ${ov.overNumber}${ov.bowler ? ` · ${ov.bowler}` : ''}`;
          const r = document.createElement('span');
          r.className = 'pill';
          r.textContent = `${ov.runs}r · ${ov.wickets}w (${formatOvers(ov.legalBalls)})`;
          h.append(l, r);
          const ballsLine = document.createElement('div');
          ballsLine.className = 'over-strip';
          for (const bl of ov.balls) {
            const c = document.createElement('span');
            c.className = `ball-chip${bl.isWicket ? ' wicket' : (bl.batRuns === 4 || bl.batRuns === 6) ? ' boundary' : (bl.extraType ? ' extra' : '')}`;
            c.textContent = formatBallChip(bl);
            ballsLine.appendChild(c);
          }
          item.append(h, ballsLine);
          ovList.appendChild(item);
        }
        sumCard.appendChild(ovList);
      }
      rightCol.appendChild(sumCard);
    }

    grid.append(leftCol, rightCol);
    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  function destroy() {}

  return { render, destroy };
}
