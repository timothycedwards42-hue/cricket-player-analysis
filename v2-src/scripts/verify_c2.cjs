const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const repoRoot = path.resolve(__dirname, '..', '..');
const v2SrcRoot = path.join(repoRoot, 'v2-src');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2607}-\u{26FF}\u{2700}-\u{27BF}]/u;

function checkNoEmojisStrict(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  for (const ch of text) {
    if (ch === '★' || ch === '☆') continue;
    if (EMOJI_RE.test(ch)) {
      throw new Error(`Disallowed emoji/pictograph "${ch}" in ${path.relative(repoRoot, filePath)}`);
    }
  }
}

async function run() {
  let checks = 0;
  const pass = (msg) => {
    checks += 1;
    console.log(`  PASS: ${msg}`);
  };

  console.log('Verifying Option C2: GameDay Command Center & SCA Scorebook...');

  const engUrl = pathToFileURL(path.join(v2SrcRoot, 'src/field/scorebookEngine.js')).href;
  const eng = await import(engUrl);

  assert.ok(eng.MATCH_FORMAT_PRESETS.some((p) => p.id === 'sca_jnr_20'), 'Missing SCA Junior 20ov preset');
  assert.ok(eng.MATCH_FORMAT_PRESETS.some((p) => p.id === 'sca_jnr_25'), 'Missing SCA Junior 25ov preset');
  pass('SCA Junior and standard match format presets present');

  const match = eng.createMatchRecord({
    teamName: 'Bulls U13',
    opponent: 'Eagles U13',
    venue: 'Memorial Oval',
    formatId: 'sca_jnr_20',
    selectedPlayers: ['Roman', 'Theo', 'Liam', 'Noah']
  });
  assert.strictEqual(match.oversLimit, 20);
  assert.strictEqual(match.maxOversPerBowler, 4);
  assert.strictEqual(match.retireBalls, 30);
  assert.strictEqual(match.innings.length, 2);
  pass('createMatchRecord initializes match metadata, checklist, and two innings');

  // Simulate a complete over with wide, no-ball, bye, boundary, single, and wicket
  let inn = { ...match.innings[0], striker: 'Roman', nonStriker: 'Theo', bowler: 'Bowler A' };

  // Ball 1: 1 run (strike rotates to Theo)
  inn = eng.recordBallEvent(inn, { batRuns: 1 });
  assert.strictEqual(inn.striker, 'Theo', 'Strike must rotate on 1 run');

  // Ball 1b: wide (not legal, +1 extra, strike stays Theo)
  inn = eng.recordBallEvent(inn, { extraType: 'wd', extraRuns: 1 });
  assert.strictEqual(inn.striker, 'Theo', 'Strike stays on 1wd');

  // Ball 2: 4 runs (Theo)
  inn = eng.recordBallEvent(inn, { batRuns: 4 });

  // Ball 2b: no ball + 1 bat run (not legal, total +2, strike rotates to Roman)
  inn = eng.recordBallEvent(inn, { extraType: 'nb', extraRuns: 1, batRuns: 1 });
  assert.strictEqual(inn.striker, 'Roman', 'Strike rotates on bat run off no-ball');

  // Ball 3: 1 bye (legal, bowler NOT charged, strike rotates to Theo)
  inn = eng.recordBallEvent(inn, { extraType: 'b', extraRuns: 1 });
  assert.strictEqual(inn.striker, 'Theo', 'Strike rotates on 1 bye');

  // Ball 4: 0 runs
  inn = eng.recordBallEvent(inn, { batRuns: 0 });

  // Ball 5: Wicket caught (bowler credited, Liam comes in)
  inn = eng.recordBallEvent(inn, {
    isWicket: true,
    dismissalType: 'caught',
    outBatter: 'Theo',
    fielder: 'Keeper',
    newBatter: 'Liam'
  });
  assert.strictEqual(inn.striker, 'Liam', 'Incoming batter replaces dismissed striker');

  // Ball 6: 0 runs (completes over -> auto strike swap to Roman)
  inn = eng.recordBallEvent(inn, { batRuns: 0 });
  assert.strictEqual(inn.striker, 'Roman', 'Strike rotates at end of over');

  const st1 = eng.computeInningsStats(inn);
  assert.strictEqual(st1.runs, 9, `Expected 9 runs (1+1+4+2+1+0+0+0), got ${st1.runs}`);
  assert.strictEqual(st1.wickets, 1);
  assert.strictEqual(st1.legalBalls, 6);
  assert.strictEqual(st1.oversText, '1.0');
  assert.strictEqual(st1.extras, 3);
  assert.strictEqual(st1.fow.length, 1);
  assert.strictEqual(st1.bowlers[0].runs, 8, 'Bye must not be charged to bowler');
  assert.strictEqual(st1.bowlers[0].wickets, 1);
  assert.strictEqual(st1.bowlers[0].wides, 1);
  assert.strictEqual(st1.bowlers[0].noBalls, 1);
  pass('Scoring engine accurately calculates runs, extras, bowler figures, wickets, FoW, and strike rotation');

  // Undo last ball restores exact prior state
  const undone = eng.undoLastBall(inn);
  const stUndo = eng.computeInningsStats(undone);
  assert.strictEqual(stUndo.legalBalls, 5);
  assert.strictEqual(undone.striker, 'Liam', 'Undo must restore striker before end-of-over swap');
  pass('undoLastBall restores balls, legal count, and crease state deterministically');

  // Maiden over check
  let maidenInn = { ...match.innings[0], striker: 'Roman', nonStriker: 'Theo', bowler: 'Bowler M' };
  for (let i = 0; i < 6; i++) maidenInn = eng.recordBallEvent(maidenInn, { batRuns: 0 });
  assert.strictEqual(eng.computeInningsStats(maidenInn).bowlers[0].maidens, 1, '6 dot balls must count as 1 maiden');

  // Junior retirement check
  maidenInn = eng.recordBallEvent(maidenInn, { type: 'retire', outBatter: 'Roman', newBatter: 'Noah' });
  const retStats = eng.computeInningsStats(maidenInn);
  assert.strictEqual(retStats.wickets, 0, 'Retirement not out must not count as a wicket');
  assert.strictEqual(retStats.batters.find((b) => b.name === 'Roman').retired, true);
  assert.strictEqual(maidenInn.striker, 'Theo', 'Non-retired striker remains unaffected');
  pass('Maiden over detection and junior SCA retire-not-out verified');

  // Chase info + CSV/text export
  const chaseInn = eng.recordBallEvent({ ...match.innings[1], oversLimit: 20, striker: 'Opp 1', nonStriker: 'Opp 2', bowler: 'Roman' }, { batRuns: 4 });
  const chase = eng.computeChaseInfo(inn, chaseInn);
  assert.strictEqual(chase.target, 10);
  assert.strictEqual(chase.runsNeeded, 6);
  assert.strictEqual(chase.ballsRemaining, 119);
  assert.strictEqual(chase.won, false);

  const builtMatch = { ...match, innings: [inn, chaseInn] };
  assert.ok(eng.buildScorecardText(builtMatch).includes('Bulls U13 vs Eagles U13'));
  assert.ok(eng.buildScorecardCsv(builtMatch).includes('Batting') && eng.buildScorecardCsv(builtMatch).includes('Bowling'));
  pass('Chase calculation, plain-text scorecard summary, and CSV export verified');

  // Static wiring & zero-emoji checks
  const liveEngUrl = pathToFileURL(path.join(v2SrcRoot, 'src/field/liveFeedEngine.js')).href;
  const liveEng = await import(liveEngUrl);
  const sampleDelivs = [
    { innings_number: 1, over_number: 1, seq: 1, batter_name: 'Roman', bowler_name: 'B1', batter_runs: 4, wide_runs: 0, no_ball_runs: 0, bye_runs: 0, leg_bye_runs: 0, is_legal: true, is_wicket: false, outcome_text: '' },
    { innings_number: 1, over_number: 1, seq: 2, batter_name: 'Roman', bowler_name: 'B1', batter_runs: 0, wide_runs: 1, no_ball_runs: 0, bye_runs: 0, leg_bye_runs: 0, is_legal: false, is_wicket: false, outcome_text: 'wide' },
    { innings_number: 1, over_number: 1, seq: 3, batter_name: 'Roman', bowler_name: 'B1', batter_runs: 0, wide_runs: 0, no_ball_runs: 0, bye_runs: 0, leg_bye_runs: 0, is_legal: true, is_wicket: true, outcome_text: 'bowled' }
  ];
  const liveSum = liveEng.summarizeDeliveries(sampleDelivs);
  assert.strictEqual(liveSum.runs, 5);
  assert.strictEqual(liveSum.wickets, 1);
  assert.strictEqual(liveSum.legalBalls, 2);
  assert.strictEqual(liveSum.oversText, '0.2');
  assert.strictEqual(liveSum.extras, 1);
  assert.strictEqual(liveSum.fow.length, 1);
  assert.strictEqual(liveSum.overs.length, 1);
  assert.strictEqual(liveEng.formatDeliveryChip(sampleDelivs[0]), '4');
  assert.strictEqual(liveEng.formatDeliveryChip(sampleDelivs[1]), 'wd');
  assert.strictEqual(liveEng.formatDeliveryChip(sampleDelivs[2]), 'W');
  pass('liveFeedEngine summarizes deliveries, overs, extras, wickets, and FoW accurately');

  // Stage 1 regression test: Mosman U10 Boland vs LCCC U10 Boys Konstas (12 Dec 2026)
  // Raw: Konstas 90 (2w), Boland 158 (5 unique / 6 delivery wickets)
  // Stage 1 (+4 per opp wicket): Konstas = 90 + 24 = 114, Boland = 158 + 8 = 166
  const s1Match = { team: 'Mosman U10 Boland', opponent: 'LCCC U10 Boys Konstas', grade: 'Saturday U10 North Stage 1' };
  const s1Inn1 = { innings_number: 1, total_score: 90, total_wickets: 2, total_overs: 20, is_stage_1: true };
  const s1Inn2 = { innings_number: 2, total_score: 158, total_wickets: 5, total_overs: 20, is_stage_1: true };
  assert.strictEqual(liveEng.isStage1MatchFeed(s1Match, [s1Inn1, s1Inn2]), true);
  assert.strictEqual(liveEng.isStage1MatchFeed({ team: 'North Shore U13/1', grade: 'U13 Div 1' }, [{ is_stage_1: false }]), false);
  const d1 = liveEng.computeStage1InningsDisplay({
    stage1: true, inningsNumber: 1, innRow: s1Inn1, innSummary: { runs: 90, wickets: 2, oversText: '20.0' }, oppRow: s1Inn2, oppSummary: { runs: 158, wickets: 6, oversText: '20.0' }
  });
  const d2 = liveEng.computeStage1InningsDisplay({
    stage1: true, inningsNumber: 2, innRow: s1Inn2, innSummary: { runs: 158, wickets: 6, oversText: '20.0' }, oppRow: s1Inn1, oppSummary: { runs: 90, wickets: 2, oversText: '20.0' }
  });
  assert.strictEqual(d1.displayScore, 114, 'Konstas Stage 1 score must be 90 + 6*4 = 114');
  assert.strictEqual(d1.bonusRuns, 24);
  assert.strictEqual(d2.displayScore, 166, 'Boland Stage 1 score must be 158 + 2*4 = 166');
  assert.strictEqual(d2.bonusRuns, 8);
  assert.strictEqual(d2.ownWicketsLost, 6, 'Stage 1 uses max delivery wicket count (6) over unique scorecard wickets (5)');
  pass('Stage 1 +4 opponent-wicket bonus rules verified (Konstas 114, Boland 166)');

  const coachingDataSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/data/coachingData.js'), 'utf8');
  assert.ok(coachingDataSrc.includes('gameDays') && coachingDataSrc.includes('saveTeamGameDays'), 'coachingData.js must preserve gameDays and export saveTeamGameDays');

  const fieldStorageSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/data/fieldStorage.js'), 'utf8');
  assert.ok(fieldStorageSrc.includes('gameday_save'), 'fieldStorage.js must include gameday_save executor');

  const fieldMainSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/field/fieldMain.js'), 'utf8');
  assert.ok(fieldMainSrc.includes("id: 'gameday'") && fieldMainSrc.includes("label: 'Live'"), 'fieldMain.js must register gameday and Live tabs');
  assert.ok(fieldMainSrc.includes('createLiveFeedPanel'), 'fieldMain.js must mount createLiveFeedPanel');
  assert.ok(fieldMainSrc.includes('onDeleteSession: handleDeleteSession'), 'fieldMain.js must keep onDeleteSession wired');

  const coachingHubSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/ui/coachingHub.js'), 'utf8');
  assert.ok(coachingHubSrc.includes('gameDays'), 'coachingHub.js must preserve gameDays');
  pass('Data persistence, outbox wiring, and Live PlayCricket tab integration verified');

  // Verify Upcoming / Live / Completed match state classification & sorting
  const today = '2026-12-27';
  const stUp = liveEng.classifyMatchState({ id: 'm1', match_date: '2027-01-17', result: '' }, { todayIso: today });
  assert.strictEqual(stUp.state, 'upcoming');
  const stLive = liveEng.classifyMatchState(
    { id: 'm2', match_date: today, result: '' },
    { feed: { innings: [{ total_score: 42 }], deliveries: [] }, todayIso: today }
  );
  assert.strictEqual(stLive.state, 'live');
  const stDone = liveEng.classifyMatchState({ id: 'm3', match_date: '2026-12-12', result: 'Won by 52 runs' }, { todayIso: today });
  assert.strictEqual(stDone.state, 'completed');
  const merged = liveEng.mergeAndSortLiveMatches(
    [
      { id: 'done1', match_date: '2026-12-12', opponent: 'Konstas', result: 'Won' },
      { id: 'up2', match_date: '2027-01-24', opponent: 'Starc', result: '' },
      { id: 'up1', match_date: '2027-01-17', opponent: 'Cummins', result: '' }
    ],
    [{ id: 'gd1', date: '2027-01-31', opponent: 'Lyon', status: 'upcoming' }],
    { teamName: 'Mosman U10 Boland', todayIso: today }
  );
  assert.strictEqual(merged.defaultMatchId, 'up1', 'Next soonest upcoming match should be selected by default');
  assert.deepStrictEqual(merged.matches.map((m) => m.id), ['gd:gd1', 'up2', 'up1', 'done1']);
  pass('Upcoming / Live / Completed match state classification and sorting verified');

  // Current crease batters & strike rotation
  const creaseDelivs = [
    { over_number: 1, seq: 1, batter_name: 'Theo Edwards', bowler_name: 'B1', batter_runs: 1, is_legal: true, is_wicket: false },
    { over_number: 1, seq: 2, batter_name: 'Sam Patel', bowler_name: 'B1', batter_runs: 4, is_legal: true, is_wicket: false },
    { over_number: 1, seq: 3, batter_name: 'Sam Patel', bowler_name: 'B1', batter_runs: 1, is_legal: true, is_wicket: false }
  ];
  const creaseAfterOdd = liveEng.getCurrentCreaseBatters(creaseDelivs);
  assert.strictEqual(creaseAfterOdd.length, 2);
  assert.strictEqual(creaseAfterOdd[0].name, 'Theo Edwards', 'Odd run mid-over should put partner on strike');
  assert.strictEqual(creaseAfterOdd[0].onStrike, true);
  assert.strictEqual(creaseAfterOdd[0].runs, 1);
  assert.strictEqual(creaseAfterOdd[0].balls, 1);
  assert.strictEqual(creaseAfterOdd[1].name, 'Sam Patel');
  assert.strictEqual(creaseAfterOdd[1].onStrike, false);
  assert.strictEqual(creaseAfterOdd[1].runs, 5);
  assert.strictEqual(creaseAfterOdd[1].balls, 2);

  // End of over after dot ball swaps strike
  const endOverDelivs = [
    ...creaseDelivs,
    { over_number: 1, seq: 4, batter_name: 'Theo Edwards', bowler_name: 'B1', batter_runs: 0, is_legal: true, is_wicket: false },
    { over_number: 1, seq: 5, batter_name: 'Theo Edwards', bowler_name: 'B1', batter_runs: 2, is_legal: true, is_wicket: false },
    { over_number: 1, seq: 6, batter_name: 'Theo Edwards', bowler_name: 'B1', batter_runs: 0, is_legal: true, is_wicket: false }
  ];
  const creaseEndOver = liveEng.getCurrentCreaseBatters(endOverDelivs);
  assert.strictEqual(creaseEndOver[0].name, 'Sam Patel', 'End of over after even/dot ball should rotate strike');
  assert.strictEqual(creaseEndOver[0].onStrike, true);
  assert.strictEqual(creaseEndOver[1].name, 'Theo Edwards');
  assert.strictEqual(creaseEndOver[1].runs, 3);
  assert.strictEqual(creaseEndOver[1].balls, 4);

  // Non-striker run-out reconciliation (striker not out in official player_match_stats)
  const nsRunOutDelivs = [
    { over_number: 33, seq: 1, batter_name: 'Harvey Atkinson', bowler_name: 'V Rajput', batter_runs: 2, is_legal: true, is_wicket: false },
    { over_number: 34, seq: 1, batter_name: 'Roman Edwards', bowler_name: 'Kabir Gohel', batter_runs: 0, is_legal: true, is_wicket: true }
  ];
  const nsPms = [
    { player_name: 'Roman Edwards', runs: 23, balls: 33, not_out: true, dismissal: 'Not out' },
    { player_name: 'Harvey Atkinson', runs: 13, balls: 24, not_out: false, dismissal: 'run out' }
  ];
  const nsSum = liveEng.summarizeDeliveries(nsRunOutDelivs);
  const nsCrease = liveEng.getCurrentCreaseBatters(nsRunOutDelivs, nsSum, { stage1: false, fallbackBatters: nsPms });
  assert.strictEqual(nsCrease.length, 1, 'Only the officially not-out batter should remain at close');
  assert.strictEqual(nsCrease[0].name, 'Roman Edwards');
  assert.strictEqual(nsCrease[0].runs, 23);
  const nsIns = liveEng.computeLiveMatchInsights(nsRunOutDelivs, nsSum, { stage1: false, fallbackBatters: nsPms });
  assert.strictEqual(nsIns.lastWicket.batter, 'Harvey Atkinson', 'Last Wkt should resolve to the run-out non-striker');
  assert.strictEqual(nsIns.lastWicket.runs, 13);
  assert.strictEqual(nsIns.lastWicket.balls, 24);
  pass('Current crease batters (runs/balls), strike rotation, and non-striker run-outs verified');

  // Broadcast essentials & Score Worm
  const curBowl = liveEng.getCurrentBowler(endOverDelivs);
  assert.strictEqual(curBowl.name, 'B1');
  assert.strictEqual(curBowl.oversText, '1.0');
  assert.strictEqual(curBowl.runs, 8);
  const bIns = liveEng.computeLiveMatchInsights(endOverDelivs, null, {
    match: { grade: 'Saturday U10 North Stage 1' },
    stage1: false
  });
  assert.strictEqual(bIns.partnership.runs, 8);
  assert.strictEqual(bIns.partnership.balls, 6);
  assert.strictEqual(bIns.scheduledOvers, 20);
  const wormPts = liveEng.buildWormSeries(liveEng.summarizeDeliveries(endOverDelivs));
  assert.strictEqual(wormPts.length, 2);
  assert.strictEqual(wormPts[1].runs, 8);
  pass('Broadcast essentials (current bowler, partnership, RRR overs, Score Worm) verified');

  // Bowling Spells Planner (ordered spells, live bowled consumption, quota & unassigned math)
  const spPlan = liveEng.computeBowlingSpellsPlan({
    totalOvers: 20,
    maxOversPerBowler: 4,
    spells: [
      { id: 's1', bowler: 'Harry', overs: 2 },
      { id: 's2', bowler: 'Gustaaf', overs: 3 },
      { id: 's3', bowler: 'Harry', overs: 2 }
    ],
    bowledBallsByBowler: { harry: 12, gustaaf: 9 }
  });
  assert.strictEqual(spPlan.spells[0].status, 'done', 'Harry spell 1 (2/2 ov) should be done');
  assert.strictEqual(spPlan.spells[1].status, 'active', 'Gustaaf spell 2 (1.3/3 ov) should be active');
  assert.strictEqual(spPlan.spells[1].remainingText, '1.3');
  assert.strictEqual(spPlan.spells[2].status, 'upcoming', 'Harry spell 3 (2 ov) should still be upcoming');
  assert.strictEqual(spPlan.totalBowledText, '3.3');
  assert.strictEqual(spPlan.plannedRemainingText, '3.3');
  assert.strictEqual(spPlan.unassignedText, '13.0', '20 - 3.3 bowled - 3.3 planned rem = 13.0 to fill');
  assert.strictEqual(spPlan.spells[0].bowlerOverQuota, false);
  pass('Bowling Spells Planner (live bowled consumption, remaining & unassigned overs) verified');

  const emojiFiles = [
    path.join(v2SrcRoot, 'src/field/scorebookEngine.js'),
    path.join(v2SrcRoot, 'src/field/gameDayPanel.js'),
    path.join(v2SrcRoot, 'src/field/liveFeedEngine.js'),
    path.join(v2SrcRoot, 'src/field/liveFeedPanel.js'),
    path.join(v2SrcRoot, 'src/field/fieldMain.js'),
    path.join(v2SrcRoot, 'src/field/fieldStyles.css')
  ];
  for (const f of emojiFiles) checkNoEmojisStrict(f);
  pass('Zero disallowed emojis/pictographs across all Option C2 / Live Feed files');

  console.log(`\nALL ${checks} OPTION C2 CHECKS PASSED.`);
  process.exit(0);
}

run().catch((err) => {
  console.error('\nC2 VERIFICATION FAILED:', err?.stack || err?.message || err);
  process.exit(1);
});
