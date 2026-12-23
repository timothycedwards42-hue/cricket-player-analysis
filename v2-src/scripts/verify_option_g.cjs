const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const v2SrcRoot = path.resolve(__dirname, '..');

function stripSqlComments(sql) {
  return sql
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
}

function checkSqlMigrations() {
  const step1Path = path.join(v2SrcRoot, 'sql', '01_option_g_install.sql');
  const step2Path = path.join(v2SrcRoot, 'sql', '02_option_g_lockdown.sql');
  const step1 = fs.readFileSync(step1Path, 'utf8');
  const step2 = fs.readFileSync(step2Path, 'utf8');
  const step1Active = stripSqlComments(step1);
  const step2Active = stripSqlComments(step2);

  // 1. Balanced $$ dollar-quoting
  for (const [name, sql] of [['01_option_g_install.sql', step1Active], ['02_option_g_lockdown.sql', step2Active]]) {
    const count = (sql.match(/\$\$/g) || []).length;
    assert.strictEqual(count % 2, 0, `${name} has unbalanced $$ delimiters (${count})`);
  }

  // 2. Every SECURITY DEFINER function pins search_path = public, extensions
  const fnChunks = step1Active.split(/create\s+or\s+replace\s+function\s+/i).slice(1);
  assert(fnChunks.length >= 12, `Expected >= 12 functions in Step 1 SQL, found ${fnChunks.length}`);
  for (const chunk of fnChunks) {
    const sig = chunk.split('\n')[0].trim();
    const header = chunk.split(/\bas\s+\$\$/i)[0];
    if (/security\s+definer/i.test(header)) {
      assert(
        /set\s+search_path\s*=\s*public\s*,\s*extensions/i.test(header),
        `SECURITY DEFINER function missing search_path = public, extensions: ${sig}`
      );
    }
  }

  // 3. Server-side redaction covers coach-only drills and private coaching fields
  for (const key of ["'comments'", "'plan'", "'outcomes'", "'prepNotes'", "'reviewNotes'", "'coachVoiceovers'", "'visibility'"]) {
    assert(step1Active.includes(key), `Redaction function missing expected key check: ${key}`);
  }

  // 4. Step 2 safety checks
  assert(
    /where\s+role\s*=\s*'owner'\s+and\s+user_id\s+is\s+not\s+null/i.test(step2Active),
    'Step 2 SQL missing pre-flight linked Owner lockout guard'
  );
  assert(
    !/^\s*alter\s+table\s+public\.player_season_stats\s+enable\s+row\s+level\s+security/im.test(step2Active),
    'Step 2 SQL must NOT unconditionally run ALTER TABLE on player_season_stats (it is normally a VIEW)'
  );
  assert(
    /alter\s+view\s+public\.player_season_stats\s+set\s*\(\s*security_invoker\s*=\s*true\s*\)/i.test(step2Active),
    'Step 2 SQL must set security_invoker = true when player_season_stats is a view'
  );
  assert(
    /revoke\s+execute\s+on\s+function\s+public\.run_readonly_query\(text,\s*integer\)\s+from\s+public,\s*anon,\s*authenticated/i.test(step2Active),
    'Step 2 SQL must revoke direct execute on public.run_readonly_query(text, integer)'
  );
  assert(
    /update\s+storage\.buckets\s+set\s+public\s*=\s*false\s+where\s+id\s*=\s*'coach-recordings'/i.test(step2Active),
    'Step 2 SQL must mark coach-recordings bucket private'
  );

  // 5. Ensure cpa_upsert_user_role checks v_existing.id (not stale FOUND)
  assert(
    /if\s+v_existing\.id\s+is\s+not\s+null\s+then/i.test(step1Active),
    'cpa_upsert_user_role must check v_existing.id is not null'
  );
}

function checkNoEmojisInUi() {
  const uiFiles = [
    path.join(v2SrcRoot, 'src', 'ui', 'authGate.js'),
    path.join(v2SrcRoot, 'src', 'ui', 'shareDialog.js'),
    path.join(v2SrcRoot, 'src', 'ui', 'topBar.js'),
    path.join(v2SrcRoot, 'src', 'ui', 'idealLibrary.js')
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

async function checkEsModules() {
  // Stub minimal window for buildShareUrl unit tests
  global.window = {
    location: {
      origin: 'https://example.github.io',
      pathname: '/cricket-player-analysis/v2/',
      href: 'https://example.github.io/cricket-player-analysis/v2/'
    }
  };
  global.sessionStorage = {
    _m: new Map(),
    getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
    setItem(k, v) { this._m.set(k, String(v)); },
    removeItem(k) { this._m.delete(k); }
  };

  const audienceUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'data', 'audience.js')).href;
  const authUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'data', 'authSession.js')).href;

  const audience = await import(audienceUrl);
  const auth = await import(authUrl);

  const ownerCaps = audience.getAudienceCapabilities('owner');
  const coachCaps = audience.getAudienceCapabilities('coach');
  const playerCaps = audience.getAudienceCapabilities('player');

  assert.strictEqual(ownerCaps.canManageAccess, true);
  assert.strictEqual(ownerCaps.canManageModels, true);
  assert.strictEqual(coachCaps.canManageAccess, false);
  assert.strictEqual(coachCaps.canManageModels, true);
  assert.strictEqual(playerCaps.canManageAccess, false);
  assert.strictEqual(playerCaps.canManageModels, false);
  assert.strictEqual(playerCaps.canSeeCoachingHub, false);
  assert.strictEqual(playerCaps.canLogPractice, true);

  const playerTokenUrl = audience.buildShareUrl({
    shareMode: 'player',
    token: 'abc123token',
    playerName: 'ShouldBeOmitted',
    view: 'studio',
    clipId: 'sess_1'
  });
  assert(playerTokenUrl.includes('token=abc123token'), 'Player token URL must include token');
  assert(!playerTokenUrl.includes('share='), 'Token URL must not include legacy share=');
  assert(!playerTokenUrl.includes('player='), 'Player token URL must not leak player= param');
  assert(playerTokenUrl.includes('clip=sess_1'), 'Token URL should preserve clip=');

  const coachTokenUrl = audience.buildShareUrl({
    shareMode: 'coach',
    token: 'coachTok456',
    playerName: 'Alex Smith',
    view: 'coaching',
    room: 'xyz999'
  });
  assert(coachTokenUrl.includes('token=coachTok456'));
  assert(coachTokenUrl.includes('view=coaching'));
  assert(coachTokenUrl.includes('room=xyz999'));
  assert(coachTokenUrl.includes('player=Alex+Smith'));

  const legacyUrl = audience.buildShareUrl({
    shareMode: 'player',
    playerName: 'Alex Smith',
    view: 'explorer'
  });
  assert(legacyUrl.includes('share=player'));
  assert(legacyUrl.includes('view=explorer'));
  assert(legacyUrl.includes('player=Alex+Smith'));

  assert.strictEqual(auth.isSupabaseAuthCallbackHash('#access_token=jwt&refresh_token=r'), true);
  assert.strictEqual(auth.isSupabaseAuthCallbackHash('#type=recovery'), true);
  assert.strictEqual(auth.isSupabaseAuthCallbackHash('#token=abc123&view=studio'), false);
  assert.strictEqual(auth.isSupabaseAuthCallbackHash('#share=player'), false);

  assert.strictEqual(auth.isMissingRpcError({ code: 'PGRST202', message: 'not found' }), true);
  assert.strictEqual(auth.isMissingRpcError({ code: '42883', message: 'undefined_function' }), true);
  assert.strictEqual(auth.isMissingRpcError({ message: 'Could not find the function public.cpa_whoami' }), true);
  assert.strictEqual(auth.isMissingRpcError({ code: '42501', message: 'permission denied' }), false);

  // Verify createAuthorizedFetch attaches x-share-token ONLY for Supabase origin
  const seen = [];
  global.fetch = async (input, init) => {
    seen.push({ input, headers: init?.headers });
    return { ok: true };
  };
  auth.setActiveShareToken('tok_secret_1');
  const wrapped = auth.createAuthorizedFetch('https://ovrjwhbtkndfmamwxvci.supabase.co');
  await wrapped('https://ovrjwhbtkndfmamwxvci.supabase.co/rest/v1/cricket_analyses', { method: 'GET' });
  await wrapped('https://generativelanguage.googleapis.com/v1beta/models', { method: 'POST' });
  assert.strictEqual(seen[0].headers.get('x-share-token'), 'tok_secret_1', 'Supabase request must receive x-share-token');
  assert.strictEqual(seen[1].headers, undefined, 'Non-Supabase request must NOT receive x-share-token');
  auth.clearActiveShareToken();
}

(async () => {
  checkSqlMigrations();
  checkNoEmojisInUi();
  await checkEsModules();
  console.log('OPTION G CHECKS PASSED: SQL safety OK, zero UI emojis, audience/token/auth helpers verified!');
})().catch((err) => {
  console.error('OPTION G VERIFICATION FAILED:', err);
  process.exit(1);
});
