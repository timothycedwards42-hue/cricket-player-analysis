import {
  SHOT_LABELS,
  ANGLE_LABELS,
  PHASE_LABELS,
  PHASE_SHORT_LABELS,
  PHASE_ORDER,
  BUILTIN_IDEAL_STILLS,
  getHiddenBuiltins,
  hideBuiltinStill,
  restoreHiddenBuiltins,
  getIdealClipAutoLabel
} from '../data/idealCatalog.js';
import {
  getAllIdealStills,
  putIdealStill,
  deleteIdealStill
} from '../data/localCache.js';
import {
  updateModelClipTags,
  removeModelClipFromLibrary
} from '../data/supabaseClient.js';
import { getAudienceCapabilities } from '../data/audience.js';

export function createIdealLibrary(container, { fetchFrames, onCompareInSplit, onModelClipsMutated, onToast }) {
  const s = {
    subTab: 'clips', // 'clips' | 'stills'
    modelClips: [],
    userStills: [],
    audience: getAudienceCapabilities('owner'),
    filterShot: 'all',
    filterAngle: 'all',
    loadingStills: false,
    // Extractor state
    activeClipId: '',
    frames: [],
    frameIdx: 0,
    activeImg: null,
    loadingFrames: false,
    playing: false,
    playTimer: null,
    speed: 0.5,
    crop: null, // { x, y, w, h } normalized 0..1
    dragStart: null,
    exShot: '',
    exAngle: '',
    exPhase: 'impact',
    exHand: 'rhb',
    exSource: ''
  };

  let exCanvas = null;
  let exScrub = null;
  let exPlayBtn = null;
  let exFrameLbl = null;

  function stopExtractorPlay() {
    s.playing = false;
    if (s.playTimer) {
      clearInterval(s.playTimer);
      s.playTimer = null;
    }
    if (exPlayBtn) exPlayBtn.textContent = 'Play';
  }

  function startExtractorPlay() {
    if (s.frames.length < 2) return;
    s.playing = true;
    if (exPlayBtn) exPlayBtn.textContent = 'Pause';
    const stepMs = Math.max(35, Math.round(120 / s.speed));
    s.playTimer = setInterval(() => {
      loadExtractorFrame((s.frameIdx + 1) % s.frames.length);
    }, stepMs);
  }

  function drawExtractorCanvas() {
    if (!exCanvas || !s.activeImg || !s.activeImg.naturalWidth) return;
    const iw = s.activeImg.naturalWidth;
    const ih = s.activeImg.naturalHeight;
    if (exCanvas.width !== iw || exCanvas.height !== ih) {
      exCanvas.width = iw;
      exCanvas.height = ih;
    }
    const ctx = exCanvas.getContext('2d');
    ctx.clearRect(0, 0, iw, ih);
    ctx.drawImage(s.activeImg, 0, 0);

    if (s.crop && s.crop.w > 0.02 && s.crop.h > 0.02) {
      const cx = s.crop.x * iw;
      const cy = s.crop.y * ih;
      const cw = s.crop.w * iw;
      const ch = s.crop.h * ih;
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.fillRect(0, 0, iw, cy);
      ctx.fillRect(0, cy + ch, iw, ih - (cy + ch));
      ctx.fillRect(0, cy, cx, ch);
      ctx.fillRect(cx + cw, cy, iw - (cx + cw), ch);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(2, iw * 0.003);
      ctx.strokeRect(cx, cy, cw, ch);
      ctx.restore();
    }

    if (exFrameLbl) {
      const f = s.frames[s.frameIdx];
      const ts = f?.timestampSec !== null && f?.timestampSec !== undefined ? `${f.timestampSec.toFixed(2)}s` : '';
      exFrameLbl.textContent = `F${s.frameIdx + 1}/${s.frames.length}${ts ? ` · ${ts}` : ''}`;
    }
  }

  function loadExtractorFrame(idx) {
    if (!s.frames.length) return;
    s.frameIdx = Math.max(0, Math.min(s.frames.length - 1, idx));
    if (exScrub) exScrub.value = String(s.frameIdx);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      s.activeImg = img;
      drawExtractorCanvas();
    };
    img.src = s.frames[s.frameIdx].dataUrl;
  }

  async function openExtractor(clipId) {
    const clip = s.modelClips.find((c) => c.id === clipId);
    if (!clip) return;
    stopExtractorPlay();
    s.activeClipId = clipId;
    s.frames = [];
    s.frameIdx = 0;
    s.activeImg = null;
    s.crop = null;
    s.loadingFrames = true;
    s.exShot = clip.idealShotKey || '';
    s.exAngle = clip.idealAngleKey || '';
    s.exPhase = 'impact';
    s.exHand = (clip.handedness || '').toLowerCase().includes('left') ? 'lhb' : 'rhb';
    s.exSource = getIdealClipAutoLabel(clip, s.modelClips);
    render();
    try {
      const frames = await fetchFrames(clipId);
      if (s.activeClipId !== clipId) return;
      s.loadingFrames = false;
      s.frames = frames;
      render();
      if (frames.length) loadExtractorFrame(0);
    } catch (err) {
      if (s.activeClipId !== clipId) return;
      s.loadingFrames = false;
      render();
      onToast?.(`Could not load clip frames: ${err.message}`);
    }
  }

  async function saveExtractedStill() {
    if (!s.exShot || !s.exAngle) {
      onToast?.('Please select both a shot and angle before saving this still.');
      return;
    }
    if (!s.activeImg || !s.activeImg.naturalWidth) {
      onToast?.('Wait for a frame to finish loading first.');
      return;
    }
    const iw = s.activeImg.naturalWidth;
    const ih = s.activeImg.naturalHeight;
    const c = (s.crop && s.crop.w > 0.03 && s.crop.h > 0.03) ? s.crop : { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.max(0, Math.round(c.x * iw));
    const sy = Math.max(0, Math.round(c.y * ih));
    const sw = Math.max(16, Math.round(c.w * iw));
    const sh = Math.max(16, Math.round(c.h * ih));
    const scale = Math.min(1, 900 / Math.max(sw, sh));
    const outCv = document.createElement('canvas');
    outCv.width = Math.max(1, Math.round(sw * scale));
    outCv.height = Math.max(1, Math.round(sh * scale));
    outCv.getContext('2d').drawImage(s.activeImg, sx, sy, sw, sh, 0, 0, outCv.width, outCv.height);
    const dataUrl = outCv.toDataURL('image/jpeg', 0.88);

    const newStill = {
      id: `ideal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceClipId: s.activeClipId || '',
      shot: s.exShot,
      angle: s.exAngle,
      phase: s.exPhase || 'impact',
      hand: s.exHand || 'rhb',
      source: s.exSource.trim() || 'Custom Reference',
      dataUrl,
      savedAt: new Date().toISOString()
    };

    await putIdealStill(newStill);
    s.userStills = [newStill, ...s.userStills];
    const savedLabel = PHASE_LABELS[newStill.phase] || newStill.phase;
    const nextIdx = (PHASE_ORDER.indexOf(newStill.phase) + 1) % PHASE_ORDER.length;
    s.exPhase = PHASE_ORDER[nextIdx];
    s.crop = null;
    render();
    onToast?.(`Saved ${savedLabel} still — scrub to the next checkpoint or Close`);
  }

  function buildShotOptions(current, blankText) {
    const frag = document.createDocumentFragment();
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = blankText;
    if (!current) blank.selected = true;
    frag.appendChild(blank);
    for (const [k, v] of Object.entries(SHOT_LABELS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = v;
      if (current === k) o.selected = true;
      frag.appendChild(o);
    }
    return frag;
  }

  function buildAngleOptions(current, blankText) {
    const frag = document.createDocumentFragment();
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = blankText;
    if (!current) blank.selected = true;
    frag.appendChild(blank);
    for (const [k, v] of Object.entries(ANGLE_LABELS)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = v;
      if (current === k) o.selected = true;
      frag.appendChild(o);
    }
    return frag;
  }

  function renderExtractor() {
    const clip = s.modelClips.find((c) => c.id === s.activeClipId);
    if (!clip) return null;

    const box = document.createElement('div');
    box.className = 'extractor-box';

    const head = document.createElement('div');
    head.className = 'expand-top-row';
    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `Clip Viewer & Extractor — ${getIdealClipAutoLabel(clip, s.modelClips)}`;
    const savedForClip = s.userStills.filter((x) => x.sourceClipId === clip.id);
    const sub = document.createElement('div');
    sub.className = 'kpi-sub';
    sub.textContent = savedForClip.length
      ? `Saved from this clip (${savedForClip.length}): ${[...new Set(savedForClip.map((x) => PHASE_SHORT_LABELS[x.phase] || x.phase))].join(', ')}. Drag on the image to crop before saving.`
      : 'No stills saved from this clip yet. Pause on a checkpoint, optionally drag to crop, then click Save Still.';
    titleWrap.append(title, sub);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', () => {
      stopExtractorPlay();
      s.activeClipId = '';
      render();
    });
    head.append(titleWrap, closeBtn);
    box.appendChild(head);

    // Stage canvas with drag-to-crop
    const stage = document.createElement('div');
    stage.className = 'extractor-stage';
    exCanvas = document.createElement('canvas');
    exCanvas.className = 'extractor-canvas';
    exFrameLbl = document.createElement('div');
    exFrameLbl.className = 'stage-badge';
    exFrameLbl.textContent = s.loadingFrames ? 'Loading frames...' : (s.frames.length ? `F${s.frameIdx + 1}/${s.frames.length}` : 'No frames');
    stage.append(exCanvas, exFrameLbl);

    const normPos = (ev) => {
      const rect = exCanvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height))
      };
    };
    exCanvas.addEventListener('pointerdown', (ev) => {
      if (!s.activeImg) return;
      stopExtractorPlay();
      exCanvas.setPointerCapture(ev.pointerId);
      s.dragStart = normPos(ev);
      s.crop = { x: s.dragStart.x, y: s.dragStart.y, w: 0, h: 0 };
    });
    exCanvas.addEventListener('pointermove', (ev) => {
      if (!s.dragStart) return;
      const p = normPos(ev);
      s.crop = {
        x: Math.min(s.dragStart.x, p.x),
        y: Math.min(s.dragStart.y, p.y),
        w: Math.abs(p.x - s.dragStart.x),
        h: Math.abs(p.y - s.dragStart.y)
      };
      drawExtractorCanvas();
    });
    exCanvas.addEventListener('pointerup', () => {
      if (s.crop && (s.crop.w < 0.03 || s.crop.h < 0.03)) s.crop = null;
      s.dragStart = null;
      drawExtractorCanvas();
    });
    box.appendChild(stage);

    // Playback controls
    const scrubRow = document.createElement('div');
    scrubRow.className = 'split-scrub-row';
    exPlayBtn = document.createElement('button');
    exPlayBtn.type = 'button';
    exPlayBtn.className = 'btn btn-primary';
    exPlayBtn.textContent = s.playing ? 'Pause' : 'Play';
    exPlayBtn.disabled = s.frames.length < 2;
    exPlayBtn.addEventListener('click', () => (s.playing ? stopExtractorPlay() : startExtractorPlay()));

    const prevB = document.createElement('button');
    prevB.type = 'button';
    prevB.className = 'btn';
    prevB.textContent = '←';
    prevB.setAttribute('aria-label', 'Previous frame');
    prevB.disabled = s.frames.length < 2;
    prevB.addEventListener('click', () => { stopExtractorPlay(); loadExtractorFrame(s.frameIdx - 1); });

    exScrub = document.createElement('input');
    exScrub.type = 'range';
    exScrub.className = 'scrubber-range';
    exScrub.min = '0';
    exScrub.max = String(Math.max(0, s.frames.length - 1));
    exScrub.value = String(s.frameIdx);
    exScrub.disabled = s.frames.length < 2;
    exScrub.addEventListener('input', () => { stopExtractorPlay(); loadExtractorFrame(Number(exScrub.value)); });

    const nextB = document.createElement('button');
    nextB.type = 'button';
    nextB.className = 'btn';
    nextB.textContent = '→';
    nextB.setAttribute('aria-label', 'Next frame');
    nextB.disabled = s.frames.length < 2;
    nextB.addEventListener('click', () => { stopExtractorPlay(); loadExtractorFrame(s.frameIdx + 1); });

    const spSel = document.createElement('select');
    spSel.className = 'ctrl-select';
    for (const [v, l] of [[0.25, '0.25x'], [0.5, '0.5x'], [1, '1x']]) {
      const o = document.createElement('option');
      o.value = String(v);
      o.textContent = l;
      if (v === s.speed) o.selected = true;
      spSel.appendChild(o);
    }
    spSel.addEventListener('change', () => {
      s.speed = Number(spSel.value) || 0.5;
      if (s.playing) { stopExtractorPlay(); startExtractorPlay(); }
    });

    const resetCropBtn = document.createElement('button');
    resetCropBtn.type = 'button';
    resetCropBtn.className = 'btn';
    resetCropBtn.textContent = 'Reset Crop';
    resetCropBtn.addEventListener('click', () => { s.crop = null; drawExtractorCanvas(); });

    scrubRow.append(exPlayBtn, prevB, exScrub, nextB, spSel, resetCropBtn);
    box.appendChild(scrubRow);

    // Still metadata form
    const form = document.createElement('div');
    form.className = 'extractor-form';

    const shotSel = document.createElement('select');
    shotSel.className = 'ctrl-select';
    shotSel.setAttribute('aria-label', 'Still shot type');
    shotSel.appendChild(buildShotOptions(s.exShot, '— Select shot —'));
    shotSel.addEventListener('change', () => { s.exShot = shotSel.value; });

    const angSel = document.createElement('select');
    angSel.className = 'ctrl-select';
    angSel.setAttribute('aria-label', 'Still camera angle');
    angSel.appendChild(buildAngleOptions(s.exAngle, '— Select angle —'));
    angSel.addEventListener('change', () => { s.exAngle = angSel.value; });

    const phSel = document.createElement('select');
    phSel.className = 'ctrl-select';
    phSel.setAttribute('aria-label', 'Still checkpoint phase');
    for (const key of PHASE_ORDER) {
      const o = document.createElement('option');
      o.value = key;
      o.textContent = PHASE_LABELS[key] || key;
      if (s.exPhase === key) o.selected = true;
      phSel.appendChild(o);
    }
    phSel.addEventListener('change', () => { s.exPhase = phSel.value; });

    const handSel = document.createElement('select');
    handSel.className = 'ctrl-select';
    handSel.setAttribute('aria-label', 'Handedness');
    for (const [k, v] of [['rhb', 'RHB'], ['lhb', 'LHB']]) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = v;
      if (s.exHand === k) o.selected = true;
      handSel.appendChild(o);
    }
    handSel.addEventListener('change', () => { s.exHand = handSel.value; });

    const srcIn = document.createElement('input');
    srcIn.type = 'text';
    srcIn.className = 'ctrl-input';
    srcIn.placeholder = 'Source note (optional)';
    srcIn.value = s.exSource;
    srcIn.addEventListener('input', () => { s.exSource = srcIn.value; });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = 'Save Still';
    saveBtn.disabled = !s.frames.length;
    saveBtn.addEventListener('click', saveExtractedStill);

    form.append(shotSel, angSel, phSel, handSel, srcIn, saveBtn);
    box.appendChild(form);
    return box;
  }

  function renderClipsTab(parent) {
    const ext = renderExtractor();
    if (ext) parent.appendChild(ext);

    const filtered = s.modelClips.filter((c) => {
      if (s.filterShot === 'untagged' && c.idealShotKey) return false;
      if (s.filterShot !== 'all' && s.filterShot !== 'untagged' && c.idealShotKey !== s.filterShot) return false;
      if (s.filterAngle === 'untagged' && c.idealAngleKey) return false;
      if (s.filterAngle !== 'all' && s.filterAngle !== 'untagged' && c.idealAngleKey !== s.filterAngle) return false;
      return true;
    });

    if (!filtered.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = s.modelClips.length
        ? 'No Model / Reference clips match these filters.'
        : 'No Model / Reference clips saved yet. Capture clips in v1 with Save Target set to Ideal Library.';
      parent.appendChild(emp);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'ideal-grid';

    for (const clip of filtered) {
      const card = document.createElement('div');
      card.className = 'ideal-card';
      const autoLabel = getIdealClipAutoLabel(clip, s.modelClips);
      const savedForClip = s.userStills.filter((x) => x.sourceClipId === clip.id);
      const phasesShort = savedForClip.length
        ? [...new Set(savedForClip.map((x) => PHASE_SHORT_LABELS[x.phase] || x.phase))].join(' · ')
        : '';

      const media = document.createElement('div');
      media.className = 'ideal-media';
      media.title = 'Click to play clip & extract stills';
      media.addEventListener('click', () => openExtractor(clip.id));
      if (clip.thumbnail) {
        const img = document.createElement('img');
        img.src = clip.thumbnail;
        img.alt = autoLabel;
        img.loading = 'lazy';
        media.appendChild(img);
      } else {
        media.textContent = 'No thumbnail';
      }
      if (savedForClip.length) {
        const badge = document.createElement('span');
        badge.className = 'ideal-still-badge';
        badge.textContent = `${savedForClip.length} still${savedForClip.length === 1 ? '' : 's'}: ${phasesShort}`;
        media.appendChild(badge);
      }

      const body = document.createElement('div');
      body.className = 'ideal-card-body';

      const title = document.createElement('div');
      title.className = `ideal-card-title${(clip.idealShotKey || clip.idealAngleKey) ? '' : ' untagged'}`;
      title.textContent = autoLabel;

      const canManage = Boolean(s.audience?.canManageModels);
      const tagGrid = document.createElement('div');
      tagGrid.className = 'ideal-tag-grid';

      if (canManage) {
        const shotSel = document.createElement('select');
        shotSel.className = 'mini-select';
        shotSel.setAttribute('aria-label', 'Tag shot');
        shotSel.appendChild(buildShotOptions(clip.idealShotKey, '— Shot —'));

        const angSel = document.createElement('select');
        angSel.className = 'mini-select';
        angSel.setAttribute('aria-label', 'Tag angle');
        angSel.appendChild(buildAngleOptions(clip.idealAngleKey, '— Angle —'));

        const persistTags = async () => {
          const nextShot = shotSel.value || '';
          const nextAng = angSel.value || '';
          clip.idealShotKey = nextShot;
          clip.idealAngleKey = nextAng;
          const computedLabel = getIdealClipAutoLabel(clip, s.modelClips);
          try {
            const nextReport = await updateModelClipTags(clip.id, clip.report, {
              idealShotKey: nextShot,
              idealAngleKey: nextAng,
              autoLabel: computedLabel
            });
            clip.report = nextReport;
            onModelClipsMutated?.(s.modelClips);
            render();
            onToast?.(`Tagged as ${computedLabel}`);
          } catch (err) {
            onToast?.(`Failed to save tags: ${err.message}`);
          }
        };
        shotSel.addEventListener('change', persistTags);
        angSel.addEventListener('change', persistTags);
        tagGrid.append(shotSel, angSel);
      } else {
        const shotPill = document.createElement('span');
        shotPill.className = 'pill';
        shotPill.textContent = SHOT_LABELS[clip.idealShotKey] || 'Untagged shot';
        const angPill = document.createElement('span');
        angPill.className = 'pill';
        angPill.textContent = ANGLE_LABELS[clip.idealAngleKey] || 'Any angle';
        tagGrid.append(shotPill, angPill);
      }

      const actions = document.createElement('div');
      actions.className = 'btn-group';
      const exBtn = document.createElement('button');
      exBtn.type = 'button';
      exBtn.className = 'btn btn-primary';
      exBtn.style.flex = '1';
      exBtn.textContent = 'Play / Extract';
      exBtn.addEventListener('click', () => openExtractor(clip.id));

      const spBtn = document.createElement('button');
      spBtn.type = 'button';
      spBtn.className = 'btn';
      spBtn.textContent = 'Split View';
      spBtn.addEventListener('click', () => onCompareInSplit?.(clip.id));

      actions.append(exBtn, spBtn);

      if (canManage) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn';
        rmBtn.style.color = '#fca5a5';
        rmBtn.textContent = 'Remove';
        rmBtn.addEventListener('click', async () => {
          rmBtn.disabled = true;
          try {
            await removeModelClipFromLibrary(clip.id, clip.report);
            if (s.activeClipId === clip.id) { stopExtractorPlay(); s.activeClipId = ''; }
            s.modelClips = s.modelClips.filter((x) => x.id !== clip.id);
            onModelClipsMutated?.(s.modelClips);
            render();
            onToast?.('Removed clip from Ideal Library (synced to Supabase)');
          } catch (err) {
            rmBtn.disabled = false;
            onToast?.(`Remove failed: ${err.message}`);
          }
        });
        actions.appendChild(rmBtn);
      }
      body.append(title, tagGrid, actions);
      card.append(media, body);
      grid.appendChild(card);
    }

    parent.appendChild(grid);
  }

  function renderStillsTab(parent) {
    const hidden = getHiddenBuiltins();
    const visibleBuiltins = BUILTIN_IDEAL_STILLS.filter((b) => !hidden.has(b.id));
    const combined = [
      ...s.userStills.map((u) => ({ ...u, builtin: false })),
      ...visibleBuiltins
    ].filter((st) => {
      if (s.filterShot !== 'all' && s.filterShot !== 'untagged' && st.shot !== s.filterShot) return false;
      if (s.filterAngle !== 'all' && s.filterAngle !== 'untagged' && st.angle !== s.filterAngle) return false;
      return true;
    });

    if (hidden.size > 0) {
      const restoreRow = document.createElement('div');
      restoreRow.style.cssText = 'display:flex; align-items:center; justify-content:flex-end;';
      const rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.className = 'btn';
      rBtn.textContent = `Restore Starters (${hidden.size})`;
      rBtn.addEventListener('click', () => {
        restoreHiddenBuiltins();
        render();
        onToast?.('Restored starter reference stills');
      });
      restoreRow.appendChild(rBtn);
      parent.appendChild(restoreRow);
    }

    if (!combined.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No tagged stills match these filters.';
      parent.appendChild(emp);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'ideal-grid';

    for (const st of combined) {
      const card = document.createElement('div');
      card.className = 'ideal-card';
      const media = document.createElement('div');
      media.className = 'ideal-media';
      const img = document.createElement('img');
      img.src = st.builtin ? st.url : st.dataUrl;
      img.alt = `${SHOT_LABELS[st.shot] || st.shot} ${PHASE_SHORT_LABELS[st.phase] || st.phase}`;
      img.loading = 'lazy';
      media.appendChild(img);

      const phBadge = document.createElement('span');
      phBadge.className = 'ideal-phase-badge';
      phBadge.textContent = PHASE_SHORT_LABELS[st.phase] || st.phase;
      media.appendChild(phBadge);

      const body = document.createElement('div');
      body.className = 'ideal-card-body';
      const title = document.createElement('div');
      title.className = 'ideal-card-title';
      title.textContent = SHOT_LABELS[st.shot] || st.shot;
      const sub = document.createElement('div');
      sub.className = 'kpi-sub';
      sub.textContent = [ANGLE_LABELS[st.angle] || st.angle, st.hand?.toUpperCase(), st.source].filter(Boolean).join(' · ');

      const act = document.createElement('div');
      act.className = 'btn-group';
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn';
      rmBtn.style.color = '#fca5a5';
      rmBtn.textContent = st.builtin ? 'Hide' : 'Delete';
      rmBtn.addEventListener('click', async () => {
        if (st.builtin) {
          hideBuiltinStill(st.id);
          render();
          onToast?.('Starter still hidden (use Restore Starters to bring it back)');
        } else {
          await deleteIdealStill(st.id);
          s.userStills = s.userStills.filter((x) => x.id !== st.id);
          render();
          onToast?.('Deleted saved still');
        }
      });
      act.appendChild(rmBtn);
      body.append(title, sub, act);
      card.append(media, body);
      grid.appendChild(card);
    }

    parent.appendChild(grid);
  }

  function render() {
    container.innerHTML = '';
    const root = document.createElement('section');
    root.className = 'ideal-shell';

    const hidden = getHiddenBuiltins();
    const totalVisibleStills = s.userStills.length + BUILTIN_IDEAL_STILLS.filter((b) => !hidden.has(b.id)).length;

    const toolbar = document.createElement('div');
    toolbar.className = 'ideal-toolbar';

    const tabs = document.createElement('div');
    tabs.className = 'segmented';
    tabs.setAttribute('role', 'tablist');
    for (const [val, lbl] of [
      ['clips', `Cut Model Clips (${s.modelClips.length})`],
      ['stills', `Tagged Stills (${totalVisibleStills})`]
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'tab';
      b.setAttribute('aria-selected', String(s.subTab === val));
      b.className = `seg-btn${s.subTab === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        stopExtractorPlay();
        s.subTab = val;
        render();
      });
      tabs.appendChild(b);
    }

    const filters = document.createElement('div');
    filters.className = 'btn-group';
    const fShot = document.createElement('select');
    fShot.className = 'ctrl-select';
    fShot.setAttribute('aria-label', 'Filter ideal library by shot');
    const allS = document.createElement('option');
    allS.value = 'all'; allS.textContent = 'All Shots';
    fShot.appendChild(allS);
    if (s.subTab === 'clips') {
      const u = document.createElement('option');
      u.value = 'untagged'; u.textContent = 'Untagged';
      if (s.filterShot === 'untagged') u.selected = true;
      fShot.appendChild(u);
    }
    for (const [k, v] of Object.entries(SHOT_LABELS)) {
      const o = document.createElement('option');
      o.value = k; o.textContent = v;
      if (s.filterShot === k) o.selected = true;
      fShot.appendChild(o);
    }
    fShot.addEventListener('change', () => { s.filterShot = fShot.value; render(); });

    const fAng = document.createElement('select');
    fAng.className = 'ctrl-select';
    fAng.setAttribute('aria-label', 'Filter ideal library by angle');
    const allA = document.createElement('option');
    allA.value = 'all'; allA.textContent = 'All Angles';
    fAng.appendChild(allA);
    if (s.subTab === 'clips') {
      const u = document.createElement('option');
      u.value = 'untagged'; u.textContent = 'Untagged';
      if (s.filterAngle === 'untagged') u.selected = true;
      fAng.appendChild(u);
    }
    for (const [k, v] of Object.entries(ANGLE_LABELS)) {
      const o = document.createElement('option');
      o.value = k; o.textContent = v;
      if (s.filterAngle === k) o.selected = true;
      fAng.appendChild(o);
    }
    fAng.addEventListener('change', () => { s.filterAngle = fAng.value; render(); });

    filters.append(fShot, fAng);
    toolbar.append(tabs, filters);
    root.appendChild(toolbar);

    if (s.subTab === 'clips') renderClipsTab(root);
    else renderStillsTab(root);

    container.appendChild(root);
    if (s.activeClipId && s.activeImg) drawExtractorCanvas();
  }

  async function setModelClips(clips, audience) {
    s.modelClips = Array.isArray(clips) ? clips : [];
    if (audience) s.audience = audience;
    if (!s.userStills.length && !s.loadingStills) {
      s.loadingStills = true;
      s.userStills = await getAllIdealStills();
      s.loadingStills = false;
    }
    render();
  }

  return { setModelClips, pause: stopExtractorPlay };
}
