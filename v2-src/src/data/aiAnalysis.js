import { getLocalItem, getLocalJson, setLocalItem } from '../config.js';
import { getGeminiConfig } from './playerMessage.js';
import { TTP_PHASE_GUIDES, TTP_VENUE_LABELS, TTP_LEVEL_LABELS, TTP_LEVEL_STAGE_RULES, buildPhilosophyPromptSummary } from './teamDrillLibrary.js';
import { COACHING_PHILOSOPHY_STORAGE_KEY } from './coachingData.js';

export function loadSavedPhilosophyDirective() {
  try {
    const raw = localStorage.getItem(COACHING_PHILOSOPHY_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return '';
    return buildPhilosophyPromptSummary(parsed);
  } catch {
    return '';
  }
}

export const GEMINI_BATCH_JOBS_KEY = 'cpa_gemini_batch_jobs';

export function getBatchConcurrency() {
  try {
    const v2 = getLocalItem('batch_concurrency', '');
    if (v2) return Math.min(5, Math.max(1, parseInt(v2, 10) || 3));
    const v1 = localStorage.getItem('cpa_batch_concurrency');
    if (v1) return Math.min(5, Math.max(1, parseInt(v1, 10) || 3));
  } catch {}
  return 3;
}

export function getThinkingLevel() {
  try {
    const v2 = getLocalItem('thinking_level', '');
    if (v2) return String(v2).trim().toLowerCase();
    const v1 = localStorage.getItem('cpa_thinking_level');
    if (v1) return String(v1).trim().toLowerCase();
  } catch {}
  return 'medium';
}

export function saveGeminiConfig({ apiKey, model, batchConcurrency, thinkingLevel } = {}) {
  if (apiKey !== undefined) {
    setLocalItem('gemini_api_key', String(apiKey || '').trim());
  }
  if (model !== undefined) {
    const cleanModel = String(model || '').trim() || 'gemini-2.5-flash';
    setLocalItem('gemini_model', cleanModel);
  }
  if (batchConcurrency !== undefined) {
    const clamped = Math.min(5, Math.max(1, parseInt(batchConcurrency, 10) || 3));
    setLocalItem('batch_concurrency', String(clamped));
  }
  if (thinkingLevel !== undefined) {
    const cleanLvl = String(thinkingLevel || 'medium').trim().toLowerCase() || 'medium';
    setLocalItem('thinking_level', cleanLvl);
  }
}

export function buildGenerationConfig(baseConfig = {}, modelName = '', thinkingOverride = '') {
  const cfg = { ...baseConfig };
  const lvl = String(thinkingOverride || getThinkingLevel() || 'medium').trim().toLowerCase();
  if (!lvl || lvl === 'default') return cfg;
  const m = String(modelName || getGeminiConfig().model || '').toLowerCase();
  if (/gemini-[34]/.test(m)) {
    if (['minimal', 'low', 'medium', 'high'].includes(lvl)) {
      cfg.thinkingConfig = { thinkingLevel: lvl };
    }
  } else if (/gemini-2\.5/.test(m)) {
    const isPro = /pro/.test(m);
    const budgetMap = { minimal: isPro ? 512 : 0, low: 1024, medium: 4096, high: 16384 };
    if (budgetMap[lvl] !== undefined) {
      cfg.thinkingConfig = { thinkingBudget: budgetMap[lvl] };
    }
  }
  return cfg;
}

export function hasGeminiApiKey() {
  return Boolean(getGeminiConfig().apiKey);
}

function parseJsonLenient(rawText) {
  const s = String(rawText || '').trim();
  if (!s) throw new Error('Gemini returned an empty response.');
  try {
    return JSON.parse(s);
  } catch {}
  const fenced = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(fenced);
  } catch {}
  const first = fenced.indexOf('{');
  const last = fenced.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return JSON.parse(fenced.slice(first, last + 1));
  }
  throw new Error('Could not parse JSON from Gemini response.');
}

async function downscaleDataUrl(dataUrl, maxW = 560, quality = 0.7) {
  if (!dataUrl || typeof document === 'undefined') return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        if (!iw || iw <= maxW) { resolve(dataUrl); return; }
        const scale = maxW / iw;
        const c = document.createElement('canvas');
        c.width = Math.round(iw * scale);
        c.height = Math.round(ih * scale);
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function selectFramesForAnalysis(frames, report, maxCount = 60) {
  if (!Array.isArray(frames) || !frames.length) return [];
  if (frames.length <= maxCount) {
    return frames.map((f, idx) => ({ f, idx }));
  }
  const keep = new Set([0, frames.length - 1]);
  const flags = Array.isArray(report?._frameFlags) ? report._frameFlags : [];
  for (const fl of flags) {
    const i = Number(fl?.frameIdx);
    if (Number.isFinite(i) && i >= 0 && i < frames.length) keep.add(i);
  }
  const cmts = Array.isArray(report?._comments) ? report._comments : [];
  for (const cm of cmts) {
    const i = Number(cm?.frameIdx);
    if (Number.isFinite(i) && i >= 0 && i < frames.length) keep.add(i);
  }
  const remaining = Math.max(0, maxCount - keep.size);
  if (remaining > 0) {
    const step = (frames.length - 1) / (remaining + 1);
    for (let k = 1; k <= remaining; k++) {
      keep.add(Math.round(k * step));
    }
  }
  const indices = Array.from(keep).sort((a, b) => a - b);
  return indices.slice(0, maxCount).map((idx) => ({ f: frames[idx], idx }));
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled by user', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled by user', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function callGeminiJson({
  parts,
  temperature = 0.3,
  thinkingLevel = '',
  modelOverride = '',
  signal = null,
  onRetry = null
}) {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    const err = new Error('No Gemini API key configured.');
    err.code = 'MISSING_API_KEY';
    throw err;
  }
  const targetModel = String(modelOverride || model || 'gemini-2.5-flash').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: buildGenerationConfig({
      temperature,
      responseMimeType: 'application/json'
    }, targetModel, thinkingLevel)
  });

  const retryDelays = [2000, 4000, 8000];
  for (let att = 0; att <= retryDelays.length; att++) {
    if (signal?.aborted) {
      throw new DOMException('Cancelled by user', 'AbortError');
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal
    });
    if (res.ok) {
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p?.thought)
        .map((p) => p?.text || '')
        .join('')
        .trim();
      return parseJsonLenient(text);
    }
    const retryable = res.status === 429 || res.status === 500 || res.status === 503;
    if (retryable && att < retryDelays.length) {
      onRetry?.(att + 1, retryDelays.length, res.status);
      const jitter = Math.floor(Math.random() * 400);
      await sleepAbortable(retryDelays[att] + jitter, signal);
      continue;
    }
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData?.error?.message || `Gemini HTTP ${res.status}`);
  }
  throw new Error('Gemini request failed after retries.');
}

function formatCoachCorrectionsForPrompt({ discipline = 'batting', handedness = '', playerName = '', workspaceClips = [] } = {}) {
  const byId = new Map();
  const v2List = getLocalJson('corrections', []);
  if (Array.isArray(v2List)) {
    v2List.forEach((x) => { if (x?.sessionId) byId.set(x.sessionId, x); });
  }
  try {
    const v1Raw = localStorage.getItem('cpa_coach_corrections');
    const v1List = v1Raw ? JSON.parse(v1Raw) : [];
    if (Array.isArray(v1List)) {
      v1List.forEach((x) => {
        if (!x?.sessionId) return;
        const prev = byId.get(x.sessionId);
        if (!prev || String(x.savedAt || '') > String(prev.savedAt || '')) {
          byId.set(x.sessionId, x);
        }
      });
    }
  } catch {}
  if (Array.isArray(workspaceClips)) {
    workspaceClips.forEach((c) => {
      const corr = c?.report?._aiCorrection;
      if (!corr) return;
      const id = corr.sessionId || c.id;
      if (!id) return;
      const prev = byId.get(id);
      if (!prev || String(corr.savedAt || '') > String(prev.savedAt || '')) {
        byId.set(id, { ...corr, sessionId: id });
      }
    });
  }

  const disc = String(discipline || 'batting').toLowerCase();
  const pLow = String(playerName || '').trim().toLowerCase();
  const hLow = String(handedness || '').trim().toLowerCase();

  const matches = Array.from(byId.values())
    .filter((c) => String(c.discipline || 'batting').toLowerCase() === disc)
    .filter((c) => c.coachFootwork || c.cameraAngle || c.reason)
    .sort((a, b) => {
      const score = (x) => (String(x.playerName || '').trim().toLowerCase() === pLow ? 2 : 0)
        + (hLow && String(x.handedness || '').trim().toLowerCase() === hLow ? 1 : 0);
      return (score(b) - score(a)) || String(b.savedAt || '').localeCompare(String(a.savedAt || ''));
    })
    .slice(0, 6);

  if (!matches.length) return '';
  const lines = matches.map((m) => {
    const bits = [];
    if (m.aiFootwork && m.coachFootwork && m.aiFootwork !== m.coachFootwork) {
      bits.push(`footwork corrected ${m.aiFootwork} -> ${m.coachFootwork}`);
    } else if (m.coachFootwork) {
      bits.push(`footwork=${m.coachFootwork}`);
    }
    if (m.cameraAngle) bits.push(`angle=${m.cameraAngle}`);
    if (m.reason) bits.push(`reason: ${m.reason}`);
    return `- ${bits.join('; ')}`;
  });
  return `COACH CALIBRATION CORRECTIONS (learn from past mistakes):\n${lines.join('\n')}`;
}

function collectClipCoachContext(report, frames = []) {
  const chunks = [];
  const comments = Array.isArray(report?._comments) ? report._comments : [];
  if (comments.length) {
    for (const c of comments) {
      const txt = String(c?.text || '').trim();
      if (!txt) continue;
      if (c.frameIdx !== null && c.frameIdx !== undefined && Number.isFinite(Number(c.frameIdx))) {
        const tsPart = c.timestampSec !== null && c.timestampSec !== undefined && Number.isFinite(Number(c.timestampSec))
          ? ` (${Number(c.timestampSec).toFixed(2)}s)`
          : '';
        chunks.push(`[${c.author || 'Coach'} @ F${Number(c.frameIdx) + 1}${tsPart}]: ${txt}`);
      } else {
        chunks.push(`[${c.author || 'Coach'}]: ${txt}`);
      }
    }
  } else {
    const leg = String(report?._meta?.coachNotes || report?._note || '').trim();
    if (leg) chunks.push(leg);
  }

  const flags = Array.isArray(report?._frameFlags) ? report._frameFlags : [];
  const flagLines = flags
    .filter((fl) => fl && String(fl.label || '').trim())
    .map((fl) => {
      const idx = Number(fl.frameIdx);
      const ts = fl.timestampSec ?? frames[idx]?.timestampSec;
      const tsPart = ts !== null && ts !== undefined && Number.isFinite(Number(ts))
        ? ` (${Number(ts).toFixed(2)}s)`
        : '';
      return `F${idx + 1}${tsPart} [${fl.tone || 'issue'}]: ${String(fl.label).trim()}`;
    });

  return {
    notesText: chunks.length ? chunks.join(' | ') : 'None provided',
    flagsText: flagLines.length ? flagLines.join('; ') : 'None'
  };
}

export async function buildSingleClipRequest({
  clip,
  frames,
  profile = null,
  workspaceClips = [],
  thinkingLevel = '',
  onStatus = null
}) {
  if (!clip) throw new Error('No clip selected.');
  if (!Array.isArray(frames) || !frames.length) {
    throw new Error('This clip has no frames available to analyze.');
  }

  const isBatting = clip.role !== 'bowling';
  const activeRole = isBatting ? 'batting' : 'bowling';
  const standardPillars = isBatting
    ? ['Head Stability & Balance', 'Stance & Trigger', 'Footwork & Alignment', 'Bat Path & Contact', 'Weight Transfer & Follow-Through']
    : ['Run-Up & Rhythm', 'Gather & Alignment', 'Front-Leg Brace', 'Release & Seam/Wrist', 'Follow-Through & Injury Load'];

  const handedness = isBatting
    ? (profile?.battingHand || clip.handedness || 'Right-hand')
    : (profile?.bowlingHand || clip.handedness || 'Right-arm');
  const styleVal = isBatting ? '' : (profile?.bowlingStyle || clip.style || '');
  const pitchLength = profile?.pitchLength || '20.12';

  const correctionsBlock = formatCoachCorrectionsForPrompt({
    discipline: activeRole,
    handedness,
    playerName: clip.playerName || profile?.playerName || '',
    workspaceClips
  });
  const footworkRule = isBatting
    ? `\nFOOTWORK CLASSIFICATION RULE: Before committing to "footwork", locate the front foot vs back foot relative to the starting stance/popping crease AND check where the head and weight transfer between ball release and impact. Do NOT guess from follow-through alone, especially on front-on net angles.`
    : '';

  const { notesText, flagsText } = collectClipCoachContext(clip.report, frames);
  const selected = selectFramesForAnalysis(frames, clip.report, 60);
  const philBlock = loadSavedPhilosophyDirective();

  const prompt = `You are an elite international cricket biomechanics coach analyzing a single ${activeRole.toUpperCase()} clip.
${correctionsBlock ? '\n' + correctionsBlock + '\n' : ''}${philBlock ? '\nCoaching Philosophy:\n' + philBlock + '\n' : ''}
Player Context:
- Mode: ${activeRole}
- ${isBatting ? 'Batter' : 'Bowler'} Handedness: ${handedness}
${styleVal ? `- Style / Bowler Angle: ${styleVal}\n` : ''}- Pitch Length: ${pitchLength}m
- Uploaded Clip: ${clip.clipType || clip.sessionTag || '1 clip'} (auto-detect camera angle directly from the frames)
- Coach Clip Notes: ${notesText}
- Coach Frame Flags: ${flagsText}

Be concise, direct, and grounded strictly in what is visible in the frames (mention camera limitations only if they obscure a key body part or ball contact).
STYLE RULE — OBSERVATIONAL ONLY:
- State ONLY what is visibly happening in this clip (positions, timing, movement sequence, contact point, timestamps).
- Do NOT mention match stats, averages, strike rates, season records, or player development goals, and do NOT explain how observations fit with stats.
- Do NOT repeat the same observation across overview, rankedFindings, strengths, weaknesses, and scorecard. Keep every field tight and non-repetitive.
CALIBRATED 1-10 SCORING RUBRIC:
- 1.0–3.5: Major technical leak or injury-risk pattern clearly limiting execution.
- 3.6–5.4: Developing / inconsistent — visible mechanical breakdown under ball speed.
- 5.5–7.2: Solid club standard — functional mechanics with clear room to tighten repeatability.
- 7.3–8.7: Strong premier / representative standard — clean, efficient, repeatable biomechanics.
- 8.8–10.0: Elite / near-textbook execution.

IMPORTANT FOR CROSS-CLIP & CROSS-SESSION SYNTHESIS:
- Use these exact 5 standardized scorecard pillars: ${standardPillars.join(', ')}.
- In "rankedFindings", rank the 3 to 5 MOST IMPORTANT observations from #1 (highest coaching leverage / impact) down to #5. Use short canonical "themeKey" labels (3-6 words) that are SPECIFIC to ${isBatting ? 'batting (e.g. "Head falling off-side at impact", "Late front-foot stride", "Closed bat face on drive")' : 'bowling (e.g. "Head falling away at release", "Front-knee collapse at FFC", "Counter-rotation at back-foot contact")'} so batting and bowling themes never share ambiguous names, and separate root causes from symptoms.
- Keep per-clip "quickCues" concise (1 to 3 short cues only; no long drill setups).${footworkRule}

Return ONLY valid JSON matching this exact schema:
{
  "overview": "1 short factual sentence describing what happened in this clip (no stats or fluff).",
  "overallRating": 7.0,
  "clipType": "${isBatting ? 'e.g. Front-Foot Cover Drive / Back-Foot Punch / Pull Shot / Forward Defense' : 'e.g. Stock Seam Delivery / Outswinger / Off-Break'}",
  "cameraAngle": "front-on | side-on-off | side-on-leg | behind",
  "footworkEvidence": "${isBatting ? '1 short sentence describing front foot vs back foot movement and head/weight transfer from release to impact' : 'n/a'}",
  "footwork": "${isBatting ? 'front-foot | back-foot | neutral' : 'n/a'}",
  "rankedFindings": [
    {
      "rank": 1,
      "category": "weakness | strength | risk",
      "impactScore": 9,
      "pillar": "${standardPillars[0]}",
      "themeKey": "Short ${isBatting ? 'batting-specific' : 'bowling-specific'} canonical theme label (3-6 words)",
      "timestamp": "e.g. 1.42s (exact timestamp of the key moment visible in frames)",
      "summary": "1 concise observational sentence citing exact timestamp (no stats or filler)",
      "rootCause": "Brief root-cause driver (or 'Anchor strength' if positive)",
      "coachCheck": "1-sentence net test to distinguish root causes (null for strengths)"
    }
  ],
  "scorecard": [
    { "metric": "One of the 5 standardized pillar names above (5 items total)", "score": 7.0, "note": "Short observation (max 10 words)" }
  ],
  "strengths": [
    { "title": "Strength title", "detail": "1 concise observational sentence" }
  ],
  "weaknesses": [
    { "title": "Weakness/leak title", "detail": "1 concise observational sentence" }
  ],
  "phases": [
    { "phase": "Phase name (e.g. Stance & Trigger / Run-up & Gather)", "timestamp": "e.g. 0.4s - 0.9s", "observation": "1 short factual sentence" }
  ],
  "quickCues": [
    {
      "title": "Priority technical adjustment headline",
      "priority": "High | Medium",
      "why": "Short factual reason (max 12 words)",
      "cue": "Short 3-6 word coaching cue"
    }
  ],
  "synthesisNotes": "HIDDEN FOR SESSION SUMMARY ONLY (not shown on single-clip screen): 2-3 compact factual observations omitted above — e.g. estimated ball line/length, timing sequence (trigger -> plant -> contact), subtle body/bat angles, contact point vs eyes/pad, or camera occlusion caveats. Strictly observational, no stats or prose filler."
}`;

  onStatus?.(`Preparing ${selected.length} frames...`);
  const parts = [{ text: prompt }];
  for (const { f, idx } of selected) {
    const rawUrl = f?.dataUrl || '';
    if (!rawUrl || !rawUrl.includes(',')) continue;
    const mimeMatch = rawUrl.match(/^data:([^;]+);base64,/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const b64 = rawUrl.split(',')[1];
    const tsStr = f.timestampSec !== null && f.timestampSec !== undefined && Number.isFinite(Number(f.timestampSec))
      ? `${Number(f.timestampSec).toFixed(2)}s`
      : '';
    parts.push({ text: `Frame ${idx + 1}${tsStr ? ` at ${tsStr}` : ''}:` });
    parts.push({ inlineData: { mimeType, data: b64 } });
  }

  // Downscale if payload exceeds ~4.5 MB (matching v1 tiered JPEG downscaling)
  const reqBytes = JSON.stringify(parts).length;
  if (reqBytes > 4.5 * 1024 * 1024) {
    const targetW = reqBytes > 10 * 1024 * 1024 ? 480 : 560;
    const targetQ = reqBytes > 10 * 1024 * 1024 ? 0.65 : 0.72;
    onStatus?.('Optimizing frame size...');
    for (const p of parts) {
      if (p.inlineData && p.inlineData.data) {
        const smaller = await downscaleDataUrl(`data:${p.inlineData.mimeType};base64,${p.inlineData.data}`, targetW, targetQ);
        const b64 = smaller.split(',')[1];
        if (b64) {
          p.inlineData.mimeType = 'image/jpeg';
          p.inlineData.data = b64;
        }
      }
    }
  }

  const { model } = getGeminiConfig();
  return {
    activeRole,
    model,
    parts,
    requestBody: {
      contents: [{ role: 'user', parts }],
      generationConfig: buildGenerationConfig({
        temperature: 0.35,
        responseMimeType: 'application/json'
      }, model, thinkingLevel)
    }
  };
}

export async function analyzeSingleClip({
  clip,
  frames,
  profile = null,
  workspaceClips = [],
  thinkingLevel = '',
  onStatus = null
}) {
  const { activeRole, model, parts } = await buildSingleClipRequest({
    clip,
    frames,
    profile,
    workspaceClips,
    thinkingLevel,
    onStatus
  });

  onStatus?.('Analyzing...');
  const parsed = await callGeminiJson({
    parts,
    temperature: 0.35,
    thinkingLevel,
    onRetry: (att, max, status) => onStatus?.(`Rate limit (${status}) — retry ${att}/${max}...`)
  });

  const ratingNum = Number(parsed?.overallRating);
  return {
    ...parsed,
    overallRating: Number.isFinite(ratingNum) ? ratingNum : null,
    _meta: {
      timestamp: new Date().toISOString(),
      model,
      role: activeRole
    }
  };
}

export async function generateSessionSummary({
  playerName,
  dateKey,
  sessionRec = null,
  clips = [],
  profile = null,
  activeDrills = [],
  onStatus = null
}) {
  const cleanName = String(playerName || '').trim();
  const cleanDate = String(dateKey || '').trim();
  const meta = sessionRec?.sessionMeta || {};

  const clipsInSession = (Array.isArray(clips) ? clips : [])
    .filter((c) => c.dateKey === cleanDate)
    .sort((a, b) => String(a.savedAt || '').localeCompare(String(b.savedAt || '')));

  if (!clipsInSession.length && !meta.plan && !meta.outcomes && !(Array.isArray(meta.comments) && meta.comments.length)) {
    throw new Error('Add at least one clip or session note before generating a summary.');
  }

  const battingClips = clipsInSession.filter((c) => (c.role || 'batting') === 'batting');
  const bowlingClips = clipsInSession.filter((c) => c.role === 'bowling');
  const analyzedCount = clipsInSession.filter((c) => c.hasAnalysis && c.report && !c.report._framesOnly).length;

  const fmtListItem = (x) => (typeof x === 'string' ? x : `${x?.title || ''}${x?.detail ? `: ${x.detail}` : ''}`);
  const formatClipBlock = (list) => list.map((c, idx) => {
    const rep = c.report || {};
    const { notesText, flagsText } = collectClipCoachContext(rep);
    const scores = Array.isArray(rep.scorecard) ? rep.scorecard.map((sc) => `${sc.metric}: ${sc.score}/10`).join(', ') : '';
    const ranked = Array.isArray(rep.rankedFindings) && rep.rankedFindings.length
      ? rep.rankedFindings.map((rf) => `    #${rf.rank} [${rf.category || 'finding'} | Impact ${rf.impactScore ?? '?'}/10 | ${rf.pillar || ''}${rf.timestamp ? ` | @ ${rf.timestamp}` : ''}] ${rf.themeKey || ''}: ${rf.summary || ''}${rf.rootCause ? ` (Root: ${rf.rootCause})` : ''}`).join('\n')
      : '';
    const phaseTimes = Array.isArray(rep.phases) && rep.phases.length
      ? rep.phases.map((ph) => `${ph.phase} (${ph.timestamp || ''})`).join('; ')
      : '';
    return [
      `CLIP ${idx + 1}: "${c.clipType || c.sessionTag || c.dateKey}" (${c.role || 'batting'}${c.rating !== null ? ` · Rating ${c.rating.toFixed(1)}/10` : ''})`,
      notesText !== 'None provided' ? `  Clip Notes: ${notesText}` : '',
      flagsText !== 'None' ? `  Coach Frame Flags: ${flagsText}` : '',
      c.hasAnalysis && rep.overview ? `  AI Overview: ${rep.overview}` : '  (Not yet individually analyzed by AI)',
      scores ? `  Pillar Scores: ${scores}` : '',
      phaseTimes ? `  Key Phase Timestamps: ${phaseTimes}` : '',
      ranked ? `  Ranked Key Findings:\n${ranked}` : '',
      Array.isArray(rep.strengths) && rep.strengths.length ? `  Strengths: ${rep.strengths.slice(0, 3).map(fmtListItem).join('; ')}` : '',
      Array.isArray(rep.weaknesses) && rep.weaknesses.length ? `  Weaknesses: ${rep.weaknesses.slice(0, 3).map(fmtListItem).join('; ')}` : '',
      (rep.cameraAngle || (rep.footwork && rep.footwork !== 'n/a')) ? `  Angle/Footwork: ${[rep.cameraAngle, rep.footwork && rep.footwork !== 'n/a' ? rep.footwork : ''].filter(Boolean).join(' · ')}${rep.footworkEvidence ? ` (${rep.footworkEvidence})` : ''}` : '',
      rep.synthesisNotes ? `  Detailed Synthesis Notes: ${rep.synthesisNotes}` : ''
    ].filter(Boolean).join('\n');
  }).join('\n\n');

  const sessionNoteLines = Array.isArray(meta.comments)
    ? meta.comments.filter((cm) => cm && String(cm.text || '').trim()).map((cm) => `${cm.author || 'Coach'}: ${String(cm.text).trim()}`)
    : [];
  const overallNotes = sessionNoteLines.length ? sessionNoteLines.join(' | ') : 'None provided';
  const activeDrillNames = (Array.isArray(activeDrills) ? activeDrills : [])
    .filter((d) => !d?.mastered)
    .map((d) => d?.name || d?.drill)
    .filter(Boolean);

  const disciplineSchemaHint = `{
    "sessionRating": 7.4,
    "consistencyScore": 7.0,
    "summary": "2-sentence summary specifically for this discipline.",
    "rankedThemes": [
      {
        "rank": 1,
        "theme": "Canonical recurring theme name",
        "pillar": "Standardized biomechanical pillar",
        "category": "weakness | strength | risk",
        "frequency": "e.g. 3 of 4 clips",
        "impactScore": 9,
        "rootCause": "Core mechanical driver (or 'Anchor strength')",
        "evidence": "Specific evidence citing Clip #s and exact timestamps",
        "examples": [
          { "clipIndex": 1, "clipLabel": "Short clip tag/name", "timestamp": "1.42s", "note": "What is visible at this exact moment" }
        ]
      }
    ],
    "topWins": ["win 1", "win 2"],
    "nextPriorities": ["priority 1 for next session", "priority 2"],
    "themeDrills": [
      {
        "name": "Specific Coaching Drill Name",
        "targetTheme": "Exact theme from rankedThemes that this drill fixes",
        "priority": "High | Medium",
        "why": "1-sentence biomechanical reason this drill works",
        "steps": ["Setup & posture", "Execution cue & feedback", "Progression"],
        "volume": "e.g. 3 sets × 12 balls",
        "cue": "Short 3-6 word external coaching cue",
        "whenToAdjust": "1-sentence note on how to adapt/regress"
      }
    ]
  }`;

  const philBlock = loadSavedPhilosophyDirective();
  const promptText = `You are an elite international cricket head coach synthesizing ALL individual clip analyses from a single coaching session into a high-signal, discipline-separated Session Debrief & Drill Plan.
${philBlock ? '\nCoaching Philosophy:\n' + philBlock + '\n' : ''}Player: ${cleanName}
Profile Context: Level=${profile?.level || 'N/A'}, Batting=${profile?.battingHand || 'N/A'}, Bowling=${profile?.bowlingHand || 'N/A'} (${profile?.bowlingStyle || 'N/A'})
Session Date: ${cleanDate}
Session Title: ${meta.title || 'Training Session'}
Session Plan: ${meta.plan || 'None specified'}
Coach Outcomes / Takeaways: ${meta.outcomes || 'None specified'}
Session Notes: ${overallNotes}
Current Active Training Plan Drills: ${activeDrillNames.join(', ') || 'None'}

=== BATTING CLIPS IN THIS SESSION (${battingClips.length}) ===
${battingClips.length ? formatClipBlock(battingClips) : 'None in this session.'}

=== BOWLING CLIPS IN THIS SESSION (${bowlingClips.length}) ===
${bowlingClips.length ? formatClipBlock(bowlingClips) : 'None in this session.'}

SYNTHESIS RULES:
1. Keep BATTING and BOWLING completely separate — NEVER mix batting themes with bowling themes. Set "batting" to null if there are 0 batting clips; set "bowling" to null if there are 0 bowling clips.
2. For each active discipline, rank the top 3-5 recurring themes in "rankedThemes" from #1 (highest coaching leverage / impact) down. Pull exact clipIndex (1..N) and timestamp into "examples".
3. In "themeDrills" for each active discipline, provide 2 to 4 clear, constraints-led drills mapped directly via "targetTheme" to the top weaknesses/risks.
4. Explicitly incorporate and respond to the Session Notes, Clip Notes, and Coach Frame Flags if provided.
5. CONCISE, OBSERVATIONAL ONLY: Do NOT recite the player's match stats, averages, profile goals, or repeat points across fields. Keep every sentence short and grounded strictly in the session observations.

Return STRICT JSON matching this exact schema:
{
  "verdict": "1-2 concise observational sentences summarizing the session (no stats recap or fluff)",
  "focusAlignment": "1-2 sentences evaluating how well the session achieved its planned focus areas",
  "coachNotesResponse": "Direct 1-2 sentence response addressing Session Notes, Clip Notes, and Frame Flags (or empty string if none were provided)",
  "batting": ${battingClips.length > 0 ? disciplineSchemaHint : 'null'},
  "bowling": ${bowlingClips.length > 0 ? disciplineSchemaHint : 'null'},
  "playerMessage": "Encouraging 4-5 line WhatsApp recap addressed directly to the player — focus on what went well and the 1-2 biggest things to work on. Never mention clips, frames, timestamps, or AI."
}`;

  onStatus?.('Summarizing...');
  const parsed = await callGeminiJson({
    parts: [{ text: promptText }],
    temperature: 0.3,
    onRetry: (att, max) => onStatus?.(`Retry ${att}/${max}...`)
  });

  const nowGen = new Date();
  return {
    ...parsed,
    generatedIso: nowGen.toISOString(),
    generatedAt: nowGen.toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
    clipsAnalyzedCount: analyzedCount,
    clipRefs: {
      batting: battingClips.map((c, i) => ({ index: i + 1, id: c.id, label: c.clipType || c.sessionTag || c.dateKey || `Clip ${i + 1}` })),
      bowling: bowlingClips.map((c, i) => ({ index: i + 1, id: c.id, label: c.clipType || c.sessionTag || c.dateKey || `Clip ${i + 1}` }))
    }
  };
}

// --- GEMINI BATCH API (50% OFF ASYNC) — SHARED WITH V1 STORAGE KEY ---
export function loadSavedBatchJobs() {
  try {
    const arr = JSON.parse(localStorage.getItem(GEMINI_BATCH_JOBS_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveBatchJobs(jobs) {
  try {
    localStorage.setItem(GEMINI_BATCH_JOBS_KEY, JSON.stringify((jobs || []).slice(0, 30)));
  } catch {}
}

export function upsertBatchJobRecord(rec) {
  const jobs = loadSavedBatchJobs();
  const idx = jobs.findIndex((j) => j.id === rec.id || (rec.jobName && j.jobName === rec.jobName));
  if (idx >= 0) jobs[idx] = { ...jobs[idx], ...rec };
  else jobs.unshift(rec);
  saveBatchJobs(jobs);
  return jobs;
}

export function removeBatchJobRecord(jobId) {
  const jobs = loadSavedBatchJobs().filter((j) => j.id !== jobId);
  saveBatchJobs(jobs);
  return jobs;
}

export function clearFinishedBatchJobs() {
  const jobs = loadSavedBatchJobs().filter((j) => {
    const done = Boolean(j.importedAt)
      || j.state === 'JOB_STATE_FAILED'
      || j.state === 'JOB_STATE_CANCELLED'
      || j.state === 'JOB_STATE_EXPIRED';
    return !done;
  });
  saveBatchJobs(jobs);
  return jobs;
}

export function countPendingBatchJobs() {
  return loadSavedBatchJobs().filter((j) => {
    return !j.importedAt
      && j.state !== 'JOB_STATE_FAILED'
      && j.state !== 'JOB_STATE_CANCELLED'
      && j.state !== 'JOB_STATE_EXPIRED';
  }).length;
}

export async function submitGeminiBatchJob({
  clips = [],
  fetchFrames,
  profile = null,
  workspaceClips = [],
  playerName = '',
  dateKey = '',
  autoSummarize = false,
  thinkingLevel = '',
  onProgress = null
}) {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    const err = new Error('No Gemini API key configured.');
    err.code = 'MISSING_API_KEY';
    throw err;
  }
  const list = (Array.isArray(clips) ? clips : []).filter(Boolean);
  if (!list.length) throw new Error('No clips selected for batch submission.');

  const effectiveThinking = String(thinkingLevel || getThinkingLevel() || 'medium').trim().toLowerCase();
  const jsonlLines = [];
  const inlineRequests = [];
  const clipIds = [];

  for (let i = 0; i < list.length; i++) {
    const clip = list[i];
    onProgress?.({
      title: `Packaging Batch API payload (${i + 1}/${list.length})...`,
      subtitle: `${clip.clipType || clip.sessionTag || clip.id} · ${model} · ${effectiveThinking} thinking · 50% off`,
      pct: Math.round(((i + 1) / (list.length + 1)) * 80)
    });
    const frames = await fetchFrames(clip.id);
    if (!Array.isArray(frames) || !frames.length) continue;
    const { requestBody } = await buildSingleClipRequest({
      clip,
      frames,
      profile,
      workspaceClips,
      thinkingLevel: effectiveThinking
    });
    jsonlLines.push(JSON.stringify({ key: clip.id, request: requestBody }));
    if (list.length <= 12) {
      inlineRequests.push({ request: requestBody, metadata: { key: clip.id } });
    }
    clipIds.push(clip.id);
  }

  if (!jsonlLines.length) {
    throw new Error('No clips with readable frames could be packaged for the batch.');
  }

  const jsonlBlob = new Blob([jsonlLines.join('\n')], { type: 'application/jsonl' });
  const sizeMb = (jsonlBlob.size / (1024 * 1024)).toFixed(1);
  const displayName = `Cricket Batch — ${playerName || 'Player'} ${dateKey && dateKey !== 'all' ? dateKey : ''} (${clipIds.length} clips)`.trim();

  onProgress?.({
    title: `Uploading ${sizeMb} MB batch file to Gemini...`,
    subtitle: `${clipIds.length} clips packaged for ${model} at 50% off`,
    pct: 85
  });

  let batchInputConfig = null;
  const startRes = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(jsonlBlob.size),
      'X-Goog-Upload-Header-Content-Type': 'application/jsonl',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: displayName } })
  });

  const uploadUrl = startRes.ok ? startRes.headers.get('x-goog-upload-url') : null;
  if (uploadUrl) {
    const upRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
        'Content-Type': 'application/jsonl'
      },
      body: jsonlBlob
    });
    if (!upRes.ok) {
      const errJson = await upRes.json().catch(() => ({}));
      throw new Error(errJson?.error?.message || `Gemini File Upload failed (${upRes.status})`);
    }
    const upData = await upRes.json();
    const uploadedFileName = upData?.file?.name || upData?.name || '';
    if (!uploadedFileName) throw new Error('Gemini File Upload succeeded but returned no file name.');
    batchInputConfig = { file_name: uploadedFileName };
  } else if (inlineRequests.length === clipIds.length && jsonlBlob.size < 18 * 1024 * 1024) {
    batchInputConfig = { requests: { requests: inlineRequests } };
  } else {
    const errTxt = await startRes.text().catch(() => '');
    throw new Error(`Could not initiate Gemini Files API upload (${startRes.status}): ${errTxt.slice(0, 180) || 'x-goog-upload-url unavailable'}`);
  }

  onProgress?.({
    title: `Submitting Gemini Batch Job (${clipIds.length} clips)...`,
    subtitle: `${model} · ${effectiveThinking} thinking · 50% Batch discount`,
    pct: 95
  });

  const batchRes = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchGenerateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        batch: {
          display_name: displayName,
          input_config: batchInputConfig
        }
      })
    }
  );
  if (!batchRes.ok) {
    const errJson = await batchRes.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Gemini Batch API submission failed (${batchRes.status})`);
  }
  const batchData = await batchRes.json();
  const jobName = batchData?.name || '';
  if (!jobName) throw new Error('Gemini Batch API returned no job name.');

  const clipDates = Array.from(
    new Set(list.map((c) => c?.dateKey).filter((d) => d && d !== 'unknown'))
  );
  const effectiveDateKey = dateKey && dateKey !== 'all'
    ? dateKey
    : (clipDates.length === 1 ? clipDates[0] : '');

  const jobRecord = {
    id: `bjob_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    jobName,
    displayName,
    model,
    thinkingLevel: effectiveThinking,
    playerName: playerName || '',
    dateKey: effectiveDateKey || dateKey || '',
    clipIds,
    clipCount: clipIds.length,
    autoSummarizePlayer: autoSummarize ? (playerName || '') : '',
    autoSummarizeDate: autoSummarize ? effectiveDateKey : '',
    state: batchData?.metadata?.state || batchData?.state || 'JOB_STATE_PENDING',
    statsText: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    importedAt: null,
    errorMessage: ''
  };
  upsertBatchJobRecord(jobRecord);
  return jobRecord;
}

export async function checkAndImportGeminiBatchJob({
  jobId,
  fetchClipMeta,
  saveReport,
  onProgress = null
}) {
  const job = loadSavedBatchJobs().find((j) => j.id === jobId);
  if (!job) throw new Error('Batch job record not found.');
  const { apiKey } = getGeminiConfig();
  if (!apiKey) {
    const err = new Error('No Gemini API key configured.');
    err.code = 'MISSING_API_KEY';
    throw err;
  }

  onProgress?.({
    title: `Checking Batch Job (${job.playerName || 'Clips'})...`,
    subtitle: job.displayName || job.jobName,
    pct: null
  });

  const statusRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/${job.jobName}?key=${encodeURIComponent(apiKey)}`);
  if (!statusRes.ok) {
    const errJson = await statusRes.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Failed to check batch status (${statusRes.status})`);
  }
  const data = await statusRes.json();
  const jobState = data?.metadata?.state || data?.state || (data?.done ? (data?.error ? 'JOB_STATE_FAILED' : 'JOB_STATE_SUCCEEDED') : 'JOB_STATE_RUNNING');
  const bs = data?.metadata?.batchStats || data?.batchStats || null;
  let statsText = '';
  if (bs) {
    const doneCnt = Number(bs.succeededRequestCount || 0) + Number(bs.failedRequestCount || 0);
    const totCnt = Number(bs.requestCount || job.clipCount || 0);
    if (totCnt > 0) statsText = `${doneCnt}/${totCnt} processed`;
  }

  if (jobState === 'JOB_STATE_FAILED' || jobState === 'JOB_STATE_CANCELLED' || jobState === 'JOB_STATE_EXPIRED' || data?.error) {
    const errMsg = data?.error?.message || `Batch ended with state: ${jobState}`;
    const updated = { ...job, state: jobState, statsText, errorMessage: errMsg, updatedAt: new Date().toISOString() };
    upsertBatchJobRecord(updated);
    return { status: 'failed', errorMessage: errMsg, job: updated };
  }

  if (jobState !== 'JOB_STATE_SUCCEEDED' && !data?.done) {
    const updated = { ...job, state: jobState, statsText, updatedAt: new Date().toISOString() };
    upsertBatchJobRecord(updated);
    return { status: 'pending', job: updated };
  }

  // Succeeded — download and import results
  onProgress?.({
    title: `Importing Batch results (${job.clipCount} clips)...`,
    subtitle: job.displayName || job.jobName,
    pct: 20
  });

  const entries = [];
  const responsesFile = data?.response?.responsesFile || data?.metadata?.output?.responsesFile || data?.dest?.fileName || data?.dest?.file_name || '';
  const inlinedList = data?.response?.inlinedResponses?.inlinedResponses || data?.dest?.inlinedResponses?.inlinedResponses || null;

  if (responsesFile) {
    const dlRes = await fetch(`https://generativelanguage.googleapis.com/download/v1beta/${responsesFile}:download?alt=media&key=${encodeURIComponent(apiKey)}`);
    if (!dlRes.ok) throw new Error(`Failed to download batch results file (${dlRes.status})`);
    const text = await dlRes.text();
    text.split('\n').forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try { entries.push(JSON.parse(trimmed)); } catch {}
    });
  } else if (Array.isArray(inlinedList)) {
    inlinedList.forEach((item, idx) => {
      entries.push({
        key: item?.metadata?.key || job.clipIds?.[idx] || '',
        response: item?.response,
        error: item?.error
      });
    });
  } else {
    throw new Error('Batch job succeeded but no output file or inline responses were found.');
  }

  let okCount = 0;
  let failCount = 0;
  const errors = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const clipId = entry?.key || entry?.metadata?.key || job.clipIds?.[i] || '';
    onProgress?.({
      title: `Importing Batch results (${i + 1}/${entries.length})...`,
      subtitle: `${okCount} imported${failCount ? ` · ${failCount} failed` : ''}`,
      pct: Math.round(((i + 1) / Math.max(1, entries.length)) * 100)
    });

    if (!clipId || entry?.error || !entry?.response) {
      failCount += 1;
      errors.push({ label: clipId || `Item ${i + 1}`, message: entry?.error?.message || 'Empty response' });
      continue;
    }
    try {
      const candParts = entry.response?.candidates?.[0]?.content?.parts || [];
      const rawText = candParts
        .filter((p) => !p?.thought && typeof p?.text === 'string')
        .map((p) => p.text)
        .join('');
      const parsed = parseJsonLenient(rawText);
      const row = await fetchClipMeta(clipId);
      const role = String(row?.discipline || 'batting').toLowerCase().includes('bowl') ? 'bowling' : 'batting';
      const ratingNum = Number(parsed?.overallRating);
      const normalized = {
        ...parsed,
        overallRating: Number.isFinite(ratingNum) ? ratingNum : null,
        _meta: {
          timestamp: new Date().toISOString(),
          model: job.model || getGeminiConfig().model,
          role,
          batchDiscount: true
        }
      };
      await saveReport(clipId, row?.report || {}, normalized);
      okCount += 1;
    } catch (err) {
      failCount += 1;
      errors.push({ label: clipId, message: err.message || 'Import error' });
    }
  }

  const updated = {
    ...job,
    state: 'JOB_STATE_SUCCEEDED',
    statsText: `${okCount} imported${failCount ? `, ${failCount} failed` : ''}`,
    errorMessage: errors.length ? `${failCount} clip(s) failed to import` : '',
    importedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  upsertBatchJobRecord(updated);
  return { status: 'imported', okCount, failCount, errors, job: updated };
}

export async function generateAiTeamSessionDraft({
  teamName = 'Squad',
  players = [],
  phase = 'in_season',
  venue = 'nets',
  level = 'youth',
  targetMin = 90,
  coachesCount = 1,
  memo = '',
  previousReview = '',
  teamScratchpad = '',
  teamStatsContext = '',
  philosophy = null
} = {}) {
  const phaseGuide = TTP_PHASE_GUIDES[phase] || TTP_PHASE_GUIDES.in_season;
  const venueLabel = TTP_VENUE_LABELS[venue] || venue;
  const levelLabel = TTP_LEVEL_LABELS[level] || level;
  const stageRules = TTP_LEVEL_STAGE_RULES[level] || TTP_LEVEL_STAGE_RULES.youth;
  const philSummary = philosophy
    ? buildPhilosophyPromptSummary(philosophy)
    : loadSavedPhilosophyDirective();
  const rosterTxt = Array.isArray(players) && players.length
    ? `${players.length} players (${players.slice(0, 18).join(', ')})`
    : 'Squad size not specified (assume 10–14 players)';
  const safeTarget = Math.max(30, Math.min(240, Number(targetMin) || 90));
  const safeCoaches = Math.max(1, Math.min(4, Math.round(Number(coachesCount) || 1)));
  const coachGuide = safeCoaches === 1
    ? '1 Coach available: keep all modules sequential on track "all" (single sightline, zero unsupervised stations).'
    : `${safeCoaches} Coaches available: open with a Whole Squad warm-up (track "all", startMin 0), then split into ${safeCoaches} CONCURRENT parallel tracks ("coach_1", "coach_2"${safeCoaches >= 3 ? ', "coach_3"' : ''}${safeCoaches >= 4 ? ', "coach_4"' : ''}) sharing the SAME startMin so pods rotate halfway (e.g. pod "Pod A -> B" on coach_1 and "Pod B -> A" on coach_2), and finish together on track "all" for Match Sim / Cool-Down & Debrief.`;

  const prompt = `You are an elite Cricket Australia / ECB Level 3 head coach designing a practical, timed team training session timeline.

Team: ${teamName}
Squad: ${rosterTxt}
Season Phase: ${phaseGuide.label}
Recommended Mix: ${phaseGuide.mix}
Phase Guidance: ${phaseGuide.guidance}
Venue Available: ${venueLabel}
Level: ${levelLabel}
Coaches Available: ${safeCoaches}
Multi-Coach Structure: ${coachGuide}
Stage & Safety Guidelines: ${stageRules}
Total Target Duration: ${safeTarget} minutes
${philSummary ? `\nCoaching Philosophy:\n${philSummary}\n` : ''}${teamScratchpad ? `\nTeam Training Plan Notes & Ongoing Scratchpad:\n${teamScratchpad}\n` : ''}${teamStatsContext ? `\nTeam Match Results & Season Stats Context:\n${teamStatsContext}\n` : ''}${previousReview ? `\nPrevious Session Review Notes:\n${previousReview}\n` : ''}${memo ? `\nCoach Focus / Voice Memo / Priorities:\n${memo}\n` : ''}
RULES:
1. Build 4 to 9 time-boxed training modules whose timeline runs from startMin 0 to ~${safeTarget} minutes (parallel modules on different coach tracks share the SAME startMin and do not double-count total clock time).
2. Every drill MUST realistically work at the specified venue (${venueLabel}) and strictly obey the Stage & Safety Guidelines above for ${levelLabel} (pitch length, ball type, fielding exclusion zones, and junior bowling workload caps).
3. Use ONLY these categories: "batting", "bowling", "fielding", "fitness", "match", "transition", "reflection".
4. GEAR & PAD-UP EFFICIENCY (CRITICAL FOR JUNIORS):
   - Batch all "none" / "bat_gloves" drills FIRST, and group all "full_kit" drills into ONE SINGLE contiguous block (or parallel pod rotation) so there is AT MOST 1 gear change per player.
   - Leave 3 minutes before any "full_kit" block for staggered pad-up (either via a short 3–5m "transition" module OR by instructing the first batters to pad up 3m before the previous drill ends).
   - Finish with a Cool-Down / Reflection huddle where batters strip pads during the debrief.
5. Where Team Notes, Previous Review, or Match/Stats trends highlight specific issues (e.g. frequent bowled/LBW dismissals, high wides/no-balls, or recent match weaknesses), tailor drills and coaching cues directly to address them.
6. Return ONLY valid JSON with this exact shape:
{
  "title": "Short punchy session title (3-6 words)",
  "focusSummary": "1-2 sentence session theme explaining why this plan fits tonight",
  "modules": [
    {
      "title": "Drill / Block name",
      "category": "batting | bowling | fielding | fitness | match | transition | reflection",
      "kit": "none | bat_gloves | full_kit",
      "startMin": 0,
      "durationMin": 15,
      "track": "all | coach_1 | coach_2 | coach_3 | coach_4",
      "pod": "All | Pod A | Pod B | Pod C | Pod A -> B | Pod B -> A",
      "players": "e.g. Full squad or Pod A (6 players)",
      "equipment": "Cones, stumps, balls",
      "setup": "Clear 2-3 sentence setup & constraints a coach can run straight from their phone",
      "cues": "2-3 concise external coaching cues separated by ' · '"
    }
  ]
}`;

  const parsed = await callGeminiJson({
    parts: [{ text: prompt }],
    temperature: 0.4
  });

  const validCats = new Set(['batting', 'bowling', 'fielding', 'fitness', 'match', 'transition', 'reflection']);
  const validKits = new Set(['none', 'bat_gloves', 'full_kit']);
  const validTracks = new Set(['all', 'coach_1', 'coach_2', 'coach_3', 'coach_4']);
  let cursor = 0;
  const modules = (Array.isArray(parsed?.modules) ? parsed.modules : []).map((m) => {
    const cat = validCats.has(String(m?.category || '').toLowerCase()) ? String(m.category).toLowerCase() : 'batting';
    const rawKit = String(m?.kit || '').toLowerCase();
    const minDur = cat === 'transition' ? 3 : 5;
    const durationMin = Math.max(minDur, Math.min(90, Math.round(Number(m?.durationMin) || 15)));
    let track = validTracks.has(String(m?.track || '').toLowerCase()) ? String(m.track).toLowerCase() : 'all';
    if (safeCoaches === 1) track = 'all';
    const hasStart = m?.startMin !== undefined && m?.startMin !== null && Number.isFinite(Number(m.startMin));
    const startMin = (safeCoaches > 1 && hasStart) ? Math.max(0, Math.round(Number(m.startMin))) : (hasStart ? Math.max(0, Math.round(Number(m.startMin))) : cursor);
    cursor = Math.max(cursor, startMin + durationMin);
    const pod = String(m?.pod || (track === 'all' ? 'All' : (track === 'coach_1' ? 'Pod A -> B' : 'Pod B -> A'))).trim();
    return {
      id: `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: String(m?.title || 'Training Block').trim(),
      category: cat,
      kit: validKits.has(rawKit) ? rawKit : undefined,
      startMin,
      durationMin,
      track,
      pod,
      players: String(m?.players || 'Full squad').trim(),
      equipment: String(m?.equipment || '').trim(),
      setup: String(m?.setup || '').trim(),
      cues: String(m?.cues || '').trim()
    };
  });

  return {
    title: String(parsed?.title || 'Team Session').trim(),
    focusSummary: String(parsed?.focusSummary || '').trim(),
    venue,
    level,
    targetMin: safeTarget,
    coachesCount: safeCoaches,
    modules
  };
}
