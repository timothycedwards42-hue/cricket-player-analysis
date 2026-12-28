export const MATCH_FORMAT_PRESETS = [
  { id: 'sca_jnr_20', label: 'SCA Junior 20ov', oversLimit: 20, maxOversPerBowler: 4, retireBalls: 30 },
  { id: 'sca_jnr_25', label: 'SCA Junior 25ov', oversLimit: 25, maxOversPerBowler: 5, retireBalls: 35 },
  { id: 't20', label: 'T20 (20ov)', oversLimit: 20, maxOversPerBowler: 4, retireBalls: 0 },
  { id: 'od_35', label: 'One Day 35ov', oversLimit: 35, maxOversPerBowler: 7, retireBalls: 0 },
  { id: 'od_40', label: 'One Day 40ov', oversLimit: 40, maxOversPerBowler: 8, retireBalls: 0 },
  { id: 'od_50', label: 'One Day 50ov', oversLimit: 50, maxOversPerBowler: 10, retireBalls: 0 },
  { id: 'custom', label: 'Custom', oversLimit: 20, maxOversPerBowler: 4, retireBalls: 0 }
];

export const DISMISSAL_TYPES = [
  { id: 'bowled', label: 'Bowled', bowlerCredit: true },
  { id: 'caught', label: 'Caught', bowlerCredit: true },
  { id: 'lbw', label: 'LBW', bowlerCredit: true },
  { id: 'run_out', label: 'Run Out', bowlerCredit: false },
  { id: 'stumped', label: 'Stumped', bowlerCredit: true },
  { id: 'hit_wicket', label: 'Hit Wicket', bowlerCredit: true },
  { id: 'retired_out', label: 'Retired Out', bowlerCredit: false }
];

export const TOSS_OPTIONS = [
  { id: '', label: 'Not decided' },
  { id: 'won_bat', label: 'Won · Bat First' },
  { id: 'won_bowl', label: 'Won · Bowl First' },
  { id: 'lost_bat', label: 'Lost · Sent In' },
  { id: 'lost_bowl', label: 'Lost · Bowling First' }
];

export const DEFAULT_MATCH_CHECKLIST = [
  { id: 'kit', label: 'Kit, spare bats, balls & PlayCricket scorer ready', done: false },
  { id: 'pitch', label: 'Pitch, creases & boundary markers checked', done: false },
  { id: 'sheet', label: 'Team sheet & playing XI confirmed', done: false },
  { id: 'plan', label: 'Opening pair & bowling plan shared', done: false },
  { id: 'drinks', label: 'Drinks, sunscreen & first aid sorted', done: false }
];

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function getFormatPreset(formatId) {
  return MATCH_FORMAT_PRESETS.find((p) => p.id === formatId) || MATCH_FORMAT_PRESETS[0];
}

export function formatOvers(legalBalls) {
  const b = Math.max(0, Math.floor(Number(legalBalls) || 0));
  return `${Math.floor(b / 6)}.${b % 6}`;
}

export function createEmptyInnings(battingTeam = '', bowlingTeam = '', oversLimit = 20) {
  return {
    battingTeam: String(battingTeam || '').trim(),
    bowlingTeam: String(bowlingTeam || '').trim(),
    oversLimit: Math.max(1, Number(oversLimit) || 20),
    striker: '',
    nonStriker: '',
    bowler: '',
    completed: false,
    balls: []
  };
}

export function createMatchRecord({
  teamName = '',
  opponent = 'Opposition',
  venue = '',
  date = new Date().toISOString().slice(0, 10),
  formatId = 'sca_jnr_20',
  oversLimit = null,
  maxOversPerBowler = null,
  retireBalls = null,
  selectedPlayers = []
} = {}) {
  const preset = getFormatPreset(formatId);
  const cleanTeam = String(teamName || '').trim();
  const cleanOpp = String(opponent || '').trim() || 'Opposition';
  return {
    id: makeId('gd'),
    teamName: cleanTeam,
    opponent: cleanOpp,
    venue: String(venue || '').trim(),
    date: String(date || new Date().toISOString().slice(0, 10)),
    formatId: preset.id,
    oversLimit: Math.max(1, Number(oversLimit ?? preset.oversLimit) || 20),
    maxOversPerBowler: Math.max(1, Number(maxOversPerBowler ?? preset.maxOversPerBowler) || 4),
    retireBalls: Math.max(0, Number(retireBalls ?? preset.retireBalls) || 0),
    toss: '',
    status: 'pre_match', // 'pre_match' | 'in_progress' | 'complete'
    captain: '',
    keeper: '',
    selectedPlayers: Array.isArray(selectedPlayers) ? [...selectedPlayers] : [],
    rotationNotes: '',
    notes: '',
    checklist: DEFAULT_MATCH_CHECKLIST.map((c) => ({ ...c })),
    activeInnings: 0, // 0 | 1
    innings: [
      createEmptyInnings(cleanTeam, cleanOpp, oversLimit ?? preset.oversLimit),
      createEmptyInnings(cleanOpp, cleanTeam, oversLimit ?? preset.oversLimit)
    ],
    updatedAt: new Date().toISOString()
  };
}

export function getTeamDisplayName(innings, idx = 0) {
  const fallback = idx === 0 ? 'Batting Team' : 'Chasing Team';
  return String(innings?.battingTeam || '').trim() || fallback;
}

export function computeInningsStats(innings) {
  const balls = Array.isArray(innings?.balls) ? innings.balls : [];
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  const extrasBreakdown = { wd: 0, nb: 0, b: 0, lb: 0 };

  const batterMap = new Map();
  const bowlerMap = new Map();
  const fow = [];
  const overMap = new Map(); // overIdx -> { runs, legalBalls, wickets, balls: [], bowler }

  const ensureBatter = (name) => {
    const clean = String(name || '').trim() || 'Batter';
    if (!batterMap.has(clean)) {
      batterMap.set(clean, {
        name: clean,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        status: 'not out',
        dismissed: false,
        retired: false,
        order: batterMap.size
      });
    }
    return batterMap.get(clean);
  };

  const ensureBowler = (name) => {
    const clean = String(name || '').trim() || 'Bowler';
    if (!bowlerMap.has(clean)) {
      bowlerMap.set(clean, {
        name: clean,
        legalBalls: 0,
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        maidens: 0,
        order: bowlerMap.size
      });
    }
    return bowlerMap.get(clean);
  };

  // Seed active crease players so they appear on the card immediately
  if (innings?.striker) ensureBatter(innings.striker);
  if (innings?.nonStriker) ensureBatter(innings.nonStriker);

  let currentOverIdx = 0;
  for (const ball of balls) {
    if (!ball) continue;
    if (ball.type === 'retire') {
      const bat = ensureBatter(ball.outBatter || ball.striker);
      bat.retired = true;
      bat.status = 'retired not out';
      continue;
    }

    const overIdx = Number.isInteger(ball.overIdx) ? ball.overIdx : currentOverIdx;
    currentOverIdx = Math.max(currentOverIdx, overIdx);
    if (!overMap.has(overIdx)) {
      overMap.set(overIdx, {
        overNumber: overIdx + 1,
        bowler: ball.bowler || '',
        runs: 0,
        legalBalls: 0,
        wickets: 0,
        balls: []
      });
    }
    const overRec = overMap.get(overIdx);
    if (ball.bowler) overRec.bowler = ball.bowler;

    const batRuns = Math.max(0, Number(ball.batRuns) || 0);
    const extraRuns = Math.max(0, Number(ball.extraRuns) || 0);
    const totalRuns = batRuns + extraRuns;
    const isWide = ball.extraType === 'wd';
    const isNoBall = ball.extraType === 'nb';
    const isBye = ball.extraType === 'b';
    const isLegBye = ball.extraType === 'lb';
    const isLegal = !isWide && !isNoBall;

    runs += totalRuns;
    extras += extraRuns;
    if (isWide) extrasBreakdown.wd += extraRuns;
    if (isNoBall) extrasBreakdown.nb += extraRuns;
    if (isBye) extrasBreakdown.b += extraRuns;
    if (isLegBye) extrasBreakdown.lb += extraRuns;
    if (isLegal) legalBalls += 1;

    overRec.runs += totalRuns;
    if (isLegal) overRec.legalBalls += 1;
    overRec.balls.push(ball);

    const bat = ensureBatter(ball.striker);
    if (!isWide) bat.balls += 1;
    bat.runs += batRuns;
    if (batRuns === 4) bat.fours += 1;
    if (batRuns === 6) bat.sixes += 1;

    const bowl = ensureBowler(ball.bowler);
    if (isLegal) bowl.legalBalls += 1;
    // Bowler concedes bat runs + wides + no-balls (not byes/leg-byes)
    const bowlerConceded = batRuns + (isWide || isNoBall ? extraRuns : 0);
    bowl.runs += bowlerConceded;
    if (isWide) bowl.wides += 1;
    if (isNoBall) bowl.noBalls += 1;

    if (ball.isWicket) {
      wickets += 1;
      overRec.wickets += 1;
      const outName = ball.outBatter || ball.striker;
      const outBat = ensureBatter(outName);
      outBat.dismissed = true;
      const dMeta = DISMISSAL_TYPES.find((d) => d.id === ball.dismissalType) || DISMISSAL_TYPES[0];
      const byBowler = ball.bowler ? ` b ${ball.bowler}` : '';
      const fielder = ball.fielder ? ` (${ball.fielder})` : '';
      outBat.status = dMeta.bowlerCredit
        ? `${dMeta.label.toLowerCase()}${fielder}${byBowler}`
        : `${dMeta.label.toLowerCase()}${fielder}`;
      if (dMeta.bowlerCredit) {
        bowl.wickets += 1;
      }
      fow.push({
        wicket: wickets,
        runs,
        oversText: formatOvers(legalBalls),
        batter: outName
      });
    }
  }

  // Maidens: completed over (6 legal balls) with 0 bowler-conceded runs
  for (const ov of overMap.values()) {
    if (ov.legalBalls >= 6) {
      const ovBowlerRuns = ov.balls.reduce((acc, bl) => {
        const bRuns = Math.max(0, Number(bl.batRuns) || 0);
        const eRuns = Math.max(0, Number(bl.extraRuns) || 0);
        const isConcededExtra = bl.extraType === 'wd' || bl.extraType === 'nb';
        return acc + bRuns + (isConcededExtra ? eRuns : 0);
      }, 0);
      if (ovBowlerRuns === 0 && ov.bowler && bowlerMap.has(ov.bowler)) {
        bowlerMap.get(ov.bowler).maidens += 1;
      }
    }
  }

  const batters = Array.from(batterMap.values()).map((b) => ({
    ...b,
    sr: b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0'
  }));

  const bowlers = Array.from(bowlerMap.values()).map((b) => ({
    ...b,
    oversText: formatOvers(b.legalBalls),
    econ: b.legalBalls > 0 ? (b.runs / (b.legalBalls / 6)).toFixed(2) : '0.00'
  }));

  const overSummaries = Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber);
  const lastOverIdx = legalBalls > 0 ? Math.floor((legalBalls - 1) / 6) : 0;
  const activeOverIdx = Math.floor(legalBalls / 6);
  const currentOverBalls = overMap.has(activeOverIdx)
    ? overMap.get(activeOverIdx).balls
    : (balls.length && legalBalls % 6 === 0 && overMap.has(lastOverIdx) && !overMap.has(activeOverIdx)
      ? []
      : []);

  const crr = legalBalls > 0 ? (runs / (legalBalls / 6)).toFixed(2) : '0.00';

  return {
    runs,
    wickets,
    legalBalls,
    oversText: formatOvers(legalBalls),
    crr,
    extras,
    extrasBreakdown,
    batters,
    bowlers,
    fow,
    overSummaries,
    activeOverIdx,
    currentOverBalls
  };
}

export function formatBallChip(ball) {
  if (!ball) return '';
  if (ball.type === 'retire') return 'RET';
  const batRuns = Math.max(0, Number(ball.batRuns) || 0);
  const extraRuns = Math.max(0, Number(ball.extraRuns) || 0);
  if (ball.isWicket) {
    if (ball.extraType === 'wd') return `${extraRuns}wd+W`;
    if (ball.extraType === 'nb') return `${batRuns + extraRuns}nb+W`;
    return batRuns > 0 ? `${batRuns}+W` : 'W';
  }
  if (ball.extraType === 'wd') return extraRuns > 1 ? `${extraRuns}wd` : 'wd';
  if (ball.extraType === 'nb') return batRuns > 0 ? `${batRuns}+nb` : 'nb';
  if (ball.extraType === 'b') return `${extraRuns}b`;
  if (ball.extraType === 'lb') return `${extraRuns}lb`;
  return batRuns === 0 ? '·' : String(batRuns);
}

/**
 * Immutably records a ball or retirement event on an innings and applies
 * automatic strike rotation on odd runs and completed overs.
 */
export function recordBallEvent(innings, event = {}) {
  const prev = innings || createEmptyInnings();
  const stats = computeInningsStats(prev);
  const next = {
    ...prev,
    balls: Array.isArray(prev.balls) ? [...prev.balls] : []
  };

  if (event.type === 'retire') {
    const outBatter = String(event.outBatter || next.striker || '').trim();
    const newBatter = String(event.newBatter || '').trim();
    if (!outBatter) return next;
    next.balls.push({
      id: makeId('ret'),
      type: 'retire',
      outBatter,
      newBatter,
      overIdx: stats.activeOverIdx,
      prevStriker: next.striker,
      prevNonStriker: next.nonStriker,
      prevBowler: next.bowler,
      ts: new Date().toISOString()
    });
    if (next.striker === outBatter) next.striker = newBatter;
    else if (next.nonStriker === outBatter) next.nonStriker = newBatter;
    return next;
  }

  const extraType = ['wd', 'nb', 'b', 'lb'].includes(event.extraType) ? event.extraType : '';
  const batRuns = Math.max(0, Number(event.batRuns) || 0);
  const extraRuns = extraType
    ? Math.max(1, Number(event.extraRuns) || 1)
    : 0;
  const isLegal = extraType !== 'wd' && extraType !== 'nb';
  const isWicket = Boolean(event.isWicket);
  const outBatter = isWicket ? String(event.outBatter || next.striker || '').trim() : '';
  const newBatter = isWicket ? String(event.newBatter || '').trim() : '';

  const ball = {
    id: makeId('b'),
    type: 'ball',
    overIdx: stats.activeOverIdx,
    striker: next.striker || 'Batter 1',
    nonStriker: next.nonStriker || 'Batter 2',
    bowler: next.bowler || 'Bowler 1',
    batRuns,
    extraType,
    extraRuns,
    isWicket,
    dismissalType: isWicket ? (event.dismissalType || 'bowled') : '',
    fielder: isWicket ? String(event.fielder || '').trim() : '',
    outBatter,
    newBatter,
    note: String(event.note || '').trim(),
    // Snapshot prior crease so undoLastBall restores state deterministically
    prevStriker: next.striker,
    prevNonStriker: next.nonStriker,
    prevBowler: next.bowler,
    ts: new Date().toISOString()
  };
  next.balls.push(ball);

  if (isWicket && outBatter) {
    if (next.striker === outBatter) next.striker = newBatter;
    else if (next.nonStriker === outBatter) next.nonStriker = newBatter;
  }

  // Rotate strike on odd physical running runs
  const runsForSwap = extraType === 'wd'
    ? Math.max(0, extraRuns - 1)
    : extraType === 'nb'
      ? batRuns
      : batRuns + extraRuns;
  if (runsForSwap % 2 === 1) {
    const tmp = next.striker;
    next.striker = next.nonStriker;
    next.nonStriker = tmp;
  }

  // End of over automatic strike swap (unless caller explicitly disabled)
  const newLegalBalls = stats.legalBalls + (isLegal ? 1 : 0);
  const completedOver = isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
  if (completedOver && event.autoRotateEndOver !== false) {
    const tmp = next.striker;
    next.striker = next.nonStriker;
    next.nonStriker = tmp;
  }

  return next;
}

export function undoLastBall(innings) {
  if (!innings || !Array.isArray(innings.balls) || !innings.balls.length) {
    return innings;
  }
  const nextBalls = innings.balls.slice(0, -1);
  const popped = innings.balls[innings.balls.length - 1];
  return {
    ...innings,
    balls: nextBalls,
    striker: popped.prevStriker !== undefined ? popped.prevStriker : innings.striker,
    nonStriker: popped.prevNonStriker !== undefined ? popped.prevNonStriker : innings.nonStriker,
    bowler: popped.prevBowler !== undefined ? popped.prevBowler : innings.bowler
  };
}

export function swapStrike(innings) {
  if (!innings) return innings;
  return {
    ...innings,
    striker: innings.nonStriker || '',
    nonStriker: innings.striker || ''
  };
}

export function computeChaseInfo(firstInnings, secondInnings) {
  const first = computeInningsStats(firstInnings);
  const second = computeInningsStats(secondInnings);
  const target = first.runs + 1;
  const maxBalls = Math.max(1, Number(secondInnings?.oversLimit || firstInnings?.oversLimit || 20)) * 6;
  const runsNeeded = Math.max(0, target - second.runs);
  const ballsRemaining = Math.max(0, maxBalls - second.legalBalls);
  const rrr = ballsRemaining > 0 ? (runsNeeded / (ballsRemaining / 6)).toFixed(2) : '0.00';
  const won = second.runs >= target;
  return { target, runsNeeded, ballsRemaining, rrr, won };
}

export function buildScorecardText(match) {
  if (!match) return '';
  const lines = [];
  lines.push(`${match.teamName || 'Team'} vs ${match.opponent || 'Opposition'}`);
  lines.push(`${match.date || ''}${match.venue ? ` · ${match.venue}` : ''} · ${getFormatPreset(match.formatId).label}`);
  if (match.toss) {
    const tLbl = TOSS_OPTIONS.find((t) => t.id === match.toss)?.label || match.toss;
    lines.push(`Toss: ${tLbl}`);
  }
  lines.push('');

  (match.innings || []).forEach((inn, idx) => {
    const st = computeInningsStats(inn);
    if (!st.legalBalls && !st.runs && !st.wickets && idx > 0) return;
    lines.push(`${idx === 0 ? '1st' : '2nd'} Innings — ${getTeamDisplayName(inn, idx)}: ${st.runs}/${st.wickets} (${st.oversText} ov, CRR ${st.crr})`);
    if (st.batters.length) {
      lines.push('Batting:');
      for (const b of st.batters) {
        if (!b.balls && !b.runs && !b.dismissed && !b.retired) continue;
        lines.push(`  ${b.name}: ${b.runs} (${b.balls}b, ${b.fours}x4, ${b.sixes}x6) ${b.status}`);
      }
    }
    if (st.bowlers.length) {
      lines.push('Bowling:');
      for (const bw of st.bowlers) {
        lines.push(`  ${bw.name}: ${bw.oversText}-${bw.maidens}-${bw.runs}-${bw.wickets} (Econ ${bw.econ})`);
      }
    }
    lines.push(`Extras: ${st.extras} (wd ${st.extrasBreakdown.wd}, nb ${st.extrasBreakdown.nb}, b ${st.extrasBreakdown.b}, lb ${st.extrasBreakdown.lb})`);
    lines.push('');
  });

  if (match.notes && match.notes.trim()) {
    lines.push(`Notes: ${match.notes.trim()}`);
  }
  return lines.join('\n').trim();
}

export function buildScorecardCsv(match) {
  if (!match) return '';
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Innings', 'Section', 'Team', 'Player', 'StatusOrOvers', 'Runs', 'BallsOrMaidens', 'FoursOrWickets', 'SixesOrEcon', 'SRorExtras'].join(',')];
  (match.innings || []).forEach((inn, idx) => {
    const st = computeInningsStats(inn);
    const label = idx === 0 ? '1st' : '2nd';
    const tm = getTeamDisplayName(inn, idx);
    for (const b of st.batters) {
      if (!b.balls && !b.runs && !b.dismissed && !b.retired) continue;
      rows.push([label, 'Batting', tm, b.name, b.status, b.runs, b.balls, b.fours, b.sixes, b.sr].map(esc).join(','));
    }
    for (const bw of st.bowlers) {
      rows.push([label, 'Bowling', tm, bw.name, bw.oversText, bw.runs, bw.maidens, bw.wickets, bw.econ, `wd:${bw.wides} nb:${bw.noBalls}`].map(esc).join(','));
    }
  });
  return rows.join('\n');
}
