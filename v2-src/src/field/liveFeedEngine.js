import { supabase } from '../data/supabaseClient.js';

export function formatBallsToOvers(legalBalls) {
  const b = Math.max(0, Math.floor(Number(legalBalls) || 0));
  return `${Math.floor(b / 6)}.${b % 6}`;
}

export function formatDeliveryChip(d) {
  if (!d) return '';
  const batRuns = Math.max(0, Number(d.batter_runs) || 0);
  const wd = Math.max(0, Number(d.wide_runs) || 0);
  const nb = Math.max(0, Number(d.no_ball_runs) || 0);
  const bye = Math.max(0, Number(d.bye_runs) || 0);
  const lb = Math.max(0, Number(d.leg_bye_runs) || 0);
  if (d.is_wicket) {
    if (wd > 0) return `${wd}wd+W`;
    if (nb > 0) return `${batRuns + nb}nb+W`;
    return batRuns > 0 ? `${batRuns}+W` : 'W';
  }
  if (wd > 0) return wd > 1 ? `${wd}wd` : 'wd';
  if (nb > 0) return batRuns > 0 ? `${batRuns}+nb` : 'nb';
  if (bye > 0) return `${bye}b`;
  if (lb > 0) return `${lb}lb`;
  return batRuns === 0 ? '·' : String(batRuns);
}

export function deliveryChipClass(d) {
  if (!d) return 'ball-chip';
  if (d.is_wicket) return 'ball-chip wicket';
  const batRuns = Math.max(0, Number(d.batter_runs) || 0);
  if (batRuns === 4 || batRuns === 6) return 'ball-chip boundary';
  if ((Number(d.wide_runs) || 0) > 0 || (Number(d.no_ball_runs) || 0) > 0 || (Number(d.bye_runs) || 0) > 0 || (Number(d.leg_bye_runs) || 0) > 0) {
    return 'ball-chip extra';
  }
  return 'ball-chip';
}

export function groupDeliveriesByOver(deliveries = []) {
  const map = new Map();
  for (const d of (Array.isArray(deliveries) ? deliveries : [])) {
    if (!d) continue;
    const ovNum = Number(d.over_number);
    const key = Number.isFinite(ovNum) && ovNum > 0 ? ovNum : 1;
    if (!map.has(key)) {
      map.set(key, {
        overNumber: key,
        bowler: String(d.bowler_name || '').trim(),
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: []
      });
    }
    const ov = map.get(key);
    if (d.bowler_name) ov.bowler = String(d.bowler_name).trim();
    const total = (Number(d.batter_runs) || 0) + (Number(d.wide_runs) || 0) + (Number(d.no_ball_runs) || 0) + (Number(d.bye_runs) || 0) + (Number(d.leg_bye_runs) || 0);
    ov.runs += total;
    if (d.is_wicket) ov.wickets += 1;
    if (d.is_legal) ov.legalBalls += 1;
    ov.balls.push(d);
  }
  return Array.from(map.values()).sort((a, b) => a.overNumber - b.overNumber);
}

/**
 * Computes batting, bowling, totals, extras, and fall of wickets purely from
 * public.deliveries rows — used automatically when an innings is still live or
 * when player_match_stats has not yet been finalized.
 */
export function summarizeDeliveries(deliveries = []) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  const extrasBreakdown = { wd: 0, nb: 0, b: 0, lb: 0 };
  const batMap = new Map();
  const bowlMap = new Map();
  const fow = [];

  for (const d of (Array.isArray(deliveries) ? deliveries : [])) {
    if (!d) continue;
    const batRuns = Math.max(0, Number(d.batter_runs) || 0);
    const wd = Math.max(0, Number(d.wide_runs) || 0);
    const nb = Math.max(0, Number(d.no_ball_runs) || 0);
    const bye = Math.max(0, Number(d.bye_runs) || 0);
    const lb = Math.max(0, Number(d.leg_bye_runs) || 0);
    const total = batRuns + wd + nb + bye + lb;

    runs += total;
    extras += wd + nb + bye + lb;
    extrasBreakdown.wd += wd;
    extrasBreakdown.nb += nb;
    extrasBreakdown.b += bye;
    extrasBreakdown.lb += lb;
    if (d.is_legal) legalBalls += 1;

    const batName = String(d.batter_name || '').trim();
    if (batName) {
      if (!batMap.has(batName)) {
        batMap.set(batName, { name: batName, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'not out', dismissed: false });
      }
      const b = batMap.get(batName);
      if (wd === 0) b.balls += 1;
      b.runs += batRuns;
      if (batRuns === 4) b.fours += 1;
      if (batRuns === 6) b.sixes += 1;
      if (d.is_wicket) {
        b.dismissed = true;
        b.status = String(d.outcome_text || 'out').trim();
      }
    }

    const bowlName = String(d.bowler_name || '').trim();
    if (bowlName) {
      if (!bowlMap.has(bowlName)) {
        bowlMap.set(bowlName, { name: bowlName, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 });
      }
      const bw = bowlMap.get(bowlName);
      if (d.is_legal) bw.legalBalls += 1;
      bw.runs += batRuns + wd + nb;
      if (wd > 0) bw.wides += 1;
      if (nb > 0) bw.noBalls += 1;
      if (d.is_wicket && !/run\s*out/i.test(String(d.outcome_text || ''))) {
        bw.wickets += 1;
      }
    }

    if (d.is_wicket) {
      wickets += 1;
      fow.push({
        wicket: wickets,
        runs,
        oversText: formatBallsToOvers(legalBalls),
        batter: batName || 'Batter',
        text: String(d.outcome_text || '').trim()
      });
    }
  }

  const batters = Array.from(batMap.values()).map((b) => ({
    ...b,
    sr: b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0'
  }));
  const bowlers = Array.from(bowlMap.values()).map((bw) => ({
    ...bw,
    oversText: formatBallsToOvers(bw.legalBalls),
    econ: bw.legalBalls > 0 ? (bw.runs / (bw.legalBalls / 6)).toFixed(2) : '0.00'
  }));

  const overs = groupDeliveriesByOver(deliveries);
  const crr = legalBalls > 0 ? (runs / (legalBalls / 6)).toFixed(2) : '0.00';

  return {
    runs,
    wickets,
    legalBalls,
    oversText: formatBallsToOvers(legalBalls),
    crr,
    extras,
    extrasBreakdown,
    batters,
    bowlers,
    fow,
    overs
  };
}

/**
 * Determines the current batters at the crease (up to 2) and who is currently
 * on strike from ball-by-ball deliveries (accounting for odd runs, end-of-over
 * rotation, dismissals, and Stage 1 pairs rules).
 */
export function getCurrentCreaseBatters(deliveries = [], summary = null, { stage1 = false, fallbackBatters = [] } = {}) {
  const delivs = Array.isArray(deliveries) ? deliveries : [];
  const sum = summary || summarizeDeliveries(delivs);
  const lastSeen = new Map();
  for (let i = 0; i < delivs.length; i++) {
    const name = String(delivs[i]?.batter_name || '').trim();
    if (name) lastSeen.set(name, i);
  }

  const officialByName = new Map();
  if (Array.isArray(fallbackBatters)) {
    for (const fb of fallbackBatters) {
      const nm = String(fb?.name || fb?.player_name || '').trim();
      if (nm) officialByName.set(nm.toLowerCase(), fb);
    }
  }

  const isOffNotOut = (off) => Boolean(
    off && (off.not_out === true || off.dismissed === false || /^not out/i.test(String(off.dismissal || off.status || '')))
  );
  const isOffOut = (off) => Boolean(
    off && (off.not_out === false || (Boolean(off.dismissal) && !/^not out/i.test(String(off.dismissal))))
  );

  const pool = (Array.isArray(sum.batters) ? sum.batters : [])
    .filter((b) => {
      if (stage1) return true;
      const off = officialByName.get(b.name.toLowerCase());
      if (off) {
        if (isOffOut(off)) return false;
        if (isOffNotOut(off)) return true;
      }
      return !b.dismissed;
    })
    .sort((a, b) => (lastSeen.get(b.name) ?? -1) - (lastSeen.get(a.name) ?? -1));

  const active = pool.slice(0, 2).map((b) => {
    const off = officialByName.get(b.name.toLowerCase());
    const runs = off && off.runs !== undefined ? Number(off.runs) || 0 : Number(b.runs) || 0;
    const balls = off && off.balls !== undefined ? Number(off.balls) || 0 : Number(b.balls) || 0;
    const fours = off && off.fours !== undefined ? Number(off.fours) || 0 : Number(b.fours) || 0;
    const sixes = off && off.sixes !== undefined ? Number(off.sixes) || 0 : Number(b.sixes) || 0;
    return {
      name: b.name,
      runs,
      balls,
      fours,
      sixes,
      sr: balls > 0 ? ((runs / balls) * 100).toFixed(1) : '0.0',
      onStrike: false
    };
  });

  if (active.length < 2 && Array.isArray(fallbackBatters) && fallbackBatters.length) {
    const have = new Set(active.map((b) => b.name.toLowerCase()));
    for (const fb of fallbackBatters) {
      if (active.length >= 2) break;
      const name = String(fb?.name || fb?.player_name || '').trim();
      if (!name || have.has(name.toLowerCase())) continue;
      const isNotOut = stage1 || fb.not_out === true || fb.dismissed === false || /^not out/i.test(String(fb.status || ''));
      if (!isNotOut) continue;
      const runs = Number(fb.runs) || 0;
      const balls = Number(fb.balls) || 0;
      active.push({
        name,
        runs,
        balls,
        fours: Number(fb.fours) || 0,
        sixes: Number(fb.sixes) || 0,
        sr: balls > 0 ? ((runs / balls) * 100).toFixed(1) : '0.0',
        onStrike: false
      });
      have.add(name.toLowerCase());
    }
  }

  if (!active.length) return [];

  let strikerName = '';
  if (delivs.length > 0) {
    const lastD = delivs[delivs.length - 1];
    const lastBatter = String(lastD?.batter_name || '').trim();
    const batRuns = Math.max(0, Number(lastD?.batter_runs) || 0);
    const wd = Math.max(0, Number(lastD?.wide_runs) || 0);
    const bye = Math.max(0, Number(lastD?.bye_runs) || 0);
    const lb = Math.max(0, Number(lastD?.leg_bye_runs) || 0);
    const runsCrossed = batRuns + bye + lb + (wd > 1 ? wd - 1 : 0);
    const crossed = (runsCrossed % 2) === 1;
    const latestOv = sum.overs && sum.overs.length ? sum.overs[sum.overs.length - 1] : null;
    const overEnded = Boolean(lastD?.is_legal && latestOv && latestOv.legalBalls > 0 && (latestOv.legalBalls % 6 === 0));
    const swapped = crossed !== overEnded;

    if (!stage1 && lastD?.is_wicket) {
      if (overEnded && active.length >= 1) {
        strikerName = active[0].name;
      }
    } else if (!swapped) {
      if (active.some((b) => b.name === lastBatter)) {
        strikerName = lastBatter;
      }
    } else {
      const partner = active.find((b) => b.name !== lastBatter);
      if (partner) strikerName = partner.name;
    }
  }

  for (const b of active) {
    b.onStrike = Boolean(strikerName && b.name === strikerName);
  }
  active.sort((a, b) => Number(b.onStrike) - Number(a.onStrike));
  return active;
}

export function isStage1MatchFeed(match, inningsRows = []) {
  if (Array.isArray(inningsRows) && inningsRows.some((r) => Boolean(r?.is_stage_1))) {
    return true;
  }
  const hay = `${match?.grade || ''} ${match?.team || ''} ${match?.opponent || ''} ${match?.title || ''}`;
  if (/\b(stage\s*1|s1)\b/i.test(hay)) return true;
  return false;
}

/**
 * Computes display totals for an innings under standard vs Stage 1 junior rules.
 * In Stage 1 pairs cricket, batters are not permanently out; instead, every wicket
 * taken by the bowling side adds +4 bonus runs to that bowling side's team total.
 */
export function computeStage1InningsDisplay({
  stage1 = false,
  inningsNumber = 1,
  innRow = null,
  innSummary = null,
  oppRow = null,
  oppSummary = null
} = {}) {
  const rawScore = innRow && innRow.total_score !== null && innRow.total_score !== undefined
    ? Number(innRow.total_score)
    : Number(innSummary?.runs || 0);
  const rawWickets = innRow && innRow.total_wickets !== null && innRow.total_wickets !== undefined
    ? Number(innRow.total_wickets)
    : Number(innSummary?.wickets || 0);
  // In Stage 1 pairs batting a batter can be dismissed multiple times in an innings,
  // so deliveries.filter(is_wicket) is more accurate than the scorecard's unique wicket count.
  const delivWickets = Number(innSummary?.wickets || 0);
  const ownWicketsLost = stage1 ? Math.max(rawWickets, delivWickets) : rawWickets;

  const oppDelivWickets = Number(oppSummary?.wickets || 0);
  const oppRowWickets = oppRow && oppRow.total_wickets !== null && oppRow.total_wickets !== undefined
    ? Number(oppRow.total_wickets)
    : 0;
  const oppWicketsTaken = stage1 ? Math.max(oppRowWickets, oppDelivWickets) : 0;

  const bonusRuns = stage1 ? oppWicketsTaken * 4 : 0;
  const displayScore = rawScore + bonusRuns;
  const oversText = innRow && innRow.total_overs !== null && innRow.total_overs !== undefined
    ? String(innRow.total_overs)
    : (innSummary?.oversText || '0.0');

  return {
    inningsNumber,
    stage1,
    rawScore,
    bonusRuns,
    oppWicketsTaken,
    ownWicketsLost,
    displayScore,
    oversText
  };
}

export function buildLiveMatchSummaryText(match, inningsRows = [], deliveriesByInnings = new Map()) {
  if (!match) return '';
  const stage1 = isStage1MatchFeed(match, inningsRows);
  const lines = [];
  lines.push(`${match.team || 'Team'} vs ${match.opponent || 'Opposition'}${stage1 ? ' (Stage 1)' : ''}`);
  lines.push(`${match.match_date || ''}${match.round ? ` · Round ${match.round}` : ''}${match.venue ? ` · ${match.venue}` : ''}`);
  if (match.result) lines.push(`Result: ${match.result}`);
  lines.push('');

  const sum1 = summarizeDeliveries(deliveriesByInnings.get(1) || []);
  const sum2 = summarizeDeliveries(deliveriesByInnings.get(2) || []);
  const inn1 = inningsRows.find((r) => Number(r.innings_number) === 1) || null;
  const inn2 = inningsRows.find((r) => Number(r.innings_number) === 2) || null;

  for (const [num, inn, sum, oppRow, oppSum] of [[1, inn1, sum1, inn2, sum2], [2, inn2, sum2, inn1, sum1]]) {
    const delivs = deliveriesByInnings.get(num) || [];
    if (!inn && !delivs.length) continue;
    const disp = computeStage1InningsDisplay({
      stage1,
      inningsNumber: num,
      innRow: inn,
      innSummary: sum,
      oppRow,
      oppSummary: oppSum
    });
    const teamName = inn?.batting_team || (num === 1 ? match.team : match.opponent) || `Innings ${num}`;
    if (stage1) {
      const bonusPart = disp.bonusRuns > 0 ? ` [${disp.rawScore} + ${disp.bonusRuns} bonus from ${disp.oppWicketsTaken}w]` : '';
      lines.push(`${num === 1 ? '1st' : '2nd'} Innings — ${teamName}: ${disp.displayScore} (${disp.oversText} ov)${bonusPart}`);
    } else {
      lines.push(`${num === 1 ? '1st' : '2nd'} Innings — ${teamName}: ${disp.displayScore}/${disp.ownWicketsLost} (${disp.oversText} ov)`);
    }
    if (sum.batters.length) {
      for (const b of sum.batters) {
        lines.push(`  ${b.name}: ${b.runs} (${b.balls}b) ${stage1 ? 'not out' : b.status}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export function getLocalIsoDate(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Classifies a PlayCricket or GameDay match into 'upcoming' | 'live' | 'completed'.
 */
export function classifyMatchState(match, { feed = null, watchControl = null, todayIso = getLocalIsoDate() } = {}) {
  if (!match) {
    return { state: 'upcoming', label: 'Upcoming', badgeClass: 'pill-accent' };
  }
  const resText = String(match.result || '').trim();
  const isFinalResult = Boolean(resText && !/^(upcoming|scheduled|fixture|tbc|in progress|live)$/i.test(resText));
  if (isFinalResult) {
    return { state: 'completed', label: 'Completed', badgeClass: 'pill-muted' };
  }

  const wcStatus = String(watchControl?.status || '').toLowerCase();
  const wcActive = wcStatus === 'watching' || wcStatus === 'starting';
  const wcMatchesThis = wcActive && (
    (watchControl?.matchId && match.match_id && String(watchControl.matchId) === String(match.match_id))
    || (!watchControl?.matchId && watchControl?.team && match.team && String(watchControl.team).toLowerCase() === String(match.team).toLowerCase() && match.match_date === todayIso)
  );
  if (wcMatchesThis) {
    return { state: 'live', label: 'Live', badgeClass: 'pill-batting' };
  }

  const mDate = String(match.match_date || '').slice(0, 10);
  if (mDate && mDate > todayIso) {
    return { state: 'upcoming', label: 'Upcoming', badgeClass: 'pill-accent' };
  }

  const hasDeliveries = Boolean(feed && Array.isArray(feed.deliveries) && feed.deliveries.length > 0);
  const hasInningsData = Boolean(
    feed && Array.isArray(feed.innings) && feed.innings.some((r) => Number(r.total_score) > 0 || Number(r.total_wickets) > 0 || Number(r.total_overs) > 0)
  );
  if (hasDeliveries || hasInningsData) {
    if (!mDate || mDate >= todayIso) {
      return { state: 'live', label: 'Live', badgeClass: 'pill-batting' };
    }
    return { state: 'completed', label: 'Completed', badgeClass: 'pill-muted' };
  }

  if (match.isLocalGameDay) {
    if (String(match.status || '').toLowerCase() === 'live') {
      return { state: 'live', label: 'Live', badgeClass: 'pill-batting' };
    }
    if (String(match.status || '').toLowerCase() === 'completed') {
      return { state: 'completed', label: 'Completed', badgeClass: 'pill-muted' };
    }
    return { state: 'upcoming', label: 'Upcoming', badgeClass: 'pill-accent' };
  }

  if (!mDate || mDate >= todayIso) {
    return { state: 'upcoming', label: 'Upcoming', badgeClass: 'pill-accent' };
  }
  return { state: 'completed', label: 'Completed', badgeClass: 'pill-muted' };
}

/**
 * Merges PlayCricket matches with upcoming local GameDay fixtures, classifies
 * each match, and sorts: Live first -> soonest Upcoming -> most recent Completed.
 */
export function mergeAndSortLiveMatches(pcMatches = [], gameDays = [], { teamName = '', watchControl = null, todayIso = getLocalIsoDate() } = {}) {
  const list = (Array.isArray(pcMatches) ? pcMatches : []).map((m) => ({
    ...m,
    _matchState: classifyMatchState(m, { watchControl, todayIso })
  }));

  const seenDateOpp = new Set(
    list.map((m) => `${String(m.match_date || '').slice(0, 10)}|${String(m.opponent || '').trim().toLowerCase()}`)
  );

  for (const gd of (Array.isArray(gameDays) ? gameDays : [])) {
    if (!gd) continue;
    const dt = String(gd.date || '').slice(0, 10);
    const opp = String(gd.opponent || '').trim() || 'Opposition';
    const key = `${dt}|${opp.toLowerCase()}`;
    if (seenDateOpp.has(key)) continue;
    if (dt && dt < todayIso && String(gd.status || '').toLowerCase() !== 'live') continue;
    const synth = {
      id: `gd:${gd.id}`,
      match_id: null,
      season: '',
      team: teamName || '',
      opponent: opp,
      grade: gd.formatId || '',
      round: gd.round || null,
      match_date: dt,
      date_display: dt,
      result: '',
      venue: gd.venue || '',
      status: gd.status || 'upcoming',
      isLocalGameDay: true
    };
    synth._matchState = classifyMatchState(synth, { watchControl, todayIso });
    list.push(synth);
    seenDateOpp.add(key);
  }

  // Sort all matches newest -> oldest (descending by date)
  list.sort((a, b) => {
    const da = String(a.match_date || '0000-00-00');
    const db = String(b.match_date || '0000-00-00');
    if (da !== db) return db.localeCompare(da);
    return Number(b.round || 0) - Number(a.round || 0);
  });

  const upcomingList = list.filter((m) => m._matchState?.state === 'upcoming');
  const defaultMatch = list.find((m) => m._matchState?.state === 'live')
    || (upcomingList.length ? upcomingList[upcomingList.length - 1] : null)
    || list[0]
    || null;

  return {
    matches: list,
    defaultMatchId: defaultMatch ? defaultMatch.id : ''
  };
}

/**
 * Returns the active/most recent bowler and their figures (preferring official
 * player_match_stats when present, falling back to delivery summary).
 */
export function getCurrentBowler(deliveries = [], summary = null, { fallbackBowlers = [] } = {}) {
  const delivs = Array.isArray(deliveries) ? deliveries : [];
  const sum = summary || summarizeDeliveries(delivs);
  let name = '';
  for (let i = delivs.length - 1; i >= 0; i--) {
    const bn = String(delivs[i]?.bowler_name || '').trim();
    if (bn) {
      name = bn;
      break;
    }
  }
  if (!name && Array.isArray(sum.bowlers) && sum.bowlers.length) {
    name = sum.bowlers[sum.bowlers.length - 1].name;
  }
  if (!name) return null;

  const off = (Array.isArray(fallbackBowlers) ? fallbackBowlers : []).find(
    (bw) => String(bw?.player_name || bw?.name || '').trim().toLowerCase() === name.toLowerCase()
  );
  if (off) {
    const balls = Number(off.balls_bowled) || 0;
    const runs = Number(off.runs_conceded ?? off.runs) || 0;
    const wickets = Number(off.wickets) || 0;
    const maidens = Number(off.maidens) || 0;
    return {
      name: String(off.player_name || off.name || name).trim(),
      oversText: off.oversText || formatBallsToOvers(balls),
      maidens,
      runs,
      wickets,
      econ: off.econ || (balls > 0 ? (runs / (balls / 6)).toFixed(2) : '0.00')
    };
  }

  const fromSum = (Array.isArray(sum.bowlers) ? sum.bowlers : []).find(
    (bw) => String(bw.name || '').trim().toLowerCase() === name.toLowerCase()
  );
  if (!fromSum) return null;
  const maidens = (Array.isArray(sum.overs) ? sum.overs : []).filter(
    (ov) => String(ov.bowler || '').trim().toLowerCase() === name.toLowerCase() && ov.legalBalls >= 6 && ov.runs === 0
  ).length;
  return {
    name: fromSum.name,
    oversText: fromSum.oversText,
    maidens,
    runs: Number(fromSum.runs) || 0,
    wickets: Number(fromSum.wickets) || 0,
    econ: fromSum.econ || '0.00'
  };
}

/**
 * Infers scheduled overs per innings from match grade / format metadata.
 * Returns null if the format cannot be determined reliably.
 */
export function inferScheduledOvers(match, { stage1 = false } = {}) {
  const hay = `${match?.grade || ''} ${match?.competition_level || ''} ${match?.team || ''}`;
  const mExplicit = hay.match(/\b(\d{2})\s*(?:ov|over|overs)\b/i);
  if (mExplicit) {
    const n = Number(mExplicit[1]);
    if (n >= 10 && n <= 60) return n;
  }
  if (/\b(t20|twenty20)\b/i.test(hay)) return 20;
  if (stage1 || /\b(stage\s*1|s1)\b/i.test(hay)) return 20;
  if (/\b(one\s*day|limited[\s-]*overs|50[\s-]*over)\b/i.test(hay)) return 50;
  return null;
}

/**
 * Computes broadcast-style live insights: current partnership, last wicket,
 * last 3 overs momentum, extras breakdown text, and chase RRR/balls remaining.
 */
export function computeLiveMatchInsights(deliveries = [], summary = null, {
  stage1 = false,
  creaseBatters = [],
  innRow = null,
  match = null,
  fallbackBatters = []
} = {}) {
  const delivs = Array.isArray(deliveries) ? deliveries : [];
  const sum = summary || summarizeDeliveries(delivs);

  // Partnership
  let partnership = null;
  let lastWktIdx = -1;
  for (let i = delivs.length - 1; i >= 0; i--) {
    if (delivs[i]?.is_wicket) {
      lastWktIdx = i;
      break;
    }
  }
  if (stage1 && Array.isArray(creaseBatters) && creaseBatters.length) {
    const runs = creaseBatters.reduce((acc, b) => acc + (Number(b.runs) || 0), 0);
    const balls = creaseBatters.reduce((acc, b) => acc + (Number(b.balls) || 0), 0);
    partnership = { runs, balls, label: 'Current Pair' };
  } else if (delivs.length) {
    const seg = delivs.slice(lastWktIdx + 1);
    if (seg.length) {
      let pRuns = 0;
      let pBalls = 0;
      for (const d of seg) {
        pRuns += (Number(d.batter_runs) || 0) + (Number(d.wide_runs) || 0) + (Number(d.no_ball_runs) || 0) + (Number(d.bye_runs) || 0) + (Number(d.leg_bye_runs) || 0);
        if (d.is_legal) pBalls += 1;
      }
      partnership = { runs: pRuns, balls: pBalls, label: 'Partnership' };
    }
  }

  // Last wicket (reconcile non-striker run-outs when striker is officially not out)
  let lastWicket = null;
  if (Array.isArray(sum.fow) && sum.fow.length) {
    const fw = sum.fow[sum.fow.length - 1];
    const officialByName = new Map();
    if (Array.isArray(fallbackBatters)) {
      for (const fb of fallbackBatters) {
        const nm = String(fb?.name || fb?.player_name || '').trim();
        if (nm) officialByName.set(nm.toLowerCase(), fb);
      }
    }
    const isOffNotOut = (off) => Boolean(
      off && (off.not_out === true || off.dismissed === false || /^not out/i.test(String(off.dismissal || off.status || '')))
    );
    const isOffOut = (off) => Boolean(
      off && (off.not_out === false || (Boolean(off.dismissal) && !/^not out/i.test(String(off.dismissal))))
    );

    let wktBatter = String(fw.batter || '').trim();
    const fwOff = officialByName.get(wktBatter.toLowerCase());
    if (!stage1 && fwOff && isOffNotOut(fwOff) && officialByName.size > 0) {
      // Striker was not out -> non-striker was run out on this delivery.
      // Scan backwards from lastWktIdx for the partner at the crease who is officially out.
      const scanStart = lastWktIdx >= 0 ? lastWktIdx : delivs.length - 1;
      let resolvedName = '';
      for (let i = scanStart; i >= 0; i--) {
        const cand = String(delivs[i]?.batter_name || '').trim();
        if (!cand || cand.toLowerCase() === wktBatter.toLowerCase()) continue;
        const cOff = officialByName.get(cand.toLowerCase());
        if (cOff && isOffOut(cOff)) {
          resolvedName = cand;
          break;
        }
      }
      if (!resolvedName) {
        const runOutFb = fallbackBatters.find(
          (fb) => isOffOut(fb) && /run\s*out/i.test(String(fb.dismissal || fb.status || ''))
        );
        if (runOutFb) resolvedName = String(runOutFb.name || runOutFb.player_name || '').trim();
      }
      if (resolvedName) wktBatter = resolvedName;
    }

    const offRec = officialByName.get(wktBatter.toLowerCase());
    const batRec = (Array.isArray(sum.batters) ? sum.batters : []).find(
      (b) => String(b.name || '').trim().toLowerCase() === wktBatter.toLowerCase()
    );
    lastWicket = {
      batter: wktBatter,
      runs: offRec && offRec.runs !== undefined ? Number(offRec.runs) || 0 : (batRec ? Number(batRec.runs) || 0 : null),
      balls: offRec && offRec.balls !== undefined ? Number(offRec.balls) || 0 : (batRec ? Number(batRec.balls) || 0 : null),
      oversText: fw.oversText,
      teamScore: fw.runs,
      wicketNum: fw.wicket
    };
  }

  // Last 3 overs momentum
  let recent3 = null;
  if (Array.isArray(sum.overs) && sum.overs.length) {
    const slice = sum.overs.slice(-3);
    const r = slice.reduce((acc, o) => acc + (Number(o.runs) || 0), 0);
    const w = slice.reduce((acc, o) => acc + (Number(o.wickets) || 0), 0);
    recent3 = { overs: slice.length, runs: r, wickets: w };
  }

  // Extras breakdown
  const hasInnExt = innRow && (
    innRow.wides !== null && innRow.wides !== undefined
    || innRow.no_balls !== null && innRow.no_balls !== undefined
    || innRow.byes !== null && innRow.byes !== undefined
    || innRow.leg_byes !== null && innRow.leg_byes !== undefined
  );
  const wd = hasInnExt ? Number(innRow.wides || 0) : Number(sum.extrasBreakdown?.wd || 0);
  const nb = hasInnExt ? Number(innRow.no_balls || 0) : Number(sum.extrasBreakdown?.nb || 0);
  const b = hasInnExt ? Number(innRow.byes || 0) : Number(sum.extrasBreakdown?.b || 0);
  const lb = hasInnExt ? Number(innRow.leg_byes || 0) : Number(sum.extrasBreakdown?.lb || 0);
  const extParts = [
    wd > 0 ? `w ${wd}` : '',
    nb > 0 ? `nb ${nb}` : '',
    b > 0 ? `b ${b}` : '',
    lb > 0 ? `lb ${lb}` : ''
  ].filter(Boolean);

  const scheduledOvers = inferScheduledOvers(match, { stage1 });

  return {
    partnership,
    lastWicket,
    recent3,
    extrasDetailText: extParts.join(', '),
    scheduledOvers
  };
}

/**
 * Builds cumulative over-by-over points for an inline SVG Score Worm.
 */
export function buildWormSeries(summary = null) {
  const overs = Array.isArray(summary?.overs) ? summary.overs : [];
  if (!overs.length) return [];
  const pts = [{ over: 0, runs: 0, wickets: 0, overWickets: 0 }];
  let cumRuns = 0;
  let cumWkts = 0;
  for (const ov of overs) {
    cumRuns += Number(ov.runs) || 0;
    const ow = Number(ov.wickets) || 0;
    cumWkts += ow;
    pts.push({
      over: Number(ov.overNumber) || pts.length,
      runs: cumRuns,
      wickets: cumWkts,
      overWickets: ow
    });
  }
  return pts;
}

export async function fetchTeamPlayCricketMatches(teamName, limit = 25) {
  const cleanTeam = String(teamName || '').trim();
  if (!cleanTeam) return [];
  const res = await supabase
    .from('matches')
    .select('id, match_id, season, team, opponent, grade, competition_level, round, match_date, date_display, result, venue, toss')
    .eq('team', cleanTeam)
    .order('match_date', { ascending: false })
    .limit(limit);
  if (!res.error) return Array.isArray(res.data) ? res.data : [];
  // Safe fallback if toss column does not exist in an older schema
  const fb = await supabase
    .from('matches')
    .select('id, match_id, season, team, opponent, grade, competition_level, round, match_date, date_display, result, venue')
    .eq('team', cleanTeam)
    .order('match_date', { ascending: false })
    .limit(limit);
  if (fb.error) throw fb.error;
  return Array.isArray(fb.data) ? fb.data : [];
}

/**
 * Fetches the unique list of players who have played for `teamName` in its
 * latest season (from public.player_match_stats), sorted alphabetically.
 */
export async function fetchTeamSeasonRoster(teamName) {
  const cleanTeam = String(teamName || '').trim();
  if (!cleanTeam) return [];
  const { data, error } = await supabase
    .from('player_match_stats')
    .select('player_name, season')
    .eq('team', cleanTeam)
    .order('season', { ascending: false })
    .limit(500);
  if (error || !Array.isArray(data) || !data.length) return [];
  const latestSeason = String(data[0]?.season || '').trim();
  const seen = new Set();
  const names = [];
  for (const row of data) {
    if (latestSeason && String(row?.season || '').trim() !== latestSeason) continue;
    const nm = String(row?.player_name || '').trim();
    const low = nm.toLowerCase();
    if (!nm || seen.has(low)) continue;
    seen.add(low);
    names.push(nm);
  }
  return names.sort((a, b) => a.localeCompare(b));
}

export async function fetchLiveMatchFeed(matchKey) {
  const cleanKey = String(matchKey || '').trim();
  if (!cleanKey) {
    return { innings: [], deliveries: [], playerStats: [] };
  }
  const [innRes, delRes, pmsRes] = await Promise.all([
    supabase
      .from('innings')
      .select('match_key, innings_number, season, batting_team, bowling_team, total_score, total_wickets, total_overs, byes, leg_byes, wides, no_balls, penalty_extras, total_extras, is_stage_1')
      .eq('match_key', cleanKey)
      .order('innings_number', { ascending: true }),
    supabase
      .from('deliveries')
      .select('match_key, innings_number, seq, over_number, ball_label, score_after, bowler_name, bowler_type, batter_name, batter_runs, wide_runs, no_ball_runs, bye_runs, leg_bye_runs, extras, is_legal, is_wicket, outcome_text')
      .eq('match_key', cleanKey)
      .order('innings_number', { ascending: true })
      .order('seq', { ascending: true })
      .limit(1200),
    supabase
      .from('player_match_stats')
      .select('player_name, team, batted, batting_order, not_out, runs, balls, fours, sixes, dismissal, bowled, balls_bowled, maidens, runs_conceded, wickets, wides, no_balls')
      .eq('match_key', cleanKey)
      .limit(100)
  ]);

  if (innRes.error && delRes.error && pmsRes.error) {
    throw innRes.error;
  }

  return {
    innings: !innRes.error && Array.isArray(innRes.data) ? innRes.data : [],
    deliveries: !delRes.error && Array.isArray(delRes.data) ? delRes.data : [],
    playerStats: !pmsRes.error && Array.isArray(pmsRes.data) ? pmsRes.data : []
  };
}

/**
 * Evaluates an ordered list of planned bowling spells against actual live overs
 * bowled so far, computing per-spell status ('done' | 'active' | 'upcoming'),
 * per-bowler quota checks, and remaining unassigned innings overs.
 */
export function computeBowlingSpellsPlan({
  spells = [],
  totalOvers = 20,
  maxOversPerBowler = 4,
  bowledBallsByBowler = new Map()
} = {}) {
  const safeTotalOvers = Math.max(1, Number(totalOvers) || 20);
  const safeMaxOvers = Math.max(1, Number(maxOversPerBowler) || 4);
  const totalBalls = safeTotalOvers * 6;
  const maxBowlerBalls = safeMaxOvers * 6;

  const actualMap = new Map();
  if (bowledBallsByBowler instanceof Map) {
    for (const [k, v] of bowledBallsByBowler.entries()) {
      const low = String(k || '').trim().toLowerCase();
      if (low) actualMap.set(low, Math.max(0, Math.floor(Number(v) || 0)));
    }
  } else if (bowledBallsByBowler && typeof bowledBallsByBowler === 'object') {
    for (const [k, v] of Object.entries(bowledBallsByBowler)) {
      const low = String(k || '').trim().toLowerCase();
      if (low) actualMap.set(low, Math.max(0, Math.floor(Number(v) || 0)));
    }
  }

  let totalBowledBalls = 0;
  for (const v of actualMap.values()) totalBowledBalls += v;

  const remainingToConsume = new Map(actualMap);
  const bowlerPlannedBalls = new Map();
  const spellRows = [];
  let plannedRemainingBalls = 0;
  let totalPlannedBalls = 0;

  for (const s of (Array.isArray(spells) ? spells : [])) {
    if (!s || !String(s.bowler || '').trim()) continue;
    const bowler = String(s.bowler).trim();
    const low = bowler.toLowerCase();
    const overs = Math.max(1, Math.floor(Number(s.overs) || 1));
    const plannedBalls = overs * 6;
    const availBowled = remainingToConsume.get(low) || 0;
    const bowledBalls = Math.min(plannedBalls, availBowled);
    remainingToConsume.set(low, Math.max(0, availBowled - bowledBalls));
    const remainingBalls = Math.max(0, plannedBalls - bowledBalls);
    const status = bowledBalls >= plannedBalls ? 'done' : bowledBalls > 0 ? 'active' : 'upcoming';

    bowlerPlannedBalls.set(low, (bowlerPlannedBalls.get(low) || 0) + plannedBalls);
    totalPlannedBalls += plannedBalls;
    plannedRemainingBalls += remainingBalls;

    spellRows.push({
      id: s.id || `sp_${spellRows.length + 1}`,
      bowler,
      overs,
      plannedBalls,
      bowledBalls,
      bowledText: formatBallsToOvers(bowledBalls),
      remainingBalls,
      remainingText: formatBallsToOvers(remainingBalls),
      status
    });
  }

  const bowlerTotals = new Map();
  const allBowlerKeys = new Set([...actualMap.keys(), ...bowlerPlannedBalls.keys()]);
  for (const low of allBowlerKeys) {
    const actual = actualMap.get(low) || 0;
    const planned = bowlerPlannedBalls.get(low) || 0;
    const effective = Math.max(actual, planned);
    bowlerTotals.set(low, {
      bowledBalls: actual,
      plannedBalls: planned,
      effectiveBalls: effective,
      overQuota: effective > maxBowlerBalls
    });
  }

  for (const row of spellRows) {
    const bt = bowlerTotals.get(row.bowler.toLowerCase());
    row.bowlerOverQuota = Boolean(bt?.overQuota);
    row.bowlerEffectiveOversText = formatBallsToOvers(bt?.effectiveBalls || row.plannedBalls);
  }

  const inningsRemainingBalls = Math.max(0, totalBalls - totalBowledBalls);
  const accountedBalls = totalBowledBalls + plannedRemainingBalls;
  const unassignedBalls = totalBalls - accountedBalls; // >0 to fill, 0 exact, <0 over-allocated

  return {
    totalOvers: safeTotalOvers,
    maxOversPerBowler: safeMaxOvers,
    totalBalls,
    totalBowledBalls,
    totalBowledText: formatBallsToOvers(totalBowledBalls),
    totalPlannedBalls,
    totalPlannedText: formatBallsToOvers(totalPlannedBalls),
    inningsRemainingBalls,
    inningsRemainingText: formatBallsToOvers(inningsRemainingBalls),
    plannedRemainingBalls,
    plannedRemainingText: formatBallsToOvers(plannedRemainingBalls),
    unassignedBalls,
    unassignedText: formatBallsToOvers(Math.abs(unassignedBalls)),
    overAllocated: unassignedBalls < 0,
    spells: spellRows,
    bowlerTotals
  };
}
