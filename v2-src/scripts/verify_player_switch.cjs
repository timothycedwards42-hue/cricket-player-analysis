const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const v2SrcRoot = path.resolve(__dirname, '..');

function createStorageStub() {
  const m = new Map();
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    clear() { m.clear(); }
  };
}

function createFakeDom() {
  const drawCalls = [];
  const clearCalls = [];

  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _sync() {
      this.el._className = Array.from(this.set).join(' ');
    }
    setFromString(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
      this.el._className = Array.from(this.set).join(' ');
    }
    add(...names) {
      names.filter(Boolean).forEach((n) => this.set.add(n));
      this._sync();
    }
    remove(...names) {
      names.forEach((n) => this.set.delete(n));
      this._sync();
    }
    toggle(name, force) {
      const next = force === undefined ? !this.set.has(name) : Boolean(force);
      if (next) this.set.add(name);
      else this.set.delete(name);
      this._sync();
      return next;
    }
    contains(name) {
      return this.set.has(name);
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this.style = { cssText: '' };
      this._textContent = '';
      this._innerHTML = '';
      this._className = '';
      this.classList = new FakeClassList(this);
      this.value = '';
      this.disabled = false;
      this.checked = false;
      this.selected = false;
      this.clientWidth = 800;
      this.clientHeight = 600;
      this.width = 0;
      this.height = 0;
      this.offsetParent = {};
      if (this.tagName === 'CANVAS') {
        const self = this;
        this._ctx = {
          clearRect(x, y, w, h) { clearCalls.push({ canvas: self, x, y, w, h }); },
          drawImage(img, ...args) { drawCalls.push({ canvas: self, img, src: img?.src || '', args }); },
          save() {},
          restore() {},
          beginPath() {},
          moveTo() {},
          lineTo() {},
          arc() {},
          rect() {},
          clip() {},
          closePath() {},
          fill() {},
          stroke() {},
          fillRect() {},
          fillText() {},
          setLineDash() {},
          quadraticCurveTo() {},
          measureText(txt) { return { width: String(txt || '').length * 8 }; }
        };
      }
    }
    get className() { return this._className; }
    set className(val) { this.classList.setFromString(val); }
    get textContent() {
      if (this._textContent) return this._textContent;
      return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
      this.children = [];
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(val) {
      this._innerHTML = String(val ?? '');
      if (val === '') {
        this.children = [];
        this._textContent = '';
      }
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    }
    appendChild(node) {
      if (node && typeof node === 'object') {
        node.parentNode = this;
        this.children.push(node);
      }
      return node;
    }
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      const list = this.listeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    }
    click() {
      this.dispatchEvent({ type: 'click', target: this, stopPropagation() {}, preventDefault() {} });
    }
    getContext() {
      return this._ctx || null;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 800, height: 600 };
    }
    scrollIntoView() {}
    focus() {}
    querySelector(sel) {
      const found = this.querySelectorAll(sel);
      return found[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const isClass = sel.startsWith('.');
      const target = isClass ? sel.slice(1) : sel.toUpperCase();
      const walk = (node) => {
        for (const ch of node.children) {
          if (!ch || typeof ch !== 'object') continue;
          const match = isClass ? ch.classList?.contains(target) : ch.tagName === target;
          if (match) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
  }

  const createdImages = [];
  class FakeImage {
    constructor() {
      this._src = '';
      this.onload = null;
      this.onerror = null;
      this.crossOrigin = '';
      this.complete = false;
      this.naturalWidth = 640;
      this.naturalHeight = 360;
      createdImages.push(this);
    }
    get src() { return this._src; }
    set src(val) { this._src = String(val || ''); }
    triggerLoad() {
      this.complete = true;
      if (typeof this.onload === 'function') this.onload();
    }
  }

  const doc = {
    activeElement: null,
    fullscreenElement: null,
    body: new FakeElement('body'),
    createElement(tag) { return new FakeElement(tag); },
    createElementNS(_ns, tag) { return new FakeElement(tag); },
    createTextNode(txt) {
      const el = new FakeElement('#text');
      el._textContent = String(txt ?? '');
      return el;
    },
    addEventListener() {}
  };

  return { doc, FakeImage, createdImages, drawCalls, clearCalls, FakeElement };
}

async function runSupabaseHelperTests() {
  const sbUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'data', 'supabaseClient.js')).href;
  const sb = await import(sbUrl);

  assert.strictEqual(sb.normalizePlayerKey('  Roman Edwards  '), 'roman edwards');
  assert.strictEqual(sb.normalizePlayerKey('THEO EDWARDS'), 'theo edwards');
  assert.strictEqual(sb.escapeLikePattern('100%_a\\b'), '100\\%\\_a\\\\b');

  const romanVariants = sb.buildMatchNameVariants('  Roman   Edwards ');
  assert.deepStrictEqual(romanVariants, ['Roman Edwards', 'R Edwards', 'R. Edwards']);
  assert(!romanVariants.some((v) => v.includes('%')), 'Match variants must not use broad % wildcards');
  assert(!romanVariants.some((v) => /ryan/i.test(v)), 'Roman Edwards variants must never match Ryan Edwards');

  assert.deepStrictEqual(sb.buildMatchNameVariants(''), []);
  assert.deepStrictEqual(sb.buildMatchNameVariants('Prince'), ['Prince']);
}

async function runWorkbenchRaceTests(dom) {
  const wbUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'ui', 'videoWorkbench.js')).href;
  const { createVideoWorkbench } = await import(wbUrl);

  const mount = dom.doc.createElement('div');
  const wb = createVideoWorkbench(mount, {
    onToast() {},
    getPlayers: () => []
  });

  // 1. Load Theo's clip (delays Image.onload)
  dom.createdImages.length = 0;
  dom.drawCalls.length = 0;
  wb.setClip({
    clip: { id: 'theo_1', playerName: 'Theo Edwards', role: 'batting', dateKey: '2026-12-20', rating: null, report: {} },
    frames: [{ dataUrl: 'data:image/png;base64,theo_frame_0', timestampSec: 0 }],
    loadingFrames: false
  });
  const theoImg = dom.createdImages[dom.createdImages.length - 1];
  assert(theoImg && theoImg.src.includes('theo_frame_0'), 'Expected Theo image load to start');

  // 2. Switch to loading state for Roman Edwards before Theo's image finishes decoding
  wb.setClip({
    clip: null,
    frames: [],
    loadingFrames: true,
    loadingMessage: 'Loading Roman Edwards...'
  });
  assert(mount.textContent.includes('Loading Roman Edwards...'), 'Workbench must show loadingMessage while switching players');

  // Fire Theo's delayed onload -> must be ignored
  theoImg.triggerLoad();
  assert.strictEqual(dom.drawCalls.length, 0, 'Stale Theo image must NOT draw onto empty/loading Roman workbench');

  // 3. Load Roman's clip, then trigger another stale Theo onload -> only Roman's frame may draw
  dom.createdImages.length = 0;
  dom.drawCalls.length = 0;
  wb.setClip({
    clip: { id: 'roman_1', playerName: 'Roman Edwards', role: 'batting', dateKey: '2026-12-21', rating: null, report: {} },
    frames: [{ dataUrl: 'data:image/png;base64,roman_frame_0', timestampSec: 0 }],
    loadingFrames: false
  });
  const romanImg = dom.createdImages[dom.createdImages.length - 1];
  assert(romanImg && romanImg.src.includes('roman_frame_0'), 'Expected Roman image load to start');

  theoImg.triggerLoad();
  assert.strictEqual(dom.drawCalls.length, 0, 'Delayed Theo onload must NOT draw after Roman clip is active');

  romanImg.triggerLoad();
  assert.strictEqual(dom.drawCalls.length, 1, 'Roman onload should draw once');
  assert(dom.drawCalls[0].src.includes('roman_frame_0'), 'Roman canvas must draw Roman frame');
}

async function runSplitViewRaceTests(dom) {
  const splitUrl = pathToFileURL(path.join(v2SrcRoot, 'src', 'ui', 'splitView.js')).href;
  const { createSplitView } = await import(splitUrl);

  const resolvers = new Map();
  const fetchFrames = (clipId) => new Promise((resolve) => {
    resolvers.set(clipId, resolve);
  });

  const mount = dom.doc.createElement('div');
  const split = createSplitView(mount, {
    fetchFrames,
    onToast() {}
  });

  const theoClips = [
    { id: 'theo_left', playerName: 'Theo Edwards', role: 'batting', dateKey: '2026-12-20', rating: 7.5 },
    { id: 'theo_right', playerName: 'Theo Edwards', role: 'batting', dateKey: '2026-12-19', rating: 7.1 }
  ];
  const romanClips = [
    { id: 'roman_left', playerName: 'Roman Edwards', role: 'batting', dateKey: '2026-12-21', rating: 8.0 }
  ];

  // Open Split View on Theo with rightSource switched to 'player'
  split.setContext({
    state: {
      selectedPlayer: 'Theo Edwards',
      discipline: 'all',
      selectedDate: 'all',
      activeClipId: 'theo_left',
      filteredClips: theoClips,
      workspace: { clips: theoClips },
      modelClips: [],
      audience: { canRecord: true }
    },
    leftClipId: 'theo_left',
    rightClipId: 'theo_right'
  });

  // Switch right pane source select to "player" (Current Player)
  const srcSel = mount.querySelectorAll('select').find((el) => el.getAttribute('aria-label') === 'Right clip source');
  assert(srcSel, 'Expected Right clip source select in Split View');
  srcSel.value = 'player';
  srcSel.dispatchEvent({ type: 'change', target: srcSel });

  // Resolve Theo frames and decode Theo frame 0 on left pane
  resolvers.get('theo_left')([{ dataUrl: 'data:image/png;base64,theo_split_0', timestampSec: 0 }]);
  resolvers.get('theo_right')([{ dataUrl: 'data:image/png;base64,theo_split_r0', timestampSec: 0 }]);
  await new Promise((r) => setImmediate(r));

  const theoLeftImg = dom.createdImages.find((im) => im.src.includes('theo_split_0'));
  assert(theoLeftImg, 'Expected Theo left image load to start');
  theoLeftImg.triggerLoad();

  // Switch to Roman Edwards with 0 clips (loading state) -> both panes must clear
  dom.clearCalls.length = 0;
  dom.drawCalls.length = 0;
  split.setContext({
    state: {
      selectedPlayer: 'Roman Edwards',
      discipline: 'all',
      selectedDate: 'all',
      activeClipId: '',
      filteredClips: [],
      workspace: { clips: [] },
      modelClips: [],
      audience: { canRecord: true }
    },
    leftClipId: ''
  });
  assert(dom.drawCalls.length === 0, 'Switching to player with 0 clips must not redraw Theo frames');
  const liveEmpty = split.getLiveState();
  assert.strictEqual(liveEmpty.leftId, '', 'Left clipId must clear when switching to 0-clip player');
  assert.strictEqual(liveEmpty.rightId, '', 'Right clipId (player source) must clear when switching to 0-clip player');

  // Switch to Roman Edwards with clip -> start frame load, fire delayed Theo image onload -> must NOT draw Theo
  dom.createdImages.length = 0;
  dom.drawCalls.length = 0;
  split.setContext({
    state: {
      selectedPlayer: 'Roman Edwards',
      discipline: 'all',
      selectedDate: 'all',
      activeClipId: 'roman_left',
      filteredClips: romanClips,
      workspace: { clips: romanClips },
      modelClips: [],
      audience: { canRecord: true }
    },
    leftClipId: 'roman_left'
  });

  // Also test stale async fetchFrames from Theo resolving after Roman is selected
  resolvers.get('roman_left')([{ dataUrl: 'data:image/png;base64,roman_split_0', timestampSec: 0 }]);
  await new Promise((r) => setImmediate(r));

  const romanLeftImg = dom.createdImages.find((im) => im.src.includes('roman_split_0'));
  assert(romanLeftImg, 'Expected Roman left image load to start');

  theoLeftImg.triggerLoad();
  assert.strictEqual(dom.drawCalls.length, 0, 'Delayed Theo frame-0 onload must NOT overwrite Roman Split View pane');

  romanLeftImg.triggerLoad();
  assert(dom.drawCalls.some((c) => c.src.includes('roman_split_0')), 'Roman frame should draw onto Roman Split View pane');
  assert(dom.drawCalls.every((c) => !c.src.includes('theo_')), 'No Theo image may draw on Roman Split View pane');
}

function runStaticInvariants() {
  const mainSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'main.js'), 'utf8');
  const topBarSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'topBar.js'), 'utf8');
  const sbSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'data', 'supabaseClient.js'), 'utf8');
  const explorerSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'clipExplorer.js'), 'utf8');
  const briefSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'coachBrief.js'), 'utf8');
  const wbSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'videoWorkbench.js'), 'utf8');
  const splitSrc = fs.readFileSync(path.join(v2SrcRoot, 'src', 'ui', 'splitView.js'), 'utf8');

  // 1. Zero emojis in modified UI files
  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const [name, src] of [
    ['topBar.js', topBarSrc],
    ['clipExplorer.js', explorerSrc],
    ['coachBrief.js', briefSrc],
    ['videoWorkbench.js', wbSrc],
    ['splitView.js', splitSrc]
  ]) {
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(emojiRe);
      assert(!m, `Emoji "${m && m[0]}" found in ${name}:${i + 1}`);
    }
  }

  // 2. preparePlayerSwitch clears all stale player state atomically
  const prepIdx = mainSrc.indexOf('function preparePlayerSwitch(');
  assert(prepIdx >= 0, 'main.js must define preparePlayerSwitch');
  const prepBlock = mainSrc.slice(prepIdx, prepIdx + 2000);
  for (const needle of [
    "state.discipline = 'all'",
    'state.workspace = null',
    'state.filteredClips = []',
    'state.matchStats = null',
    "cachedActiveFramesClipId = ''"
  ]) {
    assert(prepBlock.includes(needle), `preparePlayerSwitch must include: ${needle}`);
  }

  // 3. fetchPlayerWorkspace uses cpa_player_workspace
  const wsIdx = sbSrc.indexOf('export async function fetchPlayerWorkspace(');
  assert(wsIdx >= 0, 'supabaseClient.js must define fetchPlayerWorkspace');
  const wsBlock = sbSrc.slice(wsIdx, wsIdx + 1600);
  assert(wsBlock.includes("cpa_player_workspace"), 'fetchPlayerWorkspace must use cpa_player_workspace RPC');

  // 4. loadPlayerData must not block workspace render on fetchPlayerRecentMatches
  const loadIdx = mainSrc.indexOf('async function loadPlayerData(');
  assert(loadIdx >= 0, 'main.js must define loadPlayerData');
  const loadBlock = mainSrc.slice(loadIdx, loadIdx + 1600);
  assert(
    !/Promise\.allSettled\(\s*\[\s*fetchPlayerWorkspace\s*\([\s\S]*?fetchPlayerRecentMatches/.test(loadBlock),
    'loadPlayerData must not block workspace render on fetchPlayerRecentMatches'
  );
  assert(loadBlock.includes('fetchPlayerRecentMatches(playerName)'), 'loadPlayerData must still launch fetchPlayerRecentMatches');
}

(async () => {
  const dom = createFakeDom();
  global.window = {
    location: {
      origin: 'https://example.github.io',
      pathname: '/cricket-player-analysis/v2/',
      href: 'https://example.github.io/cricket-player-analysis/v2/',
      hash: ''
    },
    history: { replaceState() {} },
    innerHeight: 900,
    addEventListener() {}
  };
  global.document = dom.doc;
  global.Image = dom.FakeImage;
  global.localStorage = createStorageStub();
  global.sessionStorage = createStorageStub();

  await runSupabaseHelperTests();
  await runWorkbenchRaceTests(dom);
  await runSplitViewRaceTests(dom);
  runStaticInvariants();
  console.log('PLAYER SWITCH CHECKS PASSED: helpers, workbench/splitView race guards, and static invariants verified!');
  process.exit(0);
})().catch((err) => {
  console.error('PLAYER SWITCH VERIFICATION FAILED:', err);
  process.exit(1);
});
