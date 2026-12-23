const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const v2SrcRoot = path.resolve(__dirname, '..');

function checkNoEmojisInUi() {
  const uiFiles = [
    path.join(v2SrcRoot, 'src', 'ui', 'matchExplorerPanel.js'),
    path.join(v2SrcRoot, 'src', 'ui', 'coachBrief.js'),
    path.join(v2SrcRoot, 'src', 'ui', 'coachingHub.js')
  ];
  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const fp of uiFiles) {
    const content = fs.readFileSync(fp, 'utf8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(emojiRe);
      assert(
        !match,
        `Emoji "${match && match[0]}" found in ${path.relative(v2SrcRoot, fp)}:${i + 1}`
      );
    }
  }
}

async function checkStatVideoBridge() {
  const bridgeUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'data', 'statVideoBridge.js')).href;
  const bridge = await import(bridgeUrl);

  const index = bridge.buildClipIndex([
    { id: 'c1', player_name: 'Roman Edwards', discipline: 'batting', file_stamp: '2026-11-28 14:10', saved_at: '2026-11-28T04:10:00Z' },
    { id: 'c2', player_name: 'Roman Edwards', discipline: 'bowling', file_stamp: '2026-11-29 10:00', saved_at: '2026-11-29T00:00:00Z' },
    { id: 'c3', player_name: 'Alex Smith', discipline: 'batting', file_stamp: '2026-11-20 09:00', saved_at: '2026-11-20T00:00:00Z' },
    // Non-clip rows must be excluded
    { id: 'plan_1', player_name: 'Roman Edwards', discipline: 'training_plan', file_stamp: '2026-11-28 12:00' },
    { id: 'team_1', player_name: 'North Shore', discipline: 'coach_team', file_stamp: '2026-11-28 12:00' },
    { id: 'sess_1', player_name: 'Roman Edwards', discipline: 'coaching_session', file_stamp: '2026-11-28 12:00' }
  ]);

  assert.strictEqual(index.totalClips, 3, 'Should index only batting/bowling/lbw/fielding clip rows');
  assert.strictEqual(index.allPlayerNames.length, 2, 'Should track 2 distinct players');

  // Initial-name resolution + exact date match
  const exact = bridge.findClipsForStat({
    clipIndex: index,
    playerName: 'R Edwards',
    matchDate: '2026-11-28',
    discipline: 'batting'
  });
  assert(exact, 'Expected match for R Edwards');
  assert.strictEqual(exact.matchedPlayer, 'Roman Edwards');
  assert.strictEqual(exact.matchKind, 'exact');
  assert.strictEqual(exact.discipline, 'batting');
  assert.strictEqual(exact.firstClipId, 'c1');

  // Nearby date match (+1d window)
  const nearby = bridge.findClipsForStat({
    clipIndex: index,
    playerName: 'Roman Edwards',
    matchDate: '2026-11-27',
    discipline: 'all'
  });
  assert(nearby, 'Expected nearby match');
  assert.strictEqual(nearby.matchKind, 'nearby');
  assert.strictEqual(nearby.dayDiff, 1);
  assert.strictEqual(nearby.dateKey, '2026-11-28');

  // Player library fallback when date is far away
  const fallback = bridge.findClipsForStat({
    clipIndex: index,
    playerName: 'R. Edwards',
    matchDate: '2026-09-01',
    discipline: 'bowling'
  });
  assert(fallback, 'Expected library fallback');
  assert.strictEqual(fallback.matchKind, 'player');
  assert.strictEqual(fallback.dateKey, 'all');
  assert.strictEqual(fallback.firstClipId, 'c2');

  // Match Explorer auto-detection
  const batRowHit = bridge.findClipsForMatchRow({
    clipIndex: index,
    row: { batter_name: 'R Edwards', match_date: '2026-11-28', runs: 42 }
  });
  assert(batRowHit && batRowHit.discipline === 'batting' && batRowHit.firstClipId === 'c1');

  const bowlRowHit = bridge.findClipsForMatchRow({
    clipIndex: index,
    row: { bowler_name: 'Roman Edwards', match_date: '2026-11-29', wickets: 3, economy: 4.5 }
  });
  assert(bowlRowHit && bowlRowHit.discipline === 'bowling' && bowlRowHit.firstClipId === 'c2');

  const dateOnlyHit = bridge.findClipsForMatchRow({
    clipIndex: index,
    row: { match_date: '2026-11-20', team: 'Mosman', opponent: 'Gordon', result: 'Mosman won' }
  });
  assert(dateOnlyHit && dateOnlyHit.matchedPlayer === 'Alex Smith' && dateOnlyHit.matchKind === 'exact');

  // Dismissal bridge
  const dismHit = bridge.findClipsForDismissal({
    clips: [
      { id: 'c1', role: 'batting', dateKey: '2026-11-28' },
      { id: 'c2', role: 'bowling', dateKey: '2026-11-28' }
    ],
    matches: [
      { match_date: '2026-11-28', batted: true, not_out: false, dismissal_type: 'bowled' },
      { match_date: '2026-10-01', batted: true, not_out: false, dismissal_type: 'lbw' }
    ],
    dismissalLabel: 'Bowled'
  });
  assert(dismHit && dismHit.matchKind === 'exact' && dismHit.clipIds[0] === 'c1');

  const noDism = bridge.findClipsForDismissal({
    clips: [{ id: 'c1', role: 'batting', dateKey: '2026-11-28' }],
    matches: [{ match_date: '2026-10-01', batted: true, not_out: false, dismissal_type: 'lbw' }],
    dismissalLabel: 'LBW'
  });
  assert.strictEqual(noDism, null, 'Should return null when dismissal date has no nearby batting clips');
}

async function checkMatchExplorerData() {
  global.localStorage = {
    getItem() { return null; },
    setItem() {}
  };
  global.window = {
    location: {
      origin: 'https://example.github.io',
      pathname: '/cricket-player-analysis/v2/',
      href: 'https://example.github.io/cricket-player-analysis/v2/'
    }
  };
  global.sessionStorage = {
    getItem() { return null; },
    setItem() {},
    removeItem() {}
  };

  const mxUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'data', 'matchExplorerData.js')).href;
  const mx = await import(mxUrl);

  assert.strictEqual(mx.validateReadonlySql('SELECT * FROM matches LIMIT 10;').ok, true);
  assert.strictEqual(mx.validateReadonlySql('WITH a AS (SELECT 1) SELECT * FROM a').ok, true);
  assert.strictEqual(mx.validateReadonlySql('SELECT 1; DROP TABLE matches').ok, false);
  assert.strictEqual(mx.validateReadonlySql('DELETE FROM matches').ok, false);
  assert.strictEqual(mx.validateReadonlySql('UPDATE matches SET result = null').ok, false);

  const presets = mx.buildInstantPresets({ teamName: "O'Connor's XI", season: '2026/27' });
  assert(presets.length >= 6, 'Expected at least 6 instant presets');
  for (const p of presets) {
    const check = mx.validateReadonlySql(p.sql);
    assert(check.ok, `Preset "${p.id}" produced invalid SQL: ${check.error}`);
  }
  const topBat = presets.find((p) => p.id === 'top_batters');
  assert(topBat.sql.includes("O''Connor''s XI"), 'Team name single quotes must be escaped for PostgreSQL');

  // Verify Option G RPC priority in source code
  const src = fs.readFileSync(path.join(v2SrcRoot, 'src', 'data', 'matchExplorerData.js'), 'utf8');
  assert(src.includes("cpa_coach_readonly_query"), 'matchExplorerData must route through cpa_coach_readonly_query first');
  assert(src.includes('isMissingRpcError'), 'Fallback to run_readonly_query must be gated on isMissingRpcError');
}

(async () => {
  checkNoEmojisInUi();
  await checkStatVideoBridge();
  await checkMatchExplorerData();
  console.log('F2 CHECKS PASSED: Zero UI emojis, stat-to-video bridge & Match Explorer SQL verified!');
})().catch((err) => {
  console.error('F2 VERIFICATION FAILED:', err);
  process.exit(1);
});
