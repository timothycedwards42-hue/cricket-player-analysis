import { getLocalJson, setLocalItem } from '../config.js';
import { getGeminiConfig } from './playerMessage.js';

export function saveGeminiConfig({ apiKey, model } = {}) {
  if (apiKey !== undefined) {
    setLocalItem('gemini_api_key', String(apiKey || '').trim());
  }
  if (model !== undefined) {
    const cleanModel = String(model || '').trim() || 'gemini-2.5-flash';
    setLocalItem('gemini_model', cleanModel);
  }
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

async function callGeminiJson({ parts, temperature = 0.3, onRetry = null }) {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    const err = new Error('No Gemini API key configured.');
    err.code = 'MISSING_API_KEY';
    throw err;
  }
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json'
    }
  });

  const maxRetries = 2;
  for (let att = 0; att <= maxRetries; att++) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body
    });
    if (res.ok) {
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .map((p) => p?.text || '')
        .join('')
        .trim();
      return parseJsonLenient(text);
    }
    const retryable = res.status === 429 || res.status === 500 || res.status === 503;
    if (retryable && att < maxRetries) {
      onRetry?.(att + 1, maxRetries);
      await new Promise((r) => setTimeout(r, (att + 1) * 1500));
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

export async function analyzeSingleClip({
  clip,
  frames,
  profile = null,
  workspaceClips = [],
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

  const prompt = `You are an elite international cricket biomechanics coach analyzing a single ${activeRole.toUpperCase()} clip.
${correctionsBlock ? '\n' + correctionsBlock + '\n' : ''}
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
- In "rankedFindings", rank the 3 to 5 MOST IMPORTANT observations from #1 (highest coaching leverage / impact) down to #5. Use short canonical "themeKey" labels (2-5 words) and separate root causes from symptoms.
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
      "themeKey": "Short canonical 2-5 word theme label",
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

  onStatus?.('Analyzing...');
  const parsed = await callGeminiJson({
    parts,
    temperature: 0.35,
    onRetry: (att, max) => onStatus?.(`Retry ${att}/${max}...`)
  });

  const ratingNum = Number(parsed?.overallRating);
  return {
    ...parsed,
    overallRating: Number.isFinite(ratingNum) ? ratingNum : null,
    _meta: {
      timestamp: new Date().toISOString(),
      model: getGeminiConfig().model,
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

  const promptText = `You are an elite international cricket head coach synthesizing ALL individual clip analyses from a single coaching session into a high-signal, discipline-separated Session Debrief & Drill Plan.
Player: ${cleanName}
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
