// Multi-Track Training Session Timeline Engine
// Supports sequential and parallel coach tracks (1-4 coaches), overlapping pad-up windows,
// nested time-window grouping, minute-by-minute "Who's Doing What" snapshots,
// and By-Coach / By-Player schedule extraction.

import { TTP_CATEGORY_META, TTP_KIT_META, inferDrillKitLevel } from './teamDrillLibrary.js';
import { getActiveRotationRound, shortPlayerLabel } from './netRotationEngine.js';

export const COACH_TRACK_META = {
  all: { id: 'all', label: 'Whole Squad', short: 'All', color: '#38bdf8' },
  coach_1: { id: 'coach_1', label: 'Coach 1', short: 'C1', color: '#34d399' },
  coach_2: { id: 'coach_2', label: 'Coach 2', short: 'C2', color: '#a78bfa' },
  coach_3: { id: 'coach_3', label: 'Coach 3', short: 'C3', color: '#f472b6' },
  coach_4: { id: 'coach_4', label: 'Coach 4', short: 'C4', color: '#fb923c' }
};

export const POD_OPTIONS = ['All', 'Pod A', 'Pod B', 'Pod C', 'Pod A -> B', 'Pod B -> A'];

export function fmtMinLabel(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h}:${String(r).padStart(2, '0')}`;
}

export function normalizeTrack(rawTrack, coachesCount = 1) {
  const t = String(rawTrack || '').trim().toLowerCase();
  if (COACH_TRACK_META[t]) return t;
  if (/^c?1$|^coach[\s_-]*1$/.test(t)) return 'coach_1';
  if (/^c?2$|^coach[\s_-]*2$/.test(t)) return 'coach_2';
  if (/^c?3$|^coach[\s_-]*3$/.test(t)) return 'coach_3';
  if (/^c?4$|^coach[\s_-]*4$/.test(t)) return 'coach_4';
  return coachesCount > 1 ? 'all' : 'all';
}

export function getAvailableTracks(coachesCount = 1) {
  const cnt = Math.max(1, Math.min(4, Math.round(Number(coachesCount) || 1)));
  const out = ['all'];
  for (let i = 1; i <= cnt; i++) out.push(`coach_${i}`);
  return out;
}

/**
 * Splits a squad cleanly into Pod A / Pod B / (Pod C) for concurrent station assignments.
 */
export function splitSquadIntoPods(players = [], podCount = 2) {
  const clean = [];
  const seen = new Set();
  for (const raw of (Array.isArray(players) ? players : [])) {
    const nm = String(raw || '').trim();
    if (!nm) continue;
    const k = nm.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    clean.push(nm);
  }
  const nPods = Math.max(2, Math.min(3, Math.round(Number(podCount) || 2)));
  const pods = { 'Pod A': [], 'Pod B': [], 'Pod C': [] };
  const keys = nPods === 3 ? ['Pod A', 'Pod B', 'Pod C'] : ['Pod A', 'Pod B'];
  clean.forEach((p, idx) => {
    pods[keys[idx % nPods]].push(p);
  });
  return pods;
}

/**
 * Computes resolved timeline positions, active tracks, overlapping pad-up overlays,
 * and nested time-window groups for a training session.
 */
export function computeSessionTimeline(session = {}) {
  const mods = Array.isArray(session?.modules) ? session.modules : [];
  const targetMin = Math.max(15, Number(session?.targetMin) || 90);
  const coachesCount = Math.max(1, Math.min(4, Math.round(Number(session?.coachesCount) || 1)));

  let seqCursor = 0;
  const items = mods.map((m, idx) => {
    const dur = Math.max(3, Number(m?.durationMin) || 15);
    const hasExplicitStart = m?.startMin !== undefined && m?.startMin !== null && m?.startMin !== '' && Number.isFinite(Number(m.startMin));
    const startMin = hasExplicitStart ? Math.max(0, Math.round(Number(m.startMin))) : seqCursor;
    const endMin = startMin + dur;
    seqCursor = Math.max(seqCursor, endMin);

    const track = normalizeTrack(m?.track, coachesCount);
    const pod = String(m?.pod || (track === 'all' ? 'All' : (track === 'coach_1' ? 'Pod A' : (track === 'coach_2' ? 'Pod B' : 'Pod C')))).trim();
    const kit = inferDrillKitLevel(m);
    const isTransition = String(m?.category || '').toLowerCase() === 'transition'
      || /pad[\s-]*up|gear\s+change|kit\s+change|drinks\s*(&|and)\s*pad/i.test(String(m?.title || ''));

    return {
      idx,
      mod: m,
      id: m?.id || `mod_${idx}`,
      title: String(m?.title || 'Training Block'),
      category: String(m?.category || 'batting').toLowerCase(),
      kit,
      isTransition,
      startMin,
      endMin,
      durationMin: dur,
      hasExplicitStart,
      track,
      pod
    };
  });

  // Detect active tracks to display on Gantt
  const usedTracks = new Set(items.map((it) => it.track));
  const hasCoachTracks = [...usedTracks].some((t) => t !== 'all');
  const tracks = [];
  if (usedTracks.has('all') || !hasCoachTracks) tracks.push('all');
  if (coachesCount >= 2 || hasCoachTracks) {
    const maxCoach = Math.max(
      coachesCount,
      usedTracks.has('coach_4') ? 4 : (usedTracks.has('coach_3') ? 3 : (usedTracks.has('coach_2') ? 2 : (usedTracks.has('coach_1') ? 1 : 0)))
    );
    for (let i = 1; i <= maxCoach; i++) {
      tracks.push(`coach_${i}`);
    }
  }

  // Build overlapping Pad-Up / Gear overlays
  const padUpOverlays = [];
  const isAlreadyBuffered = (startM) => items.some((it) => it.isTransition && it.endMin === startM);
  for (const it of items) {
    const rot = it.mod?.rotationPlan;
    if (rot?.rounds?.length) {
      const leadMin = Math.max(2, Number(rot.padUpLeadMin) || 3);
      if (rot.preBlockPadUp?.length) {
        const pStart = Math.max(0, it.startMin - leadMin);
        padUpOverlays.push({
          startMin: pStart,
          endMin: it.startMin,
          players: rot.preBlockPadUp,
          label: `Pad Up: ${rot.preBlockPadUp.map(shortPlayerLabel).join(', ')}`,
          forTitle: it.title,
          moduleId: it.id
        });
      }
      for (const r of rot.rounds) {
        if (!r.padUpNext?.length) continue;
        const trigMin = it.startMin + ((Number(r.padUpTriggerSec) || 0) / 60);
        const endM = it.startMin + ((Number(r.endSec) || 0) / 60);
        padUpOverlays.push({
          startMin: trigMin,
          endMin: endM,
          players: r.padUpNext,
          label: `Pad Up: ${r.padUpNext.map(shortPlayerLabel).join(', ')}`,
          forTitle: `${it.title} R${r.roundNum + 1}`,
          moduleId: it.id
        });
      }
    } else if (it.kit === 'full_kit') {
      const leadMin = 3;
      if (it.startMin > 0) {
        const pStart = Math.max(0, it.startMin - leadMin);
        padUpOverlays.push({
          startMin: pStart,
          endMin: it.startMin,
          players: [],
          label: `Pad Up Pair 1 (-${leadMin}m) for ${it.title}`,
          forTitle: it.title,
          moduleId: it.id
        });
      }
      // For multi-round full-kit blocks (>= 18m), add staggered intra-block pad-up cues every ~10-12m
      if (it.durationMin >= 18) {
        const estRounds = Math.max(2, Math.min(4, Math.round(it.durationMin / 11)));
        const stepMin = it.durationMin / estRounds;
        for (let r = 1; r < estRounds; r++) {
          const rEnd = it.startMin + (r * stepMin);
          const pStart = Math.max(it.startMin, rEnd - leadMin);
          padUpOverlays.push({
            startMin: pStart,
            endMin: rEnd,
            players: [],
            label: `Pad Up R${r + 1} (-${leadMin}m) · ${it.title}`,
            forTitle: `${it.title} R${r + 1}`,
            moduleId: it.id
          });
        }
      }
    }
  }

  // Group overlapping modules into nested Time Windows (sorted chronologically)
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || a.track.localeCompare(b.track) || a.idx - b.idx);
  const windows = [];
  for (const it of sorted) {
    const last = windows[windows.length - 1];
    if (last && it.startMin < last.endMin) {
      last.endMin = Math.max(last.endMin, it.endMin);
      last.items.push(it);
      last.isParallel = last.items.length > 1;
    } else {
      windows.push({
        startMin: it.startMin,
        endMin: it.endMin,
        items: [it],
        isParallel: false
      });
    }
  }
  for (const w of windows) {
    w.overlays = padUpOverlays.filter((o) => o.startMin < w.endMin && o.endMin > w.startMin);
    const uniqueTracks = new Set(w.items.map((x) => x.track));
    w.trackCount = uniqueTracks.size;
  }

  const maxEndMin = items.reduce((mx, it) => Math.max(mx, it.endMin), 0);
  const totalSpanMin = Math.max(targetMin, maxEndMin, 30);

  return {
    targetMin,
    coachesCount,
    maxEndMin,
    totalSpanMin,
    tracks,
    items,
    windows,
    padUpOverlays
  };
}

/**
 * Resolves which players are assigned to a given timeline item at a specific minute.
 */
function resolvePlayersForItemAtMinute(it, minute, squadPlayers, pods) {
  const rot = it.mod?.rotationPlan;
  if (rot?.rounds?.length) {
    const elapsedSec = Math.max(0, (minute - it.startMin) * 60);
    const cur = getActiveRotationRound(rot, elapsedSec);
    if (cur?.round) {
      const r = cur.round;
      return {
        source: 'rotation',
        roundNum: r.roundNum,
        totalRounds: cur.totalRounds,
        batters: r.batters || [],
        battingText: r.battingAssignments.map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`).join(' · '),
        bowlers: r.bowlers || [],
        bowlingText: r.bowlingAssignments
          .filter((a) => a.bowlers.length)
          .map((a) => (rot.mode === 'pairs' ? a.bowlers.map(shortPlayerLabel).join(', ') : `${a.station}: ${a.bowlers.map(shortPlayerLabel).join(', ')}`))
          .join(' · '),
        padUpNext: cur.padUpNowUrgent ? (r.padUpNext || []) : [],
        stripPads: (minute - it.startMin) - (r.startSec / 60) <= 2 ? (r.stripPads || []) : [],
        assignedAll: Array.from(new Set([...(r.batters || []), ...(r.bowlers || [])]))
      };
    }
  }

  // Otherwise assign by Pod or Whole Squad
  const podKey = it.pod || 'All';
  const halfPoint = it.startMin + it.durationMin / 2;
  let group = squadPlayers;
  let podActiveLabel = 'Whole Squad';
  if (podKey === 'Pod A') {
    group = pods['Pod A'];
    podActiveLabel = 'Pod A';
  } else if (podKey === 'Pod B') {
    group = pods['Pod B'];
    podActiveLabel = 'Pod B';
  } else if (podKey === 'Pod C') {
    group = pods['Pod C'];
    podActiveLabel = 'Pod C';
  } else if (podKey === 'Pod A -> B') {
    const isSecondHalf = minute >= halfPoint;
    group = isSecondHalf ? pods['Pod B'] : pods['Pod A'];
    podActiveLabel = isSecondHalf ? 'Pod B (after swap)' : 'Pod A (1st half)';
  } else if (podKey === 'Pod B -> A') {
    const isSecondHalf = minute >= halfPoint;
    group = isSecondHalf ? pods['Pod A'] : pods['Pod B'];
    podActiveLabel = isSecondHalf ? 'Pod A (after swap)' : 'Pod B (1st half)';
  }

  return {
    source: 'pod',
    podActiveLabel,
    batters: [],
    battingText: '',
    bowlers: [],
    bowlingText: '',
    padUpNext: [],
    stripPads: [],
    assignedAll: group
  };
}

/**
 * Minute-by-minute "Who's Doing What at Minute T?" snapshot.
 */
export function getTimelineSnapshotAtMinute(timeline, minute = 0, squadPlayers = []) {
  const m = Math.max(0, Number(minute) || 0);
  const cleanSquad = Array.from(new Set((Array.isArray(squadPlayers) ? squadPlayers : []).map((x) => String(x || '').trim()).filter(Boolean)));
  const usesPodC = (timeline?.items || []).some((it) => it.pod === 'Pod C' || it.track === 'coach_3');
  const pods = splitSquadIntoPods(cleanSquad, usesPodC ? 3 : 2);

  const running = (timeline?.items || []).filter((it) => m >= it.startMin && m < it.endMin);
  const activeModules = [];
  const playerTrackCounts = new Map();
  const paddingUpSet = new Set();
  const strippingSet = new Set();

  for (const it of running) {
    const detail = resolvePlayersForItemAtMinute(it, m, cleanSquad, pods);
    for (const p of detail.assignedAll) {
      playerTrackCounts.set(p, (playerTrackCounts.get(p) || 0) + 1);
    }
    for (const p of detail.padUpNext) paddingUpSet.add(p);
    for (const p of detail.stripPads) strippingSet.add(p);
    activeModules.push({
      item: it,
      trackLabel: COACH_TRACK_META[it.track]?.label || it.track,
      ...detail
    });
  }

  // Also check pad-up overlays active at minute m
  const activeOverlays = (timeline?.padUpOverlays || []).filter((o) => m >= o.startMin && m < o.endMin);
  for (const ov of activeOverlays) {
    for (const p of (ov.players || [])) paddingUpSet.add(p);
  }

  const doubleBooked = [];
  const unassigned = [];
  for (const p of cleanSquad) {
    const cnt = playerTrackCounts.get(p) || 0;
    if (cnt > 1) doubleBooked.push(p);
    else if (cnt === 0 && !paddingUpSet.has(p) && running.length > 0) unassigned.push(p);
  }

  return {
    minute: m,
    timeLabel: fmtMinLabel(m),
    activeModules,
    activeOverlays,
    paddingUpNow: Array.from(paddingUpSet),
    strippingPadsNow: Array.from(strippingSet),
    doubleBooked,
    unassigned
  };
}

/**
 * Extracts per-coach run-sheets for the "By Coach" view and one-click clipboard copy.
 */
export function buildCoachExtracts(timeline, session = {}, teamName = '') {
  const coachesCount = timeline?.coachesCount || 1;
  const coachIds = [];
  for (let i = 1; i <= Math.max(1, coachesCount); i++) {
    coachIds.push(`coach_${i}`);
  }
  // Include any extra tracks explicitly used
  for (const t of (timeline?.tracks || [])) {
    if (t !== 'all' && !coachIds.includes(t)) coachIds.push(t);
  }

  return coachIds.map((cId) => {
    const meta = COACH_TRACK_META[cId] || { label: cId };
    // Each coach participates in Whole Squad ('all') blocks plus their own track
    const blocks = (timeline?.items || [])
      .filter((it) => it.track === 'all' || it.track === cId)
      .sort((a, b) => a.startMin - b.startMin || a.idx - b.idx);
    const totalMin = blocks.reduce((acc, b) => acc + b.durationMin, 0);

    const lines = [
      `${teamName || 'Squad'} — ${meta.label} Run-Sheet`,
      `Session: ${session?.date || ''} ${session?.title ? `· ${session.title}` : ''}`.trim(),
      ''
    ];
    for (const b of blocks) {
      const scope = b.track === 'all' ? 'Whole Squad' : `${meta.label} (${b.pod})`;
      const catLbl = TTP_CATEGORY_META[b.category]?.label || b.category;
      const kitLbl = TTP_KIT_META[b.kit]?.label || 'No Kit';
      lines.push(`${fmtMinLabel(b.startMin)}–${fmtMinLabel(b.endMin)} (${b.durationMin}m) [${scope} · ${catLbl} · ${kitLbl}] ${b.title}`);
      if (b.mod?.equipment) lines.push(`  Gear: ${b.mod.equipment}`);
      if (b.mod?.setup) lines.push(`  Setup: ${b.mod.setup}`);
      if (b.mod?.cues) lines.push(`  Cues: ${b.mod.cues}`);
      const rot = b.mod?.rotationPlan;
      if (rot?.rounds?.length) {
        if (rot.preBlockPadUp?.length) {
          lines.push(`  Pre-Block (-${rot.padUpLeadMin || 3}m) Pad Up: ${rot.preBlockPadUp.map(shortPlayerLabel).join(', ')}`);
        }
        for (const r of rot.rounds) {
          const batT = r.battingAssignments.map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`).join(' | ');
          lines.push(`  R${r.roundNum} (${r.timeLabel}) Bat [${batT}]`);
        }
      }
    }

    return {
      trackId: cId,
      label: meta.label,
      color: meta.color,
      blocks,
      totalMin,
      textRunSheet: lines.join('\n')
    };
  });
}

/**
 * Extracts per-player itineraries across the entire session for the "By Player" view.
 */
export function buildPlayerItineraries(timeline, squadPlayers = []) {
  const cleanSquad = Array.from(new Set((Array.isArray(squadPlayers) ? squadPlayers : []).map((x) => String(x || '').trim()).filter(Boolean)));
  const usesPodC = (timeline?.items || []).some((it) => it.pod === 'Pod C' || it.track === 'coach_3');
  const pods = splitSquadIntoPods(cleanSquad, usesPodC ? 3 : 2);

  return cleanSquad.map((playerName) => {
    const pLow = playerName.toLowerCase();
    const podName = pods['Pod A'].includes(playerName) ? 'Pod A'
      : (pods['Pod B'].includes(playerName) ? 'Pod B' : (pods['Pod C'].includes(playerName) ? 'Pod C' : 'Pod A'));
    const slots = [];
    let totalBatMin = 0;

    for (const it of (timeline?.items || [])) {
      const rot = it.mod?.rotationPlan;
      if (rot?.rounds?.length) {
        const leadM = Number(rot.padUpLeadMin) || 3;
        if ((rot.preBlockPadUp || []).some((x) => x.toLowerCase() === pLow)) {
          slots.push({
            startMin: Math.max(0, it.startMin - leadM),
            endMin: it.startMin,
            timeLabel: `${fmtMinLabel(Math.max(0, it.startMin - leadM))}–${fmtMinLabel(it.startMin)}`,
            activity: `Pad Up (${it.title})`,
            station: 'On-Deck',
            kind: 'padup'
          });
        }
        for (const r of rot.rounds) {
          const rStart = it.startMin + (r.startSec / 60);
          const rEnd = it.startMin + (r.endSec / 60);
          const isBat = (r.batters || []).some((x) => x.toLowerCase() === pLow);
          const isPad = (r.padUpNext || []).some((x) => x.toLowerCase() === pLow);
          if (isBat) {
            const st = r.battingAssignments.find((a) => a.batters.some((x) => x.toLowerCase() === pLow));
            totalBatMin += (rEnd - rStart);
            slots.push({
              startMin: rStart,
              endMin: rEnd,
              timeLabel: `${fmtMinLabel(rStart)}–${fmtMinLabel(rEnd)}`,
              activity: `Bat · ${it.title}`,
              station: st?.station || 'Bat',
              kind: 'bat'
            });
          } else if (isPad) {
            const trig = it.startMin + ((Number(r.padUpTriggerSec) || 0) / 60);
            slots.push({
              startMin: trig,
              endMin: rEnd,
              timeLabel: `${fmtMinLabel(trig)}–${fmtMinLabel(rEnd)}`,
              activity: `Pad Up (Next R${r.roundNum + 1})`,
              station: 'On-Deck',
              kind: 'padup'
            });
          } else if ((r.bowlers || []).some((x) => x.toLowerCase() === pLow)) {
            const shortNm = shortPlayerLabel(playerName).toLowerCase();
            const netStation = rot.mode === 'nets'
              ? (r.bowlingAssignments || []).find((a) => (a.bowlers || []).some((b) => String(b).toLowerCase().startsWith(shortNm)))?.station || 'Nets'
              : '';
            slots.push({
              startMin: rStart,
              endMin: rEnd,
              timeLabel: `${fmtMinLabel(rStart)}–${fmtMinLabel(rEnd)}`,
              activity: rot.mode === 'nets' ? `Bowl (${netStation}) · ${it.title}` : `Bowl/Field · ${it.title}`,
              station: rot.mode === 'nets' ? netStation : (COACH_TRACK_META[it.track]?.short || 'All'),
              kind: 'bowl'
            });
          }
        }
        continue;
      }

      // Pod / Whole Squad check
      const pk = it.pod || 'All';
      const half = it.startMin + it.durationMin / 2;
      if (pk === 'All' || pk === podName) {
        slots.push({
          startMin: it.startMin,
          endMin: it.endMin,
          timeLabel: `${fmtMinLabel(it.startMin)}–${fmtMinLabel(it.endMin)}`,
          activity: it.title,
          station: COACH_TRACK_META[it.track]?.short || 'All',
          kind: it.isTransition ? 'padup' : 'drill'
        });
      } else if ((pk === 'Pod A -> B' && podName === 'Pod A') || (pk === 'Pod B -> A' && podName === 'Pod B')) {
        slots.push({
          startMin: it.startMin,
          endMin: half,
          timeLabel: `${fmtMinLabel(it.startMin)}–${fmtMinLabel(half)}`,
          activity: it.title,
          station: COACH_TRACK_META[it.track]?.short || 'C1',
          kind: 'drill'
        });
      } else if ((pk === 'Pod A -> B' && podName === 'Pod B') || (pk === 'Pod B -> A' && podName === 'Pod A')) {
        slots.push({
          startMin: half,
          endMin: it.endMin,
          timeLabel: `${fmtMinLabel(half)}–${fmtMinLabel(it.endMin)}`,
          activity: it.title,
          station: COACH_TRACK_META[it.track]?.short || 'C2',
          kind: 'drill'
        });
      }
    }

    slots.sort((a, b) => a.startMin - b.startMin);
    return {
      name: playerName,
      shortName: shortPlayerLabel(playerName),
      pod: podName,
      totalBatMin: Math.round(totalBatMin),
      slots
    };
  });
}
