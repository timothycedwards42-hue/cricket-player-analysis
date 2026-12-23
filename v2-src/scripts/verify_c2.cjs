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
