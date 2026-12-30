// Net & Centre-Wicket Player Rotation & Staggered Pad-Up Schedule Engine
// Plans exactly who is batting, who needs to pad up on-deck, who is bowling/fielding,
// and who is stripping pads for every round of a training block.

export function shortPlayerLabel(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export function formatMmSs(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/**
 * Generates a balanced rotation & pad-up schedule for a training module.
 *
 * @param {object} opts
 * @param {string[]} opts.players - Ordered list of attending player names
 * @param {number} opts.durationMin - Total module duration in minutes
 * @param {'nets'|'pairs'} opts.mode - 'nets' (1 batter per net) or 'pairs' (2 batters at crease)
 * @param {number} opts.nets - Number of nets (1-4) when mode === 'nets'
 * @returns {object} rotationPlan
 */
export function buildNetRotationSchedule({
  players = [],
  durationMin = 25,
  mode = 'nets',
  nets = 2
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

  const safeDur = Math.max(5, Number(durationMin) || 25);
  const cleanMode = mode === 'pairs' ? 'pairs' : 'nets';
  const safeNets = cleanMode === 'pairs' ? 1 : Math.max(1, Math.min(4, Math.round(Number(nets) || 2)));
  const battersPerRound = cleanMode === 'pairs' ? 2 : safeNets;

  if (!cleanPlayers.length) {
    return {
      mode: cleanMode,
      nets: safeNets,
      battersPerRound,
      durationMin: safeDur,
      players: [],
      preBlockPadUp: [],
      roundDurationSec: safeDur * 60,
      rounds: [],
      summary: 'Select attending players to generate a rotation schedule.'
    };
  }

  // Group players into batting slots so everyone bats once (when possible)
  const slots = [];
  for (let i = 0; i < cleanPlayers.length; i += battersPerRound) {
    slots.push(cleanPlayers.slice(i, i + battersPerRound));
  }
  const roundCount = slots.length;
  const totalSec = safeDur * 60;
  const roundDurationSec = Math.max(60, Math.floor(totalSec / roundCount));

  const rounds = slots.map((batters, idx) => {
    const startSec = idx * roundDurationSec;
    const endSec = idx === roundCount - 1 ? totalSec : (idx + 1) * roundDurationSec;
    const nextBatters = idx + 1 < roundCount ? slots[idx + 1] : [];
    const prevBatters = idx > 0 ? slots[idx - 1] : [];

    const batSet = new Set(batters.map((p) => p.toLowerCase()));
    const padSet = new Set(nextBatters.map((p) => p.toLowerCase()));
    const stripSet = new Set(prevBatters.map((p) => p.toLowerCase()));

    // Active bowlers/fielders: everyone not currently batting or padding up for next round
    // (Players who just finished batting strip pads for ~1-2m then rejoin bowling/fielding)
    const activeBowlers = cleanPlayers.filter((p) => {
      const k = p.toLowerCase();
      return !batSet.has(k) && !padSet.has(k) && !stripSet.has(k);
    });
    // If squad is small so activeBowlers is thin, include stripping players in bowling note
    const bowlingAll = cleanPlayers.filter((p) => {
      const k = p.toLowerCase();
      return !batSet.has(k) && !padSet.has(k);
    });

    // Assign batters to named stations (Net 1, Net 2... or Crease Pair)
    const battingAssignments = cleanMode === 'pairs'
      ? [{ station: 'Crease Pair', batters }]
      : batters.map((b, bIdx) => ({ station: `Net ${bIdx + 1}`, batters: [b] }));

    // Distribute bowlers evenly across active nets
    const bowlingAssignments = [];
    const pool = activeBowlers.length >= safeNets ? activeBowlers : bowlingAll;
    if (cleanMode === 'pairs') {
      bowlingAssignments.push({ station: 'Bowl / Field', bowlers: pool });
    } else {
      const activeNetCount = Math.max(1, batters.length);
      for (let n = 0; n < activeNetCount; n++) {
        bowlingAssignments.push({ station: `Net ${n + 1}`, bowlers: [] });
      }
      pool.forEach((p, pIdx) => {
        bowlingAssignments[pIdx % activeNetCount].bowlers.push(p);
      });
    }

    return {
      roundNum: idx + 1,
      startSec,
      endSec,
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
  const summary = `${cleanPlayers.length} players · ${roundCount} round${roundCount === 1 ? '' : 's'} (~${roundMinTxt}m each) · Every player bats & bowls`;

  return {
    mode: cleanMode,
    nets: safeNets,
    battersPerRound,
    durationMin: safeDur,
    players: cleanPlayers,
    preBlockPadUp,
    roundDurationSec,
    rounds,
    summary
  };
}

/**
 * Returns the active round object + remaining seconds in that round given elapsed seconds in the module.
 */
export function getActiveRotationRound(plan, elapsedSec = 0) {
  const rounds = Array.isArray(plan?.rounds) ? plan.rounds : [];
  if (!rounds.length) return null;
  const e = Math.max(0, Number(elapsedSec) || 0);
  for (let i = 0; i < rounds.length; i++) {
    const r = rounds[i];
    if (e < r.endSec || i === rounds.length - 1) {
      return {
        round: r,
        index: i,
        totalRounds: rounds.length,
        remainingInRoundSec: Math.max(0, Math.round(r.endSec - e))
      };
    }
  }
  return {
    round: rounds[rounds.length - 1],
    index: rounds.length - 1,
    totalRounds: rounds.length,
    remainingInRoundSec: 0
  };
}

/**
 * Formats a compact plain-text rotation schedule for WhatsApp / clipboard session sharing.
 */
export function formatRotationScheduleText(plan) {
  const rounds = Array.isArray(plan?.rounds) ? plan.rounds : [];
  if (!rounds.length) return [];
  const lines = [];
  if (plan.preBlockPadUp?.length) {
    lines.push(`  Pre-Block (-5m): Pad Up -> ${plan.preBlockPadUp.map(shortPlayerLabel).join(', ')}`);
  }
  for (const r of rounds) {
    const batTxt = r.battingAssignments
      .map((a) => `${a.station}: ${a.batters.map(shortPlayerLabel).join(' & ')}`)
      .join(' | ');
    const padTxt = r.padUpNext.length
      ? ` | Pad Up: ${r.padUpNext.map(shortPlayerLabel).join(', ')}`
      : ' | Last round (strip pads in debrief)';
    lines.push(`  R${r.roundNum} (${r.timeLabel}) Bat [${batTxt}]${padTxt}`);
  }
  return lines;
}
