export const YT_BRIDGE_BASE = 'http://127.0.0.1:8765';

export function fmtMinSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = (s - m * 60).toFixed(1).padStart(4, '0');
  return `${m}:${rem}`;
}

export function fmtMinSecShort(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = Math.floor(s - m * 60);
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function toLocalDateKey(dt) {
  if (!dt || Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  if (y < 2000 || y > 2040) return '';
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getLocalTodayDateKey() {
  return toLocalDateKey(new Date()) || new Date().toISOString().slice(0, 10);
}

function inferDateFromFilename(name) {
  const s = String(name || '');
  const ymd = s.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/);
  if (ymd) {
    const [, y, m, d] = ymd;
    const mn = Number(m);
    const dn = Number(d);
    if (mn >= 1 && mn <= 12 && dn >= 1 && dn <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  return '';
}

export function inferDateFromFile(file) {
  const fromName = inferDateFromFilename(file?.name);
  if (fromName) return fromName;
  if (file?.lastModified && Number.isFinite(file.lastModified)) {
    const fromMod = toLocalDateKey(new Date(file.lastModified));
    if (fromMod) return fromMod;
  }
  return getLocalTodayDateKey();
}

function readFourCC(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function parseIsoCreationDateFromMoov(bytes) {
  // Decode as latin1 so ASCII/ISO strings inside QuickTime meta/udta atoms stay intact
  let text = '';
  const chunk = 16384;
  for (let i = 0; i < bytes.length; i += chunk) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
  }

  // 1. iPhone / QuickTime explicit local creationdate (e.g. "2026-11-15T10:24:12+1100")
  const appleIdx = text.indexOf('com.apple.quicktime.creationdate');
  if (appleIdx >= 0) {
    const windowStr = text.slice(appleIdx, Math.min(text.length, appleIdx + 4000));
    const m = windowStr.match(/(20\d{2}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z)?)/);
    if (m) return { dateKey: m[1], rawTimestamp: `${m[1]}T${m[2]}` };
  }

  // 2. QuickTime ©day atom (\xA9day) followed shortly by an ISO timestamp
  const dayIdx = text.indexOf('\xA9day');
  if (dayIdx >= 0) {
    const windowStr = text.slice(dayIdx, Math.min(text.length, dayIdx + 96));
    const m = windowStr.match(/(20\d{2}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z)?))?/);
    if (m) return { dateKey: m[1], rawTimestamp: m[2] ? `${m[1]}T${m[2]}` : m[1] };
  }

  // 3. Any ISO-8601 timestamp with explicit timezone offset inside moov metadata
  const anyIso = text.match(/(20\d{2}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2}[+-]\d{2}:?\d{2})/);
  if (anyIso) {
    return { dateKey: anyIso[1], rawTimestamp: `${anyIso[1]}T${anyIso[2]}` };
  }
  return null;
}

function parseMvhdCreationDate(moovBuf) {
  const view = new DataView(moovBuf);
  const len = moovBuf.byteLength;
  let pos = 8; // skip 'moov' header (8 or 16 handled below)
  if (len >= 16 && view.getUint32(0) === 1) pos = 16;

  const MAC_EPOCH_OFFSET_SEC = 2082844800; // 1904-01-01 -> 1970-01-01
  while (pos + 8 <= len) {
    let size = view.getUint32(pos);
    const type = readFourCC(view, pos + 4);
    let hdr = 8;
    if (size === 1 && pos + 16 <= len) {
      const hi = view.getUint32(pos + 8);
      const lo = view.getUint32(pos + 12);
      size = hi * 4294967296 + lo;
      hdr = 16;
    } else if (size === 0) {
      size = len - pos;
    }
    if (size < hdr || pos + size > len) break;

    if (type === 'mvhd' && pos + hdr + 12 <= len) {
      const version = view.getUint8(pos + hdr);
      let creationSec = 0;
      if (version === 1 && pos + hdr + 20 <= len) {
        const hi = view.getUint32(pos + hdr + 4);
        const lo = view.getUint32(pos + hdr + 8);
        creationSec = hi * 4294967296 + lo;
      } else if (version === 0) {
        creationSec = view.getUint32(pos + hdr + 4);
      }
      if (creationSec > MAC_EPOCH_OFFSET_SEC) {
        const unixMs = (creationSec - MAC_EPOCH_OFFSET_SEC) * 1000;
        const dt = new Date(unixMs);
        const dk = toLocalDateKey(dt);
        if (dk && dt.getFullYear() >= 2005 && dt.getFullYear() <= 2035) {
          return { dateKey: dk, rawTimestamp: dt.toISOString() };
        }
      }
    }
    pos += size;
  }
  return null;
}

/**
 * Reads the embedded recording date from an MP4/MOV/M4V video file's `moov` atom
 * (QuickTime `com.apple.quicktime.creationdate`, `©day`, or `mvhd.creation_time`)
 * without loading the full video stream into memory.
 */
export async function extractRecordedDateFromVideoFile(file) {
  if (file && typeof file.slice === 'function' && file.size > 16) {
    try {
      let offset = 0;
      const total = file.size;
      let hops = 0;
      while (offset + 8 <= total && hops < 64) {
        hops += 1;
        const hdrBuf = await file.slice(offset, Math.min(total, offset + 16)).arrayBuffer();
        if (hdrBuf.byteLength < 8) break;
        const view = new DataView(hdrBuf);
        let boxSize = view.getUint32(0);
        const boxType = readFourCC(view, 4);
        if (boxSize === 1 && hdrBuf.byteLength >= 16) {
          const hi = view.getUint32(8);
          const lo = view.getUint32(12);
          boxSize = hi * 4294967296 + lo;
        } else if (boxSize === 0) {
          boxSize = total - offset;
        }
        if (boxSize < 8) break;

        if (boxType === 'moov') {
          const readLen = Math.min(boxSize, 16 * 1024 * 1024);
          const moovBuf = await file.slice(offset, offset + readLen).arrayBuffer();
          const isoHit = parseIsoCreationDateFromMoov(new Uint8Array(moovBuf));
          if (isoHit?.dateKey) {
            return { dateKey: isoHit.dateKey, source: 'video', rawTimestamp: isoHit.rawTimestamp };
          }
          const mvhdHit = parseMvhdCreationDate(moovBuf);
          if (mvhdHit?.dateKey) {
            return { dateKey: mvhdHit.dateKey, source: 'video', rawTimestamp: mvhdHit.rawTimestamp };
          }
          break;
        }
        offset += boxSize;
      }
    } catch {
      // Fall through to filename / lastModified
    }
  }

  const fromName = inferDateFromFilename(file?.name);
  if (fromName) return { dateKey: fromName, source: 'filename', rawTimestamp: '' };
  if (file?.lastModified && Number.isFinite(file.lastModified)) {
    const fromMod = toLocalDateKey(new Date(file.lastModified));
    if (fromMod) return { dateKey: fromMod, source: 'modified', rawTimestamp: '' };
  }
  return { dateKey: getLocalTodayDateKey(), source: 'today', rawTimestamp: '' };
}

export async function checkYtBridgeHealth() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1800);
  try {
    const res = await fetch(`${YT_BRIDGE_BASE}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json();
    if (d.ok && d.ytdlp && d.ffmpeg) {
      return { ok: true, ytdlp: true, ffmpeg: true, data: d };
    }
    const missing = [!d.ytdlp ? 'yt-dlp' : '', !d.ffmpeg ? 'ffmpeg' : ''].filter(Boolean).join(' & ');
    return {
      ok: false,
      offline: false,
      missing,
      error: `Bridge is running, but missing ${missing}. Run: brew install yt-dlp ffmpeg`
    };
  } catch {
    clearTimeout(timer);
    return {
      ok: false,
      offline: true,
      error: 'Mac Bridge is not running on localhost:8765. Open start_yt_bridge.command in Terminal first.'
    };
  }
}

export async function listSavedYtFiles() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(`${YT_BRIDGE_BASE}/files`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Bridge needs restart to list saved clips');
    const data = await res.json();
    return Array.isArray(data?.files) ? data.files : [];
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function fetchSavedYtFile(fileName) {
  const res = await fetch(`${YT_BRIDGE_BASE}/file/${encodeURIComponent(fileName)}`);
  if (!res.ok) throw new Error(`Could not load ${fileName}`);
  const blob = await res.blob();
  return new File([blob], fileName, { type: blob.type || 'video/mp4', lastModified: Date.now() });
}

export async function downloadYouTubeViaBridge({
  url,
  ranges = '',
  name = '',
  quality = '1080',
  onProgress = null
} = {}) {
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(cleanUrl)) {
    throw new Error('Paste a valid YouTube URL first.');
  }
  const health = await checkYtBridgeHealth();
  if (!health.ok) throw new Error(health.error);

  const report = (msg) => {
    if (typeof onProgress === 'function') onProgress(msg);
  };

  report('Sending job to local Mac Bridge...');
  const startRes = await fetch(`${YT_BRIDGE_BASE}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: cleanUrl,
      ranges: String(ranges || '').trim(),
      name: String(name || '').trim(),
      quality: String(quality || '1080')
    })
  });
  const startData = await startRes.json().catch(() => ({}));
  if (!startRes.ok || !startData.jobId) {
    throw new Error(startData.error || `Bridge error (${startRes.status})`);
  }

  let job = null;
  while (true) {
    await new Promise((r) => setTimeout(r, 900));
    const pollRes = await fetch(`${YT_BRIDGE_BASE}/job/${encodeURIComponent(startData.jobId)}`);
    job = await pollRes.json().catch(() => ({}));
    if (job.status === 'error') throw new Error(job.error || 'YouTube download failed');
    if (job.progress) report(job.progress);
    if (job.status === 'done') break;
  }

  const fileMetas = Array.isArray(job?.files) ? job.files : [];
  const files = [];
  for (let i = 0; i < fileMetas.length; i++) {
    const fMeta = fileMetas[i];
    report(`Loading ${fMeta.name} (${i + 1}/${fileMetas.length})...`);
    const file = await fetchSavedYtFile(fMeta.name);
    files.push(file);
  }
  if (!files.length) throw new Error('No video files were returned from the bridge.');
  return files;
}

export function seekVideo(vEl, timeSec) {
  return new Promise((resolve) => {
    if (!vEl) {
      resolve();
      return;
    }
    const dur = Number.isFinite(vEl.duration) && vEl.duration > 0 ? vEl.duration : Math.max(0, Number(timeSec) || 0);
    const target = Math.max(0, Math.min(dur, Number(timeSec) || 0));
    if (Math.abs((vEl.currentTime || 0) - target) < 0.01 && vEl.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      vEl.removeEventListener('seeked', done);
      resolve();
    };
    const timer = setTimeout(done, 2500);
    vEl.addEventListener('seeked', done, { once: true });
    try {
      vEl.currentTime = target;
    } catch {
      done();
    }
  });
}

export const CAPTURE_QUALITY_PRESETS = {
  std: { label: 'Std 760p', maxW: 760, quality: 0.78 },
  hd: { label: 'HD 1280p', maxW: 1280, quality: 0.85 },
  fhd: { label: 'Full HD 1920p', maxW: 1920, quality: 0.88 }
};

let webpSupportedCache = null;
function supportsWebpEncode() {
  if (webpSupportedCache !== null) return webpSupportedCache;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    webpSupportedCache = c.toDataURL('image/webp', 0.8).startsWith('data:image/webp');
  } catch {
    webpSupportedCache = false;
  }
  return webpSupportedCache;
}

function encodeCanvasImage(canvas, quality = 0.85) {
  if (supportsWebpEncode()) {
    const webp = canvas.toDataURL('image/webp', quality);
    if (webp && webp.startsWith('data:image/webp')) return webp;
  }
  return canvas.toDataURL('image/jpeg', quality);
}

function normalizeCropRect(crop) {
  if (!crop || typeof crop !== 'object') return null;
  const x = Math.max(0, Math.min(0.95, Number(crop.x) || 0));
  const y = Math.max(0, Math.min(0.95, Number(crop.y) || 0));
  const w = Math.max(0, Math.min(1 - x, Number(crop.w) || 0));
  const h = Math.max(0, Math.min(1 - y, Number(crop.h) || 0));
  if (w < 0.05 || h < 0.05) return null;
  if (x <= 0.005 && y <= 0.005 && w >= 0.99 && h >= 0.99) return null;
  return { x, y, w, h };
}

function drawScaledFrame(vEl, canvas, maxW, quality, crop = null, srcCanvas = null) {
  const vw = vEl.videoWidth || 1280;
  const vh = vEl.videoHeight || 720;
  const normCrop = normalizeCropRect(crop);

  if (normCrop) {
    const fullCanvas = srcCanvas || document.createElement('canvas');
    if (fullCanvas.width !== vw) fullCanvas.width = vw;
    if (fullCanvas.height !== vh) fullCanvas.height = vh;
    const fCtx = fullCanvas.getContext('2d');
    // 5-arg drawImage avoids iOS portrait rotation clipping bug before cropping
    fCtx.drawImage(vEl, 0, 0, vw, vh);

    const sx = Math.max(0, Math.min(vw - 2, Math.round(normCrop.x * vw)));
    const sy = Math.max(0, Math.min(vh - 2, Math.round(normCrop.y * vh)));
    const sw = Math.max(2, Math.min(vw - sx, Math.round(normCrop.w * vw)));
    const sh = Math.max(2, Math.min(vh - sy, Math.round(normCrop.h * vh)));
    const scale = sw > maxW ? (maxW / sw) : 1;
    const tw = Math.max(1, Math.round(sw * scale));
    const th = Math.max(1, Math.round(sh * scale));
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, tw, th);
    return encodeCanvasImage(canvas, quality);
  }

  const scale = vw > maxW ? (maxW / vw) : 1;
  const tw = Math.max(1, Math.round(vw * scale));
  const th = Math.max(1, Math.round(vh * scale));
  if (canvas.width !== tw) canvas.width = tw;
  if (canvas.height !== th) canvas.height = th;
  const ctx = canvas.getContext('2d');
  // 5-arg drawImage avoids iOS portrait rotation clipping bug
  ctx.drawImage(vEl, 0, 0, tw, th);
  return encodeCanvasImage(canvas, quality);
}

export async function captureFrameThumb(vEl, timeSec, { maxW = 240, quality = 0.72, crop = null } = {}) {
  if (!vEl || !vEl.videoWidth) return '';
  await seekVideo(vEl, timeSec);
  const canvas = document.createElement('canvas');
  return drawScaledFrame(vEl, canvas, maxW, quality, crop);
}

export async function extractFramesFromWindow(
  vEl,
  startSec,
  endSec,
  { frameCount = 30, maxW = 1280, quality = 0.85, crop = null, onProgress = null } = {}
) {
  if (!vEl || !vEl.videoWidth || !Number.isFinite(vEl.duration) || vEl.duration <= 0) {
    throw new Error('Video is not loaded yet.');
  }
  const dur = vEl.duration;
  const s = Math.max(0, Math.min(dur, Number(startSec) || 0));
  const e = Math.max(s + 0.05, Math.min(dur, Number(endSec) || dur));
  const count = Math.max(2, Math.min(80, Math.round(Number(frameCount) || 30)));
  const span = Math.max(0.05, e - s);
  const normCrop = normalizeCropRect(crop);

  const canvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');
  const srcCanvas = normCrop ? document.createElement('canvas') : null;
  const frames = [];
  const midIdx = Math.floor(count / 2);
  let thumbnail = '';

  for (let i = 0; i < count; i++) {
    const t = count === 1 ? s : s + (span * i) / (count - 1);
    await seekVideo(vEl, t);
    const dataUrl = drawScaledFrame(vEl, canvas, maxW, quality, normCrop, srcCanvas);
    const relTime = Number((t - s).toFixed(2));
    frames.push({
      dataUrl,
      time: relTime,
      timestampSec: relTime,
      label: `${relTime.toFixed(2)}s`
    });
    if (i === midIdx) {
      thumbnail = drawScaledFrame(vEl, thumbCanvas, 260, 0.74, normCrop, srcCanvas);
    }
    if (typeof onProgress === 'function') {
      onProgress(i + 1, count, t);
    }
  }

  if (!thumbnail && frames.length) thumbnail = frames[0].dataUrl;
  return {
    frames,
    thumbnail,
    duration: Number(span.toFixed(2))
  };
}

export function computeMedianAndMad(arr) {
  if (!arr.length) return { median: 0, mad: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const devs = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = devs.length % 2 ? devs[mid] : (devs[mid - 1] + devs[mid]) / 2;
  return { median, mad };
}

export function pickNonMaxPeaks(samples, threshold, minGapSec, maxClips = 100) {
  const above = samples.filter((s) => s.score >= threshold).sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const cand of above) {
    if (chosen.some((c) => Math.abs(c.time - cand.time) < minGapSec)) continue;
    chosen.push(cand);
    if (chosen.length >= maxClips) break;
  }
  return chosen.sort((a, b) => a.time - b.time);
}

export async function detectAudioSpikesFromFile(
  file,
  dur,
  { sens = 'med', minGapSec = 4, onStatus = null } = {}
) {
  if (typeof onStatus === 'function') onStatus('Decoding audio track (usually 1-3s)...');
  const arrayBuf = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API unavailable in this browser');
  const actx = new AudioCtx();
  let audioBuf;
  try {
    audioBuf = await actx.decodeAudioData(arrayBuf.slice(0));
  } finally {
    try {
      await actx.close();
    } catch {}
  }

  const sr = audioBuf.sampleRate || 44100;
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const audioDur = audioBuf.duration || ch0.length / sr;
  const timeScale = audioDur > 0 && dur > 0 ? dur / audioDur : 1;
  const driftNote = audioDur > 0 && dur > 0 && Math.abs(dur - audioDur) >= 0.25
    ? ` (aligned audio ${fmtMinSec(audioDur)} -> video ${fmtMinSec(dur)})`
    : '';

  const binSec = 0.025;
  const binSize = Math.max(1, Math.round(sr * binSec));
  const numBins = Math.floor(ch0.length / binSize);
  if (numBins < 10) return { peaks: [], driftNote };

  // 2nd-order Butterworth high-pass filter at 1800 Hz
  const hpFreq = Math.min(1800, sr * 0.4);
  const w0 = (2 * Math.PI * hpFreq) / sr;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * 0.70710678);
  const a0 = 1 + alpha;
  const b0 = ((1 + cosW0) / 2) / a0;
  const b1 = -(1 + cosW0) / a0;
  const b2 = ((1 + cosW0) / 2) / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  const rawPeaks = new Float32Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const offset = b * binSize;
    let maxAbs = 0;
    for (let i = 0; i < binSize; i++) {
      const s0 = ch0[offset + i] || 0;
      const x = ch1 ? 0.5 * (s0 + (ch1[offset + i] || 0)) : s0;
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      const ay = y < 0 ? -y : y;
      if (ay > maxAbs) maxAbs = ay;
    }
    rawPeaks[b] = maxAbs;
  }

  // Impulse contrast vs +/-250ms surroundings (excluding immediate +/-25ms neighbors)
  const samples = [];
  const outerR = 10;
  const innerR = 2;
  for (let b = 0; b < numBins; b++) {
    let sum = 0;
    let cnt = 0;
    const lo = Math.max(0, b - outerR);
    const hi = Math.min(numBins - 1, b + outerR);
    for (let j = lo; j <= hi; j++) {
      if (Math.abs(j - b) < innerR) continue;
      sum += rawPeaks[j];
      cnt++;
    }
    const surroundAvg = cnt ? sum / cnt : 0.008;
    const t = (((b + 0.5) * binSize) / sr) * timeScale;
    if (t < 0.3 || t > dur - 0.3) continue;
    const contrast = rawPeaks[b] * (rawPeaks[b] / (surroundAvg + 0.008));
    samples.push({ time: t, score: contrast });
  }

  const scores = samples.map((s) => s.score);
  const { median: globalMed, mad: globalMad } = computeMedianAndMad(scores);
  const mult = sens === 'low' ? 7.0 : sens === 'high' ? 3.2 : 4.8;
  const globalFloor = Math.max(0.008, globalMed + Math.max(globalMad, 0.002) * (mult * 0.55));

  if (dur > 180 && samples.length > 0) {
    const chunkSec = 120;
    const chunkCount = Math.max(1, Math.ceil(dur / chunkSec));
    const chunkThresholds = new Array(chunkCount).fill(globalFloor);
    for (let ci = 0; ci < chunkCount; ci++) {
      const cStart = ci * chunkSec;
      const cEnd = cStart + chunkSec;
      const cScores = [];
      for (let i = 0; i < samples.length; i++) {
        const st = samples[i].time;
        if (st >= cStart && st < cEnd) cScores.push(samples[i].score);
      }
      if (cScores.length >= 20) {
        const { median: cMed, mad: cMad } = computeMedianAndMad(cScores);
        const localTh = Math.max(0.008, cMed + Math.max(cMad, 0.002) * mult);
        chunkThresholds[ci] = Math.max(globalFloor * 0.75, localTh);
      }
    }
    const normalized = samples.map((s) => {
      const ci = Math.min(chunkCount - 1, Math.max(0, Math.floor(s.time / chunkSec)));
      const th = chunkThresholds[ci] || globalFloor;
      return { time: s.time, score: s.score / th };
    });
    return { peaks: pickNonMaxPeaks(normalized, 1.0, minGapSec, 100), driftNote };
  }

  const threshold = Math.max(0.008, globalMed + Math.max(globalMad, 0.002) * mult);
  return { peaks: pickNonMaxPeaks(samples, threshold, minGapSec, 100), driftNote };
}

export async function detectMotionBurstsFromVideo(
  vEl,
  dur,
  { sens = 'med', minGapSec = 4, isCancelled = null, onStatus = null } = {}
) {
  const w = 96;
  const h = 54;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });

  const stepSec = dur <= 120 ? 0.45 : dur <= 360 ? 0.7 : Math.max(0.9, dur / 450);
  const times = [];
  for (let t = 0.4; t <= dur - 0.4; t += stepSec) times.push(t);

  let prevGray = null;
  const rawSamples = [];
  for (let i = 0; i < times.length; i++) {
    if (typeof isCancelled === 'function' && isCancelled()) return [];
    const t = times[i];
    await seekVideo(vEl, t);
    ctx.drawImage(vEl, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let p = 0, gi = 0; p < data.length; p += 4, gi++) {
      gray[gi] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    if (prevGray) {
      let diffSum = 0;
      let wtSum = 0;
      for (let y = 0; y < h; y++) {
        const inY = y >= 6 && y < h - 6;
        for (let x = 0; x < w; x++) {
          const wt = inY && x >= 10 && x < w - 10 ? 1.0 : 0.25;
          diffSum += Math.abs(gray[y * w + x] - prevGray[y * w + x]) * wt;
          wtSum += wt;
        }
      }
      rawSamples.push({ time: t, score: diffSum / (wtSum || 1) });
    }
    prevGray = gray;
    if (typeof onStatus === 'function' && (i % 5 === 0 || i === times.length - 1)) {
      const pct = Math.round(((i + 1) / times.length) * 100);
      onStatus(`Scanning visual motion: ${pct}% (${fmtMinSec(t)} / ${fmtMinSec(dur)})...`);
    }
  }

  const smoothed = rawSamples.map((s, i) => {
    const prev = rawSamples[i - 1]?.score ?? s.score;
    const next = rawSamples[i + 1]?.score ?? s.score;
    return { time: s.time, score: (prev + s.score * 2 + next) / 4 };
  });
  const { median, mad } = computeMedianAndMad(smoothed.map((s) => s.score));
  const mult = sens === 'low' ? 3.5 : sens === 'high' ? 1.6 : 2.4;
  const threshold = median + Math.max(mad, 0.8) * mult;
  return pickNonMaxPeaks(smoothed, threshold, minGapSec, 100);
}
