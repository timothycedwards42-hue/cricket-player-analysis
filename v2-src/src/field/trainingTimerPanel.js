import {
  TTP_CATEGORY_META,
  TTP_KIT_META,
  inferDrillKitLevel,
  analyzeSessionKitFlow,
  TTP_VENUE_LABELS,
  TTP_LEVEL_LABELS
} from '../data/teamDrillLibrary.js';
import { confirmDialog } from '../ui/dialogs.js';
import { buildDrillVisualAid } from '../ui/drillDiagrams.js';
import { getActiveRotationRound, shortPlayerLabel, formatMmSs } from '../data/netRotationEngine.js';

const TIMER_STORAGE_KEY = 'cpa_v2_field_timer_state';

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function getTodayISO() {
  return new Date().toISOString().slice(0, 10);
}

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function readTimerStorage() {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeTimerStorage(data) {
  try {
    localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

function pickInitialTeam(teams, preferredName = '') {
  if (!Array.isArray(teams) || !teams.length) return null;
  if (preferredName) {
    const needle = String(preferredName).trim().toLowerCase();
    const match = teams.find((t) => t && String(t.name || '').trim().toLowerCase() === needle);
    if (match) return match;
  }
  const favWithSessions = teams.find((t) => t?.isFavorite && t.trainingSessions?.length);
  if (favWithSessions) return favWithSessions;
  const anyWithSessions = teams.find((t) => t?.trainingSessions?.length);
  if (anyWithSessions) return anyWithSessions;
  const fav = teams.find((t) => t?.isFavorite);
  return fav || teams[0];
}

function createQuickSession() {
  return {
    id: makeId('sess'),
    date: getTodayISO(),
    title: 'Field Training Session',
    venue: 'oval',
    level: 'youth',
    targetMin: 60,
    prepNotes: '',
    reviewNotes: '',
    attendance: [],
    modules: [
      {
        id: makeId('mod'),
        title: 'Warm-Up & Movement',
        category: 'fitness',
        durationMin: 10,
        players: 'Full squad',
        equipment: 'Cones, balls',
        setup: 'Dynamic mobility, short sprints, light throwing pairs.',
        cues: 'Smooth footwork, loud calls, soft hands.',
        done: false
      },
      {
        id: makeId('mod'),
        title: 'Technical Skill Block',
        category: 'batting',
        durationMin: 30,
        players: 'Groups / Nets',
        equipment: 'Stumps, bats, cones',
        setup: 'Focused batting and bowling skill repetitions.',
        cues: 'Head still at contact, target hitting, balance.',
        done: false
      },
      {
        id: makeId('mod'),
        title: 'Fielding & Game Scenarios',
        category: 'fielding',
        durationMin: 20,
        players: 'Full squad',
        equipment: 'Cones, stumps, balls',
        setup: 'Catching, ground fielding, direct-hit relay.',
        cues: 'Low base, two-handed pick-up, sharp release.',
        done: false
      }
    ]
  };
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const notes = [660, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const startAt = ctx.currentTime + idx * 0.16;
        gain.gain.setValueAtTime(0.001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.15);
      });
      setTimeout(() => {
        ctx.close?.().catch?.(() => {});
      }, 600);
    }
  } catch {}
  try {
    navigator.vibrate?.([140, 80, 140]);
  } catch {}
}

export function createTrainingTimerPanel(container, { getState, onSaveSessionUpdate, onDeleteSession, onToast } = {}) {
  const saved = readTimerStorage();
  const local = {
    teamName: String(saved.teamName || ''),
    sessionId: String(saved.sessionId || ''),
    activeIdx: Math.max(0, Number(saved.activeIdx || 0)),
    remainingSec: Number.isFinite(Number(saved.remainingSec)) ? Math.max(0, Number(saved.remainingSec)) : null,
    running: Boolean(saved.running),
    endAtMs: Number.isFinite(Number(saved.endAtMs)) ? Number(saved.endAtMs) : 0,
    autoNext: Boolean(saved.autoNext),
    chimeOn: saved.chimeOn !== false,
    wakeOn: Boolean(saved.wakeOn),
    addingDrill: false,
    attendanceOpen: false,
    prepNotesOpen: false,
    activeDetailOpen: true,
    expandedDrillIds: new Set(),
    reviewDraft: null,
    reviewSessionId: ''
  };

  let tickTimer = null;
  let wakeLock = null;
  let clockEl = null;
  let progressEl = null;
  let totalRemEl = null;
  let startBtnEl = null;
  let activeSubEl = null;
  let padUpBannerEl = null;
  let liveRotCardEl = null;

  function persist() {
    writeTimerStorage({
      teamName: local.teamName,
      sessionId: local.sessionId,
      activeIdx: local.activeIdx,
      remainingSec: getEffectiveRemainingSec(),
      running: local.running,
      endAtMs: local.endAtMs,
      autoNext: local.autoNext,
      chimeOn: local.chimeOn,
      wakeOn: local.wakeOn
    });
  }

  function getSelectedTeamAndSession() {
    const st = getState?.() || {};
    const teams = st.teams || [];
    const desired = st.activeTeamName || local.teamName;
    const team = pickInitialTeam(teams, desired);
    if (team && team.name !== local.teamName) {
      local.teamName = team.name;
      local.sessionId = '';
      local.activeIdx = 0;
      local.remainingSec = null;
      local.running = false;
      local.endAtMs = 0;
      persist();
      ensureInterval();
      syncWakeLock();
    }
    const sessions = Array.isArray(team?.trainingSessions) ? team.trainingSessions : [];
    let session = sessions.find((s) => s && s.id === local.sessionId) || null;
    if (!session && sessions.length) {
      session = sessions[0];
      local.sessionId = session.id;
      local.activeIdx = 0;
      local.remainingSec = null;
      local.running = false;
      local.endAtMs = 0;
    }
    const modules = Array.isArray(session?.modules) ? session.modules : [];
    if (local.activeIdx >= modules.length) {
      local.activeIdx = Math.max(0, modules.length - 1);
    }
    const activeMod = modules[local.activeIdx] || null;
    if (local.remainingSec === null && activeMod) {
      local.remainingSec = Math.max(60, (Number(activeMod.durationMin) || 10) * 60);
    }
    return { teams, team, sessions, session, modules, activeMod };
  }

  function getEffectiveRemainingSec() {
    if (local.running && local.endAtMs > 0) {
      return Math.max(0, Math.ceil((local.endAtMs - Date.now()) / 1000));
    }
    return Math.max(0, Number(local.remainingSec || 0));
  }

  function getDrillDurationSec(mod) {
    return Math.max(60, Math.round((Number(mod?.durationMin) || 10) * 60));
  }

  async function syncWakeLock() {
    const wantLock = local.wakeOn && local.running && document.visibilityState === 'visible';
    if (wantLock && !wakeLock && 'wakeLock' in navigator) {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } catch {
        wakeLock = null;
      }
    } else if (!wantLock && wakeLock) {
      try {
        await wakeLock.release();
      } catch {}
      wakeLock = null;
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible') {
      if (local.running && local.endAtMs > 0 && Date.now() >= local.endAtMs) {
        onDrillFinished();
      }
      syncWakeLock();
      updateClockReadout();
    }
  }
  document.addEventListener('visibilitychange', handleVisibilityChange);

  function stopInterval() {
    if (tickTimer) {
      window.clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function ensureInterval() {
    if (local.running && !tickTimer) {
      tickTimer = window.setInterval(() => {
        if (!local.running) {
          stopInterval();
          return;
        }
        const rem = getEffectiveRemainingSec();
        if (rem <= 0) {
          onDrillFinished();
          return;
        }
        updateClockReadout();
      }, 250);
    } else if (!local.running) {
      stopInterval();
    }
  }

  function onDrillFinished() {
    const { modules } = getSelectedTeamAndSession();
    local.running = false;
    local.endAtMs = 0;
    local.remainingSec = 0;
    if (local.chimeOn) playChime();

    if (local.autoNext && local.activeIdx < modules.length - 1) {
      local.activeIdx += 1;
      const nextMod = modules[local.activeIdx];
      local.remainingSec = getDrillDurationSec(nextMod);
      local.running = true;
      local.endAtMs = Date.now() + local.remainingSec * 1000;
      onToast?.(`Next drill: ${nextMod.title || 'Drill'}`);
    } else {
      onToast?.('Drill timer complete');
    }
    persist();
    ensureInterval();
    syncWakeLock();
    render();
  }

  function updateClockReadout() {
    if (!clockEl) return;
    const { modules, activeMod } = getSelectedTeamAndSession();
    const rem = getEffectiveRemainingSec();
    const dur = getDrillDurationSec(activeMod);
    const pct = dur > 0 ? Math.min(100, Math.max(0, ((dur - rem) / dur) * 100)) : 0;
    const urgent = rem > 0 && rem <= 30;

    clockEl.textContent = formatClock(rem);
    clockEl.classList.toggle('running', local.running && !urgent);
    clockEl.classList.toggle('urgent', urgent);

    if (progressEl) {
      progressEl.style.width = `${pct.toFixed(1)}%`;
      progressEl.classList.toggle('urgent', urgent);
    }
    if (totalRemEl) {
      let restSec = rem;
      for (let i = local.activeIdx + 1; i < modules.length; i++) {
        if (!modules[i]?.done) restSec += getDrillDurationSec(modules[i]);
      }
      totalRemEl.textContent = `${formatClock(restSec)} left total`;
    }
    if (startBtnEl) {
      startBtnEl.textContent = local.running ? 'Pause' : (rem === 0 ? 'Restart' : 'Start');
    }
    if (activeSubEl && modules.length) {
      activeSubEl.textContent = `Drill ${local.activeIdx + 1} of ${modules.length}`;
    }
    if (padUpBannerEl) {
      const kitFlow = analyzeSessionKitFlow(modules);
      const nextMod = modules[local.activeIdx + 1] || null;
      if (nextMod && kitFlow.padUpPromptIndices.has(local.activeIdx)) {
        const leadMin = Number(nextMod?.rotationPlan?.padUpLeadMin) || 3;
        const triggerNow = rem <= leadMin * 60;
        const namedFirst = nextMod?.rotationPlan?.preBlockPadUp?.length
          ? nextMod.rotationPlan.preBlockPadUp.map(shortPlayerLabel).join(', ')
          : 'Pair 1 (2–4 batters)';
        padUpBannerEl.style.display = 'block';
        padUpBannerEl.classList.toggle('padup-now', triggerNow);
        padUpBannerEl.textContent = triggerNow
          ? `ON-DECK PAD-UP NOW (${leadMin}m): Send ${namedFirst} to pad up for "${nextMod.title}"!`
          : `Next up is Full Kit ("${nextMod.title}") — alert triggers at 0${leadMin}:00 left to send ${namedFirst} to pad up.`;
      } else {
        padUpBannerEl.style.display = 'none';
      }
    }
    if (liveRotCardEl) {
      const plan = activeMod?.rotationPlan;
      if (plan?.rounds?.length) {
        const elapsed = Math.max(0, dur - rem);
        const cur = getActiveRotationRound(plan, elapsed);
        if (cur) {
          const r = cur.round;
          const leadM = Number(plan.padUpLeadMin) || 3;
          const batTxt = r.battingAssignments.map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`).join(' · ');
          const padTxt = r.padUpNext.length
            ? (cur.padUpNowUrgent
                ? `SEND NOW (${leadM}m left): ${r.padUpNext.map(shortPlayerLabel).join(', ')}`
                : `${r.padUpTriggerLabel ? `At ${r.padUpTriggerLabel}: ` : ''}${r.padUpNext.map(shortPlayerLabel).join(', ')}`)
            : 'Final round (strip pads in debrief)';
          const bowlTxt = r.bowlingAssignments
            .filter((a) => a.bowlers.length)
            .map((a) => (plan.mode === 'pairs' ? a.bowlers.map(shortPlayerLabel).join(', ') : `${a.station}: ${a.bowlers.map(shortPlayerLabel).join(', ')}`))
            .join(' · ') || '—';
          const stripTxt = r.stripPads.length ? r.stripPads.map(shortPlayerLabel).join(', ') : '';
          liveRotCardEl.style.display = 'flex';
          liveRotCardEl.innerHTML = '';
          const hd = document.createElement('div');
          hd.className = 'live-rot-head';
          const hL = document.createElement('span');
          hL.textContent = `ROUND ${r.roundNum} OF ${cur.totalRounds}`;
          const hR = document.createElement('span');
          hR.className = 'pill pill-accent';
          hR.textContent = `${formatMmSs(cur.remainingInRoundSec)} left in round`;
          hd.append(hL, hR);
          liveRotCardEl.appendChild(hd);

          const addRow = (lbl, val, cls) => {
            const row = document.createElement('div');
            row.className = 'live-rot-row';
            const lEl = document.createElement('span');
            lEl.className = 'live-rot-lbl';
            lEl.textContent = lbl;
            const vEl = document.createElement('span');
            vEl.className = cls;
            vEl.textContent = val;
            row.append(lEl, vEl);
            liveRotCardEl.appendChild(row);
          };
          addRow('Batting Now', batTxt, 'live-rot-bat');
          addRow(cur.padUpNowUrgent ? 'PAD UP NOW' : 'Pad Up Next', padTxt, 'live-rot-pad');
          addRow('Bowl / Field', bowlTxt, 'live-rot-bowl');
          if (stripTxt) addRow('Strip Pads', stripTxt, 'live-rot-strip');
        }
      } else {
        liveRotCardEl.style.display = 'none';
      }
    }
  }

  function startOrPause() {
    const { activeMod } = getSelectedTeamAndSession();
    if (!activeMod) return;
    if (local.running) {
      local.remainingSec = getEffectiveRemainingSec();
      local.running = false;
      local.endAtMs = 0;
    } else {
      let rem = getEffectiveRemainingSec();
      if (rem <= 0) rem = getDrillDurationSec(activeMod);
      local.remainingSec = rem;
      local.running = true;
      local.endAtMs = Date.now() + rem * 1000;
    }
    persist();
    ensureInterval();
    syncWakeLock();
    updateClockReadout();
  }

  function adjustSeconds(deltaSec) {
    const { activeMod } = getSelectedTeamAndSession();
    if (!activeMod) return;
    const next = Math.max(0, getEffectiveRemainingSec() + deltaSec);
    local.remainingSec = next;
    if (local.running) {
      local.endAtMs = Date.now() + next * 1000;
    }
    persist();
    updateClockReadout();
  }

  function resetCurrentDrill() {
    const { activeMod } = getSelectedTeamAndSession();
    if (!activeMod) return;
    local.running = false;
    local.endAtMs = 0;
    local.remainingSec = getDrillDurationSec(activeMod);
    persist();
    ensureInterval();
    syncWakeLock();
    updateClockReadout();
  }

  function jumpToDrill(idx) {
    const { modules } = getSelectedTeamAndSession();
    if (idx < 0 || idx >= modules.length) return;
    local.activeIdx = idx;
    local.running = false;
    local.endAtMs = 0;
    local.remainingSec = getDrillDurationSec(modules[idx]);
    persist();
    ensureInterval();
    syncWakeLock();
    render();
  }

  function setHashSelection({ teamName = '', sessionId = '' } = {}) {
    if (teamName) local.teamName = teamName;
    if (sessionId) {
      local.sessionId = sessionId;
      local.activeIdx = 0;
      local.remainingSec = null;
      local.running = false;
      local.endAtMs = 0;
    }
    persist();
    render();
  }

  function render() {
    const { teams, team, sessions, session, modules, activeMod } = getSelectedTeamAndSession();
    if (session && local.reviewSessionId !== session.id) {
      local.reviewSessionId = session.id;
      local.reviewDraft = String(session.reviewNotes || '');
    }

    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'field-panel-wrap';

    // Selector card
    const selCard = document.createElement('section');
    selCard.className = 'card';
    const selRow = document.createElement('div');
    selRow.className = 'field-row';

    const sessLbl = document.createElement('label');
    sessLbl.className = 'field-label';
    sessLbl.textContent = 'Session';
    const sessSel = document.createElement('select');
    sessSel.className = 'ctrl-select';
    sessSel.setAttribute('aria-label', 'Select training session');
    if (!sessions.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = 'No saved sessions';
      sessSel.appendChild(o);
      sessSel.disabled = true;
    } else {
      for (const s of sessions) {
        const o = document.createElement('option');
        o.value = s.id;
        o.textContent = `${s.date || 'Undated'} — ${s.title || 'Training Session'}`;
        if (session && s.id === session.id) o.selected = true;
        sessSel.appendChild(o);
      }
    }
    sessSel.addEventListener('change', () => {
      local.sessionId = sessSel.value;
      local.activeIdx = 0;
      local.remainingSec = null;
      local.running = false;
      local.endAtMs = 0;
      persist();
      ensureInterval();
      syncWakeLock();
      render();
    });
    sessLbl.appendChild(sessSel);

    selRow.append(sessLbl);

    const selActs = document.createElement('div');
    selActs.className = 'btn-group';
    const quickBtn = document.createElement('button');
    quickBtn.type = 'button';
    quickBtn.className = 'btn btn-primary';
    quickBtn.textContent = '+ New Quick Session';
    quickBtn.disabled = !team;
    quickBtn.addEventListener('click', async () => {
      if (!team) return;
      const newSess = createQuickSession();
      local.sessionId = newSess.id;
      local.activeIdx = 0;
      local.remainingSec = getDrillDurationSec(newSess.modules[0]);
      local.running = false;
      local.endAtMs = 0;
      local.reviewSessionId = newSess.id;
      local.reviewDraft = '';
      persist();
      await onSaveSessionUpdate?.(team.name, newSess);
      render();
    });
    selActs.appendChild(quickBtn);

    if (session) {
      const delSessBtn = document.createElement('button');
      delSessBtn.type = 'button';
      delSessBtn.className = 'btn btn-danger-soft';
      delSessBtn.textContent = 'Delete Session';
      delSessBtn.addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete "${session.title || 'Training Session'}" (${session.date || 'undated'})?`, { danger: true, title: 'Delete Session' }))) return;
        const delId = session.id;
        local.sessionId = '';
        local.activeIdx = 0;
        local.remainingSec = null;
        local.running = false;
        local.endAtMs = 0;
        persist();
        ensureInterval();
        syncWakeLock();
        await onDeleteSession?.(team.name, delId);
        render();
      });
      selActs.appendChild(delSessBtn);

      if (session.venue) {
        const vp = document.createElement('span');
        vp.className = 'pill';
        vp.textContent = TTP_VENUE_LABELS[session.venue] || session.venue;
        selActs.appendChild(vp);
      }
      if (session.level) {
        const lp = document.createElement('span');
        lp.className = 'pill';
        lp.textContent = TTP_LEVEL_LABELS[session.level] || session.level;
        selActs.appendChild(lp);
      }
    }
    selCard.append(selRow, selActs);
    wrap.appendChild(selCard);

    if (!team) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'Connect online once to cache your teams and training plans for offline use at the oval.';
      wrap.appendChild(emp);
      container.appendChild(wrap);
      return;
    }

    if (!session) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = `No training sessions cached for ${team.name} yet. Tap "+ New Quick Session" to start a live countdown right now.`;
      wrap.appendChild(emp);
      container.appendChild(wrap);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'timer-grid';

    // Left: Hero Timer + Active Drill Card
    const leftCol = document.createElement('div');
    leftCol.className = 'card timer-hero';

    const topMeta = document.createElement('div');
    topMeta.className = 'card-head';
    activeSubEl = document.createElement('span');
    activeSubEl.className = 'pill pill-accent';
    activeSubEl.textContent = modules.length ? `Drill ${local.activeIdx + 1} of ${modules.length}` : 'No drills';
    totalRemEl = document.createElement('span');
    totalRemEl.className = 'muted';
    totalRemEl.textContent = '00:00 left total';
    topMeta.append(activeSubEl, totalRemEl);

    clockEl = document.createElement('div');
    clockEl.className = 'timer-clock';
    clockEl.setAttribute('aria-live', 'off');
    clockEl.textContent = formatClock(getEffectiveRemainingSec());

    const track = document.createElement('div');
    track.className = 'timer-progress-track';
    progressEl = document.createElement('div');
    progressEl.className = 'timer-progress-fill';
    track.appendChild(progressEl);

    const ctrls = document.createElement('div');
    ctrls.className = 'timer-controls';

    startBtnEl = document.createElement('button');
    startBtnEl.type = 'button';
    startBtnEl.className = 'btn btn-emerald span-2';
    startBtnEl.textContent = local.running ? 'Pause' : 'Start';
    startBtnEl.disabled = !activeMod;
    startBtnEl.addEventListener('click', startOrPause);

    const p1Btn = document.createElement('button');
    p1Btn.type = 'button';
    p1Btn.className = 'btn';
    p1Btn.textContent = '+1m';
    p1Btn.disabled = !activeMod;
    p1Btn.addEventListener('click', () => adjustSeconds(60));

    const p5Btn = document.createElement('button');
    p5Btn.type = 'button';
    p5Btn.className = 'btn';
    p5Btn.textContent = '+5m';
    p5Btn.disabled = !activeMod;
    p5Btn.addEventListener('click', () => adjustSeconds(300));

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn';
    prevBtn.textContent = '← Prev';
    prevBtn.disabled = local.activeIdx <= 0;
    prevBtn.addEventListener('click', () => jumpToDrill(local.activeIdx - 1));

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn span-2';
    resetBtn.textContent = 'Reset';
    resetBtn.disabled = !activeMod;
    resetBtn.addEventListener('click', resetCurrentDrill);

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn';
    nextBtn.textContent = 'Next →';
    nextBtn.disabled = local.activeIdx >= modules.length - 1;
    nextBtn.addEventListener('click', () => jumpToDrill(local.activeIdx + 1));

    ctrls.append(startBtnEl, p1Btn, p5Btn, prevBtn, resetBtn, nextBtn);

    const toggles = document.createElement('div');
    toggles.className = 'btn-group';

    const makeToggle = (labelText, checked, onChange) => {
      const lbl = document.createElement('label');
      lbl.className = 'check-pill';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.addEventListener('change', () => onChange(cb.checked));
      lbl.append(cb, document.createTextNode(labelText));
      return lbl;
    };

    toggles.append(
      makeToggle('Auto-next', local.autoNext, (v) => { local.autoNext = v; persist(); }),
      makeToggle('Chime', local.chimeOn, (v) => { local.chimeOn = v; persist(); }),
      makeToggle('Keep Awake', local.wakeOn, (v) => { local.wakeOn = v; persist(); syncWakeLock(); })
    );

    padUpBannerEl = document.createElement('div');
    padUpBannerEl.className = 'padup-alert-banner';
    padUpBannerEl.style.display = 'none';

    liveRotCardEl = document.createElement('div');
    liveRotCardEl.className = 'live-rot-card';
    liveRotCardEl.style.display = 'none';

    leftCol.append(topMeta, clockEl, track, ctrls, toggles, padUpBannerEl, liveRotCardEl);

    function buildDrillDetailPanel(mod) {
      const panel = document.createElement('div');
      panel.className = 'drill-detail-panel';
      const kitKey = inferDrillKitLevel(mod);
      const kitMeta = TTP_KIT_META[kitKey] || TTP_KIT_META.none;
      const metaRow = document.createElement('div');
      metaRow.className = 'drill-meta-grid';
      const kPill = document.createElement('span');
      kPill.className = `pill ${kitMeta.cls}`;
      kPill.textContent = kitMeta.label;
      metaRow.appendChild(kPill);
      if (mod.players) {
        const p = document.createElement('span');
        p.className = 'pill';
        p.textContent = `Players: ${mod.players}`;
        metaRow.appendChild(p);
      }
      if (mod.equipment) {
        const e = document.createElement('span');
        e.className = 'pill';
        e.textContent = `Equipment: ${mod.equipment}`;
        metaRow.appendChild(e);
      }
      panel.appendChild(metaRow);
      const hasMeta = true;
      const visualAid = buildDrillVisualAid(mod);
      if (visualAid) {
        panel.appendChild(visualAid);
      }
      if (mod.rotationPlan?.rounds?.length) {
        const rDet = document.createElement('details');
        const rSum = document.createElement('summary');
        rSum.style.cssText = 'cursor:pointer; font-weight:700; color:#7dd3fc; font-size:0.8rem;';
        rSum.textContent = `Full Rotation & Pad-Up Schedule (${mod.rotationPlan.rounds.length} rounds)`;
        const tWrap = document.createElement('div');
        tWrap.className = 'field-rot-table-wrap';
        const tbl = document.createElement('table');
        tbl.className = 'field-rot-table';
        tbl.innerHTML = '<thead><tr><th>Rnd</th><th>Batting</th><th>Pad Up Next</th></tr></thead>';
        const tb = document.createElement('tbody');
        for (const r of mod.rotationPlan.rounds) {
          const tr = document.createElement('tr');
          const td1 = document.createElement('td');
          td1.textContent = `R${r.roundNum} (${r.timeLabel})`;
          const td2 = document.createElement('td');
          td2.className = 'live-rot-bat';
          td2.textContent = r.battingAssignments.map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`).join(' · ');
          const td3 = document.createElement('td');
          td3.className = 'live-rot-pad';
          td3.textContent = r.padUpNext.length ? r.padUpNext.map(shortPlayerLabel).join(', ') : 'Done';
          tr.append(td1, td2, td3);
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        tWrap.appendChild(tbl);
        rDet.append(rSum, tWrap);
        panel.appendChild(rDet);
      }
      if (mod.setup) {
        const sP = document.createElement('p');
        sP.className = 'drill-detail-row';
        const st = document.createElement('strong');
        st.textContent = 'Setup: ';
        sP.append(st, document.createTextNode(mod.setup));
        panel.appendChild(sP);
      }
      if (mod.cues) {
        const cP = document.createElement('p');
        cP.className = 'drill-detail-row';
        const ct = document.createElement('strong');
        ct.textContent = 'Cues: ';
        cP.append(ct, document.createTextNode(mod.cues));
        panel.appendChild(cP);
      }
      if (!hasMeta && !visualAid && !mod.setup && !mod.cues) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.style.margin = '0';
        empty.textContent = 'No extra setup, equipment, or coaching cues saved for this drill yet.';
        panel.appendChild(empty);
      }
      return panel;
    }

    if (activeMod) {
      const dCard = document.createElement('div');
      dCard.className = 'outbox-item';
      const dHead = document.createElement('div');
      dHead.className = 'card-head';
      const dTitle = document.createElement('strong');
      dTitle.textContent = activeMod.title || 'Drill';
      const dRight = document.createElement('div');
      dRight.className = 'btn-group';
      const catMeta = TTP_CATEGORY_META[activeMod.category] || { label: activeMod.category || 'Drill' };
      const catPill = document.createElement('span');
      catPill.className = `pill ${activeMod.category === 'batting' ? 'pill-ok' : activeMod.category === 'bowling' ? 'pill-warn' : 'pill-accent'}`;
      catPill.textContent = `${catMeta.label} · ${Number(activeMod.durationMin) || 10}m`;
      const detToggle = document.createElement('button');
      detToggle.type = 'button';
      detToggle.className = 'btn';
      detToggle.setAttribute('aria-expanded', String(local.activeDetailOpen));
      detToggle.textContent = local.activeDetailOpen ? 'Hide' : 'Details';
      detToggle.addEventListener('click', () => {
        local.activeDetailOpen = !local.activeDetailOpen;
        render();
      });
      dRight.append(catPill, detToggle);
      dHead.append(dTitle, dRight);
      dCard.appendChild(dHead);

      if (local.activeDetailOpen) {
        dCard.appendChild(buildDrillDetailPanel(activeMod));
      }
      leftCol.appendChild(dCard);
    }

    if (session.prepNotes && String(session.prepNotes).trim()) {
      const prepCard = document.createElement('section');
      prepCard.className = 'card';
      const pDet = document.createElement('details');
      pDet.className = 'field-details';
      pDet.open = Boolean(local.prepNotesOpen);
      pDet.addEventListener('toggle', () => { local.prepNotesOpen = pDet.open; });
      const pSum = document.createElement('summary');
      pSum.textContent = 'Session Prep Notes';
      const pBody = document.createElement('p');
      pBody.className = 'drill-detail-row';
      pBody.style.whiteSpace = 'pre-wrap';
      pBody.textContent = String(session.prepNotes).trim();
      pDet.append(pSum, pBody);
      prepCard.appendChild(pDet);
      leftCol.appendChild(prepCard);
    }

    // Right: Run-sheet list + Quick Drill + Attendance + Session Review
    const rightCol = document.createElement('div');
    rightCol.className = 'field-panel-wrap';

    const listCard = document.createElement('section');
    listCard.className = 'card';
    const listHead = document.createElement('div');
    listHead.className = 'card-head';
    const lTitle = document.createElement('span');
    lTitle.className = 'section-label';
    const doneCount = modules.filter((m) => m?.done).length;
    lTitle.textContent = `Run-Sheet (${doneCount}/${modules.length} done)`;
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn';
    addBtn.textContent = local.addingDrill ? 'Cancel' : '+ Quick Drill';
    addBtn.addEventListener('click', () => {
      local.addingDrill = !local.addingDrill;
      render();
    });
    listHead.append(lTitle, addBtn);
    listCard.appendChild(listHead);

    if (local.addingDrill) {
      const form = document.createElement('form');
      form.className = 'outbox-item';
      const tIn = document.createElement('input');
      tIn.type = 'text';
      tIn.className = 'ctrl-input';
      tIn.placeholder = 'Drill title';
      tIn.required = true;
      const r2 = document.createElement('div');
      r2.className = 'field-row';
      const cSel = document.createElement('select');
      cSel.className = 'ctrl-select';
      for (const [k, meta] of Object.entries(TTP_CATEGORY_META)) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = meta.label;
        cSel.appendChild(o);
      }
      const dIn = document.createElement('input');
      dIn.type = 'number';
      dIn.className = 'ctrl-input';
      dIn.min = '1';
      dIn.max = '90';
      dIn.value = '10';
      dIn.setAttribute('aria-label', 'Duration in minutes');
      r2.append(cSel, dIn);
      const cueIn = document.createElement('input');
      cueIn.type = 'text';
      cueIn.className = 'ctrl-input';
      cueIn.placeholder = 'Short cues (optional)';
      const sv = document.createElement('button');
      sv.type = 'submit';
      sv.className = 'btn btn-primary';
      sv.textContent = 'Add Drill';
      form.append(tIn, r2, cueIn, sv);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!tIn.value.trim()) return;
        const newMod = {
          id: makeId('mod'),
          title: tIn.value.trim(),
          category: cSel.value,
          durationMin: Math.max(1, Number(dIn.value) || 10),
          players: '',
          equipment: '',
          setup: '',
          cues: cueIn.value.trim(),
          done: false
        };
        const updatedSession = {
          ...session,
          modules: [...modules, newMod]
        };
        local.addingDrill = false;
        await onSaveSessionUpdate?.(team.name, updatedSession);
        render();
      });
      listCard.appendChild(form);
    }

    const queue = document.createElement('div');
    queue.className = 'drill-queue';
    if (!modules.length) {
      const emp = document.createElement('div');
      emp.className = 'empty-box';
      emp.textContent = 'No drills in this session yet.';
      queue.appendChild(emp);
    } else {
      modules.forEach((m, idx) => {
        const drillKey = m.id || `idx_${idx}`;
        const isExpanded = local.expandedDrillIds.has(drillKey);
        const row = document.createElement('div');
        row.className = `drill-item${idx === local.activeIdx ? ' active' : ''}${m.done ? ' done' : ''}`;

        const head = document.createElement('div');
        head.className = 'drill-item-head';

        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'drill-item-btn';
        pick.setAttribute('aria-expanded', String(isExpanded));
        const ttl = document.createElement('span');
        ttl.className = 'drill-item-title';
        ttl.textContent = `${idx + 1}. ${m.title || 'Drill'}`;
        const sub = document.createElement('span');
        sub.className = 'muted';
        const catLbl = TTP_CATEGORY_META[m.category]?.label || m.category || 'Drill';
        sub.textContent = `${catLbl} · ${Number(m.durationMin) || 10} min${m.players ? ` · ${m.players}` : ''}`;
        pick.append(ttl, sub);
        pick.addEventListener('click', () => {
          if (idx === local.activeIdx) {
            if (local.expandedDrillIds.has(drillKey)) local.expandedDrillIds.delete(drillKey);
            else local.expandedDrillIds.add(drillKey);
            render();
          } else {
            local.expandedDrillIds.add(drillKey);
            jumpToDrill(idx);
          }
        });

        const acts = document.createElement('div');
        acts.className = 'drill-item-actions';

        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'btn';
        expandBtn.setAttribute('aria-expanded', String(isExpanded));
        expandBtn.textContent = isExpanded ? 'Hide' : 'Details';
        expandBtn.addEventListener('click', () => {
          if (local.expandedDrillIds.has(drillKey)) local.expandedDrillIds.delete(drillKey);
          else local.expandedDrillIds.add(drillKey);
          render();
        });

        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = `btn${m.done ? ' btn-emerald' : ''}`;
        doneBtn.textContent = m.done ? 'Done' : 'Mark Done';
        doneBtn.addEventListener('click', async () => {
          const nextMods = modules.map((item, i) => (
            i === idx ? { ...item, done: !item.done } : item
          ));
          await onSaveSessionUpdate?.(team.name, { ...session, modules: nextMods });
          render();
        });

        acts.append(expandBtn, doneBtn);
        head.append(pick, acts);
        row.appendChild(head);

        if (isExpanded) {
          row.appendChild(buildDrillDetailPanel(m));
        }
        queue.appendChild(row);
      });
    }
    listCard.appendChild(queue);
    rightCol.appendChild(listCard);

    // Attendance collapsible
    const attCard = document.createElement('section');
    attCard.className = 'card';
    const det = document.createElement('details');
    det.className = 'field-details';
    det.open = Boolean(local.attendanceOpen);
    det.addEventListener('toggle', () => {
      local.attendanceOpen = det.open;
    });
    const attSet = new Set(Array.isArray(session.attendance) ? session.attendance : []);
    const squad = Array.isArray(team.players) ? team.players : [];
    const sum = document.createElement('summary');
    sum.textContent = `Attendance (${attSet.size}${squad.length ? ` / ${squad.length}` : ''})`;
    det.appendChild(sum);
    if (!squad.length) {
      const emp = document.createElement('p');
      emp.className = 'muted';
      emp.style.margin = '0';
      emp.textContent = 'No squad roster loaded for this team yet.';
      det.appendChild(emp);
    } else {
      const chipWrap = document.createElement('div');
      chipWrap.className = 'chip-grid';
      for (const name of squad) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isOn = attSet.has(name);
        chip.className = `tap-chip${isOn ? ' selected' : ''}`;
        chip.setAttribute('aria-pressed', String(isOn));
        chip.textContent = name;
        chip.addEventListener('click', async () => {
          const next = new Set(Array.isArray(session.attendance) ? session.attendance : []);
          if (next.has(name)) next.delete(name);
          else next.add(name);
          await onSaveSessionUpdate?.(team.name, { ...session, attendance: Array.from(next).sort() });
          render();
        });
        chipWrap.appendChild(chip);
      }
      det.appendChild(chipWrap);
    }
    attCard.appendChild(det);
    rightCol.appendChild(attCard);

    // Session Review Notes
    const revCard = document.createElement('section');
    revCard.className = 'card';
    const revLbl = document.createElement('label');
    revLbl.className = 'field-label';
    revLbl.textContent = 'Session Review Notes';
    const revTa = document.createElement('textarea');
    revTa.className = 'ctrl-textarea';
    revTa.placeholder = 'What went well? What carries into next session?';
    revTa.value = local.reviewDraft !== null ? local.reviewDraft : String(session.reviewNotes || '');
    revTa.addEventListener('input', () => { local.reviewDraft = revTa.value; });
    revLbl.appendChild(revTa);

    const revActs = document.createElement('div');
    revActs.className = 'btn-group';
    const saveRevBtn = document.createElement('button');
    saveRevBtn.type = 'button';
    saveRevBtn.className = 'btn btn-primary';
    saveRevBtn.textContent = 'Save Review';
    saveRevBtn.addEventListener('click', async () => {
      const nextNotes = revTa.value.trim();
      local.reviewDraft = nextNotes;
      await onSaveSessionUpdate?.(team.name, { ...session, reviewNotes: nextNotes });
      onToast?.('Session review saved');
    });
    revActs.appendChild(saveRevBtn);
    revCard.append(revLbl, revActs);
    rightCol.appendChild(revCard);

    grid.append(leftCol, rightCol);
    wrap.appendChild(grid);
    container.appendChild(wrap);

    updateClockReadout();
    ensureInterval();
  }

  function destroy() {
    stopInterval();
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (wakeLock) {
      wakeLock.release?.().catch?.(() => {});
      wakeLock = null;
    }
  }

  return { render, setHashSelection, destroy };
}
