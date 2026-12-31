import { renderCommentThread, createCommentId } from './commentThread.js';
import { gatherSessionMessageContext } from '../data/playerMessage.js';
import { getAudienceCapabilities, isDrillVisibleToAudience, isRecordingVisibleToAudience } from '../data/audience.js';
import { renderTrainingPlanPanel, getDrillCategory } from './trainingPlanPanel.js';
import { renderRecordingsList } from './recordingsList.js';
import { buildClipIndex, findClipsForStat, findClipsForDismissal } from '../data/statVideoBridge.js';

let savedFilmstripScroll = { player: '', left: 0 };

function formatDismissalLabel(raw) {
  const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
  if (!k) return '';
  const map = {
    caught_field: 'Caught',
    caught_behind: 'Caught Behind',
    caught_and_bowled: 'C & B',
    caught: 'Caught',
    bowled: 'Bowled',
    lbw: 'LBW',
    stumped: 'Stumped',
    run_out: 'Run Out',
    hit_wicket: 'Hit Wicket',
    not_out: 'Not Out',
    retired_not_out: 'Retired NO'
  };
  return map[k] || k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatOvers(balls) {
  const b = Math.max(0, Number(balls || 0));
  const full = Math.floor(b / 6);
  const rem = b % 6;
  return rem === 0 ? `${full}` : `${full}.${rem}`;
}

function parseBallsFromRow(m) {
  const bb = Number(m.balls_bowled);
  if (Number.isFinite(bb) && bb > 0) return bb;
  const ov = String(m.overs || '').trim();
  if (!ov) return 0;
  const parts = ov.split('.');
  const full = parseInt(parts[0], 10) || 0;
  const rem = parseInt(parts[1], 10) || 0;
  return full * 6 + rem;
}

function formatBattingLine(m) {
  if (!m.batted) return '';
  const runs = Number(m.runs || 0);
  const balls = Number(m.balls || 0);
  const star = m.not_out ? '*' : '';
  return `${runs}${star} (${balls})`;
}

function formatBowlingLine(m) {
  if (!m.bowled) return '';
  const wk = Number(m.wickets || 0);
  const rc = Number(m.runs_conceded || 0);
  const ov = m.overs !== null && m.overs !== undefined && m.overs !== '' ? m.overs : '';
  return ov !== '' ? `${wk}/${rc} (${ov})` : `${wk}/${rc}`;
}

function computeMatchSummary(rows) {
  let innings = 0;
  let notOuts = 0;
  let runs = 0;
  let balls = 0;
  let hsRuns = -1;
  let hsNotOut = false;
  const dismissals = {};

  let bowledInnings = 0;
  let wickets = 0;
  let runsConceded = 0;
  let ballsBowled = 0;
  let bestWickets = -1;
  let bestRuns = 9999;

  for (const m of rows) {
    if (m.batted) {
      innings += 1;
      const r = Number(m.runs || 0);
      const b = Number(m.balls || 0);
      runs += r;
      balls += b;
      const isNo = Boolean(m.not_out);
      if (isNo) notOuts += 1;
      if (r > hsRuns || (r === hsRuns && isNo && !hsNotOut)) {
        hsRuns = r;
        hsNotOut = isNo;
      }
      const dLabel = isNo ? 'Not Out' : (formatDismissalLabel(m.dismissal_type) || 'Out');
      dismissals[dLabel] = (dismissals[dLabel] || 0) + 1;
    }
    if (m.bowled) {
      bowledInnings += 1;
      const w = Number(m.wickets || 0);
      const rc = Number(m.runs_conceded || 0);
      wickets += w;
      runsConceded += rc;
      ballsBowled += parseBallsFromRow(m);
      if (w > bestWickets || (w === bestWickets && rc < bestRuns)) {
        bestWickets = w;
        bestRuns = rc;
      }
    }
  }

  const outs = Math.max(0, innings - notOuts);
  return {
    matches: rows.length,
    bat: {
      innings,
      notOuts,
      outs,
      runs,
      balls,
      avg: outs > 0 ? runs / outs : null,
      sr: balls > 0 ? (runs * 100) / balls : null,
      hs: hsRuns >= 0 ? `${hsRuns}${hsNotOut ? '*' : ''}` : '—',
      dismissals
    },
    bowl: {
      innings: bowledInnings,
      wickets,
      runsConceded,
      ballsBowled,
      overs: formatOvers(ballsBowled),
      avg: wickets > 0 ? runsConceded / wickets : null,
      econ: ballsBowled > 0 ? (runsConceded * 6) / ballsBowled : null,
      best: bestWickets >= 0 ? `${bestWickets}/${bestRuns}` : '—'
    }
  };
}

function getSortedSummarySessions(state) {
  const list = Array.isArray(state.workspace?.coachingSessions) ? state.workspace.coachingSessions : [];
  return list
    .filter((s) => s?.sessionMeta?.aiSummary)
    .map((s) => ({
      ...s,
      sessionDate: s.sessionMeta?.dateKey || s.dateKey || ''
    }))
    .sort((a, b) => String(b.sessionDate || b.savedAt || '').localeCompare(String(a.sessionDate || a.savedAt || '')));
}

function findActiveCoachingSession(state, summarySessions) {
  if (!summarySessions.length) return null;
  if (state.selectedDate !== 'all') {
    return summarySessions.find((s) => s.sessionDate === state.selectedDate) || null;
  }
  if (state.selectedSummarySessionId) {
    const manual = summarySessions.find((s) => s.id === state.selectedSummarySessionId);
    if (manual) return manual;
  }
  if (state.discipline === 'batting' || state.discipline === 'bowling') {
    const byDisc = summarySessions.find((s) => s.sessionMeta?.aiSummary?.[state.discipline]);
    if (byDisc) return byDisc;
  }
  return summarySessions[0];
}

function resolveSummaryClipId(aiSummary, disc, clipIndex, allClips, dateKey) {
  const idxNum = Number(clipIndex);
  const refs = aiSummary?.clipRefs?.[disc];
  if (Array.isArray(refs) && Number.isFinite(idxNum)) {
    const hit = refs.find((r) => Number(r.index) === idxNum);
    if (hit?.id) return hit.id;
  }
  if (Number.isFinite(idxNum) && idxNum >= 1) {
    const sameSession = allClips.filter((c) => c.role === disc && (!dateKey || c.dateKey === dateKey));
    const fallback = sameSession[idxNum - 1];
    if (fallback?.id) return fallback.id;
  }
  return '';
}

function extractSessionFocusCues(state, activeSession) {
  const allClips = state.workspace?.clips || [];
  const aiSummary = activeSession?.sessionMeta?.aiSummary;
  const sessionDate = activeSession?.sessionDate || '';

  // Primary: consolidated ranked themes from the active/latest Session AI Summary (max 4)
  if (aiSummary) {
    const discs = state.discipline === 'bowling'
      ? ['bowling']
      : (state.discipline === 'batting' ? ['batting'] : ['batting', 'bowling']);
    const collected = [];
    for (const disc of discs) {
      const themes = Array.isArray(aiSummary[disc]?.rankedThemes) ? aiSummary[disc].rankedThemes : [];
      for (const th of themes) {
        const cat = String(th.category || '').toLowerCase();
        if (cat === 'strength') continue;
        const firstEx = Array.isArray(th.examples) && th.examples.length ? th.examples[0] : null;
        const clipId = firstEx
          ? resolveSummaryClipId(aiSummary, disc, firstEx.clipIndex, allClips, sessionDate)
          : '';
        collected.push({
          title: String(th.theme || th.title || 'Focus Theme').trim(),
          category: cat || 'weakness',
          frequency: String(th.frequency || '').trim(),
          impactScore: Number(th.impactScore || 0),
          rank: Number(th.rank || 99),
          disc,
          clipId,
          clipLabel: firstEx ? `Clip ${firstEx.clipIndex}` : '',
          timestamp: firstEx?.timestamp || '',
          sourceLabel: sessionDate ? `Session ${sessionDate}` : 'Session Summary'
        });
      }
    }
    if (collected.length) {
      collected.sort((a, b) => (b.impactScore - a.impactScore) || (a.rank - b.rank));
      return { items: collected.slice(0, 4), sourceLabel: sessionDate ? `Session ${sessionDate}` : 'Session Summary', fromSummary: true };
    }
  }

  // Fallback: latest session date's clips ONLY (never scan all historical dates), grouped & capped at 4
  const targetDate = state.selectedDate !== 'all'
    ? state.selectedDate
    : (state.filteredClips[0]?.dateKey || '');
  const scopeClips = targetDate
    ? state.filteredClips.filter((c) => c.dateKey === targetDate)
    : state.filteredClips.slice(0, 10);

  const grouped = new Map();
  for (const clip of scopeClips) {
    if (!clip.hasAnalysis || !clip.report) continue;
    const findings = Array.isArray(clip.report.rankedFindings) ? clip.report.rankedFindings : [];
    for (const f of findings) {
      const cat = String(f.category || '').toLowerCase();
      if (cat === 'strength') continue;
      const key = String(f.themeKey || f.title || '').trim();
      if (!key) continue;
      const norm = key.toLowerCase();
      if (!grouped.has(norm)) {
        grouped.set(norm, {
          title: key,
          category: cat || 'weakness',
          count: 0,
          maxImpact: 0,
          clipId: clip.id,
          clipLabel: clip.clipType || clip.dateKey,
          timestamp: f.timestamp || '',
          sourceLabel: targetDate || 'Latest'
        });
      }
      const entry = grouped.get(norm);
      entry.count += 1;
      entry.maxImpact = Math.max(entry.maxImpact, Number(f.impactScore || 0));
    }
  }

  const ranked = Array.from(grouped.values())
    .sort((a, b) => (b.count - a.count) || (b.maxImpact - a.maxImpact))
    .slice(0, 4)
    .map((e) => ({
      ...e,
      frequency: e.count > 1 ? `${e.count} of ${scopeClips.length} clips` : ''
    }));

  return { items: ranked, sourceLabel: targetDate ? `Clips ${targetDate}` : 'Latest clips', fromSummary: false };
}

function renderSessionSummaryPanel(state, handlers, summarySessions, activeSession, allNotesDates, fallbackDate) {
  const audience = state.audience || getAudienceCapabilities('owner');
  const selectedDate = state.selectedSummaryDate && allNotesDates.includes(state.selectedSummaryDate)
    ? state.selectedSummaryDate
    : (activeSession?.sessionDate || fallbackDate);
  const matchingSession = (state.workspace?.coachingSessions || []).find(
    (s) => (s.sessionMeta?.dateKey || s.dateKey) === selectedDate
  ) || null;
  const aiSummary = matchingSession?.sessionMeta?.aiSummary || null;
  const summaryDateSet = new Set(summarySessions.map((s) => s.sessionDate).filter(Boolean));

  const allClips = state.workspace?.clips || [];
  const sessionClips = allClips.filter((c) => c.dateKey === selectedDate);
  const analyzedInDate = sessionClips.filter((c) => c.hasAnalysis && c.report && !c.report._framesOnly).length;
  const sessionNoteCount = Array.isArray(matchingSession?.sessionMeta?.comments)
    ? matchingSession.sessionMeta.comments.length
    : 0;

  const panel = document.createElement('div');
  panel.className = 'brief-expand-panel';

  // Header
  const topRow = document.createElement('div');
  topRow.className = 'expand-top-row';
  const leftHead = document.createElement('div');
  leftHead.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
  const pTitle = document.createElement('strong');
  pTitle.textContent = matchingSession?.sessionMeta?.title || 'Session Summary';
  leftHead.appendChild(pTitle);

  if (allNotesDates.length > 0) {
    const sessSel = document.createElement('select');
    sessSel.className = 'mini-select';
    sessSel.setAttribute('aria-label', 'Choose session date for summary');
    for (const dk of allNotesDates) {
      const o = document.createElement('option');
      o.value = dk;
      o.textContent = `${dk}${summaryDateSet.has(dk) ? ' · Saved' : ''}`;
      if (dk === selectedDate) o.selected = true;
      sessSel.appendChild(o);
    }
    sessSel.addEventListener('change', () => handlers.onSelectSummaryDate(sessSel.value));
    leftHead.appendChild(sessSel);
  }

  if (aiSummary) {
    for (const [disc, cls] of [['batting', 'pill-batting'], ['bowling', 'pill-bowling']]) {
      const rating = aiSummary[disc]?.sessionRating;
      if (rating !== undefined && rating !== null && Number.isFinite(Number(rating))) {
        const rp = document.createElement('span');
        rp.className = `pill ${cls}`;
        rp.textContent = `${disc === 'batting' ? 'Batting' : 'Bowling'} ${Number(rating).toFixed(1)}/10`;
        leftHead.appendChild(rp);
      }
    }
  }

  const rightHead = document.createElement('div');
  rightHead.className = 'btn-group';
  if (audience.canRunAi) {
    const genBtn = document.createElement('button');
    genBtn.type = 'button';
    genBtn.className = `btn${aiSummary ? '' : ' btn-primary'}`;
    genBtn.textContent = state.aiSessionBusy
      ? (state.aiSessionStatus || 'Summarizing...')
      : (aiSummary ? 'Regenerate Summary' : 'Generate Summary');
    genBtn.disabled = Boolean(state.aiSessionBusy) || (!sessionClips.length && !sessionNoteCount && !matchingSession?.sessionMeta?.plan && !matchingSession?.sessionMeta?.outcomes);
    genBtn.addEventListener('click', () => handlers.onGenerateSessionSummary(selectedDate));
    rightHead.appendChild(genBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'link-btn';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => handlers.onToggleSummary());
  rightHead.appendChild(closeBtn);
  topRow.append(leftHead, rightHead);
  panel.appendChild(topRow);

  if (!aiSummary) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = sessionClips.length || sessionNoteCount
      ? `No AI Session Summary saved for ${selectedDate} yet. Click "Generate Summary" to synthesize ${sessionClips.length} clip${sessionClips.length === 1 ? '' : 's'} (${analyzedInDate} analyzed) and ${sessionNoteCount} session note${sessionNoteCount === 1 ? '' : 's'}.`
      : `No clips or session notes for ${selectedDate} yet.`;
    panel.appendChild(empty);
    return panel;
  }

  const sessionDate = selectedDate;

  if (aiSummary.verdict) {
    const v = document.createElement('p');
    v.className = 'summary-verdict';
    v.textContent = aiSummary.verdict;
    panel.appendChild(v);
  }
  if (aiSummary.focusAlignment) {
    const fa = document.createElement('div');
    fa.className = 'kpi-sub';
    fa.textContent = `Focus check: ${aiSummary.focusAlignment}`;
    panel.appendChild(fa);
  }
  if (aiSummary.coachNotesResponse) {
    const cn = document.createElement('div');
    cn.className = 'kpi-sub';
    cn.textContent = `Notes response: ${aiSummary.coachNotesResponse}`;
    panel.appendChild(cn);
  }

  const discsToRender = state.discipline === 'bowling'
    ? ['bowling']
    : (state.discipline === 'batting' ? ['batting'] : ['batting', 'bowling']);

  for (const disc of discsToRender) {
    const block = aiSummary[disc];
    if (!block) continue;

    const dLbl = document.createElement('span');
    dLbl.className = 'section-label';
    dLbl.textContent = disc === 'batting' ? 'Batting Themes' : 'Bowling Themes';
    panel.appendChild(dLbl);

    if (block.summary) {
      const ds = document.createElement('div');
      ds.className = 'kpi-sub';
      ds.textContent = block.summary;
      panel.appendChild(ds);
    }

    const themes = Array.isArray(block.rankedThemes) ? block.rankedThemes : [];
    if (themes.length) {
      const tGrid = document.createElement('div');
      tGrid.className = 'summary-themes-grid';
      themes.forEach((th, idx) => {
        const cat = String(th.category || '').toLowerCase();
        const catLabel = cat === 'strength' ? 'Strength' : (cat === 'risk' ? 'Risk' : 'Weakness');
        const catPillCls = cat === 'strength' ? 'pill-batting' : (cat === 'risk' ? 'pill-risk' : 'pill-bowling');
        const card = document.createElement('div');
        card.className = `finding-card ${cat}`;

        const rank = document.createElement('div');
        rank.className = 'finding-rank';
        rank.textContent = String(th.rank || idx + 1);

        const body = document.createElement('div');
        body.className = 'finding-body';
        const top = document.createElement('div');
        top.className = 'finding-top';
        const nm = document.createElement('span');
        nm.className = 'finding-theme';
        nm.textContent = th.theme || 'Theme';
        top.appendChild(nm);

        const topMeta = document.createElement('span');
        topMeta.className = 'finding-top-meta';
        const catPill = document.createElement('span');
        catPill.className = `pill ${catPillCls}`;
        catPill.textContent = catLabel;
        topMeta.appendChild(catPill);
        if (th.frequency) {
          const fp = document.createElement('span');
          fp.className = 'pill';
          fp.textContent = th.frequency;
          topMeta.appendChild(fp);
        }
        top.appendChild(topMeta);
        body.appendChild(top);

        if (th.pillar) {
          const meta = document.createElement('div');
          meta.className = 'finding-meta';
          meta.textContent = th.pillar;
          body.appendChild(meta);
        }
        if (th.rootCause) {
          const rc = document.createElement('p');
          rc.className = 'finding-summary';
          rc.textContent = th.rootCause;
          body.appendChild(rc);
        }

        const examples = Array.isArray(th.examples) ? th.examples.slice(0, 4) : [];
        if (examples.length) {
          const exRow = document.createElement('div');
          exRow.className = 'summary-examples-row';
          for (const ex of examples) {
            const clipId = resolveSummaryClipId(aiSummary, disc, ex.clipIndex, allClips, sessionDate);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'evidence-btn';
            btn.textContent = `Clip ${ex.clipIndex}${ex.timestamp ? ` @ ${ex.timestamp}` : ''}`;
            btn.title = ex.note || ex.clipLabel || 'Jump to clip';
            if (clipId) {
              btn.addEventListener('click', () => handlers.onJumpToClip(clipId, ex.timestamp || ''));
            } else {
              btn.disabled = true;
            }
            exRow.appendChild(btn);
          }
          body.appendChild(exRow);
        }

        card.append(rank, body);
        tGrid.appendChild(card);
      });
      panel.appendChild(tGrid);
    }

    const drills = Array.isArray(block.themeDrills) ? block.themeDrills : [];
    if (drills.length) {
      const drLbl = document.createElement('span');
      drLbl.className = 'section-label';
      drLbl.textContent = `${disc === 'batting' ? 'Batting' : 'Bowling'} Session Drills`;
      panel.appendChild(drLbl);

      const drGrid = document.createElement('div');
      drGrid.className = 'summary-drills-grid';
      const existingPlanNames = new Set(
        (Array.isArray(state.workspace?.trainingPlan) ? state.workspace.trainingPlan : [])
          .map((x) => String(x?.title || x?.name || '').trim().toLowerCase())
          .filter(Boolean)
      );
      for (const dr of drills) {
        const dc = document.createElement('div');
        dc.className = 'summary-drill-card';
        const dTop = document.createElement('div');
        dTop.className = 'finding-top';
        const dName = document.createElement('span');
        dName.className = 'drill-name';
        dName.textContent = dr.name || 'Drill';
        dTop.appendChild(dName);
        const dMetaBadges = document.createElement('span');
        dMetaBadges.className = 'finding-top-meta';
        if (dr.priority) {
          const pp = document.createElement('span');
          pp.className = `pill ${String(dr.priority).toLowerCase() === 'high' ? 'pill-risk' : ''}`;
          pp.textContent = dr.priority;
          dMetaBadges.appendChild(pp);
        }
        if (audience.canManageDrills) {
          const key = String(dr.name || dr.title || '').trim().toLowerCase();
          const alreadyInPlan = Boolean(key && existingPlanNames.has(key));
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = `btn${alreadyInPlan ? '' : ' btn-primary'}`;
          addBtn.style.padding = '2px 7px';
          addBtn.style.fontSize = '0.68rem';
          addBtn.textContent = alreadyInPlan ? 'In Plan' : '+ Add to Plan';
          addBtn.disabled = alreadyInPlan;
          addBtn.addEventListener('click', () => handlers.onAddSuggestedDrill?.(dr, disc));
          dMetaBadges.appendChild(addBtn);
        }
        if (dMetaBadges.children.length) dTop.appendChild(dMetaBadges);
        dc.appendChild(dTop);

        const dMeta = document.createElement('div');
        dMeta.className = 'finding-meta';
        dMeta.textContent = [dr.cue, dr.volume].filter(Boolean).join(' · ');
        if (dMeta.textContent) dc.appendChild(dMeta);

        if (dr.targetTheme) {
          const tgt = document.createElement('div');
          tgt.className = 'kpi-sub';
          tgt.textContent = `Targets: ${dr.targetTheme}`;
          dc.appendChild(tgt);
        }

        if ((Array.isArray(dr.steps) && dr.steps.length) || dr.whenToAdjust) {
          const det = document.createElement('details');
          det.className = 'summary-drill-details';
          const sum = document.createElement('summary');
          sum.textContent = 'Steps & adjustments';
          det.appendChild(sum);
          if (Array.isArray(dr.steps) && dr.steps.length) {
            const ol = document.createElement('ol');
            ol.className = 'summary-drill-steps';
            for (const step of dr.steps) {
              const li = document.createElement('li');
              li.textContent = step;
              ol.appendChild(li);
            }
            det.appendChild(ol);
          }
          if (dr.whenToAdjust) {
            const wa = document.createElement('div');
            wa.className = 'kpi-sub';
            wa.style.marginTop = '5px';
            wa.textContent = `Adjust: ${dr.whenToAdjust}`;
            det.appendChild(wa);
          }
          dc.appendChild(det);
        }
        drGrid.appendChild(dc);
      }
      panel.appendChild(drGrid);
    }
  }

  return panel;
}

export function renderCoachBrief(container, state, handlers) {
  const audience = state.audience || getAudienceCapabilities('owner');
  container.innerHTML = '';
  const section = document.createElement('section');
  section.className = 'brief-section';

  const summarySessions = getSortedSummarySessions(state);
  const activeSession = findActiveCoachingSession(state, summarySessions);

  // Session Notes target date & existing record lookup
  const allNotesDates = Array.from(new Set([
    ...(Array.isArray(state.availableDates) ? state.availableDates : []),
    ...((state.workspace?.clips || []).map((c) => c.dateKey).filter((d) => d && d !== 'unknown')),
    ...((state.workspace?.coachingSessions || []).map((s) => s.sessionMeta?.dateKey || s.dateKey).filter((d) => d && d !== 'unknown'))
  ])).sort((a, b) => b.localeCompare(a));
  const todayISO = new Date().toISOString().slice(0, 10);
  if (!allNotesDates.length) allNotesDates.push(todayISO);
  const activeClipDate = (state.workspace?.clips || []).find((c) => c.id === state.activeClipId)?.dateKey;
  const targetNotesDate = state.selectedDate !== 'all'
    ? state.selectedDate
    : (state.selectedNotesDate && allNotesDates.includes(state.selectedNotesDate)
        ? state.selectedNotesDate
        : (activeClipDate && activeClipDate !== 'unknown' ? activeClipDate : allNotesDates[0]));
  const notesSessionRec = (state.workspace?.coachingSessions || []).find(
    (s) => (s.sessionMeta?.dateKey || s.dateKey) === targetNotesDate
  ) || null;
  const sessionComments = Array.isArray(notesSessionRec?.sessionMeta?.comments)
    ? notesSessionRec.sessionMeta.comments
    : [];

  // Header with Session Summary + Session Notes + Collapse/Show Brief toggles
  const header = document.createElement('div');
  header.className = 'brief-header';
  const titleWrap = document.createElement('div');
  titleWrap.style.cssText = 'display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;';
  const title = document.createElement('h1');
  title.className = 'brief-title';
  title.textContent = state.selectedPlayer
    ? `${state.selectedPlayer} — Player Snapshot`
    : 'Player Snapshot';
  const meta = document.createElement('span');
  meta.className = 'brief-meta';
  const prof = state.workspace?.profile;
  const profParts = [];
  if (prof?.level) profParts.push(prof.level);
  if (prof?.battingHand) profParts.push(`${prof.battingHand} Bat`);
  if (prof?.bowlingStyle) profParts.push(prof.bowlingStyle);
  if (state.selectedDate !== 'all') profParts.push(`Session ${state.selectedDate}`);
  meta.textContent = profParts.join(' · ') || (state.loadingWorkspace ? 'Loading player workspace...' : 'High-altitude snapshot from live Supabase data');
  titleWrap.append(title, meta);

  const allDrillsForCounts = Array.isArray(state.workspace?.trainingPlan) ? state.workspace.trainingPlan : [];
  const visibleDrillsForCounts = allDrillsForCounts.filter((d) => isDrillVisibleToAudience(d, audience));
  const activeDrillCount = visibleDrillsForCounts.filter((d) => !d.mastered).length;

  const sessionRecordingsAll = [];
  for (const s of (state.workspace?.coachingSessions || [])) {
    const dk = s.sessionMeta?.dateKey || s.dateKey || '';
    if (state.selectedDate && state.selectedDate !== 'all' && dk !== state.selectedDate) continue;
    const vos = Array.isArray(s.sessionMeta?.coachVoiceovers) ? s.sessionMeta.coachVoiceovers : [];
    for (const vo of vos) {
      if (!vo || typeof vo !== 'object') continue;
      const item = { ...vo, dateKey: vo.dateKey || dk, sessionId: s.id };
      if (isRecordingVisibleToAudience(item, audience)) sessionRecordingsAll.push(item);
    }
  }
  sessionRecordingsAll.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const rightBtns = document.createElement('div');
  rightBtns.className = 'btn-group';

  const planBtn = document.createElement('button');
  planBtn.type = 'button';
  planBtn.className = `btn${state.expandTrainingPlan ? ' btn-primary' : ''}`;
  planBtn.textContent = state.expandTrainingPlan
    ? 'Hide Plan'
    : (activeDrillCount ? `Training Plan (${activeDrillCount})` : 'Training Plan');
  planBtn.addEventListener('click', () => handlers.onToggleTrainingPlan?.());
  rightBtns.appendChild(planBtn);

  if (sessionRecordingsAll.length > 0 || audience.canRecord) {
    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.className = `btn${state.expandRecordings ? ' btn-primary' : ''}`;
    recBtn.textContent = state.expandRecordings
      ? 'Hide Recordings'
      : (sessionRecordingsAll.length ? `Recordings (${sessionRecordingsAll.length})` : 'Recordings');
    recBtn.addEventListener('click', () => handlers.onToggleRecordings?.());
    rightBtns.appendChild(recBtn);
  }

  if (audience.canSeeSessionNotes) {
    const notesBtn = document.createElement('button');
    notesBtn.type = 'button';
    notesBtn.className = `btn${state.expandSessionNotes ? ' btn-primary' : ''}`;
    notesBtn.textContent = sessionComments.length
      ? `Session Notes (${sessionComments.length})`
      : 'Session Notes';
    notesBtn.addEventListener('click', () => handlers.onToggleSessionNotes());
    rightBtns.appendChild(notesBtn);
  }

  if (audience.canMessagePlayer) {
    const msgBtn = document.createElement('button');
    msgBtn.type = 'button';
    msgBtn.className = `btn${state.expandPlayerMessage ? ' btn-primary' : ''}`;
    msgBtn.textContent = 'Message Player';
    msgBtn.addEventListener('click', () => handlers.onTogglePlayerMessage());
    rightBtns.appendChild(msgBtn);
  }

  const sumBtn = document.createElement('button');
  sumBtn.type = 'button';
  sumBtn.className = `btn${state.expandSummary ? ' btn-primary' : ''}`;
  sumBtn.textContent = state.expandSummary ? 'Hide Summary' : 'Session Summary';
  sumBtn.addEventListener('click', () => handlers.onToggleSummary());
  rightBtns.appendChild(sumBtn);
  const toggleBriefBtn = document.createElement('button');
  toggleBriefBtn.type = 'button';
  toggleBriefBtn.className = 'btn';
  toggleBriefBtn.textContent = state.briefCollapsed ? 'Player Snapshot' : 'Hide Snapshot';
  toggleBriefBtn.addEventListener('click', () => handlers.onToggleBrief());
  rightBtns.appendChild(toggleBriefBtn);

  header.append(titleWrap, rightBtns);
  section.appendChild(header);

  if (!state.briefCollapsed) {
    const grid = document.createElement('div');
    grid.className = 'kpi-grid';

    // === Card 1: Match Stats (Season Totals & Averages) ===
    const allMatches = state.matchStats?.matches || [];
    const seasons = Array.from(new Set(allMatches.map((m) => m.season).filter(Boolean)))
      .sort((a, b) => String(b).localeCompare(String(a)));
    const activeSeason = state.statsSeason === 'all'
      ? 'all'
      : (seasons.includes(state.statsSeason) ? state.statsSeason : (seasons[0] || 'all'));
    const seasonRows = activeSeason === 'all'
      ? allMatches
      : allMatches.filter((m) => m.season === activeSeason);

    const c1 = document.createElement('div');
    c1.className = 'kpi-card';
    const c1Head = document.createElement('div');
    c1Head.className = 'card-head-row';
    const c1Lbl = document.createElement('span');
    c1Lbl.className = 'section-label';
    c1Lbl.textContent = 'Match Stats';
    c1Head.appendChild(c1Lbl);

    if (seasons.length > 0) {
      const seasonSel = document.createElement('select');
      seasonSel.className = 'mini-select';
      seasonSel.setAttribute('aria-label', 'Match stats season');
      for (const s of seasons) {
        const o = document.createElement('option');
        o.value = s;
        o.textContent = s;
        if (s === activeSeason) o.selected = true;
        seasonSel.appendChild(o);
      }
      if (seasons.length > 1) {
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'All Seasons';
        if (activeSeason === 'all') allOpt.selected = true;
        seasonSel.appendChild(allOpt);
      }
      seasonSel.addEventListener('change', () => handlers.onSelectStatsSeason(seasonSel.value));
      c1Head.appendChild(seasonSel);
    }
    c1.appendChild(c1Head);

    let seasonSummary = null;
    const playerClipIndex = buildClipIndex(state.workspace?.clips || []);
    if (!allMatches.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = state.loadingMatches
        ? 'Loading PlayCricket stats...'
        : (state.matchStats?.error ? `Stats unavailable: ${state.matchStats.error}` : 'No PlayCricket matches linked yet.');
      c1.appendChild(empty);
    } else {
      seasonSummary = computeMatchSummary(seasonRows);
      const batLine = document.createElement('div');
      batLine.className = 'stat-line';
      const batAvgStr = seasonSummary.bat.avg !== null ? seasonSummary.bat.avg.toFixed(1) : '—';
      const batSrStr = seasonSummary.bat.sr !== null ? seasonSummary.bat.sr.toFixed(0) : '—';
      batLine.innerHTML = `<span class="stat-tag bat">BAT</span> <strong>${seasonSummary.bat.runs}</strong> runs · Avg <strong>${batAvgStr}</strong> · SR <strong>${batSrStr}</strong> · HS <strong>${seasonSummary.bat.hs}</strong>`;

      const bowlLine = document.createElement('div');
      bowlLine.className = 'stat-line';
      const bowlAvgStr = seasonSummary.bowl.avg !== null ? seasonSummary.bowl.avg.toFixed(1) : '—';
      const bowlEconStr = seasonSummary.bowl.econ !== null ? seasonSummary.bowl.econ.toFixed(2) : '—';
      bowlLine.innerHTML = `<span class="stat-tag bowl">BOWL</span> <strong>${seasonSummary.bowl.wickets}</strong> wkts · Avg <strong>${bowlAvgStr}</strong> · Econ <strong>${bowlEconStr}</strong> · Best <strong>${seasonSummary.bowl.best}</strong>`;

      const last = seasonRows[0];
      const lastSub = document.createElement('div');
      lastSub.className = 'kpi-sub';
      if (last) {
        const lastBat = formatBattingLine(last);
        const lastBowl = formatBowlingLine(last);
        const dism = last.batted && !last.not_out && last.dismissal_type
          ? ` (${formatDismissalLabel(last.dismissal_type)})`
          : '';
        lastSub.textContent = `Last: vs ${last.opponent || 'Match'} · ${[lastBat ? lastBat + dism : '', lastBowl].filter(Boolean).join(' · ')}`;
        const lastHit = findClipsForStat({
          clipIndex: playerClipIndex,
          playerName: state.selectedPlayer,
          matchDate: last.match_date,
          discipline: last.batted && !last.bowled ? 'batting' : (!last.batted && last.bowled ? 'bowling' : 'all')
        });
        if (lastHit && (lastHit.matchKind === 'exact' || lastHit.matchKind === 'nearby')) {
          lastSub.appendChild(document.createTextNode(' '));
          const watchBtn = document.createElement('button');
          watchBtn.type = 'button';
          watchBtn.className = 'link-btn';
          watchBtn.textContent = `Watch ${lastHit.label} →`;
          watchBtn.addEventListener('click', () => {
            handlers.onJumpStatToVideo?.({
              playerName: state.selectedPlayer,
              dateKey: lastHit.dateKey,
              discipline: lastHit.discipline,
              clipId: lastHit.firstClipId,
              contextLabel: `${state.selectedPlayer} vs ${last.opponent || 'Match'} · ${lastHit.dateKey}`
            });
          });
          lastSub.appendChild(watchBtn);
        }
      }

      const expandMatchesBtn = document.createElement('button');
      expandMatchesBtn.type = 'button';
      expandMatchesBtn.className = 'link-btn';
      expandMatchesBtn.textContent = state.expandMatches
        ? 'Hide splits & match log'
        : `Show splits & match log (${seasonRows.length})`;
      expandMatchesBtn.addEventListener('click', () => handlers.onToggleMatches());

      c1.append(batLine, bowlLine, lastSub, expandMatchesBtn);
    }
    grid.appendChild(c1);

    // === Card 2: This Week's Focus (scoped to active/latest session, max 4) ===
    const c2 = document.createElement('div');
    c2.className = 'kpi-card';
    const focusData = extractSessionFocusCues(state, activeSession);
    const c2Head = document.createElement('div');
    c2Head.className = 'card-head-row';
    const c2Lbl = document.createElement('span');
    c2Lbl.className = 'section-label';
    c2Lbl.textContent = "This Week's Focus";
    c2Head.appendChild(c2Lbl);
    if (focusData.items.length > 2) {
      const fToggle = document.createElement('button');
      fToggle.type = 'button';
      fToggle.className = 'link-btn';
      fToggle.textContent = state.expandFocus ? 'Show top 2' : `Show all (${focusData.items.length})`;
      fToggle.addEventListener('click', () => handlers.onToggleFocus());
      c2Head.appendChild(fToggle);
    }
    c2.appendChild(c2Head);

    const fSrc = document.createElement('div');
    fSrc.className = 'kpi-sub';
    fSrc.textContent = focusData.fromSummary
      ? `From ${focusData.sourceLabel}`
      : `From ${focusData.sourceLabel} (no saved summary)`;
    c2.appendChild(fSrc);

    if (!focusData.items.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = 'No focus themes in the latest session yet.';
      c2.appendChild(empty);
    } else {
      const shownFocus = state.expandFocus ? focusData.items : focusData.items.slice(0, 2);
      const list = document.createElement('div');
      list.className = 'drill-list';
      for (const item of shownFocus) {
        const box = document.createElement('div');
        box.className = `focus-item${item.category === 'risk' ? ' risk' : ''}`;
        const t = document.createElement('div');
        t.className = 'focus-item-title';
        t.textContent = item.title;
        box.appendChild(t);
        const metaBits = [item.frequency, item.clipId ? '' : item.clipLabel].filter(Boolean).join(' · ');
        if (metaBits) {
          const mf = document.createElement('div');
          mf.className = 'finding-meta';
          mf.textContent = metaBits;
          box.appendChild(mf);
        }
        if (item.clipId) {
          const jump = document.createElement('button');
          jump.type = 'button';
          jump.className = 'focus-jump';
          jump.textContent = `Jump to ${item.clipLabel}${item.timestamp ? ` @ ${item.timestamp}` : ''}`;
          jump.addEventListener('click', () => handlers.onJumpToClip(item.clipId, item.timestamp));
          box.appendChild(jump);
        }
        list.appendChild(box);
      }
      c2.appendChild(list);
    }
    if (activeSession) {
      const openSumLink = document.createElement('button');
      openSumLink.type = 'button';
      openSumLink.className = 'link-btn';
      openSumLink.textContent = state.expandSummary ? 'Hide Session Summary' : 'Open Session Summary';
      openSumLink.addEventListener('click', () => handlers.onToggleSummary());
      c2.appendChild(openSumLink);
    } else {
      const targetDate = state.selectedDate !== 'all'
        ? state.selectedDate
        : (state.availableDates[0] || '');
      const hasAnalyzedForTarget = Boolean(targetDate) && (state.workspace?.clips || []).some(
        (c) => c.dateKey === targetDate && c.hasAnalysis && c.report && !c.report._framesOnly
      );
      if (hasAnalyzedForTarget) {
        const genSumLink = document.createElement('button');
        genSumLink.type = 'button';
        genSumLink.className = 'link-btn';
        genSumLink.textContent = state.aiSessionBusy
          ? (state.aiSessionStatus || 'Summarizing...')
          : `Generate Summary (${targetDate})`;
        genSumLink.disabled = Boolean(state.aiSessionBusy);
        genSumLink.addEventListener('click', () => handlers.onGenerateSessionSummary?.(targetDate));
        c2.appendChild(genSumLink);
      }
    }
    grid.appendChild(c2);

    // === Card 3: Active Drills (bundled by Batting / Bowling / Other) ===
    const c3 = document.createElement('div');
    c3.className = 'kpi-card';
    const allDrills = visibleDrillsForCounts;
    const activeDrills = allDrills.filter((d) => {
      if (d.mastered) return false;
      const cat = getDrillCategory(d);
      if (state.discipline === 'batting') return cat === 'Batting';
      if (state.discipline === 'bowling') return cat === 'Bowling';
      return true;
    });
    const c3Head = document.createElement('div');
    c3Head.className = 'card-head-row';
    const c3Lbl = document.createElement('span');
    c3Lbl.className = 'section-label';
    c3Lbl.textContent = `Active Drills (${activeDrills.length})`;
    c3Head.appendChild(c3Lbl);
    const managePlanBtn = document.createElement('button');
    managePlanBtn.type = 'button';
    managePlanBtn.className = 'link-btn';
    managePlanBtn.textContent = state.expandTrainingPlan
      ? 'Hide Plan'
      : (audience.canManageDrills ? 'Manage Plan' : 'View Plan');
    managePlanBtn.addEventListener('click', () => handlers.onToggleTrainingPlan?.());
    c3Head.appendChild(managePlanBtn);
    c3.appendChild(c3Head);

    if (!activeDrills.length) {
      const empty = document.createElement('div');
      empty.className = 'kpi-sub';
      empty.textContent = state.discipline !== 'all'
        ? `No active ${state.discipline} drills assigned yet.`
        : 'No active training drills assigned yet.';
      c3.appendChild(empty);
    } else {
      const batDrills = activeDrills.filter((d) => getDrillCategory(d) === 'Batting');
      const bowlDrills = activeDrills.filter((d) => getDrillCategory(d) === 'Bowling');
      const otherDrills = activeDrills.filter((d) => {
        const c = getDrillCategory(d);
        return c !== 'Batting' && c !== 'Bowling';
      });
      const buckets = [
        { key: 'Batting', tagCls: 'bat', tagTxt: 'BAT', items: batDrills },
        { key: 'Bowling', tagCls: 'bowl', tagTxt: 'BOWL', items: bowlDrills },
        { key: 'Other', tagCls: '', tagTxt: 'OTHER', items: otherDrills }
      ].filter((b) => b.items.length > 0);

      const multiBucket = buckets.length >= 2;
      const groupsWrap = document.createElement('div');
      groupsWrap.className = 'drill-groups';
      let shownTotal = 0;

      for (const b of buckets) {
        const limit = multiBucket ? (b.key === 'Other' ? 1 : 2) : 3;
        const slice = b.items.slice(0, limit);
        shownTotal += slice.length;

        const gEl = document.createElement('div');
        gEl.className = 'drill-group';
        const gHead = document.createElement('div');
        gHead.className = 'drill-group-head';
        const tag = document.createElement('span');
        tag.className = `stat-tag${b.tagCls ? ` ${b.tagCls}` : ''}`;
        tag.textContent = b.tagTxt;
        const cnt = document.createElement('span');
        cnt.textContent = `(${b.items.length})`;
        gHead.append(tag, cnt);
        gEl.appendChild(gHead);

        const list = document.createElement('div');
        list.className = 'drill-list';
        for (const d of slice) {
          const row = document.createElement('div');
          row.className = 'drill-row';
          const nmRow = document.createElement('div');
          nmRow.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
          const nm = document.createElement('span');
          nm.className = 'drill-name';
          nm.textContent = d.name || d.drill || 'Drill';
          nmRow.appendChild(nm);
          if (audience.canSeeCoachOnly && String(d.visibility || 'player').toLowerCase() === 'coach') {
            const coBadge = document.createElement('span');
            coBadge.className = 'pill pill-bowling';
            coBadge.textContent = 'Coach';
            nmRow.appendChild(coBadge);
          }
          const detailText = d.focus || d.cue || d.pillar || d.targetTheme || '';
          const note = document.createElement('span');
          note.className = 'drill-note';
          note.textContent = detailText;
          row.append(nmRow);
          if (detailText) row.appendChild(note);
          list.appendChild(row);
        }
        gEl.appendChild(list);
        groupsWrap.appendChild(gEl);
      }

      c3.appendChild(groupsWrap);
      const hiddenCount = activeDrills.length - shownTotal;
      if (hiddenCount > 0) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'link-btn';
        moreBtn.textContent = `+${hiddenCount} more — open training plan`;
        moreBtn.addEventListener('click', () => handlers.onToggleTrainingPlan?.());
        c3.appendChild(moreBtn);
      }
    }
    grid.appendChild(c3);

    // === Card 4: Clip & Rating Pulse ===
    const c4 = document.createElement('div');
    c4.className = 'kpi-card';
    const c4Lbl = document.createElement('span');
    c4Lbl.className = 'section-label';
    c4Lbl.textContent = 'Clip & Rating Pulse';
    c4.appendChild(c4Lbl);

    const batCount = state.filteredClips.filter((c) => c.role === 'batting').length;
    const bowlCount = state.filteredClips.filter((c) => c.role === 'bowling').length;
    const rated = state.filteredClips.filter((c) => c.rating !== null);
    const correctedCount = state.filteredClips.filter((c) => c.hasCorrection).length;

    const pulsePrim = document.createElement('div');
    pulsePrim.className = 'kpi-primary';
    if (rated.length) {
      const avg = rated.reduce((acc, c) => acc + c.rating, 0) / rated.length;
      pulsePrim.textContent = `${avg.toFixed(1)} / 10`;
      if (rated.length >= 4) {
        const mid = Math.floor(rated.length / 2);
        const recentAvg = rated.slice(0, mid).reduce((a, c) => a + c.rating, 0) / mid;
        const olderAvg = rated.slice(mid).reduce((a, c) => a + c.rating, 0) / (rated.length - mid);
        const delta = recentAvg - olderAvg;
        const dSpan = document.createElement('span');
        dSpan.style.fontSize = '0.78rem';
        dSpan.style.marginLeft = '6px';
        dSpan.className = delta > 0.05 ? 'delta-pos' : (delta < -0.05 ? 'delta-neg' : 'delta-flat');
        dSpan.textContent = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`;
        pulsePrim.appendChild(dSpan);
      }
    } else {
      pulsePrim.textContent = `${state.filteredClips.length} clip${state.filteredClips.length === 1 ? '' : 's'}`;
    }
    const pulseSub = document.createElement('div');
    pulseSub.className = 'kpi-sub';
    pulseSub.textContent = `${batCount} batting · ${bowlCount} bowling · ${rated.length} rated`;
    const pulseStrip = document.createElement('div');
    pulseStrip.className = 'mini-strip';
    const corrChip = document.createElement('span');
    corrChip.className = 'mini-chip';
    corrChip.textContent = `${correctedCount} corrected`;
    pulseStrip.appendChild(corrChip);
    if (state.workspace?.modelClipCount) {
      const mChip = document.createElement('span');
      mChip.className = 'mini-chip';
      mChip.textContent = `${state.workspace.modelClipCount} ref`;
      pulseStrip.appendChild(mChip);
    }
    c4.append(pulsePrim, pulseSub, pulseStrip);
    grid.appendChild(c4);

    section.appendChild(grid);

    // === Expandable Match Stats Splits & Match Log Panel ===
    if (state.expandMatches && seasonSummary && seasonRows.length) {
      const panel = document.createElement('div');
      panel.className = 'brief-expand-panel';

      const topRow = document.createElement('div');
      topRow.className = 'expand-top-row';
      const pTitle = document.createElement('strong');
      pTitle.textContent = `${activeSeason === 'all' ? 'All Seasons' : activeSeason} Breakdown — ${seasonRows.length} Matches (${seasonSummary.bat.innings} bat inn, ${seasonSummary.bat.notOuts} NO · ${seasonSummary.bowl.overs} ov bowled)`;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'link-btn';
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', () => handlers.onToggleMatches());
      topRow.append(pTitle, closeBtn);
      panel.appendChild(topRow);

      // Per-Team Splits
      const byTeam = new Map();
      for (const m of seasonRows) {
        const tm = String(m.team || 'Unknown Team').trim();
        if (!byTeam.has(tm)) byTeam.set(tm, []);
        byTeam.get(tm).push(m);
      }
      if (byTeam.size > 0) {
        const tLbl = document.createElement('span');
        tLbl.className = 'section-label';
        tLbl.textContent = 'Team Splits';
        panel.appendChild(tLbl);
        const tGrid = document.createElement('div');
        tGrid.className = 'team-splits-grid';
        for (const [tm, rows] of byTeam.entries()) {
          const ts = computeMatchSummary(rows);
          const card = document.createElement('div');
          card.className = 'team-split-card';
          const nameEl = document.createElement('div');
          nameEl.className = 'drill-name';
          nameEl.textContent = `${tm} (${rows.length} games)`;
          const bLine = document.createElement('div');
          bLine.className = 'kpi-sub';
          bLine.textContent = `Bat: ${ts.bat.runs} runs · ${ts.bat.innings} inn (${ts.bat.notOuts} NO) · Avg ${ts.bat.avg !== null ? ts.bat.avg.toFixed(1) : '—'} · SR ${ts.bat.sr !== null ? ts.bat.sr.toFixed(0) : '—'} · HS ${ts.bat.hs}`;
          const wLine = document.createElement('div');
          wLine.className = 'kpi-sub';
          wLine.textContent = `Bowl: ${ts.bowl.wickets} wkts · ${ts.bowl.overs} ov · Avg ${ts.bowl.avg !== null ? ts.bowl.avg.toFixed(1) : '—'} · Econ ${ts.bowl.econ !== null ? ts.bowl.econ.toFixed(2) : '—'} · Best ${ts.bowl.best}`;
          card.append(nameEl, bLine, wLine);
          tGrid.appendChild(card);
        }
        panel.appendChild(tGrid);
      }

      // Dismissal Breakdown chips (clickable when batting clips match those dismissal dates)
      const dismEntries = Object.entries(seasonSummary.bat.dismissals).sort((a, b) => b[1] - a[1]);
      if (dismEntries.length) {
        const dLbl = document.createElement('span');
        dLbl.className = 'section-label';
        dLbl.textContent = 'Dismissal Breakdown';
        panel.appendChild(dLbl);
        const dStrip = document.createElement('div');
        dStrip.className = 'mini-strip';
        for (const [lbl, count] of dismEntries) {
          const dHit = findClipsForDismissal({
            clips: state.workspace?.clips || [],
            matches: seasonRows,
            dismissalLabel: lbl
          });
          if (dHit) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'mini-chip mini-chip-link';
            chip.textContent = `${lbl}: ${count} · ${dHit.count} bat →`;
            chip.title = `Open batting footage from ${dHit.dateKey} (${lbl} dismissal)`;
            chip.addEventListener('click', () => {
              handlers.onJumpStatToVideo?.({
                playerName: state.selectedPlayer,
                dateKey: dHit.dateKey,
                discipline: 'batting',
                clipId: dHit.clipIds[0] || '',
                contextLabel: `${lbl} dismissal · ${dHit.dateKey}`
              });
            });
            dStrip.appendChild(chip);
          } else {
            const chip = document.createElement('span');
            chip.className = 'mini-chip';
            chip.textContent = `${lbl}: ${count}`;
            dStrip.appendChild(chip);
          }
        }
        panel.appendChild(dStrip);
      }

      // Match Log Table with accessible scroll region & Video bridge column
      const tblWrap = document.createElement('div');
      tblWrap.className = 'match-table-wrap';
      tblWrap.tabIndex = 0;
      tblWrap.setAttribute('role', 'region');
      tblWrap.setAttribute('aria-label', 'Player match log');
      const tbl = document.createElement('table');
      tbl.className = 'match-table';
      tbl.innerHTML = '<thead><tr><th>Date</th><th>Team</th><th>Opponent</th><th>Batting</th><th>Dismissal</th><th>Bowling</th><th>Video</th></tr></thead>';
      const tbody = document.createElement('tbody');
      for (const m of seasonRows) {
        const tr = document.createElement('tr');
        const cells = [
          m.match_date || '',
          m.team || '',
          m.opponent || '',
          formatBattingLine(m) || '—',
          m.batted ? (m.not_out ? 'Not Out' : (formatDismissalLabel(m.dismissal_type) || 'Out')) : '—',
          formatBowlingLine(m) || '—'
        ];
        for (const val of cells) {
          const td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        }
        const tdV = document.createElement('td');
        const mHit = findClipsForStat({
          clipIndex: playerClipIndex,
          playerName: state.selectedPlayer,
          matchDate: m.match_date,
          discipline: m.batted && !m.bowled ? 'batting' : (!m.batted && m.bowled ? 'bowling' : 'all')
        });
        if (mHit && (mHit.matchKind === 'exact' || mHit.matchKind === 'nearby')) {
          const vBtn = document.createElement('button');
          vBtn.type = 'button';
          vBtn.className = `video-bridge-btn ${mHit.matchKind === 'exact' ? 'exact' : 'nearby'}`;
          vBtn.textContent = `${mHit.label} →`;
          vBtn.title = `Open ${mHit.dateKey} clips in Studio`;
          vBtn.addEventListener('click', () => {
            handlers.onJumpStatToVideo?.({
              playerName: state.selectedPlayer,
              dateKey: mHit.dateKey,
              discipline: mHit.discipline,
              clipId: mHit.firstClipId,
              contextLabel: `${state.selectedPlayer} vs ${m.opponent || 'Match'} · ${mHit.dateKey}`
            });
          });
          tdV.appendChild(vBtn);
        } else {
          tdV.textContent = '—';
          tdV.style.color = 'var(--subtle)';
        }
        tr.appendChild(tdV);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      panel.appendChild(tblWrap);
      section.appendChild(panel);
    }
  }

  // Expandable Editable Training Plan Panel (accessible even when KPI brief is collapsed)
  if (state.expandTrainingPlan) {
    section.appendChild(renderTrainingPlanPanel(state, audience, handlers));
  }

  // Expandable Session Recordings Panel (Voiceovers & Screen Records)
  if (state.expandRecordings) {
    const rPanel = document.createElement('div');
    rPanel.className = 'brief-expand-panel';
    const rTop = document.createElement('div');
    rTop.className = 'expand-top-row';
    const rTitle = document.createElement('strong');
    rTitle.textContent = state.selectedDate && state.selectedDate !== 'all'
      ? `Recordings — ${state.selectedDate} (${sessionRecordingsAll.length})`
      : `Recordings (${sessionRecordingsAll.length})`;
    const rClose = document.createElement('button');
    rClose.type = 'button';
    rClose.className = 'link-btn';
    rClose.textContent = 'Close';
    rClose.addEventListener('click', () => handlers.onToggleRecordings?.());
    rTop.append(rTitle, rClose);
    rPanel.appendChild(rTop);
    rPanel.appendChild(renderRecordingsList({
      recordings: sessionRecordingsAll,
      audience,
      showClipLink: true,
      emptyText: 'No voiceovers or screen recordings saved yet. Record one from the video toolbar below.',
      onJumpToClip: (clipId) => handlers.onJumpToClip?.(clipId, ''),
      onToggleVisibility: handlers.onToggleRecordingVisibility,
      onDelete: handlers.onDeleteRecording,
      onToast: handlers.onToast
    }));
    section.appendChild(rPanel);
  }

  // Expandable Session Summary Panel (accessible even when KPI brief is collapsed)
  if (state.expandSummary) {
    const sumPanel = renderSessionSummaryPanel(state, handlers, summarySessions, activeSession, allNotesDates, targetNotesDate);
    if (sumPanel) section.appendChild(sumPanel);
  }

  // Expandable Session Notes Panel (accessible even when KPI brief is collapsed)
  if (state.expandSessionNotes && audience.canSeeSessionNotes) {
    const nPanel = document.createElement('div');
    nPanel.className = 'brief-expand-panel';

    const nTop = document.createElement('div');
    nTop.className = 'expand-top-row';
    const nLeft = document.createElement('div');
    nLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const nTitle = document.createElement('strong');
    nTitle.textContent = 'Session Notes';
    const dateSel = document.createElement('select');
    dateSel.className = 'mini-select';
    dateSel.setAttribute('aria-label', 'Session date for notes');
    for (const dk of allNotesDates) {
      const o = document.createElement('option');
      o.value = dk;
      o.textContent = dk;
      if (dk === targetNotesDate) o.selected = true;
      dateSel.appendChild(o);
    }
    dateSel.addEventListener('change', () => handlers.onSelectNotesDate(dateSel.value));
    nLeft.append(nTitle, dateSel);

    const nClose = document.createElement('button');
    nClose.type = 'button';
    nClose.className = 'link-btn';
    nClose.textContent = 'Close';
    nClose.addEventListener('click', () => handlers.onToggleSessionNotes());
    nTop.append(nLeft, nClose);
    nPanel.appendChild(nTop);

    const legacySessionNotes = [];
    const sMeta = notesSessionRec?.sessionMeta || {};
    if (String(sMeta.plan || '').trim()) {
      legacySessionNotes.push({ label: 'Session Plan', text: String(sMeta.plan).trim(), frameIdx: null });
    }
    if (String(sMeta.outcomes || '').trim()) {
      legacySessionNotes.push({ label: 'Session Outcomes', text: String(sMeta.outcomes).trim(), frameIdx: null });
    }

    const thread = renderCommentThread({
      comments: sessionComments,
      legacyNotes: legacySessionNotes,
      emptyText: `No session notes for ${targetNotesDate} yet.`,
      placeholder: `Write a note for session ${targetNotesDate}...`,
      onAdd: async ({ author, text }) => {
        const next = [
          ...sessionComments,
          {
            id: createCommentId(),
            author,
            text,
            frameIdx: null,
            timestampSec: null,
            createdAt: new Date().toISOString()
          }
        ];
        await handlers.onSaveSessionComments(targetNotesDate, notesSessionRec, next);
      },
      onEdit: async (commentId, newText) => {
        const next = sessionComments.map((c) => (c.id === commentId
          ? { ...c, text: newText, editedAt: new Date().toISOString() }
          : c));
        await handlers.onSaveSessionComments(targetNotesDate, notesSessionRec, next);
      },
      onDelete: async (commentId) => {
        const next = sessionComments.filter((c) => c.id !== commentId);
        await handlers.onSaveSessionComments(targetNotesDate, notesSessionRec, next);
      }
    });
    nPanel.appendChild(thread.element);
    section.appendChild(nPanel);
  }

  // Expandable Message Player Panel (accessible even when KPI brief is collapsed)
  if (state.expandPlayerMessage && audience.canMessagePlayer) {
    const targetMsgDate = state.playerMessageDate && allNotesDates.includes(state.playerMessageDate)
      ? state.playerMessageDate
      : targetNotesDate;
    const msgSessionRec = (state.workspace?.coachingSessions || []).find(
      (s) => (s.sessionMeta?.dateKey || s.dateKey) === targetMsgDate
    ) || null;
    const msgCtx = gatherSessionMessageContext({
      playerName: state.selectedPlayer,
      dateKey: targetMsgDate,
      sessionRec: msgSessionRec,
      clips: state.workspace?.clips || [],
      activeDrills: state.workspace?.trainingPlan || [],
      discipline: state.discipline
    });

    const mPanel = document.createElement('div');
    mPanel.className = 'brief-expand-panel';

    const mTop = document.createElement('div');
    mTop.className = 'expand-top-row';
    const mLeft = document.createElement('div');
    mLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const mTitle = document.createElement('strong');
    mTitle.textContent = 'Message Player';

    const mDateSel = document.createElement('select');
    mDateSel.className = 'mini-select';
    mDateSel.setAttribute('aria-label', 'Session date for player message');
    for (const dk of allNotesDates) {
      const o = document.createElement('option');
      o.value = dk;
      o.textContent = dk;
      if (dk === targetMsgDate) o.selected = true;
      mDateSel.appendChild(o);
    }
    mDateSel.addEventListener('change', () => handlers.onSelectMessageDate(mDateSel.value));

    const styleSeg = document.createElement('div');
    styleSeg.className = 'segmented';
    for (const [val, lbl] of [['short', 'Short Text'], ['full', 'Full Recap']]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `seg-btn${state.playerMessageStyle === val ? ' active' : ''}`;
      b.textContent = lbl;
      b.addEventListener('click', () => handlers.onSelectMessageStyle(val));
      styleSeg.appendChild(b);
    }
    mLeft.append(mTitle, mDateSel, styleSeg);

    const mClose = document.createElement('button');
    mClose.type = 'button';
    mClose.className = 'link-btn';
    mClose.textContent = 'Close';
    mClose.addEventListener('click', () => handlers.onTogglePlayerMessage());
    mTop.append(mLeft, mClose);
    mPanel.appendChild(mTop);

    const srcParts = [];
    if (msgCtx.hasSummary) srcParts.push('Session Summary');
    if (msgCtx.sessionNoteCount) srcParts.push(`${msgCtx.sessionNoteCount} session ${msgCtx.sessionNoteCount === 1 ? 'note' : 'notes'}`);
    if (msgCtx.clipNoteCount) srcParts.push(`${msgCtx.clipNoteCount} clip ${msgCtx.clipNoteCount === 1 ? 'note' : 'notes'}`);
    if (msgCtx.drillCount) srcParts.push(`${msgCtx.drillCount} ${msgCtx.drillCount === 1 ? 'drill' : 'drills'}`);
    const srcLine = document.createElement('div');
    srcLine.className = 'finding-meta';
    srcLine.textContent = srcParts.length
      ? `Sources: ${srcParts.join(' · ')}`
      : 'Sources: None yet — add Clip Notes or Session Notes to personalize.';
    mPanel.appendChild(srcLine);

    const ta = document.createElement('textarea');
    ta.className = 'player-msg-editor';
    ta.rows = state.playerMessageStyle === 'full' ? 10 : 6;
    ta.value = state.playerMessageDraft || '';
    ta.placeholder = 'Draft message to copy or share with the player...';
    ta.addEventListener('input', () => handlers.onEditPlayerMessage(ta.value));
    mPanel.appendChild(ta);

    const actRow = document.createElement('div');
    actRow.className = 'player-msg-actions';

    const leftActs = document.createElement('div');
    leftActs.className = 'btn-group';
    const rebuildBtn = document.createElement('button');
    rebuildBtn.type = 'button';
    rebuildBtn.className = 'btn';
    rebuildBtn.textContent = 'Rebuild from Notes';
    rebuildBtn.addEventListener('click', () => handlers.onRebuildPlayerMessage());

    const aiBtn = document.createElement('button');
    aiBtn.type = 'button';
    aiBtn.className = 'btn';
    aiBtn.textContent = state.playerMessageBusy ? 'Generating...' : 'Regenerate with AI';
    aiBtn.disabled = Boolean(state.playerMessageBusy);
    aiBtn.addEventListener('click', () => handlers.onRegeneratePlayerMessageAI());
    leftActs.append(rebuildBtn, aiBtn);

    const rightActs = document.createElement('div');
    rightActs.className = 'btn-group';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-primary';
    copyBtn.textContent = 'Copy Message';
    copyBtn.addEventListener('click', () => handlers.onCopyText(state.playerMessageDraft, 'Player message copied'));
    rightActs.appendChild(copyBtn);

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'btn';
      shareBtn.textContent = 'Share';
      shareBtn.addEventListener('click', () => handlers.onSharePlayerMessage());
      rightActs.appendChild(shareBtn);
    }

    actRow.append(leftActs, rightActs);
    mPanel.appendChild(actRow);
    section.appendChild(mPanel);
  }

  // Recent Clips Filmstrip (always visible even when brief is collapsed)
  const stripWrap = document.createElement('div');
  stripWrap.className = 'filmstrip-wrap';
  const stripHead = document.createElement('div');
  stripHead.className = 'filmstrip-head';
  const stripLbl = document.createElement('span');
  stripLbl.className = 'section-label';
  stripLbl.textContent = state.selectedDate && state.selectedDate !== 'all'
    ? `Clips (${state.filteredClips.length}) · ${state.selectedDate}`
    : `Clips (${state.filteredClips.length})`;
  stripHead.appendChild(stripLbl);

  const batchControls = document.createElement('div');
  batchControls.className = 'btn-group';
  const batch = state.batchAi || {};
  if (!audience.canRunAi) {
    // Hidden for Coach View and Player View
  } else if (batch.active) {
    const progPill = document.createElement('span');
    progPill.className = 'pill pill-accent';
    progPill.textContent = `AI Batch ${batch.current}/${batch.total}${batch.status ? ` · ${batch.status}` : ''}`;
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'btn btn-active';
    stopBtn.textContent = batch.stopRequested ? 'Stopping...' : 'Stop';
    stopBtn.disabled = Boolean(batch.stopRequested);
    stopBtn.addEventListener('click', () => handlers.onStopBatchAI?.());
    batchControls.append(progPill, stopBtn);
  } else if (state.filteredClips.length > 0) {
    const eligibleAll = state.filteredClips.filter((c) => !c.framesArchived);
    const unanalyzedCount = eligibleAll.filter((c) => !c.hasAnalysis).length;
    if (unanalyzedCount > 0) {
      const runUnBtn = document.createElement('button');
      runUnBtn.type = 'button';
      runUnBtn.className = 'btn btn-primary';
      runUnBtn.textContent = `Analyze Unanalyzed (${unanalyzedCount})`;
      runUnBtn.disabled = Boolean(state.aiBusyClipId) || Boolean(state.aiSessionBusy);
      runUnBtn.addEventListener('click', () => handlers.onRunBatchAI?.('unanalyzed'));
      batchControls.appendChild(runUnBtn);
    }
    if (eligibleAll.length > 0) {
      const rerunAllBtn = document.createElement('button');
      rerunAllBtn.type = 'button';
      rerunAllBtn.className = 'btn';
      rerunAllBtn.textContent = `Re-run All (${eligibleAll.length})`;
      rerunAllBtn.disabled = Boolean(state.aiBusyClipId) || Boolean(state.aiSessionBusy);
      rerunAllBtn.addEventListener('click', () => handlers.onRunBatchAI?.('all'));
      batchControls.appendChild(rerunAllBtn);
    }

    let targetSummaryDate = '';
    if (state.selectedDate && state.selectedDate !== 'all') {
      targetSummaryDate = state.selectedDate;
    } else {
      const uniqFilteredDates = Array.from(
        new Set(state.filteredClips.map((c) => c.dateKey).filter((d) => d && d !== 'unknown'))
      );
      targetSummaryDate = uniqFilteredDates.length === 1
        ? uniqFilteredDates[0]
        : (state.availableDates[0] || '');
    }
    if (targetSummaryDate) {
      const analyzedForDate = (state.workspace?.clips || []).filter(
        (c) => c.dateKey === targetSummaryDate && c.hasAnalysis && c.report && !c.report._framesOnly
      ).length;
      const hasSavedSummary = (state.workspace?.coachingSessions || []).some(
        (s) => (s.sessionMeta?.dateKey || s.dateKey) === targetSummaryDate && Boolean(s.sessionMeta?.aiSummary)
      );
      const genSumBtn = document.createElement('button');
      genSumBtn.type = 'button';
      genSumBtn.className = `btn${(!hasSavedSummary && analyzedForDate > 0 && unanalyzedCount === 0) ? ' btn-primary' : ''}`;
      genSumBtn.textContent = state.aiSessionBusy
        ? (state.aiSessionStatus || 'Summarizing...')
        : (hasSavedSummary ? 'Update Summary' : 'Generate Summary');
      genSumBtn.disabled = Boolean(state.aiSessionBusy) || Boolean(state.aiBusyClipId) || analyzedForDate === 0;
      genSumBtn.title = analyzedForDate > 0
        ? `${hasSavedSummary ? 'Regenerate' : 'Generate'} Session Summary for ${targetSummaryDate} (${analyzedForDate} analyzed clip${analyzedForDate === 1 ? '' : 's'})`
        : `Analyze at least one clip in ${targetSummaryDate} first`;
      genSumBtn.addEventListener('click', () => handlers.onGenerateSessionSummary?.(targetSummaryDate));
      batchControls.appendChild(genSumBtn);
    }

    if (eligibleAll.length > 0) {
      const autoLbl = document.createElement('label');
      autoLbl.className = 'split-check-label';
      const autoChk = document.createElement('input');
      autoChk.type = 'checkbox';
      autoChk.checked = state.batchAutoSummary !== false;
      autoChk.addEventListener('change', () => handlers.onToggleBatchAutoSummary?.(autoChk.checked));
      autoLbl.append(autoChk, document.createTextNode('Auto-update summary'));
      batchControls.appendChild(autoLbl);
    }
  }
  if (batchControls.children.length) stripHead.appendChild(batchControls);
  stripWrap.appendChild(stripHead);

  if (!state.filteredClips.length) {
    const emp = document.createElement('div');
    emp.className = 'empty-box';
    emp.textContent = state.loadingWorkspace
      ? 'Loading player clips...'
      : 'No clips match the current filters.';
    stripWrap.appendChild(emp);
  } else {
    const viewport = document.createElement('div');
    viewport.className = 'filmstrip-viewport';

    const strip = document.createElement('div');
    strip.className = 'filmstrip';
    for (const clip of state.filteredClips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const roleCls = clip.role === 'bowling' ? 'role-bowling' : 'role-batting';
      const isBatchRunning = Boolean(batch.active && batch.currentClipId === clip.id);
      btn.className = `clip-tile ${roleCls}${clip.id === state.activeClipId ? ' active' : ''}${isBatchRunning ? ' ai-running' : ''}`;

      const thumb = document.createElement('div');
      thumb.className = 'clip-thumb';
      if (clip.thumbnail) {
        const img = document.createElement('img');
        img.src = clip.thumbnail;
        img.alt = clip.clipType || 'Clip';
        img.loading = 'lazy';
        thumb.appendChild(img);
      } else {
        thumb.textContent = 'No thumbnail';
      }

      const body = document.createElement('div');
      body.className = 'clip-tile-body';
      const ct = document.createElement('div');
      ct.className = 'clip-tile-title';
      ct.textContent = clip.clipType || (clip.role === 'bowling' ? 'Bowling Clip' : 'Batting Clip');

      const metaRow = document.createElement('div');
      metaRow.className = 'clip-tile-meta';
      const dt = document.createElement('span');
      dt.textContent = clip.dateKey;
      const rightGroup = document.createElement('span');
      rightGroup.style.cssText = 'display:inline-flex; align-items:center; gap:4px;';
      if (isBatchRunning) {
        const aiRunBadge = document.createElement('span');
        aiRunBadge.className = 'pill pill-accent';
        aiRunBadge.textContent = 'AI...';
        rightGroup.appendChild(aiRunBadge);
      }
      if (clip.commentCount > 0) {
        const cBadge = document.createElement('span');
        cBadge.className = 'pill pill-comment';
        cBadge.textContent = `${clip.commentCount} ${clip.commentCount === 1 ? 'note' : 'notes'}`;
        rightGroup.appendChild(cBadge);
      }
      const rightMeta = document.createElement('span');
      if (clip.rating !== null) {
        rightMeta.className = 'pill';
        rightMeta.textContent = clip.rating.toFixed(1);
      } else if (clip.footwork) {
        rightMeta.className = 'pill';
        rightMeta.textContent = clip.footwork;
      } else {
        rightMeta.textContent = clip.hasAnalysis ? 'Analyzed' : 'Frames';
      }
      rightGroup.appendChild(rightMeta);
      metaRow.append(dt, rightGroup);
      body.append(ct, metaRow);
      btn.append(thumb, body);
      btn.addEventListener('click', () => {
        savedFilmstripScroll = { player: state.selectedPlayer || '', left: strip.scrollLeft };
        handlers.onSelectClip(clip.id);
      });
      strip.appendChild(btn);
    }

    const leftArrow = document.createElement('button');
    leftArrow.type = 'button';
    leftArrow.className = 'filmstrip-nav-btn left hidden';
    leftArrow.textContent = '‹';
    leftArrow.setAttribute('aria-label', 'Scroll clips left');
    leftArrow.title = 'Scroll clips left';

    const rightArrow = document.createElement('button');
    rightArrow.type = 'button';
    rightArrow.className = 'filmstrip-nav-btn right hidden';
    rightArrow.textContent = '›';
    rightArrow.setAttribute('aria-label', 'Scroll clips right');
    rightArrow.title = 'Scroll clips right';

    const updateArrows = () => {
      const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
      const canLeft = strip.scrollLeft > 2;
      const canRight = maxScroll > 2 && strip.scrollLeft < maxScroll - 2;
      leftArrow.classList.toggle('hidden', !canLeft);
      rightArrow.classList.toggle('hidden', !canRight);
    };

    const scrollByStep = (dir) => {
      const step = Math.max(392, Math.round(strip.clientWidth * 0.75));
      strip.scrollBy({ left: dir * step, behavior: 'smooth' });
    };

    leftArrow.addEventListener('click', (ev) => {
      ev.stopPropagation();
      scrollByStep(-1);
    });
    rightArrow.addEventListener('click', (ev) => {
      ev.stopPropagation();
      scrollByStep(1);
    });

    strip.addEventListener('scroll', () => {
      savedFilmstripScroll = { player: state.selectedPlayer || '', left: strip.scrollLeft };
      updateArrows();
    }, { passive: true });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => updateArrows());
      ro.observe(strip);
    }

    viewport.append(leftArrow, strip, rightArrow);
    stripWrap.appendChild(viewport);

    requestAnimationFrame(() => {
      if (savedFilmstripScroll.player === (state.selectedPlayer || '') && savedFilmstripScroll.left > 0) {
        const prevBehavior = strip.style.scrollBehavior;
        strip.style.scrollBehavior = 'auto';
        strip.scrollLeft = savedFilmstripScroll.left;
        strip.style.scrollBehavior = prevBehavior;
      }
      updateArrows();
    });
  }

  section.appendChild(stripWrap);
  container.appendChild(section);
}
