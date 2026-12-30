// Session-Wide & Per-Block Batting, Bowling & Staggered Pad-Up Schedule Engine
// Allocates players across ALL batting/match blocks in a training session by batting role
// (Top / Middle / Lower order), targeting 10-15 min stints across available nets with a 3-min pad-up lead.

import { inferDrillKitLevel } from './teamDrillLibrary.js';

export const BATTING_ORDER_ROLES = {
  top: { label: 'Top', fullLabel: 'Opener / Top Order', next: 'middle' },
  middle: { label: 'Mid', fullLabel: 'Middle Order', next: 'lower' },
  lower: { label: 'Low', fullLabel: 'Lower Order', next: 'top' }
};

export const BOWLING_ROLES = {
  opener: { label: 'Opener', short: 'Op', fullLabel: 'Opening Bowler', next: 'change' },
  change: { label: 'Change', short: 'Ch', fullLabel: 'Change Bowler', next: 'pace' },
  pace: { label: 'Pace', short: 'P', fullLabel: 'Pace / Seam Bowler', next: 'spin' },
  spin: { label: 'Spin', short: 'S', fullLabel: 'Spin Bowler', next: 'wk' },
  wk: { label: 'WK', short: 'WK', fullLabel: 'Wicketkeeper', next: 'field' },
  field: { label: 'Field', short: 'F', fullLabel: 'Fielder (Bowls in Nets)', next: 'opener' }
};

export const VALID_BOWLING_ROLES = ['opener', 'change', 'pace', 'spin', 'wk', 'field'];

export function shortPlayerLabel(name) {
  const s = String(name || '').trim();
  const tagMatch = s.match(/\s*(\([A-Za-z]{1,3}\))$/);
  const tag = tagMatch ? ` ${tagMatch[1]}` : '';
  const base = tagMatch ? s.slice(0, tagMatch.index).trim() : s;
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return `${parts[0] || ''}${tag}`;
  return `${parts[0]} ${parts[parts.length - 1][0]}.${tag}`;
}

export function formatMmSs(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Classifies which batting order group best fits a training module's scenario.
 * Returns 'top' | 'middle' | 'lower' | 'any'.
 */
export function classifyBlockOrderRole(mod) {
  const hay = `${mod?.title || ''} ${mod?.setup || ''}`.toLowerCase();
  if (/powerplay|new\s+ball|opening|opener|off[\s-]*stump\s+channel|leave\s+or\s+play|seam[\s-]*up|swing|straight\s+drive/.test(hay)) {
    return 'top';
  }
  if (/death[\s-]*over|range\s+hitting|the\s+chase|40\s+off|45\s+off|super\s+over|do[\s-]*or[\s-]*die|yorker|finisher|lower\s+order/.test(hay)) {
    return 'lower';
  }
  if (/spin|sweep|paddle|collapse|rebuild|gap\s+game|target\s+zone|battlezone|strike\s+rotation|plus[\s-]*minus|back[\s-]*foot|3[\s-]*strikes|middle\s+order/.test(hay)) {
    return 'middle';
  }
  return 'any';
}

/**
 * Classifies whether a block favours Spin, Pace, or Mixed bowling.
 */
export function classifyBlockBowlingFocus(mod) {
  const hay = `${mod?.title || ''} ${mod?.setup || ''}`.toLowerCase();
  if (/\bspin\b|\bsweep\b|\bpaddle\b|over\s+the\s+rope|flight.*drift|turn\s+gate/.test(hay)) {
    return 'spin';
  }
  if (/seam[\s-]*up|swing\s+gate|\byorker\b|corridor|new\s+ball|powerplay|death[\s-]*over|no[\s-]*ball|windmill/.test(hay)) {
    return 'pace';
  }
  return 'mixed';
}

/**
 * Determines whether a module is a batting/crease opportunity in the session.
 */
export function isBattingOpportunityModule(mod) {
  const cat = String(mod?.category || '').toLowerCase();
  if (cat === 'transition' || cat === 'reflection' || cat === 'fitness') return false;
  if (cat === 'batting' || cat === 'match') return true;
  if (inferDrillKitLevel(mod) === 'full_kit' && cat !== 'fielding') return true;
  if (cat === 'bowling' && /\bbatter|\bnets?\b|centre[\s-]*wicket|3[\s-]*ball|yorker|corridor|seam[\s-]*up|battle/i.test(`${mod?.title || ''} ${mod?.setup || ''}`)) {
    return true;
  }
  return false;
}

/**
 * Builds a single-block rotation plan from explicit round batter lists.
 */
function buildBlockPlanFromSlots({
  slots,
  allPlayers,
  bowlerRoles = {},
  durationMin,
  mode = 'nets',
  nets = 2,
  padUpLeadMin = 3,
  blockRole = 'any',
  bowlingFocus = 'mixed'
}) {
  const safeDur = Math.max(5, Number(durationMin) || 20);
  const cleanMode = mode === 'pairs' ? 'pairs' : 'nets';
  const safeNets = cleanMode === 'pairs' ? 1 : Math.max(1, Math.min(4, Math.round(Number(nets) || 2)));
  const leadMin = Math.max(2, Math.min(8, Number(padUpLeadMin) || 3));
  const leadSec = leadMin * 60;
  const roundCount = slots.length;
  const totalSec = safeDur * 60;
  const roundDurationSec = roundCount ? Math.max(60, Math.floor(totalSec / roundCount)) : totalSec;

  const bowlRoleOf = (nm) => {
    const r = String(bowlerRoles?.[nm] || '').toLowerCase();
    return VALID_BOWLING_ROLES.includes(r) ? r : '';
  };

  const isSeamRole = (r) => r === 'opener' || r === 'change' || r === 'pace';

  const formatBowlerName = (nm) => {
    const r = bowlRoleOf(nm);
    const shortTag = r ? BOWLING_ROLES[r]?.short : '';
    return shortTag ? `${shortPlayerLabel(nm)} (${shortTag})` : shortPlayerLabel(nm);
  };

  const sortPoolByFocus = (list) => {
    const openers = list.filter((p) => bowlRoleOf(p) === 'opener');
    const change = list.filter((p) => bowlRoleOf(p) === 'change');
    const pace = list.filter((p) => bowlRoleOf(p) === 'pace');
    const seam = [...openers, ...change, ...pace];
    const spin = list.filter((p) => bowlRoleOf(p) === 'spin');
    const field = list.filter((p) => bowlRoleOf(p) === 'field' || !bowlRoleOf(p));
    const wk = list.filter((p) => bowlRoleOf(p) === 'wk');
    if (bowlingFocus === 'spin') return [...spin, ...seam, ...field, ...wk];
    if (bowlingFocus === 'pace') return [...openers, ...change, ...pace, ...spin, ...field, ...wk];
    // Mixed: interleave Seam (Opener -> Change -> Pace) and Spin, then Field (still bowl in nets) & WK
    const mixed = [];
    const maxLen = Math.max(seam.length, spin.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < seam.length) mixed.push(seam[i]);
      if (i < spin.length) mixed.push(spin[i]);
    }
    return [...mixed, ...field, ...wk];
  };

  const rounds = slots.map((batters, idx) => {
    const startSec = idx * roundDurationSec;
    const endSec = idx === roundCount - 1 ? totalSec : (idx + 1) * roundDurationSec;
    const nextBatters = idx + 1 < roundCount ? slots[idx + 1] : [];
    const prevBatters = idx > 0 ? slots[idx - 1] : [];
    const padUpTriggerSec = Math.max(startSec, endSec - leadSec);

    const batSet = new Set(batters.map((p) => p.toLowerCase()));
    const padSet = new Set(nextBatters.map((p) => p.toLowerCase()));
    const stripSet = new Set(prevBatters.map((p) => p.toLowerCase()));

    const activeBowlers = allPlayers.filter((p) => {
      const k = p.toLowerCase();
      return !batSet.has(k) && !padSet.has(k) && !stripSet.has(k);
    });
    const bowlingAll = allPlayers.filter((p) => {
      const k = p.toLowerCase();
      return !batSet.has(k) && !padSet.has(k);
    });

    const battingAssignments = cleanMode === 'pairs'
      ? [{ station: 'Crease Pair', batters }]
      : batters.map((b, bIdx) => ({ station: `Net ${bIdx + 1}`, batters: [b] }));

    const bowlingAssignments = [];
    const rawPool = activeBowlers.length >= safeNets ? activeBowlers : bowlingAll;
    const pool = sortPoolByFocus(rawPool);
    if (cleanMode === 'pairs') {
      bowlingAssignments.push({ station: 'Bowl / Field', bowlers: pool.map(formatBowlerName) });
    } else {
      const activeNetCount = Math.max(1, batters.length);
      for (let n = 0; n < activeNetCount; n++) {
        bowlingAssignments.push({ station: `Net ${n + 1}`, bowlers: [] });
      }
      // Distribute Opening/Change/Pace, Spin, and Field (who still bowl in nets) evenly across every net
      const groups = bowlingFocus === 'spin'
        ? [
            pool.filter((p) => bowlRoleOf(p) === 'spin'),
            pool.filter((p) => isSeamRole(bowlRoleOf(p))),
            pool.filter((p) => bowlRoleOf(p) === 'field' || !bowlRoleOf(p)),
            pool.filter((p) => bowlRoleOf(p) === 'wk')
          ]
        : [
            pool.filter((p) => bowlRoleOf(p) === 'opener'),
            pool.filter((p) => bowlRoleOf(p) === 'change' || bowlRoleOf(p) === 'pace'),
            pool.filter((p) => bowlRoleOf(p) === 'spin'),
            pool.filter((p) => bowlRoleOf(p) === 'field' || !bowlRoleOf(p)),
            pool.filter((p) => bowlRoleOf(p) === 'wk')
          ];
      let netCursor = 0;
      for (const grp of groups) {
        for (const p of grp) {
          bowlingAssignments[netCursor % activeNetCount].bowlers.push(formatBowlerName(p));
          netCursor += 1;
        }
      }
    }

    return {
      roundNum: idx + 1,
      startSec,
      endSec,
      padUpTriggerSec,
      padUpTriggerLabel: formatMmSs(padUpTriggerSec),
      timeLabel: `${formatMmSs(startSec)}–${formatMmSs(endSec)}`,
      batters,
      battingAssignments,
      padUpNext: nextBatters,
      stripPads: prevBatters,
      bowlers: pool,
      bowlingAssignments
    };
  });

  const roundMinTxt = (roundDurationSec / 60).toFixed(roundDurationSec % 60 === 0 ? 0 : 1);
  const preBlockPadUp = slots[0] || [];
  const uniqueBatters = new Set(slots.flat().map((p) => p.toLowerCase())).size;
  const roleTag = blockRole !== 'any' ? ` · ${BATTING_ORDER_ROLES[blockRole]?.fullLabel || blockRole}` : '';
  const bowlTag = bowlingFocus !== 'mixed' ? ` · ${bowlingFocus === 'spin' ? 'Spin Focus' : 'Pace Focus'}` : '';
  const summary = `${uniqueBatters} batters in ${roundCount} round${roundCount === 1 ? '' : 's'} (~${roundMinTxt}m each · ${cleanMode === 'pairs' ? 'Pairs' : `${safeNets} net${safeNets > 1 ? 's' : ''}`} · ${leadMin}m pad-up)${roleTag}${bowlTag}`;

  return {
    mode: cleanMode,
    nets: safeNets,
    battersPerRound: cleanMode === 'pairs' ? 2 : safeNets,
    durationMin: safeDur,
    padUpLeadMin: leadMin,
    blockRole,
    bowlingFocus,
    players: allPlayers,
    preBlockPadUp,
    roundDurationSec,
    rounds,
    summary
  };
}

/**
 * Generates a single-block rotation schedule (respecting targetStintMin so it doesn't cram 13 kids into 2-minute turns).
 */
export function buildNetRotationSchedule({
  players = [],
  bowlerRoles = {},
  durationMin = 20,
  mode = 'nets',
  nets = 2,
  targetStintMin = 10,
  padUpLeadMin = 3,
  blockRole = 'any',
  bowlingFocus = 'mixed'
} = {}) {
  const cleanPlayers = [];
  const seen = new Set();
  for (const raw of (Array.isArray(players) ? players : [])) {
    const nm = String(raw || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanPlayers.push(nm);
  }

  const safeDur = Math.max(5, Number(durationMin) || 20);
  const cleanMode = mode === 'pairs' ? 'pairs' : 'nets';
  const safeNets = cleanMode === 'pairs' ? 1 : Math.max(1, Math.min(4, Math.round(Number(nets) || 2)));
  const battersPerRound = cleanMode === 'pairs' ? 2 : safeNets;

  if (!cleanPlayers.length) {
    return {
      mode: cleanMode,
      nets: safeNets,
      battersPerRound,
      durationMin: safeDur,
      padUpLeadMin,
      players: [],
      preBlockPadUp: [],
      roundDurationSec: safeDur * 60,
      rounds: [],
      summary: 'Select attending players to generate a rotation schedule.'
    };
  }

  // Respect realistic stint length (at least 5m, default ~10m) instead of cramming everyone into 2m turns
  const safeStint = Math.max(5, Math.min(safeDur, Number(targetStintMin) || 10));
  const maxRoundsByTime = Math.max(1, Math.round(safeDur / safeStint));
  const neededRoundsForAll = Math.ceil(cleanPlayers.length / battersPerRound);
  const roundCount = Math.min(neededRoundsForAll, maxRoundsByTime);

  const slots = [];
  let cursor = 0;
  for (let r = 0; r < roundCount; r++) {
    const group = [];
    for (let s = 0; s < battersPerRound; s++) {
      if (cleanPlayers.length === 0) break;
      const candidate = cleanPlayers[cursor % cleanPlayers.length];
      if (!group.includes(candidate)) {
        group.push(candidate);
      }
      cursor += 1;
    }
    slots.push(group);
  }

  return buildBlockPlanFromSlots({
    slots,
    allPlayers: cleanPlayers,
    bowlerRoles,
    durationMin: safeDur,
    mode: cleanMode,
    nets: safeNets,
    padUpLeadMin,
    blockRole,
    bowlingFocus
  });
}

/**
 * Session-wide Batting, Role & Pad-Up Scheduler.
 * Spreads batting turns fairly across ALL batting/match blocks in the session,
 * targeting 10-15 min stints across all available nets or centre-wicket pairs, matching Openers/Middle/Lower order
 * to the right scenario blocks, and leaving a 3-min pad-up lead before every turn.
 */
export function buildSessionBattingSchedule({
  modules = [],
  players = [],
  playerRoles = {},
  bowlerRoles = {},
  venue = 'nets',
  rotationMode = 'auto', // 'auto' | 'pairs' | 'nets'
  nets = 2,
  targetStintMin = 0, // 0 = auto (aim for 10-15m based on total session batting time)
  padUpLeadMin = 3
} = {}) {
  const mods = Array.isArray(modules) ? modules : [];
  const cleanPlayers = [];
  const seen = new Set();
  for (const raw of (Array.isArray(players) ? players : [])) {
    const nm = String(raw || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanPlayers.push(nm);
  }

  const safeNets = Math.max(1, Math.min(4, Math.round(Number(nets) || 2)));
  const leadMin = Math.max(2, Math.min(8, Number(padUpLeadMin) || 3));
  const isCentreVenue = String(venue || '').toLowerCase() === 'centre_wicket';
  const cleanRotMode = (rotationMode === 'pairs' || rotationMode === 'nets') ? rotationMode : 'auto';

  const battingBlocks = [];
  let totalBatterMin = 0;
  mods.forEach((m, idx) => {
    if (!isBattingOpportunityModule(m)) return;
    const dur = Math.max(5, Number(m?.durationMin) || 15);
    const textHay = `${m?.title || ''} ${m?.setup || ''}`;
    const autoPairs = isCentreVenue
      || /centre[\s-]*wicket/i.test(textHay)
      || (String(m?.category || '').toLowerCase() === 'match' && /super\s+over|collapse|chase|powerplay|battlezone|do[\s-]*or[\s-]*die|plus[\s-]*minus|12[\s-]*ball|modified/i.test(textHay));
    const mode = cleanRotMode === 'pairs'
      ? 'pairs'
      : (cleanRotMode === 'nets' ? 'nets' : (autoPairs ? 'pairs' : 'nets'));
    const battersPerRound = mode === 'pairs' ? 2 : safeNets;
    const blockRole = classifyBlockOrderRole(m);
    const bowlingFocus = classifyBlockBowlingFocus(m);
    totalBatterMin += dur * battersPerRound;
    battingBlocks.push({ idx, mod: m, dur, mode, nets: mode === 'pairs' ? 1 : safeNets, battersPerRound, blockRole, bowlingFocus });
  });

  if (!cleanPlayers.length || !battingBlocks.length) {
    return {
      blockPlans: {},
      playerStats: [],
      totalBatterMin,
      chosenStintMin: 0,
      nets: safeNets,
      padUpLeadMin: leadMin,
      summary: !battingBlocks.length
        ? 'No batting or match-sim blocks in this session yet.'
        : 'Select attending players to build the session batting schedule.',
      warnings: []
    };
  }

  // Compute ideal stint duration (aim for 10-15m per batter when session time allows, never below 6m)
  let chosenStintMin = Number(targetStintMin) || 0;
  if (!chosenStintMin) {
    const rawPerPlayer = totalBatterMin / cleanPlayers.length;
    if (rawPerPlayer >= 10) {
      chosenStintMin = Math.min(15, Math.max(10, Math.round(rawPerPlayer)));
    } else {
      // Not enough total batter-minutes for 10m each -> keep stints at 8-10m so kids still get quality time
      chosenStintMin = Math.max(8, Math.min(12, Math.round(rawPerPlayer >= 8 ? rawPerPlayer : 10)));
    }
  }

  // Determine how many rounds fit cleanly in each block without shrinking stints below ~7m
  const blockSpecs = battingBlocks.map((b) => {
    const rounds = Math.max(1, Math.min(Math.floor(b.dur / Math.max(6, chosenStintMin - 2)) || 1, Math.round(b.dur / chosenStintMin) || 1));
    const roundMin = b.dur / rounds;
    return { ...b, rounds, roundMin };
  });

  // Track cumulative batting minutes & stint count per player across the whole session
  const roleOf = (nm) => {
    const r = String(playerRoles?.[nm] || 'middle').toLowerCase();
    return (r === 'top' || r === 'middle' || r === 'lower') ? r : 'middle';
  };
  const state = cleanPlayers.map((name, orderIdx) => ({
    name,
    role: roleOf(name),
    orderIdx,
    totalMin: 0,
    stints: 0,
    blocks: []
  }));

  const roleAffinity = (playerRole, blockRole) => {
    if (blockRole === 'any') {
      return playerRole === 'top' ? 1 : (playerRole === 'middle' ? 2 : 3);
    }
    if (playerRole === blockRole) return 0; // Exact match!
    if (blockRole === 'top') return playerRole === 'middle' ? 1 : 2;
    if (blockRole === 'lower') return playerRole === 'middle' ? 1 : 2;
    return 1; // middle block accepts top/lower equally as backup
  };

  const blockPlans = {};
  for (const spec of blockSpecs) {
    const slots = [];
    const usedInBlock = new Set();

    for (let r = 0; r < spec.rounds; r++) {
      const roundBatters = [];
      for (let s = 0; s < spec.battersPerRound; s++) {
        const candidates = state
          .filter((p) => !roundBatters.includes(p.name))
          .sort((a, b) => {
            const aBlockUsed = usedInBlock.has(a.name) ? 1 : 0;
            const bBlockUsed = usedInBlock.has(b.name) ? 1 : 0;
            if (a.stints !== b.stints) return a.stints - b.stints;
            if (aBlockUsed !== bBlockUsed) return aBlockUsed - bBlockUsed;
            const affA = roleAffinity(a.role, spec.blockRole);
            const affB = roleAffinity(b.role, spec.blockRole);
            if (affA !== affB) return affA - affB;
            if (Math.abs(a.totalMin - b.totalMin) > 0.5) return a.totalMin - b.totalMin;
            return a.orderIdx - b.orderIdx;
          });
        if (!candidates.length) break;
        const pick = candidates[0];
        pick.stints += 1;
        pick.totalMin += spec.roundMin;
        pick.blocks.push(`${spec.mod.title} (R${r + 1})`);
        usedInBlock.add(pick.name);
        roundBatters.push(pick.name);
      }
      slots.push(roundBatters);
    }

    blockPlans[spec.idx] = buildBlockPlanFromSlots({
      slots,
      allPlayers: cleanPlayers,
      bowlerRoles,
      durationMin: spec.dur,
      mode: spec.mode,
      nets: spec.nets,
      padUpLeadMin: leadMin,
      blockRole: spec.blockRole,
      bowlingFocus: spec.bowlingFocus
    });
  }

  const battedCount = state.filter((p) => p.stints > 0).length;
  const unbatted = state.filter((p) => p.stints === 0).map((p) => p.name);
  const avgMin = battedCount ? (state.reduce((acc, p) => acc + p.totalMin, 0) / battedCount) : 0;
  const warnings = [];
  if (unbatted.length) {
    warnings.push(`${unbatted.length} player${unbatted.length > 1 ? 's' : ''} (${unbatted.map(shortPlayerLabel).join(', ')}) don't have a batting slot at ${chosenStintMin}m/stint — add batting time, add a net, or lower stint length.`);
  }

  const pairsCount = blockSpecs.filter((b) => b.mode === 'pairs').length;
  const netsCount = blockSpecs.length - pairsCount;
  const modeLabel = pairsCount === blockSpecs.length
    ? 'Centre Wicket Pairs (2 batters)'
    : (pairsCount > 0 ? `Pairs + ${safeNets} net${safeNets > 1 ? 's' : ''}` : `${safeNets} net${safeNets > 1 ? 's' : ''}`);
  const summary = `${battedCount}/${cleanPlayers.length} players bat across ${blockSpecs.length} block${blockSpecs.length === 1 ? '' : 's'} · Avg ${avgMin.toFixed(1)}m each · ${modeLabel} · ${leadMin}m pad-up lead`;

  return {
    blockPlans,
    playerStats: state,
    totalBatterMin,
    chosenStintMin,
    nets: safeNets,
    padUpLeadMin: leadMin,
    summary,
    warnings
  };
}

/**
 * Returns the active round object + remaining seconds in that round given elapsed seconds in the module.
 */
export function getActiveRotationRound(plan, elapsedSec = 0) {
  const rounds = Array.isArray(plan?.rounds) ? plan.rounds : [];
  if (!rounds.length) return null;
  const e = Math.max(0, Number(elapsedSec) || 0);
  const leadSec = Math.max(120, (Number(plan?.padUpLeadMin) || 3) * 60);
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    if (e < r.endSec || i === rounds.length - 1) {
      const remInRound = Math.max(0, Math.round(r.endSec - e));
      return {
        round: r,
        index: i,
        totalRounds: rounds.length,
        remainingInRoundSec: remInRound,
        padUpNowUrgent: Boolean(r.padUpNext?.length && remInRound <= leadSec)
      };
    }
  }
  return {
    round: rounds[rounds.length - 1],
    index: rounds.length - 1,
    totalRounds: rounds.length,
    remainingInRoundSec: 0,
    padUpNowUrgent: false
  };
}

/**
 * Formats a compact plain-text rotation schedule for WhatsApp / clipboard session sharing.
 */
export function formatRotationScheduleText(plan) {
  const rounds = Array.isArray(plan?.rounds) ? plan.rounds : [];
  if (!rounds.length) return [];
  const leadMin = Number(plan?.padUpLeadMin) || 3;
  const lines = [];
  if (plan.preBlockPadUp?.length) {
    lines.push(`  Pre-Block (-${leadMin}m): Pad Up -> ${plan.preBlockPadUp.map(shortPlayerLabel).join(', ')}`);
  }
  for (const r of rounds) {
    const batTxt = r.battingAssignments
      .map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`)
      .join(' | ');
    const padTxt = r.padUpNext.length
      ? ` | At ${r.padUpTriggerLabel} (-${leadMin}m) Pad Up: ${r.padUpNext.map(shortPlayerLabel).join(', ')}`
      : ' | Last round (strip pads in debrief)';
    lines.push(`  R${r.roundNum} (${r.timeLabel}) Bat [${batTxt}]${padTxt}`);
  }
  return lines;
}
