import { runExplorerReadonlySql } from './matchExplorerData.js';

function sqlStr(val) {
  return `'${String(val || '').replace(/'/g, "''")}'`;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function median(values) {
  const arr = (Array.isArray(values) ? values : [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);
  if (!arr.length) return null;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function percentileRank(values, target, { lowerIsBetter = false } = {}) {
  const arr = (Array.isArray(values) ? values : [])
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));
  const t = Number(target);
  if (!arr.length || !Number.isFinite(t)) return null;
  if (arr.length === 1) return 50;
  let betterOrEqual = 0;
  for (const v of arr) {
    if (lowerIsBetter ? v >= t : v <= t) betterOrEqual += 1;
  }
  return Math.max(0, Math.min(100, Math.round((betterOrEqual / arr.length) * 100)));
}

function oversToDecimal(oversVal) {
  const o = Number(oversVal) || 0;
  const whole = Math.floor(o);
  const balls = Math.round((o - whole) * 10);
  return whole + (Math.min(5, Math.max(0, balls)) / 6);
}

const analyticsCache = new Map();

export function clearTeamAnalyticsCache() {
  analyticsCache.clear();
}

function canonicalGradeSql(alias = 'm') {
  const txt = `lower(trim(COALESCE(${alias}.grade, '') || ' ' || COALESCE(${alias}.team, '')))`;
  const isRep = `lower(trim(COALESCE(${alias}.competition_level, ''))) = 'rep'`;
  return `(CASE
    WHEN ${isRep} AND (
      ${txt} ~ '(creak|creek)'
      OR (${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*13s?|13s)($|[^a-z0-9])|(^|[^a-z0-9])13[/-]' AND ${txt} ~ '(div[[:space:]]*2|[/-][[:space:]]*2($|[^0-9]))')
    ) THEN 'U13 Rep Div 2 (Creak Shield)'
    WHEN ${isRep} AND (
      ${txt} ~ '(^|[^a-z0-9])gee($|[^a-z0-9])'
      OR ${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*13s?|13s)($|[^a-z0-9])|(^|[^a-z0-9])13[/-]'
    ) THEN 'U13 Rep Div 1 (Gee Shield)'
    WHEN ${isRep} AND (
      ${txt} ~ 'colin[[:space:]]+cooper'
      OR ${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*11s?|11s)($|[^a-z0-9])|(^|[^a-z0-9])11[/-]'
    ) THEN 'U11 Rep (Colin Cooper Cup)'
    WHEN ${isRep} AND (
      ${txt} ~ 'cawsey'
      OR ${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*12s?|12s)($|[^a-z0-9])|(^|[^a-z0-9])12[/-]'
    ) THEN 'U12 Rep (Cawsey Shield)'
    WHEN ${isRep} AND (
      ${txt} ~ '(^|[^a-z0-9])moore($|[^a-z0-9])'
      OR ${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*14s?|14s)($|[^a-z0-9])|(^|[^a-z0-9])14[/-]'
    ) THEN 'U14 Rep (Moore Shield)'
    WHEN ${isRep} AND (
      ${txt} ~ 'weblin'
      OR ${txt} ~ '(^|[^a-z0-9])(u[[:space:]]*15s?|15s)($|[^a-z0-9])|(^|[^a-z0-9])15[/-]'
    ) THEN 'U15 Rep (Weblin Shield)'
    ELSE COALESCE(${alias}.grade, '')
  END)`;
}

function buildCohortWhereClause(scope, ctx, alias = 'm') {
  const parts = [];
  if (ctx.season && ctx.season !== 'all') {
    parts.push(`${alias}.season = ${sqlStr(ctx.season)}`);
  }
  if (scope === 'grade' && ctx.grade) {
    parts.push(`${canonicalGradeSql(alias)} = ${sqlStr(ctx.grade)}`);
  } else if (scope === 'level' && ctx.competitionLevel) {
    parts.push(`${alias}.competition_level = ${sqlStr(ctx.competitionLevel)}`);
  }
  // Exclude unplayed / upcoming rows where result is blank if needed? No — innings/deliveries/pms already only exist for played matches.
  return parts.length ? parts.join(' AND ') : '1=1';
}

/**
 * Fetches all 6 visual analytics datasets + cohort benchmarks for a team & season.
 * cohortScope: 'grade' | 'level' | 'season'
 */
export async function fetchTeamAnalyticsBundle({
  teamName = '',
  season = 'all',
  cohortScope = 'grade',
  forceRefresh = false
} = {}) {
  const cleanTeam = String(teamName || '').trim();
  const cleanSeason = String(season || 'all').trim() || 'all';
  if (!cleanTeam) {
    throw new Error('Select a PlayCricket team to view visual analytics.');
  }

  const cacheKey = `${cleanTeam.toLowerCase()}|${cleanSeason}|${cohortScope}`;
  if (!forceRefresh && analyticsCache.has(cacheKey)) {
    return analyticsCache.get(cacheKey);
  }

  const teamLit = sqlStr(cleanTeam);
  const seasonFilterM = cleanSeason !== 'all' ? `AND m.season = ${sqlStr(cleanSeason)}` : '';
  const canonGradeM = canonicalGradeSql('m');

  // Step 1: Discover team's grade (fuzzy-normalized for Rep shields), competition_level, scorecard team aliases, and grade cohort size
  const metaSql = `
    WITH my_m AS (
      SELECT
        m.id,
        ${canonGradeM} AS grade,
        m.competition_level,
        m.season,
        lower(trim(COALESCE(m.opponent, ''))) AS opp_low
      FROM public.matches m
      WHERE lower(trim(m.team)) = lower(trim(${teamLit}))
        ${seasonFilterM}
        AND EXISTS (SELECT 1 FROM public.innings i WHERE i.match_key = m.id)
    ),
    grade_summary AS (
      SELECT grade, competition_level, season, COUNT(*)::int AS match_cnt
      FROM my_m
      GROUP BY grade, competition_level, season
      ORDER BY match_cnt DESC, season DESC
      LIMIT 1
    ),
    alias_hits AS (
      SELECT i.batting_team AS sc_name, COUNT(*)::int AS cnt
      FROM public.innings i
      JOIN my_m ON my_m.id = i.match_key
      WHERE i.batting_team IS NOT NULL AND trim(i.batting_team) <> ''
        AND lower(trim(i.batting_team)) <> my_m.opp_low
        AND (my_m.opp_low = '' OR position(my_m.opp_low IN lower(trim(i.batting_team))) = 0)
        AND (my_m.opp_low = '' OR position(lower(trim(i.batting_team)) IN my_m.opp_low) = 0)
      GROUP BY i.batting_team
      ORDER BY cnt DESC
      LIMIT 10
    ),
    grade_peers AS (
      SELECT COUNT(DISTINCT lower(trim(m.team)))::int AS team_cnt
      FROM public.matches m
      JOIN grade_summary gs ON ${canonGradeM} = gs.grade AND m.season = gs.season
      WHERE m.team IS NOT NULL AND trim(m.team) <> ''
        AND EXISTS (SELECT 1 FROM public.innings i WHERE i.match_key = m.id)
    ),
    match_max_ov AS (
      SELECT my_m.id, MAX(COALESCE(i.total_overs, 0))::numeric AS max_ov
      FROM my_m
      JOIN public.innings i ON i.match_key = my_m.id
      GROUP BY my_m.id
    ),
    format_hits AS (
      SELECT
        CASE
          WHEN max_ov >= 45 THEN 50
          WHEN max_ov >= 35 THEN 40
          WHEN max_ov >= 25 THEN 30
          ELSE 20
        END AS fmt_overs,
        COUNT(*)::int AS cnt
      FROM match_max_ov
      WHERE max_ov > 0
      GROUP BY fmt_overs
      ORDER BY cnt DESC, fmt_overs DESC
      LIMIT 1
    )
    SELECT
      (SELECT row_to_json(grade_summary) FROM grade_summary) AS top_meta,
      (SELECT COALESCE(json_agg(alias_hits), '[]'::json) FROM alias_hits) AS aliases,
      (SELECT COALESCE(team_cnt, 0) FROM grade_peers) AS grade_team_cnt,
      (SELECT COALESCE(fmt_overs, 20) FROM format_hits) AS dominant_overs
  `;
  const metaRows = await runExplorerReadonlySql(metaSql, 1);
  const metaPack = metaRows[0] || {};
  const topMeta = metaPack.top_meta || {};
  const resolvedSeason = cleanSeason !== 'all' ? cleanSeason : (topMeta.season || 'all');
  const resolvedGrade = String(topMeta.grade || '').trim();
  const resolvedLevel = String(topMeta.competition_level || '').trim();
  const gradeTeamCnt = num(metaPack.grade_team_cnt, 0);
  const dominantOvers = num(metaPack.dominant_overs, 20);

  const phaseSchema = dominantOvers >= 50
    ? {
        formatOvers: 50,
        subtitle: '50-Over Format · Overs 1–10 · 11–25 · 26–40 · 41+',
        buckets: [
          { key: '1-10', label: 'Overs 1–10', max: 10 },
          { key: '11-25', label: 'Overs 11–25', max: 25 },
          { key: '26-40', label: 'Overs 26–40', max: 40 },
          { key: '41+', label: 'Overs 41+', max: null }
        ]
      }
    : dominantOvers >= 40
      ? {
          formatOvers: 40,
          subtitle: '40-Over Format · Overs 1–8 · 9–20 · 21–32 · 33+',
          buckets: [
            { key: '1-8', label: 'Overs 1–8', max: 8 },
            { key: '9-20', label: 'Overs 9–20', max: 20 },
            { key: '21-32', label: 'Overs 21–32', max: 32 },
            { key: '33+', label: 'Overs 33+', max: null }
          ]
        }
      : dominantOvers >= 30
        ? {
            formatOvers: 30,
            subtitle: '30-Over Format · Overs 1–6 · 7–15 · 16–24 · 25+',
            buckets: [
              { key: '1-6', label: 'Overs 1–6', max: 6 },
              { key: '7-15', label: 'Overs 7–15', max: 15 },
              { key: '16-24', label: 'Overs 16–24', max: 24 },
              { key: '25+', label: 'Overs 25+', max: null }
            ]
          }
        : {
            formatOvers: 20,
            subtitle: '20-Over Format · Overs 1–5 · 6–10 · 11–15 · 16+',
            buckets: [
              { key: '1-5', label: 'Overs 1–5', max: 5 },
              { key: '6-10', label: 'Overs 6–10', max: 10 },
              { key: '11-15', label: 'Overs 11–15', max: 15 },
              { key: '16+', label: 'Overs 16+', max: null }
            ]
          };

  // Build exact set of PlayCricket scorecard team names used by this team in innings & deliveries
  const rawAliases = Array.isArray(metaPack.aliases) ? metaPack.aliases : [];
  const maxAliasCnt = rawAliases.length ? num(rawAliases[0]?.cnt, 1) : 0;
  const aliasSet = new Set([cleanTeam.toLowerCase()]);
  rawAliases.forEach((a, idx) => {
    const nm = String(a?.sc_name || '').trim().toLowerCase();
    const cnt = num(a?.cnt, 0);
    if (!nm) return;
    // Keep the top scorecard name and any variant appearing >= 2 times (or matching max count)
    if (idx === 0 || cnt >= 2 || cnt === maxAliasCnt) {
      aliasSet.add(nm);
    }
  });
  const aliasSqlList = Array.from(aliasSet).map((s) => sqlStr(s)).join(', ');
  const isMyTeamSql = (col) => `lower(trim(COALESCE(${col}, ''))) IN (${aliasSqlList})`;

  // If user asked for 'grade' but team has no grade metadata OR the grade only contains 1 team (e.g. Rep team-specific grades), fall back to level/season
  let effectiveScope = cohortScope;
  if (effectiveScope === 'grade' && (!resolvedGrade || gradeTeamCnt <= 1)) {
    effectiveScope = resolvedLevel ? 'level' : 'season';
  } else if (effectiveScope === 'level' && !resolvedLevel) {
    effectiveScope = 'season';
  }

  const isStage1 = /\b(stage\s*1|s1|u\s*9|u\s*10|u\s*11)\b/i.test(`${cleanTeam} ${resolvedGrade}`);

  const ctx = {
    teamName: cleanTeam,
    season: resolvedSeason,
    grade: resolvedGrade,
    competitionLevel: resolvedLevel,
    gradeTeamCnt,
    isStage1,
    formatOvers: phaseSchema.formatOvers,
    phaseSubtitle: phaseSchema.subtitle,
    requestedScope: cohortScope,
    effectiveScope,
    cohortLabel: effectiveScope === 'grade'
      ? `${resolvedGrade} (${resolvedSeason})`
      : effectiveScope === 'level'
        ? `All ${resolvedLevel.toUpperCase()} (${resolvedSeason})`
        : `All Teams (${resolvedSeason === 'all' ? 'All Seasons' : resolvedSeason})`
  };

  const cohortWhere = buildCohortWhereClause(effectiveScope, ctx, 'm');
  const cohortMatchesCte = `
    SELECT DISTINCT ON (COALESCE(NULLIF(trim(m.match_id), ''), m.id))
      m.id, m.season, m.grade, m.competition_level
    FROM public.matches m
    WHERE ${cohortWhere}
    ORDER BY COALESCE(NULLIF(trim(m.match_id), ''), m.id),
      (CASE WHEN lower(trim(m.team)) = lower(trim(${teamLit})) THEN 0 ELSE 1 END),
      m.id
  `;

  // Step 2: Run 5 focused read-only queries in parallel
  // Q1: Team-level Innings & Extras across entire cohort (for Radar, Percentiles, Free Runs)
  const qCohortInnings = `
    WITH cohort_matches AS (
      ${cohortMatchesCte}
    ),
    bat_agg AS (
      SELECT
        i.batting_team AS team_name,
        COUNT(*)::int AS bat_inns,
        SUM(COALESCE(i.total_score, 0))::numeric AS runs_for,
        SUM(COALESCE(i.total_wickets, 0))::numeric AS wkts_lost,
        SUM(COALESCE(i.total_overs, 0))::numeric AS overs_batted
      FROM public.innings i
      JOIN cohort_matches cm ON cm.id = i.match_key
      WHERE i.batting_team IS NOT NULL AND trim(i.batting_team) <> ''
      GROUP BY i.batting_team
    ),
    bowl_agg AS (
      SELECT
        i.bowling_team AS team_name,
        COUNT(*)::int AS bowl_inns,
        SUM(COALESCE(i.total_score, 0))::numeric AS runs_against,
        SUM(COALESCE(i.total_wickets, 0))::numeric AS wkts_taken,
        SUM(COALESCE(i.total_overs, 0))::numeric AS overs_bowled,
        SUM(COALESCE(i.wides, 0))::numeric AS wides,
        SUM(COALESCE(i.no_balls, 0))::numeric AS no_balls,
        SUM(COALESCE(i.byes, 0))::numeric AS byes,
        SUM(COALESCE(i.leg_byes, 0))::numeric AS leg_byes,
        SUM(COALESCE(i.total_extras, COALESCE(i.wides,0)+COALESCE(i.no_balls,0)+COALESCE(i.byes,0)+COALESCE(i.leg_byes,0)))::numeric AS total_extras
      FROM public.innings i
      JOIN cohort_matches cm ON cm.id = i.match_key
      WHERE i.bowling_team IS NOT NULL AND trim(i.bowling_team) <> ''
      GROUP BY i.bowling_team
    )
    SELECT
      COALESCE(b.team_name, w.team_name) AS team_name,
      COALESCE(b.bat_inns, 0)::int AS bat_inns,
      COALESCE(b.runs_for, 0)::numeric AS runs_for,
      COALESCE(b.wkts_lost, 0)::numeric AS wkts_lost,
      COALESCE(b.overs_batted, 0)::numeric AS overs_batted,
      COALESCE(w.bowl_inns, 0)::int AS bowl_inns,
      COALESCE(w.runs_against, 0)::numeric AS runs_against,
      COALESCE(w.wkts_taken, 0)::numeric AS wkts_taken,
      COALESCE(w.overs_bowled, 0)::numeric AS overs_bowled,
      COALESCE(w.wides, 0)::numeric AS wides,
      COALESCE(w.no_balls, 0)::numeric AS no_balls,
      COALESCE(w.byes, 0)::numeric AS byes,
      COALESCE(w.leg_byes, 0)::numeric AS leg_byes,
      COALESCE(w.total_extras, 0)::numeric AS total_extras
    FROM bat_agg b
    FULL OUTER JOIN bowl_agg w ON lower(trim(b.team_name)) = lower(trim(w.team_name))
    LIMIT 200
  `;

  // Q2: Active Team Player Stats (Quadrants, Extras Leaderboard, Fielding) + Cohort Player Benchmarks
  const qTeamPlayers = `
    WITH cohort_matches AS (
      SELECT DISTINCT m.id
      FROM public.matches m
      WHERE ${cohortWhere}
    )
    SELECT
      p.player_name,
      COUNT(DISTINCT p.match_key)::int AS matches_played,
      COUNT(*) FILTER (WHERE p.batted)::int AS bat_inns,
      COUNT(*) FILTER (WHERE p.batted AND COALESCE(p.not_out, false))::int AS not_outs,
      SUM(COALESCE(p.runs, 0))::int AS runs,
      SUM(COALESCE(p.balls, 0))::int AS balls_faced,
      SUM(COALESCE(p.dot_balls_faced, 0))::int AS dot_balls_faced,
      SUM(COALESCE(p.fours, 0))::int AS fours,
      SUM(COALESCE(p.sixes, 0))::int AS sixes,
      MAX(CASE WHEN p.batted THEN COALESCE(p.runs, 0) ELSE NULL END)::int AS high_score,
      COUNT(*) FILTER (WHERE p.bowled)::int AS bowl_inns,
      MAX(NULLIF(trim(COALESCE(p.bowling_type, '')), '')) AS bowling_type,
      SUM(COALESCE(p.balls_bowled, 0))::int AS balls_bowled,
      SUM(COALESCE(p.dot_balls_bowled, 0))::int AS dot_balls_bowled,
      SUM(COALESCE(p.runs_conceded, 0))::int AS runs_conceded,
      SUM(COALESCE(p.wickets, 0))::int AS wickets,
      SUM(COALESCE(p.wides, 0))::int AS wides,
      SUM(COALESCE(p.no_balls, 0))::int AS no_balls,
      SUM(COALESCE(p.catches, 0) + COALESCE(p.catches_wk, 0) + COALESCE(p.run_outs, 0) + COALESCE(p.stumpings, 0))::int AS fielding_plays
    FROM public.player_match_stats p
    JOIN cohort_matches cm ON cm.id = p.match_key
    WHERE lower(trim(p.team)) = lower(trim(${teamLit}))
    GROUP BY p.player_name
    ORDER BY runs DESC, wickets DESC
    LIMIT 60
  `;

  // Q3: Cohort Batting Order Efficiency + Dismissal DNA + Cohort Fielding & Player Medians
  const qOrderAndDismissals = `
    WITH cohort_matches AS (
      SELECT DISTINCT m.id
      FROM public.matches m
      WHERE ${cohortWhere}
    ),
    base AS (
      SELECT
        p.match_key,
        p.team,
        (lower(trim(p.team)) = lower(trim(${teamLit}))) AS is_my_team,
        p.batted,
        p.batting_order,
        COALESCE(p.runs, 0) AS runs,
        COALESCE(p.balls, 0) AS balls,
        COALESCE(p.dot_balls_faced, 0) AS dots_f,
        COALESCE(p.not_out, false) AS not_out,
        lower(trim(COALESCE(p.dismissal_type, ''))) AS dismissal_type,
        p.bowled,
        COALESCE(p.balls_bowled, 0) AS balls_b,
        COALESCE(p.dot_balls_bowled, 0) AS dots_b,
        COALESCE(p.runs_conceded, 0) AS runs_c,
        COALESCE(p.wickets, 0) AS wkts,
        p.wickets_detail,
        COALESCE(p.run_outs, 0) AS run_outs,
        COALESCE(p.catches, 0) + COALESCE(p.catches_wk, 0) + COALESCE(p.run_outs, 0) + COALESCE(p.stumpings, 0) AS fld
      FROM public.player_match_stats p
      JOIN cohort_matches cm ON cm.id = p.match_key
    ),
    order_agg AS (
      SELECT
        is_my_team,
        CASE
          WHEN batting_order BETWEEN 1 AND 2 THEN '1-2 Openers'
          WHEN batting_order BETWEEN 3 AND 4 THEN '3-4 Top'
          WHEN batting_order BETWEEN 5 AND 7 THEN '5-7 Middle'
          ELSE '8+ Lower'
        END AS slot,
        COUNT(*)::int AS inns,
        COUNT(*) FILTER (WHERE NOT not_out)::int AS outs,
        SUM(runs)::int AS runs,
        SUM(balls)::int AS balls,
        SUM(dots_f)::int AS dots
      FROM base
      WHERE batted AND batting_order IS NOT NULL AND batting_order > 0
      GROUP BY is_my_team, slot
    ),
    dism_agg AS (
      SELECT
        is_my_team,
        CASE
          WHEN dismissal_type IN ('bowled', 'b') THEN 'Bowled'
          WHEN dismissal_type = 'lbw' THEN 'LBW'
          WHEN dismissal_type IN ('caught_behind', 'c wk') OR dismissal_type LIKE '%caught%behind%' THEN 'Caught Behind'
          WHEN dismissal_type IN ('caught_field', 'caught_and_bowled', 'caught', 'c') OR dismissal_type LIKE '%caught%' THEN 'Caught Field'
          WHEN dismissal_type = 'run_out' OR dismissal_type LIKE '%run%out%' THEN 'Run Out'
          WHEN dismissal_type LIKE '%stump%' THEN 'Stumped'
          WHEN dismissal_type = 'hit_wicket' OR dismissal_type LIKE '%hit%wicket%' THEN 'Hit Wicket'
          ELSE 'Other'
        END AS mode,
        COUNT(*)::int AS cnt
      FROM base
      WHERE batted AND NOT not_out AND dismissal_type <> '' AND dismissal_type NOT LIKE '%retired%'
      GROUP BY is_my_team, mode
    ),
    bowl_wkt_kv AS (
      SELECT
        b.is_my_team,
        CASE
          WHEN lower(kv.key) IN ('bowled', 'b') THEN 'Bowled'
          WHEN lower(kv.key) = 'lbw' THEN 'LBW'
          WHEN lower(kv.key) IN ('caught_behind', 'caught behind', 'c wk') THEN 'Caught Behind'
          WHEN lower(kv.key) IN ('caught_field', 'caught_and_bowled', 'caught', 'c') THEN 'Caught Field'
          WHEN lower(kv.key) LIKE '%stump%' THEN 'Stumped'
          WHEN lower(kv.key) LIKE '%run%out%' THEN 'Run Out'
          ELSE 'Other'
        END AS mode,
        SUM(CASE WHEN kv.value ~ '^[0-9]+$' THEN kv.value::int ELSE 0 END)::int AS cnt
      FROM base b
      CROSS JOIN LATERAL jsonb_each_text(COALESCE(b.wickets_detail, '{}'::jsonb)) kv
      WHERE jsonb_typeof(b.wickets_detail) = 'object'
      GROUP BY b.is_my_team, mode
      UNION ALL
      SELECT
        is_my_team,
        'Run Out' AS mode,
        SUM(run_outs)::int AS cnt
      FROM base
      WHERE run_outs > 0
      GROUP BY is_my_team
    ),
    bowl_wkt_agg AS (
      SELECT is_my_team, mode, SUM(cnt)::int AS cnt
      FROM bowl_wkt_kv
      WHERE cnt > 0
      GROUP BY is_my_team, mode
    ),
    fld_team AS (
      SELECT
        team,
        COUNT(DISTINCT match_key)::int AS m_cnt,
        SUM(fld)::int AS fld_total,
        SUM(dots_f)::int AS dots_f,
        SUM(balls)::int AS balls_f,
        SUM(dots_b)::int AS dots_b,
        SUM(balls_b)::int AS balls_b
      FROM base
      WHERE team IS NOT NULL AND trim(team) <> ''
      GROUP BY team
    )
    SELECT
      (SELECT COALESCE(json_agg(order_agg), '[]'::json) FROM order_agg) AS order_rows,
      (SELECT COALESCE(json_agg(dism_agg), '[]'::json) FROM dism_agg) AS dism_rows,
      (SELECT COALESCE(json_agg(bowl_wkt_agg), '[]'::json) FROM bowl_wkt_agg) AS bowl_wkt_rows,
      (SELECT COALESCE(json_agg(fld_team), '[]'::json) FROM fld_team) AS team_fld_rows
  `;

  // Q4: Ball-by-Ball Phase Heatmap (dynamic to team's dominant match format: 20/30/40/50 overs) + Wicket Modes
  const phaseCaseSql = `CASE ${phaseSchema.buckets.map((bk) => (
    bk.max != null
      ? `WHEN d.over_number <= ${bk.max} THEN ${sqlStr(bk.key)}`
      : `ELSE ${sqlStr(bk.key)}`
  )).join(' ')} END`;
  const qPhases = `
    WITH cohort_matches AS (
      ${cohortMatchesCte}
    ),
    del AS (
      SELECT
        d.match_key,
        d.innings_number,
        (${isMyTeamSql('d.batting_team')}) AS is_my_bat,
        (${isMyTeamSql('d.bowling_team')}) AS is_my_bowl,
        ${phaseCaseSql} AS phase,
        COALESCE(d.batter_runs, 0) AS bat_runs,
        COALESCE(d.wide_runs, 0) AS wide_runs,
        COALESCE(d.no_ball_runs, 0) AS nb_runs,
        COALESCE(d.extras, 0) AS extras,
        COALESCE(d.is_legal, true) AS is_legal,
        COALESCE(d.is_wicket, false) AS is_wicket,
        lower(COALESCE(d.outcome_text, '')) AS outcome_text
      FROM public.deliveries d
      JOIN cohort_matches cm ON cm.id = d.match_key
      WHERE d.over_number IS NOT NULL AND d.over_number > 0
    ),
    phase_agg AS (
      SELECT
        phase,
        -- My Team Batting
        COUNT(*) FILTER (WHERE is_my_bat AND is_legal)::int AS my_bat_legal,
        SUM(bat_runs + extras) FILTER (WHERE is_my_bat)::int AS my_bat_runs,
        COUNT(*) FILTER (WHERE is_my_bat AND is_legal AND bat_runs = 0 AND extras = 0)::int AS my_bat_dots,
        COUNT(*) FILTER (WHERE is_my_bat AND bat_runs IN (4, 6))::int AS my_bat_bdy,
        COUNT(*) FILTER (WHERE is_my_bat AND is_wicket)::int AS my_bat_wkts,
        -- My Team Bowling
        COUNT(*) FILTER (WHERE is_my_bowl AND is_legal)::int AS my_bowl_legal,
        SUM(bat_runs + extras) FILTER (WHERE is_my_bowl)::int AS my_bowl_runs,
        COUNT(*) FILTER (WHERE is_my_bowl AND is_legal AND bat_runs = 0 AND wide_runs = 0 AND nb_runs = 0)::int AS my_bowl_dots,
        COUNT(*) FILTER (WHERE is_my_bowl AND bat_runs IN (4, 6))::int AS my_bowl_bdy,
        COUNT(*) FILTER (WHERE is_my_bowl AND is_wicket)::int AS my_bowl_wkts,
        SUM(wide_runs + nb_runs) FILTER (WHERE is_my_bowl)::int AS my_bowl_extras,
        -- Cohort All
        COUNT(*) FILTER (WHERE is_legal)::int AS coh_legal,
        SUM(bat_runs + extras)::int AS coh_runs,
        COUNT(*) FILTER (WHERE is_legal AND bat_runs = 0 AND extras = 0)::int AS coh_dots,
        COUNT(*) FILTER (WHERE bat_runs IN (4, 6))::int AS coh_bdy,
        COUNT(*) FILTER (WHERE is_wicket)::int AS coh_wkts,
        SUM(wide_runs + nb_runs)::int AS coh_extras
      FROM del
      GROUP BY phase
    ),
    bowl_wkt_modes AS (
      SELECT
        is_my_bowl,
        CASE
          WHEN outcome_text LIKE '%run out%' THEN 'Run Out'
          WHEN outcome_text LIKE '%stump%' THEN 'Stumped'
          WHEN outcome_text LIKE '%lbw%' THEN 'LBW'
          WHEN outcome_text LIKE '%bowled%' THEN 'Bowled'
          WHEN outcome_text LIKE '%caught%' OR outcome_text LIKE '%c %' THEN 'Caught'
          ELSE 'Other'
        END AS mode,
        COUNT(*)::int AS cnt
      FROM del
      WHERE is_wicket
      GROUP BY is_my_bowl, mode
    )
    SELECT
      (SELECT COALESCE(json_agg(phase_agg), '[]'::json) FROM phase_agg) AS phase_rows,
      (SELECT COALESCE(json_agg(bowl_wkt_modes), '[]'::json) FROM bowl_wkt_modes) AS bowl_wkt_rows
  `;

  // Q5: Pace vs Spin Splits (Active Team Batters + Cohort Baseline)
  const qPaceSpin = `
    WITH cohort_matches AS (
      ${cohortMatchesCte}
    ),
    del AS (
      SELECT
        d.batter_name,
        (${isMyTeamSql('d.batting_team')}) AS is_my_bat,
        ${isStage1 ? `'pace'` : `CASE WHEN lower(trim(COALESCE(d.bowler_type, ''))) = 'spin' THEN 'spin' ELSE 'pace' END`} AS btype,
        COALESCE(d.batter_runs, 0) AS bat_runs,
        COALESCE(d.wide_runs, 0) AS wide_runs,
        COALESCE(d.is_wicket, false) AS is_wicket,
        lower(COALESCE(d.outcome_text, '')) AS outcome_text
      FROM public.deliveries d
      JOIN cohort_matches cm ON cm.id = d.match_key
    ),
    batter_splits AS (
      SELECT
        batter_name,
        btype,
        COUNT(*) FILTER (WHERE wide_runs = 0)::int AS balls,
        SUM(bat_runs)::int AS runs,
        COUNT(*) FILTER (WHERE wide_runs = 0 AND bat_runs = 0)::int AS dots,
        COUNT(*) FILTER (WHERE bat_runs IN (4, 6))::int AS boundaries,
        COUNT(*) FILTER (WHERE is_wicket AND outcome_text NOT LIKE '%run out%')::int AS outs
      FROM del
      WHERE is_my_bat AND batter_name IS NOT NULL AND trim(batter_name) <> ''
      GROUP BY batter_name, btype
    ),
    cohort_splits AS (
      SELECT
        btype,
        COUNT(*) FILTER (WHERE wide_runs = 0)::int AS balls,
        SUM(bat_runs)::int AS runs,
        COUNT(*) FILTER (WHERE wide_runs = 0 AND bat_runs = 0)::int AS dots,
        COUNT(*) FILTER (WHERE is_wicket AND outcome_text NOT LIKE '%run out%')::int AS outs
      FROM del
      GROUP BY btype
    )
    SELECT
      (SELECT COALESCE(json_agg(batter_splits), '[]'::json) FROM batter_splits) AS batter_rows,
      (SELECT COALESCE(json_agg(cohort_splits), '[]'::json) FROM cohort_splits) AS cohort_rows
  `;

  // Q6: Spell Management (1st vs 2nd+ Spell, and 1st 2 vs Last 2 Overs of a Spell — Team, Bowlers & Cohort)
  const qSpellMgmt = `
    WITH cohort_matches AS (
      ${cohortMatchesCte}
    ),
    over_agg AS (
      SELECT
        d.match_key,
        d.innings_number,
        d.bowler_name,
        (${isMyTeamSql('d.bowling_team')}) AS is_my_bowl,
        d.over_number,
        COUNT(*) FILTER (WHERE COALESCE(d.is_legal, true))::int AS legal_balls,
        SUM(COALESCE(d.batter_runs, 0) + COALESCE(d.wide_runs, 0) + COALESCE(d.no_ball_runs, 0))::int AS runs,
        COUNT(*) FILTER (WHERE COALESCE(d.is_wicket, false) AND lower(COALESCE(d.outcome_text, '')) NOT LIKE '%run out%')::int AS wkts,
        COUNT(*) FILTER (WHERE COALESCE(d.is_legal, true) AND COALESCE(d.batter_runs, 0) = 0 AND COALESCE(d.wide_runs, 0) = 0 AND COALESCE(d.no_ball_runs, 0) = 0)::int AS dots
      FROM public.deliveries d
      JOIN cohort_matches cm ON cm.id = d.match_key
      WHERE d.bowler_name IS NOT NULL AND trim(d.bowler_name) <> ''
        AND d.over_number IS NOT NULL AND d.over_number > 0
      GROUP BY d.match_key, d.innings_number, d.bowler_name, is_my_bowl, d.over_number
    ),
    with_prev AS (
      SELECT
        *,
        CASE
          WHEN LAG(over_number) OVER (PARTITION BY match_key, innings_number, bowler_name ORDER BY over_number) IS NULL THEN 1
          WHEN over_number - LAG(over_number) OVER (PARTITION BY match_key, innings_number, bowler_name ORDER BY over_number) > 2 THEN 1
          ELSE 0
        END AS is_new_spell
      FROM over_agg
    ),
    with_spell AS (
      SELECT
        *,
        SUM(is_new_spell) OVER (PARTITION BY match_key, innings_number, bowler_name ORDER BY over_number)::int AS spell_num
      FROM with_prev
    ),
    with_pos AS (
      SELECT
        *,
        ROW_NUMBER() OVER (PARTITION BY match_key, innings_number, bowler_name, spell_num ORDER BY over_number)::int AS over_in_spell,
        COUNT(*) OVER (PARTITION BY match_key, innings_number, bowler_name, spell_num)::int AS spell_len
      FROM with_spell
    ),
    spell_team_agg AS (
      SELECT
        is_my_bowl,
        CASE WHEN spell_num = 1 THEN '1st' ELSE '2nd+' END AS spell_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      GROUP BY is_my_bowl, spell_bucket
    ),
    phase_spell_agg AS (
      SELECT
        is_my_bowl,
        CASE
          WHEN over_in_spell <= 2 THEN 'first2'
          WHEN over_in_spell >= GREATEST(3, spell_len - 1) THEN 'last2'
          ELSE 'mid'
        END AS pos_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      WHERE spell_len >= 3
      GROUP BY is_my_bowl, pos_bucket
    ),
    bowler_spell_agg AS (
      SELECT
        bowler_name,
        CASE WHEN spell_num = 1 THEN '1st' ELSE '2nd+' END AS spell_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      WHERE is_my_bowl
      GROUP BY bowler_name, spell_bucket
    ),
    bowler_pos_agg AS (
      SELECT
        bowler_name,
        CASE
          WHEN over_in_spell <= 2 THEN 'first2'
          WHEN over_in_spell >= GREATEST(3, spell_len - 1) THEN 'last2'
          ELSE 'mid'
        END AS pos_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      WHERE is_my_bowl AND spell_len >= 3
      GROUP BY bowler_name, pos_bucket
    ),
    first_last_team_agg AS (
      SELECT
        is_my_bowl,
        CASE
          WHEN over_in_spell = 1 THEN 'first1'
          WHEN over_in_spell = spell_len THEN 'last1'
          ELSE 'mid'
        END AS fl_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      WHERE spell_len >= 2
      GROUP BY is_my_bowl, fl_bucket
    ),
    bowler_fl_agg AS (
      SELECT
        bowler_name,
        CASE
          WHEN over_in_spell = 1 THEN 'first1'
          WHEN over_in_spell = spell_len THEN 'last1'
          ELSE 'mid'
        END AS fl_bucket,
        COUNT(*)::int AS overs_cnt,
        SUM(legal_balls)::int AS balls,
        SUM(runs)::int AS runs,
        SUM(wkts)::int AS wkts,
        SUM(dots)::int AS dots
      FROM with_pos
      WHERE is_my_bowl AND spell_len >= 2
      GROUP BY bowler_name, fl_bucket
    )
    SELECT
      (SELECT COALESCE(json_agg(spell_team_agg), '[]'::json) FROM spell_team_agg) AS spell_team_rows,
      (SELECT COALESCE(json_agg(phase_spell_agg), '[]'::json) FROM phase_spell_agg) AS pos_team_rows,
      (SELECT COALESCE(json_agg(bowler_spell_agg), '[]'::json) FROM bowler_spell_agg) AS bowler_spell_rows,
      (SELECT COALESCE(json_agg(bowler_pos_agg), '[]'::json) FROM bowler_pos_agg) AS bowler_pos_rows,
      (SELECT COALESCE(json_agg(first_last_team_agg), '[]'::json) FROM first_last_team_agg) AS fl_team_rows,
      (SELECT COALESCE(json_agg(bowler_fl_agg), '[]'::json) FROM bowler_fl_agg) AS bowler_fl_rows
  `;

  const [innsRes, playersRes, ordRes, phaseRes, psRes, spellRes] = await Promise.all([
    runExplorerReadonlySql(qCohortInnings, 200),
    runExplorerReadonlySql(qTeamPlayers, 60),
    runExplorerReadonlySql(qOrderAndDismissals, 1),
    runExplorerReadonlySql(qPhases, 1),
    runExplorerReadonlySql(qPaceSpin, 1),
    runExplorerReadonlySql(qSpellMgmt, 1)
  ]);

  // --- Process Q1: Cohort Innings & 6-Pillar Profile ---
  const ordPack = (Array.isArray(ordRes) && ordRes[0]) || {};
  const fldByTeam = new Map();
  for (const r of (Array.isArray(ordPack.team_fld_rows) ? ordPack.team_fld_rows : [])) {
    if (r?.team) fldByTeam.set(String(r.team).trim().toLowerCase(), r);
  }
  const myFldRow = fldByTeam.get(cleanTeam.toLowerCase()) || {};

  // Merge any scorecard alias variants belonging to our team into a single row
  const mergedRawTeams = new Map();
  for (const r of (Array.isArray(innsRes) ? innsRes : [])) {
    const tName = String(r.team_name || '').trim();
    if (!tName) continue;
    const key = tName.toLowerCase();
    const isMine = aliasSet.has(key);
    const mapKey = isMine ? `__mine__:${cleanTeam.toLowerCase()}` : key;
    const prev = mergedRawTeams.get(mapKey);
    if (!prev) {
      mergedRawTeams.set(mapKey, {
        team_name: isMine ? cleanTeam : tName,
        isMyTeam: isMine,
        bat_inns: num(r.bat_inns),
        runs_for: num(r.runs_for),
        wkts_lost: num(r.wkts_lost),
        overs_batted: oversToDecimal(r.overs_batted),
        bowl_inns: num(r.bowl_inns),
        runs_against: num(r.runs_against),
        wkts_taken: num(r.wkts_taken),
        overs_bowled: oversToDecimal(r.overs_bowled),
        wides: num(r.wides),
        no_balls: num(r.no_balls),
        byes: num(r.byes),
        leg_byes: num(r.leg_byes),
        total_extras: num(r.total_extras)
      });
    } else {
      prev.bat_inns += num(r.bat_inns);
      prev.runs_for += num(r.runs_for);
      prev.wkts_lost += num(r.wkts_lost);
      prev.overs_batted += oversToDecimal(r.overs_batted);
      prev.bowl_inns += num(r.bowl_inns);
      prev.runs_against += num(r.runs_against);
      prev.wkts_taken += num(r.wkts_taken);
      prev.overs_bowled += oversToDecimal(r.overs_bowled);
      prev.wides += num(r.wides);
      prev.no_balls += num(r.no_balls);
      prev.byes += num(r.byes);
      prev.leg_byes += num(r.leg_byes);
      prev.total_extras += num(r.total_extras);
    }
  }

  const cohortTeams = Array.from(mergedRawTeams.values()).map((r) => {
    const tName = r.team_name;
    const key = tName.toLowerCase();
    const batInns = r.bat_inns;
    const bowlInns = r.bowl_inns;
    const ovBat = r.overs_batted;
    const ovBowl = r.overs_bowled;
    const runsFor = r.runs_for;
    const wktsLost = r.wkts_lost;
    const runsAgainst = r.runs_against;
    const wktsTaken = r.wkts_taken;
    const wides = r.wides;
    const noBalls = r.no_balls;
    const byes = r.byes;
    const legByes = r.leg_byes;
    const totalExtras = r.total_extras;
    const fld = r.isMyTeam ? myFldRow : (fldByTeam.get(key) || {});
    const mCnt = Math.max(1, num(fld.m_cnt, Math.max(batInns, bowlInns, 1)));
    const batBalls = num(fld.balls_f);
    const bowlBalls = num(fld.balls_b);
    return {
      teamName: tName,
      isMyTeam: r.isMyTeam,
      batInns,
      bowlInns,
      scoringRate: ovBat > 0 ? runsFor / ovBat : null,
      runsPerWicket: batInns > 0 ? (wktsLost > 0 ? runsFor / wktsLost : runsFor) : null,
      bowlingEcon: ovBowl > 0 ? runsAgainst / ovBowl : null,
      wktsPerOver: ovBowl > 0 ? wktsTaken / ovBowl : null,
      extrasPerInn: bowlInns > 0 ? totalExtras / bowlInns : null,
      widesPerInn: bowlInns > 0 ? wides / bowlInns : 0,
      noBallsPerInn: bowlInns > 0 ? noBalls / bowlInns : 0,
      byesPerInn: bowlInns > 0 ? byes / bowlInns : 0,
      legByesPerInn: bowlInns > 0 ? legByes / bowlInns : 0,
      fieldingPerMatch: num(fld.fld_total) / mCnt,
      batDotPct: batBalls > 0 ? (num(fld.dots_f) / batBalls) * 100 : null,
      bowlDotPct: bowlBalls > 0 ? (num(fld.dots_b) / bowlBalls) * 100 : null
    };
  }).filter((t) => t.teamName);

  const myTeamRow = cohortTeams.find((t) => t.isMyTeam) || null;
  const peers = cohortTeams.filter((t) => t.batInns > 0 || t.bowlInns > 0);

  const pillars = [
    {
      key: 'scoringRate',
      label: 'Scoring Rate',
      unit: 'rpo',
      format: (v) => v != null ? v.toFixed(2) : '—',
      teamVal: myTeamRow?.scoringRate ?? null,
      cohortMed: median(peers.map((p) => p.scoringRate)),
      percentile: percentileRank(peers.map((p) => p.scoringRate), myTeamRow?.scoringRate, { lowerIsBetter: false }),
      lowerIsBetter: false,
      notePrompt: (t, m) => `Batting Scoring Rate is ${t.toFixed(2)} rpo vs cohort median ${m.toFixed(2)} — focus on strike rotation & gap hitting drills.`
    },
    {
      key: 'runsPerWicket',
      label: 'Wicket Preservation',
      unit: 'runs/wkt',
      format: (v) => v != null ? v.toFixed(1) : '—',
      teamVal: myTeamRow?.runsPerWicket ?? null,
      cohortMed: median(peers.map((p) => p.runsPerWicket)),
      percentile: percentileRank(peers.map((p) => p.runsPerWicket), myTeamRow?.runsPerWicket, { lowerIsBetter: false }),
      lowerIsBetter: false,
      notePrompt: (t, m) => `Wicket Preservation is ${t.toFixed(1)} runs/wkt vs cohort median ${m.toFixed(1)} — run Plus-Minus Innings Builder & channel leaving.`
    },
    {
      key: 'bowlingEcon',
      label: 'Bowling Economy',
      unit: 'rpo',
      format: (v) => v != null ? v.toFixed(2) : '—',
      teamVal: myTeamRow?.bowlingEcon ?? null,
      cohortMed: median(peers.map((p) => p.bowlingEcon)),
      percentile: percentileRank(peers.map((p) => p.bowlingEcon), myTeamRow?.bowlingEcon, { lowerIsBetter: true }),
      lowerIsBetter: true,
      notePrompt: (t, m) => `Bowling Economy is ${t.toFixed(2)} rpo vs cohort median ${m.toFixed(2)} — tighten Corridor of Uncertainty & field ring plans.`
    },
    {
      key: 'wktsPerOver',
      label: 'Strike Power',
      unit: 'wkts/10ov',
      format: (v) => v != null ? (v * 10).toFixed(1) : '—',
      teamVal: myTeamRow?.wktsPerOver ?? null,
      cohortMed: median(peers.map((p) => p.wktsPerOver)),
      percentile: percentileRank(peers.map((p) => p.wktsPerOver), myTeamRow?.wktsPerOver, { lowerIsBetter: false }),
      lowerIsBetter: false,
      notePrompt: (t, m) => `Bowling Strike Power is ${(t * 10).toFixed(1)} wkts/10ov vs cohort ${(m * 10).toFixed(1)} — pitch fuller & attack the stumps/slip channel.`
    },
    {
      key: 'extrasPerInn',
      label: 'Low Extras Discipline',
      unit: 'extras/inn',
      format: (v) => v != null ? v.toFixed(1) : '—',
      teamVal: myTeamRow?.extrasPerInn ?? null,
      cohortMed: median(peers.map((p) => p.extrasPerInn)),
      percentile: percentileRank(peers.map((p) => p.extrasPerInn), myTeamRow?.extrasPerInn, { lowerIsBetter: true }),
      lowerIsBetter: true,
      notePrompt: (t, m) => `Conceding ${t.toFixed(1)} extras/innings vs cohort median ${m.toFixed(1)} — prioritise Bowling Accuracy Relay & No-Ball Line Check.`
    },
    {
      key: 'fieldingPerMatch',
      label: 'Fielding Impact',
      unit: 'plays/mat',
      format: (v) => v != null ? v.toFixed(1) : '—',
      teamVal: myTeamRow?.fieldingPerMatch ?? null,
      cohortMed: median(peers.map((p) => p.fieldingPerMatch)),
      percentile: percentileRank(peers.map((p) => p.fieldingPerMatch), myTeamRow?.fieldingPerMatch, { lowerIsBetter: false }),
      lowerIsBetter: false,
      notePrompt: (t, m) => `Fielding Impact (catches/run-outs) is ${t.toFixed(1)}/match vs cohort ${m.toFixed(1)} — increase high-catching & direct-hit volume.`
    }
  ];

  // Auto-surfaced strengths & gaps vs cohort
  const scoredPillars = pillars.filter((p) => p.percentile != null && p.teamVal != null && p.cohortMed != null);
  const strengths = scoredPillars
    .filter((p) => p.percentile >= 55)
    .sort((a, b) => b.percentile - a.percentile)
    .slice(0, 3);
  const gaps = scoredPillars
    .filter((p) => p.percentile < 55)
    .sort((a, b) => a.percentile - b.percentile)
    .slice(0, 3);

  // --- Process Q2: Player Quadrants & Extras Leaderboard ---
  const players = (Array.isArray(playersRes) ? playersRes : []).map((r) => {
    const batInns = num(r.bat_inns);
    const notOuts = num(r.not_outs);
    const outs = Math.max(0, batInns - notOuts);
    const runs = num(r.runs);
    const ballsFaced = num(r.balls_faced);
    const dotsFaced = num(r.dot_balls_faced);
    const ballsBowled = num(r.balls_bowled);
    const runsConceded = num(r.runs_conceded);
    const wickets = num(r.wickets);
    const wides = num(r.wides);
    const noBalls = num(r.no_balls);
    const bowlInns = num(r.bowl_inns);
    const overs = ballsBowled / 6;
    const totalDeliveries = ballsBowled + wides + noBalls;
    return {
      name: String(r.player_name || '').trim(),
      matches: num(r.matches_played),
      batInns,
      notOuts,
      runs,
      ballsFaced,
      batAvg: outs > 0 ? runs / outs : (batInns > 0 ? runs : null),
      strikeRate: ballsFaced > 0 ? (runs / ballsFaced) * 100 : null,
      batDotPct: ballsFaced > 0 ? (dotsFaced / ballsFaced) * 100 : null,
      fours: num(r.fours),
      sixes: num(r.sixes),
      highScore: r.high_score != null ? num(r.high_score) : null,
      bowlInns,
      bowlingType: isStage1 ? 'pace' : (String(r.bowling_type || '').toLowerCase() === 'spin' ? 'spin' : 'pace'),
      ballsBowled,
      overs,
      runsConceded,
      wickets,
      economy: overs > 0 ? runsConceded / overs : null,
      wktsPerInn: bowlInns > 0 ? wickets / bowlInns : null,
      bowlDotPct: ballsBowled > 0 ? (num(r.dot_balls_bowled) / ballsBowled) * 100 : null,
      wides,
      noBalls,
      extrasConceded: wides + noBalls,
      extrasPct: totalDeliveries > 0 ? ((wides + noBalls) / totalDeliveries) * 100 : 0,
      fieldingPlays: num(r.fielding_plays)
    };
  }).filter((p) => p.name);

  // --- Process Q3: Batting Order & Dismissals ---
  const SLOT_ORDER = ['1-2 Openers', '3-4 Top', '5-7 Middle', '8+ Lower'];
  const ordRows = Array.isArray(ordPack.order_rows) ? ordPack.order_rows : [];
  const battingOrder = SLOT_ORDER.map((slot) => {
    const mine = ordRows.find((r) => r.is_my_team && r.slot === slot) || {};
    const coh = ordRows.filter((r) => r.slot === slot);
    const cohInns = coh.reduce((a, r) => a + num(r.inns), 0);
    const cohRuns = coh.reduce((a, r) => a + num(r.runs), 0);
    const cohBalls = coh.reduce((a, r) => a + num(r.balls), 0);
    const myInns = num(mine.inns);
    const myRuns = num(mine.runs);
    const myBalls = num(mine.balls);
    return {
      slot,
      myInns,
      myAvgRuns: myInns > 0 ? myRuns / myInns : null,
      myAvgBalls: myInns > 0 ? myBalls / myInns : null,
      mySr: myBalls > 0 ? (myRuns / myBalls) * 100 : null,
      cohInns,
      cohAvgRuns: cohInns > 0 ? cohRuns / cohInns : null,
      cohAvgBalls: cohInns > 0 ? cohBalls / cohInns : null,
      cohSr: cohBalls > 0 ? (cohRuns / cohBalls) * 100 : null
    };
  });

  const dismRows = Array.isArray(ordPack.dism_rows) ? ordPack.dism_rows : [];
  const DISM_MODES = ['Bowled', 'LBW', 'Caught Field', 'Caught Behind', 'Run Out', 'Stumped', 'Hit Wicket', 'Other'];
  const battingDismissals = (() => {
    const myTotal = dismRows.filter((r) => r.is_my_team).reduce((a, r) => a + num(r.cnt), 0);
    const cohTotal = dismRows.reduce((a, r) => a + num(r.cnt), 0);
    return DISM_MODES.map((mode) => {
      const myCnt = dismRows.filter((r) => r.is_my_team && r.mode === mode).reduce((a, r) => a + num(r.cnt), 0);
      const cohCnt = dismRows.filter((r) => r.mode === mode).reduce((a, r) => a + num(r.cnt), 0);
      return {
        mode,
        myCnt,
        myPct: myTotal > 0 ? (myCnt / myTotal) * 100 : 0,
        cohCnt,
        cohPct: cohTotal > 0 ? (cohCnt / cohTotal) * 100 : 0
      };
    }).filter((x) => x.myCnt > 0 || x.cohCnt > 0);
  })();

  // --- Process Q4: Innings Phases & Bowling Wicket Modes ---
  const phasePack = (Array.isArray(phaseRes) && phaseRes[0]) || {};
  const rawPhases = Array.isArray(phasePack.phase_rows) ? phasePack.phase_rows : [];
  const phases = phaseSchema.buckets.map((bk) => {
    const r = rawPhases.find((x) => x.phase === bk.key) || {};
    const myBatOv = num(r.my_bat_legal) / 6;
    const myBowlOv = num(r.my_bowl_legal) / 6;
    const cohOv = num(r.coh_legal) / 6;
    return {
      phase: bk.key,
      label: bk.label,
      myBat: {
        overs: myBatOv,
        rr: myBatOv > 0 ? num(r.my_bat_runs) / myBatOv : null,
        dotPct: num(r.my_bat_legal) > 0 ? (num(r.my_bat_dots) / num(r.my_bat_legal)) * 100 : null,
        bdyPct: num(r.my_bat_legal) > 0 ? (num(r.my_bat_bdy) / num(r.my_bat_legal)) * 100 : null,
        wktsPer10: myBatOv > 0 ? (num(r.my_bat_wkts) / myBatOv) * 10 : null
      },
      myBowl: {
        overs: myBowlOv,
        rr: myBowlOv > 0 ? num(r.my_bowl_runs) / myBowlOv : null,
        dotPct: num(r.my_bowl_legal) > 0 ? (num(r.my_bowl_dots) / num(r.my_bowl_legal)) * 100 : null,
        bdyPct: num(r.my_bowl_legal) > 0 ? (num(r.my_bowl_bdy) / num(r.my_bowl_legal)) * 100 : null,
        wktsPer10: myBowlOv > 0 ? (num(r.my_bowl_wkts) / myBowlOv) * 10 : null,
        extrasPerOv: myBowlOv > 0 ? num(r.my_bowl_extras) / myBowlOv : null
      },
      cohort: {
        overs: cohOv,
        rr: cohOv > 0 ? num(r.coh_runs) / cohOv : null,
        dotPct: num(r.coh_legal) > 0 ? (num(r.coh_dots) / num(r.coh_legal)) * 100 : null,
        bdyPct: num(r.coh_legal) > 0 ? (num(r.coh_bdy) / num(r.coh_legal)) * 100 : null,
        wktsPer10: cohOv > 0 ? (num(r.coh_wkts) / cohOv) * 10 : null,
        extrasPerOv: cohOv > 0 ? num(r.coh_extras) / cohOv : null
      }
    };
  }).filter((p) => p.myBat.overs > 0 || p.myBowl.overs > 0 || p.cohort.overs > 0);

  const rawBowlWkts = Array.isArray(ordPack.bowl_wkt_rows) ? ordPack.bowl_wkt_rows : [];
  const BOWL_MODES = ['Bowled', 'LBW', 'Caught Field', 'Caught Behind', 'Run Out', 'Stumped', 'Other'];
  const bowlingWicketModes = (() => {
    const myTotal = rawBowlWkts.filter((r) => r.is_my_team).reduce((a, r) => a + num(r.cnt), 0);
    const cohTotal = rawBowlWkts.reduce((a, r) => a + num(r.cnt), 0);
    return BOWL_MODES.map((mode) => {
      const myCnt = rawBowlWkts.filter((r) => r.is_my_team && r.mode === mode).reduce((a, r) => a + num(r.cnt), 0);
      const cohCnt = rawBowlWkts.filter((r) => r.mode === mode).reduce((a, r) => a + num(r.cnt), 0);
      return {
        mode,
        myCnt,
        myPct: myTotal > 0 ? (myCnt / myTotal) * 100 : 0,
        cohCnt,
        cohPct: cohTotal > 0 ? (cohCnt / cohTotal) * 100 : 0
      };
    }).filter((x) => x.myCnt > 0 || x.cohCnt > 0);
  })();

  // --- Process Q5: Pace vs Spin Splits ---
  const psPack = (Array.isArray(psRes) && psRes[0]) || {};
  const psBatRows = Array.isArray(psPack.batter_rows) ? psPack.batter_rows : [];
  const psCohRows = Array.isArray(psPack.cohort_rows) ? psPack.cohort_rows : [];
  const byBatter = new Map();
  for (const r of psBatRows) {
    const nm = String(r.batter_name || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (!byBatter.has(key)) byBatter.set(key, { name: nm, pace: null, spin: null });
    const balls = num(r.balls);
    const runs = num(r.runs);
    const dots = num(r.dots);
    const outs = num(r.outs);
    const entry = {
      balls,
      runs,
      outs,
      sr: balls > 0 ? (runs / balls) * 100 : null,
      dotPct: balls > 0 ? (dots / balls) * 100 : null,
      avg: outs > 0 ? runs / outs : (balls > 0 ? runs : null)
    };
    if (r.btype === 'pace') byBatter.get(key).pace = entry;
    else if (r.btype === 'spin') byBatter.get(key).spin = entry;
  }
  const paceSpinBatters = Array.from(byBatter.values())
    .filter((b) => (b.pace?.balls || 0) + (b.spin?.balls || 0) >= 6)
    .sort((a, b) => ((b.pace?.balls || 0) + (b.spin?.balls || 0)) - ((a.pace?.balls || 0) + (a.spin?.balls || 0)))
    .slice(0, 14);

  const summarizeSplit = (rows, type) => {
    const hit = rows.filter((r) => r.btype === type);
    const balls = hit.reduce((a, r) => a + num(r.balls), 0);
    const runs = hit.reduce((a, r) => a + num(r.runs), 0);
    const dots = hit.reduce((a, r) => a + num(r.dots), 0);
    const outs = hit.reduce((a, r) => a + num(r.outs), 0);
    return {
      balls,
      runs,
      outs,
      sr: balls > 0 ? (runs / balls) * 100 : null,
      dotPct: balls > 0 ? (dots / balls) * 100 : null
    };
  };

  const paceSpinTeam = {
    pace: summarizeSplit(psBatRows, 'pace'),
    spin: summarizeSplit(psBatRows, 'spin')
  };
  const paceSpinCohort = {
    pace: summarizeSplit(psCohRows, 'pace'),
    spin: summarizeSplit(psCohRows, 'spin')
  };

  // --- Process Q6: Spell Management ---
  const spellPack = (Array.isArray(spellRes) && spellRes[0]) || {};
  const summarizeSpellRows = (rows) => {
    const balls = rows.reduce((a, r) => a + num(r.balls), 0);
    const runs = rows.reduce((a, r) => a + num(r.runs), 0);
    const wkts = rows.reduce((a, r) => a + num(r.wkts), 0);
    const dots = rows.reduce((a, r) => a + num(r.dots), 0);
    const overs = balls / 6;
    return {
      overs,
      balls,
      runs,
      wkts,
      econ: overs > 0 ? runs / overs : null,
      avg: wkts > 0 ? runs / wkts : null,
      sr: wkts > 0 ? balls / wkts : null,
      dotPct: balls > 0 ? (dots / balls) * 100 : null
    };
  };
  const spTeamRows = Array.isArray(spellPack.spell_team_rows) ? spellPack.spell_team_rows : [];
  const posTeamRows = Array.isArray(spellPack.pos_team_rows) ? spellPack.pos_team_rows : [];
  const flTeamRows = Array.isArray(spellPack.fl_team_rows) ? spellPack.fl_team_rows : [];
  const bwSpellRows = Array.isArray(spellPack.bowler_spell_rows) ? spellPack.bowler_spell_rows : [];
  const bwPosRows = Array.isArray(spellPack.bowler_pos_rows) ? spellPack.bowler_pos_rows : [];
  const bwFlRows = Array.isArray(spellPack.bowler_fl_rows) ? spellPack.bowler_fl_rows : [];

  const bowlerSpellMap = new Map();
  for (const r of bwSpellRows) {
    const nm = String(r.bowler_name || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (!bowlerSpellMap.has(key)) bowlerSpellMap.set(key, { name: nm, first: [], second: [] });
    if (r.spell_bucket === '1st') bowlerSpellMap.get(key).first.push(r);
    else bowlerSpellMap.get(key).second.push(r);
  }
  const bowlerSpells = Array.from(bowlerSpellMap.values())
    .map((b) => ({
      name: b.name,
      first: summarizeSpellRows(b.first),
      second: summarizeSpellRows(b.second)
    }))
    .filter((b) => (b.first.balls + b.second.balls) >= 12)
    .sort((a, b) => (b.first.balls + b.second.balls) - (a.first.balls + a.second.balls));

  const bowlerPosMap = new Map();
  for (const r of bwPosRows) {
    const nm = String(r.bowler_name || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (!bowlerPosMap.has(key)) bowlerPosMap.set(key, { name: nm, first2: [], last2: [] });
    if (r.pos_bucket === 'first2') bowlerPosMap.get(key).first2.push(r);
    else if (r.pos_bucket === 'last2') bowlerPosMap.get(key).last2.push(r);
  }
  const bowlerSpellPhases = Array.from(bowlerPosMap.values())
    .map((b) => ({
      name: b.name,
      first2: summarizeSpellRows(b.first2),
      last2: summarizeSpellRows(b.last2)
    }))
    .filter((b) => b.first2.balls >= 6 && b.last2.balls >= 6)
    .sort((a, b) => (b.first2.balls + b.last2.balls) - (a.first2.balls + a.last2.balls));

  const bowlerFlMap = new Map();
  for (const r of bwFlRows) {
    const nm = String(r.bowler_name || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (!bowlerFlMap.has(key)) bowlerFlMap.set(key, { name: nm, first1: [], last1: [] });
    if (r.fl_bucket === 'first1') bowlerFlMap.get(key).first1.push(r);
    else if (r.fl_bucket === 'last1') bowlerFlMap.get(key).last1.push(r);
  }
  const bowlerFirstLast = Array.from(bowlerFlMap.values())
    .map((b) => ({
      name: b.name,
      first1: summarizeSpellRows(b.first1),
      last1: summarizeSpellRows(b.last1)
    }))
    .filter((b) => b.first1.balls >= 6 && b.last1.balls >= 6)
    .sort((a, b) => (b.first1.balls + b.last1.balls) - (a.first1.balls + a.last1.balls));

  const spellMgmt = {
    team: {
      firstSpell: summarizeSpellRows(spTeamRows.filter((r) => r.is_my_bowl && r.spell_bucket === '1st')),
      secondSpell: summarizeSpellRows(spTeamRows.filter((r) => r.is_my_bowl && r.spell_bucket === '2nd+')),
      allSpells: summarizeSpellRows(spTeamRows.filter((r) => r.is_my_bowl)),
      firstOver: summarizeSpellRows(flTeamRows.filter((r) => r.is_my_bowl && r.fl_bucket === 'first1')),
      lastOver: summarizeSpellRows(flTeamRows.filter((r) => r.is_my_bowl && r.fl_bucket === 'last1')),
      first2Overs: summarizeSpellRows(posTeamRows.filter((r) => r.is_my_bowl && r.pos_bucket === 'first2')),
      last2Overs: summarizeSpellRows(posTeamRows.filter((r) => r.is_my_bowl && r.pos_bucket === 'last2'))
    },
    cohort: {
      firstSpell: summarizeSpellRows(spTeamRows.filter((r) => r.spell_bucket === '1st')),
      secondSpell: summarizeSpellRows(spTeamRows.filter((r) => r.spell_bucket === '2nd+')),
      allSpells: summarizeSpellRows(spTeamRows),
      firstOver: summarizeSpellRows(flTeamRows.filter((r) => r.fl_bucket === 'first1')),
      lastOver: summarizeSpellRows(flTeamRows.filter((r) => r.fl_bucket === 'last1')),
      first2Overs: summarizeSpellRows(posTeamRows.filter((r) => r.pos_bucket === 'first2')),
      last2Overs: summarizeSpellRows(posTeamRows.filter((r) => r.pos_bucket === 'last2'))
    },
    bowlerSpells,
    bowlerFirstLast,
    bowlerSpellPhases
  };

  // --- Extras Summary (Your Team vs Cohort Average) ---
  const validBowlPeers = peers.filter((p) => p.bowlInns > 0);
  const avgOf = (arr, fn) => arr.length ? arr.reduce((a, x) => a + num(fn(x)), 0) / arr.length : 0;
  const extrasSummary = {
    myTeam: {
      wides: myTeamRow?.widesPerInn ?? 0,
      noBalls: myTeamRow?.noBallsPerInn ?? 0,
      byes: myTeamRow?.byesPerInn ?? 0,
      legByes: myTeamRow?.legByesPerInn ?? 0,
      total: myTeamRow?.extrasPerInn ?? 0,
      batDotPct: myTeamRow?.batDotPct ?? null,
      bowlDotPct: myTeamRow?.bowlDotPct ?? null
    },
    cohort: {
      wides: avgOf(validBowlPeers, (p) => p.widesPerInn),
      noBalls: avgOf(validBowlPeers, (p) => p.noBallsPerInn),
      byes: avgOf(validBowlPeers, (p) => p.byesPerInn),
      legByes: avgOf(validBowlPeers, (p) => p.legByesPerInn),
      total: avgOf(validBowlPeers, (p) => p.extrasPerInn),
      batDotPct: median(peers.map((p) => p.batDotPct)),
      bowlDotPct: median(peers.map((p) => p.bowlDotPct))
    }
  };

  const bundle = {
    ctx,
    cohortTeamCount: peers.length,
    myTeamRow,
    pillars,
    strengths,
    gaps,
    players,
    phases,
    extrasSummary,
    paceSpinBatters,
    paceSpinTeam,
    paceSpinCohort,
    battingOrder,
    battingDismissals,
    bowlingWicketModes,
    spellMgmt,
    loadedAt: new Date().toISOString()
  };

  analyticsCache.set(cacheKey, bundle);
  return bundle;
}
