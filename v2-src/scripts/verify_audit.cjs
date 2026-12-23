const fs = require('fs');
const path = require('path');
const assert = require('assert');

const repoRoot = path.resolve(__dirname, '../..');
const v2SrcRoot = path.resolve(__dirname, '..');

// 1. Root index.html must be a minimal redirect stub to ./v2/ with zero legacy v1 code
const rootHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
assert(
  Buffer.byteLength(rootHtml, 'utf8') < 4096,
  `Root index.html must be a lightweight redirect stub (< 4 KB), got ${Buffer.byteLength(rootHtml, 'utf8')} bytes`
);
assert(
  /<meta[^>]+http-equiv=["']refresh["'][^>]+url=\.\/v2\//i.test(rootHtml),
  'Root index.html must include meta refresh redirect to ./v2/'
);
assert(
  rootHtml.includes('window.location.replace'),
  'Root index.html must redirect via window.location.replace'
);
assert(
  rootHtml.includes('./v2/'),
  'Root index.html must target ./v2/'
);
for (const forbidden of ['cricket_analyses', 'sb_publishable_', 'supabase.co']) {
  assert(
    !rootHtml.toLowerCase().includes(forbidden.toLowerCase()),
    `Root index.html must not contain legacy v1 / Supabase reference: ${forbidden}`
  );
}

const scriptBlocks = rootHtml.match(/<script>([\s\S]*?)<\/script>/g) || [];
assert.strictEqual(scriptBlocks.length, 1, 'Expected 1 inline redirect script block in root index.html');
const jsCode = scriptBlocks[0].replace(/^<script>|<\/script>$/g, '');
new Function(jsCode);

// 2. Verify built v2/index.html references existing, non-empty assets in v2/assets/
const v2IndexPath = path.join(repoRoot, 'v2', 'index.html');
const v2Html = fs.readFileSync(v2IndexPath, 'utf8');
const assetRefs = [...v2Html.matchAll(/(?:src|href)=["']\.\/(assets\/[^"'?#]+)["']/g)].map((m) => m[1]);
assert(assetRefs.length >= 2, `Expected >= 2 asset references in v2/index.html, found ${assetRefs.length}`);
for (const rel of assetRefs) {
  const full = path.join(repoRoot, 'v2', rel);
  assert(fs.existsSync(full), `Missing built v2 asset: ${rel}`);
  const stat = fs.statSync(full);
  assert(stat.size > 0, `Built v2 asset is empty: ${rel}`);
}

// 3. Verify v1 navigation links are disabled in v2 source
const topBarSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'topBar.js'), 'utf8');
const paletteSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'commandPalette.js'), 'utf8');
const audienceSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'data', 'audience.js'), 'utf8');

assert(!topBarSrc.includes('Open v1'), 'topBar.js must not contain Open v1 link');
assert(!paletteSrc.includes('Open Current Tool (v1)'), 'commandPalette.js must not contain Open Current Tool (v1)');
assert(/canOpenV1\s*:\s*false\b/.test(audienceSrc), 'audience.js must set canOpenV1: false');

console.log('ALL CHECKS PASSED: Root index.html redirects cleanly to ./v2/, v1 disabled, v2 build artifacts verified!');
