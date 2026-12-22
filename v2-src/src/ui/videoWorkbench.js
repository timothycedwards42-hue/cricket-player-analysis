import { saveClipCorrection } from '../data/supabaseClient.js';
import { findBestModelClipForFinding, getIdealClipAutoLabel } from '../data/idealCatalog.js';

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

export function createVideoWorkbench(container, { onToast, onCorrectionSaved, onCompareSplit }) {
  const wb = {
    clip: null,
    frames: [],
    modelClips: [],
    frameIdx: 0,
    loadingFrames: false,
    playing: false,
    playTimer: null,
    speed: 0.5,
    zoom: 1,
    drawMode: false,
    drawing: false,
    strokes: [],
    activeStroke: null,
    ghostDataUrl: '',
    ghostOpacity: 0.35,
    ghostImg: null,
    activeImg: null,
    markA: null,
    markB: null,
    highlightedFindingIdx: -1,
    rec: { active: false, recorder: null, chunks: [], mic: null, stream: null, timer: null, startMs: 0, withAudio: false }
  };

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
  let findingCardEls = [];

  function fitCanvasDisplaySize() {
    if (!stageWrapEl || !canvasEl || !wb.activeImg || !wb.activeImg.naturalWidth) return;
    const iw = wb.activeImg.naturalWidth;
    const ih = wb.activeImg.naturalHeight;
    const maxW = stageWrapEl.clientWidth;
    const maxH = document.fullscreenElement === stageWrapEl
      ? window.innerHeight
      : Math.max(300, Math.round(window.innerHeight * 0.82) - 2);
    if (!maxW || !maxH) return;
    const scale = Math.min(maxW / iw, maxH / ih);
    canvasEl.style.width = `${Math.floor(iw * scale)}px`;
    canvasEl.style.height = `${Math.floor(ih * scale)}px`;
  }

  window.addEventListener('resize', fitCanvasDisplaySize);
  document.addEventListener('fullscreenchange', () => {
    if (fsBtnEl) {
      fsBtnEl.textContent = document.fullscreenElement === stageWrapEl ? 'Exit Fullscreen' : 'Fullscreen';
    }
    fitCanvasDisplaySize();
  });

  function stopPlayback() {
    wb.playing = false;
    if (wb.playTimer) {
      clearInterval(wb.playTimer);
      wb.playTimer = null;
    }
    if (playBtnEl) playBtnEl.textContent = 'Play';
  }

  function stopRecording() {
    if (!wb.rec.active) return;
    wb.rec.active = false;
    if (wb.rec.timer) {
      clearInterval(wb.rec.timer);
      wb.rec.timer = null;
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
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, iw, ih);

    if (wb.ghostImg && wb.ghostImg.naturalWidth && wb.ghostOpacity > 0) {
      ctx.save();
      ctx.globalAlpha = wb.ghostOpacity;
      ctx.drawImage(wb.ghostImg, sx, sy, sw, sh, 0, 0, iw, ih);
      ctx.restore();
    }

    // Drawn telestrator strokes
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = Math.max(3, iw * 0.004);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of wb.strokes) {
      if (stroke.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x * iw, stroke[0].y * ih);
      for (let i = 1; i < stroke.length; i++) {
        ctx.lineTo(stroke[i].x * iw, stroke[i].y * ih);
      }
      ctx.stroke();
    }
    ctx.restore();

    if (badgeEl) {
      const f = wb.frames[wb.frameIdx];
      const tsStr = f?.timestampSec !== null && f?.timestampSec !== undefined ? `${f.timestampSec.toFixed(2)}s` : '';
      badgeEl.textContent = `F${wb.frameIdx + 1}/${wb.frames.length}${tsStr ? ` · ${tsStr}` : ''}`;
    }
    fitCanvasDisplaySize();
  }

  function loadActiveFrame(idx) {
    if (!wb.frames.length) return;
    wb.frameIdx = Math.max(0, Math.min(wb.frames.length - 1, idx));
    if (scrubberEl) scrubberEl.value = String(wb.frameIdx);
    const f = wb.frames[wb.frameIdx];
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      wb.activeImg = img;
      drawCanvas();
    };
    img.src = f.dataUrl;
  }

  function startPlayback() {
    if (wb.frames.length < 2) return;
    wb.playing = true;
    if (playBtnEl) playBtnEl.textContent = 'Pause';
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
      recorder = mimeType ? new MediaRecorder(combined, { mimeType }) : new MediaRecorder(combined);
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = (wb.clip?.playerName || 'clip').replace(/[^a-z0-9_-]+/gi, '_');
      a.href = url;
      a.download = `${slug}-${withAudio ? 'voiceover' : 'screen-record'}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      onToast(`${withAudio ? 'Voiceover' : 'Screen Record'} downloaded (${ext.toUpperCase()})`);
    };

    recorder.start(250);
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

  function highlightFinding(idx) {
    wb.highlightedFindingIdx = idx;
    findingCardEls.forEach((el, i) => {
      el.classList.toggle('highlighted', i === idx);
    });
    if (findingCardEls[idx]) {
      findingCardEls[idx].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function render() {
    stopPlayback();
    stopRecording();
    container.innerHTML = '';
    findingCardEls = [];

    if (!wb.clip) {
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = 'Select a clip from the filmstrip above to inspect frames and AI findings.';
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
    const stageWrap = document.createElement('div');
    stageWrap.className = 'stage-wrap';
    stageWrapEl = stageWrap;
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth = 0;
      stageObserver = new ResizeObserver(() => {
        const w = stageWrap.clientWidth;
        if (w && w !== lastWidth) {
          lastWidth = w;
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

    stageWrap.append(canvasEl, badgeEl);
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

    // Canvas drawing handlers
    const getNormPos = (ev) => {
      const rect = canvasEl.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height))
      };
    };
    canvasEl.addEventListener('pointerdown', (ev) => {
      if (!wb.drawMode || !wb.frames.length) return;
      canvasEl.setPointerCapture(ev.pointerId);
      wb.drawing = true;
      wb.activeStroke = [getNormPos(ev)];
      wb.strokes.push(wb.activeStroke);
      drawCanvas();
    });
    canvasEl.addEventListener('pointermove', (ev) => {
      if (!wb.drawing || !wb.activeStroke) return;
      wb.activeStroke.push(getNormPos(ev));
      drawCanvas();
    });
    canvasEl.addEventListener('pointerup', () => {
      wb.drawing = false;
      wb.activeStroke = null;
    });

    leftPanel.appendChild(stageWrap);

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
      findings.forEach((f, idx) => {
        const ts = parseTimestampSec(f.timestamp);
        if (ts === null) return;
        const fIdx = findClosestFrameIndex(wb.frames, ts);
        const pct = (fIdx / Math.max(1, wb.frames.length - 1)) * 100;
        const dot = document.createElement('button');
        dot.type = 'button';
        const cat = String(f.category || '').toLowerCase();
        dot.className = `scrubber-dot ${cat}`;
        dot.style.left = `${pct}%`;
        dot.title = `${f.themeKey || 'Finding'} (${f.timestamp})`;
        dot.addEventListener('click', () => {
          stopPlayback();
          loadActiveFrame(fIdx);
          highlightFinding(idx);
        });
        markersLayer.appendChild(dot);
      });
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
    drawBtn.textContent = wb.drawMode ? 'Draw: On' : 'Draw';
    drawBtn.addEventListener('click', () => {
      wb.drawMode = !wb.drawMode;
      drawBtn.className = `btn${wb.drawMode ? ' btn-primary' : ''}`;
      drawBtn.textContent = wb.drawMode ? 'Draw: On' : 'Draw';
      canvasEl.classList.toggle('drawing', wb.drawMode);
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      wb.strokes = [];
      drawCanvas();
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

    fsBtnEl = document.createElement('button');
    fsBtnEl.type = 'button';
    fsBtnEl.className = 'btn';
    fsBtnEl.textContent = document.fullscreenElement === stageWrapEl ? 'Exit Fullscreen' : 'Fullscreen';
    fsBtnEl.disabled = !wb.frames.length;
    fsBtnEl.addEventListener('click', () => {
      if (document.fullscreenElement === stageWrapEl) {
        document.exitFullscreen?.();
      } else if (stageWrapEl?.requestFullscreen) {
        stageWrapEl.requestFullscreen().catch(() => {});
      }
    });

    const splitBtn = document.createElement('button');
    splitBtn.type = 'button';
    splitBtn.className = 'btn';
    splitBtn.textContent = 'Split View';
    splitBtn.disabled = !wb.clip;
    splitBtn.addEventListener('click', () => {
      if (wb.clip) onCompareSplit?.(wb.clip.id, '');
    });

    rightBtns.append(drawBtn, clearBtn, screenBtnEl, voiceBtnEl, splitBtn, fsBtnEl);
    bar.append(leftBtns, rightBtns);
    leftPanel.appendChild(bar);

    // Collapsible Biomechanics Lab Drawer (closed by default)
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
    });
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

    // === RIGHT: EVIDENCE-LINKED AI REPORT ===
    const rightPanel = document.createElement('div');
    rightPanel.className = 'panel';

    const rep = wb.clip.report || {};
    const head = document.createElement('div');
    head.className = 'report-head';
    const rTitle = document.createElement('h2');
    rTitle.className = 'report-title';
    rTitle.textContent = wb.clip.clipType || (wb.clip.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');

    const pillRow = document.createElement('div');
    pillRow.className = 'pill-row';
    const rolePill = document.createElement('span');
    rolePill.className = `pill ${wb.clip.role === 'bowling' ? 'pill-bowling' : 'pill-batting'}`;
    rolePill.textContent = wb.clip.role;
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
    head.append(rTitle, pillRow);

    // Compact Correct AI strip (batting clips, safe report-only update)
    if (wb.clip.role === 'batting' && wb.clip.hasAnalysis) {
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

    if (!wb.clip.hasAnalysis) {
      const noAi = document.createElement('div');
      noAi.className = 'empty-box';
      noAi.textContent = 'Frames saved — no AI analysis yet. Run batch or clip analysis in v1 to populate findings here.';
      rightPanel.appendChild(noAi);
    } else {
      const reportGrid = document.createElement('div');
      reportGrid.className = 'report-grid';
      const leftCol = document.createElement('div');
      leftCol.className = 'report-col';
      const rightCol = document.createElement('div');
      rightCol.className = 'report-col';

      if (rep.overview) {
        const ov = document.createElement('p');
        ov.className = 'overview-text';
        ov.textContent = rep.overview;
        leftCol.appendChild(ov);
      }

      if (findings.length) {
        const fLbl = document.createElement('span');
        fLbl.className = 'section-label';
        fLbl.textContent = 'Ranked Findings';
        leftCol.appendChild(fLbl);

        const fList = document.createElement('div');
        fList.className = 'finding-list';
        findings.forEach((f, idx) => {
          const cat = String(f.category || '').toLowerCase();
          const card = document.createElement('div');
          card.className = `finding-card ${cat}${wb.highlightedFindingIdx === idx ? ' highlighted' : ''}`;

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

          const ts = parseTimestampSec(f.timestamp);
          if (f.timestamp && wb.frames.length) {
            const fIdx = ts !== null ? findClosestFrameIndex(wb.frames, ts) : 0;
            const evBtn = document.createElement('button');
            evBtn.type = 'button';
            evBtn.className = 'evidence-btn';
            evBtn.textContent = `${f.timestamp} · F${fIdx + 1}`;
            evBtn.title = 'Jump video to this proof frame';
            evBtn.addEventListener('click', () => {
              stopPlayback();
              loadActiveFrame(fIdx);
              highlightFinding(idx);
            });
            top.appendChild(evBtn);
          } else if (f.timestamp) {
            const tsPill = document.createElement('span');
            tsPill.className = 'pill';
            tsPill.textContent = f.timestamp;
            top.appendChild(tsPill);
          }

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

  function setClip({ clip, frames = [], modelClips = null, loadingFrames = false, jumpTimestamp = '' }) {
    const clipChanged = clip?.id !== wb.clip?.id;
    wb.clip = clip || null;
    wb.frames = Array.isArray(frames) ? frames : [];
    if (Array.isArray(modelClips)) wb.modelClips = modelClips;
    wb.loadingFrames = loadingFrames;
    if (clipChanged) {
      wb.frameIdx = 0;
      wb.strokes = [];
      wb.ghostImg = null;
      wb.activeImg = null;
      wb.markA = null;
      wb.markB = null;
      wb.highlightedFindingIdx = -1;
    }
    if (jumpTimestamp && wb.frames.length) {
      const ts = parseTimestampSec(jumpTimestamp);
      if (ts !== null) wb.frameIdx = findClosestFrameIndex(wb.frames, ts);
    } else if (wb.frameIdx >= wb.frames.length) {
      wb.frameIdx = 0;
    }
    render();
  }

  return { setClip, render, pause: stopPlayback };
}
