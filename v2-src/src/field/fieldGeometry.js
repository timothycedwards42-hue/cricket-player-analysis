export const BOUNDARY_RADIUS = 0.94;
export const INNER_RING_RADIUS = 0.48;
export const PITCH_HALF_W = 0.055;
export const PITCH_HALF_H = 0.165;
export const BATTER_Y = -0.14;
export const BOWLER_Y = 0.175;
export const WK_Y = -0.255;

export const FIELD_PRESETS = [
  {
    id: 'powerplay_attack',
    name: 'Powerplay Attack (Pace)',
    phase: 'Powerplay (Overs 1–6)',
    description: 'Two slips and gully with ring catchers to attack the new ball.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.12, y: -0.29, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.20, y: -0.26, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: -0.32, y: -0.17, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: -0.42, y: -0.02, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: -0.38, y: 0.22, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: -0.22, y: 0.41, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: 0.24, y: 0.39, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: 0.44, y: -0.01, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.38, y: -0.64, playerName: '' }
    ]
  },
  {
    id: 'powerplay_balanced',
    name: 'Powerplay Balanced',
    phase: 'Powerplay (Overs 1–6)',
    description: 'One slip with third man and fine leg protecting edges and glances.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.14, y: -0.28, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.42, y: -0.02, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: -0.38, y: 0.22, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: -0.21, y: 0.41, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: 0.22, y: 0.40, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: 0.38, y: 0.21, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: 0.43, y: -0.03, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: -0.46, y: -0.64, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.40, y: -0.66, playerName: '' }
    ]
  },
  {
    id: 'middle_pace',
    name: 'Middle Overs — Pace',
    phase: 'Middle Overs',
    description: 'Four boundary riders covering square and straight pockets while saving singles.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.41, y: -0.06, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.38, y: 0.20, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: -0.22, y: 0.40, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: 0.21, y: 0.41, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: 0.42, y: -0.02, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: -0.50, y: -0.63, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: -0.78, y: 0.32, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: 0.76, y: 0.36, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.42, y: -0.68, playerName: '' }
    ]
  },
  {
    id: 'middle_offspin',
    name: 'Middle Overs — Off Spin',
    phase: 'Middle Overs',
    description: 'Four deep catchers down the ground and on the leg side with a slip and tight ring.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.13, y: -0.27, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.42, y: -0.04, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: -0.39, y: 0.20, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: -0.22, y: 0.40, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: 0.30, y: 0.22, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: -0.34, y: 0.77, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: 0.34, y: 0.77, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: 0.74, y: 0.38, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.82, y: -0.04, playerName: '' }
    ]
  },
  {
    id: 'middle_legspin',
    name: 'Middle Overs — Leg Spin',
    phase: 'Middle Overs',
    description: 'Slip and short fine leg with sweepers protecting cover, straight, and midwicket.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.13, y: -0.27, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.43, y: -0.04, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: -0.35, y: 0.27, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: -0.21, y: 0.40, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: 0.24, y: -0.32, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: -0.78, y: 0.30, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: -0.33, y: 0.78, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: 0.32, y: 0.78, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.74, y: 0.38, playerName: '' }
    ]
  },
  {
    id: 'death_wide',
    name: 'Death Overs — Wide Yorkers',
    phase: 'Death Overs',
    description: '6-3 off-side split loading five boundary fielders on the off side and straight.',
    fielders: [
      { id: 'wk', role: 'wk', num: 0, label: 'WK', x: 0, y: WK_Y, playerName: '' },
      { id: 'bwl', role: 'bowler', num: 0, label: 'BWL', x: 0, y: 0.195, playerName: '' },
      { id: 'f1', role: 'fielder', num: 1, x: -0.38, y: 0.22, playerName: '' },
      { id: 'f2', role: 'fielder', num: 2, x: -0.21, y: 0.40, playerName: '' },
      { id: 'f3', role: 'fielder', num: 3, x: 0.22, y: 0.39, playerName: '' },
      { id: 'f4', role: 'fielder', num: 4, x: 0.24, y: -0.33, playerName: '' },
      { id: 'f5', role: 'fielder', num: 5, x: -0.52, y: -0.62, playerName: '' },
      { id: 'f6', role: 'fielder', num: 6, x: -0.82, y: -0.02, playerName: '' },
      { id: 'f7', role: 'fielder', num: 7, x: -0.76, y: 0.35, playerName: '' },
      { id: 'f8', role: 'fielder', num: 8, x: -0.35, y: 0.78, playerName: '' },
      { id: 'f9', role: 'fielder', num: 9, x: 0.35, y: 0.78, playerName: '' }
    ]
  }
];

export function clonePresetFielders(presetId = 'powerplay_attack') {
  const preset = FIELD_PRESETS.find((p) => p.id === presetId) || FIELD_PRESETS[0];
  return preset.fielders.map((f) => ({ ...f }));
}

export function clampToFieldBounds(x, y) {
  let nx = Number.isFinite(Number(x)) ? Number(x) : 0;
  let ny = Number.isFinite(Number(y)) ? Number(y) : 0;

  // Keep inside the boundary rope with token margin.
  const maxR = BOUNDARY_RADIUS - 0.03;
  const r = Math.hypot(nx, ny);
  if (r > maxR && r > 0) {
    const scale = maxR / r;
    nx *= scale;
    ny *= scale;
  }

  // Keep fielders clear of the central pitch strip.
  const padX = PITCH_HALF_W + 0.035;
  const padY = PITCH_HALF_H + 0.035;
  if (Math.abs(nx) < padX && Math.abs(ny) < padY) {
    const pushX = padX - Math.abs(nx);
    const pushY = padY - Math.abs(ny);
    if (pushX <= pushY) {
      nx = nx >= 0 ? padX : -padX;
    } else {
      ny = ny >= 0 ? padY : -padY;
    }
  }

  return {
    x: Number(nx.toFixed(4)),
    y: Number(ny.toFixed(4))
  };
}

/**
 * Classifies a normalized field coordinate into a cricket fielding position.
 * Facing south at y = BATTER_Y: for RHB, viewer-left (x < 0) is the off side;
 * for LHB, viewer-right (x > 0) is the off side.
 */
export function classifyFieldPosition(x, y, batterHand = 'rhb') {
  const hand = String(batterHand || 'rhb').toLowerCase() === 'lhb' ? 'lhb' : 'rhb';
  const offX = hand === 'lhb' ? Number(x) : -Number(x);
  const py = Number(y);
  const r = Math.hypot(Number(x), py);
  const dy = py - BATTER_Y;
  const isOff = offX >= 0;
  const absOff = Math.abs(offX);
  const isDeep = r > INNER_RING_RADIUS + 0.08;

  // Behind the popping crease (batter's back/side)
  if (dy < -0.02) {
    if (isOff) {
      if (isDeep) {
        return absOff < 0.62 ? 'Third Man' : 'Deep Backward Point';
      }
      if (r < 0.34) {
        if (absOff < 0.16) return 'Slip';
        if (absOff < 0.25) return 'Second Slip';
        return 'Gully';
      }
      if (absOff < 0.34) return 'Short Third Man';
      return 'Backward Point';
    }
    if (isDeep) {
      return absOff < 0.56 ? 'Fine Leg' : 'Deep Backward Square Leg';
    }
    if (r < 0.34 && absOff < 0.18) return 'Leg Slip';
    if (absOff < 0.34) return 'Short Fine Leg';
    return 'Backward Square Leg';
  }

  // Square to slightly forward
  if (dy < 0.22) {
    if (isOff) {
      if (r < 0.28) return 'Silly Point';
      if (isDeep) return dy < 0.10 ? 'Deep Point' : 'Deep Cover Point';
      return dy < 0.14 ? 'Point' : 'Cover Point';
    }
    if (r < 0.28) return 'Short Leg';
    if (isDeep) return 'Deep Square Leg';
    return 'Square Leg';
  }

  // Forward arc (covers / midwicket)
  if (dy < 0.52) {
    if (isOff) {
      if (r < 0.28) return 'Silly Mid-Off';
      if (isDeep) return dy < 0.38 ? 'Deep Cover' : 'Deep Extra Cover';
      return dy < 0.39 ? 'Cover' : 'Extra Cover';
    }
    if (isDeep) return dy < 0.42 ? 'Deep Midwicket' : 'Cow Corner';
    return 'Midwicket';
  }

  // Straight down the ground
  if (isOff) {
    return isDeep ? 'Long-Off' : 'Mid-Off';
  }
  return isDeep ? 'Long-On' : 'Mid-On';
}

export function flipFieldForHand(fielders, fromHand = 'rhb', toHand = 'lhb') {
  const src = String(fromHand || 'rhb').toLowerCase() === 'lhb' ? 'lhb' : 'rhb';
  const dst = String(toHand || 'rhb').toLowerCase() === 'lhb' ? 'lhb' : 'rhb';
  const list = Array.isArray(fielders) ? fielders : [];
  if (src === dst) return list.map((f) => ({ ...f }));
  return list.map((f) => {
    if (!f) return f;
    if (f.role === 'wk' || f.role === 'bowler') return { ...f, x: 0 };
    return { ...f, x: Number((-Number(f.x || 0)).toFixed(4)) };
  });
}

export function analyzeFieldSetup(fielders, batterHand = 'rhb') {
  const hand = String(batterHand || 'rhb').toLowerCase() === 'lhb' ? 'lhb' : 'rhb';
  const outfielders = (Array.isArray(fielders) ? fielders : []).filter((f) => f && f.role === 'fielder');

  let insideCircle = 0;
  let outsideCircle = 0;
  let offSide = 0;
  let legSide = 0;
  let legBehindSquare = 0;

  for (const f of outfielders) {
    const r = Math.hypot(Number(f.x || 0), Number(f.y || 0));
    if (r <= INNER_RING_RADIUS + 0.015) insideCircle += 1;
    else outsideCircle += 1;

    const offX = hand === 'lhb' ? Number(f.x || 0) : -Number(f.x || 0);
    if (offX >= 0) offSide += 1;
    else {
      legSide += 1;
      if (Number(f.y || 0) < BATTER_Y + 0.02) {
        legBehindSquare += 1;
      }
    }
  }

  const warnings = [];
  if (legSide > 5) warnings.push(`More than 5 fielders on the leg side (${legSide})`);
  if (legBehindSquare > 2) warnings.push(`More than 2 fielders behind square on the leg side (${legBehindSquare})`);
  if (outsideCircle > 2) warnings.push(`${outsideCircle} outside 30yd circle (Powerplay limit is 2)`);

  return {
    outfielderCount: outfielders.length,
    insideCircle,
    outsideCircle,
    offSide,
    legSide,
    legBehindSquare,
    powerplayOk: outsideCircle <= 2,
    middleOversOk: outsideCircle <= 4,
    legalField: legSide <= 5 && legBehindSquare <= 2,
    warnings
  };
}
