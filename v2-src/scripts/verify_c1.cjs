const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const repoRoot = path.resolve(__dirname, '..', '..');
const v2SrcRoot = path.join(repoRoot, 'v2-src');
const v2DistRoot = path.join(repoRoot, 'v2');

function makeStorageStub() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); }
  };
}

// Provide minimal browser globals for importing fieldStorage.js -> supabaseClient.js in Node
global.window = {
  location: { origin: 'https://example.test', pathname: '/v2/field/', href: 'https://example.test/v2/field/' },
  localStorage: makeStorageStub(),
  sessionStorage: makeStorageStub()
};
global.localStorage = global.window.localStorage;
global.sessionStorage = global.window.sessionStorage;

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2607}-\u{26FF}\u{2700}-\u{27BF}]/u;

function checkNoEmojis(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const match = text.match(EMOJI_RE);
  if (match) {
    // Allow explicit ★ / ☆ / → / ← / ↑ / ↓ / ×
    const allowed = new Set(['★', '☆']);
    if (!allowed.has(match[0])) {
      throw new Error(`Disallowed emoji/pictograph "${match[0]}" found in ${path.relative(repoRoot, filePath)}`);
    }
  }
}

function checkNoEmojisStrict(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  for (const ch of text) {
    if (ch === '★' || ch === '☆') continue;
    if (EMOJI_RE.test(ch)) {
      throw new Error(`Disallowed emoji/pictograph "${ch}" (U+${ch.codePointAt(0).toString(16).toUpperCase()}) in ${path.relative(repoRoot, filePath)}`);
    }
  }
}

async function run() {
  let checks = 0;
  const pass = (msg) => {
    checks += 1;
    console.log(`  PASS: ${msg}`);
  };

  console.log('Verifying Option C1: Field Mode Offline-First PWA...');

  // 1. Field Geometry unit tests
  const geomUrl = pathToFileURL(path.join(v2SrcRoot, 'src/field/fieldGeometry.js')).href;
  const geom = await import(geomUrl);

  assert.strictEqual(geom.FIELD_PRESETS.length, 6, 'Expected 6 field presets');
  for (const preset of geom.FIELD_PRESETS) {
    assert.strictEqual(preset.fielders.length, 11, `${preset.id} must have 11 fielders`);
    const stats = geom.analyzeFieldSetup(preset.fielders, 'rhb');
    assert.strictEqual(stats.outfielderCount, 9, `${preset.id} must have 9 outfielders`);
    assert.strictEqual(stats.legalField, true, `${preset.id} must be a legal field setup`);
    if (preset.id.startsWith('powerplay_')) {
      assert.strictEqual(stats.powerplayOk, true, `${preset.id} must satisfy powerplay circle rule`);
    }
    if (preset.id.startsWith('middle_')) {
      assert.strictEqual(stats.middleOversOk, true, `${preset.id} must satisfy middle overs circle rule`);
    }
  }
  pass('All 6 FIELD_PRESETS have 11 players, 9 outfielders, legal leg-side counts, and valid phase rings');

  // RHB vs LHB classification & flipping
  const slipRhb = geom.classifyFieldPosition(-0.12, -0.29, 'rhb');
  assert.strictEqual(slipRhb, 'Slip', `Expected Slip for RHB (-0.12, -0.29), got ${slipRhb}`);
  const slipLhb = geom.classifyFieldPosition(0.12, -0.29, 'lhb');
  assert.strictEqual(slipLhb, 'Slip', `Expected Slip for LHB (+0.12, -0.29), got ${slipLhb}`);
  const flipped = geom.flipFieldForHand(geom.clonePresetFielders('powerplay_attack'), 'rhb', 'lhb');
  assert.strictEqual(flipped.find((f) => f.id === 'wk').x, 0, 'WK must remain centered on flip');
  assert.strictEqual(flipped.find((f) => f.id === 'bwl').x, 0, 'Bowler must remain centered on flip');
  assert.strictEqual(flipped.find((f) => f.id === 'f1').x, 0.12, 'Fielder f1 X should mirror for LHB');
  const flippedStats = geom.analyzeFieldSetup(flipped, 'lhb');
  const origStats = geom.analyzeFieldSetup(geom.clonePresetFielders('powerplay_attack'), 'rhb');
  assert.strictEqual(flippedStats.offSide, origStats.offSide, 'Off-side count preserved after flip');
  assert.strictEqual(flippedStats.legSide, origStats.legSide, 'Leg-side count preserved after flip');
  pass('RHB/LHB position classification and flipFieldForHand symmetry verified');

  // Bounds clamping (boundary rope & pitch exclusion)
  const outRope = geom.clampToFieldBounds(2.0, 2.0);
  assert.ok(Math.hypot(outRope.x, outRope.y) <= geom.BOUNDARY_RADIUS, 'Point must clamp inside boundary rope');
  const onPitch = geom.clampToFieldBounds(0.01, 0.01);
  assert.ok(
    Math.abs(onPitch.x) >= geom.PITCH_HALF_W + 0.03 || Math.abs(onPitch.y) >= geom.PITCH_HALF_H + 0.03,
    'Point must push clear of the pitch strip'
  );
  pass('clampToFieldBounds keeps tokens inside boundary and off the pitch');

  // Illegal leg-side warnings
  const packedLeg = [
    { id: 'wk', role: 'wk', num: 0, x: 0, y: geom.WK_Y },
    { id: 'bwl', role: 'bowler', num: 0, x: 0, y: 0.2 },
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `l${i}`,
      role: 'fielder',
      num: i + 1,
      x: 0.35 + (i % 2) * 0.15,
      y: -0.35 + i * 0.12
    })),
    { id: 'o1', role: 'fielder', num: 7, x: -0.4, y: 0.1 },
    { id: 'o2', role: 'fielder', num: 8, x: -0.4, y: 0.3 },
    { id: 'o3', role: 'fielder', num: 9, x: -0.4, y: -0.2 }
  ];
  const legStats = geom.analyzeFieldSetup(packedLeg, 'rhb');
  assert.strictEqual(legStats.legalField, false, '6 leg-side fielders must flag illegal');
  assert.ok(legStats.warnings.some((w) => w.includes('leg side')), 'Expected leg-side warning');
  pass('analyzeFieldSetup flags illegal leg-side packing');

  // 2. FieldStorage outbox queue unit tests (FIFO, error retention, concurrency lock)
  const storageUrl = pathToFileURL(path.join(v2SrcRoot, 'src/data/fieldStorage.js')).href;
  const storage = await import(storageUrl);

  const mem = [
    { id: 'b', type: 'team_note', createdAt: '2026-12-23T02:00:00Z' },
    { id: 'a', type: 'team_note', createdAt: '2026-12-23T01:00:00Z' },
    { id: 'c', type: 'player_note', createdAt: '2026-12-23T03:00:00Z' }
  ];
  const order = [];
  let releaseGate = null;
  const gatePromise = new Promise((resolve) => { releaseGate = resolve; });

  const firstFlush = storage.flushOutboxQueue({
    listItems: async () => mem.slice(),
    updateItem: async (updated) => {
      const idx = mem.findIndex((m) => m.id === updated.id);
      if (idx >= 0) mem[idx] = updated;
    },
    removeItem: async (id) => {
      const idx = mem.findIndex((m) => m.id === id);
      if (idx >= 0) mem.splice(idx, 1);
    },
    executors: {
      team_note: async (item) => {
        order.push(item.id);
        if (item.id === 'a') await gatePromise;
      },
      player_note: async (item) => {
        order.push(item.id);
        throw new Error('simulated network blip');
      }
    }
  });

  // Trigger a second concurrent flush while 'a' is still in flight; should share promise!
  const secondFlush = storage.flushOutboxQueue({
    listItems: async () => mem.slice(),
    executors: { team_note: async () => { throw new Error('Should not execute second flush'); } }
  });
  releaseGate();
  const [res1, res2] = await Promise.all([firstFlush, secondFlush]);

  assert.deepStrictEqual(order, ['a', 'b', 'c'], `Expected FIFO order [a,b,c], got ${JSON.stringify(order)}`);
  assert.strictEqual(res1.synced, 2);
  assert.strictEqual(res1.failed, 1);
  assert.strictEqual(res1.remaining, 1);
  assert.strictEqual(res2.synced, 2, 'Concurrent flush must reuse in-flight lock');
  assert.strictEqual(mem[0].id, 'c');
  assert.strictEqual(mem[0].status, 'failed');
  assert.strictEqual(mem[0].retryCount, 1);
  assert.strictEqual(mem[0].lastError, 'simulated network blip');
  pass('flushOutboxQueue executes FIFO, retains failed items with retryCount/lastError, and enforces concurrency lock');

  // 3. Built PWA artifacts & relative paths check
  const requiredDistFiles = [
    'field/index.html',
    'field/manifest.webmanifest',
    'field/precache.json',
    'field/icon.svg',
    'field/icon-192.png',
    'field/icon-512.png',
    'sw.js'
  ];
  for (const rel of requiredDistFiles) {
    const full = path.join(v2DistRoot, rel);
    assert.ok(fs.existsSync(full), `Missing built file: v2/${rel}`);
    assert.ok(fs.statSync(full).size > 0, `Empty built file: v2/${rel}`);
  }
  pass('All built PWA files exist and are non-empty in v2/');

  const fieldHtml = fs.readFileSync(path.join(v2DistRoot, 'field/index.html'), 'utf8');
  assert.ok(!/(?:src|href)=["']\/assets\//.test(fieldHtml), 'v2/field/index.html must not use absolute /assets/ paths');
  assert.ok(fieldHtml.includes('../assets/'), 'v2/field/index.html should reference ../assets/');
  assert.ok(fieldHtml.includes('./manifest.webmanifest'), 'v2/field/index.html should reference ./manifest.webmanifest');
  pass('v2/field/index.html uses relative GitHub Pages asset and manifest paths');

  const manifest = JSON.parse(fs.readFileSync(path.join(v2DistRoot, 'field/manifest.webmanifest'), 'utf8'));
  assert.strictEqual(manifest.start_url, './');
  assert.strictEqual(manifest.scope, './');
  assert.strictEqual(manifest.display, 'standalone');
  pass('manifest.webmanifest configured with relative start_url/scope and standalone display');

  const precache = JSON.parse(fs.readFileSync(path.join(v2DistRoot, 'field/precache.json'), 'utf8'));
  assert.ok(precache.version && typeof precache.version === 'string', 'precache.json must include version');
  assert.ok(Array.isArray(precache.urls) && precache.urls.length >= 6, 'precache.json must list app shell URLs');
  for (const u of precache.urls) {
    assert.ok(u.startsWith('./'), `precache URL must be relative: ${u}`);
    const target = path.join(v2DistRoot, u.slice(2));
    assert.ok(fs.existsSync(target) && fs.statSync(target).size > 0, `Precached target missing or empty: ${u}`);
  }
  pass(`precache.json valid (${precache.urls.length} URLs, version ${precache.version})`);

  const swCode = fs.readFileSync(path.join(v2DistRoot, 'sw.js'), 'utf8');
  // Parse syntax without running
  new Function(swCode);
  for (const host of ['supabase.co', 'googleapis.com', '/rest/v1/', '/auth/v1/', '/storage/v1/']) {
    assert.ok(swCode.includes(host), `sw.js must bypass ${host}`);
  }
  assert.ok(!swCode.includes('navigator.install'), 'Must not use volatile navigator.install API');
  pass('v2/sw.js parses cleanly, bypasses Supabase/Auth/Gemini APIs, and avoids volatile navigator.install');

  // 4. Static role-gating, fieldPlans preservation & zero-emoji checks
  const topBarSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/ui/topBar.js'), 'utf8');
  assert.ok(/if\s*\(audience\.canSeeCoachingHub\)[\s\S]{0,400}Field Mode/.test(topBarSrc), 'topBar Field Mode link must be gated by audience.canSeeCoachingHub');

  const cmdSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/ui/commandPalette.js'), 'utf8');
  assert.ok(/if\s*\(audience\.canSeeCoachingHub\)[\s\S]{0,600}Open Field Mode/.test(cmdSrc), 'commandPalette Field Mode entry must be gated by audience.canSeeCoachingHub');

  const fieldMainSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/field/fieldMain.js'), 'utf8');
  assert.ok(fieldMainSrc.includes("access.role === 'player'"), 'fieldMain.js must deny player role');
  assert.ok(!fieldMainSrc.includes('navigator.install'), 'fieldMain.js must not use volatile navigator.install');

  const coachingDataSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/data/coachingData.js'), 'utf8');
  assert.ok(coachingDataSrc.includes('fieldPlans') && coachingDataSrc.includes('saveTeamFieldPlans'), 'coachingData.js must preserve fieldPlans and export saveTeamFieldPlans');
  assert.ok(coachingDataSrc.includes('reconcileCloudSessions'), 'coachingData.js must reconcile cloud-authoritative trainingSessions');

  // Verify deleted cloud sessions are never resurrected from stale localStorage
  const coachingUrl = pathToFileURL(path.join(v2SrcRoot, 'src/data/coachingData.js')).href;
  const coachingMod = await import(coachingUrl);
  const reconciled = coachingMod.reconcileCloudSessions(
    [{ id: 'keep_1', date: '2026-12-23', title: 'Keep', modules: [] }],
    [
      { id: 'keep_1', date: '2026-12-23', title: 'Keep', modules: [] },
      { id: 'deleted_on_desktop', date: '2026-12-22', title: 'Deleted', modules: [] }
    ],
    true
  );
  assert.deepStrictEqual(reconciled.map((s) => s.id), ['keep_1'], 'Cloud deletion must not be resurrected from localStorage');
  const reconciledEmpty = coachingMod.reconcileCloudSessions(
    [],
    [{ id: 'deleted_on_desktop', date: '2026-12-22', title: 'Deleted', modules: [] }],
    true
  );
  assert.strictEqual(reconciledEmpty.length, 0, 'Empty cloud array must clear deleted local sessions');
  pass('Cloud-authoritative session reconciliation prevents resurrecting deleted desktop sessions');

  const timerSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/field/trainingTimerPanel.js'), 'utf8');
  assert.ok(timerSrc.includes('Delete Session') && timerSrc.includes('buildDrillDetailPanel'), 'trainingTimerPanel.js must support Delete Session and expandable drill details');
  assert.ok(timerSrc.includes('Players:') && timerSrc.includes('Equipment:') && timerSrc.includes('Session Prep Notes'), 'Drill details must display Players, Equipment, Setup, Cues, and Prep Notes');
  assert.ok(fieldMainSrc.includes('fieldRefreshBtn') && fieldMainSrc.includes('handleDeleteSession'), 'fieldMain.js must include Refresh button and handleDeleteSession');

  const coachingHubSrc = fs.readFileSync(path.join(v2SrcRoot, 'src/ui/coachingHub.js'), 'utf8');
  assert.ok(coachingHubSrc.includes('Field Timer →') && coachingHubSrc.includes('fieldPlans'), 'coachingHub.js must preserve fieldPlans and link Field Timer');
  pass('Option G Coach/Owner-only gating, player denial, fieldPlans preservation, expandable drills, Delete Session, Refresh, and Studio links verified');

  const emojiFiles = [
    path.join(v2SrcRoot, 'field/index.html'),
    path.join(v2SrcRoot, 'src/field/fieldMain.js'),
    path.join(v2SrcRoot, 'src/field/fieldGeometry.js'),
    path.join(v2SrcRoot, 'src/field/trainingTimerPanel.js'),
    path.join(v2SrcRoot, 'src/field/voiceMemoPanel.js'),
    path.join(v2SrcRoot, 'src/field/fieldPlannerPanel.js'),
    path.join(v2SrcRoot, 'src/field/fieldStyles.css'),
    path.join(v2SrcRoot, 'src/ui/topBar.js'),
    path.join(v2SrcRoot, 'src/ui/commandPalette.js'),
    path.join(v2SrcRoot, 'src/ui/coachingHub.js')
  ];
  for (const f of emojiFiles) checkNoEmojisStrict(f);
  pass('Zero disallowed emojis/pictographs across Field Mode and updated Studio UI files');

  console.log(`\nALL ${checks} OPTION C1 CHECKS PASSED.`);
  process.exit(0);
}

run().catch((err) => {
  console.error('\nC1 VERIFICATION FAILED:', err?.stack || err?.message || err);
  process.exit(1);
});
