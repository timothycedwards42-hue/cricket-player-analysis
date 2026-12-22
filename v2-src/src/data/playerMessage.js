export function getGeminiConfig() {
  let apiKey = '';
  let model = '';
  try {
    apiKey = localStorage.getItem('cpa_v2_gemini_api_key') || localStorage.getItem('cpa_gemini_api_key') || '';
    model = localStorage.getItem('cpa_v2_gemini_model') || localStorage.getItem('cpa_gemini_model') || 'gemini-2.5-flash';
  } catch {
    model = 'gemini-2.5-flash';
  }
  return {
    apiKey: String(apiKey || '').trim(),
    model: String(model || 'gemini-2.5-flash').trim()
  };
}

export function gatherSessionMessageContext({
  playerName = '',
  dateKey = '',
  sessionRec = null,
  clips = [],
  activeDrills = [],
  discipline = 'all'
}) {
  const firstName = String(playerName || 'Player').trim().split(/\s+/)[0] || 'Player';
  const meta = sessionRec?.sessionMeta || {};
  const aiSummary = meta.aiSummary || null;

  const sessionClips = (Array.isArray(clips) ? clips : []).filter((c) => {
    if (dateKey && c.dateKey !== dateKey) return false;
    if (discipline !== 'all' && c.role !== discipline) return false;
    return true;
  });

  // Session Notes (threaded comments + legacy plan/outcomes)
  const sessionNotes = [];
  if (Array.isArray(meta.comments)) {
    for (const c of meta.comments) {
      const txt = String(c?.text || '').trim();
      if (txt) sessionNotes.push({ author: String(c.author || 'Coach').trim(), text: txt });
    }
  }
  if (String(meta.plan || '').trim()) {
    sessionNotes.push({ author: 'Session Plan', text: String(meta.plan).trim() });
  }
  if (String(meta.outcomes || '').trim()) {
    sessionNotes.push({ author: 'Session Outcomes', text: String(meta.outcomes).trim() });
  }

  // Clip Notes (threaded _comments or legacy _meta.coachNotes / _note)
  const clipNotes = [];
  for (const c of sessionClips) {
    const rep = c.report || {};
    const clipLabel = c.clipType || (c.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');
    const cArr = Array.isArray(rep._comments) ? rep._comments : [];
    if (cArr.length) {
      for (const cm of cArr) {
        const txt = String(cm?.text || '').trim();
        if (!txt) continue;
        const frameLabel = cm.frameIdx !== null && cm.frameIdx !== undefined && Number.isFinite(Number(cm.frameIdx))
          ? `F${Number(cm.frameIdx) + 1}`
          : '';
        clipNotes.push({
          clipLabel,
          author: String(cm.author || 'Coach').trim(),
          text: txt,
          frameLabel
        });
      }
    } else {
      const legacy = String(rep._meta?.coachNotes || rep._note || '').trim();
      if (legacy) {
        clipNotes.push({ clipLabel, author: 'Coach', text: legacy, frameLabel: '' });
      }
    }
  }

  // Strengths & Focuses (AI Summary first, fallback to session clip rankedFindings)
  const strengths = [];
  const focuses = [];
  const discs = discipline === 'bowling'
    ? ['bowling']
    : (discipline === 'batting' ? ['batting'] : ['batting', 'bowling']);

  if (aiSummary) {
    for (const d of discs) {
      const themes = Array.isArray(aiSummary[d]?.rankedThemes) ? aiSummary[d].rankedThemes : [];
      for (const th of themes) {
        const label = String(th.theme || th.title || '').trim();
        if (!label) continue;
        if (String(th.category || '').toLowerCase() === 'strength') {
          if (strengths.length < 2 && !strengths.includes(label)) strengths.push(label);
        } else {
          if (focuses.length < 2 && !focuses.includes(label)) focuses.push(label);
        }
      }
    }
  }

  if (!strengths.length || !focuses.length) {
    for (const c of sessionClips) {
      const findings = Array.isArray(c.report?.rankedFindings) ? c.report.rankedFindings : [];
      for (const f of findings) {
        const label = String(f.themeKey || f.title || '').trim();
        if (!label) continue;
        if (String(f.category || '').toLowerCase() === 'strength') {
          if (strengths.length < 2 && !strengths.includes(label)) strengths.push(label);
        } else {
          if (focuses.length < 2 && !focuses.includes(label)) focuses.push(label);
        }
      }
      if (strengths.length >= 2 && focuses.length >= 2) break;
    }
  }

  // Drills (AI Summary themeDrills first, fallback to active training plan drills)
  const drills = [];
  if (aiSummary) {
    for (const d of discs) {
      const tDrills = Array.isArray(aiSummary[d]?.themeDrills) ? aiSummary[d].themeDrills : [];
      for (const dr of tDrills) {
        const nm = String(dr.name || '').trim();
        if (!nm) continue;
        const cue = String(dr.cue || '').trim();
        if (drills.length < 2) drills.push(cue ? `${nm} (${cue})` : nm);
      }
    }
  }
  if (!drills.length && Array.isArray(activeDrills)) {
    for (const dr of activeDrills) {
      if (dr?.mastered) continue;
      const nm = String(dr?.name || dr?.drill || '').trim();
      if (!nm) continue;
      const cue = String(dr?.cue || '').trim();
      if (drills.length < 2) drills.push(cue ? `${nm} (${cue})` : nm);
    }
  }

  const savedAiMessage = String(aiSummary?.playerMessage || '').trim();
  const verdict = String(aiSummary?.verdict || '').trim();

  return {
    playerName: String(playerName || 'Player').trim(),
    firstName,
    dateKey: String(dateKey || '').trim(),
    verdict,
    strengths,
    focuses,
    drills,
    sessionNotes,
    clipNotes,
    savedAiMessage,
    sessionNoteCount: sessionNotes.length,
    clipNoteCount: clipNotes.length,
    hasSummary: Boolean(aiSummary),
    drillCount: drills.length
  };
}

export function buildDraftMessage(ctx, style = 'short') {
  if (!ctx) return '';
  const datePart = ctx.dateKey ? ` (${ctx.dateKey})` : '';

  if (style === 'full') {
    if (ctx.savedAiMessage) {
      const lines = [ctx.savedAiMessage];
      if (ctx.sessionNotes.length || ctx.clipNotes.length) {
        lines.push('', 'Coach Notes:');
        for (const sn of ctx.sessionNotes) {
          lines.push(`- ${sn.author}: ${sn.text}`);
        }
        for (const cn of ctx.clipNotes.slice(0, 4)) {
          const tag = cn.frameLabel ? `${cn.clipLabel} @ ${cn.frameLabel}` : cn.clipLabel;
          lines.push(`- ${tag} (${cn.author}): ${cn.text}`);
        }
      }
      return lines.join('\n').trim();
    }

    const lines = [`Hi ${ctx.firstName}, here's a quick recap from training${datePart}:`];
    if (ctx.verdict) lines.push('', ctx.verdict);
    if (ctx.strengths.length) {
      lines.push('', 'What looked good:');
      for (const s of ctx.strengths) lines.push(`- ${s}`);
    }
    if (ctx.focuses.length) {
      lines.push('', 'Main focus next session:');
      for (const f of ctx.focuses) lines.push(`- ${f}`);
    }
    if (ctx.sessionNotes.length || ctx.clipNotes.length) {
      lines.push('', 'Coach Notes:');
      for (const sn of ctx.sessionNotes) {
        lines.push(`- ${sn.author}: ${sn.text}`);
      }
      for (const cn of ctx.clipNotes.slice(0, 4)) {
        const tag = cn.frameLabel ? `${cn.clipLabel} @ ${cn.frameLabel}` : cn.clipLabel;
        lines.push(`- ${tag} (${cn.author}): ${cn.text}`);
      }
    }
    if (ctx.drills.length) {
      lines.push('', 'Drills to work on:');
      for (const dr of ctx.drills) lines.push(`- ${dr}`);
    }
    lines.push('', 'Keep up the great work!');
    return lines.join('\n').trim();
  }

  // Short Text (WhatsApp / SMS)
  const lines = [`Hey ${ctx.firstName}, great work at training${datePart}!`];
  if (ctx.strengths.length) {
    lines.push(`What looked good: ${ctx.strengths[0]}.`);
  }
  if (ctx.focuses.length) {
    lines.push(`Main focus next session: ${ctx.focuses[0]}.`);
  }
  if (ctx.drills.length) {
    lines.push(`Drill to work on: ${ctx.drills[0]}.`);
  }
  const topNote = ctx.sessionNotes[0] || ctx.clipNotes[0];
  if (topNote) {
    const clean = topNote.text.length > 120 ? `${topNote.text.slice(0, 117)}...` : topNote.text;
    lines.push(`Coach note: ${clean}`);
  }
  return lines.join('\n').trim();
}

export async function generateAiPlayerMessage(ctx, style = 'short') {
  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    throw new Error('No Gemini API key found in browser storage. Add one in v1 Settings to use Regenerate with AI.');
  }

  const parts = [
    `Write a ${style === 'short' ? 'short WhatsApp/SMS text' : 'concise session recap'} message from a cricket coach/parent to ${ctx.firstName} after training on ${ctx.dateKey || 'their latest session'}.`,
    '',
    'STYLE RULES:',
    style === 'short'
      ? '- 3 to 4 short, encouraging, plain-English lines ready to send in WhatsApp/SMS. Include 1 win, 1 main focus cue, and 1 drill (weave in any coach notes naturally). No markdown headers, no bullet spam, no match stats fluff.'
      : '- 2 to 3 warm, concise short paragraphs plus 2 to 3 bulleted focus cues/drills. Strictly observational and practical, no match stats recap, no markdown headers.',
    '- Write directly to the player ("you").',
    '- Prioritize the coach notes below if present.',
    ''
  ];

  if (ctx.verdict) parts.push(`Session Verdict: ${ctx.verdict}`);
  if (ctx.strengths.length) parts.push(`Strengths: ${ctx.strengths.join('; ')}`);
  if (ctx.focuses.length) parts.push(`Focus Areas: ${ctx.focuses.join('; ')}`);
  if (ctx.drills.length) parts.push(`Drills: ${ctx.drills.join('; ')}`);
  if (ctx.sessionNotes.length) {
    parts.push('Session Notes:');
    for (const sn of ctx.sessionNotes) parts.push(`- ${sn.author}: ${sn.text}`);
  }
  if (ctx.clipNotes.length) {
    parts.push('Clip Notes:');
    for (const cn of ctx.clipNotes.slice(0, 6)) {
      const tag = cn.frameLabel ? `${cn.clipLabel} @ ${cn.frameLabel}` : cn.clipLabel;
      parts.push(`- ${tag} (${cn.author}): ${cn.text}`);
    }
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: parts.join('\n') }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 500 }
    })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData?.error?.message || `Gemini HTTP ${res.status}`);
  }
  const data = await res.json();
  const out = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p?.text || '')
    .join('')
    .trim();
  if (!out) {
    throw new Error('Gemini returned an empty message.');
  }
  return out;
}
