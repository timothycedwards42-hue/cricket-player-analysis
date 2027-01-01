import { getLocalItem, setLocalItem } from '../config.js';
import { createStoredClip } from '../data/supabaseClient.js';
import {
  fmtMinSec,
  fmtMinSecShort,
  inferDateFromFile,
  extractRecordedDateFromVideoFile,
  getLocalTodayDateKey,
  checkYtBridgeHealth,
  listSavedYtFiles,
  fetchSavedYtFile,
  downloadYouTubeViaBridge,
  captureFrameThumb,
  extractFramesFromWindow,
  CAPTURE_QUALITY_PRESETS,
  detectAudioSpikesFromFile,
  detectMotionBurstsFromVideo,
  seekVideo
} from '../data/videoCapture.js';

const NEW_PLAYER_SENTINEL = '__new_player__';
const FRAME_STEP = 1 / 30;

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

export function createCaptureView(container, { onClipSaved, onModelClipSaved, onToast } = {}) {
  const notify = (msg) => {
    if (typeof onToast === 'function') onToast(msg);
  };

  let sources = []; // { id, file, url, name, duration, dateKey }
  let activeSourceId = '';
  let trimStart = 0;
  let trimEnd = 0;
  let duration = 0;
  let zoomActive = false;
  let zoomRangeStart = 0;
  let zoomRangeEnd = 0;
  let frameCount = 30;
  let qualityPreset = getLocalItem('capture_quality_preset', 'hd');
  if (!CAPTURE_QUALITY_PRESETS[qualityPreset]) qualityPreset = 'hd';
  let cropMode = false;
  let cropRect = null; // null | { x, y, w, h } normalized [0, 1]
  let previewStopTime = null;
  let previewRaf = 0;
  let busy = false;
  let saveDateUserEdited = false;
  let playerNames = [];
  let defaultProfile = null;
  let contextSelectedPlayer = '';
  let hasInitializedDefaults = false;
  const savedSegmentsBySource = new Map(); // sourceId -> Array<{ start, end }>
  const PHASE_DEFS_BY_ROLE = {
    bowling: [
      { key: 'BFC', label: 'BFC', title: 'Tag Back-Foot Contact at current time' },
      { key: 'FFC', label: 'FFC', title: 'Tag Front-Foot Contact at current time' },
      { key: 'Release', label: 'Release', title: 'Tag Ball Release at current time' },
      { key: 'Follow-Through', label: 'Follow-Through', title: 'Tag Follow-Through at current time' }
    ],
    batting: [
      { key: 'Stance', label: 'Stance', title: 'Tag Stance at current time' },
      { key: 'Trigger', label: 'Trigger', title: 'Tag Trigger Movement at current time' },
      { key: 'Stride', label: 'Stride', title: 'Tag Stride / Downswing at current time' },
      { key: 'Impact', label: 'Impact', title: 'Tag Ball Impact at current time' },
      { key: 'Follow-Through', label: 'Follow-Through', title: 'Tag Follow-Through at current time' }
    ]
  };
  const taggedPhases = new Map(); // phaseKey -> absolute video seconds

  const autoFind = {
    scanning: false,
    cancelled: false,
    mode: 'audio',
    sens: 'med',
    minGapSec: 4,
    beforeSec: 1.0,
    afterSec: 1.0,
    minConf: 0,
    totalScanned: 0,
    sourceId: '',
    candidates: [], // { id, seqNum, peakTime, start, end, score, confPct, mode, thumb, checked }
    editingId: ''
  };

  // Root layout
  const root = el('div', 'capture-shell');
  container.appendChild(root);

  // --- 1. IMPORT & YOUTUBE BRIDGE PANEL ---
  const importPanel = el('section', 'panel');
  const importHead = el('div', 'toolbar-row');
  importHead.append(el('span', 'section-label', '1. Import Video'));
  const clearSourcesBtn = el('button', 'btn', 'Clear Videos');
  clearSourcesBtn.type = 'button';
  clearSourcesBtn.style.display = 'none';
  importHead.appendChild(clearSourcesBtn);

  const dropzone = el('div', 'capture-dropzone');
  dropzone.tabIndex = 0;
  dropzone.setAttribute('role', 'button');
  dropzone.setAttribute('aria-label', 'Upload or drop video files');
  const dropTitle = el('strong', '', 'Drop video file(s) here or click to browse');
  const dropSub = el('span', 'kpi-sub', 'MP4, MOV, or WebM. Processed locally in your browser.');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'video/*';
  fileInput.multiple = true;
  fileInput.style.display = 'none';
  dropzone.append(dropTitle, dropSub, fileInput);

  const sourcePills = el('div', 'pill-row');
  sourcePills.style.display = 'none';

  // YouTube Bridge drawer
  const ytDrawer = el('details', 'lab-drawer');
  const ytSummary = el('summary');
  const ytSummaryLeft = el('span', '', 'YouTube Bridge (Local Mac Helper)');
  const ytBadge = el('span', 'pill', 'Offline');
  ytSummary.append(ytSummaryLeft, ytBadge);
  ytDrawer.appendChild(ytSummary);

  const ytBody = el('div', 'capture-yt-body');
  const ytStatusText = el(
    'div',
    'kpi-sub',
    'Start start_yt_bridge.command on your Mac to download YouTube clips or load saved YT videos.'
  );

  const ytRow1 = el('div', 'lab-grid');
  const ytUrlIn = el('input', 'ctrl-input capture-yt-url');
  ytUrlIn.type = 'url';
  ytUrlIn.placeholder = 'https://www.youtube.com/watch?v=...';
  const ytRangesIn = el('input', 'ctrl-input');
  ytRangesIn.type = 'text';
  ytRangesIn.placeholder = 'Ranges e.g. 0:12-0:20, 1:05-1:12';
  ytRangesIn.style.width = '200px';
  const ytQualitySel = el('select', 'ctrl-select');
  for (const [val, label] of [['720', '720p'], ['1080', '1080p'], ['best', 'Best']]) {
    const o = el('option', '', label);
    o.value = val;
    ytQualitySel.appendChild(o);
  }
  const savedQ = getLocalItem('yt_quality', '1080');
  if (['720', '1080', 'best'].includes(savedQ)) ytQualitySel.value = savedQ;
  ytQualitySel.addEventListener('change', () => setLocalItem('yt_quality', ytQualitySel.value));

  const ytNameIn = el('input', 'ctrl-input');
  ytNameIn.type = 'text';
  ytNameIn.placeholder = 'Optional filename';
  ytNameIn.style.width = '150px';

  const ytDownloadBtn = el('button', 'btn btn-primary', 'Download');
  ytDownloadBtn.type = 'button';
  const ytCheckBtn = el('button', 'btn', 'Check Bridge');
  ytCheckBtn.type = 'button';
  ytRow1.append(ytUrlIn, ytRangesIn, ytQualitySel, ytNameIn, ytDownloadBtn, ytCheckBtn);

  const ytRow2 = el('div', 'lab-grid');
  const ytSavedSel = el('select', 'ctrl-select');
  ytSavedSel.style.minWidth = '240px';
  const ytSavedPh = el('option', '', 'Saved YT Clips (expand or click Refresh)');
  ytSavedPh.value = '';
  ytSavedSel.appendChild(ytSavedPh);
  const ytRefreshSavedBtn = el('button', 'btn', 'Refresh');
  ytRefreshSavedBtn.type = 'button';
  const ytLoadSavedBtn = el('button', 'btn', 'Load Clip');
  ytLoadSavedBtn.type = 'button';
  ytRow2.append(el('span', 'kpi-sub', 'Saved YT Clips:'), ytSavedSel, ytRefreshSavedBtn, ytLoadSavedBtn);

  ytBody.append(ytRow1, ytRow2, ytStatusText);
  ytDrawer.appendChild(ytBody);

  importPanel.append(importHead, dropzone, sourcePills, ytDrawer);
  root.appendChild(importPanel);

  // --- 2. VIDEO CUTTER PANEL ---
  const cutterPanel = el('section', 'panel');
  const cutterHead = el('div', 'toolbar-row');
  cutterHead.append(el('span', 'section-label', '2. Trim & Cut Window'));
  const cutterMeta = el('span', 'split-sync-badge', 'No video loaded');
  cutterHead.appendChild(cutterMeta);

  const afBanner = el('div', 'autofind-banner');
  afBanner.style.display = 'none';
  const afBannerText = el('span', '');
  afBanner.appendChild(afBannerText);

  const afBannerBtns = el('div', 'btn-group');
  afBannerBtns.style.display = 'none';
  const afPrevBtn = el('button', 'btn', '← Prev');
  afPrevBtn.type = 'button';
  const afNextBtn = el('button', 'btn btn-primary', 'Next →');
  afNextBtn.type = 'button';
  const afDiscardBtn = el('button', 'btn btn-danger-soft', 'Delete / Skip');
  afDiscardBtn.type = 'button';
  afBannerBtns.append(afPrevBtn, afNextBtn, afDiscardBtn);

  const stage = el('div', 'capture-stage');
  const videoBox = el('div', 'capture-video-box');
  const videoEl = document.createElement('video');
  videoEl.className = 'capture-video';
  videoEl.playsInline = true;
  videoEl.preload = 'auto';
  videoEl.muted = false;
  videoEl.style.display = 'none';
  const cropOverlay = el('div', 'capture-crop-overlay');
  const cropBoxEl = el('div', 'capture-crop-box');
  cropBoxEl.style.display = 'none';
  const cropBadgeEl = el('span', 'capture-crop-badge', '');
  cropBoxEl.appendChild(cropBadgeEl);
  cropOverlay.appendChild(cropBoxEl);
  videoBox.append(videoEl, cropOverlay);

  const stageTimeHud = el('div', 'capture-time-hud');
  stageTimeHud.style.display = 'none';
  const stageTimeMain = el('span', 'capture-time-hud-main', '0:00.00');
  const stageTimeDur = el('span', 'capture-time-hud-dur', '/ 0:00.00');
  const stageTimeClip = el('span', 'capture-time-hud-clip', '');
  stageTimeHud.append(stageTimeMain, stageTimeDur, stageTimeClip);
  const stageEmpty = el('div', 'stage-empty', 'Load a video file or pull one from the YouTube Bridge above to start trimming.');
  stage.append(videoBox, stageTimeHud, stageEmpty);

  // Full-video timeline overview (saved portions + Auto-Find clips + zoom viewport)
  const overviewWrap = el('div', 'timeline-overview-wrap');
  const overviewHead = el('div', 'timeline-overview-head');
  overviewHead.appendChild(el('span', 'section-label', 'Full Video Timeline'));
  const overviewLegend = el('div', 'timeline-legend');
  const savedLegendItem = el('span', 'legend-item');
  const savedLegendDot = el('span', 'legend-dot saved');
  const savedLegendText = el('span', '', 'Saved (0)');
  savedLegendItem.append(savedLegendDot, savedLegendText);
  const afLegendItem = el('span', 'legend-item');
  const afLegendDot = el('span', 'legend-dot af');
  const afLegendText = el('span', '', 'Auto-Find (0)');
  afLegendItem.append(afLegendDot, afLegendText);
  overviewLegend.append(savedLegendItem, afLegendItem);
  overviewHead.appendChild(overviewLegend);

  const overviewBar = el('div', 'timeline-overview-bar');
  overviewBar.title = 'Click anywhere to jump; click amber markers to edit Auto-Find clips';
  const overviewSavedLayer = el('div', 'overview-saved-layer');
  const overviewAfLayer = el('div', 'overview-af-layer');
  const overviewZoomBox = el('div', 'overview-zoom-box');
  overviewZoomBox.style.display = 'none';
  const overviewPlayhead = el('div', 'overview-playhead');
  overviewPlayhead.style.display = 'none';
  overviewBar.append(overviewSavedLayer, overviewAfLayer, overviewZoomBox, overviewPlayhead);
  overviewWrap.append(overviewHead, overviewBar);

  // Scrubber with trim highlight
  const scrubWrap = el('div', 'trim-track-wrap');
  const scrubTrackBg = el('div', 'trim-track-bg');
  const trimHighlight = el('div', 'trim-highlight');
  scrubTrackBg.appendChild(trimHighlight);
  const scrubber = document.createElement('input');
  scrubber.type = 'range';
  scrubber.className = 'scrubber-range trim-scrubber';
  scrubber.min = '0';
  scrubber.max = '100';
  scrubber.step = '0.01';
  scrubber.value = '0';
  scrubber.disabled = true;
  scrubWrap.append(scrubTrackBg, scrubber);

  // Interactive movable Start / End trim markers bar
  const trimHandlesBar = el('div', 'trim-handles-bar disabled');
  const trimSavedLayer = el('div', 'trim-saved-layer');
  const trimRangeFill = el('div', 'trim-range-fill');
  trimRangeFill.title = 'Drag to slide clip window';
  const trimPhasePinsLayer = el('div', 'trim-phase-pins-layer');
  const trimPlayheadLine = el('div', 'trim-playhead-line');
  const startHandle = el('button', 'trim-handle start', '[');
  startHandle.type = 'button';
  startHandle.setAttribute('aria-label', 'Drag to adjust clip start');
  const endHandle = el('button', 'trim-handle end', ']');
  endHandle.type = 'button';
  endHandle.setAttribute('aria-label', 'Drag to adjust clip end');
  trimHandlesBar.append(trimSavedLayer, trimRangeFill, trimPhasePinsLayer, trimPlayheadLine, startHandle, endHandle);

  const trimBoundsRow = el('div', 'trim-bounds-row');
  const trimBoundLeft = el('span', '', '');
  const trimBoundRight = el('span', '', '');
  trimBoundsRow.append(trimBoundLeft, trimBoundRight);

  // Transport controls
  const transportRow = el('div', 'toolbar-row');
  const transportLeft = el('div', 'btn-group');
  const playBtn = el('button', 'btn btn-primary', 'Play');
  playBtn.type = 'button';
  playBtn.disabled = true;

  const skipDefs = [
    [-5, '-5s', 'Back 5 seconds'],
    [-1, '-1s', 'Back 1 second'],
    [-0.5, '-0.5s', 'Back 0.5 seconds'],
    [-FRAME_STEP, '←', 'Back 1 frame'],
    [FRAME_STEP, '→', 'Forward 1 frame'],
    [0.5, '+0.5s', 'Forward 0.5 seconds'],
    [1, '+1s', 'Forward 1 second'],
    [5, '+5s', 'Forward 5 seconds']
  ];
  const skipBtns = skipDefs.map(([delta, label, title]) => {
    const b = el('button', 'btn', label);
    b.type = 'button';
    b.title = title;
    b.disabled = true;
    b.addEventListener('click', () => nudgeTime(delta));
    return b;
  });

  const speedSel = el('select', 'ctrl-select');
  speedSel.setAttribute('aria-label', 'Playback speed');
  for (const [val, label] of [['0.25', '0.25x'], ['0.5', '0.5x'], ['1', '1x']]) {
    const o = el('option', '', label);
    o.value = val;
    if (val === '1') o.selected = true;
    speedSel.appendChild(o);
  }
  speedSel.addEventListener('change', () => {
    videoEl.playbackRate = Number(speedSel.value) || 1;
  });

  transportLeft.append(playBtn, ...skipBtns, speedSel);
  const transportTimeReadout = el('div', 'capture-time-readout', '0:00.00 / 0:00.00');
  transportTimeReadout.style.display = 'none';

  // Dedicated colour-matched Start / End marker row with independent shift buttons
  const markersRow = el('div', 'trim-markers-row');
  const startGroup = el('div', 'trim-marker-group start');
  const setStartBtn = el('button', 'btn btn-start-marker', '[ Start');
  setStartBtn.type = 'button';
  setStartBtn.title = 'Set Clip Start here (pulls End to +2.0s)';
  setStartBtn.disabled = true;
  const startShiftBtns = [];
  function makeShiftBtn(label, title, onClick) {
    const b = el('button', 'btn trim-shift-btn', label);
    b.type = 'button';
    b.title = title;
    b.disabled = true;
    b.addEventListener('click', onClick);
    return b;
  }
  const startSubHalf = makeShiftBtn('-0.5s', 'Shift Start back 0.5s (End follows +2.0s)', () => shiftStartBy(-0.5));
  const startSubTenth = makeShiftBtn('-0.1s', 'Shift Start back 0.1s (End follows +2.0s)', () => shiftStartBy(-0.1));
  const startAddTenth = makeShiftBtn('+0.1s', 'Shift Start forward 0.1s (End follows +2.0s)', () => shiftStartBy(0.1));
  const startAddHalf = makeShiftBtn('+0.5s', 'Shift Start forward 0.5s (End follows +2.0s)', () => shiftStartBy(0.5));
  startShiftBtns.push(startSubHalf, startSubTenth, startAddTenth, startAddHalf);
  startGroup.append(startSubHalf, startSubTenth, setStartBtn, startAddTenth, startAddHalf);

  const endGroup = el('div', 'trim-marker-group end');
  const setEndBtn = el('button', 'btn btn-end-marker', 'End ]');
  setEndBtn.type = 'button';
  setEndBtn.title = 'Set Clip End here (independent of Start)';
  setEndBtn.disabled = true;
  const endShiftBtns = [];
  const endSubHalf = makeShiftBtn('-0.5s', 'Shift End back 0.5s', () => shiftEndBy(-0.5));
  const endSubTenth = makeShiftBtn('-0.1s', 'Shift End back 0.1s', () => shiftEndBy(-0.1));
  const endAddTenth = makeShiftBtn('+0.1s', 'Shift End forward 0.1s', () => shiftEndBy(0.1));
  const endAddHalf = makeShiftBtn('+0.5s', 'Shift End forward 0.5s', () => shiftEndBy(0.5));
  endShiftBtns.push(endSubHalf, endSubTenth, endAddTenth, endAddHalf);
  endGroup.append(endSubHalf, endSubTenth, setEndBtn, endAddTenth, endAddHalf);

  const trimRight = el('div', 'btn-group');
  const previewTrimBtn = el('button', 'btn', 'Preview Trim');
  previewTrimBtn.type = 'button';
  previewTrimBtn.disabled = true;
  const resetTrimBtn = el('button', 'btn', 'Reset Trim');
  resetTrimBtn.type = 'button';
  resetTrimBtn.disabled = true;
  const frameCountSel = el('select', 'ctrl-select');
  frameCountSel.setAttribute('aria-label', 'Extracted frame count');
  for (const [val, label] of [['24', '24f'], ['30', '30f'], ['40', '40f'], ['50', '50f']]) {
    const o = el('option', '', label);
    o.value = val;
    if (val === '30') o.selected = true;
    frameCountSel.appendChild(o);
  }
  frameCountSel.addEventListener('change', () => {
    frameCount = Number(frameCountSel.value) || 30;
  });

  const qualitySel = el('select', 'ctrl-select');
  qualitySel.setAttribute('aria-label', 'Capture image quality');
  qualitySel.title = 'Extracted frame resolution & WebP quality (HD 1280p recommended for crisp zooming)';
  for (const [k, cfg] of Object.entries(CAPTURE_QUALITY_PRESETS)) {
    const o = el('option', '', cfg.label);
    o.value = k;
    if (k === qualityPreset) o.selected = true;
    qualitySel.appendChild(o);
  }
  qualitySel.addEventListener('change', () => {
    qualityPreset = CAPTURE_QUALITY_PRESETS[qualitySel.value] ? qualitySel.value : 'hd';
    setLocalItem('capture_quality_preset', qualityPreset);
  });

  const cropBtn = el('button', 'btn', 'Crop');
  cropBtn.type = 'button';
  cropBtn.title = 'Drag a box around the player before extracting so full HD resolution focuses on the player';
  cropBtn.disabled = true;

  const clearCropBtn = el('button', 'btn btn-danger-soft', '×');
  clearCropBtn.type = 'button';
  clearCropBtn.title = 'Reset crop to full frame';
  clearCropBtn.setAttribute('aria-label', 'Reset crop to full frame');
  clearCropBtn.style.display = 'none';

  function renderCropOverlay() {
    cropOverlay.classList.toggle('active', cropMode);
    if (cropRect && cropRect.w >= 0.05 && cropRect.h >= 0.05) {
      cropBoxEl.style.display = '';
      cropBoxEl.style.left = `${(cropRect.x * 100).toFixed(2)}%`;
      cropBoxEl.style.top = `${(cropRect.y * 100).toFixed(2)}%`;
      cropBoxEl.style.width = `${(cropRect.w * 100).toFixed(2)}%`;
      cropBoxEl.style.height = `${(cropRect.h * 100).toFixed(2)}%`;
      const vw = videoEl.videoWidth || 0;
      const vh = videoEl.videoHeight || 0;
      cropBadgeEl.textContent = (vw && vh)
        ? `Crop ${Math.round(cropRect.w * vw)}×${Math.round(cropRect.h * vh)}`
        : `Crop ${Math.round(cropRect.w * 100)}%×${Math.round(cropRect.h * 100)}%`;
      cropBtn.textContent = cropMode ? 'Done Crop' : 'Cropped';
      cropBtn.classList.toggle('btn-primary', true);
      clearCropBtn.style.display = '';
    } else {
      cropBoxEl.style.display = 'none';
      cropBtn.textContent = cropMode ? 'Drag Player...' : 'Crop';
      cropBtn.classList.toggle('btn-primary', cropMode);
      clearCropBtn.style.display = 'none';
    }
  }

  let cropDrag = null;
  cropOverlay.addEventListener('pointerdown', (ev) => {
    if (!cropMode || !videoEl.videoWidth) return;
    const rect = cropOverlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    ev.preventDefault();
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    cropDrag = { pointerId: ev.pointerId, startX: x, startY: y };
    cropRect = { x, y, w: 0, h: 0 };
    try { cropOverlay.setPointerCapture(ev.pointerId); } catch {}
    renderCropOverlay();
  });
  cropOverlay.addEventListener('pointermove', (ev) => {
    if (!cropDrag || cropDrag.pointerId !== ev.pointerId) return;
    const rect = cropOverlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const curX = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const curY = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const x = Math.min(cropDrag.startX, curX);
    const y = Math.min(cropDrag.startY, curY);
    const w = Math.abs(curX - cropDrag.startX);
    const h = Math.abs(curY - cropDrag.startY);
    cropRect = { x, y, w, h };
    renderCropOverlay();
  });
  const finishCropDrag = (ev) => {
    if (!cropDrag || cropDrag.pointerId !== ev.pointerId) return;
    cropDrag = null;
    if (!cropRect || cropRect.w < 0.08 || cropRect.h < 0.08) {
      cropRect = null;
    } else {
      cropMode = false;
      notify('Crop set — extracted frames will zoom to this area at full quality');
    }
    renderCropOverlay();
  };
  cropOverlay.addEventListener('pointerup', finishCropDrag);
  cropOverlay.addEventListener('pointercancel', finishCropDrag);

  cropBtn.addEventListener('click', () => {
    cropMode = !cropMode;
    renderCropOverlay();
    if (cropMode) {
      pauseVideo();
      notify('Drag a box around the player on the video');
    }
  });
  clearCropBtn.addEventListener('click', () => {
    cropRect = null;
    cropMode = false;
    renderCropOverlay();
    notify('Crop cleared (full frame)');
  });

  trimRight.append(previewTrimBtn, resetTrimBtn, frameCountSel, qualitySel, cropBtn, clearCropBtn);
  markersRow.append(startGroup, endGroup, trimRight);
  transportRow.append(transportLeft, transportTimeReadout);

  // Key Phase quick-tag bar (BFC / FFC / Release for bowling; Stance / Trigger / Stride / Impact for batting)
  const phaseMarkersRow = el('div', 'capture-phases-row');
  const phaseRowLabel = el('span', 'section-label', 'Key Phases');
  const phaseBtnsWrap = el('div', 'btn-group capture-phases-btns');
  const clearPhasesBtn = el('button', 'btn trim-shift-btn', 'Clear');
  clearPhasesBtn.type = 'button';
  clearPhasesBtn.title = 'Clear tagged phase markers';
  clearPhasesBtn.style.display = 'none';
  clearPhasesBtn.addEventListener('click', () => {
    taggedPhases.clear();
    renderPhaseTagBar();
    updateTrimUi();
  });
  phaseMarkersRow.append(phaseRowLabel, phaseBtnsWrap, clearPhasesBtn);

  // Save form
  const saveDivider = el('div', 'capture-save-grid');
  const playerField = el('label', 'ai-field');
  playerField.appendChild(el('span', 'section-label', 'Player'));
  const playerSel = el('select', 'ctrl-select');
  playerSel.autocomplete = 'off';
  const newPlayerInput = el('input', 'ctrl-input');
  newPlayerInput.type = 'text';
  newPlayerInput.placeholder = 'Enter new player name';
  newPlayerInput.style.display = 'none';
  playerField.append(playerSel, newPlayerInput);

  const roleField = el('label', 'ai-field');
  roleField.appendChild(el('span', 'section-label', 'Discipline'));
  const roleSel = el('select', 'ctrl-select');
  for (const [v, l] of [['batting', 'Batting'], ['bowling', 'Bowling']]) {
    const o = el('option', '', l);
    o.value = v;
    roleSel.appendChild(o);
  }
  roleSel.addEventListener('change', () => {
    const allowed = new Set((PHASE_DEFS_BY_ROLE[roleSel.value] || []).map((d) => d.key));
    for (const k of Array.from(taggedPhases.keys())) {
      if (!allowed.has(k)) taggedPhases.delete(k);
    }
    renderPhaseTagBar();
    updateTrimUi();
  });
  roleField.appendChild(roleSel);

  const dateField = el('label', 'ai-field');
  const dateLabelEl = el('span', 'section-label', 'Recorded Date');
  dateField.appendChild(dateLabelEl);
  const dateIn = el('input', 'ctrl-input');
  dateIn.type = 'date';
  dateIn.value = getLocalTodayDateKey();
  dateIn.addEventListener('input', () => {
    saveDateUserEdited = true;
    dateLabelEl.textContent = 'Recorded Date (manual)';
  });
  dateField.appendChild(dateIn);

  function syncDateLabelForSource(src) {
    if (saveDateUserEdited) {
      dateLabelEl.textContent = 'Recorded Date (manual)';
      return;
    }
    if (src?.dateSource === 'video') {
      dateLabelEl.textContent = 'Recorded Date (from video)';
    } else if (src?.dateSource === 'filename') {
      dateLabelEl.textContent = 'Recorded Date (from filename)';
    } else {
      dateLabelEl.textContent = 'Recorded Date';
    }
  }

  const tagField = el('label', 'ai-field');
  tagField.appendChild(el('span', 'section-label', 'Tag / Shot (optional)'));
  const tagIn = el('input', 'ctrl-input');
  tagIn.type = 'text';
  tagIn.placeholder = 'e.g. Cover Drive, Pull, Yorkers';
  tagField.appendChild(tagIn);

  const noteField = el('label', 'ai-field capture-note-field');
  noteField.appendChild(el('span', 'section-label', 'Coach Note (optional)'));
  const noteIn = el('input', 'ctrl-input');
  noteIn.type = 'text';
  noteIn.placeholder = 'Quick note attached to clip';
  noteField.appendChild(noteIn);

  saveDivider.append(playerField, roleField, dateField, tagField, noteField);

  const saveActionRow = el('div', 'toolbar-row');
  const saveBtns = el('div', 'btn-group');
  const saveBtn = el('button', 'btn btn-save-primary', 'Save to Storage');
  saveBtn.type = 'button';
  saveBtn.disabled = true;
  const saveAiBtn = el('button', 'btn btn-save-ai', 'Save & Run AI');
  saveAiBtn.type = 'button';
  saveAiBtn.disabled = true;
  const saveModelBtn = el('button', 'btn btn-save-model', 'Save as Model / Reference');
  saveModelBtn.type = 'button';
  saveModelBtn.disabled = true;
  saveBtns.append(saveBtn, saveAiBtn, saveModelBtn);
  const saveStatus = el('span', 'kpi-sub', '');
  saveActionRow.append(saveBtns, afBannerBtns, saveStatus);

  cutterPanel.append(cutterHead, afBanner, stage, overviewWrap, scrubWrap, trimHandlesBar, trimBoundsRow, transportRow, markersRow, phaseMarkersRow, saveDivider, saveActionRow);
  root.appendChild(cutterPanel);

  // --- 3. AUTO-FIND TRIAGE PANEL ---
  const afPanel = el('section', 'panel');
  const afHead = el('div', 'toolbar-row');
  afHead.append(el('span', 'section-label', '3. Auto-Find Deliveries'));
  const afStatus = el('span', 'kpi-sub', 'Load a video to scan for bat-on-ball cracks or motion bursts.');
  afHead.appendChild(afStatus);

  const afControls = el('div', 'lab-grid');
  const afModeSel = el('select', 'ctrl-select');
  for (const [v, l] of [['audio', 'Audio Cracks'], ['motion', 'Visual Motion']]) {
    const o = el('option', '', l);
    o.value = v;
    afModeSel.appendChild(o);
  }
  afModeSel.addEventListener('change', () => { autoFind.mode = afModeSel.value; });

  const afSensSel = el('select', 'ctrl-select');
  for (const [v, l] of [['low', 'Sensitivity: Low'], ['med', 'Sensitivity: Med'], ['high', 'Sensitivity: High']]) {
    const o = el('option', '', l);
    o.value = v;
    if (v === 'med') o.selected = true;
    afSensSel.appendChild(o);
  }
  afSensSel.addEventListener('change', () => { autoFind.sens = afSensSel.value; });

  const padOptions = ['0.5', '1.0', '1.5', '2.0', '2.5', '3.0'];

  const afBeforeField = el('label', 'lab-field');
  afBeforeField.appendChild(el('span', '', 'Before:'));
  const afBeforeSel = el('select', 'ctrl-select');
  afBeforeSel.setAttribute('aria-label', 'Seconds before peak');
  for (const v of padOptions) {
    const o = el('option', '', `${v}s`);
    o.value = v;
    if (v === '1.0') o.selected = true;
    afBeforeSel.appendChild(o);
  }
  afBeforeField.appendChild(afBeforeSel);

  const afAfterField = el('label', 'lab-field');
  afAfterField.appendChild(el('span', '', 'After:'));
  const afAfterSel = el('select', 'ctrl-select');
  afAfterSel.setAttribute('aria-label', 'Seconds after peak');
  for (const v of padOptions) {
    const o = el('option', '', `${v}s`);
    o.value = v;
    if (v === '1.0') o.selected = true;
    afAfterSel.appendChild(o);
  }
  afAfterField.appendChild(afAfterSel);

  function applyAutoFindPadding() {
    if (!autoFind.candidates.length || duration <= 0) return;
    for (const c of autoFind.candidates) {
      c.start = Number(Math.max(0, c.peakTime - autoFind.beforeSec).toFixed(2));
      c.end = Number(Math.min(duration, c.peakTime + autoFind.afterSec).toFixed(2));
    }
    if (autoFind.editingId) {
      const editing = autoFind.candidates.find((c) => c.id === autoFind.editingId);
      if (editing) {
        enterClipZoom(editing.start, editing.end);
        updateTrimUi();
        updateActiveBanner();
      }
    }
    renderAutoFindQueue();
  }

  afBeforeSel.addEventListener('change', () => {
    autoFind.beforeSec = parseFloat(afBeforeSel.value) || 1.0;
    applyAutoFindPadding();
  });
  afAfterSel.addEventListener('change', () => {
    autoFind.afterSec = parseFloat(afAfterSel.value) || 1.0;
    applyAutoFindPadding();
  });

  const afGapSel = el('select', 'ctrl-select');
  for (const [v, l] of [
    ['3', 'Min gap: 3s'],
    ['4', 'Min gap: 4s'],
    ['5', 'Min gap: 5s'],
    ['8', 'Min gap: 8s'],
    ['12', 'Min gap: 12s'],
    ['15', 'Min gap: 15s']
  ]) {
    const o = el('option', '', l);
    o.value = v;
    if (v === '4') o.selected = true;
    afGapSel.appendChild(o);
  }
  afGapSel.addEventListener('change', () => { autoFind.minGapSec = Number(afGapSel.value) || 4; });

  const afScanBtn = el('button', 'btn btn-primary', 'Auto-Find Clips');
  afScanBtn.type = 'button';
  afScanBtn.disabled = true;
  const afCancelBtn = el('button', 'btn btn-active', 'Cancel');
  afCancelBtn.type = 'button';
  afCancelBtn.style.display = 'none';

  afControls.append(afModeSel, afSensSel, afBeforeField, afAfterField, afGapSel, afScanBtn, afCancelBtn);

  const afQueueBar = el('div', 'toolbar-row');
  afQueueBar.style.display = 'none';
  const afQueueLeft = el('div', 'btn-group');
  const afQueueCount = el('span', 'split-sync-badge', '');
  const afConfSel = el('select', 'ctrl-select');
  for (const [v, l] of [['0', 'Confidence: All'], ['40', '≥40%'], ['60', '≥60%'], ['80', '≥80%']]) {
    const o = el('option', '', l);
    o.value = v;
    afConfSel.appendChild(o);
  }
  afConfSel.addEventListener('change', () => {
    autoFind.minConf = Number(afConfSel.value) || 0;
    renderAutoFindQueue();
  });
  const afShowAllBtn = el('button', 'btn', 'Show All');
  afShowAllBtn.type = 'button';
  afShowAllBtn.style.display = 'none';
  afShowAllBtn.addEventListener('click', () => {
    autoFind.minConf = 0;
    afConfSel.value = '0';
    renderAutoFindQueue();
  });
  afQueueLeft.append(afQueueCount, afConfSel, afShowAllBtn);

  const afQueueRight = el('div', 'btn-group');
  const afSelAllBtn = el('button', 'btn', 'Select All');
  afSelAllBtn.type = 'button';
  const afSelNoneBtn = el('button', 'btn', 'None');
  afSelNoneBtn.type = 'button';
  const afDelSelBtn = el('button', 'btn', 'Delete Selected');
  afDelSelBtn.type = 'button';
  const afSaveSelBtn = el('button', 'btn btn-save-primary', 'Save Selected');
  afSaveSelBtn.type = 'button';
  afQueueRight.append(afSelAllBtn, afSelNoneBtn, afDelSelBtn, afSaveSelBtn);
  afQueueBar.append(afQueueLeft, afQueueRight);

  const afGrid = el('div', 'autofind-grid');
  afPanel.append(afHead, afControls, afQueueBar, afGrid);
  root.appendChild(afPanel);

  // --- HELPERS ---
  function getActiveSource() {
    return sources.find((s) => s.id === activeSourceId) || null;
  }

  function clearPreviewTimer() {
    previewStopTime = null;
    if (previewRaf) {
      cancelAnimationFrame(previewRaf);
      previewRaf = 0;
    }
  }

  function pauseVideo() {
    clearPreviewTimer();
    try {
      videoEl.pause();
    } catch {}
    playBtn.textContent = 'Play';
  }

  function syncPlayerOptions(preferred = '') {
    const prev = preferred || playerSel.value;
    playerSel.innerHTML = '';
    const ph = el('option', '', '-- Select player --');
    ph.value = '';
    playerSel.appendChild(ph);
    const seen = new Set();
    for (const name of playerNames) {
      const clean = String(name || '').trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      const o = el('option', '', clean);
      o.value = clean;
      playerSel.appendChild(o);
    }
    const addOpt = el('option', '', '+ New player...');
    addOpt.value = NEW_PLAYER_SENTINEL;
    playerSel.appendChild(addOpt);

    if (prev === NEW_PLAYER_SENTINEL) {
      playerSel.value = NEW_PLAYER_SENTINEL;
      newPlayerInput.style.display = '';
    } else if (prev && Array.from(playerSel.options).some((o) => o.value === prev)) {
      playerSel.value = prev;
      newPlayerInput.style.display = 'none';
    } else {
      playerSel.value = '';
      newPlayerInput.style.display = 'none';
    }
  }

  playerSel.addEventListener('change', () => {
    playerSel.classList.remove('field-alert');
    newPlayerInput.classList.remove('field-alert');
    if (playerSel.value === NEW_PLAYER_SENTINEL) {
      newPlayerInput.style.display = '';
      newPlayerInput.focus();
    } else {
      newPlayerInput.style.display = 'none';
    }
  });

  newPlayerInput.addEventListener('input', () => {
    newPlayerInput.classList.remove('field-alert');
  });

  function resolvePlayerName() {
    if (playerSel.value === NEW_PLAYER_SENTINEL) {
      return newPlayerInput.value.trim();
    }
    return playerSel.value.trim();
  }

  function requirePlayerOrPrompt() {
    const name = resolvePlayerName();
    if (name) return name;
    const focusEl = playerSel.value === NEW_PLAYER_SENTINEL ? newPlayerInput : playerSel;
    focusEl.classList.add('field-alert');
    playerField.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => focusEl.focus(), 120);
    const msg = 'Please select or enter a player before saving.';
    saveStatus.textContent = msg;
    notify(msg);
    return '';
  }

  function getActivePhaseDefs() {
    return PHASE_DEFS_BY_ROLE[roleSel.value === 'bowling' ? 'bowling' : 'batting'] || PHASE_DEFS_BY_ROLE.batting;
  }

  function renderPhaseTagBar() {
    const ready = Boolean(getActiveSource() && duration > 0);
    const lock = busy || autoFind.scanning;
    const defs = getActivePhaseDefs();
    phaseBtnsWrap.innerHTML = '';
    for (const def of defs) {
      const stamped = taggedPhases.has(def.key) ? taggedPhases.get(def.key) : null;
      const btn = el('button', `btn phase-tag-btn${stamped !== null ? ' active' : ''}`);
      btn.type = 'button';
      btn.disabled = !ready || lock;
      btn.textContent = stamped !== null ? `${def.label} · ${fmtMinSec(stamped)}` : `+ ${def.label}`;
      btn.title = stamped !== null
        ? `${def.label} tagged at ${fmtMinSec(stamped)} — click to re-stamp at current time (Alt+click to jump)`
        : def.title;
      btn.addEventListener('click', (ev) => {
        if (!ready || lock) return;
        if (ev.altKey && stamped !== null) {
          pauseVideo();
          videoEl.currentTime = Math.max(0, Math.min(duration, stamped));
          updateTrimUi();
          return;
        }
        const cur = Number(Math.max(0, Math.min(duration, Number(videoEl.currentTime) || 0)).toFixed(2));
        if (stamped !== null && Math.abs(stamped - cur) < 0.04) {
          taggedPhases.delete(def.key);
        } else {
          taggedPhases.set(def.key, cur);
        }
        renderPhaseTagBar();
        updateTrimUi();
      });
      phaseBtnsWrap.appendChild(btn);
    }
    clearPhasesBtn.style.display = taggedPhases.size ? '' : 'none';
    clearPhasesBtn.disabled = !ready || lock;
  }

  function renderPhasePins(viewMin, viewSpan) {
    trimPhasePinsLayer.innerHTML = '';
    if (duration <= 0 || !taggedPhases.size) return;
    const defs = getActivePhaseDefs();
    const orderMap = new Map(defs.map((d, i) => [d.key, i]));
    const entries = Array.from(taggedPhases.entries()).sort((a, b) => (orderMap.get(a[0]) ?? 99) - (orderMap.get(b[0]) ?? 99));
    for (const [key, sec] of entries) {
      const pct = ((sec - viewMin) / viewSpan) * 100;
      if (pct < -1 || pct > 101) continue;
      const pin = el('button', 'trim-phase-pin', key === 'Follow-Through' ? 'FT' : key);
      pin.type = 'button';
      pin.style.left = `${Math.max(0, Math.min(100, pct))}%`;
      pin.title = `${key} @ ${fmtMinSec(sec)} — click to jump`;
      pin.addEventListener('click', (ev) => {
        ev.stopPropagation();
        pauseVideo();
        videoEl.currentTime = Math.max(0, Math.min(duration, sec));
        updateTrimUi();
      });
      trimPhasePinsLayer.appendChild(pin);
    }
  }

  function updateControlsEnabled() {
    const ready = Boolean(getActiveSource() && duration > 0);
    const lock = busy || autoFind.scanning;
    scrubber.disabled = !ready || lock;
    trimHandlesBar.classList.toggle('disabled', !ready || lock);
    playBtn.disabled = !ready || lock;
    for (const b of skipBtns) b.disabled = !ready || lock;
    setStartBtn.disabled = !ready || lock;
    setEndBtn.disabled = !ready || lock;
    for (const b of startShiftBtns) b.disabled = !ready || lock;
    for (const b of endShiftBtns) b.disabled = !ready || lock;
    previewTrimBtn.disabled = !ready || lock;
    resetTrimBtn.disabled = !ready || lock;
    cropBtn.disabled = !ready || lock;
    clearCropBtn.disabled = !ready || lock;
    saveBtn.disabled = !ready || lock;
    saveAiBtn.disabled = !ready || lock;
    saveModelBtn.disabled = !ready || lock;
    afPrevBtn.disabled = !ready || lock;
    afNextBtn.disabled = !ready || lock;
    afDiscardBtn.disabled = !ready || lock || !autoFind.editingId;
    afScanBtn.disabled = !ready || busy;
    afScanBtn.style.display = autoFind.scanning ? 'none' : '';
    afCancelBtn.style.display = autoFind.scanning ? '' : 'none';
    clearSourcesBtn.style.display = sources.length ? '' : 'none';
    const checkedCount = autoFind.candidates.filter((c) => c.checked).length;
    afDelSelBtn.disabled = checkedCount === 0 || lock;
    afSaveSelBtn.disabled = checkedCount === 0 || lock;
    afGrid.querySelectorAll('.autofind-qsave-btn').forEach((b) => {
      b.disabled = !ready || lock;
    });
    renderPhaseTagBar();
  }

  function getVisibleAutoFindCandidates() {
    if (!activeSourceId || autoFind.sourceId !== activeSourceId) return [];
    return autoFind.candidates.filter((c) => c.confPct >= autoFind.minConf);
  }

  function renderTimelineOverview() {
    overviewSavedLayer.innerHTML = '';
    overviewAfLayer.innerHTML = '';
    trimSavedLayer.innerHTML = '';

    const savedList = activeSourceId ? (savedSegmentsBySource.get(activeSourceId) || []) : [];
    const afList = getVisibleAutoFindCandidates();
    savedLegendText.textContent = `Saved (${savedList.length})`;
    afLegendText.textContent = `Auto-Find (${afList.length})`;

    if (duration <= 0) {
      overviewZoomBox.style.display = 'none';
      overviewPlayhead.style.display = 'none';
      return;
    }

    for (const seg of savedList) {
      const lp = Math.max(0, Math.min(100, (seg.start / duration) * 100));
      const wp = Math.max(0.6, Math.min(100 - lp, ((seg.end - seg.start) / duration) * 100));
      const elSeg = el('div', 'overview-saved-seg');
      elSeg.style.left = `${lp}%`;
      elSeg.style.width = `${wp}%`;
      elSeg.title = `Saved: ${fmtMinSec(seg.start)} - ${fmtMinSec(seg.end)}`;
      overviewSavedLayer.appendChild(elSeg);
    }

    const viewMin = zoomActive ? zoomRangeStart : 0;
    const viewMax = zoomActive ? Math.max(viewMin + 0.1, zoomRangeEnd) : duration;
    const viewSpan = Math.max(0.1, viewMax - viewMin);
    for (const seg of savedList) {
      if (seg.end <= viewMin || seg.start >= viewMax) continue;
      const cs = Math.max(viewMin, seg.start);
      const ce = Math.min(viewMax, seg.end);
      const lp = Math.max(0, Math.min(100, ((cs - viewMin) / viewSpan) * 100));
      const wp = Math.max(0.8, Math.min(100 - lp, ((ce - cs) / viewSpan) * 100));
      const zSeg = el('div', 'trim-saved-seg');
      zSeg.style.left = `${lp}%`;
      zSeg.style.width = `${wp}%`;
      trimSavedLayer.appendChild(zSeg);
    }

    for (const c of afList) {
      const lp = Math.max(0, Math.min(100, (c.start / duration) * 100));
      const wp = Math.max(0.9, Math.min(100 - lp, ((c.end - c.start) / duration) * 100));
      const btn = el('button', `overview-af-seg${c.id === autoFind.editingId ? ' active' : ''}`);
      btn.type = 'button';
      btn.style.left = `${lp}%`;
      btn.style.width = `${wp}%`;
      btn.title = `Auto-Find #${c.seqNum}: ${fmtMinSec(c.start)} - ${fmtMinSec(c.end)} (${c.confPct}%)`;
      btn.setAttribute('aria-label', btn.title);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        loadAutoFindCandidate(c.id, { scroll: false });
      });
      overviewAfLayer.appendChild(btn);
    }

    if (zoomActive) {
      const zl = Math.max(0, Math.min(100, (zoomRangeStart / duration) * 100));
      const zw = Math.max(1, Math.min(100 - zl, ((zoomRangeEnd - zoomRangeStart) / duration) * 100));
      overviewZoomBox.style.display = '';
      overviewZoomBox.style.left = `${zl}%`;
      overviewZoomBox.style.width = `${zw}%`;
    } else {
      overviewZoomBox.style.display = 'none';
    }

    const cur = Math.max(0, Math.min(duration, Number(videoEl.currentTime) || 0));
    overviewPlayhead.style.display = '';
    overviewPlayhead.style.left = `${(cur / duration) * 100}%`;
  }

  overviewBar.addEventListener('click', (ev) => {
    if (duration <= 0) return;
    const rect = overviewBar.getBoundingClientRect();
    if (!rect.width) return;
    const pct = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const targetTime = pct * duration;
    pauseVideo();
    if (zoomActive && (targetTime < zoomRangeStart || targetTime > zoomRangeEnd)) {
      exitClipZoom();
    }
    videoEl.currentTime = targetTime;
    updateTrimUi();
  });

  function enterClipZoom(startSec, endSec) {
    if (duration <= 0) return;
    trimStart = Number(Math.max(0, Math.min(duration - 0.1, startSec)).toFixed(2));
    trimEnd = Number(Math.max(trimStart + 0.1, Math.min(duration, endSec)).toFixed(2));
    zoomActive = true;
    zoomRangeStart = Math.max(0, trimStart - 0.5);
    zoomRangeEnd = Math.min(duration, trimEnd + 0.5);
  }

  function exitClipZoom() {
    zoomActive = false;
    zoomRangeStart = 0;
    zoomRangeEnd = duration;
  }

  function updateTrimUi() {
    if (duration <= 0) {
      cutterMeta.textContent = 'No video loaded';
      stageTimeHud.style.display = 'none';
      transportTimeReadout.style.display = 'none';
      trimHighlight.style.left = '0%';
      trimHighlight.style.width = '0%';
      startHandle.style.display = 'none';
      endHandle.style.display = 'none';
      trimRangeFill.style.display = 'none';
      trimPlayheadLine.style.display = 'none';
      trimPhasePinsLayer.innerHTML = '';
      setStartBtn.textContent = '[ Start';
      setEndBtn.textContent = 'End ]';
      resetTrimBtn.textContent = 'Reset Trim';
      trimBoundsRow.classList.remove('zoomed');
      trimBoundLeft.textContent = '';
      trimBoundRight.textContent = '';
      renderTimelineOverview();
      return;
    }
    const cur = Math.max(0, Math.min(duration, Number(videoEl.currentTime) || 0));
    const viewMin = zoomActive ? zoomRangeStart : 0;
    const viewMax = zoomActive ? Math.max(viewMin + 0.1, zoomRangeEnd) : duration;
    const viewSpan = Math.max(0.1, viewMax - viewMin);
    scrubber.min = String(viewMin.toFixed(3));
    scrubber.max = String(viewMax.toFixed(3));
    scrubber.value = String(Math.max(viewMin, Math.min(viewMax, cur)).toFixed(3));
    const sPct = ((trimStart - viewMin) / viewSpan) * 100;
    const ePct = ((trimEnd - viewMin) / viewSpan) * 100;
    const curPct = ((cur - viewMin) / viewSpan) * 100;
    const clampedStart = Math.max(0, Math.min(100, sPct));
    const clampedEnd = Math.max(0, Math.min(100, ePct));
    const clampedCur = Math.max(0, Math.min(100, curPct));
    trimHighlight.style.left = `${clampedStart}%`;
    trimHighlight.style.width = `${Math.max(0, clampedEnd - clampedStart)}%`;
    startHandle.style.display = '';
    endHandle.style.display = '';
    trimRangeFill.style.display = '';
    trimPlayheadLine.style.display = '';
    trimRangeFill.style.left = `${clampedStart}%`;
    trimRangeFill.style.width = `${Math.max(0, clampedEnd - clampedStart)}%`;
    startHandle.style.left = `${clampedStart}%`;
    startHandle.title = `Clip Start: ${fmtMinSec(trimStart)} (click to jump, drag to move)`;
    endHandle.style.left = `${clampedEnd}%`;
    endHandle.title = `Clip End: ${fmtMinSec(trimEnd)} (click to jump, drag to move)`;
    trimPlayheadLine.style.left = `${clampedCur}%`;
    const span = Math.max(0, trimEnd - trimStart);
    const relInClip = cur >= trimStart - 0.01 && cur <= trimEnd + 0.01
      ? Math.max(0, cur - trimStart)
      : null;
    stageTimeHud.style.display = '';
    stageTimeMain.textContent = fmtMinSec(cur);
    stageTimeDur.textContent = `/ ${fmtMinSec(duration)}`;
    stageTimeClip.textContent = relInClip !== null ? `Clip +${relInClip.toFixed(2)}s` : '';
    stageTimeClip.style.display = relInClip !== null ? '' : 'none';
    transportTimeReadout.style.display = '';
    transportTimeReadout.textContent = `${fmtMinSec(cur)} / ${fmtMinSec(duration)} · Clip ${span.toFixed(1)}s`;
    cutterMeta.textContent = `${fmtMinSec(cur)} / ${fmtMinSec(duration)}  |  Trim: ${fmtMinSec(trimStart)} - ${fmtMinSec(trimEnd)} (${span.toFixed(1)}s)`;
    setStartBtn.textContent = `[ Start (${fmtMinSec(trimStart)})`;
    setEndBtn.textContent = `End (${fmtMinSec(trimEnd)}) ]`;
    resetTrimBtn.textContent = zoomActive ? 'Full Video' : 'Reset Trim';
    trimBoundsRow.classList.toggle('zoomed', zoomActive);
    trimBoundLeft.textContent = zoomActive ? `Zoomed: ${fmtMinSec(viewMin)}` : fmtMinSec(0);
    trimBoundRight.textContent = zoomActive ? fmtMinSec(viewMax) : fmtMinSec(duration);
    renderPhasePins(viewMin, viewSpan);
    renderTimelineOverview();
  }

  function updateActiveBanner() {
    const visible = getVisibleAutoFindCandidates();
    const cand = autoFind.editingId
      ? autoFind.candidates.find((c) => c.id === autoFind.editingId)
      : null;

    if (!cand && !visible.length) {
      afBanner.style.display = 'none';
      afBannerBtns.style.display = 'none';
      saveBtn.textContent = 'Save to Storage';
      saveAiBtn.textContent = 'Save & Run AI';
      saveModelBtn.textContent = 'Save as Model / Reference';
      return;
    }

    afBanner.style.display = '';
    afBannerBtns.style.display = '';
    if (cand) {
      const idx = visible.findIndex((c) => c.id === cand.id);
      const posTxt = idx >= 0 ? ` (${idx + 1} of ${visible.length})` : '';
      const span = Math.max(0, trimEnd - trimStart);
      afBannerText.textContent = `Auto-Find #${cand.seqNum}${posTxt} · ${fmtMinSec(trimStart)} - ${fmtMinSec(trimEnd)} (${span.toFixed(1)}s · ${cand.confPct}%)`;
      afPrevBtn.style.display = '';
      afPrevBtn.disabled = busy || autoFind.scanning || visible.length <= 1 || idx <= 0;
      afNextBtn.textContent = 'Next →';
      afNextBtn.disabled = busy || autoFind.scanning || visible.length <= 1 || (idx >= 0 && idx >= visible.length - 1);
      afDiscardBtn.style.display = '';
      afDiscardBtn.disabled = busy || autoFind.scanning;
      saveBtn.textContent = `Save #${cand.seqNum} to Storage`;
      saveAiBtn.textContent = `Save #${cand.seqNum} & Run AI`;
      saveModelBtn.textContent = `Save #${cand.seqNum} as Model`;
    } else {
      afBannerText.textContent = `${visible.length} Auto-Find clip${visible.length === 1 ? '' : 's'} marked on timeline — review right here`;
      afPrevBtn.style.display = 'none';
      afNextBtn.textContent = 'First Clip →';
      afNextBtn.disabled = busy || autoFind.scanning;
      afDiscardBtn.style.display = 'none';
      saveBtn.textContent = 'Save to Storage';
      saveAiBtn.textContent = 'Save & Run AI';
      saveModelBtn.textContent = 'Save as Model / Reference';
    }
  }

  async function loadAutoFindCandidate(candId, { scroll = false, skipPrevThumb = false } = {}) {
    const c = autoFind.candidates.find((x) => x.id === candId);
    if (!c) {
      autoFind.editingId = '';
      exitClipZoom();
      updateActiveBanner();
      updateTrimUi();
      renderAutoFindQueue();
      return;
    }
    pauseVideo();
    if (!skipPrevThumb) {
      const prevCand = autoFind.editingId
        ? autoFind.candidates.find((x) => x.id === autoFind.editingId)
        : null;
      if (prevCand && prevCand.id !== c.id && prevCand.trimmed) {
        await refreshCandidateThumb(prevCand);
      }
    }
    enterClipZoom(c.start, c.end);
    autoFind.editingId = c.id;
    updateActiveBanner();
    updateTrimUi();
    renderAutoFindQueue();
    if (scroll) cutterPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    await seekVideo(videoEl, c.start);
    updateTrimUi();
  }

  function syncActiveCandidateTrim() {
    if (!autoFind.editingId) return;
    const cand = autoFind.candidates.find((c) => c.id === autoFind.editingId);
    if (!cand) return;
    cand.start = Number(trimStart.toFixed(2));
    cand.end = Number(trimEnd.toFixed(2));
    cand.trimmed = true;
    updateActiveBanner();
    renderAutoFindQueue();
  }

  async function refreshCandidateThumb(cand) {
    if (!cand || !cand.trimmed || duration <= 0 || !videoEl.videoWidth) return;
    const mid = (cand.start + cand.end) / 2;
    const thumb = await captureFrameThumb(videoEl, mid, { maxW: 240, quality: 0.68 });
    if (thumb) {
      cand.thumb = thumb;
      renderAutoFindQueue();
    }
  }

  function renderSourcePills() {
    sourcePills.innerHTML = '';
    sourcePills.style.display = sources.length ? '' : 'none';
    for (const s of sources) {
      const chip = el('span', `pill${s.id === activeSourceId ? ' pill-accent' : ''}`);
      chip.style.gap = '6px';
      const labelBtn = el('button', 'capture-pill-btn', s.duration ? `${s.name} (${fmtMinSecShort(s.duration)})` : s.name);
      labelBtn.type = 'button';
      labelBtn.addEventListener('click', () => activateSource(s.id));
      const xBtn = el('button', 'flag-pill-x', '×');
      xBtn.type = 'button';
      xBtn.title = 'Remove video';
      xBtn.addEventListener('click', () => removeSource(s.id));
      chip.append(labelBtn, xBtn);
      sourcePills.appendChild(chip);
    }
  }

  function activateSource(sourceId) {
    const src = sources.find((s) => s.id === sourceId);
    if (!src) return;
    if (activeSourceId === src.id && videoEl.src === src.url) return;
    pauseVideo();
    activeSourceId = src.id;
    duration = 0;
    trimStart = 0;
    trimEnd = 0;
    exitClipZoom();
    cropRect = null;
    cropMode = false;
    renderCropOverlay();
    taggedPhases.clear();
    autoFind.editingId = '';
    updateActiveBanner();
    stageEmpty.style.display = 'none';
    videoEl.style.display = '';
    videoEl.src = src.url;
    videoEl.playbackRate = Number(speedSel.value) || 1;
    videoEl.load();
    if (src.dateKey) {
      saveDateUserEdited = false;
      dateIn.value = src.dateKey;
    }
    syncDateLabelForSource(src);
    renderSourcePills();
    updateTrimUi();
    updateControlsEnabled();
    renderAutoFindQueue();
  }

  function removeSource(sourceId) {
    const idx = sources.findIndex((s) => s.id === sourceId);
    if (idx < 0) return;
    const removed = sources[idx];
    try {
      URL.revokeObjectURL(removed.url);
    } catch {}
    sources.splice(idx, 1);
    savedSegmentsBySource.delete(removed.id);
    if (autoFind.sourceId === removed.id) {
      autoFind.candidates = [];
      autoFind.totalScanned = 0;
      autoFind.editingId = '';
      autoFind.sourceId = '';
      updateActiveBanner();
      renderAutoFindQueue();
    }
    if (activeSourceId === removed.id) {
      pauseVideo();
      activeSourceId = '';
      duration = 0;
      trimStart = 0;
      trimEnd = 0;
      exitClipZoom();
      if (sources.length) {
        activateSource(sources[Math.max(0, idx - 1)].id);
      } else {
        videoEl.removeAttribute('src');
        videoEl.load();
        videoEl.style.display = 'none';
        stageEmpty.style.display = '';
      }
    }
    renderSourcePills();
    updateTrimUi();
    updateControlsEnabled();
  }

  function addVideoFiles(fileList) {
    const incoming = Array.from(fileList || []).filter((f) => f && f.size > 0);
    if (!incoming.length) return;
    let firstAddedId = '';
    for (const file of incoming) {
      const id = `src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const url = URL.createObjectURL(file);
      const src = {
        id,
        file,
        url,
        name: file.name || 'video.mp4',
        duration: 0,
        dateKey: inferDateFromFile(file),
        dateSource: 'pending'
      };
      sources.push(src);
      if (!firstAddedId) firstAddedId = id;
      extractRecordedDateFromVideoFile(file).then((info) => {
        if (!info?.dateKey) return;
        src.dateKey = info.dateKey;
        src.dateSource = info.source || 'modified';
        if (activeSourceId === src.id && !saveDateUserEdited) {
          dateIn.value = src.dateKey;
          syncDateLabelForSource(src);
        }
      }).catch(() => {});
    }
    renderSourcePills();
    if (firstAddedId) activateSource(firstAddedId);
    notify(`Loaded ${incoming.length} video${incoming.length === 1 ? '' : 's'}`);
  }

  // Video events
  videoEl.addEventListener('loadedmetadata', () => {
    const d = Number(videoEl.duration);
    if (!Number.isFinite(d) || d <= 0) return;
    duration = d;
    trimStart = 0;
    trimEnd = d;
    const src = getActiveSource();
    if (src) src.duration = d;
    renderSourcePills();
    updateTrimUi();
    updateControlsEnabled();
    afStatus.textContent = `Ready to scan ${fmtMinSec(d)} video.`;
  });

  videoEl.addEventListener('timeupdate', () => {
    if (previewStopTime !== null && videoEl.currentTime >= previewStopTime) {
      pauseVideo();
      videoEl.currentTime = previewStopTime;
    }
    updateTrimUi();
  });

  videoEl.addEventListener('play', () => {
    playBtn.textContent = 'Pause';
    if (previewStopTime !== null) {
      const tick = () => {
        if (previewStopTime === null) return;
        if (videoEl.currentTime >= previewStopTime || videoEl.paused) {
          if (videoEl.currentTime >= previewStopTime) {
            videoEl.currentTime = previewStopTime;
          }
          pauseVideo();
          updateTrimUi();
          return;
        }
        updateTrimUi();
        previewRaf = requestAnimationFrame(tick);
      };
      if (previewRaf) cancelAnimationFrame(previewRaf);
      previewRaf = requestAnimationFrame(tick);
    }
  });

  videoEl.addEventListener('pause', () => {
    playBtn.textContent = 'Play';
  });

  videoEl.addEventListener('ended', () => {
    pauseVideo();
    updateTrimUi();
  });

  videoEl.addEventListener('seeked', () => {
    updateTrimUi();
  });

  function nudgeTime(delta) {
    if (duration <= 0) return;
    pauseVideo();
    const next = Math.max(0, Math.min(duration, (videoEl.currentTime || 0) + delta));
    if (zoomActive) {
      if (next < zoomRangeStart) zoomRangeStart = Math.max(0, next - 0.5);
      if (next > zoomRangeEnd) zoomRangeEnd = Math.min(duration, next + 0.5);
    }
    videoEl.currentTime = next;
    updateTrimUi();
  }

  function startTrimPreview(startSec, endSec) {
    if (duration <= 0) return;
    clearPreviewTimer();
    const s = Math.max(0, Math.min(duration, startSec));
    const e = Math.max(s + 0.1, Math.min(duration, endSec));
    previewStopTime = e;
    videoEl.currentTime = s;
    videoEl.playbackRate = Number(speedSel.value) || 1;
    videoEl.play().catch(() => {
      clearPreviewTimer();
    });
  }

  // Import listeners
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dropzone.classList.remove('dragover');
    addVideoFiles(ev.dataTransfer?.files);
  });
  fileInput.addEventListener('change', () => {
    addVideoFiles(fileInput.files);
    fileInput.value = '';
  });
  clearSourcesBtn.addEventListener('click', () => {
    pauseVideo();
    for (const s of sources) {
      try {
        URL.revokeObjectURL(s.url);
      } catch {}
    }
    sources = [];
    savedSegmentsBySource.clear();
    activeSourceId = '';
    duration = 0;
    trimStart = 0;
    trimEnd = 0;
    exitClipZoom();
    autoFind.candidates = [];
    autoFind.totalScanned = 0;
    autoFind.editingId = '';
    autoFind.sourceId = '';
    videoEl.removeAttribute('src');
    videoEl.load();
    videoEl.style.display = 'none';
    stageEmpty.style.display = '';
    updateActiveBanner();
    renderSourcePills();
    updateTrimUi();
    updateControlsEnabled();
    renderAutoFindQueue();
  });

  // YouTube Bridge listeners
  async function refreshBridgeStatus() {
    const res = await checkYtBridgeHealth();
    if (res.ok) {
      ytBadge.className = 'pill pill-batting';
      ytBadge.textContent = 'Connected';
      ytStatusText.textContent = 'Mac Bridge connected — paste a YouTube URL or load a saved clip.';
    } else if (res.missing) {
      ytBadge.className = 'pill pill-bowling';
      ytBadge.textContent = `Missing ${res.missing}`;
      ytStatusText.textContent = res.error;
    } else {
      ytBadge.className = 'pill';
      ytBadge.textContent = 'Offline';
      ytStatusText.textContent = res.error;
    }
    return res;
  }

  async function refreshSavedYtList() {
    try {
      const files = await listSavedYtFiles();
      const prev = ytSavedSel.value;
      ytSavedSel.innerHTML = '';
      const ph = el(
        'option',
        '',
        files.length ? `Choose saved YT clip (${files.length})...` : 'No saved YT clips yet'
      );
      ph.value = '';
      ytSavedSel.appendChild(ph);
      for (const f of files) {
        const mb = f.size ? ` (${(f.size / (1024 * 1024)).toFixed(1)} MB)` : '';
        const o = el('option', '', `${f.name}${mb}`);
        o.value = f.name;
        ytSavedSel.appendChild(o);
      }
      if (prev && files.some((f) => f.name === prev)) ytSavedSel.value = prev;
    } catch {
      ytSavedSel.innerHTML = '<option value="">Saved YT Clips (start or restart Mac Bridge)</option>';
    }
  }

  ytDrawer.addEventListener('toggle', () => {
    if (ytDrawer.open) {
      refreshBridgeStatus();
      refreshSavedYtList();
    }
  });
  ytCheckBtn.addEventListener('click', () => {
    refreshBridgeStatus();
    refreshSavedYtList();
  });
  ytRefreshSavedBtn.addEventListener('click', () => refreshSavedYtList());

  ytLoadSavedBtn.addEventListener('click', async () => {
    const fileName = ytSavedSel.value;
    if (!fileName) {
      notify('Choose a saved YT clip first.');
      return;
    }
    ytLoadSavedBtn.disabled = true;
    ytLoadSavedBtn.textContent = 'Loading...';
    ytStatusText.textContent = `Loading ${fileName}...`;
    try {
      const file = await fetchSavedYtFile(fileName);
      addVideoFiles([file]);
      ytStatusText.textContent = `Loaded ${fileName}. Ready to trim or Auto-Find.`;
    } catch (err) {
      ytStatusText.textContent = err.message || 'Could not load saved clip';
      notify(`Could not load saved clip: ${err.message}`);
    } finally {
      ytLoadSavedBtn.disabled = false;
      ytLoadSavedBtn.textContent = 'Load Clip';
    }
  });

  ytDownloadBtn.addEventListener('click', async () => {
    const url = ytUrlIn.value.trim();
    if (!url) {
      notify('Paste a YouTube URL first.');
      return;
    }
    ytDownloadBtn.disabled = true;
    ytDownloadBtn.textContent = 'Downloading...';
    try {
      const files = await downloadYouTubeViaBridge({
        url,
        ranges: ytRangesIn.value.trim(),
        name: ytNameIn.value.trim(),
        quality: ytQualitySel.value,
        onProgress: (msg) => {
          ytStatusText.textContent = msg;
        }
      });
      addVideoFiles(files);
      ytStatusText.textContent = `Downloaded & loaded ${files.length} clip${files.length === 1 ? '' : 's'}.`;
      refreshSavedYtList();
    } catch (err) {
      ytStatusText.textContent = err.message || 'Download failed';
      notify(`YouTube download failed: ${err.message}`);
    } finally {
      ytDownloadBtn.disabled = false;
      ytDownloadBtn.textContent = 'Download';
    }
  });

  // Transport listeners
  let dragState = null;

  function beginTrimDrag(ev, mode, targetEl) {
    if (duration <= 0 || busy || autoFind.scanning) return;
    ev.preventDefault();
    ev.stopPropagation();
    pauseVideo();
    targetEl.classList.add('dragging');
    try {
      targetEl.setPointerCapture(ev.pointerId);
    } catch {}
    dragState = {
      mode,
      pointerId: ev.pointerId,
      targetEl,
      startX: ev.clientX,
      origStart: trimStart,
      origEnd: trimEnd,
      lastExpandAt: 0,
      moved: false
    };
    if (mode === 'start') {
      videoEl.currentTime = trimStart;
      updateTrimUi();
    } else if (mode === 'end') {
      videoEl.currentTime = trimEnd;
      updateTrimUi();
    }
  }

  function handleTrimDragMove(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId || duration <= 0) return;
    if (!dragState.moved) {
      if (Math.abs(ev.clientX - dragState.startX) < 3) return;
      dragState.moved = true;
    }
    const rect = trimHandlesBar.getBoundingClientRect();
    if (!rect.width) return;

    const now = performance.now();
    const rawPct = (ev.clientX - rect.left) / rect.width;
    const pct = Math.max(0, Math.min(1, rawPct));

    if (dragState.mode === 'start') {
      if (zoomActive && pct <= 0.02 && zoomRangeStart > 0 && now - dragState.lastExpandAt >= 350) {
        zoomRangeStart = Math.max(0, zoomRangeStart - 0.5);
        dragState.lastExpandAt = now;
      }
      const viewMin = zoomActive ? zoomRangeStart : 0;
      const viewMax = zoomActive ? Math.max(viewMin + 0.1, zoomRangeEnd) : duration;
      const t = viewMin + pct * (viewMax - viewMin);
      trimStart = Number(Math.max(0, Math.min(duration - 0.1, t)).toFixed(2));
      trimEnd = Number(Math.min(duration, Math.max(trimStart + 0.1, trimStart + 2.0)).toFixed(2));
      if (zoomActive && trimEnd > zoomRangeEnd) {
        zoomRangeEnd = Math.min(duration, trimEnd + 0.5);
      }
      if (previewStopTime !== null) previewStopTime = trimEnd;
      videoEl.currentTime = trimStart;
    } else if (dragState.mode === 'end') {
      if (zoomActive && pct >= 0.98 && zoomRangeEnd < duration && now - dragState.lastExpandAt >= 350) {
        zoomRangeEnd = Math.min(duration, zoomRangeEnd + 0.5);
        dragState.lastExpandAt = now;
      }
      const viewMin = zoomActive ? zoomRangeStart : 0;
      const viewMax = zoomActive ? Math.max(viewMin + 0.1, zoomRangeEnd) : duration;
      const t = viewMin + pct * (viewMax - viewMin);
      trimEnd = Number(Math.min(duration, Math.max(trimStart + 0.1, t)).toFixed(2));
      if (previewStopTime !== null) previewStopTime = trimEnd;
      videoEl.currentTime = trimEnd;
    } else if (dragState.mode === 'move') {
      const viewMin = zoomActive ? zoomRangeStart : 0;
      const viewMax = zoomActive ? Math.max(viewMin + 0.1, zoomRangeEnd) : duration;
      const span = Math.max(0.1, dragState.origEnd - dragState.origStart);
      const dt = ((ev.clientX - dragState.startX) / rect.width) * (viewMax - viewMin);
      const nextStart = Math.max(0, Math.min(duration - span, dragState.origStart + dt));
      trimStart = Number(nextStart.toFixed(2));
      trimEnd = Number((nextStart + span).toFixed(2));
      if (previewStopTime !== null) previewStopTime = trimEnd;
      videoEl.currentTime = trimStart;
    }

    if (autoFind.editingId) {
      const cand = autoFind.candidates.find((c) => c.id === autoFind.editingId);
      if (cand) {
        cand.start = Number(trimStart.toFixed(2));
        cand.end = Number(trimEnd.toFixed(2));
        cand.trimmed = true;
      }
      updateActiveBanner();
    }
    updateTrimUi();
  }

  function endTrimDrag(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const { mode, targetEl, moved } = dragState;
    targetEl.classList.remove('dragging');
    try {
      targetEl.releasePointerCapture(ev.pointerId);
    } catch {}
    dragState = null;

    if (moved && duration > 0) {
      if (!zoomActive) {
        enterClipZoom(trimStart, trimEnd);
      } else if (mode === 'start') {
        zoomRangeStart = Math.max(0, Math.min(zoomRangeStart, trimStart - 0.5));
        zoomRangeEnd = Math.min(duration, Math.max(zoomRangeEnd, trimEnd + 0.5));
      } else if (mode === 'end') {
        zoomRangeEnd = Math.min(duration, Math.max(zoomRangeEnd, trimEnd + 0.5));
      } else if (mode === 'move') {
        zoomRangeStart = Math.max(0, Math.min(zoomRangeStart, trimStart - 0.5));
        zoomRangeEnd = Math.min(duration, Math.max(zoomRangeEnd, trimEnd + 0.5));
      }
      if (autoFind.editingId) {
        updateActiveBanner();
        renderAutoFindQueue();
      }
    }
    updateTrimUi();
  }

  startHandle.addEventListener('pointerdown', (ev) => beginTrimDrag(ev, 'start', startHandle));
  endHandle.addEventListener('pointerdown', (ev) => beginTrimDrag(ev, 'end', endHandle));
  trimRangeFill.addEventListener('pointerdown', (ev) => beginTrimDrag(ev, 'move', trimRangeFill));
  for (const h of [startHandle, endHandle, trimRangeFill]) {
    h.addEventListener('pointermove', handleTrimDragMove);
    h.addEventListener('pointerup', endTrimDrag);
    h.addEventListener('pointercancel', endTrimDrag);
  }

  scrubber.addEventListener('input', () => {
    if (duration <= 0) return;
    pauseVideo();
    videoEl.currentTime = Number(scrubber.value) || 0;
    updateTrimUi();
  });

  playBtn.addEventListener('click', () => {
    if (duration <= 0) return;
    if (videoEl.paused) {
      clearPreviewTimer();
      videoEl.playbackRate = Number(speedSel.value) || 1;
      videoEl.play().catch(() => {});
    } else {
      pauseVideo();
    }
  });

  function applyStartWithFollow(nextStart, { seek = true, renderQueue = true } = {}) {
    if (duration <= 0) return;
    const clampedStart = Number(Math.max(0, Math.min(duration - 0.1, nextStart)).toFixed(2));
    const clampedEnd = Number(Math.min(duration, Math.max(clampedStart + 0.1, clampedStart + 2.0)).toFixed(2));
    trimStart = clampedStart;
    trimEnd = clampedEnd;
    if (!zoomActive) {
      enterClipZoom(trimStart, trimEnd);
    } else {
      zoomRangeStart = Math.max(0, Math.min(zoomRangeStart, trimStart - 0.5));
      zoomRangeEnd = Math.min(duration, Math.max(zoomRangeEnd, trimEnd + 0.5));
    }
    if (previewStopTime !== null) previewStopTime = trimEnd;
    if (seek) videoEl.currentTime = trimStart;
    if (autoFind.editingId) {
      const cand = autoFind.candidates.find((c) => c.id === autoFind.editingId);
      if (cand) {
        cand.start = Number(trimStart.toFixed(2));
        cand.end = Number(trimEnd.toFixed(2));
        cand.trimmed = true;
      }
      updateActiveBanner();
      if (renderQueue) renderAutoFindQueue();
    }
    updateTrimUi();
  }

  function applyEndOnly(nextEnd, { seek = true, renderQueue = true } = {}) {
    if (duration <= 0) return;
    if (!zoomActive) {
      const s = Math.max(0, nextEnd - 2.0);
      enterClipZoom(s, nextEnd);
    } else {
      trimEnd = Number(Math.min(duration, Math.max(trimStart + 0.1, nextEnd)).toFixed(2));
      zoomRangeEnd = Math.min(duration, Math.max(zoomRangeEnd, trimEnd + 0.5));
    }
    if (previewStopTime !== null) previewStopTime = trimEnd;
    if (seek) videoEl.currentTime = trimEnd;
    if (autoFind.editingId) {
      const cand = autoFind.candidates.find((c) => c.id === autoFind.editingId);
      if (cand) {
        cand.start = Number(trimStart.toFixed(2));
        cand.end = Number(trimEnd.toFixed(2));
        cand.trimmed = true;
      }
      updateActiveBanner();
      if (renderQueue) renderAutoFindQueue();
    }
    updateTrimUi();
  }

  function shiftStartBy(delta) {
    if (duration <= 0) return;
    pauseVideo();
    const base = zoomActive ? trimStart : (videoEl.currentTime || 0);
    applyStartWithFollow(base + delta, { seek: true });
  }

  function shiftEndBy(delta) {
    if (duration <= 0) return;
    pauseVideo();
    const base = zoomActive ? trimEnd : (videoEl.currentTime || 0);
    applyEndOnly(base + delta, { seek: true });
  }

  setStartBtn.addEventListener('click', () => {
    if (duration <= 0) return;
    applyStartWithFollow(videoEl.currentTime || 0, { seek: false });
    notify(`Start set to ${fmtMinSec(trimStart)} (End +2.0s)`);
  });

  setEndBtn.addEventListener('click', () => {
    if (duration <= 0) return;
    applyEndOnly(videoEl.currentTime || 0, { seek: false });
    notify(`End set to ${fmtMinSec(trimEnd)}`);
  });

  previewTrimBtn.addEventListener('click', () => startTrimPreview(trimStart, trimEnd));

  resetTrimBtn.addEventListener('click', async () => {
    if (duration <= 0) return;
    const prevCand = autoFind.editingId
      ? autoFind.candidates.find((c) => c.id === autoFind.editingId)
      : null;
    if (prevCand && prevCand.trimmed) {
      pauseVideo();
      const prevTime = videoEl.currentTime || 0;
      await refreshCandidateThumb(prevCand);
      await seekVideo(videoEl, prevTime);
    }
    trimStart = 0;
    trimEnd = duration;
    exitClipZoom();
    autoFind.editingId = '';
    updateActiveBanner();
    renderAutoFindQueue();
    updateTrimUi();
  });

  afPrevBtn.addEventListener('click', async () => {
    const visible = getVisibleAutoFindCandidates();
    if (!visible.length) return;
    const idx = visible.findIndex((c) => c.id === autoFind.editingId);
    const targetIdx = idx > 0 ? idx - 1 : 0;
    await loadAutoFindCandidate(visible[targetIdx].id, { scroll: false });
  });

  afNextBtn.addEventListener('click', async () => {
    const visible = getVisibleAutoFindCandidates();
    if (!visible.length) return;
    const idx = visible.findIndex((c) => c.id === autoFind.editingId);
    const targetIdx = idx < 0 ? 0 : Math.min(visible.length - 1, idx + 1);
    await loadAutoFindCandidate(visible[targetIdx].id, { scroll: false });
  });

  afDiscardBtn.addEventListener('click', async () => {
    const id = autoFind.editingId;
    if (!id) return;
    const visibleBefore = getVisibleAutoFindCandidates();
    const curIdx = visibleBefore.findIndex((c) => c.id === id);
    autoFind.candidates = autoFind.candidates.filter((c) => c.id !== id);
    const visibleAfter = getVisibleAutoFindCandidates();
    const nextCand = visibleAfter[curIdx] || visibleAfter[curIdx - 1] || null;
    autoFind.editingId = '';
    if (nextCand) {
      await loadAutoFindCandidate(nextCand.id, { skipPrevThumb: true });
    } else {
      if (duration > 0) {
        trimStart = 0;
        trimEnd = duration;
      }
      exitClipZoom();
      updateActiveBanner();
      updateTrimUi();
      renderAutoFindQueue();
    }
  });

  // Save routine (shared by manual cutter, Auto-Find Quick Save, and bulk Save Selected)
  async function saveWindow({
    startSec,
    endSec,
    saveAsModel = false,
    runAi = false,
    candidateId = '',
    silentFinish = false
  }) {
    if (duration <= 0 || !getActiveSource()) {
      throw new Error('Load a video first.');
    }
    const targetPlayer = saveAsModel ? 'Model / Reference' : resolvePlayerName();
    if (!saveAsModel && !targetPlayer) {
      throw new Error('Choose or enter a player name first.');
    }
    pauseVideo();
    const qCfg = CAPTURE_QUALITY_PRESETS[qualityPreset] || CAPTURE_QUALITY_PRESETS.hd;
    saveStatus.textContent = `Extracting ${qCfg.label}${cropRect ? ' (cropped)' : ''} frames...`;
    const { frames, thumbnail, duration: span } = await extractFramesFromWindow(videoEl, startSec, endSec, {
      frameCount,
      maxW: qCfg.maxW,
      quality: qCfg.quality,
      crop: cropRect,
      onProgress: (i, total) => {
        saveStatus.textContent = `Extracting ${qCfg.label} frame ${i}/${total}...`;
      }
    });
    saveStatus.textContent = 'Saving to Supabase...';
    const matchesContextPlayer = !saveAsModel
      && contextSelectedPlayer
      && targetPlayer.toLowerCase() === contextSelectedPlayer.toLowerCase();
    const phasesForClip = [];
    for (const [phaseKey, absSec] of taggedPhases.entries()) {
      if (absSec >= startSec - 0.05 && absSec <= endSec + 0.05) {
        const relSec = Math.max(0, Math.min(span, absSec - startSec));
        phasesForClip.push({
          phase: phaseKey,
          timestampSec: Number(relSec.toFixed(2)),
          observation: `Coach-tagged ${phaseKey}`
        });
      }
    }
    phasesForClip.sort((a, b) => a.timestampSec - b.timestampSec);

    const result = await createStoredClip({
      playerName: targetPlayer,
      role: roleSel.value,
      dateKey: dateIn.value || getLocalTodayDateKey(),
      sessionTag: tagIn.value.trim(),
      note: noteIn.value.trim(),
      handedness: matchesContextPlayer ? (defaultProfile?.handedness || '') : '',
      style: matchesContextPlayer ? (defaultProfile?.style || '') : '',
      frames,
      thumbnail,
      duration: span,
      saveAsModel,
      phases: phasesForClip
    });

    // Record saved window on the full-video timeline for this source
    if (activeSourceId) {
      const segs = savedSegmentsBySource.get(activeSourceId) || [];
      segs.push({
        start: Number(Math.max(0, startSec).toFixed(2)),
        end: Number(Math.min(duration, endSec).toFixed(2))
      });
      savedSegmentsBySource.set(activeSourceId, segs);
    }

    let nextCandidateId = '';
    if (candidateId) {
      const wasEditing = autoFind.editingId === candidateId;
      const visibleBefore = getVisibleAutoFindCandidates();
      const curIdx = visibleBefore.findIndex((c) => c.id === candidateId);
      autoFind.candidates = autoFind.candidates.filter((c) => c.id !== candidateId);
      if (wasEditing) {
        const visibleAfter = getVisibleAutoFindCandidates();
        const nextCand = visibleAfter[curIdx] || visibleAfter[curIdx - 1] || null;
        if (!silentFinish && !runAi && nextCand) {
          nextCandidateId = nextCand.id;
        }
        autoFind.editingId = '';
        trimStart = 0;
        trimEnd = duration;
        exitClipZoom();
      }
    } else if (!silentFinish) {
      trimStart = 0;
      trimEnd = duration;
      exitClipZoom();
      autoFind.editingId = '';
    }

    if (!silentFinish) {
      noteIn.value = '';
      taggedPhases.clear();
      renderPhaseTagBar();
      if (nextCandidateId) {
        await loadAutoFindCandidate(nextCandidateId, { skipPrevThumb: true });
      } else {
        updateActiveBanner();
        updateTrimUi();
        renderAutoFindQueue();
        if (candidateId && !runAi && getVisibleAutoFindCandidates().length === 0) {
          notify('All Auto-Find clips handled!');
        }
      }
    }

    if (result.isModel) {
      if (typeof onModelClipSaved === 'function') onModelClipSaved(result.modelClip);
      if (!silentFinish) notify('Saved to Ideal Reference Library (untagged)');
    } else {
      if (!playerNames.some((n) => n.toLowerCase() === targetPlayer.toLowerCase())) {
        playerNames = [...playerNames, targetPlayer];
        syncPlayerOptions(targetPlayer);
      }
      if (typeof onClipSaved === 'function') {
        await onClipSaved(result.clip, frames, { runAi, silent: silentFinish });
      }
      if (!silentFinish && !runAi) notify(`Saved clip for ${targetPlayer}`);
    }
    return result;
  }

  async function handleSaveClick({ saveAsModel = false, runAi = false }) {
    if (busy) return;
    if (!saveAsModel && !requirePlayerOrPrompt()) return;
    busy = true;
    updateControlsEnabled();
    try {
      await saveWindow({
        startSec: trimStart,
        endSec: trimEnd,
        saveAsModel,
        runAi,
        candidateId: autoFind.editingId
      });
      saveStatus.textContent = saveAsModel ? 'Saved to Ideal Library.' : 'Saved to Storage.';
    } catch (err) {
      saveStatus.textContent = `Save failed: ${err.message}`;
      notify(`Save failed: ${err.message}`);
    } finally {
      busy = false;
      updateControlsEnabled();
      renderAutoFindQueue();
    }
  }

  saveBtn.addEventListener('click', () => handleSaveClick({ saveAsModel: false, runAi: false }));
  saveAiBtn.addEventListener('click', () => handleSaveClick({ saveAsModel: false, runAi: true }));
  saveModelBtn.addEventListener('click', () => handleSaveClick({ saveAsModel: true, runAi: false }));

  // Auto-Find scanning
  afScanBtn.addEventListener('click', async () => {
    const src = getActiveSource();
    if (!src || duration <= 0 || autoFind.scanning || busy) return;
    pauseVideo();
    autoFind.scanning = true;
    autoFind.cancelled = false;
    autoFind.candidates = [];
    autoFind.totalScanned = 0;
    autoFind.editingId = '';
    autoFind.sourceId = src.id;
    updateActiveBanner();
    renderAutoFindQueue();
    updateControlsEnabled();

    try {
      let peaks = [];
      let driftNote = '';
      if (autoFind.mode === 'audio') {
        const res = await detectAudioSpikesFromFile(src.file, duration, {
          sens: autoFind.sens,
          minGapSec: autoFind.minGapSec,
          onStatus: (msg) => { afStatus.textContent = msg; }
        });
        peaks = res.peaks;
        driftNote = res.driftNote || '';
      } else {
        peaks = await detectMotionBurstsFromVideo(videoEl, duration, {
          sens: autoFind.sens,
          minGapSec: autoFind.minGapSec,
          isCancelled: () => autoFind.cancelled,
          onStatus: (msg) => { afStatus.textContent = msg; }
        });
      }

      if (autoFind.cancelled) {
        afStatus.textContent = 'Scan cancelled.';
        return;
      }
      if (!peaks.length) {
        afStatus.textContent = `No candidates found${driftNote}. Try higher sensitivity or switch detection mode.`;
        return;
      }

      // Compute frozen confidence percentage relative to peak score at scan time
      const maxScore = Math.max(...peaks.map((p) => p.score), 0.0001);
      const minScore = Math.min(...peaks.map((p) => p.score));
      const scoreSpan = maxScore - minScore;

      const cands = [];
      for (let i = 0; i < peaks.length; i++) {
        if (autoFind.cancelled) break;
        const p = peaks[i];
        const s = Math.max(0, p.time - autoFind.beforeSec);
        const e = Math.min(duration, p.time + autoFind.afterSec);
        const confPct = scoreSpan > 0.0001
          ? Math.round(35 + ((p.score - minScore) / scoreSpan) * 64)
          : 80;
        afStatus.textContent = `Capturing thumbnails ${i + 1}/${peaks.length}...`;
        const thumb = await captureFrameThumb(videoEl, p.time, { maxW: 240, quality: 0.68 });
        cands.push({
          id: `af_${Date.now()}_${i}`,
          seqNum: i + 1,
          peakTime: p.time,
          start: Number(s.toFixed(2)),
          end: Number(e.toFixed(2)),
          score: p.score,
          confPct,
          mode: autoFind.mode,
          thumb,
          checked: false,
          trimmed: false
        });
      }

      if (autoFind.cancelled) {
        afStatus.textContent = 'Scan cancelled.';
        return;
      }
      autoFind.candidates = cands;
      autoFind.totalScanned = cands.length;
      afStatus.textContent = `Found ${cands.length} candidate${cands.length === 1 ? '' : 's'}${driftNote}. Clip #1 loaded above for quick review.`;
      await loadAutoFindCandidate(cands[0].id, { scroll: true, skipPrevThumb: true });
    } catch (err) {
      afStatus.textContent = `Scan failed: ${err.message}`;
      notify(`Auto-Find failed: ${err.message}`);
    } finally {
      autoFind.scanning = false;
      updateControlsEnabled();
    }
  });

  afCancelBtn.addEventListener('click', () => {
    autoFind.cancelled = true;
    afStatus.textContent = 'Cancelling scan...';
  });

  function renderAutoFindQueue() {
    afGrid.innerHTML = '';
    renderTimelineOverview();
    updateActiveBanner();
    if (!autoFind.totalScanned && !autoFind.candidates.length) {
      afQueueBar.style.display = 'none';
      return;
    }
    afQueueBar.style.display = '';
    const visible = autoFind.candidates.filter((c) => c.confPct >= autoFind.minConf);
    const hiddenCount = autoFind.candidates.length - visible.length;
    afQueueCount.textContent = hiddenCount > 0
      ? `${autoFind.candidates.length} remaining · ${autoFind.totalScanned} found (${hiddenCount} hidden)`
      : `${autoFind.candidates.length} remaining · ${autoFind.totalScanned} found`;
    afShowAllBtn.style.display = hiddenCount > 0 ? '' : 'none';

    const checkedCount = autoFind.candidates.filter((c) => c.checked).length;
    afDelSelBtn.disabled = checkedCount === 0 || busy;
    afSaveSelBtn.disabled = checkedCount === 0 || busy;
    afSaveSelBtn.textContent = checkedCount > 0 ? `Save Selected (${checkedCount})` : 'Save Selected';

    if (!visible.length) {
      afGrid.appendChild(
        el(
          'div',
          'empty-box',
          autoFind.candidates.length
            ? 'All remaining clips are hidden by the confidence filter. Click Show All to view them.'
            : 'All Auto-Find candidates have been handled.'
        )
      );
      return;
    }

    for (const c of visible) {
      const card = el('article', `autofind-card${c.id === autoFind.editingId ? ' editing' : ''}`);
      const thumbWrap = el('div', 'autofind-thumb');
      if (c.thumb) {
        const img = document.createElement('img');
        img.src = c.thumb;
        img.alt = `Candidate #${c.seqNum}`;
        thumbWrap.appendChild(img);
      }
      const badge = el('span', 'autofind-badge', `#${c.seqNum} · ${c.confPct}%`);
      thumbWrap.appendChild(badge);
      if (c.id === autoFind.editingId) {
        thumbWrap.appendChild(el('span', 'autofind-editing-pill', c.trimmed ? 'EDITING · TRIMMED' : 'EDITING'));
      } else if (c.trimmed) {
        thumbWrap.appendChild(el('span', 'autofind-trimmed-pill', 'TRIMMED'));
      }

      const body = el('div', 'autofind-body');
      const topRow = el('div', 'autofind-top');
      const chkLabel = el('label', 'split-check-label');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = c.checked;
      chk.addEventListener('change', () => {
        c.checked = chk.checked;
        const cnt = autoFind.candidates.filter((x) => x.checked).length;
        afDelSelBtn.disabled = cnt === 0 || busy;
        afSaveSelBtn.disabled = cnt === 0 || busy;
        afSaveSelBtn.textContent = cnt > 0 ? `Save Selected (${cnt})` : 'Save Selected';
      });
      chkLabel.append(chk, el('span', 'split-sync-badge', `${fmtMinSec(c.start)} - ${fmtMinSec(c.end)}`));
      const xBtn = el('button', 'flag-pill-x', '×');
      xBtn.type = 'button';
      xBtn.title = 'Remove candidate';
      xBtn.addEventListener('click', async () => {
        const visibleBefore = getVisibleAutoFindCandidates();
        const curIdx = visibleBefore.findIndex((x) => x.id === c.id);
        const wasEditing = autoFind.editingId === c.id;
        autoFind.candidates = autoFind.candidates.filter((x) => x.id !== c.id);
        const visibleAfter = getVisibleAutoFindCandidates();
        const nextCand = visibleAfter[curIdx] || visibleAfter[curIdx - 1] || null;
        if (wasEditing) autoFind.editingId = '';
        if (nextCand) {
          await loadAutoFindCandidate(nextCand.id, { scroll: false, skipPrevThumb: wasEditing });
        } else {
          if (duration > 0) {
            trimStart = 0;
            trimEnd = duration;
          }
          exitClipZoom();
          autoFind.editingId = '';
          updateActiveBanner();
          updateTrimUi();
          renderAutoFindQueue();
        }
      });
      topRow.append(chkLabel, xBtn);

      const actRow = el('div', 'btn-group');

      if (c.id === autoFind.editingId) {
        const editingBtn = el('button', 'btn btn-primary', 'Editing Above ↑');
        editingBtn.type = 'button';
        editingBtn.addEventListener('click', () => {
          cutterPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        actRow.append(editingBtn);
      } else {
        const loadBtn = el('button', 'btn', 'Load & Trim');
        loadBtn.type = 'button';
        loadBtn.addEventListener('click', () => loadAutoFindCandidate(c.id, { scroll: true }));

        const qSaveBtn = el('button', 'btn btn-save-primary autofind-qsave-btn', c.trimmed ? 'Save Trimmed' : 'Quick Save');
        qSaveBtn.type = 'button';
        qSaveBtn.disabled = busy;
        qSaveBtn.addEventListener('click', async () => {
          if (busy) return;
          if (!requirePlayerOrPrompt()) return;
          busy = true;
          updateControlsEnabled();
          try {
            await saveWindow({
              startSec: c.start,
              endSec: c.end,
              saveAsModel: false,
              runAi: false,
              candidateId: c.id
            });
            saveStatus.textContent = `Saved Auto-Find #${c.seqNum}.`;
          } catch (err) {
            saveStatus.textContent = `Save failed: ${err.message}`;
            notify(`Quick Save failed: ${err.message}`);
          } finally {
            busy = false;
            updateControlsEnabled();
            renderAutoFindQueue();
          }
        });

        actRow.append(loadBtn, qSaveBtn);
      }
      body.append(topRow, actRow);
      card.append(thumbWrap, body);
      afGrid.appendChild(card);
    }
  }

  afSelAllBtn.addEventListener('click', () => {
    for (const c of autoFind.candidates) {
      if (c.confPct >= autoFind.minConf) c.checked = true;
    }
    renderAutoFindQueue();
  });

  afSelNoneBtn.addEventListener('click', () => {
    for (const c of autoFind.candidates) c.checked = false;
    renderAutoFindQueue();
  });

  afDelSelBtn.addEventListener('click', async () => {
    const visibleBefore = getVisibleAutoFindCandidates();
    const editingIdx = visibleBefore.findIndex((c) => c.id === autoFind.editingId);
    const removedEditing = autoFind.candidates.some((c) => c.checked && c.id === autoFind.editingId);
    autoFind.candidates = autoFind.candidates.filter((c) => !c.checked);
    if (removedEditing) {
      autoFind.editingId = '';
      const visibleAfter = getVisibleAutoFindCandidates();
      const nextCand = visibleAfter[editingIdx] || visibleAfter[editingIdx - 1] || visibleAfter[0] || null;
      if (nextCand) {
        await loadAutoFindCandidate(nextCand.id, { scroll: false, skipPrevThumb: true });
      } else {
        if (duration > 0) {
          trimStart = 0;
          trimEnd = duration;
        }
        exitClipZoom();
        updateActiveBanner();
        updateTrimUi();
        renderAutoFindQueue();
      }
      return;
    }
    renderAutoFindQueue();
  });

  afSaveSelBtn.addEventListener('click', async () => {
    const targets = autoFind.candidates.filter((c) => c.checked);
    if (!targets.length || busy) return;
    const targetPlayer = requirePlayerOrPrompt();
    if (!targetPlayer) return;
    busy = true;
    updateControlsEnabled();
    let saved = 0;
    let failed = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        const c = targets[i];
        afStatus.textContent = `Saving selected ${i + 1}/${targets.length} (#${c.seqNum})...`;
        try {
          await saveWindow({
            startSec: c.start,
            endSec: c.end,
            saveAsModel: false,
            runAi: false,
            candidateId: c.id,
            silentFinish: true
          });
          saved += 1;
        } catch (err) {
          failed += 1;
          notify(`Failed #${c.seqNum}: ${err.message}`);
        }
        renderAutoFindQueue();
      }
      updateActiveBanner();
      updateTrimUi();
      const msg = `Saved ${saved} clip${saved === 1 ? '' : 's'} for ${targetPlayer}${failed ? ` (${failed} failed)` : ''}.`;
      saveStatus.textContent = msg;
      afStatus.textContent = msg;
      notify(msg);
    } finally {
      busy = false;
      updateControlsEnabled();
      renderAutoFindQueue();
    }
  });

  // Public API
  function setContext({ state } = {}) {
    if (!state) return;
    playerNames = Array.isArray(state.players) ? state.players.map((p) => p.name).filter(Boolean) : [];
    defaultProfile = state.workspace?.profile || null;
    contextSelectedPlayer = state.selectedPlayer || '';
    if (!hasInitializedDefaults && (state.selectedPlayer || playerNames.length)) {
      hasInitializedDefaults = true;
      syncPlayerOptions();
      if (state.discipline === 'bowling' || state.discipline === 'batting') {
        roleSel.value = state.discipline;
      }
      if (state.selectedDate && state.selectedDate !== 'all' && !saveDateUserEdited && !activeSourceId) {
        dateIn.value = state.selectedDate;
      }
    } else {
      syncPlayerOptions();
    }
    updateControlsEnabled();
  }

  // Initial sync
  syncPlayerOptions();
  updateTrimUi();
  updateControlsEnabled();

  return {
    setContext,
    pause: pauseVideo
  };
}
