import { supabase } from './supabaseClient.js';
import { isMissingRpcError } from './authSession.js';
import { callGeminiJson } from './aiAnalysis.js';
import { getGeminiConfig } from './playerMessage.js';

const SPEED_KEY = 'cpa_explorer_speed';
const SESSIONS_KEY = 'cpa_explorer_sessions';
const SAVED_QUERIES_KEY = 'cpa_explorer_saved_queries';

export const EXPLORER_SCHEMA_GUIDE = `POSTGRESQL / SUPABASE CRICKET DATABASE SCHEMA (pg_trgm extension enabled for similarity(), %, and fast ILIKE):
1. public.matches (id text PK, match_id, season, team, opponent, grade, competition_level, round int, match_date date, date_display, result, venue)
2. public.innings (match_key FK->matches.id, innings_number 1|2, season, batting_team, bowling_team, total_score, total_wickets, total_overs numeric, byes, leg_byes, wides, no_balls, penalty_extras, total_extras, is_stage_1 bool, raw_scorecard text)
3. public.deliveries (match_key, innings_number 1|2, seq int, season, batting_team, bowling_team, over_number smallint, ball_label, score_after, bowler_name, bowler_type, batter_name, batter_runs, wide_runs, no_ball_runs, bye_runs, leg_bye_runs, extras, is_legal bool, is_wicket bool, outcome_text)
4. public.player_match_stats (match_key, match_id, season, team, opponent, round, match_date, player_name, batted bool, batting_order, runs, balls, dot_balls_faced, fours, sixes, dismissal, dismissal_type, not_out bool, bowled bool, bowling_type, overs, balls_bowled, dot_balls_bowled, maidens, runs_conceded, wickets, wickets_detail jsonb, wides, no_balls, catches, catches_wk, run_outs, stumpings)
5. public.player_season_stats (view: season, team, player_name, matches_played, innings_batted, not_outs, runs, balls_faced, high_score, fours, sixes, batting_average, strike_rate, innings_bowled, bowling_type, balls_bowled, overs_bowled, maidens, runs_conceded, wickets, wides, no_balls, bowling_average, economy, dot_ball_pct_batting, dot_ball_pct_bowling, wickets_bowled, wickets_lbw, wickets_caught_field, wickets_caught_behind, wickets_caught_and_bowled, wickets_stumped, wickets_hit_wicket)
6. public.match_tags (match_key, tag, confidence, reason, source)

RULES:
- Only write valid PostgreSQL SELECT or WITH read-only queries (NO semicolons, NO DDL/DML).
- When returning player or match rows, include player_name (or batter_name / bowler_name) and match_date whenever appropriate so the UI can link rows directly to Studio video clips.
- Column locations: grade, competition_level (e.g. 'rep' vs 'club'), venue, and result ONLY exist on public.matches (NOT on innings, deliveries, or player_match_stats). Always JOIN public.matches m ON m.id = t.match_key when filtering or selecting them.
- Bowler type (Pace vs Spin, lowercase):
  * On public.deliveries, use bowler_type ('spin' or 'pace'). Balls faced = COUNT(*) FILTER (WHERE wide_runs = 0).
  * On public.player_match_stats and public.player_season_stats, use bowling_type ('spin', 'pace', or '').
- Ball-by-ball conventions (deliveries): bowler runs conceded = batter_runs + wide_runs + no_ball_runs; legal balls = count(*) FILTER (WHERE is_legal); bowler wickets = count(*) FILTER (WHERE is_wicket AND coalesce(outcome_text,'') NOT ILIKE '%run out%').
- Bowling spells (deliveries): consecutive overs from one end (over_number - LAG(over_number) = 2).
- Player name variants: PlayCricket often mixes initial + full names (e.g. 'R Edwards' and 'Roman Edwards'). Match both variants when filtering for a specific player.
- Scaling: filter public.deliveries by season or match_key before grouping/windowing so queries finish well under the 8s timeout.
- Use LIMIT cleanly.`;

export function validateReadonlySql(sql) {
  const cleaned = String(sql || '').trim().replace(/;+\s*$/, '');
  if (!cleaned) {
    return { ok: false, sql: '', error: 'Empty SQL query.' };
  }
  if (cleaned.includes(';')) {
    return { ok: false, sql: cleaned, error: 'Only a single SELECT or WITH statement is allowed (remove semicolons).' };
  }
  const stripped = cleaned
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .trim();
  if (!/^(select|with)\b/i.test(stripped)) {
    return { ok: false, sql: cleaned, error: 'Only read-only SELECT or WITH queries are permitted.' };
  }
  if (/\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|call)\b/i.test(stripped)) {
    // Reject obvious write statements outside column/string aliases if it starts with write or uses DML syntax
    if (/(^|\s)(insert\s+into|delete\s+from|update\s+\w+\s+set|drop\s+(table|view|function)|alter\s+(table|view|function)|truncate\s+|create\s+(table|view|function|index)|grant\s+|revoke\s+)/i.test(stripped)) {
      return { ok: false, sql: cleaned, error: 'Write or schema-modifying SQL is blocked in Match Explorer.' };
    }
  }
  return { ok: true, sql: cleaned, error: '' };
}

function sqlLiteral(val) {
  return `'${String(val || '').replace(/'/g, "''")}'`;
}

export async function runExplorerReadonlySql(sql, maxRows = 300) {
  const check = validateReadonlySql(sql);
  if (!check.ok) throw new Error(check.error);

  const safeLimit = Math.min(1000, Math.max(1, Number(maxRows) || 300));
  const primary = await supabase.rpc('cpa_coach_readonly_query', {
    query_sql: check.sql,
    max_rows: safeLimit
  });

  if (!primary.error) {
    return Array.isArray(primary.data) ? primary.data : [];
  }

  if (isMissingRpcError(primary.error)) {
    const fallback = await supabase.rpc('run_readonly_query', {
      query_sql: check.sql,
      max_rows: safeLimit
    });
    if (fallback.error) throw new Error(fallback.error.message || 'Query error');
    return Array.isArray(fallback.data) ? fallback.data : [];
  }

  throw new Error(primary.error.message || 'Query error');
}

export async function loadExplorerMetaAndCatalog() {
  const catalogSql = `with
    seasons as (select distinct season from matches where season is not null order by season desc limit 20),
    grades as (select grade, count(*)::int as n from matches where grade is not null group by grade order by n desc limit 45),
    teams as (select team, count(*)::int as n from matches where team is not null group by team order by n desc limit 60),
    opponents as (select opponent, count(*)::int as n from matches where opponent is not null group by opponent order by n desc limit 60),
    dismissals as (select dismissal_type, count(*)::int as n from player_match_stats where dismissal_type is not null group by dismissal_type order by n desc limit 20),
    tags as (select tag, count(*)::int as n from match_tags group by tag order by n desc limit 30)
  select
    (select coalesce(json_agg(season), '[]'::json) from seasons) as seasons,
    (select coalesce(json_agg(grade), '[]'::json) from grades) as grades,
    (select coalesce(json_agg(team), '[]'::json) from teams) as teams,
    (select coalesce(json_agg(opponent), '[]'::json) from opponents) as opponents,
    (select coalesce(json_agg(dismissal_type), '[]'::json) from dismissals) as dismissals,
    (select coalesce(json_agg(tag), '[]'::json) from tags) as tags`;

  const [mCnt, iCnt, dCnt, catRes, compRes, tagsRes, sqRes] = await Promise.allSettled([
    supabase.from('matches').select('id', { count: 'exact', head: true }),
    supabase.from('innings').select('match_key', { count: 'estimated', head: true }),
    supabase.from('deliveries').select('match_key', { count: 'estimated', head: true }),
    runExplorerReadonlySql(catalogSql, 1),
    runExplorerReadonlySql(
      'select competition_level, count(*)::int as n from matches where competition_level is not null group by competition_level order by n desc limit 20',
      20
    ),
    runExplorerReadonlySql(
      'select tag, count(*)::int as count from match_tags group by tag order by count desc limit 100',
      100
    ),
    supabase.from('saved_queries').select('*').order('updated_at', { ascending: false }).limit(50)
  ]);

  const counts = {
    matches: mCnt.status === 'fulfilled' && !mCnt.value.error ? Number(mCnt.value.count || 0) : 0,
    innings: iCnt.status === 'fulfilled' && !iCnt.value.error ? Number(iCnt.value.count || 0) : 0,
    deliveries: dCnt.status === 'fulfilled' && !dCnt.value.error ? Number(dCnt.value.count || 0) : 0
  };

  let catalogText = '';
  let catalogSummary = '';
  const r = catRes.status === 'fulfilled' && Array.isArray(catRes.value) ? catRes.value[0] : null;
  if (r) {
    const seasons = Array.isArray(r.seasons) ? r.seasons : [];
    const grades = Array.isArray(r.grades) ? r.grades : [];
    const teams = Array.isArray(r.teams) ? r.teams : [];
    const opponents = Array.isArray(r.opponents) ? r.opponents : [];
    const dismissals = Array.isArray(r.dismissals) ? r.dismissals : [];
    const tags = Array.isArray(r.tags) ? r.tags : [];
    const compRows = compRes.status === 'fulfilled' && Array.isArray(compRes.value) ? compRes.value : [];
    const compLevels = compRows.map((c) => `${c.competition_level} (${c.n})`);
    catalogText = [
      'LIVE DATABASE CHEAT-SHEET (use these EXACT spellings directly in Step 1):',
      seasons.length ? `- Seasons (${seasons.length}): ${seasons.join(', ')}` : null,
      compLevels.length ? `- Competition levels (matches.competition_level): ${compLevels.join(', ')}` : null,
      grades.length ? `- Top Grades (${grades.length}): ${grades.join(' | ')}` : null,
      teams.length ? `- Top Teams (${teams.length}): ${teams.join(' | ')}` : null,
      opponents.length ? `- Top Opponents (${opponents.length}): ${opponents.join(' | ')}` : null,
      dismissals.length ? `- Dismissal types: ${dismissals.join(', ')}` : null,
      "- Bowler types: deliveries.bowler_type ('spin' | 'pace'); player_match_stats.bowling_type & player_season_stats.bowling_type ('spin' | 'pace' | '')",
      tags.length ? `- Existing match_tags: ${tags.join(', ')}` : null
    ].filter(Boolean).join('\n');
    catalogSummary = `${seasons.length} seasons, ${grades.length} grades, ${teams.length} teams cached`;
  }

  const cloudTags = tagsRes.status === 'fulfilled' && Array.isArray(tagsRes.value)
    ? tagsRes.value.filter((t) => t && t.tag).map((t) => ({ tag: String(t.tag), count: Number(t.count || 0) }))
    : [];

  const cloudSavedQueries = sqRes.status === 'fulfilled' && !sqRes.value.error && Array.isArray(sqRes.value.data)
    ? sqRes.value.data.map((q) => ({ name: String(q.name || 'Query'), sql: String(q.sql_query || ''), source: 'cloud' }))
    : [];

  return { counts, catalogText, catalogSummary, cloudTags, cloudSavedQueries };
}

export function loadExplorerSpeed() {
  try {
    return localStorage.getItem(SPEED_KEY) === 'deep' ? 'deep' : 'fast';
  } catch {
    return 'fast';
  }
}

export function saveExplorerSpeed(speed) {
  try {
    localStorage.setItem(SPEED_KEY, speed === 'deep' ? 'deep' : 'fast');
  } catch {}
}

export function loadLocalExplorerSessions() {
  try {
    const raw = JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveLocalExplorerSessions(sessions) {
  try {
    const slim = (Array.isArray(sessions) ? sessions : []).slice(0, 20).map((s) => ({
      ...s,
      messages: (Array.isArray(s.messages) ? s.messages : []).slice(-30).map((m) => ({
        ...m,
        rows: Array.isArray(m.rows) ? m.rows.slice(0, 30) : undefined
      }))
    }));
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(slim));
  } catch {}
}

export function loadLocalSavedQueries() {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_QUERIES_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveLocalSavedQueries(list) {
  try {
    localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 50)));
  } catch {}
}

export function buildInstantPresets({ teamName = '', season = '' } = {}) {
  const cleanTeam = String(teamName || '').trim();
  const cleanSeason = season && season !== 'all' ? String(season).trim() : '';

  const seasonFilter = cleanSeason ? `and pm.season = ${sqlLiteral(cleanSeason)}` : '';
  const teamFilter = cleanTeam ? `and pm.team = ${sqlLiteral(cleanTeam)}` : '';
  const matchSeasonFilter = cleanSeason ? `and m.season = ${sqlLiteral(cleanSeason)}` : '';
  const matchTeamFilter = cleanTeam ? `and m.team = ${sqlLiteral(cleanTeam)}` : '';
  const delSeasonClause = cleanSeason
    ? `d.season = ${sqlLiteral(cleanSeason)}`
    : `d.season = (select max(season) from matches)`;
  const delTeamClause = cleanTeam
    ? `and d.batting_team = ${sqlLiteral(cleanTeam)}`
    : '';

  const scopeSuffix = cleanTeam
    ? `${cleanTeam}${cleanSeason ? ` (${cleanSeason})` : ''}`
    : (cleanSeason || 'All Seasons');

  return [
    {
      id: 'library_overview',
      label: 'Library Overview',
      description: 'Matches, innings & deliveries by season',
      sql: `select m.season, count(distinct m.id)::int as matches, count(distinct i.match_key || '_' || i.innings_number)::int as innings, min(m.match_date) as first_date, max(m.match_date) as last_date from matches m left join innings i on i.match_key = m.id group by m.season order by m.season desc limit 20`
    },
    {
      id: 'top_batters',
      label: 'Top Batters',
      description: `Run scorers · ${scopeSuffix}`,
      sql: `select pm.player_name, pm.team, count(*) filter (where pm.batted)::int as inn, sum(coalesce(pm.runs, 0))::int as runs, sum(coalesce(pm.balls, 0))::int as balls, max(coalesce(pm.runs, 0))::int as hs, round(sum(coalesce(pm.runs, 0))::numeric / nullif(count(*) filter (where pm.batted and not coalesce(pm.not_out, false)), 0), 1) as avg, round(sum(coalesce(pm.runs, 0))::numeric * 100 / nullif(sum(coalesce(pm.balls, 0)), 0), 1) as sr, max(pm.match_date) filter (where pm.batted) as match_date from player_match_stats pm where pm.batted ${seasonFilter} ${teamFilter} group by pm.player_name, pm.team order by runs desc limit 30`
    },
    {
      id: 'top_bowlers',
      label: 'Top Bowlers',
      description: `Wicket takers · ${scopeSuffix}`,
      sql: `select pm.player_name, pm.team, count(*) filter (where pm.bowled)::int as inn, sum(coalesce(pm.wickets, 0))::int as wickets, sum(coalesce(pm.runs_conceded, 0))::int as runs_conceded, round(sum(coalesce(pm.balls_bowled, 0))::numeric / 6, 1) as overs_est, round(sum(coalesce(pm.runs_conceded, 0))::numeric * 6 / nullif(sum(coalesce(pm.balls_bowled, 0)), 0), 2) as econ, round(sum(coalesce(pm.runs_conceded, 0))::numeric / nullif(sum(coalesce(pm.wickets, 0)), 0), 1) as avg, max(pm.match_date) filter (where pm.bowled) as match_date from player_match_stats pm where pm.bowled ${seasonFilter} ${teamFilter} group by pm.player_name, pm.team order by wickets desc, econ asc nulls last limit 30`
    },
    {
      id: 'dismissal_patterns',
      label: 'Dismissal Patterns',
      description: `Latest dismissal video bridge · ${scopeSuffix}`,
      sql: `select pm.player_name, coalesce(nullif(trim(pm.dismissal_type), ''), 'Out') as dismissal_type, count(*)::int as times, max(pm.match_date) as match_date from player_match_stats pm where pm.batted and not coalesce(pm.not_out, false) ${seasonFilter} ${teamFilter} group by pm.player_name, coalesce(nullif(trim(pm.dismissal_type), ''), 'Out') order by times desc, match_date desc limit 40`
    },
    {
      id: 'pace_vs_spin',
      label: 'Pace vs Spin Batting',
      description: `SR & dismissals vs bowler type · ${scopeSuffix}`,
      sql: `select d.batter_name, d.bowler_type, count(*) filter (where coalesce(d.wide_runs, 0) = 0)::int as balls, sum(coalesce(d.batter_runs, 0))::int as runs, count(*) filter (where d.is_wicket and coalesce(d.outcome_text, '') not ilike '%run out%')::int as outs, round(sum(coalesce(d.batter_runs, 0))::numeric * 100 / nullif(count(*) filter (where coalesce(d.wide_runs, 0) = 0), 0), 1) as sr from deliveries d where ${delSeasonClause} ${delTeamClause} and d.bowler_type in ('pace', 'spin') group by d.batter_name, d.bowler_type having count(*) filter (where coalesce(d.wide_runs, 0) = 0) >= 12 order by runs desc limit 40`
    },
    {
      id: 'recent_matches',
      label: 'Recent Matches',
      description: `Latest 40 results · ${scopeSuffix}`,
      sql: `select m.match_date, m.season, m.team, m.opponent, m.result, m.grade, m.venue from matches m where m.match_date is not null ${matchSeasonFilter} ${matchTeamFilter} order by m.match_date desc limit 40`
    }
  ];
}

export function buildAiStarters({ teamName = '' } = {}) {
  const cleanTeam = String(teamName || '').trim();
  const base = [
    { label: 'Library Overview', q: 'How many matches, innings, and deliveries are currently loaded by season?' },
    { label: 'Batting Collapses', q: 'Find batting collapses where a team lost 4+ wickets for 20 runs or fewer in an innings, including match_date and teams.' },
    { label: 'Death Bowlers', q: 'Who are the top death-overs bowlers (overs 16 to 20, min 18 balls) by economy and wickets? Include bowler_name.' },
    { label: 'Spin vs Pace', q: 'Compare the top batters against spin vs pace with runs, balls, strike rate, and outs.' },
    { label: 'Closest Finishes', q: 'Find the closest nail-biter finishes or biggest successful run chases in the database.' }
  ];
  if (cleanTeam) {
    base.unshift({
      label: `${cleanTeam} Trends`,
      q: `For ${cleanTeam}, summarize top dismissal types and highest-impact match performances this season with player_name and match_date.`
    });
  }
  return base;
}

export function downloadRowsAsCsv(rows, filename = 'match-explorer-results.csv') {
  if (!Array.isArray(rows) || !rows.length || typeof document === 'undefined') return;
  const cols = Object.keys(rows[0]);
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function askMatchExplorerAI({
  question,
  mode = 'stateful',
  speed = 'fast',
  priorMessages = [],
  catalogText = '',
  signal = null,
  onStep = null
} = {}) {
  const q = String(question || '').trim();
  if (!q) throw new Error('Enter a question first.');

  const settingsModel = getGeminiConfig().model || 'gemini-2.5-pro';
  const model = speed === 'deep' ? settingsModel : 'gemini-2.5-flash';
  const modelLabel = speed === 'deep' ? `Deep (${model})` : `Fast (${model})`;
  const thinkingLevel = speed === 'fast' ? 'low' : '';

  const priorContext = mode === 'stateful' && Array.isArray(priorMessages) && priorMessages.length
    ? priorMessages.slice(-10).map((m) => `${String(m.role || '').toUpperCase()}: ${m.text || ''}${m.sql ? `\n[SQL used: ${m.sql}]` : ''}`).join('\n\n')
    : '';

  const catalogSection = catalogText
    ? `${catalogText}\n\nFAST-PATH RULE: Write the final answer SQL directly in Step 1 whenever the exact spellings are listed above.\n\n`
    : '';

  const scratchpad = [];
  let finalAnswer = '';
  let lastSql = '';
  let lastRows = [];
  const t0 = Date.now();
  const MAX_STEPS = 6;

  try {
    for (let step = 1; step <= MAX_STEPS; step++) {
      if (signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
      const lastEntry = scratchpad[scratchpad.length - 1];
      const stepGuidance = step === MAX_STEPS - 1
        ? `STEP BUDGET (${step}/${MAX_STEPS}): Last query step — run the COMPLETE final answer SQL query now.`
        : (step === MAX_STEPS && lastEntry && !lastEntry.error
          ? `STEP BUDGET (${step}/${MAX_STEPS}): FINAL STEP — respond with { "action": "answer", "summary": "..." }.`
          : `STEP BUDGET: Step ${step} of ${MAX_STEPS}. Write the full answer query as early as possible.`);

      const prompt = `${EXPLORER_SCHEMA_GUIDE}

${catalogSection}${priorContext ? `PREVIOUS CONVERSATION CONTEXT (only carry over filters if this is clearly a follow-up):\n${priorContext}\n\n` : ''}USER QUESTION:
${q}

${scratchpad.length ? `EXPLORATION STEPS ALREADY RUN:\n${scratchpad.map((s, i) => `Step ${i + 1} (${s.reason}):\nSQL: ${s.sql}\nResult (${s.error ? `ERROR: ${s.error}` : `${s.rows.length} rows, sample: ${JSON.stringify(s.rows.slice(0, 12))}`})`).join('\n\n')}\n\n` : ''}${stepGuidance}

Respond in STRICT JSON matching ONE shape:
1. { "action": "query", "reason": "short explanation", "sql": "SELECT ..." }
2. { "action": "answer", "summary": "Concise cricket coaching/analytics answer based strictly on returned rows" }`;

      onStep?.(step === 1 ? 'Querying...' : `Step ${step}...`);
      let parsed;
      try {
        parsed = await callGeminiJson({
          parts: [{ text: prompt }],
          temperature: 0.2,
          modelOverride: model,
          thinkingLevel,
          signal,
          onRetry: (att, maxAtt) => onStep?.(`Retry ${att}/${maxAtt}...`)
        });
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        if (err?.code === 'MISSING_API_KEY') throw err;
        if (step < MAX_STEPS && /JSON|Unexpected token|empty response/i.test(err?.message || '')) {
          scratchpad.push({ reason: 'JSON repair', sql: '', rows: [], error: `Invalid JSON: ${err.message}. Return ONLY valid JSON.` });
          continue;
        }
        throw err;
      }

      if (signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
      if (parsed?.action === 'query' && parsed?.sql) {
        lastSql = String(parsed.sql).trim();
        try {
          const rows = await runExplorerReadonlySql(lastSql, 300);
          if (signal?.aborted) throw new DOMException('Cancelled by user', 'AbortError');
          lastRows = rows;
          scratchpad.push({ reason: String(parsed.reason || 'Query'), sql: lastSql, rows });
          if (step === MAX_STEPS) {
            finalAnswer = `Ran ${scratchpad.length} SQL steps. Latest query returned ${rows.length} row${rows.length === 1 ? '' : 's'}.`;
          }
        } catch (sqlErr) {
          if (sqlErr?.name === 'AbortError' || signal?.aborted) throw sqlErr;
          scratchpad.push({ reason: String(parsed.reason || 'Query'), sql: lastSql, rows: [], error: sqlErr.message });
          if (/permission denied|Coach or Owner access required/i.test(sqlErr.message || '')) {
            throw sqlErr;
          }
        }
      } else {
        if (!lastSql && parsed?.sql) lastSql = String(parsed.sql).trim();
        finalAnswer = String(parsed?.summary || 'Done.').trim();
        break;
      }
    }

    return {
      text: finalAnswer || `Returned ${lastRows.length} row${lastRows.length === 1 ? '' : 's'}.`,
      sql: lastSql,
      rows: lastRows,
      steps: scratchpad.map((s) => s.reason),
      modelLabel,
      elapsedSec: ((Date.now() - t0) / 1000).toFixed(1),
      aborted: false
    };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      return {
        text: lastRows.length
          ? `Stopped after ${scratchpad.length} step${scratchpad.length === 1 ? '' : 's'} (showing latest ${lastRows.length} rows).`
          : 'Query cancelled.',
        sql: lastSql,
        rows: lastRows,
        steps: scratchpad.map((s) => s.reason),
        modelLabel,
        elapsedSec: ((Date.now() - t0) / 1000).toFixed(1),
        aborted: true
      };
    }
    throw err;
  }
}
