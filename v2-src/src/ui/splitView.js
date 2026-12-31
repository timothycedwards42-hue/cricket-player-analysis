import { getIdealClipAutoLabel, SHOT_LABELS, ANGLE_LABELS } from '../data/idealCatalog.js';
import {
  DRAW_TOOL_DEFS,
  DRAW_COLORS,
  DRAW_WIDTHS,
  mapViewportNormToImageNorm,
  pickRecorderMime,
  drawAnnotationShape,
  drawPendingAngle
} from './canvasDraw.js';
import { getCommentAuthor } from './commentThread.js';

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function fitCanvas(wrapEl, canvasEl, img, layoutMode = 'side', pickersCollapsed = false) {
  if (!wrapEl || !canvasEl || !img || !img.naturalWidth) return;
  const maxW = wrapEl.clientWidth;
  let vhFrac = pickersCollapsed ? 0.78 : 0.72;
  if (layoutMode === 'overlay') vhFrac = pickersCollapsed ? 0.80 : 0.74;
  else if (layoutMode === 'stack') vhFrac = pickersCollapsed ? 0.48 : 0.43;
  const maxH = Math.max(220, Math.round(window.innerHeight * vhFrac) - 2);
  if (!maxW || !maxH) return;
  const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
  canvasEl.style.width = `${Math.floor(img.naturalWidth * scale)}px`;
  canvasEl.style.height = `${Math.floor(img.naturalHeight * scale)}px`;
}

function formatFrameBadge(frames, idx, zoom = 1) {
  if (!frames.length) return 'No frames';
  const f = frames[idx];
  const ts = f?.timestampSec !== null && f?.timestampSec !== undefined ? `${f.timestampSec.toFixed(2)}s` : '';
  const zTxt = zoom > 1 ? ` · ${zoom}x` : '';
  return `F${idx + 1}/${frames.length}${ts ? ` · ${ts}` : ''}${zTxt}`;
}

export function createSplitView(container, {
  fetchFrames,
  onLeftClipChange,
  onBackToStudio,
  onSaveRecording,
  onLiveSplitChange,
  onLiveLaser,
  onToast
}) {
  const s = {
    appState: null,
    mode: 'side', // 'side' | 'stack' | 'overlay'
    pickersCollapsed: false,
    overlayMode: 'blend', // 'blend' | 'curtain'
    overlayOpacity: 0.5,
    overlayCurtain: 0.5,
    overlayScale: 1,
    overlayShiftX: 0,
    overlayShiftY: 0,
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
    keyTarget: 'both', // 'left' | 'both' | 'right'
    leftSearch: '',
    leftSessionOnly: false,
    leftId: '',
    leftLabel: '',
    leftFrames: [],
    leftIdx: 0,
    leftImg: null,
    leftLoading: false,
    leftZoom: 1,
    leftPanX: 0.5,
    leftPanY: 0.5,
    rightSource: 'models', // 'models' | 'player' | 'all'
    rightSearch: '',
    rightId: '',
    rightLabel: '',
    rightFrames: [],
    rightIdx: 0,
    rightImg: null,
    rightLoading: false,
    rightZoom: 1,
    rightPanX: 0.5,
    rightPanY: 0.5,
    drawMode: false,
    drawTool: 'pen', // 'pen' | 'line' | 'arrow' | 'circle' | 'plumb' | 'angle'
    drawColor: '#38bdf8',
    drawWidth: 1.5,
    drawScope: 'all', // 'all' | 'frame'
    drawings: [],
    drawing: false,
    draftShape: null,
    pendingAngle: [],
    pendingSurface: '',
    hoverPoint: null,
    hoverSurface: '',
    rec: {
      active: false,
      recorder: null,
      chunks: [],
      mic: null,
      stream: null,
      compCanvas: null,
      compCtx: null,
      timer: null,
      paintTimer: null,
      startMs: 0,
      withAudio: false
    },
    pendingRec: null
  };

  const leftImgCache = new Map();
  const rightImgCache = new Map();
  let leftSearchTimer = null;
  let rightSearchTimer = null;
  let observers = [];
  let refs = {};
  let laserMode = false;
  let localLaser = null;
  let remoteLaser = null;
  let remoteLaserTimer = null;
  let applyingRemote = false;
  let pendingLeftIdx = null;
  let pendingRightIdx = null;
  let leftClipToken = 0;
  let rightClipToken = 0;
  let leftFrameToken = 0;
  let rightFrameToken = 0;
  let lastPlayerName = '';

  function drawLaserOnCtx(ctx, w, h, laser, surface) {
    if (!laser || !laser.active || laser.surface !== surface) return;
    const lx = laser.x * w;
    const ly = laser.y * h;
    ctx.save();
    const haloR = Math.max(12, Math.round(Math.min(w, h) * 0.022));
    const coreR = Math.max(5, Math.round(Math.min(w, h) * 0.008));
    ctx.beginPath();
    ctx.arc(lx, ly, haloR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.32)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lx, ly, coreR, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lx, ly, Math.max(2, coreR * 0.45), 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    if (laser.author) {
      const label = String(laser.author);
      const fs = Math.max(11, Math.round(Math.min(w, h) * 0.019));
      ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, sans-serif`;
      const tw = ctx.measureText(label).width;
      const px = 6;
      const py = 2;
      const bx = Math.max(4, Math.min(w - tw - px * 2 - 4, lx + haloR + 6));
      const by = Math.max(4, Math.min(h - fs - py * 2 - 4, ly - fs / 2 - py));
      ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
      ctx.fillRect(bx, by, tw + px * 2, fs + py * 2);
      ctx.fillStyle = '#fecaca';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, bx + px, by + py);
    }
    ctx.restore();
  }

  function getLiveState() {
    return {
      mode: s.mode,
      pickersCollapsed: s.pickersCollapsed,
      leftId: s.leftId,
      rightId: s.rightId,
      leftIdx: s.leftIdx,
      rightIdx: s.rightIdx,
      leftZoom: s.leftZoom,
      leftPanX: s.leftPanX,
      leftPanY: s.leftPanY,
      rightZoom: s.rightZoom,
      rightPanX: s.rightPanX,
      rightPanY: s.rightPanY,
      overlayMode: s.overlayMode,
      overlayOpacity: s.overlayOpacity,
      overlayCurtain: s.overlayCurtain,
      overlayScale: s.overlayScale,
      overlayShiftX: s.overlayShiftX,
      overlayShiftY: s.overlayShiftY,
      drawings: s.drawings
    };
  }

  function emitLiveSplit(immediate = false) {
    if (applyingRemote) return;
    onLiveSplitChange?.(getLiveState(), immediate);
  }

  function drawAnnotationsForSurface(ctx, w, h, surface) {
    if (!ctx || !w || !h) return;
    for (const d of s.drawings) {
      if (d.surface !== surface) continue;
      if (surface === 'left' && d.frameIdx !== null && d.frameIdx !== undefined && d.frameIdx !== s.leftIdx) continue;
      if (surface === 'right' && d.frameIdx !== null && d.frameIdx !== undefined && d.frameIdx !== s.rightIdx) continue;
      if (surface === 'overlay') {
        if (d.frameIdx !== null && d.frameIdx !== undefined && d.frameIdx !== s.leftIdx) continue;
        if (d.rightFrameIdx !== null && d.rightFrameIdx !== undefined && d.rightFrameIdx !== s.rightIdx) continue;
      }
      drawAnnotationShape(ctx, w, h, d, false);
    }
    if (s.draftShape && s.draftShape.surface === surface) {
      drawAnnotationShape(ctx, w, h, s.draftShape, true);
    }
    if (s.pendingSurface === surface && s.pendingAngle.length) {
      drawPendingAngle(ctx, w, h, s.pendingAngle, s.hoverSurface === surface ? s.hoverPoint : null, s.drawColor, s.drawWidth);
    }
  }

  function redrawSurface(surface) {
    if (surface === 'overlay') drawOverlay();
    else if (surface === 'left') drawPane('left');
    else if (surface === 'right') drawPane('right');
  }

  function buildScopeFields(surface) {
    if (s.drawScope !== 'frame') return { frameIdx: null, rightFrameIdx: null };
    if (surface === 'left') return { frameIdx: s.leftIdx, rightFrameIdx: null };
    if (surface === 'right') return { frameIdx: s.rightIdx, rightFrameIdx: null };
    return { frameIdx: s.leftIdx, rightFrameIdx: s.rightIdx };
  }

  function getNormCanvasPos(cv, ev, surface = '') {
    const rect = cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    const v = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
    if (surface === 'left') return mapViewportNormToImageNorm(u, v, s.leftZoom, s.leftPanX, s.leftPanY);
    if (surface === 'right') return mapViewportNormToImageNorm(u, v, s.rightZoom, s.rightPanX, s.rightPanY);
    return { x: u, y: v };
  }

  function commitDrawDraft() {
    if (!s.drawing || !s.draftShape) return;
    const d = s.draftShape;
    const surf = d.surface;
    const z = surf === 'left' ? Math.max(1, s.leftZoom) : (surf === 'right' ? Math.max(1, s.rightZoom) : 1);
    const minDist = 0.005 / z;
    const valid = d.type === 'pen'
      ? (Array.isArray(d.points) && d.points.length >= 2)
      : (Math.hypot((d.x2 ?? d.x1) - d.x1, (d.y2 ?? d.y1) - d.y1) > minDist);
    s.drawing = false;
    s.draftShape = null;
    if (valid) {
      s.drawings.push(d);
      emitLiveSplit(true);
    }
    redrawSurface(surf);
  }

  function handleDrawPointer(surface, cv, ev, phase) {
    if (phase === 'leave') {
      if (s.hoverSurface === surface && s.hoverPoint) {
        s.hoverPoint = null;
        s.hoverSurface = '';
        redrawSurface(surface);
      }
      return false;
    }
    if (!s.drawMode || laserMode) return false;
    if (phase === 'up' || phase === 'cancel') {
      commitDrawDraft();
      return true;
    }
    const p = getNormCanvasPos(cv, ev, surface);
    if (!p) return true;
    if (phase === 'down') {
      if (s.drawTool === 'plumb') {
        s.drawings.push({
          surface,
          type: 'plumb',
          x1: p.x,
          color: s.drawColor,
          widthMul: s.drawWidth,
          ...buildScopeFields(surface)
        });
        redrawSurface(surface);
        emitLiveSplit(true);
        return true;
      }
      if (s.drawTool === 'angle') {
        if (s.pendingSurface && s.pendingSurface !== surface) {
          s.pendingAngle = [];
        }
        s.pendingSurface = surface;
        s.pendingAngle.push(p);
        if (s.pendingAngle.length === 3) {
          s.drawings.push({
            surface,
            type: 'angle',
            points: [...s.pendingAngle],
            color: s.drawColor,
            widthMul: s.drawWidth,
            ...buildScopeFields(surface)
          });
          s.pendingAngle = [];
          s.pendingSurface = '';
          s.hoverPoint = null;
          s.hoverSurface = '';
          emitLiveSplit(true);
        }
        redrawSurface(surface);
        return true;
      }
      try { cv.setPointerCapture(ev.pointerId); } catch {}
      s.drawing = true;
      if (s.drawTool === 'pen') {
        s.draftShape = {
          surface,
          type: 'pen',
          points: [p],
          color: s.drawColor,
          widthMul: s.drawWidth,
          ...buildScopeFields(surface)
        };
      } else {
        s.draftShape = {
          surface,
          type: s.drawTool,
          x1: p.x,
          y1: p.y,
          x2: p.x,
          y2: p.y,
          color: s.drawColor,
          widthMul: s.drawWidth,
          ...buildScopeFields(surface)
        };
      }
      redrawSurface(surface);
      return true;
    }
    if (phase === 'move') {
      if (s.drawTool === 'angle' && s.pendingSurface === surface && s.pendingAngle.length > 0) {
        s.hoverPoint = p;
        s.hoverSurface = surface;
        redrawSurface(surface);
        return true;
      }
      if (!s.drawing || !s.draftShape || s.draftShape.surface !== surface) return false;
      if (s.draftShape.type === 'pen') s.draftShape.points.push(p);
      else {
        s.draftShape.x2 = p.x;
        s.draftShape.y2 = p.y;
      }
      redrawSurface(surface);
      return true;
    }
    return false;
  }

  function drawContainIntoBox(dstCtx, srcCanvas, x, y, boxW, boxH) {
    if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return;
    const scale = Math.min(boxW / srcCanvas.width, boxH / srcCanvas.height);
    const dw = srcCanvas.width * scale;
    const dh = srcCanvas.height * scale;
    dstCtx.drawImage(srcCanvas, x + (boxW - dw) / 2, y + (boxH - dh) / 2, dw, dh);
  }

  function paintCompositeFrame() {
    const cv = s.rec.compCanvas;
    const ctx = s.rec.compCtx;
    if (!cv || !ctx) return;
    const W = cv.width;
    const H = cv.height;
    const barH = 34;

    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, W, H);

    // Top caption bar
    ctx.fillStyle = 'rgba(15, 22, 34, 0.96)';
    ctx.fillRect(0, 0, W, barH);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.fillRect(0, barH - 1, W, 1);

    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textBaseline = 'middle';
    const lTag = `${s.leftLabel || s.appState?.selectedPlayer || 'Left'}${s.leftFrames.length ? ` (F${s.leftIdx + 1}/${s.leftFrames.length})` : ''}`;
    const rTag = `${s.rightLabel || 'Reference'}${s.rightFrames.length ? ` (F${s.rightIdx + 1}/${s.rightFrames.length})` : ''}`;
    const caption = s.mode === 'overlay'
      ? `Overlay (${s.overlayMode === 'curtain' ? 'Curtain' : 'Blend'}) · L: ${lTag}  |  R: ${rTag}`
      : `L: ${lTag}  vs  R: ${rTag}`;
    ctx.textAlign = 'left';
    ctx.fillText(caption.slice(0, 128), 12, barH / 2);

    if (s.mode === 'overlay') {
      drawContainIntoBox(ctx, refs.overlayCanvas, 8, barH + 4, W - 16, H - barH - 8);
    } else if (s.mode === 'stack') {
      const halfH = Math.floor((H - barH - 12) / 2);
      drawContainIntoBox(ctx, refs.leftCanvas, 8, barH + 4, W - 16, halfH);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.fillRect(0, barH + 5 + halfH, W, 2);
      drawContainIntoBox(ctx, refs.rightCanvas, 8, barH + 8 + halfH, W - 16, halfH);
    } else {
      const halfW = Math.floor((W - 20) / 2);
      drawContainIntoBox(ctx, refs.leftCanvas, 8, barH + 4, halfW, H - barH - 8);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.fillRect(halfW + 9, barH + 4, 2, H - barH - 8);
      drawContainIntoBox(ctx, refs.rightCanvas, halfW + 12, barH + 4, halfW, H - barH - 8);
    }
  }

  function updateRecordButtons() {
    if (!refs.screenBtn && !refs.voiceBtn) return;
    if (!s.rec.active) {
      if (refs.screenBtn) {
        refs.screenBtn.textContent = 'Screen Record';
        refs.screenBtn.classList.remove('btn-active');
      }
      if (refs.voiceBtn) {
        refs.voiceBtn.textContent = 'Voiceover';
        refs.voiceBtn.classList.remove('btn-active');
      }
      return;
    }
    const sec = Math.floor((Date.now() - s.rec.startMs) / 1000);
    const m = Math.floor(sec / 60);
    const activeBtn = s.rec.withAudio ? refs.voiceBtn : refs.screenBtn;
    if (activeBtn) {
      activeBtn.textContent = `Stop (${m}:${String(sec % 60).padStart(2, '0')})`;
      activeBtn.classList.add('btn-active');
    }
  }

  function stopRecording() {
    if (!s.rec.active) return;
    s.rec.active = false;
    if (s.rec.timer) {
      clearInterval(s.rec.timer);
      s.rec.timer = null;
    }
    if (s.rec.paintTimer) {
      clearInterval(s.rec.paintTimer);
      s.rec.paintTimer = null;
    }
    try {
      if (s.rec.recorder && s.rec.recorder.state !== 'inactive') s.rec.recorder.stop();
    } catch {}
    if (s.rec.mic) {
      s.rec.mic.getTracks().forEach((t) => t.stop());
      s.rec.mic = null;
    }
    if (s.rec.stream) {
      s.rec.stream.getTracks().forEach((t) => t.stop());
      s.rec.stream = null;
    }
    updateRecordButtons();
  }

  async function toggleRecording(withAudio) {
    if (s.rec.active) {
      stopRecording();
      return;
    }
    if (!s.leftFrames.length && !s.rightFrames.length) {
      onToast?.('Load at least one clip with frames before recording.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      onToast?.('Recording is not supported in this browser.');
      return;
    }
    let micStream = null;
    if (withAudio) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        onToast?.(`Microphone blocked: ${err.message}`);
        return;
      }
    }
    const compCanvas = document.createElement('canvas');
    compCanvas.width = 1280;
    compCanvas.height = 720;
    const compCtx = compCanvas.getContext('2d');
    s.rec.compCanvas = compCanvas;
    s.rec.compCtx = compCtx;
    paintCompositeFrame();

    const stream = compCanvas.captureStream(24);
    const tracks = [...stream.getVideoTracks()];
    if (micStream) tracks.push(...micStream.getAudioTracks());
    const combined = new MediaStream(tracks);
    const { mimeType, ext } = pickRecorderMime();

    let recorder;
    try {
      const opts = mimeType
        ? (withAudio
            ? { mimeType, videoBitsPerSecond: 1200000, audioBitsPerSecond: 64000 }
            : { mimeType, videoBitsPerSecond: 1200000 })
        : undefined;
      try {
        recorder = opts ? new MediaRecorder(combined, opts) : new MediaRecorder(combined);
      } catch {
        recorder = mimeType ? new MediaRecorder(combined, { mimeType }) : new MediaRecorder(combined);
      }
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      if (micStream) micStream.getTracks().forEach((t) => t.stop());
      onToast?.(`Could not start recorder: ${err.message}`);
      return;
    }

    s.rec.active = true;
    s.rec.recorder = recorder;
    s.rec.chunks = [];
    s.rec.mic = micStream;
    s.rec.stream = stream;
    s.rec.startMs = Date.now();
    s.rec.withAudio = withAudio;

    // Disable layout switch buttons while recording to prevent canvas teardown
    if (refs.modeBtns) {
      refs.modeBtns.forEach((b) => {
        b.disabled = true;
        b.title = 'Stop recording before switching layout';
      });
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) s.rec.chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(s.rec.chunks, { type: mimeType || 'video/webm' });
      if (s.pendingRec?.url) {
        try { URL.revokeObjectURL(s.pendingRec.url); } catch {}
      }
      const url = URL.createObjectURL(blob);
      const durationSec = Math.max(1, Math.round((Date.now() - s.rec.startMs) / 1000));
      const pSlug = String(s.appState?.selectedPlayer || 'split').replace(/[^a-z0-9_-]+/gi, '_');
      const fileName = `${pSlug}-split-${withAudio ? 'voiceover' : 'screen-record'}-${new Date().toISOString().slice(0, 10)}.${ext}`;
      const leftShort = String(s.leftLabel || s.appState?.selectedPlayer || 'Clip').split('·')[0].trim().slice(0, 26);
      const rightShort = String(s.rightLabel || 'Ref').split('·')[0].trim().slice(0, 26);
      s.pendingRec = {
        blob,
        url,
        fileName,
        mimeType: mimeType || 'video/webm',
        ext,
        withAudio,
        durationSec,
        title: `Split · ${leftShort} vs ${rightShort}`,
        visibility: 'player',
        saving: false
      };
      onToast?.(`Split ${withAudio ? 'Voiceover' : 'Screen Record'} ready (${durationSec}s) — preview & save above.`);
      render();
    };

    recorder.start(250);
    s.rec.paintTimer = setInterval(paintCompositeFrame, 42);
    updateRecordButtons();
    s.rec.timer = setInterval(updateRecordButtons, 500);
  }

  function clearObservers() {
    observers.forEach((o) => o.disconnect());
    observers = [];
  }

  function updatePaneTitle(side) {
    if (side === 'left' && refs.leftTitle) {
      refs.leftTitle.textContent = s.leftLabel
        ? `Left · ${s.leftLabel}`
        : `Left · ${s.appState?.selectedPlayer || 'Player Clip'}`;
      refs.leftTitle.title = refs.leftTitle.textContent;
    } else if (side === 'right' && refs.rightTitle) {
      refs.rightTitle.textContent = s.rightLabel
        ? `Right · ${s.rightLabel}`
        : 'Right · Reference';
      refs.rightTitle.title = refs.rightTitle.textContent;
    }
  }

  function getCropRect(img, zoom, panX, panY) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const z = Math.max(1, zoom || 1);
    const sw = iw / z;
    const sh = ih / z;
    const sx = clamp(panX * iw - sw / 2, 0, Math.max(0, iw - sw));
    const sy = clamp(panY * ih - sh / 2, 0, Math.max(0, ih - sh));
    return { iw, ih, z, sx, sy, sw, sh };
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
        const clamped = clamp(s.syncPos, minOff, maxOff);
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
    const isLeft = side === 'left';
    const wrap = isLeft ? refs.leftWrap : refs.rightWrap;
    const cv = isLeft ? refs.leftCanvas : refs.rightCanvas;
    const img = isLeft ? s.leftImg : s.rightImg;
    const badge = isLeft ? refs.leftBadge : refs.rightBadge;
    const frames = isLeft ? s.leftFrames : s.rightFrames;
    const idx = isLeft ? s.leftIdx : s.rightIdx;
    const loading = isLeft ? s.leftLoading : s.rightLoading;
    const zoom = isLeft ? s.leftZoom : s.rightZoom;
    const panX = isLeft ? s.leftPanX : s.rightPanX;
    const panY = isLeft ? s.leftPanY : s.rightPanY;

    if (badge) badge.textContent = loading ? 'Loading...' : formatFrameBadge(frames, idx, zoom);
    if (cv) {
      cv.classList.toggle('drawing', !laserMode && s.drawMode);
      cv.classList.toggle('pannable', !laserMode && !s.drawMode && zoom > 1);
      cv.classList.toggle('laser', laserMode);
    }
    if (!cv || !img || !img.naturalWidth) {
      if (cv) {
        const emptyCtx = cv.getContext('2d');
        if (emptyCtx && cv.width && cv.height) emptyCtx.clearRect(0, 0, cv.width, cv.height);
      }
      return;
    }

    const { iw, ih, sx, sy, sw, sh } = getCropRect(img, zoom, panX, panY);
    if (cv.width !== iw || cv.height !== ih) {
      cv.width = iw;
      cv.height = ih;
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, iw, ih);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, iw, ih);
    const surf = isLeft ? 'split-left' : 'split-right';
    ctx.save();
    if (sw < iw || sh < ih) {
      ctx.scale(iw / sw, ih / sh);
      ctx.translate(-sx, -sy);
    }
    drawAnnotationsForSurface(ctx, iw, ih, isLeft ? 'left' : 'right');
    ctx.restore();
    drawLaserOnCtx(ctx, iw, ih, localLaser, surf);
    drawLaserOnCtx(ctx, iw, ih, remoteLaser, surf);
    fitCanvas(wrap, cv, img, s.mode, s.pickersCollapsed);
  }

  function drawOverlay() {
    const cv = refs.overlayCanvas;
    const wrap = refs.overlayWrap;
    const badge = refs.overlayBadge;
    if (badge) {
      badge.textContent = `L: ${formatFrameBadge(s.leftFrames, s.leftIdx)}  |  R: ${formatFrameBadge(s.rightFrames, s.rightIdx)}`;
    }
    if (!cv) return;
    cv.classList.toggle('drawing', !laserMode && s.drawMode);
    cv.classList.toggle('curtain', !laserMode && !s.drawMode && s.overlayMode === 'curtain');
    cv.classList.toggle('pannable', !laserMode && !s.drawMode && s.overlayMode === 'blend');
    cv.classList.toggle('laser', laserMode);

    const baseImg = s.leftImg?.naturalWidth ? s.leftImg : s.rightImg;
    if (!baseImg || !baseImg.naturalWidth) {
      const emptyCtx = cv.getContext('2d');
      if (emptyCtx && cv.width && cv.height) emptyCtx.clearRect(0, 0, cv.width, cv.height);
      return;
    }
    const w = baseImg.naturalWidth;
    const h = baseImg.naturalHeight;
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    const drawContain = (img, alpha, scaleMul = 1, dx = 0, dy = 0) => {
      if (!img || !img.naturalWidth) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const baseScale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * baseScale * scaleMul;
      const dh = img.naturalHeight * baseScale * scaleMul;
      ctx.drawImage(img, (w - dw) / 2 + dx, (h - dh) / 2 + dy, dw, dh);
      ctx.restore();
    };

    const tx = s.overlayShiftX * w;
    const ty = s.overlayShiftY * h;

    if (s.overlayMode === 'curtain') {
      const cutX = Math.round(clamp(s.overlayCurtain, 0.05, 0.95) * w);
      drawContain(s.leftImg, 1, 1, 0, 0);
      if (s.rightImg?.naturalWidth) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(cutX, 0, w - cutX, h);
        ctx.clip();
        drawContain(s.rightImg, 1, s.overlayScale, tx, ty);
        ctx.restore();
      }
      // Divider line & mid-height handle
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = Math.max(4, w * 0.0045);
      ctx.beginPath();
      ctx.moveTo(cutX, 0);
      ctx.lineTo(cutX, h);
      ctx.stroke();

      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(2, w * 0.0022);
      ctx.beginPath();
      ctx.moveTo(cutX, 0);
      ctx.lineTo(cutX, h);
      ctx.stroke();

      const hr = Math.max(11, Math.round(Math.min(w, h) * 0.025));
      const hy = h / 2;
      ctx.beginPath();
      ctx.arc(cutX, hy, hr, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Side indicator arrows inside handle
      const aw = hr * 0.36;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cutX - aw * 0.4, hy - aw * 0.65);
      ctx.lineTo(cutX - aw * 1.15, hy);
      ctx.lineTo(cutX - aw * 0.4, hy + aw * 0.65);
      ctx.moveTo(cutX + aw * 0.4, hy - aw * 0.65);
      ctx.lineTo(cutX + aw * 1.15, hy);
      ctx.lineTo(cutX + aw * 0.4, hy + aw * 0.65);
      ctx.stroke();

      // Compact L / R corner tags
      const fs = Math.max(12, Math.round(w * 0.015));
      ctx.font = `700 ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textBaseline = 'top';
      const drawTag = (txt, x, align) => {
        ctx.textAlign = align;
        const tw = ctx.measureText(txt).width;
        const padX = 7;
        const padY = 3;
        const bx = align === 'right' ? x - tw - padX * 2 : x;
        ctx.fillStyle = 'rgba(11, 15, 23, 0.78)';
        ctx.fillRect(bx, 10, tw + padX * 2, fs + padY * 2);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(txt, align === 'right' ? x - padX : x + padX, 10 + padY);
      };
      if (cutX > 44) drawTag('L', cutX - 8, 'right');
      if (w - cutX > 44) drawTag('R', cutX + 8, 'left');
      ctx.restore();
    } else {
      drawContain(s.leftImg, 1, 1, 0, 0);
      drawContain(s.rightImg, s.overlayOpacity, s.overlayScale, tx, ty);
    }

    drawAnnotationsForSurface(ctx, w, h, 'overlay');
    drawLaserOnCtx(ctx, w, h, localLaser, 'split-overlay');
    drawLaserOnCtx(ctx, w, h, remoteLaser, 'split-overlay');
    fitCanvas(wrap, cv, baseImg, 'overlay', s.pickersCollapsed);
  }

  function loadFrame(side, idx) {
    const frames = side === 'left' ? s.leftFrames : s.rightFrames;
    if (!frames.length) return;
    const clamped = clamp(idx, 0, frames.length - 1);
    const cache = side === 'left' ? leftImgCache : rightImgCache;
    const expectedClipId = side === 'left' ? s.leftId : s.rightId;
    const token = side === 'left' ? ++leftFrameToken : ++rightFrameToken;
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
      emitLiveSplit(false);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const currentToken = side === 'left' ? leftFrameToken : rightFrameToken;
      const currentClipId = side === 'left' ? s.leftId : s.rightId;
      const currentIdx = side === 'left' ? s.leftIdx : s.rightIdx;
      if (currentClipId !== expectedClipId) return;
      cache.set(url, img);
      if (currentToken !== token || currentIdx !== clamped) return;
      if (side === 'left') s.leftImg = img;
      else s.rightImg = img;
      drawPane(side);
    };
    img.src = url;
    updateSyncTimelineUI();
    emitLiveSplit(false);
  }

  function applySyncPos(pos) {
    if (!s.leftFrames.length || !s.rightFrames.length) return;
    const { minOff, maxOff } = getSyncBounds();
    const clamped = clamp(pos, minOff, maxOff);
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
    const isLeft = side === 'left';
    const clipToken = isLeft ? ++leftClipToken : ++rightClipToken;
    if (isLeft) leftFrameToken += 1;
    else rightFrameToken += 1;
    const cache = isLeft ? leftImgCache : rightImgCache;
    cache.clear();
    if (isLeft) {
      pauseLeft();
      s.leftZoom = 1;
      s.leftPanX = 0.5;
      s.leftPanY = 0.5;
      if (refs.leftZoomSel) refs.leftZoomSel.value = '1';
    } else {
      pauseRight();
      s.rightZoom = 1;
      s.rightPanX = 0.5;
      s.rightPanY = 0.5;
      if (refs.rightZoomSel) refs.rightZoomSel.value = '1';
    }
    if (s.syncLocked) s.syncLocked = false;

    if (!clipId) {
      if (isLeft) {
        s.leftFrames = [];
        s.leftImg = null;
        s.leftIdx = 0;
        s.leftLoading = false;
        s.leftLabel = '';
        if (refs.leftScrub) {
          refs.leftScrub.max = '0';
          refs.leftScrub.value = '0';
          refs.leftScrub.disabled = true;
        }
      } else {
        s.rightFrames = [];
        s.rightImg = null;
        s.rightIdx = 0;
        s.rightLoading = false;
        s.rightLabel = '';
        if (refs.rightScrub) {
          refs.rightScrub.max = '0';
          refs.rightScrub.value = '0';
          refs.rightScrub.disabled = true;
        }
      }
      updatePaneTitle(side);
      drawPane(side);
      updateSyncTimelineUI();
      return;
    }
    if (isLeft) { s.leftLoading = true; s.leftFrames = []; s.leftImg = null; }
    else { s.rightLoading = true; s.rightFrames = []; s.rightImg = null; }
    drawPane(side);
    updateSyncTimelineUI();
    try {
      const frames = await fetchFrames(clipId);
      if (clipToken !== (isLeft ? leftClipToken : rightClipToken) || (isLeft ? s.leftId : s.rightId) !== clipId) return;
      if (isLeft) {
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
      if (frames.length) {
        const pIdx = isLeft ? pendingLeftIdx : pendingRightIdx;
        if (isLeft) pendingLeftIdx = null;
        else pendingRightIdx = null;
        const startIdx = pIdx !== null && Number.isFinite(pIdx) ? clamp(pIdx, 0, frames.length - 1) : 0;
        loadFrame(side, startIdx);
      } else drawPane(side);
      updateSyncTimelineUI();
    } catch (err) {
      if (clipToken !== (isLeft ? leftClipToken : rightClipToken) || (isLeft ? s.leftId : s.rightId) !== clipId) return;
      if (isLeft) s.leftLoading = false;
      else s.rightLoading = false;
      drawPane(side);
      updateSyncTimelineUI();
      onToast?.(`Failed to load ${side} frames: ${err.message}`);
    }
  }

  function renderSelectOptions(selectEl, items, selectedId, emptyText, { allowEmpty = false, placeholder = '' } = {}) {
    if (!selectEl) return { id: '', label: '' };
    selectEl.innerHTML = '';
    if (!items.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = emptyText;
      selectEl.appendChild(o);
      return { id: '', label: '' };
    }
    let matched = null;
    let ph = null;
    if (allowEmpty) {
      ph = document.createElement('option');
      ph.value = '';
      ph.textContent = placeholder || 'Select clip...';
      if (!selectedId) ph.selected = true;
      selectEl.appendChild(ph);
    }
    for (const it of items) {
      const o = document.createElement('option');
      o.value = it.id;
      o.textContent = it.label;
      if (it.id === selectedId) {
        o.selected = true;
        matched = it;
      }
      selectEl.appendChild(o);
    }
    if (allowEmpty) {
      if (!matched && ph) ph.selected = true;
      return matched || { id: '', label: '' };
    }
    return matched || items[0];
  }

  function refreshLeftSelect(triggerLoad = true, autoLoadIfEmpty = false) {
    const items = getLeftCandidates().map((c) => {
      const base = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
      return { id: c.id, label: `${base} · ${c.dateKey}${c.rating !== null ? ` (${c.rating.toFixed(1)})` : ''}` };
    });
    const picked = renderSelectOptions(refs.leftSel, items, s.leftId, 'No matching player clips');
    s.leftLabel = picked.label || '';
    updatePaneTitle('left');
    if (triggerLoad && picked.id !== s.leftId) {
      s.leftId = picked.id;
      loadClipFrames('left', picked.id);
      if (picked.id) onLeftClipChange?.(picked.id);
    } else if (autoLoadIfEmpty && !s.leftFrames.length && picked.id) {
      s.leftId = picked.id;
      loadClipFrames('left', picked.id);
    }
  }

  function refreshRightSelect(triggerLoad = true, autoLoadIfEmpty = false) {
    const items = getRightCandidates();
    const emptyMsg = s.rightSource === 'models' ? 'No matching Model / Reference clips' : 'No matching clips';
    const picked = renderSelectOptions(refs.rightSel, items, s.rightId, emptyMsg, {
      allowEmpty: true,
      placeholder: 'Select comparison clip...'
    });
    s.rightLabel = picked.label || '';
    updatePaneTitle('right');
    if (triggerLoad && picked.id !== s.rightId) {
      s.rightId = picked.id;
      loadClipFrames('right', picked.id);
    } else if (autoLoadIfEmpty && !s.rightFrames.length && picked.id) {
      s.rightId = picked.id;
      loadClipFrames('right', picked.id);
    }
  }

  function bindPaneZoomPan(cv, side) {
    let drag = null;
    const surf = side === 'left' ? 'split-left' : 'split-right';
    const emitLaserPos = (ev) => {
      const rect = cv.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      localLaser = { surface: surf, x, y, active: true };
      onLiveLaser?.(localLaser);
      drawPane(side);
    };
    let tapStart = null;
    cv.addEventListener('pointerdown', (ev) => {
      if (laserMode) {
        emitLaserPos(ev);
        return;
      }
      if (handleDrawPointer(side, cv, ev, 'down')) return;
      const isLeft = side === 'left';
      const zoom = isLeft ? s.leftZoom : s.rightZoom;
      if (zoom <= 1) {
        tapStart = { x: ev.clientX, y: ev.clientY, t: Date.now() };
        return;
      }
      tapStart = null;
      cv.setPointerCapture(ev.pointerId);
      drag = {
        startX: ev.clientX,
        startY: ev.clientY,
        startPanX: isLeft ? s.leftPanX : s.rightPanX,
        startPanY: isLeft ? s.leftPanY : s.rightPanY,
        moved: false
      };
    });
    cv.addEventListener('pointermove', (ev) => {
      if (laserMode) {
        emitLaserPos(ev);
        return;
      }
      if (handleDrawPointer(side, cv, ev, 'move')) return;
      if (tapStart && Math.hypot(ev.clientX - tapStart.x, ev.clientY - tapStart.y) >= 10) {
        tapStart = null;
      }
      if (!drag) return;
      const isLeft = side === 'left';
      const zoom = isLeft ? s.leftZoom : s.rightZoom;
      const rect = cv.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (Math.hypot(dx, dy) >= 4) drag.moved = true;
      if (!drag.moved) return;
      const halfSpan = 0.5 / zoom;
      const nextX = clamp(drag.startPanX - dx / (rect.width * zoom), halfSpan, 1 - halfSpan);
      const nextY = clamp(drag.startPanY - dy / (rect.height * zoom), halfSpan, 1 - halfSpan);
      if (isLeft) { s.leftPanX = nextX; s.leftPanY = nextY; }
      else { s.rightPanX = nextX; s.rightPanY = nextY; }
      drawPane(side);
      emitLiveSplit(false);
    });
    const endDrag = (ev) => {
      if (handleDrawPointer(side, cv, ev, 'up')) return;
      if (tapStart) {
        const dt = Date.now() - tapStart.t;
        const dist = Math.hypot(ev.clientX - tapStart.x, ev.clientY - tapStart.y);
        tapStart = null;
        if (dist < 10 && dt < 350) {
          setKeyTarget(side);
          toggleSinglePlay(side);
        }
        return;
      }
      if (!drag) return;
      const wasClick = !drag.moved;
      drag = null;
      if (!wasClick) return;
      const isLeft = side === 'left';
      const img = isLeft ? s.leftImg : s.rightImg;
      const zoom = isLeft ? s.leftZoom : s.rightZoom;
      if (!img || !img.naturalWidth || zoom <= 1) return;
      const rect = cv.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      const v = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      const panX = isLeft ? s.leftPanX : s.rightPanX;
      const panY = isLeft ? s.leftPanY : s.rightPanY;
      const { iw, ih, sx, sy, sw, sh } = getCropRect(img, zoom, panX, panY);
      const halfSpan = 0.5 / zoom;
      const nextX = clamp((sx + u * sw) / iw, halfSpan, 1 - halfSpan);
      const nextY = clamp((sy + v * sh) / ih, halfSpan, 1 - halfSpan);
      if (isLeft) { s.leftPanX = nextX; s.leftPanY = nextY; }
      else { s.rightPanX = nextX; s.rightPanY = nextY; }
      drawPane(side);
      emitLiveSplit(true);
    };
    cv.addEventListener('pointerup', endDrag);
    cv.addEventListener('pointercancel', (ev) => {
      tapStart = null;
      handleDrawPointer(side, cv, ev, 'cancel');
      drag = null;
    });
    cv.addEventListener('pointerleave', (ev) => {
      handleDrawPointer(side, cv, ev, 'leave');
      if (localLaser && localLaser.surface === surf) {
        localLaser = null;
        onLiveLaser?.({ surface: surf, x: 0, y: 0, active: false });
        drawPane(side);
      }
    });
  }

  function bindOverlayDrag(cv) {
    let drag = null;
    const emitOverlayLaser = (ev) => {
      const rect = cv.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      const y = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      localLaser = { surface: 'split-overlay', x, y, active: true };
      onLiveLaser?.(localLaser);
      drawOverlay();
    };
    const applyCurtainFromEvent = (ev) => {
      const rect = cv.getBoundingClientRect();
      if (!rect.width) return;
      s.overlayCurtain = clamp((ev.clientX - rect.left) / rect.width, 0.05, 0.95);
      if (refs.curtainRange) refs.curtainRange.value = String(Math.round(s.overlayCurtain * 100));
      if (refs.curtainVal) refs.curtainVal.textContent = `${Math.round(s.overlayCurtain * 100)}%`;
      drawOverlay();
      emitLiveSplit(false);
    };
    cv.addEventListener('pointerdown', (ev) => {
      if (laserMode) {
        emitOverlayLaser(ev);
        return;
      }
      if (handleDrawPointer('overlay', cv, ev, 'down')) return;
      cv.setPointerCapture(ev.pointerId);
      if (s.overlayMode === 'curtain') {
        drag = { mode: 'curtain' };
        applyCurtainFromEvent(ev);
      } else {
        drag = {
          mode: 'blend',
          startX: ev.clientX,
          startY: ev.clientY,
          baseX: s.overlayShiftX,
          baseY: s.overlayShiftY
        };
      }
    });
    cv.addEventListener('pointermove', (ev) => {
      if (laserMode) {
        emitOverlayLaser(ev);
        return;
      }
      if (handleDrawPointer('overlay', cv, ev, 'move')) return;
      if (!drag) return;
      if (drag.mode === 'curtain') {
        applyCurtainFromEvent(ev);
        return;
      }
      const rect = cv.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      s.overlayShiftX = clamp(drag.baseX + (ev.clientX - drag.startX) / rect.width, -0.25, 0.25);
      s.overlayShiftY = clamp(drag.baseY + (ev.clientY - drag.startY) / rect.height, -0.25, 0.25);
      if (refs.shiftXRange) refs.shiftXRange.value = String(Math.round(s.overlayShiftX * 100));
      if (refs.shiftYRange) refs.shiftYRange.value = String(Math.round(s.overlayShiftY * 100));
      if (refs.shiftXVal) refs.shiftXVal.textContent = `${Math.round(s.overlayShiftX * 100)}%`;
      if (refs.shiftYVal) refs.shiftYVal.textContent = `${Math.round(s.overlayShiftY * 100)}%`;
      drawOverlay();
      emitLiveSplit(false);
    });
    const stop = (ev) => {
      handleDrawPointer('overlay', cv, ev, 'up');
      drag = null;
    };
    cv.addEventListener('pointerup', stop);
    cv.addEventListener('pointercancel', stop);
    cv.addEventListener('pointerleave', (ev) => {
      handleDrawPointer('overlay', cv, ev, 'leave');
      if (localLaser && localLaser.surface === 'split-overlay') {
        localLaser = null;
        onLiveLaser?.({ surface: 'split-overlay', x: 0, y: 0, active: false });
        drawOverlay();
      }
    });
  }

  function updateKeyTargetUI() {
    const t = s.keyTarget || 'both';
    refs.leftScrubRow?.classList.toggle('split-key-target', t === 'left');
    refs.rightScrubRow?.classList.toggle('split-key-target', t === 'right');
    refs.syncScrubRow?.classList.toggle('split-key-target', t === 'both');
    if (refs.keyTargetBtns) {
      for (const [val, btn] of Object.entries(refs.keyTargetBtns)) {
        const active = val === t;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }
  }

  function setKeyTarget(target, { notify = false } = {}) {
    const next = target === 'left' || target === 'right' ? target : 'both';
    s.keyTarget = next;
    updateKeyTargetUI();
    if (notify) {
      const label = next === 'left' ? 'Left video' : (next === 'right' ? 'Right video' : 'Both videos');
      onToast?.(`Keyboard control: ${label}`);
    }
  }

  // Target-aware keyboard controls for Split View (Space play/pause, ←/→ step, Shift ±5, 1/2/3 select target)
  document.addEventListener('keydown', (ev) => {
    if (!container.offsetParent) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;

    if (ev.code === 'Space') {
      if (tag === 'BUTTON') return;
      ev.preventDefault();
      if (s.keyTarget === 'left') toggleSinglePlay('left');
      else if (s.keyTarget === 'right') toggleSinglePlay('right');
      else togglePlayBoth();
      return;
    }

    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      const delta = (ev.shiftKey ? 5 : 1) * (ev.key === 'ArrowLeft' ? -1 : 1);
      if (s.keyTarget === 'left') {
        pause();
        if (s.leftFrames.length) loadFrame('left', s.leftIdx + delta);
      } else if (s.keyTarget === 'right') {
        pause();
        if (s.rightFrames.length) loadFrame('right', s.rightIdx + delta);
      } else {
        stepBoth(delta);
      }
      return;
    }

    if (ev.key === '1') {
      ev.preventDefault();
      setKeyTarget('left', { notify: true });
    } else if (ev.key === '2') {
      ev.preventDefault();
      setKeyTarget('right', { notify: true });
    } else if (ev.key === '3') {
      ev.preventDefault();
      setKeyTarget('both', { notify: true });
    }
  });

  // Re-fit active panes / overlay on viewport resize
  window.addEventListener('resize', () => {
    if (!container.offsetParent) return;
    if (s.mode === 'overlay') drawOverlay();
    else { drawPane('left'); drawPane('right'); }
  });

  function render() {
    pause();
    clearObservers();
    container.innerHTML = '';
    refs = {};

    const wrap = document.createElement('section');
    wrap.className = `split-shell${s.pickersCollapsed ? ' pickers-collapsed' : ''}`;
    refs.shell = wrap;

    // Top Split Mode & Quick Play Bar
    const bar = document.createElement('div');
    bar.className = 'split-bar';

    const topLeftGroup = document.createElement('div');
    topLeftGroup.className = 'btn-group';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn';
    backBtn.textContent = '← Studio';
    backBtn.title = 'Return to Studio view';
    backBtn.addEventListener('click', () => {
      pause();
      onBackToStudio?.();
    });

    const modeSeg = document.createElement('div');
    modeSeg.className = 'segmented';
    const modeBtns = [];
    for (const [val, lbl] of [['side', 'Side-by-Side'], ['stack', 'Stacked'], ['overlay', 'Overlay']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${s.mode === val ? ' active' : ''}`;
      b.textContent = lbl;
      if (s.rec.active) {
        b.disabled = true;
        b.title = 'Stop recording before switching layout';
      }
      b.addEventListener('click', () => {
        if (s.rec.active) return;
        s.mode = val;
        render();
        emitLiveSplit(true);
      });
      modeBtns.push(b);
      modeSeg.appendChild(b);
    }
    refs.modeBtns = modeBtns;
    topLeftGroup.append(backBtn, modeSeg);

    const topRightGroup = document.createElement('div');
    topRightGroup.className = 'btn-group';

    const drawBtn = document.createElement('button');
    drawBtn.type = 'button';
    drawBtn.className = `btn${s.drawMode ? ' btn-primary' : ''}`;
    drawBtn.textContent = s.drawMode ? 'Draw: On' : 'Draw';
    drawBtn.title = 'Toggle drawing tools on the split panes or overlay';
    refs.drawBtn = drawBtn;

    const clearDrawBtn = document.createElement('button');
    clearDrawBtn.type = 'button';
    clearDrawBtn.className = 'btn';
    clearDrawBtn.textContent = 'Clear';
    clearDrawBtn.title = 'Clear drawings on current view';
    clearDrawBtn.addEventListener('click', () => {
      if (s.mode === 'overlay') {
        s.drawings = s.drawings.filter((d) => d.surface !== 'overlay');
      } else {
        s.drawings = s.drawings.filter((d) => d.surface !== 'left' && d.surface !== 'right');
      }
      s.pendingAngle = [];
      s.pendingSurface = '';
      s.draftShape = null;
      s.hoverPoint = null;
      if (s.mode === 'overlay') drawOverlay();
      else { drawPane('left'); drawPane('right'); }
      emitLiveSplit(true);
    });

    const canRecord = s.appState?.audience?.canRecord !== false;
    let screenBtn = null;
    let voiceBtn = null;
    if (canRecord) {
      screenBtn = document.createElement('button');
      screenBtn.type = 'button';
      screenBtn.className = 'btn';
      screenBtn.textContent = 'Screen Record';
      screenBtn.title = 'Record Split View video with your drawings & frame stepping';
      screenBtn.addEventListener('click', () => toggleRecording(false));
      refs.screenBtn = screenBtn;

      voiceBtn = document.createElement('button');
      voiceBtn.type = 'button';
      voiceBtn.className = 'btn';
      voiceBtn.textContent = 'Voiceover';
      voiceBtn.title = 'Record Split View with microphone voiceover & drawings';
      voiceBtn.addEventListener('click', () => toggleRecording(true));
      refs.voiceBtn = voiceBtn;
      updateRecordButtons();
    }

    const pickersBtn = document.createElement('button');
    pickersBtn.type = 'button';
    pickersBtn.className = `btn${s.pickersCollapsed ? ' btn-primary' : ''}`;
    pickersBtn.textContent = s.pickersCollapsed ? 'Show Pickers' : 'Hide Pickers';
    pickersBtn.title = 'Collapse clip search and dropdowns to maximize video height';
    pickersBtn.addEventListener('click', () => {
      s.pickersCollapsed = !s.pickersCollapsed;
      wrap.classList.toggle('pickers-collapsed', s.pickersCollapsed);
      pickersBtn.textContent = s.pickersCollapsed ? 'Show Pickers' : 'Hide Pickers';
      pickersBtn.classList.toggle('btn-primary', s.pickersCollapsed);
      if (s.mode === 'overlay') drawOverlay();
      else { drawPane('left'); drawPane('right'); }
      emitLiveSplit(true);
    });

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn btn-primary';
    playBtn.textContent = 'Play Both';
    playBtn.addEventListener('click', togglePlayBoth);
    refs.playBtn = playBtn;

    topRightGroup.append(drawBtn, clearDrawBtn);
    if (screenBtn && voiceBtn) topRightGroup.append(screenBtn, voiceBtn);
    topRightGroup.append(pickersBtn, playBtn);
    bar.append(topLeftGroup, topRightGroup);
    wrap.appendChild(bar);

    // Expandable Drawing Tools Sub-bar
    const drawSubbar = document.createElement('div');
    drawSubbar.className = `draw-subbar${s.drawMode ? ' open' : ''}`;
    refs.drawSubbar = drawSubbar;

    const toolBtns = [];
    for (const [id, label, title] of DRAW_TOOL_DEFS) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = `btn${s.drawTool === id ? ' btn-primary' : ''}`;
      tb.textContent = label;
      tb.title = title;
      tb.dataset.tool = id;
      tb.addEventListener('click', () => {
        s.drawTool = id;
        s.pendingAngle = [];
        s.pendingSurface = '';
        s.hoverPoint = null;
        toolBtns.forEach((b) => b.classList.toggle('btn-primary', b.dataset.tool === id));
        if (id === 'plumb') onToast?.('Click any pane to place a vertical plumb line');
        else if (id === 'angle') onToast?.('Click 3 points (leg, vertex, leg) on one pane to measure an angle');
        if (s.mode === 'overlay') drawOverlay();
        else { drawPane('left'); drawPane('right'); }
      });
      toolBtns.push(tb);
      drawSubbar.appendChild(tb);
    }

    const swatchRow = document.createElement('div');
    swatchRow.className = 'color-swatch-row';
    const swatchBtns = [];
    for (const [hex, name] of DRAW_COLORS) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `color-swatch${s.drawColor === hex ? ' active' : ''}`;
      sw.style.background = hex;
      sw.title = name;
      sw.setAttribute('aria-label', name);
      sw.dataset.color = hex;
      sw.addEventListener('click', () => {
        s.drawColor = hex;
        swatchBtns.forEach((b) => b.classList.toggle('active', b.dataset.color === hex));
      });
      swatchBtns.push(sw);
      swatchRow.appendChild(sw);
    }
    drawSubbar.appendChild(swatchRow);

    const widthSel = document.createElement('select');
    widthSel.className = 'ctrl-select';
    widthSel.setAttribute('aria-label', 'Stroke width');
    for (const [val, txt] of DRAW_WIDTHS) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = txt;
      if (Math.abs(s.drawWidth - val) < 0.05) o.selected = true;
      widthSel.appendChild(o);
    }
    widthSel.addEventListener('change', () => {
      s.drawWidth = Number(widthSel.value) || 1.5;
    });

    const scopeBtn = document.createElement('button');
    scopeBtn.type = 'button';
    scopeBtn.className = `btn${s.drawScope === 'frame' ? ' btn-primary' : ''}`;
    scopeBtn.textContent = s.drawScope === 'frame' ? 'This Frame' : 'All Frames';
    scopeBtn.title = 'Toggle whether new drawings appear across all frames or only the current frame';
    scopeBtn.addEventListener('click', () => {
      s.drawScope = s.drawScope === 'all' ? 'frame' : 'all';
      scopeBtn.textContent = s.drawScope === 'frame' ? 'This Frame' : 'All Frames';
      scopeBtn.classList.toggle('btn-primary', s.drawScope === 'frame');
    });

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn';
    undoBtn.textContent = 'Undo';
    undoBtn.addEventListener('click', () => {
      if (s.pendingAngle.length > 0) {
        s.pendingAngle.pop();
        if (!s.pendingAngle.length) {
          s.pendingSurface = '';
          s.hoverPoint = null;
          s.hoverSurface = '';
        }
      } else if (s.drawings.length > 0) {
        s.drawings.pop();
        emitLiveSplit(true);
      }
      if (s.mode === 'overlay') drawOverlay();
      else { drawPane('left'); drawPane('right'); }
    });

    drawSubbar.append(widthSel, scopeBtn, undoBtn);

    if (s.mode !== 'overlay') {
      const clrL = document.createElement('button');
      clrL.type = 'button';
      clrL.className = 'btn';
      clrL.textContent = 'Clear L';
      clrL.addEventListener('click', () => {
        s.drawings = s.drawings.filter((d) => d.surface !== 'left');
        drawPane('left');
        emitLiveSplit(true);
      });
      const clrR = document.createElement('button');
      clrR.type = 'button';
      clrR.className = 'btn';
      clrR.textContent = 'Clear R';
      clrR.addEventListener('click', () => {
        s.drawings = s.drawings.filter((d) => d.surface !== 'right');
        drawPane('right');
        emitLiveSplit(true);
      });
      drawSubbar.append(clrL, clrR);
    }

    drawBtn.addEventListener('click', () => {
      s.drawMode = !s.drawMode;
      if (s.drawMode && laserMode) {
        laserMode = false;
        localLaser = null;
      }
      drawBtn.className = `btn${s.drawMode ? ' btn-primary' : ''}`;
      drawBtn.textContent = s.drawMode ? 'Draw: On' : 'Draw';
      drawSubbar.classList.toggle('open', s.drawMode);
      if (!s.drawMode) {
        s.pendingAngle = [];
        s.pendingSurface = '';
        s.draftShape = null;
        s.hoverPoint = null;
        s.hoverSurface = '';
        s.drawing = false;
      }
      if (s.mode === 'overlay') drawOverlay();
      else { drawPane('left'); drawPane('right'); }
    });
    wrap.appendChild(drawSubbar);

    // Inline Split Recording Preview Bar
    if (s.pendingRec) {
      const pr = s.pendingRec;
      const pBar = document.createElement('div');
      pBar.className = 'rec-preview-bar';

      const pHead = document.createElement('div');
      pHead.className = 'expand-top-row';
      const sizeStr = pr.blob.size < 1024 * 1024
        ? `${Math.max(1, Math.round(pr.blob.size / 1024))} KB`
        : `${(pr.blob.size / (1024 * 1024)).toFixed(1)} MB`;
      const pTitle = document.createElement('strong');
      pTitle.textContent = `Split ${pr.withAudio ? 'Voiceover' : 'Screen Record'} Ready (${pr.durationSec}s · ${sizeStr} · ${pr.ext.toUpperCase()})`;
      const discardBtn = document.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'btn btn-danger-soft';
      discardBtn.textContent = 'Discard';
      discardBtn.disabled = Boolean(pr.saving);
      discardBtn.addEventListener('click', () => {
        if (s.pendingRec?.url) {
          try { URL.revokeObjectURL(s.pendingRec.url); } catch {}
        }
        s.pendingRec = null;
        render();
      });
      pHead.append(pTitle, discardBtn);

      const vid = document.createElement('video');
      vid.className = 'recording-video';
      vid.controls = true;
      vid.playsInline = true;
      vid.src = pr.url;

      const pCtrls = document.createElement('div');
      pCtrls.className = 'rec-preview-controls';
      const titleIn = document.createElement('input');
      titleIn.type = 'text';
      titleIn.className = 'ctrl-input rec-preview-title';
      titleIn.placeholder = 'Recording title (optional)';
      titleIn.value = pr.title || '';
      titleIn.addEventListener('input', () => {
        if (s.pendingRec) s.pendingRec.title = titleIn.value;
      });

      const visSel = document.createElement('select');
      visSel.className = 'ctrl-select';
      visSel.setAttribute('aria-label', 'Recording visibility');
      for (const [val, txt] of [['player', 'Player & Coach'], ['coach', 'Coach Only']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (pr.visibility === val) o.selected = true;
        visSel.appendChild(o);
      }
      visSel.addEventListener('change', () => {
        if (s.pendingRec) s.pendingRec.visibility = visSel.value;
      });

      const saveRecBtn = document.createElement('button');
      saveRecBtn.type = 'button';
      saveRecBtn.className = 'btn btn-primary';
      saveRecBtn.textContent = pr.saving ? 'Saving...' : 'Save to Clip';
      saveRecBtn.disabled = Boolean(pr.saving) || !onSaveRecording;
      saveRecBtn.addEventListener('click', async () => {
        if (!s.pendingRec || !onSaveRecording) return;
        const leftClipObj = (s.appState?.workspace?.clips || []).find((c) => c.id === s.leftId) || null;
        s.pendingRec.saving = true;
        saveRecBtn.disabled = true;
        saveRecBtn.textContent = 'Saving...';
        try {
          await onSaveRecording({
            clip: leftClipObj,
            blob: pr.blob,
            fileName: pr.fileName,
            mimeType: pr.mimeType,
            withAudio: pr.withAudio,
            durationSec: pr.durationSec,
            title: titleIn.value.trim() || pr.title,
            visibility: visSel.value === 'coach' ? 'coach' : 'player',
            author: getCommentAuthor()
          });
          if (s.pendingRec?.url) {
            try { URL.revokeObjectURL(s.pendingRec.url); } catch {}
          }
          s.pendingRec = null;
          render();
        } catch (err) {
          if (s.pendingRec) s.pendingRec.saving = false;
          saveRecBtn.disabled = false;
          saveRecBtn.textContent = 'Save to Clip';
          onToast?.(`Save failed: ${err.message}`);
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn';
      dlBtn.textContent = 'Download';
      dlBtn.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = pr.url;
        a.download = pr.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      });

      pCtrls.append(titleIn, visSel, saveRecBtn, dlBtn);
      pBar.append(pHead, vid, pCtrls);
      wrap.appendChild(pBar);
    }

    // Overlay alignment & mode bar (only shown in Overlay mode)
    if (s.mode === 'overlay') {
      const ovBar = document.createElement('div');
      ovBar.className = 'split-overlay-bar';

      const ovSeg = document.createElement('div');
      ovSeg.className = 'segmented';
      for (const [val, lbl] of [['blend', 'Blend'], ['curtain', 'Curtain Wipe']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `seg-btn${s.overlayMode === val ? ' active' : ''}`;
        b.textContent = lbl;
        b.addEventListener('click', () => {
          s.overlayMode = val;
          render();
          emitLiveSplit(true);
        });
        ovSeg.appendChild(b);
      }
      ovBar.appendChild(ovSeg);

      if (s.overlayMode === 'blend') {
        const opLbl = document.createElement('label');
        opLbl.className = 'lab-field';
        const opVal = document.createElement('span');
        opVal.style.fontFamily = 'var(--mono)';
        opVal.textContent = `${Math.round(s.overlayOpacity * 100)}%`;
        const opRange = document.createElement('input');
        opRange.type = 'range';
        opRange.min = '0';
        opRange.max = '1';
        opRange.step = '0.05';
        opRange.value = String(s.overlayOpacity);
        opRange.style.width = '96px';
        opRange.addEventListener('input', () => {
          s.overlayOpacity = Number(opRange.value);
          opVal.textContent = `${Math.round(s.overlayOpacity * 100)}%`;
          drawOverlay();
          emitLiveSplit(false);
        });
        refs.opacityRange = opRange;
        refs.opacityVal = opVal;
        opLbl.append(document.createTextNode('Opacity'), opRange, opVal);
        ovBar.appendChild(opLbl);
      } else {
        const ctLbl = document.createElement('label');
        ctLbl.className = 'lab-field';
        const ctVal = document.createElement('span');
        ctVal.style.fontFamily = 'var(--mono)';
        ctVal.textContent = `${Math.round(s.overlayCurtain * 100)}%`;
        const ctRange = document.createElement('input');
        ctRange.type = 'range';
        ctRange.min = '5';
        ctRange.max = '95';
        ctRange.step = '1';
        ctRange.value = String(Math.round(s.overlayCurtain * 100));
        ctRange.style.width = '96px';
        ctRange.addEventListener('input', () => {
          s.overlayCurtain = Number(ctRange.value) / 100;
          ctVal.textContent = `${ctRange.value}%`;
          drawOverlay();
          emitLiveSplit(false);
        });
        refs.curtainRange = ctRange;
        refs.curtainVal = ctVal;
        ctLbl.append(document.createTextNode('Wipe'), ctRange, ctVal);
        ovBar.appendChild(ctLbl);
      }

      const scLbl = document.createElement('label');
      scLbl.className = 'lab-field';
      const scVal = document.createElement('span');
      scVal.style.fontFamily = 'var(--mono)';
      scVal.textContent = `${Math.round(s.overlayScale * 100)}%`;
      const scRange = document.createElement('input');
      scRange.type = 'range';
      scRange.min = '60';
      scRange.max = '150';
      scRange.step = '1';
      scRange.value = String(Math.round(s.overlayScale * 100));
      scRange.style.width = '84px';
      scRange.addEventListener('input', () => {
        s.overlayScale = Number(scRange.value) / 100;
        scVal.textContent = `${scRange.value}%`;
        drawOverlay();
        emitLiveSplit(false);
      });
      scLbl.append(document.createTextNode('Scale'), scRange, scVal);

      const xLbl = document.createElement('label');
      xLbl.className = 'lab-field';
      const xVal = document.createElement('span');
      xVal.style.fontFamily = 'var(--mono)';
      xVal.textContent = `${Math.round(s.overlayShiftX * 100)}%`;
      const xRange = document.createElement('input');
      xRange.type = 'range';
      xRange.min = '-25';
      xRange.max = '25';
      xRange.step = '1';
      xRange.value = String(Math.round(s.overlayShiftX * 100));
      xRange.style.width = '76px';
      xRange.addEventListener('input', () => {
        s.overlayShiftX = Number(xRange.value) / 100;
        xVal.textContent = `${xRange.value}%`;
        drawOverlay();
        emitLiveSplit(false);
      });
      refs.shiftXRange = xRange;
      refs.shiftXVal = xVal;
      xLbl.append(document.createTextNode('X'), xRange, xVal);

      const yLbl = document.createElement('label');
      yLbl.className = 'lab-field';
      const yVal = document.createElement('span');
      yVal.style.fontFamily = 'var(--mono)';
      yVal.textContent = `${Math.round(s.overlayShiftY * 100)}%`;
      const yRange = document.createElement('input');
      yRange.type = 'range';
      yRange.min = '-25';
      yRange.max = '25';
      yRange.step = '1';
      yRange.value = String(Math.round(s.overlayShiftY * 100));
      yRange.style.width = '76px';
      yRange.addEventListener('input', () => {
        s.overlayShiftY = Number(yRange.value) / 100;
        yVal.textContent = `${yRange.value}%`;
        drawOverlay();
        emitLiveSplit(false);
      });
      refs.shiftYRange = yRange;
      refs.shiftYVal = yVal;
      yLbl.append(document.createTextNode('Y'), yRange, yVal);

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'btn';
      resetBtn.textContent = 'Reset';
      resetBtn.addEventListener('click', () => {
        s.overlayScale = 1;
        s.overlayShiftX = 0;
        s.overlayShiftY = 0;
        s.overlayOpacity = 0.5;
        s.overlayCurtain = 0.5;
        scRange.value = '100';
        scVal.textContent = '100%';
        xRange.value = '0';
        xVal.textContent = '0%';
        yRange.value = '0';
        yVal.textContent = '0%';
        if (refs.opacityRange) refs.opacityRange.value = '0.5';
        if (refs.opacityVal) refs.opacityVal.textContent = '50%';
        if (refs.curtainRange) refs.curtainRange.value = '50';
        if (refs.curtainVal) refs.curtainVal.textContent = '50%';
        drawOverlay();
        emitLiveSplit(true);
      });

      ovBar.append(scLbl, xLbl, yLbl, resetBtn);
      wrap.appendChild(ovBar);
    }

    // Zoom selector helper for Side-by-Side & Stacked panes
    const buildZoomSelect = (side) => {
      const isLeft = side === 'left';
      const zSel = document.createElement('select');
      zSel.className = 'mini-select';
      zSel.setAttribute('aria-label', `${side} zoom`);
      zSel.title = `Zoom ${side} clip (drag or click to pan)`;
      for (const [val, txt] of [[1, '1x'], [1.5, '1.5x'], [2, '2x'], [2.5, '2.5x']]) {
        const o = document.createElement('option');
        o.value = String(val);
        o.textContent = txt;
        if (Math.abs((isLeft ? s.leftZoom : s.rightZoom) - val) < 0.05) o.selected = true;
        zSel.appendChild(o);
      }
      zSel.addEventListener('change', () => {
        const nextZ = Number(zSel.value) || 1;
        if (isLeft) {
          s.leftZoom = nextZ;
          if (nextZ <= 1) { s.leftPanX = 0.5; s.leftPanY = 0.5; }
        } else {
          s.rightZoom = nextZ;
          if (nextZ <= 1) { s.rightPanX = 0.5; s.rightPanY = 0.5; }
        }
        drawPane(side);
        emitLiveSplit(true);
      });
      if (isLeft) refs.leftZoomSel = zSel;
      else refs.rightZoomSel = zSel;
      return zSel;
    };

    // Controls helper for Left & Right pickers
    const buildLeftControls = (showZoom = true) => {
      const ctrl = document.createElement('div');
      ctrl.className = 'split-pane-controls';

      const head = document.createElement('div');
      head.className = 'card-head-row';
      const title = document.createElement('span');
      title.className = 'split-pane-title';
      refs.leftTitle = title;
      updatePaneTitle('left');
      head.appendChild(title);
      if (showZoom) head.appendChild(buildZoomSelect('left'));

      const fields = document.createElement('div');
      fields.className = 'split-picker-fields';

      const subRow = document.createElement('div');
      subRow.className = 'card-head-row';
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'ctrl-input';
      search.style.flex = '1';
      search.placeholder = 'Search left clips...';
      search.value = s.leftSearch;
      search.addEventListener('input', () => {
        s.leftSearch = search.value;
        if (leftSearchTimer) clearTimeout(leftSearchTimer);
        leftSearchTimer = setTimeout(() => {
          refreshLeftSelect(true);
        }, 220);
      });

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
      subRow.append(search, sessChkWrap);

      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.setAttribute('aria-label', 'Select left clip');
      sel.addEventListener('change', () => {
        s.leftId = sel.value;
        s.leftLabel = sel.options[sel.selectedIndex]?.textContent || '';
        updatePaneTitle('left');
        loadClipFrames('left', s.leftId);
        emitLiveSplit(true);
        if (s.leftId) onLeftClipChange?.(s.leftId);
      });
      refs.leftSel = sel;

      fields.append(subRow, sel);
      ctrl.append(head, fields);
      return ctrl;
    };

    const buildRightControls = (showZoom = true) => {
      const ctrl = document.createElement('div');
      ctrl.className = 'split-pane-controls';

      const head = document.createElement('div');
      head.className = 'card-head-row';
      const title = document.createElement('span');
      title.className = 'split-pane-title';
      refs.rightTitle = title;
      updatePaneTitle('right');
      head.appendChild(title);
      if (showZoom) head.appendChild(buildZoomSelect('right'));

      const fields = document.createElement('div');
      fields.className = 'split-picker-fields';

      const subRow = document.createElement('div');
      subRow.className = 'card-head-row';
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'ctrl-input';
      search.style.flex = '1';
      search.placeholder = 'Search by shot, angle...';
      search.value = s.rightSearch;
      search.addEventListener('input', () => {
        s.rightSearch = search.value;
        if (rightSearchTimer) clearTimeout(rightSearchTimer);
        rightSearchTimer = setTimeout(() => {
          refreshRightSelect(true);
        }, 220);
      });

      const modelCount = (s.appState?.modelClips || []).length;
      const srcSel = document.createElement('select');
      srcSel.className = 'mini-select';
      srcSel.setAttribute('aria-label', 'Right clip source');
      for (const [val, txt] of [
        ['models', `Model / Ref (${modelCount})`],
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
      subRow.append(search, srcSel);

      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.setAttribute('aria-label', 'Select right reference clip');
      sel.addEventListener('change', () => {
        s.rightId = sel.value;
        s.rightLabel = sel.options[sel.selectedIndex]?.textContent || '';
        updatePaneTitle('right');
        loadClipFrames('right', s.rightId);
        emitLiveSplit(true);
      });
      refs.rightSel = sel;

      fields.append(subRow, sel);
      ctrl.append(head, fields);
      return ctrl;
    };

    const buildScrubRow = (side) => {
      const frames = side === 'left' ? s.leftFrames : s.rightFrames;
      const idx = side === 'left' ? s.leftIdx : s.rightIdx;
      const row = document.createElement('div');
      row.className = `split-scrub-row${s.keyTarget === side ? ' split-key-target' : ''}`;
      row.title = `Click to target ${side} clip with keyboard (Space, ←/→, Shift+←/→)`;
      row.addEventListener('pointerdown', () => setKeyTarget(side));

      const indPlay = document.createElement('button');
      indPlay.type = 'button';
      indPlay.className = 'btn';
      indPlay.textContent = 'Play';
      indPlay.title = `Play or pause ${side} clip`;
      indPlay.disabled = frames.length < 2;
      indPlay.addEventListener('click', () => {
        setKeyTarget(side);
        toggleSinglePlay(side);
      });

      const prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'btn';
      prev.textContent = '←';
      prev.title = `Previous ${side} frame`;
      prev.setAttribute('aria-label', `Previous ${side} frame`);
      prev.addEventListener('click', () => {
        setKeyTarget(side);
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
        setKeyTarget(side);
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
        setKeyTarget(side);
        pause();
        loadFrame(side, (side === 'left' ? s.leftIdx : s.rightIdx) + 1);
      });

      if (side === 'left') {
        refs.leftScrub = scrub;
        refs.leftScrubRow = row;
        refs.leftPlayBtn = indPlay;
      } else {
        refs.rightScrub = scrub;
        refs.rightScrubRow = row;
        refs.rightPlayBtn = indPlay;
      }

      row.append(indPlay, prev, scrub, next);
      return row;
    };

    const buildUnifiedSyncPanel = () => {
      const panel = document.createElement('div');
      panel.className = 'panel split-sync-panel';

      const syncRow = document.createElement('div');
      syncRow.className = `split-sync-row${s.keyTarget === 'both' ? ' split-key-target' : ''}`;
      syncRow.title = 'Click to target both clips with keyboard (Space, ←/→, Shift+←/→)';
      syncRow.addEventListener('pointerdown', () => setKeyTarget('both'));
      refs.syncScrubRow = syncRow;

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
        setKeyTarget('both');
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
      prevBoth.addEventListener('click', () => {
        setKeyTarget('both');
        stepBoth(-1);
      });

      const bottomPlayBtn = document.createElement('button');
      bottomPlayBtn.type = 'button';
      bottomPlayBtn.className = 'btn btn-primary';
      bottomPlayBtn.textContent = 'Play Both';
      bottomPlayBtn.addEventListener('click', () => {
        setKeyTarget('both');
        togglePlayBoth();
      });
      refs.bottomPlayBtn = bottomPlayBtn;

      const nextBoth = document.createElement('button');
      nextBoth.type = 'button';
      nextBoth.className = 'btn';
      nextBoth.textContent = 'Both →';
      nextBoth.addEventListener('click', () => {
        setKeyTarget('both');
        stepBoth(1);
      });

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

      const keyWrap = document.createElement('div');
      keyWrap.className = 'split-key-target-wrap';
      const keyLbl = document.createElement('span');
      keyLbl.className = 'section-label';
      keyLbl.textContent = 'Keys';
      const keySeg = document.createElement('div');
      keySeg.className = 'segmented';
      keySeg.setAttribute('role', 'group');
      keySeg.setAttribute('aria-label', 'Keyboard playback target');
      refs.keyTargetBtns = {};
      for (const [val, label, tip] of [
        ['left', 'Left', 'Control left video with keyboard (shortcut: 1)'],
        ['both', 'Both', 'Control both videos with keyboard (shortcut: 3)'],
        ['right', 'Right', 'Control right video with keyboard (shortcut: 2)']
      ]) {
        const kb = document.createElement('button');
        kb.type = 'button';
        kb.className = `seg-btn${s.keyTarget === val ? ' active' : ''}`;
        kb.textContent = label;
        kb.title = tip;
        kb.setAttribute('aria-pressed', String(s.keyTarget === val));
        kb.addEventListener('click', () => setKeyTarget(val, { notify: false }));
        refs.keyTargetBtns[val] = kb;
        keySeg.appendChild(kb);
      }
      keyWrap.append(keyLbl, keySeg);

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

      rightGroup.append(keyWrap, lockBtn, syncPill);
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
      bindOverlayDrag(ovCv);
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
      lBox.append(buildLeftControls(false), buildScrubRow('left'));
      const rBox = document.createElement('div');
      rBox.className = 'panel';
      rBox.append(buildRightControls(false), buildScrubRow('right'));
      pickers.append(lBox, rBox);

      wrap.append(ovPanel, syncPanel, pickers);
    } else {
      const isStack = s.mode === 'stack';
      const grid = document.createElement('div');
      grid.className = `split-grid${isStack ? ' stacked' : ''}`;

      const makePane = (side) => {
        const pane = document.createElement('div');
        pane.className = 'panel split-pane';
        pane.appendChild(side === 'left' ? buildLeftControls(true) : buildRightControls(true));

        const stWrap = document.createElement('div');
        stWrap.className = `split-stage${isStack ? ' stack-stage' : ''}`;
        const cv = document.createElement('canvas');
        cv.className = 'stage-canvas';
        bindPaneZoomPan(cv, side);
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

  function setContext({ state, leftClipId = '', rightClipId = '', clearRightIfEmpty = false } = {}) {
    s.appState = state;
    const nextPlayer = String(state?.selectedPlayer || '').trim();
    const playerChanged = nextPlayer !== lastPlayerName;
    lastPlayerName = nextPlayer;
    const prevLeft = s.leftId;
    const prevRight = s.rightId;

    if (leftClipId) {
      s.leftId = leftClipId;
    } else if (playerChanged || !s.leftId || !(state?.workspace?.clips || []).some((c) => c.id === s.leftId)) {
      s.leftId = state?.activeClipId || state?.filteredClips?.[0]?.id || '';
    }

    if (rightClipId) {
      s.rightId = rightClipId;
      if ((state?.modelClips || []).some((m) => m.id === rightClipId)) {
        s.rightSource = 'models';
      }
    } else if (clearRightIfEmpty) {
      s.rightId = '';
    } else if (playerChanged) {
      const modelList = state?.modelClips || [];
      const keepRightModel = s.rightSource !== 'player' && modelList.some((m) => m.id === s.rightId);
      if (!keepRightModel) {
        s.rightId = '';
      }
    }

    if (s.leftId !== prevLeft || (playerChanged && !s.leftId)) {
      leftClipToken += 1;
      leftFrameToken += 1;
      leftImgCache.clear();
      s.leftFrames = [];
      s.leftImg = null;
      s.leftIdx = 0;
      s.leftLoading = Boolean(s.leftId);
      s.syncLocked = false;
    }
    if (s.rightId !== prevRight || (playerChanged && !s.rightId)) {
      rightClipToken += 1;
      rightFrameToken += 1;
      rightImgCache.clear();
      s.rightFrames = [];
      s.rightImg = null;
      s.rightIdx = 0;
      s.rightLoading = Boolean(s.rightId);
      s.syncLocked = false;
    }

    render();
    if (s.leftId && (s.leftId !== prevLeft || !s.leftFrames.length)) {
      loadClipFrames('left', s.leftId);
    }
    if (s.rightId && (s.rightId !== prevRight || !s.rightFrames.length)) {
      loadClipFrames('right', s.rightId);
    }
  }

  function applyRemoteState(rs) {
    if (!rs || typeof rs !== 'object') return;
    applyingRemote = true;
    try {
      pause();
      const prevMode = s.mode;
      const prevOverlayMode = s.overlayMode;
      const prevLeftId = s.leftId;
      const prevRightId = s.rightId;

      if (['side', 'stack', 'overlay'].includes(rs.mode)) s.mode = rs.mode;
      if (['blend', 'curtain'].includes(rs.overlayMode)) s.overlayMode = rs.overlayMode;
      if (rs.pickersCollapsed !== undefined) s.pickersCollapsed = Boolean(rs.pickersCollapsed);
      if (rs.overlayOpacity !== undefined) s.overlayOpacity = clamp(Number(rs.overlayOpacity), 0, 1);
      if (rs.overlayCurtain !== undefined) s.overlayCurtain = clamp(Number(rs.overlayCurtain), 0.05, 0.95);
      if (rs.overlayScale !== undefined) s.overlayScale = clamp(Number(rs.overlayScale), 0.6, 1.5);
      if (rs.overlayShiftX !== undefined) s.overlayShiftX = clamp(Number(rs.overlayShiftX), -0.25, 0.25);
      if (rs.overlayShiftY !== undefined) s.overlayShiftY = clamp(Number(rs.overlayShiftY), -0.25, 0.25);
      if (Array.isArray(rs.drawings)) s.drawings = rs.drawings;
      if (rs.leftZoom !== undefined) s.leftZoom = Number(rs.leftZoom) || 1;
      if (rs.leftPanX !== undefined) s.leftPanX = clamp(Number(rs.leftPanX), 0, 1);
      if (rs.leftPanY !== undefined) s.leftPanY = clamp(Number(rs.leftPanY), 0, 1);
      if (rs.rightZoom !== undefined) s.rightZoom = Number(rs.rightZoom) || 1;
      if (rs.rightPanX !== undefined) s.rightPanX = clamp(Number(rs.rightPanX), 0, 1);
      if (rs.rightPanY !== undefined) s.rightPanY = clamp(Number(rs.rightPanY), 0, 1);

      const leftChanged = Boolean(rs.leftId && rs.leftId !== prevLeftId);
      const rightChanged = Boolean(rs.rightId && rs.rightId !== prevRightId);
      if (rs.leftId) s.leftId = rs.leftId;
      if (rs.rightId) s.rightId = rs.rightId;

      if (prevMode !== s.mode || prevOverlayMode !== s.overlayMode || !refs.shell) {
        render();
      } else {
        refs.shell.classList.toggle('pickers-collapsed', s.pickersCollapsed);
        if (refs.leftZoomSel) refs.leftZoomSel.value = String(s.leftZoom);
        if (refs.rightZoomSel) refs.rightZoomSel.value = String(s.rightZoom);
        if (refs.opacityRange) refs.opacityRange.value = String(s.overlayOpacity);
        if (refs.opacityVal) refs.opacityVal.textContent = `${Math.round(s.overlayOpacity * 100)}%`;
        if (refs.curtainRange) refs.curtainRange.value = String(Math.round(s.overlayCurtain * 100));
        if (refs.curtainVal) refs.curtainVal.textContent = `${Math.round(s.overlayCurtain * 100)}%`;
        if (refs.shiftXRange) refs.shiftXRange.value = String(Math.round(s.overlayShiftX * 100));
        if (refs.shiftXVal) refs.shiftXVal.textContent = `${Math.round(s.overlayShiftX * 100)}%`;
        if (refs.shiftYRange) refs.shiftYRange.value = String(Math.round(s.overlayShiftY * 100));
        if (refs.shiftYVal) refs.shiftYVal.textContent = `${Math.round(s.overlayShiftY * 100)}%`;
        refreshLeftSelect(false, false);
        refreshRightSelect(false, false);
      }

      if (leftChanged) {
        pendingLeftIdx = rs.leftIdx ?? 0;
        loadClipFrames('left', s.leftId);
      } else if (rs.leftIdx !== undefined && s.leftFrames.length) {
        loadFrame('left', Number(rs.leftIdx));
      }
      if (rightChanged) {
        pendingRightIdx = rs.rightIdx ?? 0;
        loadClipFrames('right', s.rightId);
      } else if (rs.rightIdx !== undefined && s.rightFrames.length) {
        loadFrame('right', Number(rs.rightIdx));
      }
      if (s.mode === 'overlay') drawOverlay();
      else { drawPane('left'); drawPane('right'); }
    } finally {
      applyingRemote = false;
    }
  }

  function setRemoteLaser(data) {
    if (remoteLaserTimer) {
      clearTimeout(remoteLaserTimer);
      remoteLaserTimer = null;
    }
    if (data && data.active) {
      remoteLaser = data;
      remoteLaserTimer = setTimeout(() => {
        remoteLaser = null;
        if (s.mode === 'overlay') drawOverlay();
        else { drawPane('left'); drawPane('right'); }
      }, 2500);
    } else {
      remoteLaser = null;
    }
    if (s.mode === 'overlay') drawOverlay();
    else { drawPane('left'); drawPane('right'); }
  }

  function setLaserMode(enabled) {
    laserMode = Boolean(enabled);
    if (laserMode && s.drawMode) {
      s.drawMode = false;
      s.pendingAngle = [];
      s.pendingSurface = '';
      s.draftShape = null;
      s.hoverPoint = null;
      s.hoverSurface = '';
      s.drawing = false;
      if (refs.drawBtn) { refs.drawBtn.className = 'btn'; refs.drawBtn.textContent = 'Draw'; }
      if (refs.drawSubbar) refs.drawSubbar.classList.remove('open');
    }
    if (!laserMode && localLaser) {
      onLiveLaser?.({ surface: localLaser.surface, x: 0, y: 0, active: false });
      localLaser = null;
    }
    if (s.mode === 'overlay') drawOverlay();
    else { drawPane('left'); drawPane('right'); }
  }

  return { setContext, pause, stopRecording, getLiveState, applyRemoteState, setRemoteLaser, setLaserMode };
}
