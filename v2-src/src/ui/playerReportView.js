import {
  fetchClipFrames,
  fetchPlayerRecentMatches,
  savePlayerReport,
  deletePlayerReport
} from '../data/supabaseClient.js';
import { createShareToken } from '../data/authSession.js';
import { buildShareUrl, getAudienceCapabilities, isDrillVisibleToAudience } from '../data/audience.js';
import { callGeminiJson, hasGeminiApiKey } from '../data/aiAnalysis.js';
import { getLocalTodayDateKey } from '../data/videoCapture.js';
import { COACH_TRAINING_LIBRARY } from '../data/teamDrillLibrary.js';
import { buildDrillVisualAid } from './drillDiagrams.js';
import { confirmDialog } from './dialogs.js';

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function formatDateNice(dateKey) {
  if (!dateKey) return '';
  const m = String(dateKey).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(dateKey);
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(dt.getTime())) return String(dateKey);
  return dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function drawSavedShapesOnCtx(ctx, iw, ih, drawings, frameIdx) {
  if (!Array.isArray(drawings) || !drawings.length) return;
  for (const d of drawings) {
    if (!d || typeof d !== 'object') continue;
    if (d.frameIdx !== null && d.frameIdx !== undefined && d.frameIdx !== frameIdx) continue;
    const lw = Math.max(2, Math.round(iw * 0.004 * (Number(d.widthMul) || 1)));
    const color = d.color || '#f59e0b';
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const strokeBoth = (fn) => {
      ctx.beginPath();
      fn();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = lw + 2;
      ctx.stroke();
      ctx.beginPath();
      fn();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.stroke();
    };
    if (d.type === 'pen' && Array.isArray(d.points) && d.points.length >= 2) {
      strokeBoth(() => {
        ctx.moveTo(d.points[0].x * iw, d.points[0].y * ih);
        for (let i = 1; i < d.points.length; i += 1) {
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
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(12, lw * 4);
      strokeBoth(() => {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(ang - Math.PI / 6), y2 - head * Math.sin(ang - Math.PI / 6));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(ang + Math.PI / 6), y2 - head * Math.sin(ang + Math.PI / 6));
      });
    } else if (d.type === 'circle') {
      const cx = ((d.x1 + d.x2) / 2) * iw;
      const cy = ((d.y1 + d.y2) / 2) * ih;
      const rx = Math.abs(d.x2 - d.x1) * iw / 2;
      const ry = Math.abs(d.y2 - d.y1) * ih / 2;
      strokeBoth(() => {
        ctx.ellipse(cx, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
      });
    } else if (d.type === 'rect') {
      const rx = Math.min(d.x1, d.x2) * iw;
      const ry = Math.min(d.y1, d.y2) * ih;
      const rw = Math.abs(d.x2 - d.x1) * iw;
      const rh = Math.abs(d.y2 - d.y1) * ih;
      strokeBoth(() => {
        ctx.rect(rx, ry, rw, rh);
      });
    } else if (d.type === 'plumb') {
      const px = d.x1 * iw;
      const tick = Math.max(8, lw * 3);
      ctx.setLineDash([lw * 2.5, lw * 2]);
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
      if (p3) {
        const v1x = (p1.x - v.x) * iw;
        const v1y = (p1.y - v.y) * ih;
        const v2x = (p3.x - v.x) * iw;
        const v2y = (p3.y - v.y) * ih;
        const m1 = Math.hypot(v1x, v1y);
        const m2 = Math.hypot(v2x, v2y);
        if (m1 > 1 && m2 > 1) {
          const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
          const deg = Math.round((Math.acos(cos) * 180) / Math.PI);
          const fontSize = Math.max(12, Math.round(iw * 0.018));
          ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.fillStyle = color;
          ctx.fillText(`${deg}°`, v.x * iw + 8, v.y * ih - 8);
        }
      }
    }
    ctx.restore();
  }
}

function summarizeMatchesForReport(matches) {
  if (!Array.isArray(matches) || !matches.length) return null;
  let batInn = 0;
  let runs = 0;
  let balls = 0;
  let notOuts = 0;
  let bestRuns = 0;
  let bestNotOut = false;
  let fours = 0;
  let sixes = 0;

  let bowlInn = 0;
  let wickets = 0;
  let ballsBowled = 0;
  let runsConceded = 0;
  let bestWkts = 0;
  let bestRunsConceded = 999;

  for (const m of matches) {
    if (m.batted) {
      batInn += 1;
      const r = Number(m.runs) || 0;
      const b = Number(m.balls) || 0;
      runs += r;
      balls += b;
      fours += Number(m.fours) || 0;
      sixes += Number(m.sixes) || 0;
      if (m.not_out) notOuts += 1;
      if (r > bestRuns || (r === bestRuns && m.not_out && !bestNotOut)) {
        bestRuns = r;
        bestNotOut = Boolean(m.not_out);
      }
    }
    if (m.bowled) {
      bowlInn += 1;
      const w = Number(m.wickets) || 0;
      const rc = Number(m.runs_conceded) || 0;
      const bb = Number(m.balls_bowled) || Math.round((Number(m.overs) || 0) * 6);
      wickets += w;
      runsConceded += rc;
      ballsBowled += bb;
      if (w > bestWkts || (w === bestWkts && rc < bestRunsConceded)) {
        bestWkts = w;
        bestRunsConceded = rc;
      }
    }
  }

  const dismissals = Math.max(0, batInn - notOuts);
  const batAvg = dismissals > 0 ? (runs / dismissals).toFixed(1) : (runs > 0 ? `${runs}.0*` : '—');
  const batSr = balls > 0 ? ((runs / balls) * 100).toFixed(1) : '—';
  const oversStr = `${Math.floor(ballsBowled / 6)}.${ballsBowled % 6}`;
  const econ = ballsBowled > 0 ? ((runsConceded / ballsBowled) * 6).toFixed(2) : '—';
  const bowlAvg = wickets > 0 ? (runsConceded / wickets).toFixed(1) : '—';

  return {
    matchCount: matches.length,
    batting: {
      innings: batInn,
      runs,
      balls,
      average: batAvg,
      strikeRate: batSr,
      best: batInn > 0 ? `${bestRuns}${bestNotOut ? '*' : ''}` : '—',
      boundaries: fours + sixes
    },
    bowling: {
      innings: bowlInn,
      wickets,
      overs: oversStr,
      runsConceded,
      economy: econ,
      average: bowlAvg,
      best: bowlInn > 0 ? `${bestWkts}/${bestRunsConceded === 999 ? 0 : bestRunsConceded}` : '—'
    }
  };
}

function getClipFlagsSummary(clip) {
  const rep = clip?.report && typeof clip.report === 'object' ? clip.report : {};
  const flags = [];
  if (Array.isArray(rep._frameFlags)) {
    for (const f of rep._frameFlags) {
      if (f?.label) {
        flags.push({
          label: String(f.label).trim(),
          tone: String(f.tone || 'issue').toLowerCase(),
          frameIdx: Number.isFinite(Number(f.frameIdx)) ? Number(f.frameIdx) : null
        });
      }
    }
  }
  return flags;
}

function parseTimestampSec(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim();
  const mmss = s.match(/^(\d+):(\d+(?:\.\d+)?)$/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const num = parseFloat(s.replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(num) ? num : null;
}

function findClosestFrameIndex(frames, targetSec) {
  if (!Array.isArray(frames) || !frames.length || targetSec === null || !Number.isFinite(targetSec)) return 0;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < frames.length; i += 1) {
    const ts = frames[i]?.timestampSec;
    if (ts === null || ts === undefined || !Number.isFinite(Number(ts))) continue;
    const diff = Math.abs(Number(ts) - targetSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function normalizeFlagTone(raw) {
  const c = String(raw || '').toLowerCase();
  if (c === 'strength' || c === 'positive') return 'positive';
  if (c === 'risk' || c === 'injury' || c === 'injury_risk' || c === 'injury risk') return 'risk';
  return 'issue';
}

function buildReportFrameMeta(clip, frames) {
  const flagsMap = new Map();
  const phaseByFrame = new Map();
  if (!clip || !Array.isArray(frames) || !frames.length) return { flagsMap, phaseByFrame };

  const pushFlag = (fIdx, flag) => {
    const clamped = Math.max(0, Math.min(frames.length - 1, fIdx));
    if (!flagsMap.has(clamped)) flagsMap.set(clamped, []);
    const arr = flagsMap.get(clamped);
    if (!arr.some((x) => x.source === flag.source && x.label === flag.label)) {
      arr.push(flag);
    }
  };

  const findingsList = Array.isArray(clip.report?.rankedFindings) ? clip.report.rankedFindings : [];
  findingsList.forEach((f, idx) => {
    const ts = parseTimestampSec(f?.timestamp);
    if (ts === null) return;
    const fIdx = findClosestFrameIndex(frames, ts);
    const lbl = String(f.themeKey || f.title || 'Finding').trim().slice(0, 64);
    const start = Math.max(0, fIdx - 1);
    const end = Math.min(frames.length - 1, fIdx + 1);
    for (let k = start; k <= end; k += 1) {
      pushFlag(k, {
        id: `ai_${idx}_${k}`,
        source: 'ai',
        tone: normalizeFlagTone(f.category),
        label: lbl,
        tooltip: f.summary || lbl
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
    const lbl = String(cf.label).trim().slice(0, 56);
    pushFlag(fIdx, {
      id: cf.id || `flg_${fIdx}_${lbl}`,
      source: 'coach',
      tone: normalizeFlagTone(cf.tone),
      label: lbl,
      tooltip: cf.author ? `${cf.author}: ${lbl}` : lbl
    });
  });

  return { flagsMap, phaseByFrame };
}

function createAnnotatedFrameCanvas(frameSrc, drawings, frameIdx, maxWidth = 640) {
  const canvas = document.createElement('canvas');
  canvas.className = 'pr-frame-canvas';
  if (!frameSrc) return canvas;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const scale = img.naturalWidth > maxWidth ? (maxWidth / img.naturalWidth) : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    drawSavedShapesOnCtx(ctx, w, h, drawings, frameIdx);
  };
  img.src = frameSrc;
  return canvas;
}

export function createPlayerReportView(container, {
  onReportsChanged,
  onSelectReportId,
  onOpenClipInStudio,
  onToast
} = {}) {
  let currentState = null;
  let lastPlayer = '';
  let mode = 'view'; // 'view' | 'edit'
  let editingDoc = null;
  let saving = false;
  let draftingAi = false;
  let sharingBusy = false;
  let lastShareUrl = '';
  let lastShareLabel = '';
  let expandedFramePickerClipId = '';
  let drillLibCategory = 'all';
  let drillLibQuery = '';
  let addingCustomDrill = false;

  const framesCache = new Map(); // clipId -> { frames, loading, error }
  const previewFrameIdxByClip = new Map(); // clipId -> frameIdx
  const statsCache = new Map(); // playerName -> { summary, loading }
  const activeTimers = new Set();

  function clearAllTimers() {
    for (const id of activeTimers) clearInterval(id);
    activeTimers.clear();
  }

  function getReports(st) {
    return Array.isArray(st?.workspace?.playerReports) ? st.workspace.playerReports : [];
  }

  function getSelectedReportEntry(st) {
    const list = getReports(st);
    if (!list.length) return null;
    if (st.activeReportId) {
      const hit = list.find((r) => r.id === st.activeReportId);
      if (hit) return hit;
    }
    return list[0];
  }

  function createBlankDraft(st) {
    const playerName = st?.selectedPlayer || '';
    const today = getLocalTodayDateKey();
    const clips = (st?.workspace?.clips || []).slice(0, 3);
    const featuredClips = clips.map((c) => {
      const drawings = Array.isArray(c.report?._drawings) ? c.report._drawings : [];
      const flags = getClipFlagsSummary(c);
      const pinnedSet = new Set();
      for (const d of drawings) {
        if (Number.isFinite(Number(d.frameIdx))) pinnedSet.add(Number(d.frameIdx));
      }
      for (const f of flags) {
        if (Number.isFinite(Number(f.frameIdx))) pinnedSet.add(Number(f.frameIdx));
      }
      const pinnedFrames = Array.from(pinnedSet).sort((a, b) => a - b).slice(0, 3).map((idx) => {
        const flagMatch = flags.find((f) => f.frameIdx === idx);
        return { frameIdx: idx, caption: flagMatch ? flagMatch.label : '' };
      });
      return {
        clipId: c.id,
        caption: String(c.report?._meta?.coachNotes || c.report?._note || c.report?.summary || '').trim().slice(0, 280),
        pinnedFrames
      };
    });

    return {
      id: '',
      title: `${playerName ? `${playerName} — ` : ''}Progress & Video Review`,
      dateKey: today,
      introNote: '',
      strengths: [],
      focusAreas: [],
      featuredClips,
      includeStats: true,
      statsNote: '',
      includeDrills: true,
      proposedDrills: []
    };
  }

  function cloneReportForEdit(entry) {
    const rep = entry?.report && typeof entry.report === 'object' ? entry.report : {};
    return {
      id: entry?.id || rep.id || '',
      createdAt: rep.createdAt || entry?.savedAt || '',
      title: String(rep.title || entry?.title || 'Player Review Report'),
      dateKey: String(rep.dateKey || entry?.dateKey || getLocalTodayDateKey()),
      introNote: String(rep.introNote || ''),
      strengths: Array.isArray(rep.strengths) ? [...rep.strengths] : [],
      focusAreas: Array.isArray(rep.focusAreas) ? [...rep.focusAreas] : [],
      featuredClips: Array.isArray(rep.featuredClips)
        ? rep.featuredClips.map((fc) => ({
            clipId: fc.clipId,
            caption: String(fc.caption || ''),
            pinnedFrames: Array.isArray(fc.pinnedFrames)
              ? fc.pinnedFrames.map((pf) => ({ frameIdx: Number(pf.frameIdx) || 0, caption: String(pf.caption || '') }))
              : []
          }))
        : [],
      includeStats: rep.includeStats !== false,
      statsNote: String(rep.statsNote || ''),
      includeDrills: rep.includeDrills !== false,
      proposedDrills: Array.isArray(rep.proposedDrills)
        ? rep.proposedDrills.map((d) => ({
            id: d.id || `pd_${Math.random().toString(36).slice(2, 8)}`,
            sourceDrillId: d.sourceDrillId || '',
            title: String(d.title || ''),
            category: String(d.category || ''),
            setup: String(d.setup || ''),
            cues: String(d.cues || ''),
            coachNote: String(d.coachNote || '')
          }))
        : []
    };
  }

  async function ensureFramesLoaded(clipId) {
    if (!clipId) return [];
    const existing = framesCache.get(clipId);
    if (existing?.frames) return existing.frames;
    if (existing?.loading) return [];
    framesCache.set(clipId, { frames: null, loading: true, error: '' });
    try {
      const res = await fetchClipFrames(clipId);
      const frames = Array.isArray(res) ? res : (Array.isArray(res?.frames) ? res.frames : []);
      framesCache.set(clipId, { frames, loading: false, error: '' });
      render();
      return frames;
    } catch (err) {
      framesCache.set(clipId, { frames: [], loading: false, error: err?.message || 'Could not load frames' });
      render();
      return [];
    }
  }

  async function ensureStatsLoaded(playerName) {
    const clean = String(playerName || '').trim();
    if (!clean) return null;
    const cached = statsCache.get(clean);
    if (cached && !cached.loading) return cached.summary;
    if (cached?.loading) return null;
    statsCache.set(clean, { summary: null, loading: true });
    try {
      const res = await fetchPlayerRecentMatches(clean);
      const summary = summarizeMatchesForReport(res?.matches || []);
      statsCache.set(clean, { summary, loading: false });
      render();
      return summary;
    } catch {
      statsCache.set(clean, { summary: null, loading: false });
      render();
      return null;
    }
  }

  async function handleDraftWithAi() {
    if (!editingDoc || !currentState) return;
    if (!hasGeminiApiKey()) {
      onToast?.('Set your Gemini API key in AI Settings first to draft with AI.');
      return;
    }
    const allClips = currentState.workspace?.clips || [];
    const selectedIds = new Set((editingDoc.featuredClips || []).map((f) => f.clipId));
    const featured = allClips.filter((c) => selectedIds.has(c.id));
    if (!featured.length) {
      onToast?.('Select at least one clip first so AI has footage to summarize.');
      return;
    }

    draftingAi = true;
    render();
    try {
      const clipSummaries = featured.map((c) => {
        const rep = c.report || {};
        const flags = getClipFlagsSummary(c).map((f) => `${f.tone}: ${f.label}`);
        return {
          date: c.dateKey,
          role: c.role,
          clipType: c.clipType || c.sessionTag || '',
          rating: c.rating,
          summary: rep.summary || '',
          strengths: Array.isArray(rep.strengths) ? rep.strengths.slice(0, 3) : [],
          weaknesses: Array.isArray(rep.weaknesses) ? rep.weaknesses.slice(0, 3) : [],
          coachNotes: rep._meta?.coachNotes || rep._note || '',
          coachFlags: flags
        };
      });
      const statsObj = statsCache.get(currentState.selectedPlayer)?.summary || null;
      const catalog = COACH_TRAINING_LIBRARY.map((d) => ({ id: d.id, title: d.title, category: d.category }));

      const prompt = `You are a supportive, practical junior cricket coach writing a progress report for a young player (${currentState.selectedPlayer}) and their parents.
Use plain, encouraging, concrete language (no jargon walls). Synthesize the clip analysis, coach notes, coach flags, and season stats below into JSON with this exact schema:
{
  "introNote": "2-3 warm, clear sentences addressed to the player and parents summarizing where their game is at and the main takeaway",
  "strengths": ["2 to 4 concise, specific strengths"],
  "focusAreas": ["2 to 3 clear, actionable focus areas with simple cues"],
  "suggestedDrillIds": ["1 to 3 drill IDs from drillCatalog that best target the focusAreas"]
}

Data:
${JSON.stringify({ player: currentState.selectedPlayer, clips: clipSummaries, seasonStats: statsObj, drillCatalog: catalog })}`;

      const parsed = await callGeminiJson({
        prompt,
        temperature: 0.35,
        maxOutputTokens: 1000
      });

      if (parsed && typeof parsed === 'object') {
        if (parsed.introNote) editingDoc.introNote = String(parsed.introNote).trim();
        if (Array.isArray(parsed.strengths) && parsed.strengths.length) {
          editingDoc.strengths = parsed.strengths.map((s) => String(s || '').trim()).filter(Boolean);
        }
        if (Array.isArray(parsed.focusAreas) && parsed.focusAreas.length) {
          editingDoc.focusAreas = parsed.focusAreas.map((s) => String(s || '').trim()).filter(Boolean);
        }
        if ((!editingDoc.proposedDrills || !editingDoc.proposedDrills.length) && Array.isArray(parsed.suggestedDrillIds)) {
          const byId = new Map(COACH_TRAINING_LIBRARY.map((d) => [d.id, d]));
          const picked = [];
          for (const did of parsed.suggestedDrillIds.slice(0, 3)) {
            const lib = byId.get(String(did || '').trim());
            if (!lib) continue;
            picked.push({
              id: `pd_${Date.now()}_${picked.length}`,
              sourceDrillId: lib.id,
              title: lib.title,
              category: lib.category || '',
              setup: lib.setup || '',
              cues: lib.cues || '',
              coachNote: ''
            });
          }
          if (picked.length) editingDoc.proposedDrills = picked;
        }
        onToast?.('AI draft generated — review and tweak anything before publishing.');
      }
    } catch (err) {
      onToast?.(`AI draft failed: ${err?.message || err}`);
    } finally {
      draftingAi = false;
      render();
    }
  }

  async function persistEditingReport({ publishAndCopy = false } = {}) {
    if (!editingDoc || !currentState?.selectedPlayer) return null;
    saving = true;
    if (publishAndCopy) sharingBusy = true;
    render();
    try {
      const saved = await savePlayerReport(currentState.selectedPlayer, editingDoc);
      editingDoc = cloneReportForEdit(saved);
      onReportsChanged?.(saved, 'save');
      onSelectReportId?.(saved.id);

      if (publishAndCopy) {
        const st = currentState;
        const isOwnerAuth = st?.access?.source === 'auth' && st?.access?.role === 'owner';
        const hasStep1 = st?.access?.backendMode === 'phase1' || st?.access?.backendMode === 'hardened';
        let url = '';
        if (isOwnerAuth && hasStep1) {
          const created = await createShareToken({
            role: 'player',
            playerName: st.selectedPlayer,
            label: `${saved.title} (Report)`,
            expiresInDays: 90
          });
          url = buildShareUrl({
            shareMode: 'player',
            token: created.token,
            view: 'report',
            reportId: saved.id
          });
          lastShareLabel = `${saved.title} (90-day secure link)`;
        } else {
          url = buildShareUrl({
            shareMode: 'player',
            playerName: st.selectedPlayer,
            view: 'report',
            reportId: saved.id
          });
          lastShareLabel = `${saved.title} (Player view link)`;
        }
        lastShareUrl = url;
        try {
          await navigator.clipboard.writeText(url);
          onToast?.('Report saved & shareable link copied to clipboard.');
        } catch {
          onToast?.('Report saved — copy the shareable link below.');
        }
      } else {
        onToast?.('Player report saved.');
      }
      return saved;
    } catch (err) {
      onToast?.(`Could not save report: ${err?.message || err}`);
      return null;
    } finally {
      saving = false;
      sharingBusy = false;
      render();
    }
  }

  async function handleQuickShareExisting(entry) {
    if (!entry || !currentState?.selectedPlayer) return;
    sharingBusy = true;
    render();
    try {
      const st = currentState;
      const isOwnerAuth = st?.access?.source === 'auth' && st?.access?.role === 'owner';
      const hasStep1 = st?.access?.backendMode === 'phase1' || st?.access?.backendMode === 'hardened';
      let url = '';
      if (isOwnerAuth && hasStep1) {
        const created = await createShareToken({
          role: 'player',
          playerName: st.selectedPlayer,
          label: `${entry.title} (Report)`,
          expiresInDays: 90
        });
        url = buildShareUrl({
          shareMode: 'player',
          token: created.token,
          view: 'report',
          reportId: entry.id
        });
        lastShareLabel = `${entry.title} (90-day secure link)`;
      } else {
        url = buildShareUrl({
          shareMode: 'player',
          playerName: st.selectedPlayer,
          view: 'report',
          reportId: entry.id
        });
        lastShareLabel = `${entry.title} (Player view link)`;
      }
      lastShareUrl = url;
      try {
        await navigator.clipboard.writeText(url);
        onToast?.('Shareable report link copied to clipboard.');
      } catch {
        onToast?.('Shareable report link ready below.');
      }
    } catch (err) {
      onToast?.(`Could not generate link: ${err?.message || err}`);
    } finally {
      sharingBusy = false;
      render();
    }
  }

  function renderShareRevealBox() {
    if (!lastShareUrl) return null;
    const box = el('div', 'token-reveal-box pr-share-box');
    const top = el('div', 'finding-top');
    top.appendChild(el('strong', '', `Ready to send via WhatsApp or Email: ${lastShareLabel}`));
    const dismiss = el('button', 'link-btn', 'Dismiss');
    dismiss.type = 'button';
    dismiss.addEventListener('click', () => {
      lastShareUrl = '';
      lastShareLabel = '';
      render();
    });
    top.appendChild(dismiss);

    const row = el('div', 'token-reveal-row');
    const inp = el('input', 'ctrl-input');
    inp.type = 'text';
    inp.readOnly = true;
    inp.value = lastShareUrl;
    const copyBtn = el('button', 'btn btn-primary', 'Copy Link');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lastShareUrl);
        onToast?.('Shareable report link copied.');
      } catch {
        inp.select();
        onToast?.('Selected link — press Copy.');
      }
    });
    row.append(inp, copyBtn);
    box.append(top, row);
    return box;
  }

  function buildInteractiveClipPlayer(clip, fc) {
    const wrap = el('div', 'pr-clip-card');
    const hdr = el('div', 'pr-clip-head');
    const titleWrap = el('div', 'pr-clip-title-wrap');
    titleWrap.appendChild(el('h4', 'pr-clip-title', `${clip.clipType || clip.sessionTag || 'Session Clip'}`));
    const meta = el('div', 'pr-clip-meta');
    meta.appendChild(el('span', `pill pill-${clip.role === 'bowling' ? 'bowling' : 'batting'}`, clip.role === 'bowling' ? 'Bowling' : 'Batting'));
    if (clip.dateKey) meta.appendChild(el('span', 'pr-meta-txt', formatDateNice(clip.dateKey)));
    if (clip.rating !== null && clip.rating !== undefined) {
      meta.appendChild(el('span', 'pr-meta-txt', `Rating ${clip.rating}/10`));
    }
    titleWrap.appendChild(meta);
    hdr.appendChild(titleWrap);

    if (typeof onOpenClipInStudio === 'function' && !currentState?.audience?.isPlayer) {
      const openBtn = el('button', 'btn pr-no-print', 'Open in Studio');
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => onOpenClipInStudio(clip.id));
      hdr.appendChild(openBtn);
    }
    wrap.appendChild(hdr);

    if (fc.caption) {
      const cap = el('p', 'pr-clip-caption', fc.caption);
      wrap.appendChild(cap);
    }

    const drawings = Array.isArray(clip.report?._drawings) ? clip.report._drawings : [];
    const cached = framesCache.get(clip.id);

    // Interactive Slow-Mo Player area
    const playerBox = el('div', 'pr-player-box pr-no-print');
    if (!cached || (!cached.frames && !cached.loading)) {
      const previewWrap = el('div', 'pr-player-poster');
      if (clip.thumbnail) {
        const img = document.createElement('img');
        img.src = clip.thumbnail;
        img.alt = clip.clipType || 'Clip thumbnail';
        previewWrap.appendChild(img);
      }
      const loadBtn = el('button', 'btn btn-primary pr-load-btn', 'Play Slow-Mo Clip');
      loadBtn.type = 'button';
      loadBtn.addEventListener('click', () => ensureFramesLoaded(clip.id));
      previewWrap.appendChild(loadBtn);
      playerBox.appendChild(previewWrap);
    } else if (cached.loading) {
      playerBox.appendChild(el('div', 'pr-player-status', 'Loading slow-mo frames...'));
    } else if (!cached.frames?.length) {
      playerBox.appendChild(el('div', 'pr-player-status', cached.error || 'No playable frames stored for this clip.'));
    } else {
      const frames = cached.frames;
      let idx = 0;
      let playing = false;
      let speed = 0.5;
      let timerId = null;

      const stage = el('div', 'pr-player-stage');
      const canvas = document.createElement('canvas');
      canvas.className = 'pr-player-canvas';
      stage.appendChild(canvas);

      const controls = el('div', 'pr-player-controls');
      const playBtn = el('button', 'btn btn-primary', 'Play');
      playBtn.type = 'button';
      const prevBtn = el('button', 'btn', 'Prev');
      prevBtn.type = 'button';
      const nextBtn = el('button', 'btn', 'Next');
      nextBtn.type = 'button';
      const speedSel = el('select', 'ctrl-select pr-speed-sel');
      for (const [val, lbl] of [['0.25', '0.25x'], ['0.5', '0.5x'], ['1', '1x']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = lbl;
        if (val === '0.5') o.selected = true;
        speedSel.appendChild(o);
      }
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = String(Math.max(0, frames.length - 1));
      range.value = '0';
      range.className = 'pr-scrubber';
      const counter = el('span', 'pr-frame-counter', `1 / ${frames.length}`);

      const imgCache = new Map();
      const renderFrame = (i) => {
        idx = Math.max(0, Math.min(frames.length - 1, i));
        range.value = String(idx);
        counter.textContent = `${idx + 1} / ${frames.length}`;
        const src = typeof frames[idx] === 'string' ? frames[idx] : (frames[idx]?.dataUrl || frames[idx]?.src || '');
        if (!src) return;
        const paint = (img) => {
          const maxW = 720;
          const sc = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
          canvas.width = Math.max(1, Math.round(img.naturalWidth * sc));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * sc));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          drawSavedShapesOnCtx(ctx, canvas.width, canvas.height, drawings, idx);
        };
        if (imgCache.has(src)) {
          paint(imgCache.get(src));
        } else {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            imgCache.set(src, img);
            if (idx === i) paint(img);
          };
          img.src = src;
        }
      };

      const stop = () => {
        playing = false;
        playBtn.textContent = 'Play';
        if (timerId) {
          clearInterval(timerId);
          activeTimers.delete(timerId);
          timerId = null;
        }
      };

      const start = () => {
        stop();
        playing = true;
        playBtn.textContent = 'Pause';
        const intervalMs = Math.max(40, Math.round(110 / speed));
        timerId = setInterval(() => {
          renderFrame((idx + 1) % frames.length);
        }, intervalMs);
        activeTimers.add(timerId);
      };

      playBtn.addEventListener('click', () => (playing ? stop() : start()));
      prevBtn.addEventListener('click', () => { stop(); renderFrame(idx - 1); });
      nextBtn.addEventListener('click', () => { stop(); renderFrame(idx + 1); });
      range.addEventListener('input', () => { stop(); renderFrame(Number(range.value) || 0); });
      speedSel.addEventListener('change', () => {
        speed = Number(speedSel.value) || 0.5;
        if (playing) start();
      });

      controls.append(playBtn, prevBtn, nextBtn, speedSel, range, counter);
      playerBox.append(stage, controls);
      renderFrame(0);
    }
    wrap.appendChild(playerBox);

    // Pinned Key Frames (always visible + printable!)
    const pinned = Array.isArray(fc.pinnedFrames) ? fc.pinnedFrames : [];
    if (pinned.length) {
      const kfTitle = el('div', 'section-label pr-kf-heading', `Key Frames (${pinned.length})`);
      wrap.appendChild(kfTitle);
      const kfGrid = el('div', 'pr-kf-grid');
      if (!cached?.frames && !cached?.loading) {
        ensureFramesLoaded(clip.id);
      }
      const { flagsMap, phaseByFrame } = buildReportFrameMeta(clip, cached?.frames || []);
      for (const pf of pinned) {
        const card = el('div', 'pr-kf-card');
        const fIdx = Math.max(0, Number(pf.frameIdx) || 0);
        const rawFrame = cached?.frames?.[fIdx];
        const frameSrc = typeof rawFrame === 'string'
          ? rawFrame
          : (rawFrame?.dataUrl || rawFrame?.src || clip.thumbnail || '');
        const cnv = createAnnotatedFrameCanvas(frameSrc, drawings, fIdx, 640);
        card.appendChild(cnv);

        const frameFlags = flagsMap.get(fIdx) || [];
        const phase = phaseByFrame.get(fIdx) || '';
        if (phase || frameFlags.length) {
          const tagRow = el('div', 'pr-kf-tags');
          if (phase) tagRow.appendChild(el('span', 'pr-kf-phase', phase));
          for (const fl of frameFlags) {
            const pill = el('span', `flag-pill ${fl.tone}`, fl.source === 'ai' ? `AI · ${fl.label}` : fl.label);
            if (fl.tooltip) pill.title = fl.tooltip;
            tagRow.appendChild(pill);
          }
          card.appendChild(tagRow);
        }

        const capRow = el('div', 'pr-kf-caption');
        capRow.appendChild(el('span', 'pr-kf-badge', `Frame #${fIdx + 1}`));
        if (pf.caption) capRow.appendChild(el('span', '', pf.caption));
        card.appendChild(capRow);
        kfGrid.appendChild(card);
      }
      wrap.appendChild(kfGrid);
    }

    // Coach flags / AI highlights pill row
    const flags = getClipFlagsSummary(clip);
    if (flags.length) {
      const flagRow = el('div', 'pr-flag-row');
      for (const f of flags.slice(0, 6)) {
        const cls = f.tone === 'positive' ? 'pill-positive' : (f.tone === 'risk' ? 'pill-risk' : 'pill-issue');
        flagRow.appendChild(el('span', `pill ${cls}`, f.label));
      }
      wrap.appendChild(flagRow);
    }

    return wrap;
  }

  function renderReportReader(st, entry) {
    const rep = entry?.report || {};
    const doc = el('article', 'pr-document');

    // Hero card
    const hero = el('section', 'pr-hero');
    const heroTop = el('div', 'pr-hero-top');
    const heroText = el('div');
    heroText.appendChild(el('div', 'pr-kicker', `${st.selectedPlayer || rep.playerName || 'Player'} • Player Development Report`));
    heroText.appendChild(el('h1', 'pr-title', rep.title || entry.title || 'Player Review Report'));
    if (rep.dateKey || entry.dateKey) {
      heroText.appendChild(el('div', 'pr-date', formatDateNice(rep.dateKey || entry.dateKey)));
    }
    heroTop.appendChild(heroText);

    const heroActions = el('div', 'pr-hero-actions pr-no-print');
    if (st.audience?.isCoach) {
      const shareBtn = el('button', 'btn btn-primary', sharingBusy ? 'Creating Link...' : 'Copy Share Link');
      shareBtn.type = 'button';
      shareBtn.disabled = sharingBusy;
      shareBtn.addEventListener('click', () => handleQuickShareExisting(entry));
      heroActions.appendChild(shareBtn);

      const editBtn = el('button', 'btn', 'Edit Report');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        editingDoc = cloneReportForEdit(entry);
        mode = 'edit';
        render();
      });
      heroActions.appendChild(editBtn);
    }
    const printBtn = el('button', 'btn', 'Print / Save PDF');
    printBtn.type = 'button';
    printBtn.addEventListener('click', () => window.print());
    heroActions.appendChild(printBtn);
    heroTop.appendChild(heroActions);
    hero.appendChild(heroTop);

    if (rep.introNote) {
      const intro = el('p', 'pr-intro', rep.introNote);
      hero.appendChild(intro);
    }
    doc.appendChild(hero);

    // Strengths & Focus Areas
    const strengths = Array.isArray(rep.strengths) ? rep.strengths.filter(Boolean) : [];
    const focusAreas = Array.isArray(rep.focusAreas) ? rep.focusAreas.filter(Boolean) : [];
    if (strengths.length || focusAreas.length) {
      const twoCol = el('section', 'pr-two-col');
      if (strengths.length) {
        const sCard = el('div', 'pr-card pr-card-strength');
        sCard.appendChild(el('h3', 'pr-card-heading', 'Key Strengths'));
        const ul = el('ul', 'pr-bullet-list');
        for (const s of strengths) ul.appendChild(el('li', '', s));
        sCard.appendChild(ul);
        twoCol.appendChild(sCard);
      }
      if (focusAreas.length) {
        const fCard = el('div', 'pr-card pr-card-focus');
        fCard.appendChild(el('h3', 'pr-card-heading', 'Focus Areas'));
        const ul = el('ul', 'pr-bullet-list');
        for (const f of focusAreas) ul.appendChild(el('li', '', f));
        fCard.appendChild(ul);
        twoCol.appendChild(fCard);
      }
      doc.appendChild(twoCol);
    }

    // Season Stats Snapshot
    if (rep.includeStats !== false) {
      const playerName = st.selectedPlayer || rep.playerName || '';
      const statEntry = statsCache.get(playerName);
      if (!statEntry) {
        ensureStatsLoaded(playerName);
      }
      if (statEntry?.summary) {
        const s = statEntry.summary;
        const statsSec = el('section', 'pr-card');
        statsSec.appendChild(el('h3', 'pr-card-heading', `Season Stats Snapshot (${s.matchCount} Matches)`));
        if (rep.statsNote) statsSec.appendChild(el('p', 'pr-stats-note', rep.statsNote));

        const kpiGrid = el('div', 'pr-kpi-grid');
        const addKpi = (lbl, val, sub) => {
          const k = el('div', 'pr-kpi');
          k.append(el('span', 'pr-kpi-lbl', lbl), el('strong', 'pr-kpi-val', String(val)), el('span', 'pr-kpi-sub', sub));
          kpiGrid.appendChild(k);
        };
        if (s.batting.innings > 0) {
          addKpi('Batting Runs', s.batting.runs, `${s.batting.innings} inns • Best ${s.batting.best}`);
          addKpi('Bat Avg / SR', `${s.batting.average}`, `SR ${s.batting.strikeRate} • ${s.batting.boundaries} boundaries`);
        }
        if (s.bowling.innings > 0) {
          addKpi('Wickets', s.bowling.wickets, `${s.bowling.overs} overs • Best ${s.bowling.best}`);
          addKpi('Economy / Avg', s.bowling.economy, `Avg ${s.bowling.average} • ${s.bowling.runsConceded} runs`);
        }
        statsSec.appendChild(kpiGrid);
        doc.appendChild(statsSec);
      }
    }

    // Video & Key Frame Breakdown
    const featured = Array.isArray(rep.featuredClips) ? rep.featuredClips : [];
    const clipsById = new Map((st.workspace?.clips || []).map((c) => [c.id, c]));
    const resolvedFeatured = featured
      .map((fc) => ({ fc, clip: clipsById.get(fc.clipId) }))
      .filter((x) => x.clip);

    if (resolvedFeatured.length) {
      const vidSec = el('section', 'pr-section');
      vidSec.appendChild(el('h2', 'pr-sec-heading', `Video & Frame Breakdown (${resolvedFeatured.length})`));
      for (const { fc, clip } of resolvedFeatured) {
        vidSec.appendChild(buildInteractiveClipPlayer(clip, fc));
      }
      doc.appendChild(vidSec);
    }

    // Proposed Drills (curated specifically for this report)
    const proposed = Array.isArray(rep.proposedDrills) ? rep.proposedDrills.filter((d) => d && d.title) : [];
    if (proposed.length) {
      const propSec = el('section', 'pr-card');
      propSec.appendChild(el('h3', 'pr-card-heading', `Proposed Practice Drills (${proposed.length})`));
      const pGrid = el('div', 'pr-drill-grid');
      for (const d of proposed) {
        const dCard = el('div', 'pr-drill-card');
        dCard.appendChild(el('strong', 'pr-drill-title', d.title));
        if (d.category) dCard.appendChild(el('span', 'pr-drill-tag', d.category));
        if (d.coachNote) dCard.appendChild(el('p', 'pr-drill-coach-note', `Coach focus: ${d.coachNote}`));
        if (d.setup) dCard.appendChild(el('p', 'pr-drill-desc', d.setup));
        if (d.cues) dCard.appendChild(el('p', 'pr-drill-cues', `Key cues: ${d.cues}`));
        const visual = buildDrillVisualAid({
          id: d.sourceDrillId || d.id,
          sourceDrillId: d.sourceDrillId || '',
          title: d.title,
          category: d.category || ''
        }, { compact: true });
        if (visual) {
          const det = document.createElement('details');
          det.className = 'pr-drill-diagram';
          const sum = document.createElement('summary');
          sum.textContent = 'Show Setup Diagram';
          det.append(sum, visual);
          dCard.appendChild(det);
        }
        pGrid.appendChild(dCard);
      }
      propSec.appendChild(pGrid);
      doc.appendChild(propSec);
    }

    // Assigned Drills from Player Training Plan
    if (rep.includeDrills !== false) {
      const drills = (st.workspace?.trainingPlan || []).filter((d) => isDrillVisibleToAudience(d, getAudienceCapabilities('player')));
      if (drills.length) {
        const drillSec = el('section', 'pr-card');
        drillSec.appendChild(el('h3', 'pr-card-heading', `Assigned Training Plan Drills (${drills.length})`));
        const dGrid = el('div', 'pr-drill-grid');
        for (const d of drills) {
          const dCard = el('div', 'pr-drill-card');
          dCard.appendChild(el('strong', 'pr-drill-title', d.title || d.name || 'Practice Drill'));
          if (d.focus || d.category) {
            dCard.appendChild(el('span', 'pr-drill-tag', d.focus || d.category));
          }
          const desc = d.description || d.instructions || d.cue || d.notes || '';
          if (desc) dCard.appendChild(el('p', 'pr-drill-desc', desc));
          dGrid.appendChild(dCard);
        }
        drillSec.appendChild(dGrid);
        doc.appendChild(drillSec);
      }
    }

    return doc;
  }

  function renderBuilder(st) {
    if (!editingDoc) editingDoc = createBlankDraft(st);
    const wrap = el('div', 'pr-builder');

    const head = el('div', 'pr-builder-head');
    head.appendChild(el('h2', 'pr-sec-heading', editingDoc.id ? 'Edit Player Report' : 'New Shareable Player Report'));
    const headBtns = el('div', 'pr-builder-actions');

    const aiBtn = el('button', 'btn', draftingAi ? 'Drafting...' : 'Draft Summary with AI');
    aiBtn.type = 'button';
    aiBtn.disabled = draftingAi || saving;
    aiBtn.addEventListener('click', handleDraftWithAi);

    const saveBtn = el('button', 'btn', saving ? 'Saving...' : 'Save');
    saveBtn.type = 'button';
    saveBtn.disabled = saving;
    saveBtn.addEventListener('click', async () => {
      const saved = await persistEditingReport({ publishAndCopy: false });
      if (saved) {
        mode = 'view';
        render();
      }
    });

    const pubBtn = el('button', 'btn btn-primary', sharingBusy ? 'Publishing...' : 'Publish & Copy Share Link');
    pubBtn.type = 'button';
    pubBtn.disabled = saving || sharingBusy;
    pubBtn.addEventListener('click', async () => {
      const saved = await persistEditingReport({ publishAndCopy: true });
      if (saved) {
        mode = 'view';
        render();
      }
    });

    const cancelBtn = el('button', 'btn', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      mode = 'view';
      editingDoc = null;
      render();
    });

    headBtns.append(aiBtn, saveBtn, pubBtn, cancelBtn);
    head.appendChild(headBtns);
    wrap.appendChild(head);

    // Basics row
    const basics = el('div', 'pr-form-grid');
    const titleField = el('label', 'ai-field');
    titleField.appendChild(el('span', 'section-label', 'Report Title'));
    const titleIn = el('input', 'ctrl-input');
    titleIn.type = 'text';
    titleIn.value = editingDoc.title;
    titleIn.addEventListener('input', () => { editingDoc.title = titleIn.value; });
    titleField.appendChild(titleIn);

    const dateField = el('label', 'ai-field');
    dateField.appendChild(el('span', 'section-label', 'Report Date'));
    const dateIn = el('input', 'ctrl-input');
    dateIn.type = 'date';
    dateIn.value = editingDoc.dateKey;
    dateIn.addEventListener('input', () => { editingDoc.dateKey = dateIn.value; });
    dateField.appendChild(dateIn);

    basics.append(titleField, dateField);
    wrap.appendChild(basics);

    // Intro note
    const introField = el('label', 'ai-field');
    introField.appendChild(el('span', 'section-label', 'Coach Intro Note (to Player & Parents)'));
    const introTa = el('textarea', 'ctrl-input pr-textarea');
    introTa.rows = 3;
    introTa.placeholder = 'e.g., Great progress in the nets this month! Here are the two things working really well and one simple focus for next week...';
    introTa.value = editingDoc.introNote;
    introTa.addEventListener('input', () => { editingDoc.introNote = introTa.value; });
    introField.appendChild(introTa);
    wrap.appendChild(introField);

    // Strengths & Focus Areas
    const sfGrid = el('div', 'pr-form-grid');
    const strField = el('label', 'ai-field');
    strField.appendChild(el('span', 'section-label', 'Key Strengths (one per line)'));
    const strTa = el('textarea', 'ctrl-input pr-textarea');
    strTa.rows = 4;
    strTa.placeholder = 'Balanced head position at impact\nStrong front-foot stride';
    strTa.value = (editingDoc.strengths || []).join('\n');
    strTa.addEventListener('input', () => {
      editingDoc.strengths = strTa.value.split('\n').map((s) => s.trim()).filter(Boolean);
    });
    strField.appendChild(strTa);

    const focField = el('label', 'ai-field');
    focField.appendChild(el('span', 'section-label', 'Focus Areas (one per line)'));
    const focTa = el('textarea', 'ctrl-input pr-textarea');
    focTa.rows = 4;
    focTa.placeholder = 'Keep non-bowling arm taller through release\nHold shape for 1 second after contact';
    focTa.value = (editingDoc.focusAreas || []).join('\n');
    focTa.addEventListener('input', () => {
      editingDoc.focusAreas = focTa.value.split('\n').map((s) => s.trim()).filter(Boolean);
    });
    focField.appendChild(focTa);
    sfGrid.append(strField, focField);
    wrap.appendChild(sfGrid);

    // Toggles: Stats & Drills
    const optRow = el('div', 'pr-options-row');
    const statsToggle = el('label', 'pr-check-label');
    const statsCb = document.createElement('input');
    statsCb.type = 'checkbox';
    statsCb.checked = editingDoc.includeStats !== false;
    statsCb.addEventListener('change', () => { editingDoc.includeStats = statsCb.checked; render(); });
    statsToggle.append(statsCb, document.createTextNode(' Include Season Stats Snapshot'));

    const drillsToggle = el('label', 'pr-check-label');
    const drillsCb = document.createElement('input');
    drillsCb.type = 'checkbox';
    drillsCb.checked = editingDoc.includeDrills !== false;
    drillsCb.addEventListener('change', () => { editingDoc.includeDrills = drillsCb.checked; });
    drillsToggle.append(drillsCb, document.createTextNode(' Include Assigned Practice Drills'));
    optRow.append(statsToggle, drillsToggle);
    wrap.appendChild(optRow);

    if (editingDoc.includeStats !== false) {
      const snField = el('label', 'ai-field');
      snField.appendChild(el('span', 'section-label', 'Stats Commentary (optional)'));
      const snIn = el('input', 'ctrl-input');
      snIn.type = 'text';
      snIn.placeholder = 'e.g., Economy has dropped to 4.2 — great control in the middle overs.';
      snIn.value = editingDoc.statsNote || '';
      snIn.addEventListener('input', () => { editingDoc.statsNote = snIn.value; });
      snField.appendChild(snIn);
      wrap.appendChild(snField);
    }

    // Proposed Drills (pick from Drill Library or add custom drill)
    if (!Array.isArray(editingDoc.proposedDrills)) editingDoc.proposedDrills = [];
    const propSec = el('div', 'pr-proposed-drills');
    const propHead = el('div', 'pr-builder-head');
    propHead.appendChild(el('h3', 'pr-card-heading', `Proposed Drills (${editingDoc.proposedDrills.length} added)`));
    const customToggleBtn = el('button', 'btn', addingCustomDrill ? 'Close Custom Drill' : '+ Custom Drill');
    customToggleBtn.type = 'button';
    customToggleBtn.addEventListener('click', () => {
      addingCustomDrill = !addingCustomDrill;
      render();
    });
    propHead.appendChild(customToggleBtn);
    propSec.appendChild(propHead);

    // Library picker row
    const libRow = el('div', 'pr-drill-lib-row');
    const catSel = el('select', 'ctrl-select pr-drill-cat-sel');
    for (const [val, lbl] of [
      ['all', 'All Categories'],
      ['batting', 'Batting'],
      ['bowling', 'Bowling'],
      ['fielding', 'Fielding'],
      ['wicketkeeping', 'Wicketkeeping'],
      ['warmup', 'Warm-up']
    ]) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = lbl;
      if (drillLibCategory === val) o.selected = true;
      catSel.appendChild(o);
    }
    catSel.addEventListener('change', () => {
      drillLibCategory = catSel.value;
      render();
    });

    const searchIn = el('input', 'ctrl-input pr-drill-search-in');
    searchIn.type = 'search';
    searchIn.placeholder = 'Filter drill library...';
    searchIn.value = drillLibQuery;
    searchIn.addEventListener('input', () => {
      drillLibQuery = searchIn.value;
      render();
    });

    const qLow = drillLibQuery.trim().toLowerCase();
    const filteredLib = COACH_TRAINING_LIBRARY.filter((d) => {
      if (drillLibCategory !== 'all' && String(d.category || '').toLowerCase() !== drillLibCategory) return false;
      if (qLow && !`${d.title} ${d.setup || ''} ${d.cues || ''}`.toLowerCase().includes(qLow)) return false;
      return true;
    });

    const drillSel = el('select', 'ctrl-select pr-drill-pick-sel');
    if (!filteredLib.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No matching drills';
      drillSel.appendChild(o);
    } else {
      for (const d of filteredLib) {
        const o = document.createElement('option');
        o.value = d.id;
        o.textContent = `${d.title} (${d.category})`;
        drillSel.appendChild(o);
      }
    }

    const addLibBtn = el('button', 'btn btn-primary', '+ Add Drill');
    addLibBtn.type = 'button';
    addLibBtn.disabled = !filteredLib.length;
    addLibBtn.addEventListener('click', () => {
      const chosen = COACH_TRAINING_LIBRARY.find((d) => d.id === drillSel.value);
      if (!chosen) return;
      if (editingDoc.proposedDrills.some((x) => x.sourceDrillId === chosen.id)) {
        onToast?.('That drill is already in Proposed Drills.');
        return;
      }
      editingDoc.proposedDrills.push({
        id: `pd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceDrillId: chosen.id,
        title: chosen.title,
        category: chosen.category || '',
        setup: chosen.setup || '',
        cues: chosen.cues || '',
        coachNote: ''
      });
      render();
    });

    libRow.append(catSel, searchIn, drillSel, addLibBtn);
    propSec.appendChild(libRow);

    // Optional inline custom drill form
    if (addingCustomDrill) {
      const cf = el('div', 'pr-custom-drill-form');
      const cfGrid = el('div', 'pr-form-grid');
      const cTitle = el('input', 'ctrl-input');
      cTitle.type = 'text';
      cTitle.placeholder = 'Drill title (e.g., Front-foot drop-feed check)';
      const cCat = el('select', 'ctrl-select');
      for (const [val, lbl] of [['batting', 'Batting'], ['bowling', 'Bowling'], ['fielding', 'Fielding'], ['wicketkeeping', 'Wicketkeeping'], ['general', 'General']]) {
        const o = document.createElement('option');
        o.value = val;
        o.textContent = lbl;
        cCat.appendChild(o);
      }
      cfGrid.append(cTitle, cCat);

      const cSetup = el('textarea', 'ctrl-input pr-textarea');
      cSetup.rows = 2;
      cSetup.placeholder = 'How to set it up and run it (backyard or nets)...';
      const cCues = el('input', 'ctrl-input');
      cCues.type = 'text';
      cCues.placeholder = 'Key cues (e.g., Head over front knee, hold shape for 2 seconds)';

      const cfBtns = el('div', 'pr-builder-actions');
      const cfSave = el('button', 'btn btn-primary', 'Add to Report');
      cfSave.type = 'button';
      cfSave.addEventListener('click', () => {
        const t = cTitle.value.trim();
        if (!t) {
          onToast?.('Enter a drill title first.');
          return;
        }
        editingDoc.proposedDrills.push({
          id: `pd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sourceDrillId: '',
          title: t,
          category: cCat.value,
          setup: cSetup.value.trim(),
          cues: cCues.value.trim(),
          coachNote: ''
        });
        addingCustomDrill = false;
        render();
      });
      cfBtns.appendChild(cfSave);
      cf.append(cfGrid, cSetup, cCues, cfBtns);
      propSec.appendChild(cf);
    }

    // Added proposed drills list
    if (editingDoc.proposedDrills.length) {
      const pList = el('div', 'pr-proposed-list');
      for (const pd of editingDoc.proposedDrills) {
        const item = el('div', 'pr-clip-select-item selected');
        const pTop = el('div', 'pr-clip-select-top');
        const pInfo = el('div', 'pr-clip-select-info');
        pInfo.appendChild(el('strong', '', pd.title));
        if (pd.category) {
          const pMeta = el('div', 'pr-clip-meta');
          pMeta.appendChild(el('span', 'pr-drill-tag', pd.category));
          if (pd.sourceDrillId) pMeta.appendChild(el('span', 'pr-meta-txt', 'Library drill (diagram included)'));
          pInfo.appendChild(pMeta);
        }
        const rmBtn = el('button', 'btn', 'Remove');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', () => {
          editingDoc.proposedDrills = editingDoc.proposedDrills.filter((x) => x.id !== pd.id);
          render();
        });
        pTop.append(pInfo, rmBtn);

        const noteIn = el('input', 'ctrl-input pr-clip-cap-in');
        noteIn.type = 'text';
        noteIn.placeholder = 'Optional coach note for this player (e.g., Do 15 reps twice a week before training)';
        noteIn.value = pd.coachNote || '';
        noteIn.addEventListener('input', () => { pd.coachNote = noteIn.value; });

        item.append(pTop, noteIn);
        pList.appendChild(item);
      }
      propSec.appendChild(pList);
    }
    wrap.appendChild(propSec);

    // Featured Clips Selector
    const clipSec = el('div', 'pr-clip-picker');
    const allClips = st.workspace?.clips || [];
    const selectedMap = new Map((editingDoc.featuredClips || []).map((fc) => [fc.clipId, fc]));
    clipSec.appendChild(el('h3', 'pr-card-heading', `Featured Clips & Key Frames (${selectedMap.size} selected of ${allClips.length})`));

    if (!allClips.length) {
      clipSec.appendChild(el('p', 'kpi-sub', 'No clips recorded for this player yet.'));
    } else {
      const listEl = el('div', 'pr-clip-select-list');
      for (const c of allClips.slice(0, 30)) {
        const isSel = selectedMap.has(c.id);
        const fc = selectedMap.get(c.id);
        const row = el('div', `pr-clip-select-item${isSel ? ' selected' : ''}`);

        const top = el('div', 'pr-clip-select-top');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = isSel;
        cb.addEventListener('change', () => {
          if (cb.checked) {
            editingDoc.featuredClips.push({
              clipId: c.id,
              caption: String(c.report?._meta?.coachNotes || c.report?._note || c.report?.summary || '').trim().slice(0, 280),
              pinnedFrames: []
            });
          } else {
            editingDoc.featuredClips = editingDoc.featuredClips.filter((x) => x.clipId !== c.id);
            if (expandedFramePickerClipId === c.id) expandedFramePickerClipId = '';
          }
          render();
        });

        if (c.thumbnail) {
          const th = document.createElement('img');
          th.src = c.thumbnail;
          th.className = 'pr-clip-select-thumb';
          th.alt = '';
          top.append(cb, th);
        } else {
          top.appendChild(cb);
        }

        const info = el('div', 'pr-clip-select-info');
        info.appendChild(el('strong', '', `${c.clipType || c.sessionTag || 'Clip'} (${c.dateKey || ''})`));
        const badges = el('div', 'pr-clip-meta');
        badges.appendChild(el('span', `pill pill-${c.role === 'bowling' ? 'bowling' : 'batting'}`, c.role));
        const dCount = Array.isArray(c.report?._drawings) ? c.report._drawings.length : 0;
        const fCount = getClipFlagsSummary(c).length;
        if (dCount) badges.appendChild(el('span', 'pr-meta-txt', `${dCount} drawing${dCount === 1 ? '' : 's'}`));
        if (fCount) badges.appendChild(el('span', 'pr-meta-txt', `${fCount} flag${fCount === 1 ? '' : 's'}`));
        info.appendChild(badges);
        top.appendChild(info);

        if (isSel) {
          const pinBtn = el('button', 'btn', expandedFramePickerClipId === c.id ? 'Hide Frames' : `Pick Key Frames (${fc.pinnedFrames?.length || 0})`);
          pinBtn.type = 'button';
          pinBtn.addEventListener('click', () => {
            expandedFramePickerClipId = expandedFramePickerClipId === c.id ? '' : c.id;
            if (expandedFramePickerClipId === c.id) ensureFramesLoaded(c.id);
            render();
          });
          top.appendChild(pinBtn);
        }
        row.appendChild(top);

        if (isSel) {
          const capIn = el('input', 'ctrl-input pr-clip-cap-in');
          capIn.type = 'text';
          capIn.placeholder = 'Coach caption for this clip (what should the player/parent look for?)';
          capIn.value = fc.caption || '';
          capIn.addEventListener('input', () => { fc.caption = capIn.value; });
          row.appendChild(capIn);

          if (expandedFramePickerClipId === c.id) {
            const fpWrap = el('div', 'pr-frame-picker');
            const cached = framesCache.get(c.id);
            if (!cached || cached.loading) {
              fpWrap.appendChild(el('div', 'kpi-sub', 'Loading frames...'));
            } else if (!cached.frames?.length) {
              fpWrap.appendChild(el('div', 'kpi-sub', 'No frames available for this clip.'));
            } else {
              const frames = cached.frames;
              const drawings = Array.isArray(c.report?._drawings) ? c.report._drawings : [];
              const drawFrames = new Set(drawings.map((d) => Number(d.frameIdx)).filter(Number.isFinite));
              const { flagsMap, phaseByFrame } = buildReportFrameMeta(c, frames);
              const pinnedMap = new Map((fc.pinnedFrames || []).map((pf) => [Number(pf.frameIdx), pf]));

              const taggedIndices = [];
              for (let i = 0; i < frames.length; i += 1) {
                if (drawFrames.has(i) || flagsMap.has(i) || phaseByFrame.has(i)) taggedIndices.push(i);
              }

              let activeIdx = previewFrameIdxByClip.has(c.id)
                ? Math.max(0, Math.min(frames.length - 1, previewFrameIdxByClip.get(c.id)))
                : (fc.pinnedFrames?.[0]?.frameIdx ?? taggedIndices[0] ?? 0);
              activeIdx = Math.max(0, Math.min(frames.length - 1, Number(activeIdx) || 0));
              previewFrameIdxByClip.set(c.id, activeIdx);

              // Large Preview Window
              const previewBox = el('div', 'pr-fp-preview');
              const stage = el('div', 'pr-fp-preview-stage');
              const activeRaw = frames[activeIdx];
              const activeSrc = typeof activeRaw === 'string' ? activeRaw : (activeRaw?.dataUrl || activeRaw?.src || '');
              const previewCnv = createAnnotatedFrameCanvas(activeSrc, drawings, activeIdx, 820);
              previewCnv.className = 'pr-fp-preview-canvas';
              stage.appendChild(previewCnv);

              // Top-left Frame + Timestamp + Phase badge
              const tsVal = activeRaw?.timestampSec;
              const tsStr = tsVal !== null && tsVal !== undefined && Number.isFinite(Number(tsVal)) ? ` · ${Number(tsVal).toFixed(2)}s` : '';
              const activePhase = phaseByFrame.get(activeIdx) || '';
              const badge = el('div', 'pr-fp-stage-badge', `F${activeIdx + 1}/${frames.length}${tsStr}${activePhase ? ` · ${activePhase}` : ''}`);
              stage.appendChild(badge);

              // Top-right AI Theme Tags + Coach Flags overlay
              const activeFlags = flagsMap.get(activeIdx) || [];
              if (activeFlags.length) {
                const flagsOverlay = el('div', 'pr-fp-stage-flags');
                for (const fl of activeFlags) {
                  const pill = el('span', `flag-pill ${fl.tone}`, fl.source === 'ai' ? `AI · ${fl.label}` : fl.label);
                  if (fl.tooltip) pill.title = fl.tooltip;
                  flagsOverlay.appendChild(pill);
                }
                stage.appendChild(flagsOverlay);
              }
              previewBox.appendChild(stage);

              // Preview Controls Bar
              const ctrlBar = el('div', 'pr-fp-controls');
              const prevBtn = el('button', 'btn', 'Prev');
              prevBtn.type = 'button';
              prevBtn.disabled = activeIdx <= 0;
              prevBtn.addEventListener('click', () => {
                previewFrameIdxByClip.set(c.id, Math.max(0, activeIdx - 1));
                render();
              });

              const nextBtn = el('button', 'btn', 'Next');
              nextBtn.type = 'button';
              nextBtn.disabled = activeIdx >= frames.length - 1;
              nextBtn.addEventListener('click', () => {
                previewFrameIdxByClip.set(c.id, Math.min(frames.length - 1, activeIdx + 1));
                render();
              });

              const jumpTaggedBtn = el('button', 'btn', `Next Tagged (${taggedIndices.length})`);
              jumpTaggedBtn.type = 'button';
              jumpTaggedBtn.disabled = !taggedIndices.length;
              jumpTaggedBtn.title = 'Jump to next frame with an AI theme tag, coach flag, phase, or drawing';
              jumpTaggedBtn.addEventListener('click', () => {
                const nextTag = taggedIndices.find((idx) => idx > activeIdx) ?? taggedIndices[0];
                if (nextTag !== undefined) {
                  previewFrameIdxByClip.set(c.id, nextTag);
                  render();
                }
              });

              const scrub = document.createElement('input');
              scrub.type = 'range';
              scrub.min = '0';
              scrub.max = String(Math.max(0, frames.length - 1));
              scrub.value = String(activeIdx);
              scrub.className = 'pr-scrubber';
              scrub.addEventListener('change', () => {
                previewFrameIdxByClip.set(c.id, Number(scrub.value) || 0);
                render();
              });

              const isCurPinned = pinnedMap.has(activeIdx);
              const pinToggleBtn = el('button', `btn${isCurPinned ? '' : ' btn-primary'}`, isCurPinned ? `Unpin Frame #${activeIdx + 1}` : `Pin Frame #${activeIdx + 1}`);
              pinToggleBtn.type = 'button';
              pinToggleBtn.addEventListener('click', () => {
                if (pinnedMap.has(activeIdx)) {
                  fc.pinnedFrames = fc.pinnedFrames.filter((p) => Number(p.frameIdx) !== activeIdx);
                } else {
                  const defaultCap = activeFlags.map((fl) => fl.label).slice(0, 2).join(' · ');
                  fc.pinnedFrames.push({ frameIdx: activeIdx, caption: defaultCap });
                  fc.pinnedFrames.sort((a, b) => a.frameIdx - b.frameIdx);
                }
                render();
              });

              ctrlBar.append(prevBtn, nextBtn, jumpTaggedBtn, scrub, pinToggleBtn);
              previewBox.appendChild(ctrlBar);
              fpWrap.appendChild(previewBox);

              // Larger Filmstrip Thumbnails
              fpWrap.appendChild(el('div', 'kpi-sub', 'Click any thumbnail to inspect it large above, or double-click to pin/unpin:'));
              const strip = el('div', 'pr-frame-picker-strip');
              for (let i = 0; i < frames.length; i += 1) {
                const rawF = frames[i];
                const fSrc = typeof rawF === 'string' ? rawF : (rawF?.dataUrl || rawF?.src || '');
                const isPinned = pinnedMap.has(i);
                const isActive = i === activeIdx;
                const fFlags = flagsMap.get(i) || [];
                const fPhase = phaseByFrame.get(i) || '';
                const hasMark = drawFrames.has(i) || fFlags.length > 0 || Boolean(fPhase);
                const cell = el('button', `pr-fp-cell${isActive ? ' active-preview' : ''}${isPinned ? ' pinned' : ''}${hasMark ? ' has-mark' : ''}`);
                cell.type = 'button';
                if (fSrc) {
                  const im = document.createElement('img');
                  im.src = fSrc;
                  im.alt = `Frame ${i + 1}`;
                  cell.appendChild(im);
                }
                const metaLine = el('span', 'pr-fp-num', `#${i + 1}${fPhase ? ` · ${fPhase}` : ''}${isPinned ? ' · Pinned' : ''}${drawFrames.has(i) ? ' *' : ''}`);
                cell.appendChild(metaLine);
                if (fFlags.length) {
                  const firstFlag = fFlags[0];
                  const tagChip = el('span', `pr-fp-tag-chip ${firstFlag.tone}`, `${firstFlag.source === 'ai' ? 'AI: ' : ''}${firstFlag.label}`);
                  tagChip.title = fFlags.map((fl) => (fl.source === 'ai' ? `AI · ${fl.label}` : fl.label)).join(' | ');
                  cell.appendChild(tagChip);
                }
                cell.addEventListener('click', () => {
                  previewFrameIdxByClip.set(c.id, i);
                  render();
                });
                cell.addEventListener('dblclick', () => {
                  if (pinnedMap.has(i)) {
                    fc.pinnedFrames = fc.pinnedFrames.filter((p) => Number(p.frameIdx) !== i);
                  } else {
                    const defaultCap = fFlags.map((fl) => fl.label).slice(0, 2).join(' · ');
                    fc.pinnedFrames.push({ frameIdx: i, caption: defaultCap });
                    fc.pinnedFrames.sort((a, b) => a.frameIdx - b.frameIdx);
                  }
                  previewFrameIdxByClip.set(c.id, i);
                  render();
                });
                strip.appendChild(cell);
              }
              fpWrap.appendChild(strip);

              if (fc.pinnedFrames.length) {
                for (const pf of fc.pinnedFrames) {
                  const pfRow = el('div', 'pr-pf-edit-row');
                  pfRow.appendChild(el('span', 'pr-kf-badge', `Frame #${pf.frameIdx + 1}`));
                  const pfIn = el('input', 'ctrl-input');
                  pfIn.type = 'text';
                  pfIn.placeholder = 'Caption for this frame (e.g., Head level at front-foot contact)';
                  pfIn.value = pf.caption || '';
                  pfIn.addEventListener('input', () => { pf.caption = pfIn.value; });
                  const unpinX = el('button', 'btn', 'Remove');
                  unpinX.type = 'button';
                  unpinX.addEventListener('click', () => {
                    fc.pinnedFrames = fc.pinnedFrames.filter((p) => Number(p.frameIdx) !== Number(pf.frameIdx));
                    render();
                  });
                  pfRow.append(pfIn, unpinX);
                  fpWrap.appendChild(pfRow);
                }
              }
            }
            row.appendChild(fpWrap);
          }
        }
        listEl.appendChild(row);
      }
      clipSec.appendChild(listEl);
    }
    wrap.appendChild(clipSec);
    return wrap;
  }

  function render() {
    clearAllTimers();
    container.innerHTML = '';
    const st = currentState;
    if (!st) return;

    const audience = st.audience || getAudienceCapabilities('owner');
    const reports = getReports(st);
    const activeEntry = getSelectedReportEntry(st);

    const shell = el('div', 'pr-shell');

    // Top bar for Reports (hidden when printing; minimal for parents/players)
    if (audience.isCoach || reports.length > 1) {
      const nav = el('div', 'pr-nav pr-no-print');
      const left = el('div', 'pr-nav-left');
      if (reports.length) {
        const sel = el('select', 'ctrl-select');
        sel.setAttribute('aria-label', 'Select player report');
        for (const r of reports) {
          const o = document.createElement('option');
          o.value = r.id;
          o.textContent = `${r.title} (${r.dateKey || ''})`;
          if (activeEntry && r.id === activeEntry.id) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener('change', () => {
          mode = 'view';
          editingDoc = null;
          onSelectReportId?.(sel.value);
        });
        left.appendChild(sel);
      } else {
        left.appendChild(el('span', 'kpi-sub', `No saved reports yet for ${st.selectedPlayer || 'this player'}.`));
      }
      nav.appendChild(left);

      if (audience.isCoach) {
        const right = el('div', 'pr-nav-right');
        const newBtn = el('button', 'btn btn-primary', '+ New Report');
        newBtn.type = 'button';
        newBtn.addEventListener('click', () => {
          editingDoc = createBlankDraft(st);
          mode = 'edit';
          lastShareUrl = '';
          render();
        });
        right.appendChild(newBtn);

        if (activeEntry && mode === 'view') {
          const delBtn = el('button', 'btn btn-danger', 'Delete');
          delBtn.type = 'button';
          delBtn.addEventListener('click', async () => {
            const ok = await confirmDialog({
              title: 'Delete Player Report?',
              message: `Delete "${activeEntry.title}"? Existing share links to this report will no longer find it.`,
              confirmLabel: 'Delete',
              danger: true
            });
            if (!ok) return;
            try {
              await deletePlayerReport(activeEntry.id);
              onReportsChanged?.(activeEntry, 'delete');
              onToast?.('Player report deleted.');
            } catch (err) {
              onToast?.(`Failed to delete report: ${err?.message || err}`);
            }
          });
          right.appendChild(delBtn);
        }
        nav.appendChild(right);
      }
      shell.appendChild(nav);
    }

    const shareBox = renderShareRevealBox();
    if (shareBox) shell.appendChild(shareBox);

    if (mode === 'edit' && audience.isCoach) {
      shell.appendChild(renderBuilder(st));
    } else if (activeEntry) {
      shell.appendChild(renderReportReader(st, activeEntry));
    } else {
      const empty = el('div', 'pr-empty');
      empty.appendChild(el('h2', '', `Player Reports for ${st.selectedPlayer || 'Player'}`));
      empty.appendChild(el(
        'p',
        'kpi-sub',
        audience.isCoach
          ? 'Create a curated video + frame + stats report and send a private shareable link straight to the player and their parents.'
          : 'No report has been published yet.'
      ));
      if (audience.isCoach) {
        const startBtn = el('button', 'btn btn-primary', 'Create First Report');
        startBtn.type = 'button';
        startBtn.addEventListener('click', () => {
          editingDoc = createBlankDraft(st);
          mode = 'edit';
          render();
        });
        empty.appendChild(startBtn);
      }
      shell.appendChild(empty);
    }

    container.appendChild(shell);
  }

  return {
    update(st) {
      const playerChanged = st?.selectedPlayer !== lastPlayer;
      currentState = st;
      if (playerChanged) {
        lastPlayer = st?.selectedPlayer || '';
        mode = 'view';
        editingDoc = null;
        lastShareUrl = '';
        lastShareLabel = '';
        expandedFramePickerClipId = '';
      }
      render();
    }
  };
}
