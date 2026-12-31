import { getLocalItem, setLocalItem } from '../config.js';
import { confirmDialog } from './dialogs.js';
import {
  saveClipCorrection,
  saveClipComments,
  saveClipFrameFlags,
  saveClipDrawings,
  updateClipMetadata,
  deleteStoredClip
} from '../data/supabaseClient.js';
import { findBestModelClipForFinding, getIdealClipAutoLabel } from '../data/idealCatalog.js';
import { getAudienceCapabilities, isRecordingVisibleToAudience } from '../data/audience.js';
import { renderCommentThread, createCommentId, extractLegacyClipNotes, getCommentAuthor } from './commentThread.js';
import { renderRecordingsList } from './recordingsList.js';
import { mapViewportNormToImageNorm } from './canvasDraw.js';

function shortenFlagLabel(raw) {
  const cleaned = String(raw || '').replace(/[^\w\s/'’-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Flag';
  const words = cleaned.split(' ');
  const short3 = words.slice(0, 3).join(' ');
  if (short3.length <= 28) return short3;
  return `${cleaned.slice(0, 25).trim()}...`;
}

function normalizeFlagTone(cat) {
  const c = String(cat || '').toLowerCase();
  if (c === 'strength' || c === 'positive') return 'positive';
  if (c === 'risk') return 'risk';
  return 'issue';
}

const BATTING_FLAG_PRESETS = [
  ['Good eyes', 'positive'],
  ['Still head', 'positive'],
  ['High elbow', 'positive'],
  ['Gully backlift', 'issue'],
  ['Late back foot', 'issue'],
  ['Falling off-side', 'issue']
];

const BOWLING_FLAG_PRESETS = [
  ['Strong brace', 'positive'],
  ['High arm', 'positive'],
  ['Good seam', 'positive'],
  ['Head falls', 'issue'],
  ['Late release', 'issue'],
  ['Mixed action', 'risk']
];

function parseTimestampSec(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*s\b/i) || s.match(/^(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]);
  const mmss = s.match(/(\d+):(\d+(?:\.\d+)?)/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  return null;
}

function findClosestFrameIndex(frames, tsSec) {
  if (!frames.length || tsSec === null) return 0;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < frames.length; i++) {
    const fts = frames[i].timestampSec;
    if (fts === null || fts === undefined) continue;
    const diff = Math.abs(fts - tsSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  if (bestDiff === Infinity) {
    // Fallback proportional guess
    const maxGuess = Math.max(2, frames.length * 0.1);
    return Math.max(0, Math.min(frames.length - 1, Math.round((tsSec / maxGuess) * (frames.length - 1))));
  }
  return bestIdx;
}

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'webm' };
  const candidates = [
    ['video/mp4;codecs=avc1', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm']
  ];
  for (const [m, ext] of candidates) {
    if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) {
      return { mimeType: m, ext };
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export function createVideoWorkbench(container, {
  onToast,
  getPlayers,
  onCorrectionSaved,
  onCommentsSaved,
  onFrameFlagsSaved,
  onClipMetaSaved,
  onClipDeleted,
  onRunClipAI,
  onCompareSplit,
  onSaveRecording,
  onToggleRecordingVisibility,
  onDeleteRecording,
  onLiveFrame,
  onLiveDraw,
  onLiveLaser
}) {
  const wb = {
    clip: null,
    frames: [],
    modelClips: [],
    sessionRecordings: [],
    pendingRec: null,
    audience: getAudienceCapabilities('owner'),
    frameIdx: 0,
    loadingFrames: false,
    loadingMessage: '',
    playing: false,
    playTimer: null,
    speed: 0.5,
    zoom: 1,
    panX: 0.5,
    panY: 0.5,
    drawMode: false,
    drawTool: 'pen', // 'pen' | 'line' | 'arrow' | 'circle' | 'plumb' | 'angle'
    drawColor: '#38bdf8',
    drawWidth: 1.5, // 1 | 1.5 | 2.3
    drawScope: 'all', // 'all' | 'frame'
    drawing: false,
    drawings: [],
    draftShape: null,
    pendingAngle: [],
    hoverPoint: null,
    ghostDataUrl: '',
    ghostOpacity: 0.35,
    ghostImg: null,
    activeImg: null,
    markA: null,
    markB: null,
    highlightedFindingIdx: -1,
    showFrameStrip: getLocalItem('show_frame_strip', '1') === '1',
    frameStripFilter: 'all', // 'all' | 'flagged'
    flagBarOpen: false,
    flagTone: 'issue', // 'positive' | 'issue' | 'risk'
    laserMode: false,
    localLaser: null,
    remoteLaser: null,
    aiBusy: false,
    aiStatus: '',
    editMetaOpen: false,
    rec: { active: false, recorder: null, chunks: [], mic: null, stream: null, timer: null, heartbeatTimer: null, startMs: 0, withAudio: false }
  };

  let frameLoadToken = 0;
  let runAiBtnEl = null;

  let applyingRemote = false;
  let remoteLaserTimer = null;
  let zoomSelEl = null;
  let drawBtnEl = null;
  let drawBtnTextEl = null;
  let drawSubbarEl = null;
  let stageFlagsEl = null;
  let frameCardEls = [];
  let flagFrameTargetEl = null;
  let flagInputEl = null;
  let flagSubbarEl = null;
  let flagBtnEl = null;
  let currentFlagsMap = new Map();

  let stageWrapEl = null;
  let stageObserver = null;
  let canvasEl = null;
  let ctx = null;
  let scrubberEl = null;
  let badgeEl = null;
  let swReadoutEl = null;
  let playBtnEl = null;
  let screenBtnEl = null;
  let voiceBtnEl = null;
  let fsBtnEl = null;
  let fsDialogEl = null;
  let fsPlayBtnEl = null;
  let fsScrubEl = null;
  let fsZoomBtnEl = null;
  let stageSlotEl = null;
  let findingCardEls = [];
  let commentThreadHandle = null;

  function isStageFullscreen() {
    return Boolean(fsDialogEl && fsDialogEl.open);
  }

  function setFsIcon(btn, active) {
    if (!btn) return;
    btn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
    btn.title = active ? 'Exit fullscreen' : 'Fullscreen';
    btn.innerHTML = active
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
  }

  function syncZoomUI() {
    const z = Math.max(1, Math.min(4, Number(wb.zoom) || 1));
    wb.zoom = z;
    if (z <= 1.01) {
      wb.zoom = 1;
      wb.panX = 0.5;
      wb.panY = 0.5;
    } else {
      const half = 0.5 / wb.zoom;
      wb.panX = Math.max(half, Math.min(1 - half, wb.panX));
      wb.panY = Math.max(half, Math.min(1 - half, wb.panY));
    }
    if (fsZoomBtnEl) {
      fsZoomBtnEl.textContent = wb.zoom > 1.01 ? `${wb.zoom.toFixed(1)}x` : '1x';
      fsZoomBtnEl.classList.toggle('btn-primary', wb.zoom > 1.01);
    }
    if (zoomSelEl) {
      const nearest = wb.zoom >= 2.5 ? '3' : (wb.zoom >= 1.5 ? '2' : '1');
      zoomSelEl.value = nearest;
    }
  }

  function exitStageFullscreen() {
    if (stageWrapEl && stageSlotEl && stageWrapEl.parentElement !== stageSlotEl) {
      stageSlotEl.appendChild(stageWrapEl);
    }
    if (stageWrapEl) {
      stageWrapEl.classList.remove('is-fullscreen');
    }
    if (fsDialogEl) {
      try { if (fsDialogEl.open) fsDialogEl.close(); } catch {}
      fsDialogEl.remove();
      fsDialogEl = null;
    }
    fsPlayBtnEl = null;
    fsScrubEl = null;
    fsZoomBtnEl = null;
    document.body.classList.remove('stage-fs-lock');
    setFsIcon(fsBtnEl, false);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => fitCanvasDisplaySize());
    } else {
      fitCanvasDisplaySize();
    }
  }

  function enterStageFullscreen() {
    if (!stageWrapEl || !wb.frames.length) return;
    if (isStageFullscreen()) return;

    const dlg = document.createElement('dialog');
    dlg.className = 'stage-fs-dialog';
    dlg.setAttribute('aria-label', 'Fullscreen video viewer');

    const head = document.createElement('div');
    head.className = 'stage-fs-head';
    const titleEl = document.createElement('div');
    titleEl.className = 'stage-fs-title';
    titleEl.textContent = wb.clip?.clipType || wb.clip?.sessionTag || 'Video Viewer';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn stage-fs-close';
    closeBtn.textContent = 'Exit';
    closeBtn.setAttribute('aria-label', 'Exit fullscreen');
    closeBtn.addEventListener('click', () => exitStageFullscreen());
    head.append(titleEl, closeBtn);

    const body = document.createElement('div');
    body.className = 'stage-fs-body';
    stageWrapEl.classList.add('is-fullscreen');
    body.appendChild(stageWrapEl);

    const foot = document.createElement('div');
    foot.className = 'stage-fs-foot';

    const scrub = document.createElement('input');
    scrub.type = 'range';
    scrub.className = 'scrubber-range stage-fs-scrubber';
    scrub.min = '0';
    scrub.max = String(Math.max(0, wb.frames.length - 1));
    scrub.value = String(wb.frameIdx);
    scrub.setAttribute('aria-label', 'Fullscreen frame scrubber');
    scrub.addEventListener('input', () => {
      stopPlayback();
      loadActiveFrame(Number(scrub.value));
    });
    fsScrubEl = scrub;

    const btnRow = document.createElement('div');
    btnRow.className = 'stage-fs-btn-row';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn stage-fs-act';
    prevBtn.textContent = '←';
    prevBtn.setAttribute('aria-label', 'Previous frame');
    prevBtn.addEventListener('click', () => {
      stopPlayback();
      loadActiveFrame(wb.frameIdx - 1);
    });

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn btn-primary stage-fs-act';
    playBtn.textContent = wb.playing ? 'Pause' : 'Play';
    playBtn.addEventListener('click', () => {
      if (wb.playing) stopPlayback();
      else startPlayback();
    });
    fsPlayBtnEl = playBtn;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn stage-fs-act';
    nextBtn.textContent = '→';
    nextBtn.setAttribute('aria-label', 'Next frame');
    nextBtn.addEventListener('click', () => {
      stopPlayback();
      loadActiveFrame(wb.frameIdx + 1);
    });

    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = `btn stage-fs-act${wb.zoom > 1.01 ? ' btn-primary' : ''}`;
    zoomBtn.textContent = wb.zoom > 1.01 ? `${wb.zoom.toFixed(1)}x` : '1x';
    zoomBtn.title = 'Cycle video zoom (or pinch video with two fingers)';
    zoomBtn.addEventListener('click', () => {
      wb.zoom = wb.zoom < 1.5 ? 2 : (wb.zoom < 2.5 ? 3 : 1);
      syncZoomUI();
      drawCanvas();
    });
    fsZoomBtnEl = zoomBtn;

    btnRow.append(prevBtn, playBtn, nextBtn, zoomBtn);
    foot.append(scrub, btnRow);

    dlg.append(head, body, foot);
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      exitStageFullscreen();
    });
    document.body.appendChild(dlg);
    fsDialogEl = dlg;
    document.body.classList.add('stage-fs-lock');
    setFsIcon(fsBtnEl, true);
    try {
      dlg.showModal();
    } catch {
      dlg.setAttribute('open', '');
    }
    requestAnimationFrame(() => fitCanvasDisplaySize());
  }

  function toggleStageFullscreen() {
    if (isStageFullscreen()) exitStageFullscreen();
    else enterStageFullscreen();
  }

  function fitCanvasDisplaySize() {
    if (!stageWrapEl || !canvasEl || !wb.activeImg || !wb.activeImg.naturalWidth) return;
    const iw = wb.activeImg.naturalWidth;
    const ih = wb.activeImg.naturalHeight;
    const full = isStageFullscreen();
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const maxW = full
      ? Math.round(vv?.width || window.innerWidth || stageWrapEl.clientWidth)
      : stageWrapEl.clientWidth;
    const maxH = full
      ? Math.round(vv?.height || window.innerHeight || stageWrapEl.clientHeight)
      : Math.max(300, Math.round(window.innerHeight * 0.82) - 2);
    if (!maxW || !maxH) return;
    const scale = Math.min(maxW / iw, maxH / ih);
    canvasEl.style.width = `${Math.floor(iw * scale)}px`;
    canvasEl.style.height = `${Math.floor(ih * scale)}px`;
  }

  window.addEventListener('resize', fitCanvasDisplaySize);
  window.addEventListener('orientationchange', () => {
    setTimeout(fitCanvasDisplaySize, 120);
    setTimeout(fitCanvasDisplaySize, 320);
  });
  window.visualViewport?.addEventListener('resize', fitCanvasDisplaySize);

  function stopPlayback() {
    wb.playing = false;
    if (wb.playTimer) {
      clearInterval(wb.playTimer);
      wb.playTimer = null;
    }
    if (playBtnEl) playBtnEl.textContent = 'Play';
    if (fsPlayBtnEl) fsPlayBtnEl.textContent = 'Play';
  }

  function stopRecording() {
    if (!wb.rec.active) return;
    wb.rec.active = false;
    if (wb.rec.timer) {
      clearInterval(wb.rec.timer);
      wb.rec.timer = null;
    }
    if (wb.rec.heartbeatTimer) {
      clearInterval(wb.rec.heartbeatTimer);
      wb.rec.heartbeatTimer = null;
    }
    try {
      if (wb.rec.recorder && wb.rec.recorder.state !== 'inactive') wb.rec.recorder.stop();
    } catch {}
    if (wb.rec.mic) {
      wb.rec.mic.getTracks().forEach((t) => t.stop());
      wb.rec.mic = null;
    }
    if (wb.rec.stream) {
      wb.rec.stream.getTracks().forEach((t) => t.stop());
      wb.rec.stream = null;
    }
    if (screenBtnEl) {
      screenBtnEl.textContent = 'Screen Record';
      screenBtnEl.classList.remove('btn-active');
    }
    if (voiceBtnEl) {
      voiceBtnEl.textContent = 'Voiceover';
      voiceBtnEl.classList.remove('btn-active');
    }
  }

  function drawCanvas() {
    if (!canvasEl || !ctx) return;
    const img = wb.activeImg;
    if (!img || !img.naturalWidth) return;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (canvasEl.width !== iw || canvasEl.height !== ih) {
      canvasEl.width = iw;
      canvasEl.height = ih;
    }
    ctx.clearRect(0, 0, iw, ih);

    const z = Math.max(1, wb.zoom);
    const sw = iw / z;
    const sh = ih / z;
    const half = 0.5 / z;
    const px = z > 1 ? Math.max(half, Math.min(1 - half, wb.panX)) : 0.5;
    const py = z > 1 ? Math.max(half, Math.min(1 - half, wb.panY)) : 0.5;
    const sx = Math.max(0, Math.min(iw - sw, px * iw - sw / 2));
    const sy = Math.max(0, Math.min(ih - sh, py * ih - sh / 2));
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, iw, ih);

    if (wb.ghostImg && wb.ghostImg.naturalWidth && wb.ghostOpacity > 0) {
      ctx.save();
      ctx.globalAlpha = wb.ghostOpacity;
      ctx.drawImage(wb.ghostImg, sx, sy, sw, sh, 0, 0, iw, ih);
      ctx.restore();
    }

    // Telestrator drawings (persisted across frames or scoped per frame)
    const drawShape = (d, isPreview = false) => {
      if (!d) return;
      const color = d.color || '#38bdf8';
      const lw = Math.max(2, iw * 0.0032) * (d.widthMul || 1.5);
      const haloLw = lw + 2.5;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (isPreview) ctx.globalAlpha = 0.85;

      const strokeBoth = (buildPath) => {
        ctx.beginPath();
        buildPath();
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = haloLw;
        ctx.stroke();
        ctx.beginPath();
        buildPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.stroke();
      };

      if (d.type === 'pen' && Array.isArray(d.points) && d.points.length >= 2) {
        strokeBoth(() => {
          ctx.moveTo(d.points[0].x * iw, d.points[0].y * ih);
          for (let i = 1; i < d.points.length; i++) {
            ctx.lineTo(d.points[i].x * iw, d.points[i].y * ih);
          }
        });
      } else if (d.type === 'line') {
        strokeBoth(() => {
          ctx.moveTo(d.x1 * iw, d.y1 * ih);
          ctx.lineTo(d.x2 * iw, d.y2 * ih);
        });
      } else if (d.type === 'arrow') {
        const x1 = d.x1 * iw;
        const y1 = d.y1 * ih;
        const x2 = d.x2 * iw;
        const y2 = d.y2 * ih;
        strokeBoth(() => {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        });
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const headLen = Math.max(12, lw * 4.5);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - headLen * Math.cos(ang - 0.45), y2 - headLen * Math.sin(ang - 0.45));
        ctx.lineTo(x2 - headLen * Math.cos(ang + 0.45), y2 - headLen * Math.sin(ang + 0.45));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      } else if (d.type === 'circle') {
        const cx = d.x1 * iw;
        const cy = d.y1 * ih;
        const rad = Math.max(4, Math.hypot((d.x2 - d.x1) * iw, (d.y2 - d.y1) * ih));
        strokeBoth(() => {
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        });
      } else if (d.type === 'plumb') {
        const px = d.x1 * iw;
        const tick = Math.max(10, lw * 3.5);
        ctx.setLineDash([Math.max(8, lw * 2.5), Math.max(5, lw * 1.6)]);
        strokeBoth(() => {
          ctx.moveTo(px, 0);
          ctx.lineTo(px, ih);
        });
        ctx.setLineDash([]);
        strokeBoth(() => {
          ctx.moveTo(px - tick, lw * 1.5);
          ctx.lineTo(px + tick, lw * 1.5);
          ctx.moveTo(px - tick, ih - lw * 1.5);
          ctx.lineTo(px + tick, ih - lw * 1.5);
        });
      } else if (d.type === 'angle' && Array.isArray(d.points) && d.points.length >= 2) {
        const [p1, v, p3] = d.points;
        strokeBoth(() => {
          ctx.moveTo(p1.x * iw, p1.y * ih);
          ctx.lineTo(v.x * iw, v.y * ih);
          if (p3) ctx.lineTo(p3.x * iw, p3.y * ih);
        });
        const dotR = Math.max(3.5, lw * 1.2);
        for (const pt of d.points) {
          ctx.beginPath();
          ctx.arc(pt.x * iw, pt.y * ih, dotR, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.6)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        if (p3) {
          const v1x = (p1.x - v.x) * iw;
          const v1y = (p1.y - v.y) * ih;
          const v2x = (p3.x - v.x) * iw;
          const v2y = (p3.y - v.y) * ih;
          const m1 = Math.hypot(v1x, v1y);
          const m2 = Math.hypot(v2x, v2y);
          if (m1 > 1 && m2 > 1) {
            const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
            const deg = (Math.acos(cos) * 180) / Math.PI;
            let a1 = Math.atan2(v1y, v1x);
            let a2 = Math.atan2(v2y, v2x);
            let diff = a2 - a1;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const arcR = Math.max(16, Math.min(m1, m2) * 0.28, lw * 5);
            ctx.beginPath();
            ctx.arc(v.x * iw, v.y * ih, arcR, a1, a1 + diff, diff < 0);
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(1.5, lw * 0.7);
            ctx.stroke();

            const label = `${Math.round(deg)}°`;
            const fontSize = Math.max(12, Math.round(iw * 0.017));
            ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
            const tw = ctx.measureText(label).width;
            const padX = Math.round(fontSize * 0.45);
            const padY = Math.round(fontSize * 0.28);
            const bw = tw + padX * 2;
            const bh = fontSize + padY * 2;
            const midA = a1 + diff * 0.5;
            const lx = Math.max(bw / 2 + 4, Math.min(iw - bw / 2 - 4, v.x * iw + Math.cos(midA) * (arcR + fontSize * 0.9)));
            const ly = Math.max(bh / 2 + 4, Math.min(ih - bh / 2 - 4, v.y * ih + Math.sin(midA) * (arcR + fontSize * 0.9)));
            const rx = lx - bw / 2;
            const ry = ly - bh / 2;
            const rr = 6;
            ctx.beginPath();
            ctx.moveTo(rx + rr, ry);
            ctx.lineTo(rx + bw - rr, ry);
            ctx.quadraticCurveTo(rx + bw, ry, rx + bw, ry + rr);
            ctx.lineTo(rx + bw, ry + bh - rr);
            ctx.quadraticCurveTo(rx + bw, ry + bh, rx + bw - rr, ry + bh);
            ctx.lineTo(rx + rr, ry + bh);
            ctx.quadraticCurveTo(rx, ry + bh, rx, ry + bh - rr);
            ctx.lineTo(rx, ry + rr);
            ctx.quadraticCurveTo(rx, ry, rx + rr, ry);
            ctx.closePath();
            ctx.fillStyle = 'rgba(11, 15, 23, 0.86)';
            ctx.fill();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, lx, ly + 0.5);
          }
        }
      }
      ctx.restore();
    };

    ctx.save();
    if (z > 1) {
      ctx.scale(iw / sw, ih / sh);
      ctx.translate(-sx, -sy);
    }
    for (const d of wb.drawings) {
      if (d.frameIdx !== null && d.frameIdx !== undefined && d.frameIdx !== wb.frameIdx) continue;
      drawShape(d, false);
    }
    if (wb.draftShape) drawShape(wb.draftShape, true);
    if (wb.pendingAngle.length > 0) {
      const pts = wb.hoverPoint ? [...wb.pendingAngle, wb.hoverPoint] : [...wb.pendingAngle];
      if (pts.length >= 2) {
        drawShape({ type: 'angle', points: pts, color: wb.drawColor, widthMul: wb.drawWidth }, true);
      } else {
        const pt = pts[0];
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x * iw, pt.y * ih, Math.max(4, iw * 0.005), 0, Math.PI * 2);
        ctx.fillStyle = wb.drawColor;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();

    const drawLaserDot = (laser) => {
      if (!laser || !laser.active) return;
      const lx = laser.x * iw;
      const ly = laser.y * ih;
      ctx.save();
      const haloR = Math.max(12, Math.round(Math.min(iw, ih) * 0.022));
      const coreR = Math.max(5, Math.round(Math.min(iw, ih) * 0.008));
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
        const fs = Math.max(11, Math.round(Math.min(iw, ih) * 0.019));
        ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const tw = ctx.measureText(label).width;
        const px = 6;
        const py = 2;
        const bx = Math.max(4, Math.min(iw - tw - px * 2 - 4, lx + haloR + 6));
        const by = Math.max(4, Math.min(ih - fs - py * 2 - 4, ly - fs / 2 - py));
        ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
        ctx.fillRect(bx, by, tw + px * 2, fs + py * 2);
        ctx.fillStyle = '#fecaca';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(label, bx + px, by + py);
      }
      ctx.restore();
    };
    drawLaserDot(wb.localLaser);
    drawLaserDot(wb.remoteLaser);

    if (badgeEl) {
      const f = wb.frames[wb.frameIdx];
      const tsStr = f?.timestampSec !== null && f?.timestampSec !== undefined ? `${f.timestampSec.toFixed(2)}s` : '';
      badgeEl.textContent = `F${wb.frameIdx + 1}/${wb.frames.length}${tsStr ? ` · ${tsStr}` : ''}`;
    }
    fitCanvasDisplaySize();
  }

  function buildFrameFlagsData(clip, frames) {
    const flagsMap = new Map();
    const phaseByFrame = new Map();
    if (!clip || !frames.length) return { flagsMap, phaseByFrame };

    const pushFlag = (fIdx, flag) => {
      const clamped = Math.max(0, Math.min(frames.length - 1, fIdx));
      if (!flagsMap.has(clamped)) flagsMap.set(clamped, []);
      flagsMap.get(clamped).push(flag);
    };

    const findingsList = Array.isArray(clip.report?.rankedFindings) ? clip.report.rankedFindings : [];
    findingsList.forEach((f, idx) => {
      const ts = parseTimestampSec(f.timestamp);
      if (ts === null) return;
      const fIdx = findClosestFrameIndex(frames, ts);
      const start = Math.max(0, fIdx - 1);
      const end = Math.min(frames.length - 1, fIdx + 1);
      for (let k = start; k <= end; k++) {
        pushFlag(k, {
          id: `ai_${idx}_${k}`,
          source: 'ai',
          tone: normalizeFlagTone(f.category),
          label: shortenFlagLabel(f.themeKey || f.title || 'Finding'),
          tooltip: f.summary || f.themeKey || '',
          findingIdx: idx
        });
      }
    });

    const coachPhases = Array.isArray(clip.report?._coachPhases) ? clip.report._coachPhases : [];
    const aiPhases = Array.isArray(clip.report?.phases) ? clip.report.phases : [];
    [...coachPhases, ...aiPhases].forEach((ph) => {
      const ts = Number.isFinite(Number(ph?.timestampSec))
        ? Number(ph.timestampSec)
        : parseTimestampSec(ph?.timestamp);
      if (ts === null) return;
      const fIdx = findClosestFrameIndex(frames, ts);
      if (!phaseByFrame.has(fIdx) && ph?.phase) {
        phaseByFrame.set(fIdx, String(ph.phase).trim());
      }
    });

    const coachFlags = Array.isArray(clip.report?._frameFlags) ? clip.report._frameFlags : [];
    coachFlags.forEach((cf) => {
      if (!cf || !String(cf.label || '').trim()) return;
      const fIdx = Number(cf.frameIdx);
      if (!Number.isFinite(fIdx)) return;
      const lbl = String(cf.label).trim().slice(0, 28);
      pushFlag(fIdx, {
        id: cf.id || `flg_${fIdx}_${lbl}`,
        source: 'coach',
        tone: normalizeFlagTone(cf.tone),
        label: lbl,
        author: cf.author || '',
        tooltip: cf.author ? `${cf.author}: ${lbl}` : lbl
      });
    });

    return { flagsMap, phaseByFrame };
  }

  async function addCoachFlag(rawLabel, tone) {
    if (!wb.clip || !wb.frames.length) return;
    const label = String(rawLabel || '').trim().slice(0, 28);
    if (!label) {
      onToast?.('Enter a short 2–3 word flag first.');
      return;
    }
    const existing = Array.isArray(wb.clip.report?._frameFlags) ? wb.clip.report._frameFlags : [];
    const nextFlags = [
      ...existing,
      {
        id: `flg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        frameIdx: wb.frameIdx,
        timestampSec: wb.frames[wb.frameIdx]?.timestampSec ?? null,
        tone: normalizeFlagTone(tone || wb.flagTone),
        label,
        author: getCommentAuthor(),
        createdAt: new Date().toISOString()
      }
    ];
    try {
      const updatedReport = await saveClipFrameFlags(wb.clip.id, wb.clip.report || {}, nextFlags);
      onFrameFlagsSaved?.(wb.clip.id, updatedReport);
      onToast?.(`Flag added to F${wb.frameIdx + 1}`);
    } catch (err) {
      onToast?.(`Could not save flag: ${err.message}`);
    }
  }

  async function deleteCoachFlag(flagId) {
    if (!wb.clip || !flagId) return;
    const existing = Array.isArray(wb.clip.report?._frameFlags) ? wb.clip.report._frameFlags : [];
    const nextFlags = existing.filter((f) => f.id !== flagId);
    try {
      const updatedReport = await saveClipFrameFlags(wb.clip.id, wb.clip.report || {}, nextFlags);
      onFrameFlagsSaved?.(wb.clip.id, updatedReport);
      onToast?.('Flag removed');
    } catch (err) {
      onToast?.(`Could not remove flag: ${err.message}`);
    }
  }

  function refreshActiveFrameOverlays() {
    if (stageFlagsEl) {
      stageFlagsEl.innerHTML = '';
      const flags = currentFlagsMap.get(wb.frameIdx) || [];
      for (const fl of flags) {
        const pill = document.createElement('span');
        pill.className = `flag-pill ${fl.tone}`;
        pill.title = fl.tooltip || fl.label;
        const txt = document.createElement('span');
        txt.textContent = fl.source === 'ai' ? `AI · ${fl.label}` : fl.label;
        pill.appendChild(txt);
        if (fl.source === 'coach' && wb.audience.canAddFlags) {
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'flag-pill-x';
          rm.textContent = '×';
          rm.title = 'Remove flag';
          rm.setAttribute('aria-label', `Remove flag ${fl.label}`);
          rm.addEventListener('click', (ev) => {
            ev.stopPropagation();
            deleteCoachFlag(fl.id);
          });
          pill.appendChild(rm);
        }
        stageFlagsEl.appendChild(pill);
      }
    }
    if (flagFrameTargetEl) {
      const cur = wb.frames[wb.frameIdx];
      const tsStr = cur?.timestampSec !== null && cur?.timestampSec !== undefined ? ` · ${cur.timestampSec.toFixed(2)}s` : '';
      flagFrameTargetEl.textContent = `F${wb.frameIdx + 1}${tsStr}`;
    }
    let activeCard = null;
    for (const el of frameCardEls) {
      const isAct = el.dataset.fidx === String(wb.frameIdx);
      el.classList.toggle('active', isAct);
      if (isAct) activeCard = el;
    }
    if (activeCard && wb.showFrameStrip && !wb.playing) {
      const strip = activeCard.parentElement;
      if (strip && strip.scrollWidth > strip.clientWidth) {
        const cardLeft = activeCard.offsetLeft;
        const cardRight = cardLeft + activeCard.offsetWidth;
        if (cardLeft < strip.scrollLeft) {
          strip.scrollTo({ left: Math.max(0, cardLeft - 8), behavior: 'smooth' });
        } else if (cardRight > strip.scrollLeft + strip.clientWidth) {
          strip.scrollTo({ left: cardRight - strip.clientWidth + 8, behavior: 'smooth' });
        }
      }
    }
  }

  function loadActiveFrame(idx) {
    if (!wb.frames.length) return;
    wb.frameIdx = Math.max(0, Math.min(wb.frames.length - 1, idx));
    if (scrubberEl) scrubberEl.value = String(wb.frameIdx);
    if (fsScrubEl) fsScrubEl.value = String(wb.frameIdx);
    const f = wb.frames[wb.frameIdx];
    const token = ++frameLoadToken;
    const expectedClipId = wb.clip?.id || '';
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (token !== frameLoadToken || (wb.clip?.id || '') !== expectedClipId) return;
      wb.activeImg = img;
      drawCanvas();
    };
    img.src = f.dataUrl;
    commentThreadHandle?.refreshFramePin?.();
    refreshActiveFrameOverlays();
    if (!applyingRemote) {
      onLiveFrame?.({ clipId: wb.clip?.id || '', frameIdx: wb.frameIdx, zoom: wb.zoom });
    }
  }

  function startPlayback() {
    if (wb.frames.length < 2) return;
    wb.playing = true;
    if (playBtnEl) playBtnEl.textContent = 'Pause';
    if (fsPlayBtnEl) fsPlayBtnEl.textContent = 'Pause';
    const baseMs = 120;
    const stepMs = Math.max(35, Math.round(baseMs / wb.speed));
    wb.playTimer = setInterval(() => {
      const next = (wb.frameIdx + 1) % wb.frames.length;
      loadActiveFrame(next);
    }, stepMs);
  }

  async function toggleRecording(withAudio) {
    if (wb.rec.active) {
      stopRecording();
      return;
    }
    if (!canvasEl || !wb.frames.length) {
      onToast('Load a clip with frames first.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      onToast('Recording is not supported in this browser.');
      return;
    }
    let micStream = null;
    if (withAudio) {
      try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        onToast(`Microphone blocked: ${err.message}`);
        return;
      }
    }
    const stream = canvasEl.captureStream(24);
    const tracks = [...stream.getVideoTracks()];
    if (micStream) tracks.push(...micStream.getAudioTracks());
    const combined = new MediaStream(tracks);
    const { mimeType, ext } = pickRecorderMime();

    let recorder;
    try {
      const opts = mimeType
        ? (withAudio
            ? { mimeType, videoBitsPerSecond: 1000000, audioBitsPerSecond: 64000 }
            : { mimeType, videoBitsPerSecond: 1000000 })
        : undefined;
      try {
        recorder = opts ? new MediaRecorder(combined, opts) : new MediaRecorder(combined);
      } catch {
        recorder = mimeType ? new MediaRecorder(combined, { mimeType }) : new MediaRecorder(combined);
      }
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      if (micStream) micStream.getTracks().forEach((t) => t.stop());
      onToast(`Could not start recorder: ${err.message}`);
      return;
    }

    wb.rec.active = true;
    wb.rec.recorder = recorder;
    wb.rec.chunks = [];
    wb.rec.mic = micStream;
    wb.rec.stream = stream;
    wb.rec.startMs = Date.now();
    wb.rec.withAudio = withAudio;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) wb.rec.chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(wb.rec.chunks, { type: mimeType || 'video/webm' });
      if (wb.pendingRec?.url) {
        try { URL.revokeObjectURL(wb.pendingRec.url); } catch {}
      }
      const url = URL.createObjectURL(blob);
      const durationSec = Math.max(1, Math.round((Date.now() - wb.rec.startMs) / 1000));
      const slug = (wb.clip?.playerName || 'clip').replace(/[^a-z0-9_-]+/gi, '_');
      const clipSlug = String(wb.clip?.clipType || wb.clip?.role || 'clip').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 32);
      const fileName = `${slug}-${clipSlug || 'clip'}-${withAudio ? 'voiceover' : 'screen-record'}-${new Date().toISOString().slice(0, 10)}.${ext}`;
      const defaultTitle = `${wb.clip?.clipType || (wb.clip?.role === 'bowling' ? 'Bowling' : 'Batting')} ${withAudio ? 'Voiceover' : 'Screen Record'}`;
      wb.pendingRec = {
        blob,
        url,
        fileName,
        mimeType: mimeType || 'video/webm',
        ext,
        withAudio,
        durationSec,
        title: defaultTitle,
        visibility: 'player',
        saving: false
      };
      onToast?.(`${withAudio ? 'Voiceover' : 'Screen Record'} ready (${durationSec}s) — preview & save below.`);
      render();
    };

    recorder.start(250);
    wb.rec.heartbeatTimer = setInterval(() => {
      if (wb.rec.active) drawCanvas();
    }, 250);
    const activeBtn = withAudio ? voiceBtnEl : screenBtnEl;
    const tick = () => {
      const s = Math.floor((Date.now() - wb.rec.startMs) / 1000);
      const m = Math.floor(s / 60);
      if (activeBtn) {
        activeBtn.textContent = `Stop (${m}:${String(s % 60).padStart(2, '0')})`;
        activeBtn.classList.add('btn-active');
      }
    };
    tick();
    wb.rec.timer = setInterval(tick, 500);
  }

  function updateStopwatchReadout() {
    if (!swReadoutEl) return;
    if (wb.markA === null && wb.markB === null) {
      swReadoutEl.textContent = 'Set A & B';
      return;
    }
    const fmt = (idx) => {
      const ts = wb.frames[idx]?.timestampSec;
      return ts !== null && ts !== undefined ? `${ts.toFixed(2)}s` : `F${idx + 1}`;
    };
    if (wb.markA !== null && wb.markB !== null) {
      const tsA = wb.frames[wb.markA]?.timestampSec;
      const tsB = wb.frames[wb.markB]?.timestampSec;
      if (tsA !== null && tsA !== undefined && tsB !== null && tsB !== undefined) {
        const ms = Math.round(Math.abs(tsB - tsA) * 1000);
        swReadoutEl.textContent = `${fmt(wb.markA)} → ${fmt(wb.markB)} (${ms} ms)`;
      } else {
        swReadoutEl.textContent = `${fmt(wb.markA)} → ${fmt(wb.markB)} (${Math.abs(wb.markB - wb.markA)}f)`;
      }
    } else if (wb.markA !== null) {
      swReadoutEl.textContent = `A: ${fmt(wb.markA)}`;
    }
  }

  function highlightFinding(idx, { scroll = false } = {}) {
    wb.highlightedFindingIdx = idx;
    findingCardEls.forEach((el, i) => {
      el.classList.toggle('highlighted', i === idx);
    });
    if (scroll && findingCardEls[idx]) {
      findingCardEls[idx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function render() {
    stopPlayback();
    stopRecording();
    exitStageFullscreen();
    container.innerHTML = '';
    findingCardEls = [];

    if (!wb.clip) {
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = wb.loadingFrames
        ? (wb.loadingMessage || 'Loading player clips...')
        : 'Select a clip from the filmstrip above to inspect frames and AI findings.';
      container.appendChild(empty);
      return;
    }

    const grid = document.createElement('section');
    grid.className = 'workbench';

    // === LEFT: VIDEO STAGE ===
    const leftPanel = document.createElement('div');
    leftPanel.className = 'panel';

    if (stageObserver) {
      stageObserver.disconnect();
      stageObserver = null;
    }
    const stageSlot = document.createElement('div');
    stageSlot.className = 'stage-slot';
    stageSlotEl = stageSlot;

    const stageWrap = document.createElement('div');
    stageWrap.className = 'stage-wrap';
    stageWrapEl = stageWrap;
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth = 0;
      let lastHeight = 0;
      stageObserver = new ResizeObserver(() => {
        const w = stageWrap.clientWidth;
        const h = stageWrap.clientHeight;
        if ((w && w !== lastWidth) || (isStageFullscreen() && h && h !== lastHeight)) {
          lastWidth = w;
          lastHeight = h;
          fitCanvasDisplaySize();
        }
      });
      stageObserver.observe(stageWrap);
    }
    canvasEl = document.createElement('canvas');
    canvasEl.className = `stage-canvas${wb.drawMode ? ' drawing' : ''}`;
    ctx = canvasEl.getContext('2d');

    badgeEl = document.createElement('div');
    badgeEl.className = 'stage-badge';
    badgeEl.textContent = wb.loadingFrames ? 'Loading frames...' : '—';

    stageFlagsEl = document.createElement('div');
    stageFlagsEl.className = 'stage-flags';

    fsBtnEl = document.createElement('button');
    fsBtnEl.type = 'button';
    fsBtnEl.className = 'stage-fs-btn';
    fsBtnEl.disabled = !wb.frames.length;
    setFsIcon(fsBtnEl, isStageFullscreen());
    fsBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      toggleStageFullscreen();
    });

    stageWrap.append(canvasEl, badgeEl, stageFlagsEl, fsBtnEl);
    if (!wb.frames.length) {
      const ov = document.createElement('div');
      ov.className = 'stage-empty';
      ov.textContent = wb.loadingFrames
        ? 'Loading clip frames from Supabase...'
        : (wb.clip.framesArchived
            ? 'Frames archived locally on your Mac (not stored in cloud).'
            : 'No frames available for this clip.');
      stageWrap.appendChild(ov);
    }

    // Canvas drawing, pinch-to-zoom, pan & tap-to-play/pause handlers
    const getNormPos = (ev) => {
      const rect = canvasEl.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height))
      };
    };
    const getDrawNormPos = (ev) => {
      const vp = getNormPos(ev);
      return mapViewportNormToImageNorm(vp.x, vp.y, wb.zoom, wb.panX, wb.panY);
    };
    const commitDraft = () => {
      if (!wb.draftShape) {
        wb.drawing = false;
        return;
      }
      const d = wb.draftShape;
      const minDist = 0.004 / Math.max(1, wb.zoom || 1);
      const isValid = d.type === 'pen'
        ? (Array.isArray(d.points) && d.points.length >= 2)
        : (Math.hypot((d.x2 ?? d.x1) - d.x1, (d.y2 ?? d.y1) - d.y1) > minDist);
      if (isValid) wb.drawings.push(d);
      wb.drawing = false;
      wb.draftShape = null;
      drawCanvas();
      if (!applyingRemote) {
        onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: null }, true);
      }
    };
    let tapStart = null;
    let panDrag = null;
    const activePointers = new Map();
    let pinchState = null;

    canvasEl.classList.toggle('laser', wb.laserMode);
    canvasEl.addEventListener('pointerdown', (ev) => {
      if (!wb.frames.length) return;
      if (wb.laserMode) {
        tapStart = null;
        const p = getNormPos(ev);
        wb.localLaser = { x: p.x, y: p.y, active: true };
        onLiveLaser?.({ surface: 'studio', x: p.x, y: p.y, active: true });
        drawCanvas();
        return;
      }
      if (!wb.drawMode) {
        activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (activePointers.size === 2) {
          tapStart = null;
          panDrag = null;
          const pts = Array.from(activePointers.values());
          const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          pinchState = { startDist: dist, startZoom: Math.max(1, wb.zoom) };
          try { canvasEl.setPointerCapture(ev.pointerId); } catch {}
          return;
        }
        if (ev.button === 0 || ev.pointerType === 'touch' || ev.pointerType === 'pen') {
          tapStart = { x: ev.clientX, y: ev.clientY, t: Date.now() };
          if (wb.zoom > 1.01) {
            panDrag = {
              pointerId: ev.pointerId,
              startX: ev.clientX,
              startY: ev.clientY,
              startPanX: wb.panX,
              startPanY: wb.panY,
              moved: false
            };
            try { canvasEl.setPointerCapture(ev.pointerId); } catch {}
          }
        }
        return;
      }
      tapStart = null;
      const p = getDrawNormPos(ev);
      const frameIdx = wb.drawScope === 'frame' ? wb.frameIdx : null;
      if (wb.drawTool === 'plumb') {
        wb.drawings.push({ type: 'plumb', x1: p.x, color: wb.drawColor, widthMul: wb.drawWidth, frameIdx });
        drawCanvas();
        if (!applyingRemote) {
          onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: null }, true);
        }
        return;
      }
      if (wb.drawTool === 'angle') {
        wb.pendingAngle.push(p);
        if (wb.pendingAngle.length === 3) {
          wb.drawings.push({
            type: 'angle',
            points: [...wb.pendingAngle],
            color: wb.drawColor,
            widthMul: wb.drawWidth,
            frameIdx
          });
          wb.pendingAngle = [];
          wb.hoverPoint = null;
          if (!applyingRemote) {
            onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: null }, true);
          }
        }
        drawCanvas();
        return;
      }
      canvasEl.setPointerCapture(ev.pointerId);
      wb.drawing = true;
      if (wb.drawTool === 'pen') {
        wb.draftShape = { type: 'pen', points: [p], color: wb.drawColor, widthMul: wb.drawWidth, frameIdx };
      } else {
        wb.draftShape = {
          type: wb.drawTool,
          x1: p.x,
          y1: p.y,
          x2: p.x,
          y2: p.y,
          color: wb.drawColor,
          widthMul: wb.drawWidth,
          frameIdx
        };
      }
      drawCanvas();
    });
    canvasEl.addEventListener('pointermove', (ev) => {
      if (wb.laserMode && wb.frames.length) {
        const p = getNormPos(ev);
        wb.localLaser = { x: p.x, y: p.y, active: true };
        onLiveLaser?.({ surface: 'studio', x: p.x, y: p.y, active: true });
        drawCanvas();
        return;
      }
      if (!wb.drawMode) {
        if (activePointers.has(ev.pointerId)) {
          activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        }
        if (pinchState && activePointers.size >= 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          wb.zoom = Math.max(1, Math.min(4, pinchState.startZoom * (dist / pinchState.startDist)));
          syncZoomUI();
          drawCanvas();
          return;
        }
        if (tapStart && Math.hypot(ev.clientX - tapStart.x, ev.clientY - tapStart.y) >= 10) {
          tapStart = null;
        }
        if (panDrag && panDrag.pointerId === ev.pointerId && wb.zoom > 1.01) {
          const rect = canvasEl.getBoundingClientRect();
          if (rect.width && rect.height) {
            const dx = ev.clientX - panDrag.startX;
            const dy = ev.clientY - panDrag.startY;
            if (Math.hypot(dx, dy) >= 5) panDrag.moved = true;
            if (panDrag.moved) {
              const half = 0.5 / wb.zoom;
              wb.panX = Math.max(half, Math.min(1 - half, panDrag.startPanX - dx / (rect.width * wb.zoom)));
              wb.panY = Math.max(half, Math.min(1 - half, panDrag.startPanY - dy / (rect.height * wb.zoom)));
              drawCanvas();
            }
          }
        }
        return;
      }
      if (wb.drawTool === 'angle' && wb.pendingAngle.length > 0) {
        wb.hoverPoint = getDrawNormPos(ev);
        drawCanvas();
        return;
      }
      if (!wb.drawing || !wb.draftShape) return;
      const p = getDrawNormPos(ev);
      if (wb.draftShape.type === 'pen') {
        wb.draftShape.points.push(p);
      } else {
        wb.draftShape.x2 = p.x;
        wb.draftShape.y2 = p.y;
      }
      drawCanvas();
      if (!applyingRemote) {
        onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: wb.draftShape }, false);
      }
    });
    canvasEl.addEventListener('pointerup', (ev) => {
      activePointers.delete(ev.pointerId);
      if (activePointers.size < 2) pinchState = null;
      if (panDrag && panDrag.pointerId === ev.pointerId) {
        const wasMoved = panDrag.moved;
        panDrag = null;
        if (wasMoved) {
          tapStart = null;
          return;
        }
      }
      if (tapStart && !wb.drawMode && !wb.laserMode) {
        const dt = Date.now() - tapStart.t;
        const dist = Math.hypot(ev.clientX - tapStart.x, ev.clientY - tapStart.y);
        tapStart = null;
        if (dist < 10 && dt < 350 && wb.frames.length >= 2) {
          if (wb.playing) stopPlayback();
          else startPlayback();
        }
        return;
      }
      tapStart = null;
      commitDraft();
    });
    canvasEl.addEventListener('pointercancel', (ev) => {
      activePointers.delete(ev.pointerId);
      if (activePointers.size < 2) pinchState = null;
      if (panDrag && panDrag.pointerId === ev.pointerId) panDrag = null;
      tapStart = null;
      commitDraft();
      if (wb.localLaser) {
        wb.localLaser = null;
        onLiveLaser?.({ surface: 'studio', x: 0, y: 0, active: false });
        drawCanvas();
      }
    });
    canvasEl.addEventListener('pointerleave', () => {
      let dirty = false;
      if (wb.hoverPoint) {
        wb.hoverPoint = null;
        dirty = true;
      }
      if (wb.localLaser) {
        wb.localLaser = null;
        onLiveLaser?.({ surface: 'studio', x: 0, y: 0, active: false });
        dirty = true;
      }
      if (dirty) drawCanvas();
    });

    stageSlot.appendChild(stageWrap);
    leftPanel.appendChild(stageSlot);

    // Scrubber + semantic finding markers
    const scrubWrap = document.createElement('div');
    scrubWrap.className = 'scrubber-wrap';
    const markersLayer = document.createElement('div');
    markersLayer.className = 'scrubber-markers';
    scrubberEl = document.createElement('input');
    scrubberEl.type = 'range';
    scrubberEl.className = 'scrubber-range';
    scrubberEl.min = '0';
    scrubberEl.max = String(Math.max(0, wb.frames.length - 1));
    scrubberEl.value = String(wb.frameIdx);
    scrubberEl.disabled = wb.frames.length < 2;
    scrubberEl.addEventListener('input', () => {
      stopPlayback();
      loadActiveFrame(Number(scrubberEl.value));
    });

    const findings = Array.isArray(wb.clip.report?.rankedFindings) ? wb.clip.report.rankedFindings : [];
    if (wb.frames.length > 1) {
      const markerList = [];
      const catPriority = { risk: 0, weakness: 1, strength: 2, comment: 3 };
      findings.forEach((f, idx) => {
        const ts = parseTimestampSec(f.timestamp);
        if (ts === null) return;
        const fIdx = findClosestFrameIndex(wb.frames, ts);
        const tone = normalizeFlagTone(f.category);
        const cat = tone === 'risk' ? 'risk' : (tone === 'positive' ? 'strength' : 'weakness');
        markerList.push({
          fIdx,
          cat,
          title: `${f.themeKey || 'Finding'} (${f.timestamp})`,
          onClick: () => {
            stopPlayback();
            loadActiveFrame(fIdx);
            highlightFinding(idx);
          }
        });
      });
      const coachFlags = Array.isArray(wb.clip.report?._frameFlags) ? wb.clip.report._frameFlags : [];
      coachFlags.forEach((cf) => {
        if (!cf || !String(cf.label || '').trim()) return;
        const fIdx = Number(cf.frameIdx);
        if (!Number.isFinite(fIdx) || fIdx < 0 || fIdx >= wb.frames.length) return;
        const tone = normalizeFlagTone(cf.tone);
        const cat = tone === 'risk' ? 'risk' : (tone === 'positive' ? 'strength' : 'weakness');
        markerList.push({
          fIdx,
          cat,
          title: `Coach: ${String(cf.label).trim()} (F${fIdx + 1})`,
          onClick: () => {
            stopPlayback();
            loadActiveFrame(fIdx);
          }
        });
      });
      const pinnedComments = Array.isArray(wb.clip.report?._comments) ? wb.clip.report._comments : [];
      pinnedComments.forEach((c) => {
        if (c.frameIdx === null || c.frameIdx === undefined) return;
        const fIdx = Number(c.frameIdx);
        if (!Number.isFinite(fIdx) || fIdx < 0 || fIdx >= wb.frames.length) return;
        markerList.push({
          fIdx,
          cat: 'comment',
          title: `${c.author || 'Coach'}: ${String(c.text || '').slice(0, 80)}`,
          onClick: () => {
            stopPlayback();
            loadActiveFrame(fIdx);
          }
        });
      });

      const byFrame = new Map();
      for (const m of markerList) {
        if (!byFrame.has(m.fIdx)) byFrame.set(m.fIdx, []);
        byFrame.get(m.fIdx).push(m);
      }

      for (const [fIdx, group] of byFrame.entries()) {
        group.sort((a, b) => (catPriority[a.cat] ?? 9) - (catPriority[b.cat] ?? 9));
        const pct = (fIdx / Math.max(1, wb.frames.length - 1)) * 100;
        const n = group.length;
        group.forEach((m, i) => {
          const dot = document.createElement('button');
          dot.type = 'button';
          dot.className = `scrubber-dot ${m.cat}`;
          dot.style.left = `${pct}%`;
          if (n > 1) {
            const offsetPx = Math.round((i - (n - 1) / 2) * 11);
            dot.style.marginLeft = `${offsetPx}px`;
          }
          dot.title = m.title;
          dot.addEventListener('click', m.onClick);
          markersLayer.appendChild(dot);
        });
      }
    }
    scrubWrap.append(markersLayer, scrubberEl);
    leftPanel.appendChild(scrubWrap);

    // Primary Coaching Bar
    const bar = document.createElement('div');
    bar.className = 'toolbar-row';
    const leftBtns = document.createElement('div');
    leftBtns.className = 'btn-group';

    playBtnEl = document.createElement('button');
    playBtnEl.type = 'button';
    playBtnEl.className = 'btn btn-primary';
    playBtnEl.textContent = 'Play';
    playBtnEl.disabled = wb.frames.length < 2;
    playBtnEl.addEventListener('click', () => (wb.playing ? stopPlayback() : startPlayback()));

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn';
    prevBtn.textContent = '←';
    prevBtn.title = 'Previous frame';
    prevBtn.setAttribute('aria-label', 'Previous frame');
    prevBtn.disabled = wb.frames.length < 2;
    prevBtn.addEventListener('click', () => { stopPlayback(); loadActiveFrame(wb.frameIdx - 1); });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn';
    nextBtn.textContent = '→';
    nextBtn.title = 'Next frame';
    nextBtn.setAttribute('aria-label', 'Next frame');
    nextBtn.disabled = wb.frames.length < 2;
    nextBtn.addEventListener('click', () => { stopPlayback(); loadActiveFrame(wb.frameIdx + 1); });

    const speedSel = document.createElement('select');
    speedSel.className = 'ctrl-select';
    speedSel.setAttribute('aria-label', 'Playback speed');
    for (const [val, lbl] of [[0.25, '0.25x'], [0.5, '0.5x'], [1, '1x']]) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = lbl;
      if (val === wb.speed) o.selected = true;
      speedSel.appendChild(o);
    }
    speedSel.addEventListener('change', () => {
      wb.speed = Number(speedSel.value) || 0.5;
      if (wb.playing) { stopPlayback(); startPlayback(); }
    });
    leftBtns.append(playBtnEl, prevBtn, nextBtn, speedSel);

    const rightBtns = document.createElement('div');
    rightBtns.className = 'btn-group';

    const drawBtn = document.createElement('button');
    drawBtn.type = 'button';
    drawBtn.className = `btn${wb.drawMode ? ' btn-primary' : ''}`;
    const drawColorDot = document.createElement('span');
    drawColorDot.className = 'draw-color-dot';
    drawColorDot.style.background = wb.drawColor;
    const drawBtnText = document.createElement('span');
    drawBtnText.textContent = wb.drawMode ? 'Draw: On' : 'Draw';
    drawBtn.append(drawColorDot, drawBtnText);

    const drawSubbar = document.createElement('div');
    drawSubbar.className = `draw-subbar${wb.drawMode ? ' open' : ''}`;
    drawBtnEl = drawBtn;
    drawBtnTextEl = drawBtnText;
    drawSubbarEl = drawSubbar;

    drawBtn.addEventListener('click', () => {
      wb.drawMode = !wb.drawMode;
      drawBtn.className = `btn${wb.drawMode ? ' btn-primary' : ''}`;
      drawBtnText.textContent = wb.drawMode ? 'Draw: On' : 'Draw';
      drawSubbar.classList.toggle('open', wb.drawMode);
      canvasEl.classList.toggle('drawing', wb.drawMode);
      if (!wb.drawMode) {
        wb.pendingAngle = [];
        wb.draftShape = null;
        wb.hoverPoint = null;
        wb.drawing = false;
        drawCanvas();
      }
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      wb.drawings = [];
      wb.draftShape = null;
      wb.pendingAngle = [];
      wb.hoverPoint = null;
      drawCanvas();
      if (!applyingRemote) {
        onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: null }, true);
      }
    });

    screenBtnEl = document.createElement('button');
    screenBtnEl.type = 'button';
    screenBtnEl.className = 'btn';
    screenBtnEl.textContent = 'Screen Record';
    screenBtnEl.disabled = !wb.frames.length;
    screenBtnEl.addEventListener('click', () => toggleRecording(false));

    voiceBtnEl = document.createElement('button');
    voiceBtnEl.type = 'button';
    voiceBtnEl.className = 'btn';
    voiceBtnEl.textContent = 'Voiceover';
    voiceBtnEl.disabled = !wb.frames.length;
    voiceBtnEl.addEventListener('click', () => toggleRecording(true));

    const splitBtn = document.createElement('button');
    splitBtn.type = 'button';
    splitBtn.className = 'btn';
    splitBtn.textContent = 'Split View';
    splitBtn.disabled = !wb.clip;
    splitBtn.addEventListener('click', () => {
      if (wb.clip) onCompareSplit?.(wb.clip.id, '');
    });

    const { flagsMap, phaseByFrame } = buildFrameFlagsData(wb.clip, wb.frames);
    currentFlagsMap = flagsMap;
    frameCardEls = [];

    const flagBtn = document.createElement('button');
    flagBtn.type = 'button';
    flagBtn.className = `btn${wb.flagBarOpen ? ' btn-primary' : ''}`;
    flagBtn.textContent = '+ Flag';
    flagBtn.title = 'Add a quick 2–3 word positive/issue/risk flag to the current frame';
    flagBtn.disabled = !wb.frames.length;
    flagBtnEl = flagBtn;

    const framesToggleBtn = document.createElement('button');
    framesToggleBtn.type = 'button';
    framesToggleBtn.className = `btn${wb.showFrameStrip ? ' btn-primary' : ''}`;
    framesToggleBtn.textContent = `Frames (${wb.frames.length})`;
    framesToggleBtn.title = 'Show or hide the frame thumbnail strip below the video';
    framesToggleBtn.disabled = !wb.frames.length;

    const recBtns = wb.audience.canRecord ? [screenBtnEl, voiceBtnEl] : [];
    if (wb.audience.canAddFlags) {
      rightBtns.append(flagBtn, framesToggleBtn, drawBtn, clearBtn, ...recBtns, splitBtn);
    } else {
      rightBtns.append(framesToggleBtn, drawBtn, clearBtn, ...recBtns, splitBtn);
    }
    bar.append(leftBtns, rightBtns);
    leftPanel.appendChild(bar);

    if (wb.pendingRec) {
      const pr = wb.pendingRec;
      const pBar = document.createElement('div');
      pBar.className = 'rec-preview-bar';

      const pHead = document.createElement('div');
      pHead.className = 'expand-top-row';
      const mbStr = pr.blob.size < 1024 * 1024
        ? `${Math.max(1, Math.round(pr.blob.size / 1024))} KB`
        : `${(pr.blob.size / (1024 * 1024)).toFixed(1)} MB`;
      const pTitle = document.createElement('strong');
      pTitle.textContent = `${pr.withAudio ? 'Voiceover' : 'Screen Record'} Ready (${pr.durationSec}s · ${mbStr} · ${pr.ext.toUpperCase()})`;
      const discardBtn = document.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'btn btn-danger-soft';
      discardBtn.textContent = 'Discard';
      discardBtn.disabled = Boolean(pr.saving);
      discardBtn.addEventListener('click', () => {
        if (wb.pendingRec?.url) {
          try { URL.revokeObjectURL(wb.pendingRec.url); } catch {}
        }
        wb.pendingRec = null;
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
        if (wb.pendingRec) wb.pendingRec.title = titleIn.value;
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
        if (wb.pendingRec) wb.pendingRec.visibility = visSel.value;
      });

      const saveRecBtn = document.createElement('button');
      saveRecBtn.type = 'button';
      saveRecBtn.className = 'btn btn-primary';
      saveRecBtn.textContent = pr.saving ? 'Saving...' : 'Save to Clip';
      saveRecBtn.disabled = Boolean(pr.saving) || !onSaveRecording;
      saveRecBtn.addEventListener('click', async () => {
        if (!wb.pendingRec || !onSaveRecording) return;
        wb.pendingRec.saving = true;
        saveRecBtn.disabled = true;
        saveRecBtn.textContent = 'Saving...';
        try {
          await onSaveRecording({
            clip: wb.clip,
            blob: pr.blob,
            fileName: pr.fileName,
            mimeType: pr.mimeType,
            withAudio: pr.withAudio,
            durationSec: pr.durationSec,
            title: titleIn.value.trim() || pr.title,
            visibility: visSel.value === 'coach' ? 'coach' : 'player',
            author: getCommentAuthor()
          });
          if (wb.pendingRec?.url) {
            try { URL.revokeObjectURL(wb.pendingRec.url); } catch {}
          }
          wb.pendingRec = null;
          render();
        } catch (err) {
          if (wb.pendingRec) wb.pendingRec.saving = false;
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
      leftPanel.appendChild(pBar);
    }

    // Expandable Drawing Tools & Color Picker Sub-bar
    const toolDefs = [
      ['pen', 'Free', 'Freehand pen'],
      ['line', 'Line', 'Straight reference line'],
      ['arrow', 'Arrow', 'Directional arrow (bat path / momentum)'],
      ['circle', 'Circle', 'Highlight circle (head / ball / front foot)'],
      ['plumb', 'Plumb', 'Click frame to drop a vertical anchor line'],
      ['angle', 'Angle', 'Click 3 points (leg, vertex, leg) to measure angle']
    ];
    const toolBtns = [];
    for (const [id, label, title] of toolDefs) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = `btn${wb.drawTool === id ? ' btn-primary' : ''}`;
      tb.textContent = label;
      tb.title = title;
      tb.addEventListener('click', () => {
        wb.drawTool = id;
        wb.pendingAngle = [];
        wb.hoverPoint = null;
        toolBtns.forEach((b) => b.classList.toggle('btn-primary', b.dataset.tool === id));
        if (id === 'plumb') onToast?.('Click anywhere on the frame to place a vertical plumb line');
        else if (id === 'angle') onToast?.('Click 3 points (leg, vertex, leg) to measure an angle');
        drawCanvas();
      });
      tb.dataset.tool = id;
      toolBtns.push(tb);
      drawSubbar.appendChild(tb);
    }

    const sep1 = document.createElement('span');
    sep1.className = 'draw-sep';
    drawSubbar.appendChild(sep1);

    const swatchColors = [
      ['#38bdf8', 'Cyan'],
      ['#ef4444', 'Red'],
      ['#22c55e', 'Green'],
      ['#f59e0b', 'Amber'],
      ['#f8fafc', 'White'],
      ['#e879f9', 'Magenta']
    ];
    const swatchBtns = [];
    const customColor = document.createElement('input');
    customColor.type = 'color';
    customColor.className = 'draw-color-custom';
    customColor.title = 'Custom draw color';
    customColor.value = wb.drawColor;

    const applyDrawColor = (hex) => {
      wb.drawColor = hex;
      drawColorDot.style.background = hex;
      customColor.value = hex;
      swatchBtns.forEach((b) => b.classList.toggle('active', b.dataset.color.toLowerCase() === hex.toLowerCase()));
    };

    for (const [hex, name] of swatchColors) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `draw-swatch${wb.drawColor.toLowerCase() === hex.toLowerCase() ? ' active' : ''}`;
      sw.style.background = hex;
      sw.dataset.color = hex;
      sw.title = name;
      sw.setAttribute('aria-label', `Draw color ${name}`);
      sw.addEventListener('click', () => applyDrawColor(hex));
      swatchBtns.push(sw);
      drawSubbar.appendChild(sw);
    }
    customColor.addEventListener('input', () => applyDrawColor(customColor.value));
    drawSubbar.appendChild(customColor);

    const sep2 = document.createElement('span');
    sep2.className = 'draw-sep';
    drawSubbar.appendChild(sep2);

    const widthSel = document.createElement('select');
    widthSel.className = 'mini-select';
    widthSel.setAttribute('aria-label', 'Stroke width');
    for (const [val, txt] of [[1, 'Thin'], [1.5, 'Med'], [2.3, 'Thick']]) {
      const o = document.createElement('option');
      o.value = String(val);
      o.textContent = txt;
      if (Math.abs(wb.drawWidth - val) < 0.05) o.selected = true;
      widthSel.appendChild(o);
    }
    widthSel.addEventListener('change', () => {
      wb.drawWidth = Number(widthSel.value) || 1.5;
    });

    const scopeBtn = document.createElement('button');
    scopeBtn.type = 'button';
    scopeBtn.className = `btn${wb.drawScope === 'frame' ? ' btn-primary' : ''}`;
    scopeBtn.textContent = wb.drawScope === 'frame' ? 'This Frame' : 'All Frames';
    scopeBtn.title = 'Toggle whether new drawings appear across all frames or only this frame';
    scopeBtn.addEventListener('click', () => {
      wb.drawScope = wb.drawScope === 'all' ? 'frame' : 'all';
      scopeBtn.textContent = wb.drawScope === 'frame' ? 'This Frame' : 'All Frames';
      scopeBtn.classList.toggle('btn-primary', wb.drawScope === 'frame');
    });

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn';
    undoBtn.textContent = 'Undo';
    undoBtn.title = 'Undo last drawing or pending angle point';
    undoBtn.addEventListener('click', () => {
      if (wb.pendingAngle.length > 0) {
        wb.pendingAngle.pop();
        if (!wb.pendingAngle.length) wb.hoverPoint = null;
      } else if (wb.drawings.length > 0) {
        wb.drawings.pop();
        if (!applyingRemote) {
          onLiveDraw?.({ clipId: wb.clip?.id || '', drawings: wb.drawings, draftShape: null }, true);
        }
      }
      drawCanvas();
    });

    drawSubbar.append(widthSel, scopeBtn, undoBtn);

    if (wb.audience.canAddFlags) {
      const saveDrawBtn = document.createElement('button');
      saveDrawBtn.type = 'button';
      saveDrawBtn.className = 'btn';
      const savedDrawCount = Array.isArray(wb.clip?.report?._drawings) ? wb.clip.report._drawings.length : 0;
      saveDrawBtn.textContent = savedDrawCount ? `Save Drawings (${savedDrawCount})` : 'Save Drawings';
      saveDrawBtn.title = 'Save current telestrator drawings onto this clip in Supabase (clear & save to remove)';
      saveDrawBtn.disabled = !wb.frames.length;
      saveDrawBtn.addEventListener('click', async () => {
        if (!wb.clip?.id) return;
        const prevText = saveDrawBtn.textContent;
        saveDrawBtn.disabled = true;
        saveDrawBtn.textContent = 'Saving...';
        try {
          const payload = wb.drawings.map((d) => ({ ...d }));
          const updatedReport = await saveClipDrawings(wb.clip.id, wb.clip.report || {}, payload);
          wb.clip.report = updatedReport;
          onClipUpdated?.(wb.clip.id, updatedReport);
          saveDrawBtn.textContent = payload.length ? `Save Drawings (${payload.length})` : 'Save Drawings';
          onToast?.(payload.length
            ? `Saved ${payload.length} drawing${payload.length === 1 ? '' : 's'} to clip`
            : 'Cleared saved drawings from clip');
        } catch (err) {
          saveDrawBtn.textContent = prevText;
          onToast?.(`Failed to save drawings: ${err?.message || err}`);
        } finally {
          saveDrawBtn.disabled = !wb.frames.length;
        }
      });
      drawSubbar.appendChild(saveDrawBtn);
    }

    leftPanel.appendChild(drawSubbar);

    // Collapsible Biomechanics Lab Drawer (closed by default, placed above the flag area)
    const lab = document.createElement('details');
    lab.className = 'lab-drawer';
    const labSum = document.createElement('summary');
    labSum.innerHTML = '<span>Biomechanics Lab</span><span class="section-label">Zoom · Ghost · Timer · PNG</span>';
    lab.appendChild(labSum);

    const labGrid = document.createElement('div');
    labGrid.className = 'lab-grid';

    const zoomLbl = document.createElement('label');
    zoomLbl.className = 'lab-field';
    zoomLbl.textContent = 'Zoom';
    const zoomSel = document.createElement('select');
    zoomSel.className = 'ctrl-select';
    for (const [z, txt] of [[1, '1x'], [1.5, '1.5x'], [2, '2x']]) {
      const o = document.createElement('option');
      o.value = String(z);
      o.textContent = txt;
      if (z === wb.zoom) o.selected = true;
      zoomSel.appendChild(o);
    }
    zoomSel.addEventListener('change', () => {
      wb.zoom = Number(zoomSel.value) || 1;
      drawCanvas();
      if (!applyingRemote) {
        onLiveFrame?.({ clipId: wb.clip?.id || '', frameIdx: wb.frameIdx, zoom: wb.zoom });
      }
    });
    zoomSelEl = zoomSel;
    zoomLbl.appendChild(zoomSel);

    const pinGhostBtn = document.createElement('button');
    pinGhostBtn.type = 'button';
    pinGhostBtn.className = 'btn';
    pinGhostBtn.textContent = wb.ghostImg ? 'Replace Ghost' : 'Pin Ghost';
    pinGhostBtn.disabled = !wb.frames.length;
    pinGhostBtn.addEventListener('click', () => {
      const cur = wb.frames[wb.frameIdx];
      if (!cur) return;
      const g = new Image();
      g.onload = () => {
        wb.ghostImg = g;
        pinGhostBtn.textContent = 'Replace Ghost';
        drawCanvas();
        onToast(`Pinned Frame ${wb.frameIdx + 1} as ghost overlay`);
      };
      g.src = cur.dataUrl;
    });

    const clearGhostBtn = document.createElement('button');
    clearGhostBtn.type = 'button';
    clearGhostBtn.className = 'btn';
    clearGhostBtn.textContent = 'Clear Ghost';
    clearGhostBtn.addEventListener('click', () => {
      wb.ghostImg = null;
      pinGhostBtn.textContent = 'Pin Ghost';
      drawCanvas();
    });

    const opLbl = document.createElement('label');
    opLbl.className = 'lab-field';
    opLbl.textContent = 'Ghost';
    const opRange = document.createElement('input');
    opRange.type = 'range';
    opRange.min = '0.05';
    opRange.max = '0.85';
    opRange.step = '0.05';
    opRange.value = String(wb.ghostOpacity);
    opRange.style.width = '76px';
    opRange.addEventListener('input', () => {
      wb.ghostOpacity = Number(opRange.value);
      drawCanvas();
    });
    opLbl.appendChild(opRange);

    const markABtn = document.createElement('button');
    markABtn.type = 'button';
    markABtn.className = 'btn';
    markABtn.textContent = 'Mark A';
    markABtn.disabled = !wb.frames.length;
    markABtn.addEventListener('click', () => { wb.markA = wb.frameIdx; updateStopwatchReadout(); });

    const markBBtn = document.createElement('button');
    markBBtn.type = 'button';
    markBBtn.className = 'btn';
    markBBtn.textContent = 'Mark B';
    markBBtn.disabled = !wb.frames.length;
    markBBtn.addEventListener('click', () => { wb.markB = wb.frameIdx; updateStopwatchReadout(); });

    swReadoutEl = document.createElement('span');
    swReadoutEl.style.fontFamily = 'var(--mono)';
    updateStopwatchReadout();

    const pngBtn = document.createElement('button');
    pngBtn.type = 'button';
    pngBtn.className = 'btn';
    pngBtn.textContent = 'Export PNG';
    pngBtn.disabled = !wb.frames.length;
    pngBtn.addEventListener('click', () => {
      if (!canvasEl) return;
      const a = document.createElement('a');
      a.href = canvasEl.toDataURL('image/png');
      a.download = `${(wb.clip?.playerName || 'clip').replace(/\s+/g, '_')}-F${wb.frameIdx + 1}.png`;
      a.click();
    });

    labGrid.append(zoomLbl, pinGhostBtn, clearGhostBtn, opLbl, markABtn, markBBtn, swReadoutEl, pngBtn);
    lab.appendChild(labGrid);
    leftPanel.appendChild(lab);

    // Expandable Quick Frame Flag Bar
    const flagSubbar = document.createElement('div');
    flagSubbar.className = `flag-subbar${wb.flagBarOpen ? ' open' : ''}`;
    flagSubbarEl = flagSubbar;

    const fRow1 = document.createElement('div');
    fRow1.className = 'flag-subbar-row';

    flagFrameTargetEl = document.createElement('span');
    flagFrameTargetEl.className = 'pill pill-accent';
    const curFrameObj = wb.frames[wb.frameIdx];
    const curTs = curFrameObj?.timestampSec !== null && curFrameObj?.timestampSec !== undefined ? ` · ${curFrameObj.timestampSec.toFixed(2)}s` : '';
    flagFrameTargetEl.textContent = `F${wb.frameIdx + 1}${curTs}`;

    const toneSeg = document.createElement('div');
    toneSeg.className = 'segmented';
    const toneBtns = [];
    for (const [val, lbl] of [['positive', 'Positive'], ['issue', 'Issue'], ['risk', 'Risk']]) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = `seg-btn${wb.flagTone === val ? ' active' : ''}`;
      tb.textContent = lbl;
      tb.addEventListener('click', () => {
        wb.flagTone = val;
        toneBtns.forEach((b) => b.classList.toggle('active', b.dataset.tone === val));
      });
      tb.dataset.tone = val;
      toneBtns.push(tb);
      toneSeg.appendChild(tb);
    }

    const flagInput = document.createElement('input');
    flagInput.type = 'text';
    flagInput.maxLength = 28;
    flagInput.className = 'ctrl-input flag-input';
    flagInput.placeholder = '2–3 words (e.g. Good eyes, Gully backlift)';
    flagInputEl = flagInput;

    const addFlagBtn = document.createElement('button');
    addFlagBtn.type = 'button';
    addFlagBtn.className = 'btn btn-primary';
    addFlagBtn.textContent = 'Add Flag';

    const submitFlag = async () => {
      const val = flagInput.value.trim();
      if (!val) return;
      addFlagBtn.disabled = true;
      await addCoachFlag(val, wb.flagTone);
      flagInput.value = '';
      addFlagBtn.disabled = false;
    };
    addFlagBtn.addEventListener('click', submitFlag);
    flagInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitFlag();
      }
    });

    fRow1.append(flagFrameTargetEl, toneSeg, flagInput, addFlagBtn);

    const presetsRow = document.createElement('div');
    presetsRow.className = 'flag-presets';
    const presets = wb.clip.role === 'bowling' ? BOWLING_FLAG_PRESETS : BATTING_FLAG_PRESETS;
    for (const [label, tone] of presets) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `flag-preset-chip ${tone}`;
      chip.textContent = `+ ${label}`;
      chip.addEventListener('click', () => addCoachFlag(label, tone));
      presetsRow.appendChild(chip);
    }
    flagSubbar.append(fRow1, presetsRow);
    if (wb.audience.canAddFlags) leftPanel.appendChild(flagSubbar);

    flagBtn.addEventListener('click', () => {
      wb.flagBarOpen = !wb.flagBarOpen;
      flagBtn.classList.toggle('btn-primary', wb.flagBarOpen);
      flagSubbar.classList.toggle('open', wb.flagBarOpen);
      if (wb.flagBarOpen) {
        refreshActiveFrameOverlays();
        setTimeout(() => flagInput.focus(), 20);
      }
    });

    // Collapsible Frame Thumbnail Strip with AI & Coach Flags
    const stripBox = document.createElement('div');
    stripBox.className = `frame-strip-box${wb.showFrameStrip && wb.frames.length ? ' open' : ''}`;

    const flaggedCount = Array.from(currentFlagsMap.keys()).length;
    const stripHead = document.createElement('div');
    stripHead.className = 'frame-strip-head';
    const stripLeft = document.createElement('div');
    stripLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const stripTitle = document.createElement('span');
    stripTitle.className = 'section-label';
    stripTitle.textContent = 'Frame Strip';

    const stripSeg = document.createElement('div');
    stripSeg.className = 'segmented';
    for (const [val, lbl] of [['all', `All (${wb.frames.length})`], ['flagged', `Flagged (${flaggedCount})`]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${wb.frameStripFilter === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => {
        wb.frameStripFilter = val;
        render();
      });
      stripSeg.appendChild(b);
    }
    stripLeft.append(stripTitle, stripSeg);

    const quickOpenFlagLink = document.createElement('button');
    quickOpenFlagLink.type = 'button';
    quickOpenFlagLink.className = 'link-btn';
    quickOpenFlagLink.textContent = '+ Flag this frame';
    quickOpenFlagLink.addEventListener('click', () => {
      wb.flagBarOpen = true;
      flagBtn.classList.add('btn-primary');
      flagSubbar.classList.add('open');
      refreshActiveFrameOverlays();
      setTimeout(() => flagInput.focus(), 20);
    });
    stripHead.append(stripLeft);
    if (wb.audience.canAddFlags) stripHead.append(quickOpenFlagLink);
    stripBox.appendChild(stripHead);

    const stripViewport = document.createElement('div');
    stripViewport.className = 'filmstrip-viewport';

    const stripEl = document.createElement('div');
    stripEl.className = 'frame-strip';
    const visibleIndices = wb.frames
      .map((_, i) => i)
      .filter((i) => wb.frameStripFilter === 'all' || (currentFlagsMap.get(i)?.length || 0) > 0);

    if (!visibleIndices.length) {
      const emp = document.createElement('div');
      emp.className = 'kpi-sub';
      emp.style.padding = '8px 4px';
      emp.textContent = 'No flagged frames yet — switch to All or add a flag with + Flag.';
      stripEl.appendChild(emp);
    } else {
      for (const i of visibleIndices) {
        const f = wb.frames[i];
        const fFlags = currentFlagsMap.get(i) || [];
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.fidx = String(i);
        card.className = `frame-thumb-card${i === wb.frameIdx ? ' active' : ''}${fFlags.length ? ' has-flags' : ''}`;

        const imgWrap = document.createElement('div');
        imgWrap.className = 'frame-thumb-img-wrap';
        const img = document.createElement('img');
        img.src = f.dataUrl;
        img.alt = `Frame ${i + 1}`;
        img.loading = 'lazy';
        imgWrap.appendChild(img);

        const phaseLbl = phaseByFrame.get(i);
        if (phaseLbl) {
          const pTag = document.createElement('span');
          pTag.className = 'frame-phase-tag';
          pTag.textContent = phaseLbl;
          imgWrap.appendChild(pTag);
        }

        const meta = document.createElement('div');
        meta.className = 'frame-thumb-meta';
        const tsStr = f.timestampSec !== null && f.timestampSec !== undefined ? ` · ${f.timestampSec.toFixed(2)}s` : '';
        meta.textContent = `F${i + 1}${tsStr}`;

        card.append(imgWrap, meta);

        if (fFlags.length) {
          const flWrap = document.createElement('div');
          flWrap.className = 'frame-thumb-flags';
          for (const fl of fFlags.slice(0, 2)) {
            const chip = document.createElement('span');
            chip.className = `frame-flag-chip ${fl.tone}`;
            chip.textContent = fl.label;
            chip.title = fl.tooltip || fl.label;
            flWrap.appendChild(chip);
          }
          if (fFlags.length > 2) {
            const more = document.createElement('span');
            more.className = 'frame-flag-chip';
            more.textContent = `+${fFlags.length - 2}`;
            flWrap.appendChild(more);
          }
          card.appendChild(flWrap);
        }

        card.addEventListener('click', () => {
          stopPlayback();
          loadActiveFrame(i);
          const aiHit = fFlags.find((fl) => fl.source === 'ai' && fl.findingIdx !== undefined);
          if (aiHit) highlightFinding(aiHit.findingIdx);
        });
        frameCardEls.push(card);
        stripEl.appendChild(card);
      }
    }

    const fLeftArrow = document.createElement('button');
    fLeftArrow.type = 'button';
    fLeftArrow.className = 'filmstrip-nav-btn compact left hidden';
    fLeftArrow.textContent = '‹';
    fLeftArrow.setAttribute('aria-label', 'Scroll frames left');
    fLeftArrow.title = 'Scroll frames left';

    const fRightArrow = document.createElement('button');
    fRightArrow.type = 'button';
    fRightArrow.className = 'filmstrip-nav-btn compact right hidden';
    fRightArrow.textContent = '›';
    fRightArrow.setAttribute('aria-label', 'Scroll frames right');
    fRightArrow.title = 'Scroll frames right';

    const updateFrameStripArrows = () => {
      const maxScroll = Math.max(0, stripEl.scrollWidth - stripEl.clientWidth);
      const canLeft = stripEl.scrollLeft > 2;
      const canRight = maxScroll > 2 && stripEl.scrollLeft < maxScroll - 2;
      fLeftArrow.classList.toggle('hidden', !canLeft);
      fRightArrow.classList.toggle('hidden', !canRight);
    };

    const scrollFrameStripBy = (dir) => {
      const step = Math.max(280, Math.round(stripEl.clientWidth * 0.75));
      stripEl.scrollBy({ left: dir * step, behavior: 'smooth' });
    };

    fLeftArrow.addEventListener('click', (ev) => {
      ev.stopPropagation();
      scrollFrameStripBy(-1);
    });
    fRightArrow.addEventListener('click', (ev) => {
      ev.stopPropagation();
      scrollFrameStripBy(1);
    });
    stripEl.addEventListener('scroll', updateFrameStripArrows, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      const fro = new ResizeObserver(() => updateFrameStripArrows());
      fro.observe(stripEl);
    }

    stripViewport.append(fLeftArrow, stripEl, fRightArrow);
    stripBox.appendChild(stripViewport);
    leftPanel.appendChild(stripBox);

    framesToggleBtn.addEventListener('click', () => {
      wb.showFrameStrip = !wb.showFrameStrip;
      setLocalItem('show_frame_strip', wb.showFrameStrip ? '1' : '0');
      framesToggleBtn.classList.toggle('btn-primary', wb.showFrameStrip);
      stripBox.classList.toggle('open', wb.showFrameStrip && wb.frames.length > 0);
      if (wb.showFrameStrip) {
        refreshActiveFrameOverlays();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateFrameStripArrows);
        else updateFrameStripArrows();
      }
    });

    refreshActiveFrameOverlays();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateFrameStripArrows);
    else updateFrameStripArrows();

    // === RIGHT: EVIDENCE-LINKED AI REPORT ===
    const rightPanel = document.createElement('div');
    rightPanel.className = 'panel';

    const rep = wb.clip.report || {};
    const head = document.createElement('div');
    head.className = 'report-head';
    const headTop = document.createElement('div');
    headTop.className = 'report-head-top';
    const rTitle = document.createElement('h2');
    rTitle.className = 'report-title';
    rTitle.textContent = wb.clip.clipType || (wb.clip.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');

    const runAiBtn = document.createElement('button');
    runAiBtn.type = 'button';
    runAiBtn.className = `btn${wb.clip.hasAnalysis ? '' : ' btn-primary'}`;
    runAiBtn.textContent = wb.aiBusy
      ? (wb.aiStatus || 'Analyzing...')
      : (wb.clip.hasAnalysis ? 'Re-run AI' : 'Run AI');
    runAiBtn.disabled = wb.aiBusy || !wb.frames.length;
    runAiBtn.title = 'Analyze this clip with Gemini using its frames, Clip Notes, and Frame Flags';
    runAiBtn.addEventListener('click', () => onRunClipAI?.(wb.clip, wb.frames));
    runAiBtnEl = runAiBtn;

    const editClipBtn = document.createElement('button');
    editClipBtn.type = 'button';
    editClipBtn.className = `btn${wb.editMetaOpen ? ' btn-primary' : ''}`;
    editClipBtn.textContent = wb.editMetaOpen ? 'Close Edit' : 'Edit Clip';
    editClipBtn.title = 'Switch Batting/Bowling, move to another player, edit date/tag, or delete clip';
    editClipBtn.addEventListener('click', () => {
      wb.editMetaOpen = !wb.editMetaOpen;
      render();
    });

    const headActions = document.createElement('div');
    headActions.className = 'btn-group';
    if (wb.audience.canEditClipMeta) headActions.append(editClipBtn);
    if (wb.audience.canRunAi) headActions.append(runAiBtn);
    headTop.append(rTitle, headActions);

    const pillRow = document.createElement('div');
    pillRow.className = 'pill-row';
    const rolePill = document.createElement(wb.audience.canEditClipMeta ? 'button' : 'span');
    if (wb.audience.canEditClipMeta) rolePill.type = 'button';
    rolePill.className = `pill${wb.audience.canEditClipMeta ? ' pill-clickable' : ''} ${wb.clip.role === 'bowling' ? 'pill-bowling' : 'pill-batting'}`;
    rolePill.textContent = wb.clip.role;
    if (wb.audience.canEditClipMeta) {
      rolePill.title = 'Click to edit discipline / clip details';
      rolePill.addEventListener('click', () => {
        wb.editMetaOpen = !wb.editMetaOpen;
        render();
      });
    }
    pillRow.appendChild(rolePill);

    if (wb.clip.footwork) {
      const fwCorrected = Boolean(rep._aiCorrection?.coachFootwork && rep._aiCorrection.coachFootwork !== rep._aiCorrection.aiFootwork);
      const fwPill = document.createElement('span');
      fwPill.className = `pill ${fwCorrected ? 'pill-batting' : ''}`;
      fwPill.textContent = fwCorrected ? `${wb.clip.footwork} (corrected)` : wb.clip.footwork;
      pillRow.appendChild(fwPill);
    }
    if (wb.clip.cameraAngle) {
      const angPill = document.createElement('span');
      angPill.className = 'pill';
      angPill.textContent = wb.clip.cameraAngle;
      pillRow.appendChild(angPill);
    }
    if (wb.clip.rating !== null) {
      const rtPill = document.createElement('span');
      rtPill.className = 'pill pill-accent';
      rtPill.textContent = `${wb.clip.rating.toFixed(1)} / 10`;
      pillRow.appendChild(rtPill);
    }
    const dtPill = document.createElement('span');
    dtPill.className = 'pill';
    dtPill.textContent = wb.clip.dateKey;
    pillRow.appendChild(dtPill);
    head.append(headTop, pillRow);

    if (wb.editMetaOpen && wb.audience.canEditClipMeta) {
      const editBar = document.createElement('div');
      editBar.className = 'clip-edit-bar';

      const editGrid = document.createElement('div');
      editGrid.className = 'clip-edit-grid';

      const roleWrap = document.createElement('label');
      roleWrap.className = 'ai-field';
      const roleLbl = document.createElement('span');
      roleLbl.className = 'section-label';
      roleLbl.textContent = 'Discipline';
      const roleSel = document.createElement('select');
      roleSel.className = 'ctrl-select';
      for (const [val, txt] of [['batting', 'Batting'], ['bowling', 'Bowling']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (wb.clip.role === val) o.selected = true;
        roleSel.appendChild(o);
      }
      roleWrap.append(roleLbl, roleSel);

      const playerWrap = document.createElement('label');
      playerWrap.className = 'ai-field';
      const playerLbl = document.createElement('span');
      playerLbl.className = 'section-label';
      playerLbl.textContent = 'Player';
      const playerSel = document.createElement('select');
      playerSel.className = 'ctrl-select';
      const NEW_PLAYER_VAL = '__new_player__';
      const playerList = Array.isArray(getPlayers?.()) ? getPlayers().map((p) => p.name).filter(Boolean) : [];
      if (wb.clip.playerName && !playerList.some((n) => n.toLowerCase() === wb.clip.playerName.toLowerCase())) {
        playerList.unshift(wb.clip.playerName);
      }
      const seenP = new Set();
      for (const name of playerList) {
        const k = name.toLowerCase();
        if (seenP.has(k)) continue;
        seenP.add(k);
        const o = document.createElement('option');
        o.value = name;
        o.textContent = name;
        if (name === wb.clip.playerName) o.selected = true;
        playerSel.appendChild(o);
      }
      const newOpt = document.createElement('option');
      newOpt.value = NEW_PLAYER_VAL;
      newOpt.textContent = '+ New player...';
      playerSel.appendChild(newOpt);
      const newPlayerIn = document.createElement('input');
      newPlayerIn.type = 'text';
      newPlayerIn.className = 'ctrl-input';
      newPlayerIn.placeholder = 'Enter player name';
      newPlayerIn.style.display = 'none';
      playerSel.addEventListener('change', () => {
        if (playerSel.value === NEW_PLAYER_VAL) {
          newPlayerIn.style.display = '';
          newPlayerIn.focus();
        } else {
          newPlayerIn.style.display = 'none';
        }
      });
      playerWrap.append(playerLbl, playerSel, newPlayerIn);

      const dateWrap = document.createElement('label');
      dateWrap.className = 'ai-field';
      const dateLbl = document.createElement('span');
      dateLbl.className = 'section-label';
      dateLbl.textContent = 'Session Date';
      const dateIn = document.createElement('input');
      dateIn.type = 'date';
      dateIn.className = 'ctrl-input';
      dateIn.value = /^\d{4}-\d{2}-\d{2}$/.test(wb.clip.dateKey || '')
        ? wb.clip.dateKey
        : new Date().toISOString().slice(0, 10);
      dateWrap.append(dateLbl, dateIn);

      const tagWrap = document.createElement('label');
      tagWrap.className = 'ai-field';
      const tagLbl = document.createElement('span');
      tagLbl.className = 'section-label';
      tagLbl.textContent = 'Tag / Shot';
      const tagIn = document.createElement('input');
      tagIn.type = 'text';
      tagIn.className = 'ctrl-input';
      tagIn.placeholder = 'e.g. Outswinger, Cover Drive';
      tagIn.value = wb.clip.sessionTag || wb.clip.clipType || '';
      tagWrap.append(tagLbl, tagIn);

      editGrid.append(roleWrap, playerWrap, dateWrap, tagWrap);

      const editActions = document.createElement('div');
      editActions.className = 'toolbar-row';
      const leftActs = document.createElement('div');
      leftActs.className = 'btn-group';
      const saveMetaBtn = document.createElement('button');
      saveMetaBtn.type = 'button';
      saveMetaBtn.className = 'btn btn-primary';
      saveMetaBtn.textContent = 'Save Details';
      const cancelMetaBtn = document.createElement('button');
      cancelMetaBtn.type = 'button';
      cancelMetaBtn.className = 'btn';
      cancelMetaBtn.textContent = 'Cancel';
      cancelMetaBtn.addEventListener('click', () => {
        wb.editMetaOpen = false;
        render();
      });
      leftActs.append(saveMetaBtn, cancelMetaBtn);

      const delClipBtn = document.createElement('button');
      delClipBtn.type = 'button';
      delClipBtn.className = 'btn btn-danger-soft';
      delClipBtn.textContent = 'Delete Clip';

      saveMetaBtn.addEventListener('click', async () => {
        const nextPlayer = playerSel.value === NEW_PLAYER_VAL ? newPlayerIn.value.trim() : playerSel.value.trim();
        if (!nextPlayer) {
          onToast('Choose or enter a player name.');
          newPlayerIn.focus();
          return;
        }
        const prevRole = wb.clip.role;
        const prevPlayer = wb.clip.playerName;
        const wasAnalyzed = wb.clip.hasAnalysis;
        saveMetaBtn.disabled = true;
        delClipBtn.disabled = true;
        saveMetaBtn.textContent = 'Saving...';
        try {
          const updated = await updateClipMetadata(wb.clip.id, wb.clip.report, {
            playerName: nextPlayer,
            role: roleSel.value,
            dateKey: dateIn.value,
            existingFileStamp: wb.clip.fileStamp || '',
            sessionTag: tagIn.value.trim()
          });
          wb.editMetaOpen = false;
          onClipMetaSaved?.(wb.clip.id, updated);
          if (wasAnalyzed && updated.role !== prevRole) {
            onToast(`Updated to ${updated.role === 'bowling' ? 'Bowling' : 'Batting'} — click Re-run AI to refresh analysis`);
          } else if (updated.playerName !== prevPlayer) {
            onToast(`Moved clip to ${updated.playerName}`);
          } else {
            onToast('Clip details saved');
          }
        } catch (err) {
          saveMetaBtn.disabled = false;
          delClipBtn.disabled = false;
          saveMetaBtn.textContent = 'Save Details';
          onToast(`Save failed: ${err.message}`);
        }
      });

      delClipBtn.addEventListener('click', async () => {
        const ok = await confirmDialog('Delete this clip permanently? This cannot be undone.', { danger: true, title: 'Delete Clip', confirmLabel: 'Delete Clip' });
        if (!ok) return;
        saveMetaBtn.disabled = true;
        delClipBtn.disabled = true;
        delClipBtn.textContent = 'Deleting...';
        try {
          const targetId = wb.clip.id;
          await deleteStoredClip(targetId);
          wb.editMetaOpen = false;
          onClipDeleted?.(targetId);
        } catch (err) {
          saveMetaBtn.disabled = false;
          delClipBtn.disabled = false;
          delClipBtn.textContent = 'Delete Clip';
          onToast(`Delete failed: ${err.message}`);
        }
      });

      editActions.append(leftActs, delClipBtn);
      editBar.append(editGrid, editActions);
      head.appendChild(editBar);
    }

    // Compact Correct AI strip (batting clips, safe report-only update)
    if (wb.audience.canCorrectAi && wb.clip.role === 'batting' && wb.clip.hasAnalysis) {
      const cBar = document.createElement('div');
      cBar.className = 'correct-bar';
      const cLbl = document.createElement('span');
      cLbl.style.cssText = 'font-weight:700; color:#7dd3fc;';
      cLbl.textContent = 'Correct AI:';

      const fwSel = document.createElement('select');
      fwSel.className = 'ctrl-select';
      fwSel.setAttribute('aria-label', 'Correct footwork');
      for (const [val, txt] of [['', 'Footwork'], ['front-foot', 'front-foot'], ['back-foot', 'back-foot'], ['neutral', 'neutral']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (wb.clip.footwork === val) o.selected = true;
        fwSel.appendChild(o);
      }

      const angSel = document.createElement('select');
      angSel.className = 'ctrl-select';
      angSel.setAttribute('aria-label', 'Correct camera angle');
      for (const [val, txt] of [['', 'Angle'], ['front-on', 'front-on'], ['side-on-off', 'side-on-off'], ['side-on-leg', 'side-on-leg'], ['behind', 'behind']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = txt;
        if (wb.clip.cameraAngle === val) o.selected = true;
        angSel.appendChild(o);
      }

      const reasonIn = document.createElement('input');
      reasonIn.type = 'text';
      reasonIn.className = 'ctrl-input';
      reasonIn.placeholder = 'Reason (optional)';
      reasonIn.value = rep._aiCorrection?.reason || '';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-primary';
      saveBtn.textContent = rep._aiCorrection?.savedAt ? 'Update' : 'Save';
      saveBtn.addEventListener('click', async () => {
        const nextFw = fwSel.value;
        const nextAng = angSel.value;
        const reason = reasonIn.value.trim();
        if (!nextFw && !nextAng && !reason) {
          onToast('Select footwork, angle, or add a reason.');
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        try {
          const prev = rep._aiCorrection || {};
          const entry = {
            sessionId: wb.clip.id,
            discipline: 'batting',
            handedness: wb.clip.handedness || '',
            playerName: wb.clip.playerName || '',
            aiFootwork: prev.aiFootwork || wb.clip.footwork || '',
            coachFootwork: nextFw || wb.clip.footwork || '',
            cameraAngle: nextAng || wb.clip.cameraAngle || '',
            aiShot: prev.aiShot || wb.clip.clipType || '',
            coachShot: wb.clip.clipType || '',
            reason,
            savedAt: new Date().toISOString()
          };
          const updatedReport = await saveClipCorrection(wb.clip.id, rep, entry);
          onCorrectionSaved(wb.clip.id, updatedReport);
          onToast('Correction saved (synced to Supabase)');
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save';
          onToast(`Save failed: ${err.message}`);
        }
      });

      cBar.append(cLbl, fwSel, angSel, reasonIn, saveBtn);
      head.appendChild(cBar);
    }

    rightPanel.appendChild(head);

    const buildClipCommentsCard = () => {
      const card = document.createElement('div');
      card.className = 'comments-card';
      const comments = Array.isArray(rep._comments) ? rep._comments : [];
      const legacyNotes = extractLegacyClipNotes(rep);

      const cHead = document.createElement('div');
      cHead.className = 'card-head-row';
      const cLbl = document.createElement('span');
      cLbl.className = 'section-label';
      cLbl.textContent = `Clip Notes (${comments.length})`;
      cHead.appendChild(cLbl);
      card.appendChild(cHead);

      commentThreadHandle = renderCommentThread({
        comments,
        legacyNotes,
        readOnly: !wb.audience.canAddNotes,
        emptyText: wb.audience.canAddNotes ? 'No clip notes yet. Pin a note to the current frame below.' : 'No clip notes yet.',
        placeholder: 'Write a note on this frame or clip...',
        framePin: {
          getFrameInfo: () => ({
            frameIdx: wb.frameIdx,
            timestampSec: wb.frames[wb.frameIdx]?.timestampSec ?? null,
            totalFrames: wb.frames.length
          }),
          enabledByDefault: true
        },
        onJumpFrame: (idx) => {
          stopPlayback();
          loadActiveFrame(idx);
          stageWrapEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        },
        onAdd: async ({ author, text, frameIdx, timestampSec }) => {
          try {
            const next = [
              ...comments,
              {
                id: createCommentId(),
                author,
                text,
                frameIdx,
                timestampSec,
                createdAt: new Date().toISOString()
              }
            ];
            const updatedReport = await saveClipComments(wb.clip.id, rep, next);
            onCommentsSaved?.(wb.clip.id, updatedReport);
            onToast?.('Clip note saved');
          } catch (err) {
            onToast?.(`Failed to post note: ${err.message}`);
            throw err;
          }
        },
        onEdit: async (commentId, newText) => {
          try {
            const next = comments.map((c) => (c.id === commentId
              ? { ...c, text: newText, editedAt: new Date().toISOString() }
              : c));
            const updatedReport = await saveClipComments(wb.clip.id, rep, next);
            onCommentsSaved?.(wb.clip.id, updatedReport);
            onToast?.('Clip note updated');
          } catch (err) {
            onToast?.(`Failed to update note: ${err.message}`);
            throw err;
          }
        },
        onDelete: async (commentId) => {
          try {
            const next = comments.filter((c) => c.id !== commentId);
            const updatedReport = await saveClipComments(wb.clip.id, rep, next);
            onCommentsSaved?.(wb.clip.id, updatedReport);
            onToast?.('Clip note deleted');
          } catch (err) {
            onToast?.(`Failed to delete note: ${err.message}`);
            throw err;
          }
        }
      });
      card.appendChild(commentThreadHandle.element);
      return card;
    };

    const buildClipRecordingsCard = () => {
      const clipRecs = (Array.isArray(wb.sessionRecordings) ? wb.sessionRecordings : [])
        .filter((r) => r && r.clipId === wb.clip.id && isRecordingVisibleToAudience(r, wb.audience));
      if (!clipRecs.length && !wb.audience.canRecord) return null;

      const card = document.createElement('div');
      card.className = 'comments-card';
      const cHead = document.createElement('div');
      cHead.className = 'card-head-row';
      const cLbl = document.createElement('span');
      cLbl.className = 'section-label';
      cLbl.textContent = `Recordings (${clipRecs.length})`;
      cHead.appendChild(cLbl);
      card.appendChild(cHead);
      card.appendChild(renderRecordingsList({
        recordings: clipRecs,
        audience: wb.audience,
        emptyText: 'No voiceovers or screen recordings saved on this clip yet.',
        onToggleVisibility: onToggleRecordingVisibility,
        onDelete: onDeleteRecording,
        onToast
      }));
      return card;
    };

    const buildCoachFlagsSection = () => {
      const cFlags = Array.isArray(rep._frameFlags) ? rep._frameFlags.filter((cf) => cf && String(cf.label || '').trim()) : [];
      if (!cFlags.length) return null;
      const box = document.createElement('div');
      box.className = 'coach-flags-report';
      const lbl = document.createElement('span');
      lbl.className = 'section-label';
      lbl.textContent = `Coach Frame Flags (${cFlags.length})`;
      const row = document.createElement('div');
      row.className = 'explorer-clip-flags';
      for (const cf of cFlags) {
        const fIdx = Number.isFinite(Number(cf.frameIdx)) ? Number(cf.frameIdx) : null;
        const tone = normalizeFlagTone(cf.tone);
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `explorer-flag-chip compact ${tone}`;
        chip.textContent = fIdx !== null ? `${String(cf.label).trim()} · F${fIdx + 1}` : String(cf.label).trim();
        chip.title = fIdx !== null ? `Jump to Frame ${fIdx + 1}` : String(cf.label).trim();
        if (fIdx !== null) {
          chip.addEventListener('click', () => {
            stopPlayback();
            loadActiveFrame(fIdx);
          });
        }
        row.appendChild(chip);
      }
      box.append(lbl, row);
      return box;
    };

    if (!wb.clip.hasAnalysis) {
      const noAi = document.createElement('div');
      noAi.className = 'empty-box';
      noAi.textContent = 'Frames saved — no AI analysis yet. Click Run AI above (or Analyze Unanalyzed in the filmstrip) to populate findings here.';
      rightPanel.appendChild(noAi);
      const cfSec = buildCoachFlagsSection();
      if (cfSec) rightPanel.appendChild(cfSec);
      rightPanel.appendChild(buildClipCommentsCard());
      const recsCard = buildClipRecordingsCard();
      if (recsCard) rightPanel.appendChild(recsCard);
    } else {
      const reportGrid = document.createElement('div');
      reportGrid.className = 'report-grid';
      const leftCol = document.createElement('div');
      leftCol.className = 'report-col';
      const rightCol = document.createElement('div');
      rightCol.className = 'report-col';
      rightCol.appendChild(buildClipCommentsCard());
      const recsCard = buildClipRecordingsCard();
      if (recsCard) rightCol.appendChild(recsCard);

      if (rep.overview) {
        const ov = document.createElement('p');
        ov.className = 'overview-text';
        ov.textContent = rep.overview;
        leftCol.appendChild(ov);
      }

      const cfSec = buildCoachFlagsSection();
      if (cfSec) leftCol.appendChild(cfSec);

      if (findings.length) {
        const fLbl = document.createElement('span');
        fLbl.className = 'section-label';
        fLbl.textContent = 'Ranked Findings';
        leftCol.appendChild(fLbl);

        const fList = document.createElement('div');
        fList.className = 'finding-list';
        findings.forEach((f, idx) => {
          const cat = String(f.category || '').toLowerCase();
          const catLabel = cat === 'strength' ? 'Strength' : (cat === 'risk' ? 'Risk' : 'Weakness');
          const catPillCls = cat === 'strength' ? 'pill-batting' : (cat === 'risk' ? 'pill-risk' : 'pill-bowling');
          const card = document.createElement('div');
          card.className = `finding-card clickable ${cat}${wb.highlightedFindingIdx === idx ? ' highlighted' : ''}`;

          const rank = document.createElement('div');
          rank.className = 'finding-rank';
          rank.textContent = String(f.rank || idx + 1);

          const body = document.createElement('div');
          body.className = 'finding-body';
          const top = document.createElement('div');
          top.className = 'finding-top';
          const theme = document.createElement('span');
          theme.className = 'finding-theme';
          theme.textContent = f.themeKey || f.title || 'Observation';
          top.appendChild(theme);

          const topMeta = document.createElement('span');
          topMeta.className = 'finding-top-meta';
          const catPill = document.createElement('span');
          catPill.className = `pill ${catPillCls}`;
          catPill.textContent = catLabel;
          topMeta.appendChild(catPill);

          const ts = parseTimestampSec(f.timestamp);
          const fIdx = (f.timestamp && wb.frames.length && ts !== null)
            ? findClosestFrameIndex(wb.frames, ts)
            : null;
          if (f.timestamp && wb.frames.length) {
            const targetIdx = fIdx !== null ? fIdx : 0;
            const evBtn = document.createElement('button');
            evBtn.type = 'button';
            evBtn.className = 'evidence-btn';
            evBtn.textContent = `${f.timestamp} · F${targetIdx + 1}`;
            evBtn.title = 'Jump video to this proof frame';
            evBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              stopPlayback();
              loadActiveFrame(targetIdx);
              highlightFinding(idx);
            });
            topMeta.appendChild(evBtn);
          } else if (f.timestamp) {
            const tsPill = document.createElement('span');
            tsPill.className = 'pill';
            tsPill.textContent = f.timestamp;
            topMeta.appendChild(tsPill);
          }
          top.appendChild(topMeta);

          card.addEventListener('click', (ev) => {
            if (ev.target.closest('button')) return;
            if (wb.highlightedFindingIdx === idx) {
              highlightFinding(-1);
              return;
            }
            if (fIdx !== null) {
              stopPlayback();
              loadActiveFrame(fIdx);
            }
            highlightFinding(idx);
          });

          const sum = document.createElement('p');
          sum.className = 'finding-summary';
          sum.textContent = f.summary || '';

          const meta = document.createElement('div');
          meta.className = 'finding-meta';
          meta.textContent = [f.pillar, f.rootCause && f.rootCause !== 'Anchor strength' ? f.rootCause : ''].filter(Boolean).join(' · ');

          body.append(top, sum);
          if (meta.textContent) body.appendChild(meta);
          if (cat !== 'strength' && wb.modelClips.length) {
            const bestMc = findBestModelClipForFinding(wb.modelClips, {
              discipline: wb.clip.role,
              clipType: wb.clip.clipType,
              themeKey: f.themeKey || f.title || ''
            });
            if (bestMc) {
              const mcLabel = getIdealClipAutoLabel(bestMc, wb.modelClips);
              const mcBtn = document.createElement('button');
              mcBtn.type = 'button';
              mcBtn.className = 'model-ref-btn';
              mcBtn.textContent = `Model / Reference: ${mcLabel}`;
              mcBtn.title = 'Compare side-by-side against this Model / Reference clip in Split View';
              mcBtn.addEventListener('click', () => onCompareSplit?.(wb.clip.id, bestMc.id));
              body.appendChild(mcBtn);
            }
          }
          card.append(rank, body);
          fList.appendChild(card);
          findingCardEls.push(card);
        });
        leftCol.appendChild(fList);
      }

      const scorecard = Array.isArray(rep.scorecard) ? rep.scorecard : [];
      if (scorecard.length) {
        const sLbl = document.createElement('span');
        sLbl.className = 'section-label';
        sLbl.textContent = '5-Pillar Scorecard';
        rightCol.appendChild(sLbl);

        const sList = document.createElement('div');
        sList.className = 'scorecard-list';
        for (const sc of scorecard) {
          const val = Math.max(0, Math.min(10, Number(sc.score || 0)));
          const row = document.createElement('div');
          row.className = 'score-row';
          const sh = document.createElement('div');
          sh.className = 'score-head';
          const m = document.createElement('span');
          m.textContent = sc.metric || '';
          const n = document.createElement('strong');
          n.style.fontFamily = 'var(--mono)';
          n.textContent = val.toFixed(1);
          sh.append(m, n);
          const track = document.createElement('div');
          track.className = 'score-track';
          const fill = document.createElement('div');
          fill.className = `score-fill ${val >= 7.3 ? 'high' : (val >= 5.5 ? 'mid' : 'low')}`;
          fill.style.width = `${val * 10}%`;
          track.appendChild(fill);
          row.append(sh, track);
          if (sc.note) {
            const nt = document.createElement('span');
            nt.className = 'score-note';
            nt.textContent = sc.note;
            row.appendChild(nt);
          }
          sList.appendChild(row);
        }
        rightCol.appendChild(sList);
      }

      const cues = Array.isArray(rep.quickCues) ? rep.quickCues : [];
      if (cues.length) {
        const qLbl = document.createElement('span');
        qLbl.className = 'section-label';
        qLbl.textContent = 'Quick Cues';
        rightCol.appendChild(qLbl);

        const qList = document.createElement('div');
        qList.className = 'finding-list';
        for (const q of cues) {
          const box = document.createElement('div');
          box.className = 'focus-item';
          const qt = document.createElement('div');
          qt.className = 'focus-item-title';
          qt.textContent = q.cue || q.title || '';
          const qn = document.createElement('div');
          qn.className = 'finding-meta';
          qn.textContent = q.why || '';
          box.append(qt);
          if (qn.textContent) box.appendChild(qn);
          qList.appendChild(box);
        }
        rightCol.appendChild(qList);
      }

      reportGrid.append(leftCol, rightCol);
      rightPanel.appendChild(reportGrid);
    }

    grid.append(leftPanel, rightPanel);
    container.appendChild(grid);

    if (wb.frames.length) {
      loadActiveFrame(wb.frameIdx);
    }
  }

  function setClip({ clip, frames = [], modelClips = null, sessionRecordings = null, audience = null, loadingFrames = false, loadingMessage = '', jumpTimestamp = '', jumpFrameIdx = null }) {
    const clipChanged = clip?.id !== wb.clip?.id;
    frameLoadToken += 1;
    wb.clip = clip || null;
    wb.frames = wb.clip && Array.isArray(frames) ? frames : [];
    if (Array.isArray(modelClips)) wb.modelClips = modelClips;
    if (Array.isArray(sessionRecordings)) wb.sessionRecordings = sessionRecordings;
    if (audience) wb.audience = audience;
    wb.loadingFrames = loadingFrames;
    wb.loadingMessage = String(loadingMessage || '');
    if (!wb.clip) {
      wb.activeImg = null;
      wb.frames = [];
    }
    if (clipChanged) {
      if (wb.pendingRec?.url) {
        try { URL.revokeObjectURL(wb.pendingRec.url); } catch {}
      }
      wb.pendingRec = null;
      wb.frameIdx = 0;
      wb.frameStripFilter = 'all';
      wb.flagBarOpen = false;
      wb.editMetaOpen = false;
      wb.drawings = Array.isArray(wb.clip?.report?._drawings)
        ? wb.clip.report._drawings.map((d) => ({ ...d }))
        : [];
      wb.draftShape = null;
      wb.pendingAngle = [];
      wb.hoverPoint = null;
      wb.ghostImg = null;
      wb.activeImg = null;
      wb.markA = null;
      wb.markB = null;
      wb.highlightedFindingIdx = -1;
    }
    if (jumpFrameIdx !== null && jumpFrameIdx !== undefined && Number.isFinite(Number(jumpFrameIdx)) && wb.frames.length) {
      wb.frameIdx = Math.max(0, Math.min(wb.frames.length - 1, Number(jumpFrameIdx)));
    } else if (jumpTimestamp && wb.frames.length) {
      const ts = parseTimestampSec(jumpTimestamp);
      if (ts !== null) wb.frameIdx = findClosestFrameIndex(wb.frames, ts);
    } else if (wb.frameIdx >= wb.frames.length) {
      wb.frameIdx = 0;
    }
    render();
  }

  function jumpToFrame(idx) {
    if (!wb.frames.length || !Number.isFinite(Number(idx))) return;
    stopPlayback();
    loadActiveFrame(Number(idx));
  }

  function getLiveState() {
    return {
      clipId: wb.clip?.id || '',
      frameIdx: wb.frameIdx,
      zoom: wb.zoom,
      drawings: wb.drawings
    };
  }

  function applyRemoteFrame({ frameIdx, zoom } = {}) {
    applyingRemote = true;
    try {
      stopPlayback();
      if (zoom !== undefined && zoom !== null && Number.isFinite(Number(zoom))) {
        wb.zoom = Number(zoom);
        if (zoomSelEl) zoomSelEl.value = String(wb.zoom);
      }
      if (frameIdx !== undefined && frameIdx !== null && Number.isFinite(Number(frameIdx))) {
        if (wb.frames.length) {
          loadActiveFrame(Number(frameIdx));
        } else {
          wb.frameIdx = Math.max(0, Number(frameIdx));
        }
      } else {
        drawCanvas();
      }
    } finally {
      applyingRemote = false;
    }
  }

  function applyRemoteDrawings({ drawings, draftShape } = {}) {
    if (Array.isArray(drawings)) wb.drawings = drawings;
    wb.draftShape = draftShape || null;
    drawCanvas();
  }

  function setRemoteLaser(data) {
    if (remoteLaserTimer) {
      clearTimeout(remoteLaserTimer);
      remoteLaserTimer = null;
    }
    if (data && data.active) {
      wb.remoteLaser = data;
      remoteLaserTimer = setTimeout(() => {
        wb.remoteLaser = null;
        drawCanvas();
      }, 2500);
    } else {
      wb.remoteLaser = null;
    }
    drawCanvas();
  }

  function setLaserMode(enabled) {
    wb.laserMode = Boolean(enabled);
    if (wb.laserMode && wb.drawMode) {
      wb.drawMode = false;
      wb.pendingAngle = [];
      wb.draftShape = null;
      wb.hoverPoint = null;
      wb.drawing = false;
      if (drawBtnEl) drawBtnEl.className = 'btn';
      if (drawBtnTextEl) drawBtnTextEl.textContent = 'Draw';
      if (drawSubbarEl) drawSubbarEl.classList.remove('open');
      if (canvasEl) canvasEl.classList.remove('drawing');
    }
    if (!wb.laserMode && wb.localLaser) {
      wb.localLaser = null;
      onLiveLaser?.({ surface: 'studio', x: 0, y: 0, active: false });
    }
    if (canvasEl) canvasEl.classList.toggle('laser', wb.laserMode);
    drawCanvas();
  }

  function setAiBusy(busy, status = '') {
    wb.aiBusy = Boolean(busy);
    wb.aiStatus = String(status || '');
    if (runAiBtnEl) {
      runAiBtnEl.disabled = wb.aiBusy || !wb.frames.length;
      runAiBtnEl.textContent = wb.aiBusy
        ? (wb.aiStatus || 'Analyzing...')
        : (wb.clip?.hasAnalysis ? 'Re-run AI' : 'Run AI');
    }
  }

  function setSessionRecordings(list) {
    wb.sessionRecordings = Array.isArray(list) ? list : [];
    render();
  }

  function handleWorkbenchKeydown(ev) {
    if (!wb.clip || !wb.frames.length) return;
    if (!container.isConnected || container.offsetParent === null) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (document.querySelector('dialog[open]')) return;
    const tag = ev.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target?.isContentEditable) return;

    if (ev.key === 'Escape' && isStageFullscreen()) {
      ev.preventDefault();
      exitStageFullscreen();
      return;
    }

    if (ev.code === 'Space') {
      ev.preventDefault();
      if (wb.playing) stopPlayback();
      else startPlayback();
      return;
    }

    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      stopPlayback();
      const step = (ev.shiftKey ? 5 : 1) * (ev.key === 'ArrowLeft' ? -1 : 1);
      loadActiveFrame(wb.frameIdx + step);
      return;
    }

    const low = String(ev.key || '').toLowerCase();
    if (low === 'j' || low === 'l') {
      const { flagsMap } = buildFrameFlagsData(wb.clip, wb.frames);
      const idxs = Array.from(flagsMap.keys()).sort((a, b) => a - b);
      if (!idxs.length) return;
      ev.preventDefault();
      stopPlayback();
      if (low === 'l') {
        const next = idxs.find((i) => i > wb.frameIdx);
        loadActiveFrame(next !== undefined ? next : idxs[0]);
      } else {
        const prev = [...idxs].reverse().find((i) => i < wb.frameIdx);
        loadActiveFrame(prev !== undefined ? prev : idxs[idxs.length - 1]);
      }
      return;
    }

    if (low === 'f' && flagInputEl && !flagInputEl.disabled) {
      ev.preventDefault();
      flagInputEl.focus();
    }
  }

  document.addEventListener('keydown', handleWorkbenchKeydown);

  return {
    setClip,
    setSessionRecordings,
    render,
    jumpToFrame,
    pause: stopPlayback,
    getLiveState,
    applyRemoteFrame,
    applyRemoteDrawings,
    setRemoteLaser,
    setLaserMode,
    setAiBusy
  };
}
