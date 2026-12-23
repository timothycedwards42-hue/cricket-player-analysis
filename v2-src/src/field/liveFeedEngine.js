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

export function buildLiveMatchSummaryText(match, inningsRows = [], deliveriesByInnings = new Map()) {
  if (!match) return '';
  const lines = [];
  lines.push(`${match.team || 'Team'} vs ${match.opponent || 'Opposition'}`);
  lines.push(`${match.match_date || ''}${match.round ? ` · Round ${match.round}` : ''}${match.venue ? ` · ${match.venue}` : ''}`);
  if (match.result) lines.push(`Result: ${match.result}`);
  lines.push('');

  for (const num of [1, 2]) {
    const inn = inningsRows.find((r) => Number(r.innings_number) === num);
    const delivs = deliveriesByInnings.get(num) || [];
    if (!inn && !delivs.length) continue;
    const sum = summarizeDeliveries(delivs);
    const teamName = inn?.batting_team || (num === 1 ? match.team : match.opponent) || `Innings ${num}`;
    const score = inn && inn.total_score !== null && inn.total_score !== undefined ? inn.total_score : sum.runs;
    const wkts = inn && inn.total_wickets !== null && inn.total_wickets !== undefined ? inn.total_wickets : sum.wickets;
    const overs = inn && inn.total_overs !== null && inn.total_overs !== undefined ? String(inn.total_overs) : sum.oversText;
    lines.push(`${num === 1 ? '1st' : '2nd'} Innings — ${teamName}: ${score}/${wkts} (${overs} ov)`);
    if (sum.batters.length) {
      for (const b of sum.batters) {
        lines.push(`  ${b.name}: ${b.runs} (${b.balls}b) ${b.status}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export async function fetchTeamPlayCricketMatches(teamName, limit = 25) {
  const cleanTeam = String(teamName || '').trim();
  if (!cleanTeam) return [];
  const { data, error } = await supabase
    .from('matches')
    .select('id, match_id, season, team, opponent, grade, competition_level, round, match_date, date_display, result, venue')
    .eq('team', cleanTeam)
    .order('match_date', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return Array.isArray(data) ? data : [];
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
