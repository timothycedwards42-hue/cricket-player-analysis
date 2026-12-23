const fs = require('fs');
const path = require('path');
const assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const scriptBlocks = html.match(/<script>([\s\S]*?)<\/script>/g);
assert(scriptBlocks && scriptBlocks.length === 1, 'Expected 1 inline script block');
const jsCode = scriptBlocks[0].replace(/^<script>|<\/script>$/g, '');

// 1. Full syntax validation
new Function(jsCode);

// 2. Verify ZERO missing DOM IDs and ZERO duplicate function names
const idDefs = new Set();
let m;
const idRe = /\bid="([^"]+)"/g;
while ((m = idRe.exec(html))) idDefs.add(m[1]);
const missingIds = new Set();
const getElRe = /getElementById\(['"]([^'"]+)['"]\)/g;
while ((m = getElRe.exec(jsCode))) {
  if (!idDefs.has(m[1])) missingIds.add(m[1]);
}
const fnCounts = {};
const fnRe = /\b(?:async\s+)?function\s+([a-zA-Z0-9_$]+)\s*\(/g;
while ((m = fnRe.exec(jsCode))) fnCounts[m[1]] = (fnCounts[m[1]] || 0) + 1;
const dupFns = Object.entries(fnCounts).filter(([, c]) => c > 1);

assert.strictEqual(missingIds.size, 0, 'Missing DOM IDs found: ' + [...missingIds].join(', '));
assert.strictEqual(dupFns.length, 0, 'Duplicate functions found: ' + JSON.stringify(dupFns));

// 3. Extract & unit-test safeParseModelJson + PlayerIdentity helpers
const extractFn = (name) => {
  const idx = jsCode.indexOf('function ' + name + '(');
  assert(idx !== -1, 'Could not find function ' + name);
  let depth = 0, started = false, end = idx;
  for (let i = idx; i < jsCode.length; i++) {
    if (jsCode[i] === '{') { depth++; started = true; }
    else if (jsCode[i] === '}') { depth--; if (started && depth === 0) { end = i + 1; break; } }
  }
  return jsCode.slice(idx, end);
};

const sandboxCode = [
  'const playerAliasMap = new Map();',
  'const COACH_NICKNAME_GROUPS = ' + jsCode.match(/const COACH_NICKNAME_GROUPS = (\[[\s\S]*?\]);/)[1] + ';',
  extractFn('ballsToOversText'),
  extractFn('safeParseModelJson'),
  extractFn('parseCoachPlayerNameParts'),
  extractFn('areFirstNamesEquivalent'),
  extractFn('resolveCanonicalCoachPlayerName'),
  extractFn('mergeCoachSeasonStats'),
  extractFn('buildPlayerNameVariants'),
  extractFn('buildPostgrestPlayerOrFilter'),
  extractFn('dedupePlayerMatchLog'),
  extractFn('dedupePlayerSeasonStats'),
  'return { safeParseModelJson, resolveCanonicalCoachPlayerName, buildPlayerNameVariants, buildPostgrestPlayerOrFilter, dedupePlayerMatchLog, dedupePlayerSeasonStats, playerAliasMap };'
].join('\n');

const api = new Function(sandboxCode)();

// Test safeParseModelJson with prose wrapper + markdown fence + raw newlines inside SQL string
const messy = 'Sure! Here is your JSON:\n```json\n{"action":"query","sql":"SELECT *\nFROM matches\nWHERE team = \'NS\'"}\n```\nHope that helps!';
const parsed = api.safeParseModelJson(messy);
assert.strictEqual(parsed.action, 'query');
assert(parsed.sql.includes('FROM matches'));

// Test PlayerIdentity resolution
assert.strictEqual(api.resolveCanonicalCoachPlayerName('R Edwards', ['Roman Edwards'], ['R Edwards'], ['Ryan Edwards']), 'Roman Edwards');
assert.strictEqual(api.resolveCanonicalCoachPlayerName('S Elliot', [], ['S Elliot', 'Stirling Elliot'], ['Sam Elliot']), 'Stirling Elliot');
assert.strictEqual(api.resolveCanonicalCoachPlayerName('Thomas Brownie', ['Tom Brownie'], ['Thomas Brownie'], []), 'Tom Brownie');
api.playerAliasMap.set('r bowes', 'Ray Bowes');
assert.strictEqual(api.resolveCanonicalCoachPlayerName('R Bowes', [], ['R Bowes'], []), 'Ray Bowes');

// Test special-character PostgREST quoting
const orStr = api.buildPostgrestPlayerOrFilter(api.buildPlayerNameVariants("Liam O'Connor"));
assert(orStr.includes('player_name.ilike."Liam O\'Connor"'));
assert(orStr.includes('player_name.ilike."L O\'Connor"'));

// Test match deduplication (Benji Rich + B Rich ghost row)
const deduped = api.dedupePlayerMatchLog([
  { match_key: 'm1', match_date: '2026-11-28', team: 'Mosman', opponent: 'Mixed', batted: false, bowled: false, runs: 0, wickets: 0 },
  { match_key: 'm1', match_date: '2026-11-28', team: 'Mosman', opponent: 'Mixed', batted: true, runs: 19, balls: 22, not_out: true, bowled: true, overs: '2.4', balls_bowled: 16, runs_conceded: 28, wickets: 0 }
]);
assert.strictEqual(deduped.length, 1);
assert.strictEqual(deduped[0].runs, 19);
assert.strictEqual(deduped[0].overs, '2.4');

// Test season stats deduplication
const sDedup = api.dedupePlayerSeasonStats([
  { season: '2026/27', team: 'North Shore', innings_batted: 4, not_outs: 1, runs: 90, balls_faced: 100, innings_bowled: 3, balls_bowled: 36, wickets: 3, runs_conceded: 30 },
  { season: '2026/27', team: 'North Shore', innings_batted: 2, not_outs: 0, runs: 60, balls_faced: 50, innings_bowled: 1, balls_bowled: 12, wickets: 2, runs_conceded: 10 }
]);
assert.strictEqual(sDedup.length, 1);
assert.strictEqual(sDedup[0].runs, 150);
assert.strictEqual(sDedup[0].batting_average, 30);
assert.strictEqual(sDedup[0].wickets, 5);
assert.strictEqual(sDedup[0].bowling_average, 8);

console.log('ALL CHECKS PASSED: Syntax OK, 0 missing DOM IDs, 0 duplicate functions, all unit tests passed!');
