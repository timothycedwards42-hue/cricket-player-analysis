import { getIdealClipAutoLabel, SHOT_LABELS, ANGLE_LABELS } from '../data/idealCatalog.js';

function fitCanvas(wrapEl, canvasEl, img, isOverlay = false) {
  if (!wrapEl || !canvasEl || !img || !img.naturalWidth) return;
  const maxW = wrapEl.clientWidth;
  const maxH = Math.max(260, Math.round(window.innerHeight * (isOverlay ? 0.76 : 0.70)) - 2);
  if (!maxW || !maxH) return;
  const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
  canvasEl.style.width = `${Math.floor(img.naturalWidth * scale)}px`;
  canvasEl.style.height = `${Math.floor(img.naturalHeight * scale)}px`;
}

function formatFrameBadge(frames, idx) {
  if (!frames.length) return 'No frames';
  const f = frames[idx];
  const ts = f?.timestampSec !== null && f?.timestampSec !== undefined ? `${f.timestampSec.toFixed(2)}s` : '';
  return `F${idx + 1}/${frames.length}${ts ? ` · ${ts}` : ''}`;
}

export function createSplitView(container, { fetchFrames, onLeftClipChange, onToast }) {
  const s = {
    appState: null,
    mode: 'side', // 'side' | 'overlay'
    overlayOpacity: 0.5,
    speed: 0.5,
    playing: false,
    playTimer: null,
    leftPlaying: false,
    leftTimer: null,
    rightPlaying: false,
    rightTimer: null,
    syncLocked: false,
    syncA: 0,
    syncB: 0,
    syncPos: 0,
    leftSearch: '',
    leftSessionOnly: false,
    leftId: '',
    leftFrames: [],
    leftIdx: 0,
    leftImg: null,
    leftLoading: false,
    rightSource: 'models', // 'models' | 'player' | 'all'
    rightSearch: '',
    rightId: '',
    rightFrames: [],
    rightIdx: 0,
    rightImg: null,
    rightLoading: false
  };

  const leftImgCache = new Map();
  const rightImgCache = new Map();
  let leftSearchTimer = null;
  let rightSearchTimer = null;
  let observers = [];
  let refs = {};

  function clearObservers() {
    observers.forEach((o) => o.disconnect());
    observers = [];
  }

  function getSyncBounds() {
    if (!s.leftFrames.length || !s.rightFrames.length) return { minOff: 0, maxOff: 0 };
    const minOff = Math.max(-s.syncA, -s.syncB);
    const maxOff = Math.min((s.leftFrames.length - 1) - s.syncA, (s.rightFrames.length - 1) - s.syncB);
    return minOff <= maxOff ? { minOff, maxOff } : { minOff: 0, maxOff: 0 };
  }

  function updateSyncTimelineUI() {
    const canPlayBoth = s.leftFrames.length >= 2 || s.rightFrames.length >= 2;
    const playLabel = s.playing ? 'Pause' : 'Play Both';
    if (refs.playBtn) {
      refs.playBtn.textContent = playLabel;
      refs.playBtn.disabled = !canPlayBoth;
    }
    if (refs.bottomPlayBtn) {
      refs.bottomPlayBtn.textContent = playLabel;
      refs.bottomPlayBtn.disabled = !canPlayBoth;
    }
    if (refs.leftPlayBtn) {
      refs.leftPlayBtn.textContent = s.leftPlaying ? 'Pause' : 'Play';
      refs.leftPlayBtn.disabled = s.leftFrames.length < 2;
    }
    if (refs.rightPlayBtn) {
      refs.rightPlayBtn.textContent = s.rightPlaying ? 'Pause' : 'Play';
      refs.rightPlayBtn.disabled = s.rightFrames.length < 2;
    }
    if (refs.bottomLockBtn) {
      refs.bottomLockBtn.textContent = s.syncLocked ? 'Unlock Sync' : 'Lock Sync Point';
      refs.bottomLockBtn.classList.toggle('btn-primary', s.syncLocked);
      refs.bottomLockBtn.disabled = !s.leftFrames.length || !s.rightFrames.length;
    }
    if (refs.syncPill) {
      refs.syncPill.style.display = s.syncLocked ? '' : 'none';
      const offset = s.syncB - s.syncA;
      refs.syncPill.textContent = `Anchor offset: ${offset >= 0 ? '+' : ''}${offset}f`;
    }
    if (refs.syncScrub) {
      if (s.syncLocked && s.leftFrames.length && s.rightFrames.length) {
        const { minOff, maxOff } = getSyncBounds();
        const clamped = Math.max(minOff, Math.min(maxOff, s.syncPos));
        refs.syncScrub.min = String(minOff);
        refs.syncScrub.max = String(maxOff);
        refs.syncScrub.value = String(clamped);
        refs.syncScrub.disabled = maxOff <= minOff;
      } else {
        const maxLen = Math.max(s.leftFrames.length, s.rightFrames.length);
        refs.syncScrub.min = '0';
        refs.syncScrub.max = String(Math.max(0, maxLen - 1));
        const val = s.leftFrames.length >= 2
          ? Math.round((s.leftIdx / Math.max(1, s.leftFrames.length - 1)) * Math.max(0, maxLen - 1))
          : (s.rightFrames.length >= 2
              ? Math.round((s.rightIdx / Math.max(1, s.rightFrames.length - 1)) * Math.max(0, maxLen - 1))
              : 0);
        refs.syncScrub.value = String(val);
        refs.syncScrub.disabled = maxLen < 2;
      }
    }
    if (refs.syncBadge) {
      const lTxt = s.leftFrames.length ? `L F${s.leftIdx + 1}/${s.leftFrames.length}` : 'L —';
      const rTxt = s.rightFrames.length ? `R F${s.rightIdx + 1}/${s.rightFrames.length}` : 'R —';
      refs.syncBadge.textContent = s.syncLocked
        ? `Synced ${s.syncPos >= 0 ? '+' : ''}${s.syncPos}f · ${lTxt} · ${rTxt}`
        : `${lTxt} · ${rTxt}`;
    }
  }

  function pauseBoth() {
    s.playing = false;
    if (s.playTimer) {
      clearInterval(s.playTimer);
      s.playTimer = null;
    }
    updateSyncTimelineUI();
  }

  function pauseLeft() {
    s.leftPlaying = false;
    if (s.leftTimer) {
      clearInterval(s.leftTimer);
      s.leftTimer = null;
    }
    updateSyncTimelineUI();
  }

  function pauseRight() {
    s.rightPlaying = false;
    if (s.rightTimer) {
      clearInterval(s.rightTimer);
      s.rightTimer = null;
    }
    updateSyncTimelineUI();
  }

  function pause() {
    pauseBoth();
    pauseLeft();
    pauseRight();
  }

  function getLeftCandidates() {
    const allPlayerClips = s.appState?.workspace?.clips || [];
    const disc = s.appState?.discipline || 'all';
    const activeDate = s.appState?.selectedDate || 'all';
    const q = s.leftSearch.trim().toLowerCase();

    return allPlayerClips.filter((c) => {
      if (disc !== 'all' && c.role !== disc) return false;
      if (s.leftSessionOnly && activeDate !== 'all' && c.dateKey !== activeDate) return false;
      if (q) {
        const hay = `${c.clipType} ${c.role} ${c.dateKey} ${c.footwork} ${c.sessionTag}`.toLowerCase();
        if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });
  }

  function getRightCandidates() {
    const modelClips = s.appState?.modelClips || [];
    const playerClips = s.appState?.workspace?.clips || [];
    const q = s.rightSearch.trim().toLowerCase();

    let pool = [];
    if (s.rightSource === 'models') {
      pool = modelClips.map((mc) => ({
        id: mc.id,
        label: getIdealClipAutoLabel(mc, modelClips),
        searchHay: `${getIdealClipAutoLabel(mc, modelClips)} ${SHOT_LABELS[mc.idealShotKey] || ''} ${ANGLE_LABELS[mc.idealAngleKey] || ''} ${mc.idealShotKey} ${mc.idealAngleKey} ${mc.role} model reference`.toLowerCase(),
        isModel: true
      }));
    } else if (s.rightSource === 'player') {
      pool = playerClips.map((c) => {
        const base = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
        const label = `${base} · ${c.dateKey}${c.rating !== null ? ` (${c.rating.toFixed(1)})` : ''}`;
        return {
          id: c.id,
          label,
          searchHay: `${label} ${c.role} ${c.footwork} ${c.sessionTag}`.toLowerCase(),
          isModel: false
        };
      });
    } else {
      const mItems = modelClips.map((mc) => {
        const lbl = getIdealClipAutoLabel(mc, modelClips);
        return {
          id: mc.id,
          label: `[Ref] ${lbl}`,
          searchHay: `ref model ${lbl} ${SHOT_LABELS[mc.idealShotKey] || ''} ${ANGLE_LABELS[mc.idealAngleKey] || ''} ${mc.idealShotKey} ${mc.idealAngleKey}`.toLowerCase(),
          isModel: true
        };
      });
      const pItems = playerClips.map((c) => {
        const base = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
        const lbl = `${base} · ${c.dateKey}`;
        return {
          id: c.id,
          label: lbl,
          searchHay: `${lbl} ${c.role} ${c.footwork} ${c.sessionTag}`.toLowerCase(),
          isModel: false
        };
      });
      pool = [...mItems, ...pItems];
    }

    if (!q) return pool;
    const tokens = q.split(/\s+/);
    return pool.filter((item) => tokens.every((t) => item.searchHay.includes(t)));
  }

  function drawPane(side) {
    if (s.mode === 'overlay') {
      drawOverlay();
      return;
    }
    const wrap = side === 'left' ? refs.leftWrap : refs.rightWrap;
    const cv = side === 'left' ? refs.leftCanvas : refs.rightCanvas;
    const img = side === 'left' ? s.leftImg : s.rightImg;
    const badge = side === 'left' ? refs.leftBadge : refs.rightBadge;
    const frames = side === 'left' ? s.leftFrames : s.rightFrames;
    const idx = side === 'left' ? s.leftIdx : s.rightIdx;
    const loading = side === 'left' ? s.leftLoading : s.rightLoading;

    if (badge) badge.textContent = loading ? 'Loading...' : formatFrameBadge(frames, idx);
    if (!cv || !img || !img.naturalWidth) return;
    if (cv.width !== img.naturalWidth || cv.height !== img.naturalHeight) {
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0);
    fitCanvas(wrap, cv, img, false);
  }

  function drawOverlay() {
    const cv = refs.overlayCanvas;
    const wrap = refs.overlayWrap;
    const badge = refs.overlayBadge;
    if (badge) {
      badge.textContent = `L: ${formatFrameBadge(s.leftFrames, s.leftIdx)}  |  R: ${formatFrameBadge(s.rightFrames, s.rightIdx)}`;
    }
    if (!cv) return;
    const baseImg = s.leftImg?.naturalWidth ? s.leftImg : s.rightImg;
    if (!baseImg || !baseImg.naturalWidth) return;
    const w = baseImg.naturalWidth;
    const h = baseImg.naturalHeight;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const drawContain = (img, alpha) => {
      if (!img || !img.naturalWidth) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      ctx.restore();
    };

    drawContain(s.leftImg, 1);
    drawContain(s.rightImg, s.overlayOpacity);
    fitCanvas(wrap, cv, baseImg, true);
  }

  function loadFrame(side, idx) {
    const frames = side === 'left' ? s.leftFrames : s.rightFrames;
    if (!frames.length) return;
    const clamped = Math.max(0, Math.min(frames.length - 1, idx));
    const cache = side === 'left' ? leftImgCache : rightImgCache;
    if (side === 'left') {
      s.leftIdx = clamped;
      if (refs.leftScrub) refs.leftScrub.value = String(clamped);
    } else {
      s.rightIdx = clamped;
      if (refs.rightScrub) refs.rightScrub.value = String(clamped);
    }
    const url = frames[clamped].dataUrl;
    const cached = cache.get(url);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      if (side === 'left') s.leftImg = cached;
      else s.rightImg = cached;
      drawPane(side);
      updateSyncTimelineUI();
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      cache.set(url, img);
      if ((side === 'left' ? s.leftIdx : s.rightIdx) !== clamped) return;
      if (side === 'left') s.leftImg = img;
      else s.rightImg = img;
      drawPane(side);
    };
    img.src = url;
    updateSyncTimelineUI();
  }

  function applySyncPos(pos) {
    if (!s.leftFrames.length || !s.rightFrames.length) return;
    const { minOff, maxOff } = getSyncBounds();
    const clamped = Math.max(minOff, Math.min(maxOff, pos));
    s.syncPos = clamped;
    loadFrame('left', s.syncA + clamped);
    loadFrame('right', s.syncB + clamped);
    updateSyncTimelineUI();
  }

  function stepBoth(delta) {
    pause();
    if (s.syncLocked && s.leftFrames.length && s.rightFrames.length) {
      applySyncPos(s.syncPos + delta);
      return;
    }
    if (s.leftFrames.length) loadFrame('left', s.leftIdx + delta);
    if (s.rightFrames.length) loadFrame('right', s.rightIdx + delta);
    updateSyncTimelineUI();
  }

  function startPlayback() {
    pauseLeft();
    pauseRight();
    if (s.leftFrames.length < 2 && s.rightFrames.length < 2) {
      onToast?.('Load clips with multiple frames first.');
      return;
    }
    if (s.playTimer) {
      clearInterval(s.playTimer);
      s.playTimer = null;
    }
    s.playing = true;
    updateSyncTimelineUI();
    const stepMs = Math.max(35, Math.round(120 / s.speed));
    s.playTimer = setInterval(() => {
      if (s.syncLocked && s.leftFrames.length >= 2 && s.rightFrames.length >= 2) {
        const { minOff, maxOff } = getSyncBounds();
        const nextPos = s.syncPos >= maxOff ? minOff : s.syncPos + 1;
        applySyncPos(nextPos);
      } else {
        if (s.leftFrames.length >= 2) {
          loadFrame('left', (s.leftIdx + 1) % s.leftFrames.length);
        }
        if (s.rightFrames.length >= 2) {
          loadFrame('right', (s.rightIdx + 1) % s.rightFrames.length);
        }
      }
    }, stepMs);
  }

  function togglePlayBoth() {
    if (s.playing) pauseBoth();
    else startPlayback();
  }

  function toggleSinglePlay(side) {
    const isLeft = side === 'left';
    const frames = isLeft ? s.leftFrames : s.rightFrames;
    const currentlyPlaying = isLeft ? s.leftPlaying : s.rightPlaying;
    if (currentlyPlaying) {
      if (isLeft) pauseLeft();
      else pauseRight();
      return;
    }
    if (frames.length < 2) return;
    pauseBoth();
    const stepMs = Math.max(35, Math.round(120 / s.speed));
    if (isLeft) {
      s.leftPlaying = true;
      s.leftTimer = setInterval(() => {
        if (s.leftFrames.length < 2) { pauseLeft(); return; }
        loadFrame('left', (s.leftIdx + 1) % s.leftFrames.length);
      }, stepMs);
    } else {
      s.rightPlaying = true;
      s.rightTimer = setInterval(() => {
        if (s.rightFrames.length < 2) { pauseRight(); return; }
        loadFrame('right', (s.rightIdx + 1) % s.rightFrames.length);
      }, stepMs);
    }
    updateSyncTimelineUI();
  }

  function toggleSyncLock() {
    if (!s.syncLocked) {
      if (!s.leftFrames.length || !s.rightFrames.length) {
        onToast?.('Load both clips before locking a sync point.');
        return;
      }
      s.syncLocked = true;
      s.syncA = s.leftIdx;
      s.syncB = s.rightIdx;
      s.syncPos = 0;
      onToast?.(`Sync locked at L F${s.syncA + 1} / R F${s.syncB + 1}`);
    } else {
      s.syncLocked = false;
      onToast?.('Sync unlocked');
    }
    updateSyncTimelineUI();
  }

  async function loadClipFrames(side, clipId) {
    const cache = side === 'left' ? leftImgCache : rightImgCache;
    cache.clear();
    if (side === 'left') pauseLeft();
    else pauseRight();
    if (s.syncLocked) s.syncLocked = false;

    if (!clipId) {
      if (side === 'left') { s.leftFrames = []; s.leftImg = null; s.leftIdx = 0; s.leftLoading = false; }
      else { s.rightFrames = []; s.rightImg = null; s.rightIdx = 0; s.rightLoading = false; }
      drawPane(side);
      updateSyncTimelineUI();
      return;
    }
    if (side === 'left') { s.leftLoading = true; s.leftFrames = []; s.leftImg = null; }
    else { s.rightLoading = true; s.rightFrames = []; s.rightImg = null; }
    drawPane(side);
    updateSyncTimelineUI();
    try {
      const frames = await fetchFrames(clipId);
      if ((side === 'left' ? s.leftId : s.rightId) !== clipId) return;
      if (side === 'left') {
        s.leftLoading = false;
        s.leftFrames = frames;
        s.leftIdx = 0;
        if (refs.leftScrub) {
          refs.leftScrub.max = String(Math.max(0, frames.length - 1));
          refs.leftScrub.value = '0';
          refs.leftScrub.disabled = frames.length < 2;
        }
      } else {
        s.rightLoading = false;
        s.rightFrames = frames;
        s.rightIdx = 0;
        if (refs.rightScrub) {
          refs.rightScrub.max = String(Math.max(0, frames.length - 1));
          refs.rightScrub.value = '0';
          refs.rightScrub.disabled = frames.length < 2;
        }
      }
      if (frames.length) loadFrame(side, 0);
      else drawPane(side);
      updateSyncTimelineUI();
    } catch (err) {
      if ((side === 'left' ? s.leftId : s.rightId) !== clipId) return;
      if (side === 'left') s.leftLoading = false;
      else s.rightLoading = false;
      drawPane(side);
      updateSyncTimelineUI();
      onToast?.(`Failed to load ${side} frames: ${err.message}`);
    }
  }

  function renderSelectOptions(selectEl, items, selectedId, emptyText) {
    if (!selectEl) return '';
    selectEl.innerHTML = '';
    if (!items.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = emptyText;
      selectEl.appendChild(o);
      return '';
    }
    let matched = false;
    for (const it of items) {
      const o = document.createElement('option');
      o.value = it.id;
      o.textContent = it.label;
      if (it.id === selectedId) {
        o.selected = true;
        matched = true;
      }
      selectEl.appendChild(o);
    }
    return matched ? selectedId : items[0].id;
  }

  function refreshLeftSelect(triggerLoad = true, autoLoadIfEmpty = false) {
    const items = getLeftCandidates().map((c) => {
      const base = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
      return { id: c.id, label: `${base} · ${c.dateKey}${c.rating !== null ? ` (${c.rating.toFixed(1)})` : ''}` };
    });
    const nextId = renderSelectOptions(refs.leftSel, items, s.leftId, 'No matching player clips');
    if (triggerLoad && nextId !== s.leftId) {
      s.leftId = nextId;
      loadClipFrames('left', nextId);
      if (nextId) onLeftClipChange?.(nextId);
    } else if (autoLoadIfEmpty && !s.leftFrames.length && nextId) {
      s.leftId = nextId;
      loadClipFrames('left', nextId);
    }
  }

  function refreshRightSelect(triggerLoad = true, autoLoadIfEmpty = false) {
    const items = getRightCandidates();
    const emptyMsg = s.rightSource === 'models' ? 'No matching Model / Reference clips' : 'No matching clips';
    const nextId = renderSelectOptions(refs.rightSel, items, s.rightId, emptyMsg);
    if (triggerLoad && nextId !== s.rightId) {
      s.rightId = nextId;
      loadClipFrames('right', nextId);
    } else if (autoLoadIfEmpty && !s.rightFrames.length && nextId) {
      s.rightId = nextId;
      loadClipFrames('right', nextId);
    }
  }

  // Spacebar toggles Play Both when Split View is visible and no form element has focus
  document.addEventListener('keydown', (ev) => {
    if (ev.code !== 'Space' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (!container.offsetParent) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
    ev.preventDefault();
    togglePlayBoth();
  });

  function render() {
    pause();
    clearObservers();
    container.innerHTML = '';
    refs = {};

    const wrap = document.createElement('section');
    wrap.className = 'split-shell';

    // Top Split Mode & Quick Play Bar
    const bar = document.createElement('div');
    bar.className = 'split-bar';

    const modeSeg = document.createElement('div');
    modeSeg.className = 'segmented';
    for (const [val, lbl] of [['side', 'Side-by-Side'], ['overlay', 'Overlay']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${s.mode === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        s.mode = val;
        render();
      });
      modeSeg.appendChild(b);
    }

    const topRightGroup = document.createElement('div');
    topRightGroup.className = 'btn-group';
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn btn-primary';
    playBtn.textContent = 'Play Both';
    playBtn.addEventListener('click', togglePlayBoth);
    refs.playBtn = playBtn;
    topRightGroup.appendChild(playBtn);

    if (s.mode === 'overlay') {
      const opLbl = document.createElement('label');
      opLbl.className = 'lab-field';
      opLbl.textContent = 'Overlay';
      const opRange = document.createElement('input');
      opRange.type = 'range';
      opRange.min = '0';
      opRange.max = '1';
      opRange.step = '0.05';
      opRange.value = String(s.overlayOpacity);
      opRange.style.width = '110px';
      opRange.addEventListener('input', () => {
        s.overlayOpacity = Number(opRange.value);
        drawOverlay();
      });
      opLbl.appendChild(opRange);
      topRightGroup.appendChild(opLbl);
    }

    bar.append(modeSeg, topRightGroup);
    wrap.appendChild(bar);

    // Controls helper for Left & Right pickers
    const buildLeftControls = () => {
      const ctrl = document.createElement('div');
      ctrl.className = 'split-pane-controls';

      const head = document.createElement('div');
      head.className = 'card-head-row';
      const lbl = document.createElement('span');
      lbl.className = 'section-label';
      lbl.textContent = `Left · ${s.appState?.selectedPlayer || 'Player Clip'}`;

      const sessChkWrap = document.createElement('label');
      sessChkWrap.className = 'split-check-label';
      const sessChk = document.createElement('input');
      sessChk.type = 'checkbox';
      const hasDate = Boolean(s.appState?.selectedDate && s.appState.selectedDate !== 'all');
      sessChk.disabled = !hasDate;
      sessChk.checked = hasDate && s.leftSessionOnly;
      sessChk.addEventListener('change', () => {
        s.leftSessionOnly = sessChk.checked;
        refreshLeftSelect(true);
      });
      sessChkWrap.append(sessChk, document.createTextNode('This session'));
      head.append(lbl, sessChkWrap);

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'ctrl-input';
      search.placeholder = 'Search left clips...';
      search.value = s.leftSearch;
      search.addEventListener('input', () => {
        s.leftSearch = search.value;
        if (leftSearchTimer) clearTimeout(leftSearchTimer);
        leftSearchTimer = setTimeout(() => {
          refreshLeftSelect(true);
        }, 220);
      });

      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.setAttribute('aria-label', 'Select left clip');
      sel.addEventListener('change', () => {
        s.leftId = sel.value;
        loadClipFrames('left', s.leftId);
        if (s.leftId) onLeftClipChange?.(s.leftId);
      });
      refs.leftSel = sel;

      ctrl.append(head, search, sel);
      return ctrl;
    };

    const buildRightControls = () => {
      const ctrl = document.createElement('div');
      ctrl.className = 'split-pane-controls';

      const head = document.createElement('div');
      head.className = 'card-head-row';
      const lbl = document.createElement('span');
      lbl.className = 'section-label';
      lbl.textContent = 'Right · Reference';

      const modelCount = (s.appState?.modelClips || []).length;
      const srcSel = document.createElement('select');
      srcSel.className = 'mini-select';
      srcSel.setAttribute('aria-label', 'Right clip source');
      for (const [val, txt] of [
        ['models', `Model / Reference (${modelCount})`],
        ['player', 'Current Player'],
        ['all', 'All Clips']
      ]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (s.rightSource === val) o.selected = true;
        srcSel.appendChild(o);
      }
      srcSel.addEventListener('change', () => {
        s.rightSource = srcSel.value;
        refreshRightSelect(true);
      });
      head.append(lbl, srcSel);

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'ctrl-input';
      search.placeholder = 'Search by shot, angle...';
      search.value = s.rightSearch;
      search.addEventListener('input', () => {
        s.rightSearch = search.value;
        if (rightSearchTimer) clearTimeout(rightSearchTimer);
        rightSearchTimer = setTimeout(() => {
          refreshRightSelect(true);
        }, 220);
      });

      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.setAttribute('aria-label', 'Select right reference clip');
      sel.addEventListener('change', () => {
        s.rightId = sel.value;
        loadClipFrames('right', s.rightId);
      });
      refs.rightSel = sel;

      ctrl.append(head, search, sel);
      return ctrl;
    };

    const buildScrubRow = (side) => {
      const frames = side === 'left' ? s.leftFrames : s.rightFrames;
      const idx = side === 'left' ? s.leftIdx : s.rightIdx;
      const row = document.createElement('div');
      row.className = 'split-scrub-row';

      const indPlay = document.createElement('button');
      indPlay.type = 'button';
      indPlay.className = 'btn';
      indPlay.textContent = 'Play';
      indPlay.title = `Play or pause ${side} clip`;
      indPlay.disabled = frames.length < 2;
      indPlay.addEventListener('click', () => toggleSinglePlay(side));

      const prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'btn';
      prev.textContent = '←';
      prev.title = `Previous ${side} frame`;
      prev.setAttribute('aria-label', `Previous ${side} frame`);
      prev.addEventListener('click', () => {
        pause();
        loadFrame(side, (side === 'left' ? s.leftIdx : s.rightIdx) - 1);
      });

      const scrub = document.createElement('input');
      scrub.type = 'range';
      scrub.className = 'scrubber-range';
      scrub.min = '0';
      scrub.max = String(Math.max(0, frames.length - 1));
      scrub.value = String(idx);
      scrub.disabled = frames.length < 2;
      scrub.addEventListener('input', () => {
        pause();
        loadFrame(side, Number(scrub.value));
      });

      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'btn';
      next.textContent = '→';
      next.title = `Next ${side} frame`;
      next.setAttribute('aria-label', `Next ${side} frame`);
      next.addEventListener('click', () => {
        pause();
        loadFrame(side, (side === 'left' ? s.leftIdx : s.rightIdx) + 1);
      });

      if (side === 'left') {
        refs.leftScrub = scrub;
        refs.leftPlayBtn = indPlay;
      } else {
        refs.rightScrub = scrub;
        refs.rightPlayBtn = indPlay;
      }

      row.append(indPlay, prev, scrub, next);
      return row;
    };

    const buildUnifiedSyncPanel = () => {
      const panel = document.createElement('div');
      panel.className = 'panel split-sync-panel';

      const syncRow = document.createElement('div');
      syncRow.className = 'split-sync-row';
      const syncLbl = document.createElement('span');
      syncLbl.className = 'section-label';
      syncLbl.style.whiteSpace = 'nowrap';
      syncLbl.textContent = 'Sync Timeline';

      const syncScrub = document.createElement('input');
      syncScrub.type = 'range';
      syncScrub.className = 'scrubber-range';
      syncScrub.min = '0';
      syncScrub.max = '0';
      syncScrub.value = '0';
      syncScrub.setAttribute('aria-label', 'Synchronized timeline scrubber');
      syncScrub.addEventListener('input', () => {
        pause();
        const val = Number(syncScrub.value) || 0;
        if (s.syncLocked && s.leftFrames.length && s.rightFrames.length) {
          applySyncPos(val);
        } else {
          const maxVal = Math.max(1, Number(syncScrub.max) || 1);
          const ratio = val / maxVal;
          if (s.leftFrames.length) loadFrame('left', Math.round(ratio * (s.leftFrames.length - 1)));
          if (s.rightFrames.length) loadFrame('right', Math.round(ratio * (s.rightFrames.length - 1)));
        }
        updateSyncTimelineUI();
      });
      refs.syncScrub = syncScrub;

      const syncBadge = document.createElement('span');
      syncBadge.className = 'split-sync-badge';
      refs.syncBadge = syncBadge;
      syncRow.append(syncLbl, syncScrub, syncBadge);

      const ctrlRow = document.createElement('div');
      ctrlRow.className = 'toolbar-row';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'btn-group';
      const prevBoth = document.createElement('button');
      prevBoth.type = 'button';
      prevBoth.className = 'btn';
      prevBoth.textContent = '← Both';
      prevBoth.addEventListener('click', () => stepBoth(-1));

      const bottomPlayBtn = document.createElement('button');
      bottomPlayBtn.type = 'button';
      bottomPlayBtn.className = 'btn btn-primary';
      bottomPlayBtn.textContent = 'Play Both';
      bottomPlayBtn.addEventListener('click', togglePlayBoth);
      refs.bottomPlayBtn = bottomPlayBtn;

      const nextBoth = document.createElement('button');
      nextBoth.type = 'button';
      nextBoth.className = 'btn';
      nextBoth.textContent = 'Both →';
      nextBoth.addEventListener('click', () => stepBoth(1));

      const speedSel = document.createElement('select');
      speedSel.className = 'ctrl-select';
      speedSel.setAttribute('aria-label', 'Split playback speed');
      for (const [v, l] of [[0.25, '0.25x'], [0.5, '0.5x'], [1, '1x']]) {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = l;
        if (v === s.speed) o.selected = true;
        speedSel.appendChild(o);
      }
      speedSel.addEventListener('change', () => {
        s.speed = Number(speedSel.value) || 0.5;
        if (s.playing) { pauseBoth(); startPlayback(); }
        else if (s.leftPlaying) { pauseLeft(); toggleSinglePlay('left'); }
        else if (s.rightPlaying) { pauseRight(); toggleSinglePlay('right'); }
      });
      leftGroup.append(prevBoth, bottomPlayBtn, nextBoth, speedSel);

      const rightGroup = document.createElement('div');
      rightGroup.className = 'btn-group';
      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = `btn${s.syncLocked ? ' btn-primary' : ''}`;
      lockBtn.textContent = s.syncLocked ? 'Unlock Sync' : 'Lock Sync Point';
      lockBtn.addEventListener('click', toggleSyncLock);
      refs.bottomLockBtn = lockBtn;

      const syncPill = document.createElement('span');
      syncPill.className = 'pill pill-accent';
      syncPill.style.display = s.syncLocked ? '' : 'none';
      refs.syncPill = syncPill;

      rightGroup.append(lockBtn, syncPill);
      ctrlRow.append(leftGroup, rightGroup);
      panel.append(syncRow, ctrlRow);
      return panel;
    };

    if (s.mode === 'overlay') {
      const ovPanel = document.createElement('div');
      ovPanel.className = 'panel';
      const ovWrap = document.createElement('div');
      ovWrap.className = 'split-stage overlay-stage';
      const ovCv = document.createElement('canvas');
      ovCv.className = 'stage-canvas';
      const ovBadge = document.createElement('div');
      ovBadge.className = 'stage-badge';
      ovWrap.append(ovCv, ovBadge);
      ovPanel.appendChild(ovWrap);
      refs.overlayWrap = ovWrap;
      refs.overlayCanvas = ovCv;
      refs.overlayBadge = ovBadge;

      if (typeof ResizeObserver !== 'undefined') {
        let lastWidth = 0;
        const obs = new ResizeObserver(() => {
          const w = ovWrap.clientWidth;
          if (w && w !== lastWidth) {
            lastWidth = w;
            drawOverlay();
          }
        });
        obs.observe(ovWrap);
        observers.push(obs);
      }

      const syncPanel = buildUnifiedSyncPanel();

      const pickers = document.createElement('div');
      pickers.className = 'split-grid';
      const lBox = document.createElement('div');
      lBox.className = 'panel';
      lBox.append(buildLeftControls(), buildScrubRow('left'));
      const rBox = document.createElement('div');
      rBox.className = 'panel';
      rBox.append(buildRightControls(), buildScrubRow('right'));
      pickers.append(lBox, rBox);

      wrap.append(ovPanel, syncPanel, pickers);
    } else {
      const grid = document.createElement('div');
      grid.className = 'split-grid';

      const makePane = (side) => {
        const pane = document.createElement('div');
        pane.className = 'panel split-pane';
        pane.appendChild(side === 'left' ? buildLeftControls() : buildRightControls());

        const stWrap = document.createElement('div');
        stWrap.className = 'split-stage';
        const cv = document.createElement('canvas');
        cv.className = 'stage-canvas';
        const badge = document.createElement('div');
        badge.className = 'stage-badge';
        stWrap.append(cv, badge);

        if (side === 'left') { refs.leftWrap = stWrap; refs.leftCanvas = cv; refs.leftBadge = badge; }
        else { refs.rightWrap = stWrap; refs.rightCanvas = cv; refs.rightBadge = badge; }

        if (typeof ResizeObserver !== 'undefined') {
          let lastWidth = 0;
          const obs = new ResizeObserver(() => {
            const w = stWrap.clientWidth;
            if (w && w !== lastWidth) {
              lastWidth = w;
              drawPane(side);
            }
          });
          obs.observe(stWrap);
          observers.push(obs);
        }

        pane.append(stWrap, buildScrubRow(side));
        return pane;
      };

      grid.append(makePane('left'), makePane('right'));
      wrap.append(grid, buildUnifiedSyncPanel());
    }

    container.appendChild(wrap);
    refreshLeftSelect(false, false);
    refreshRightSelect(false, false);
    if (s.mode === 'overlay') drawOverlay();
    else { drawPane('left'); drawPane('right'); }
    updateSyncTimelineUI();
  }

  function setContext({ state, leftClipId = '', rightClipId = '' } = {}) {
    s.appState = state;
    const prevLeft = s.leftId;
    const prevRight = s.rightId;

    if (leftClipId) s.leftId = leftClipId;
    else if (!s.leftId || !(state?.workspace?.clips || []).some((c) => c.id === s.leftId)) {
      s.leftId = state?.activeClipId || state?.filteredClips?.[0]?.id || '';
    }

    if (rightClipId) {
      s.rightId = rightClipId;
      if ((state?.modelClips || []).some((m) => m.id === rightClipId)) {
        s.rightSource = 'models';
      }
    } else if (!s.rightId) {
      s.rightId = (state?.modelClips || [])[0]?.id || '';
    }

    render();
    if (s.leftId && (s.leftId !== prevLeft || !s.leftFrames.length)) {
      loadClipFrames('left', s.leftId);
    }
    if (s.rightId && (s.rightId !== prevRight || !s.rightFrames.length)) {
      loadClipFrames('right', s.rightId);
    }
  }

  return { setContext, pause };
}
