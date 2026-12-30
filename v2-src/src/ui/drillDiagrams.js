// Tactical Cricket Whiteboard SVG Diagrams for COACH_TRAINING_LIBRARY (56 drills)
// + optional image / video URL attachment renderer for custom drills.
// Zero external dependencies; works 100% offline in Coach Portal & Field Mode PWA.

import { COACH_TRAINING_LIBRARY } from '../data/teamDrillLibrary.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, text = '') {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== '') node.textContent = text;
  return node;
}

function createBoard({ bg = 'turf', caption = '' } = {}) {
  const W = 360;
  const H = 192;
  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'drill-diagram-svg',
    role: 'img',
    'aria-label': caption || 'Tactical drill diagram'
  });

  const defs = el('defs');
  const addMarker = (id, color) => {
    const m = el('marker', {
      id,
      viewBox: '0 0 10 10',
      refX: '8',
      refY: '5',
      markerWidth: '5.5',
      markerHeight: '5.5',
      orient: 'auto-start-reverse'
    });
    m.appendChild(el('path', { d: 'M 0 1.5 L 10 5 L 0 8.5 z', fill: color }));
    defs.appendChild(m);
  };
  addMarker('dd-arr-ball', '#fde047');
  addMarker('dd-arr-run', '#38bdf8');
  addMarker('dd-arr-throw', '#fb923c');
  addMarker('dd-arr-green', '#34d399');
  addMarker('dd-arr-white', '#e2e8f0');

  const grad = el('radialGradient', { id: 'dd-turf', cx: '50%', cy: '45%', r: '70%' });
  grad.appendChild(el('stop', { offset: '0%', 'stop-color': bg === 'huddle' ? '#1e293b' : '#17432e' }));
  grad.appendChild(el('stop', { offset: '100%', 'stop-color': bg === 'huddle' ? '#0f172a' : '#0b2218' }));
  defs.appendChild(grad);
  svg.appendChild(defs);

  svg.appendChild(el('rect', {
    x: 1, y: 1, width: W - 2, height: H - 2, rx: 10,
    fill: 'url(#dd-turf)', stroke: 'rgba(148,163,184,0.28)', 'stroke-width': 1.2
  }));

  // Subtle tactical grass stripes
  if (bg !== 'huddle') {
    for (let x = 24; x < W - 12; x += 36) {
      svg.appendChild(el('rect', {
        x, y: 2, width: 18, height: H - 4,
        fill: 'rgba(255,255,255,0.022)'
      }));
    }
  }

  const g = {
    svg,
    pitchH(x = 55, y = 76, w = 250, h = 36) {
      svg.appendChild(el('rect', {
        x, y, width: w, height: h, rx: 3,
        fill: '#b9975b', 'fill-opacity': 0.85,
        stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 1
      }));
      // Popping creases
      svg.appendChild(el('line', { x1: x + 22, y1: y - 3, x2: x + 22, y2: y + h + 3, stroke: '#fff', 'stroke-width': 1.3 }));
      svg.appendChild(el('line', { x1: x + w - 22, y1: y - 3, x2: x + w - 22, y2: y + h + 3, stroke: '#fff', 'stroke-width': 1.3 }));
    },
    pitchV(x = 160, y = 24, w = 40, h = 142) {
      svg.appendChild(el('rect', {
        x, y, width: w, height: h, rx: 3,
        fill: '#b9975b', 'fill-opacity': 0.85,
        stroke: 'rgba(255,255,255,0.45)', 'stroke-width': 1
      }));
      svg.appendChild(el('line', { x1: x - 4, y1: y + 18, x2: x + w + 4, y2: y + 18, stroke: '#fff', 'stroke-width': 1.3 }));
      svg.appendChild(el('line', { x1: x - 4, y1: y + h - 18, x2: x + w + 4, y2: y + h - 18, stroke: '#fff', 'stroke-width': 1.3 }));
    },
    netWalls(x = 38, y = 30, w = 284, h = 128) {
      svg.appendChild(el('rect', {
        x, y, width: w, height: h, rx: 4,
        fill: 'none', stroke: 'rgba(226,232,240,0.42)', 'stroke-width': 1.5, 'stroke-dasharray': '5 3'
      }));
    },
    oval(cx = 180, cy = 94, rx = 152, ry = 80, ringRx = 72, ringRy = 42) {
      svg.appendChild(el('ellipse', {
        cx, cy, rx, ry,
        fill: 'rgba(22,101,52,0.28)', stroke: 'rgba(248,250,252,0.55)', 'stroke-width': 1.5
      }));
      if (ringRx && ringRy) {
        svg.appendChild(el('ellipse', {
          cx, cy, rx: ringRx, ry: ringRy,
          fill: 'none', stroke: 'rgba(250,204,21,0.55)', 'stroke-width': 1.2, 'stroke-dasharray': '4 3'
        }));
      }
    },
    ring(cx, cy, r, color = 'rgba(248,113,113,0.75)', fill = 'rgba(248,113,113,0.08)') {
      svg.appendChild(el('circle', {
        cx, cy, r, fill, stroke: color, 'stroke-width': 1.3, 'stroke-dasharray': '4 3'
      }));
    },
    stumps(x, y, vertical = false) {
      if (vertical) {
        for (const dx of [-5, 0, 5]) {
          svg.appendChild(el('circle', { cx: x + dx, cy: y, r: 1.9, fill: '#fef08a', stroke: '#713f12', 'stroke-width': 0.7 }));
        }
      } else {
        for (const dy of [-5, 0, 5]) {
          svg.appendChild(el('circle', { cx: x, cy: y + dy, r: 1.9, fill: '#fef08a', stroke: '#713f12', 'stroke-width': 0.7 }));
        }
      }
    },
    cone(x, y, color = '#fb923c') {
      svg.appendChild(el('polygon', {
        points: `${x},${y - 5.5} ${x - 5},${y + 4.5} ${x + 5},${y + 4.5}`,
        fill: color, stroke: '#0f172a', 'stroke-width': 0.9
      }));
    },
    gate(x1, y1, x2, y2, color = '#fb923c', lbl = '') {
      svg.appendChild(el('line', {
        x1, y1, x2, y2, stroke: color, 'stroke-width': 1.8, 'stroke-dasharray': '3 2', 'stroke-opacity': 0.75
      }));
      this.cone(x1, y1, color);
      this.cone(x2, y2, color);
      if (lbl) {
        this.label((x1 + x2) / 2, Math.min(y1, y2) - 9, lbl, color, 8.5);
      }
    },
    zone(x, y, w, h, lbl = '', color = '#38bdf8') {
      svg.appendChild(el('rect', {
        x, y, width: w, height: h, rx: 4,
        fill: color, 'fill-opacity': 0.22,
        stroke: color, 'stroke-width': 1.3, 'stroke-dasharray': '3 2'
      }));
      if (lbl) {
        svg.appendChild(el('text', {
          x: x + w / 2, y: y + h / 2 + 3,
          'text-anchor': 'middle', fill: '#f8fafc', 'font-size': 8.5, 'font-weight': 700
        }, lbl));
      }
    },
    hoop(x, y, rx = 14, ry = 10, lbl = '') {
      svg.appendChild(el('ellipse', {
        cx: x, cy: y, rx, ry,
        fill: 'rgba(250,204,21,0.18)', stroke: '#facc15', 'stroke-width': 2
      }));
      if (lbl) this.label(x, y + ry + 10, lbl, '#fde047', 8);
    },
    player(x, y, code = 'P', role = 'fielder', sub = '') {
      const palette = {
        batter: '#38bdf8',
        bowler: '#f59e0b',
        feeder: '#f59e0b',
        fielder: '#34d399',
        wk: '#a78bfa',
        coach: '#f472b6'
      };
      const fill = palette[role] || '#34d399';
      svg.appendChild(el('circle', {
        cx: x, cy: y, r: 9.5,
        fill, stroke: '#0f172a', 'stroke-width': 1.4
      }));
      svg.appendChild(el('text', {
        x, y: y + 3.2,
        'text-anchor': 'middle', fill: '#0f172a', 'font-size': 8.5, 'font-weight': 800
      }, code));
      if (sub) {
        this.label(x, y + 18, sub, '#cbd5e1', 8);
      }
    },
    arrow(x1, y1, x2, y2, type = 'ball', dashed = null) {
      const cfg = {
        ball: { color: '#fde047', marker: 'url(#dd-arr-ball)', dash: '4 3' },
        run: { color: '#38bdf8', marker: 'url(#dd-arr-run)', dash: '' },
        throw: { color: '#fb923c', marker: 'url(#dd-arr-throw)', dash: '5 2' },
        green: { color: '#34d399', marker: 'url(#dd-arr-green)', dash: '' },
        white: { color: '#e2e8f0', marker: 'url(#dd-arr-white)', dash: '3 3' }
      }[type] || { color: '#fde047', marker: 'url(#dd-arr-ball)', dash: '4 3' };
      const d = dashed === null ? cfg.dash : (dashed ? '4 3' : '');
      svg.appendChild(el('line', {
        x1, y1, x2, y2,
        stroke: cfg.color, 'stroke-width': 1.8,
        'stroke-dasharray': d || null,
        'marker-end': cfg.marker
      }));
    },
    curve(d, type = 'ball', dashed = null) {
      const cfg = {
        ball: { color: '#fde047', marker: 'url(#dd-arr-ball)', dash: '4 3' },
        run: { color: '#38bdf8', marker: 'url(#dd-arr-run)', dash: '' },
        throw: { color: '#fb923c', marker: 'url(#dd-arr-throw)', dash: '5 2' },
        green: { color: '#34d399', marker: 'url(#dd-arr-green)', dash: '' }
      }[type] || { color: '#fde047', marker: 'url(#dd-arr-ball)', dash: '4 3' };
      const ds = dashed === null ? cfg.dash : (dashed ? '4 3' : '');
      svg.appendChild(el('path', {
        d, fill: 'none', stroke: cfg.color, 'stroke-width': 1.8,
        'stroke-dasharray': ds || null, 'marker-end': cfg.marker
      }));
    },
    label(x, y, text, color = '#e2e8f0', size = 8.8, anchor = 'middle') {
      svg.appendChild(el('text', {
        x, y, 'text-anchor': anchor, fill: color,
        'font-size': size, 'font-weight': 600
      }, text));
    },
    badge(x, y, text, color = '#38bdf8') {
      const w = Math.max(36, text.length * 5.2 + 12);
      svg.appendChild(el('rect', {
        x: x - w / 2, y: y - 8, width: w, height: 15, rx: 7.5,
        fill: 'rgba(15,23,42,0.86)', stroke: color, 'stroke-width': 1
      }));
      svg.appendChild(el('text', {
        x, y: y + 2.5, 'text-anchor': 'middle', fill: '#f8fafc', 'font-size': 8, 'font-weight': 700
      }, text));
    },
    step(x, y, num, title, sub = '') {
      svg.appendChild(el('rect', {
        x: x - 48, y: y - 24, width: 96, height: 50, rx: 7,
        fill: 'rgba(15,23,42,0.68)', stroke: 'rgba(148,163,184,0.35)', 'stroke-width': 1
      }));
      svg.appendChild(el('circle', { cx: x - 34, cy: y - 10, r: 8, fill: '#38bdf8' }));
      svg.appendChild(el('text', { x: x - 34, y: y - 7, 'text-anchor': 'middle', fill: '#0f172a', 'font-size': 9, 'font-weight': 800 }, String(num)));
      svg.appendChild(el('text', { x: x + 6, y: y - 7, 'text-anchor': 'middle', fill: '#f8fafc', 'font-size': 8.5, 'font-weight': 700 }, title));
      if (sub) svg.appendChild(el('text', { x, y: y + 12, 'text-anchor': 'middle', fill: '#cbd5e1', 'font-size': 7.8 }, sub));
    },
    footer(text) {
      svg.appendChild(el('rect', { x: 8, y: 171, width: 344, height: 16, rx: 4, fill: 'rgba(15,23,42,0.72)' }));
      svg.appendChild(el('text', {
        x: 180, y: 182, 'text-anchor': 'middle', fill: '#cbd5e1', 'font-size': 7.8, 'font-weight': 600
      }, text));
    }
  };
  return g;
}

// Bespoke tactical diagrams for all 56 COACH_TRAINING_LIBRARY drills
const DRILL_DRAWERS = {
  // === BATTING (12) ===
  lib_bat_bobble_timing() {
    const g = createBoard({ caption: 'Bobble-Feed Contact & Still Head' });
    g.pitchH(45, 74, 270, 38);
    g.stumps(62, 93);
    g.player(88, 93, 'B', 'batter', 'Batter');
    g.player(292, 93, 'F', 'feeder', 'Feeder (6-8m)');
    g.gate(205, 62, 205, 124, '#fb923c', 'Target Gate');
    g.curve('M 280 93 Q 252 80 230 93 Q 205 82 180 93 Q 150 84 102 93', 'ball');
    g.arrow(100, 93, 218, 93, 'green', false);
    g.badge(188, 30, '6-8m Bobble Feed · Swap every 8 balls', '#fde047');
    g.footer('B = Batter  ·  F = Feeder  ·  Yellow = Bobble feed  ·  Green = Drive through cones');
    return g.svg;
  },
  lib_bat_cone_tap_footwork() {
    const g = createBoard({ caption: 'Cone-Tap & Line-and-Go Footwork Base' });
    g.pitchH(55, 74, 250, 38);
    g.stumps(66, 93);
    g.player(100, 93, 'B', 'batter');
    g.cone(100, 62, '#38bdf8');
    g.cone(100, 124, '#f472b6');
    g.label(100, 50, 'Tap L (0.5m)', '#38bdf8', 7.8);
    g.label(100, 138, 'Tap R (0.5m)', '#f472b6', 7.8);
    g.arrow(100, 82, 100, 69, 'run');
    g.arrow(100, 104, 100, 117, 'run');
    g.player(290, 93, 'F', 'feeder', 'Feeder');
    g.gate(220, 66, 220, 120, '#fb923c', '8m Gate');
    g.arrow(278, 93, 114, 93, 'ball');
    g.arrow(112, 93, 232, 93, 'green', false);
    g.footer('1. Tap side cone on call  ·  2. Reset balanced  ·  3. Step & drive through 8m gate');
    return g.svg;
  },
  lib_bat_drop_feed_gates() {
    const g = createBoard({ caption: 'Drop-Feed Straight Drive Gates' });
    g.pitchH(45, 74, 270, 38);
    g.stumps(60, 93);
    g.player(88, 93, 'B', 'batter', 'Batter');
    g.player(146, 70, 'F', 'feeder', 'Drop-Feed');
    g.gate(245, 42, 245, 78, '#34d399', 'Mid-Off Gate');
    g.gate(245, 108, 245, 144, '#38bdf8', 'Mid-On Gate');
    g.arrow(138, 76, 104, 90, 'ball');
    g.arrow(100, 90, 258, 60, 'green', false);
    g.arrow(100, 96, 258, 126, 'run', false);
    g.badge(185, 22, 'Drive along carpet through 6-8m gates', '#34d399');
    g.footer('U9-U11: Tee or drop-feed  ·  U12+: Firm underarm / half-volley');
    return g.svg;
  },
  lib_bat_two_bounce_wait() {
    const g = createBoard({ caption: 'Two-Bounce Wait & Back-Foot Punch' });
    g.pitchH(42, 74, 276, 38);
    g.stumps(56, 93);
    g.player(88, 93, 'B', 'batter', 'Back & Across');
    g.player(298, 93, 'F', 'feeder', 'Feeder (10-12m)');
    g.curve('M 286 93 Q 245 72 212 93 Q 175 68 138 93 Q 118 82 100 90', 'ball');
    g.label(212, 108, '1st bounce', '#fde047', 7.8);
    g.label(138, 108, '2nd bounce', '#fde047', 7.8);
    g.gate(210, 34, 245, 56, '#fb923c', 'Off-Side Punch');
    g.gate(220, 122, 220, 152, '#34d399', 'Straight');
    g.arrow(98, 86, 222, 48, 'green', false);
    g.footer('Wait for 2nd bounce at waist height  ·  Step back & across  ·  Punch down');
    return g.svg;
  },
  lib_bat_hit_call_run() {
    const g = createBoard({ caption: 'Hit, Call & Slide the Bat (Gap Running)' });
    g.oval(180, 88, 152, 74, 72, 42);
    g.pitchH(126, 78, 108, 20);
    g.stumps(132, 88);
    g.stumps(228, 88);
    g.player(146, 88, 'B1', 'batter');
    g.player(214, 88, 'B2', 'batter');
    g.player(104, 88, 'WK', 'wk');
    g.player(235, 36, 'FD', 'fielder');
    g.player(286, 94, 'FD', 'fielder');
    g.player(170, 146, 'FD', 'fielder');
    g.arrow(154, 84, 228, 42, 'ball');
    g.arrow(152, 98, 210, 98, 'run');
    g.arrow(208, 78, 150, 78, 'run');
    g.badge(180, 24, '15m Ring (U9-U11) / 10m (U12+)', '#facc15');
    g.badge(180, 126, '"YES / NO / WAIT" + Slide Bat', '#38bdf8');
    g.footer('Hit into gap -> Loud call -> Sprint & slide bat over crease before throw to WK');
    return g.svg;
  },
  lib_bat_gap_zones() {
    const g = createBoard({ caption: 'Target Zones (The Gap Game)' });
    g.oval(180, 90, 150, 74, 0, 0);
    g.pitchV(166, 52, 28, 76);
    g.stumps(180, 60, true);
    g.player(180, 74, 'B', 'batter');
    g.player(180, 134, 'F', 'feeder');
    g.gate(72, 72, 92, 102, '#38bdf8', 'Cover');
    g.gate(268, 72, 288, 102, '#34d399', 'Mid-Wkt');
    g.gate(76, 36, 104, 48, '#fbbf24', 'Bk Pt');
    g.gate(256, 36, 284, 48, '#f472b6', 'Sq Leg');
    g.arrow(180, 122, 180, 86, 'ball');
    g.arrow(172, 76, 94, 86, 'green', false);
    g.arrow(188, 76, 266, 86, 'green', false);
    g.footer('Score runs ONLY through active colour cone gate · Rotate colour every 6 balls');
    return g.svg;
  },
  lib_bat_channel_leave() {
    const g = createBoard({ caption: 'Off-Stump Channel: Leave or Play Cones' });
    g.netWalls(36, 24, 288, 136);
    g.pitchH(52, 68, 256, 48);
    g.stumps(66, 92);
    g.player(92, 96, 'B', 'batter');
    g.player(296, 92, 'BW', 'bowler', '18-20m');
    g.zone(134, 62, 46, 22, 'LEAVE +2', '#facc15');
    g.cone(138, 66, '#fb923c');
    g.cone(176, 66, '#fb923c');
    g.zone(98, 72, 32, 34, 'DRIVE +2', '#34d399');
    g.arrow(284, 90, 155, 73, 'ball');
    g.badge(215, 42, '5th-6th Stump Corridor (-2 fishing)', '#f87171');
    g.footer('Stage 2-3+ (Helmet) · +2 Leave outside off · +2 Crisp drive/cut · -2 Fishing');
    return g.svg;
  },
  lib_bat_backfoot_pull_cut() {
    const g = createBoard({ caption: 'Back-Foot Cut & Pull Reaction Feeds' });
    g.pitchH(44, 72, 272, 42);
    g.stumps(58, 93);
    g.player(88, 93, 'B', 'batter', 'Back & Across');
    g.player(296, 93, 'F', 'feeder', '14-16m');
    g.zone(156, 66, 36, 18, 'SHORT OFF', '#38bdf8');
    g.zone(156, 102, 36, 18, 'SHORT HIP', '#f472b6');
    g.arrow(284, 90, 102, 82, 'ball');
    g.arrow(284, 96, 102, 106, 'ball');
    g.arrow(92, 82, 165, 34, 'run', false);
    g.arrow(92, 104, 165, 150, 'throw', false);
    g.badge(188, 28, 'CUT DOWN', '#38bdf8');
    g.badge(188, 154, 'PULL DOWN', '#f472b6');
    g.footer('Alternate short-off (Cut) & short-hip (Pull) · Roll wrists into turf');
    return g.svg;
  },
  lib_bat_spin_footwork() {
    const g = createBoard({ caption: 'Spin Footwork & Strike Rotation Circuit' });
    g.netWalls(36, 24, 288, 136);
    g.pitchH(52, 70, 256, 44);
    g.stumps(66, 92);
    g.player(106, 92, 'B', 'batter');
    g.player(292, 92, 'SP', 'bowler', 'Spinner');
    // Depth line & Forward press line
    g.svg.appendChild(el('line', { x1: 82, y1: 62, x2: 82, y2: 122, stroke: '#f472b6', 'stroke-width': 2.2 }));
    g.svg.appendChild(el('line', { x1: 152, y1: 62, x2: 152, y2: 122, stroke: '#34d399', 'stroke-width': 2.2 }));
    g.badge(82, 46, 'Back-Foot Line', '#f472b6');
    g.badge(156, 46, 'Forward Press (1.5m)', '#34d399');
    g.arrow(106, 82, 146, 82, 'green', false);
    g.arrow(106, 102, 88, 102, 'run', false);
    g.curve('M 280 92 Q 210 68 158 92', 'ball');
    g.footer('Commit early: Smother forward (1.5m line) OR get deep back — zero half-measures');
    return g.svg;
  },
  lib_bat_sweep_progression() {
    const g = createBoard({ caption: 'Sweep & Paddle Progression vs Spin' });
    g.step(64, 88, 1, 'Drop-Feed', '6 knee-drop sweeps');
    g.step(180, 88, 2, 'Slow Underarm', '6 on/outside leg');
    g.step(296, 88, 3, 'Live Spin', 'Drive vs Sweep/Paddle');
    g.arrow(114, 88, 128, 88, 'green', false);
    g.arrow(230, 88, 244, 88, 'green', false);
    g.badge(180, 28, 'Head outside line · Low bat path · Soft hands', '#38bdf8');
    g.footer('3-stage progression: Stationary -> Slow leg-side feeds -> Live spin decision');
    return g.svg;
  },
  lib_bat_3_strikes_net() {
    const g = createBoard({ caption: '3-Strikes Pressure Net Game' });
    g.netWalls(36, 26, 288, 132);
    g.pitchH(52, 70, 256, 42);
    g.stumps(66, 91);
    g.player(92, 91, 'B', 'batter');
    g.player(290, 91, 'BW', 'bowler');
    g.arrow(278, 91, 108, 91, 'ball');
    g.badge(102, 42, 'Start: 3 Lives (18 balls)', '#38bdf8');
    g.badge(252, 42, '-1 Out / False Shot / 2 Dots', '#f87171');
    g.badge(180, 142, '+1 Life: Crisp V Drive or Strike Rotation (Max 3)', '#34d399');
    g.footer('Match-pressure net scoring · Values wicket & singles over reckless slogging');
    return g.svg;
  },
  lib_bat_power_range() {
    const g = createBoard({ caption: 'Death-Overs Range Hitting & Options' });
    g.oval(180, 90, 152, 74, 76, 40);
    g.pitchV(168, 60, 24, 60);
    g.stumps(180, 68, true);
    g.player(180, 80, 'B', 'batter');
    g.player(180, 118, 'BW', 'bowler');
    g.zone(54, 104, 52, 26, '4 / 6 PTS', '#34d399');
    g.zone(254, 104, 52, 26, '4 / 6 PTS', '#34d399');
    g.zone(150, 138, 60, 22, 'STRAIGHT 6', '#facc15');
    g.arrow(174, 84, 84, 114, 'green', false);
    g.arrow(186, 84, 276, 114, 'green', false);
    g.arrow(180, 88, 180, 136, 'ball', false);
    g.badge(180, 26, '12-Ball Death Block · -3 Caught inside ring', '#f87171');
    g.footer('Clean shape into boundary zones (4/6) or hard-run gaps (2) · Avoid ring mishits');
    return g.svg;
  },

  // === BOWLING (11) ===
  lib_bowl_windmill_hoop() {
    const g = createBoard({ caption: 'Straight-Arm Windmill to a Target Hoop' });
    // Two parallel lanes
    g.pitchH(44, 34, 272, 42);
    g.pitchH(44, 100, 272, 42);
    g.stumps(302, 55);
    g.stumps(302, 121);
    g.player(72, 55, 'BW', 'bowler');
    g.player(72, 121, 'BW', 'bowler');
    g.hoop(232, 55, 16, 10);
    g.hoop(232, 121, 16, 10);
    g.arrow(86, 55, 222, 55, 'ball');
    g.arrow(86, 121, 222, 121, 'ball');
    g.badge(152, 22, 'Parallel 12-15m Lanes · Zero Queues', '#34d399');
    g.label(232, 86, 'Target Hoop (Good Length)', '#fde047', 8);
    g.footer('3-step walk-through: Star coil -> Pull front arm -> Brush ear · U11 max 12 balls');
    return g.svg;
  },
  lib_bowl_accuracy_relay() {
    const g = createBoard({ caption: 'Competitive Bowling Accuracy Relay' });
    g.pitchH(44, 34, 272, 42);
    g.pitchH(44, 102, 272, 42);
    g.stumps(300, 55);
    g.stumps(300, 123);
    g.player(72, 55, 'B1', 'bowler');
    g.player(48, 55, 'B2', 'fielder');
    g.player(72, 123, 'A1', 'bowler');
    g.player(48, 123, 'A2', 'fielder');
    g.zone(212, 42, 42, 26, '1 PT', '#facc15');
    g.zone(212, 110, 42, 26, '1 PT', '#facc15');
    g.badge(300, 24, 'Stump = 3 pts', '#34d399');
    g.arrow(84, 55, 290, 55, 'ball');
    g.arrow(84, 123, 290, 123, 'ball');
    g.curve('M 76 68 Q 180 90 296 70', 'run');
    g.footer('Bowl 1 ball -> Jog to retrieve/back up · 14-16m U9-U11 (max 12 balls) / 18m U12-U13');
    return g.svg;
  },
  lib_bowl_alignment_towel() {
    const g = createBoard({ caption: 'Crease Alignment & Front-Arm Groove' });
    g.pitchH(40, 70, 280, 44);
    g.stumps(306, 92);
    // Run-up corridor cones
    for (const x of [56, 84, 112, 140]) {
      g.cone(x, 76, '#fb923c');
      g.cone(x, 108, '#fb923c');
    }
    g.player(68, 92, 'BW', 'bowler');
    g.arrow(80, 92, 162, 92, 'run');
    g.arrow(168, 92, 294, 92, 'ball');
    g.badge(110, 44, 'Straight Cone Corridor', '#fb923c');
    g.badge(236, 44, '60-75% Effort · Straight Target', '#38bdf8');
    g.footer('Straight approach -> Tall gather -> Pull front arm to hip -> Finish balanced');
    return g.svg;
  },
  lib_bowl_pairs_oval() {
    const g = createBoard({ caption: 'Oval Pairs Target Bowling' });
    // Two pairs facing across oval
    g.stumps(66, 56);
    g.stumps(294, 56);
    g.stumps(66, 124);
    g.stumps(294, 124);
    g.player(44, 56, 'P1', 'bowler');
    g.player(316, 56, 'P2', 'fielder');
    g.player(44, 124, 'P3', 'bowler');
    g.player(316, 124, 'P4', 'fielder');
    g.cone(236, 56, '#facc15');
    g.cone(124, 124, '#facc15');
    g.arrow(58, 56, 284, 56, 'ball');
    g.arrow(302, 124, 76, 124, 'ball');
    g.badge(180, 24, '14-16m (U9-U11) · 18m (U12-U13) · 20m (U14+)', '#38bdf8');
    g.label(236, 74, 'Length Cone = 1 pt', '#fde047', 7.8);
    g.label(294, 82, 'Stump = 3 pts', '#34d399', 7.8);
    g.footer('No nets needed · Pairs bowl back & forth · Cap U9-U11 pace at 2 overs (12 balls)');
    return g.svg;
  },
  lib_bowl_spin_rope_loop() {
    const g = createBoard({ caption: 'Spin Over the Rope (Revs & Flight)' });
    // Side-view elevation!
    g.svg.appendChild(el('line', { x1: 30, y1: 138, x2: 330, y2: 138, stroke: '#b9975b', 'stroke-width': 4 }));
    g.stumps(308, 126);
    g.player(54, 122, 'SP', 'bowler', 'Spinner');
    // Rope post
    g.svg.appendChild(el('line', { x1: 185, y1: 138, x2: 185, y2: 70, stroke: '#f472b6', 'stroke-width': 2.5 }));
    g.badge(185, 56, 'Rope above eye-line', '#f472b6');
    // High flight arc over rope into target box
    g.zone(236, 128, 42, 14, 'BOX', '#34d399');
    g.curve('M 64 114 Q 175 22 256 128', 'ball');
    g.curve('M 258 132 Q 282 114 302 124', 'green');
    g.label(140, 44, 'High Flight + Revs', '#fde047', 8.5);
    g.footer('Side view: Toss OVER rope & land inside target box · Rewards drift & dip');
    return g.svg;
  },
  lib_bowl_noball_line() {
    const g = createBoard({ caption: 'Half-Pace Front-Foot No-Ball & Rhythm Check' });
    g.pitchH(40, 68, 280, 48);
    g.stumps(72, 92);
    // Popping crease highlighted
    g.svg.appendChild(el('line', { x1: 138, y1: 58, x2: 138, y2: 126, stroke: '#f87171', 'stroke-width': 2.5 }));
    // Safe tape strip 15cm behind
    g.svg.appendChild(el('rect', { x: 112, y: 68, width: 14, height: 48, fill: 'rgba(52,211,153,0.45)', stroke: '#34d399', 'stroke-width': 1.2 }));
    g.player(50, 92, 'BW', 'bowler');
    g.arrow(62, 92, 114, 92, 'run');
    g.arrow(144, 92, 294, 92, 'ball');
    g.badge(118, 42, 'Tape 15cm behind line', '#34d399');
    g.badge(216, 42, 'Popping Crease (No-Ball)', '#f87171');
    g.footer('6-8 smooth 70% rhythm balls · Heel lands cleanly behind line before full pace');
    return g.svg;
  },
  lib_bowl_corridor_target() {
    const g = createBoard({ caption: 'Corridor of Uncertainty Target Bowling' });
    g.netWalls(36, 24, 288, 136);
    g.pitchH(52, 68, 256, 48);
    g.stumps(292, 92);
    g.player(68, 92, 'BW', 'bowler');
    g.zone(212, 68, 38, 20, 'MAT +2', '#34d399');
    g.zone(252, 74, 34, 16, 'TOP OFF', '#38bdf8');
    g.arrow(82, 90, 224, 78, 'ball');
    g.arrow(234, 78, 286, 82, 'green', false);
    g.badge(172, 42, '1m x 0.6m Good Length (4th-5th Stump)', '#34d399');
    g.footer('Stage 2-3+ · U13 max 4 ov/spell · U15 max 5 ov/spell · 20m recovery between spells');
    return g.svg;
  },
  lib_bowl_seam_swing_gate() {
    const g = createBoard({ caption: 'Seam-Up Swing Gate (Outswing & Inswing)' });
    g.pitchH(42, 68, 276, 48);
    g.stumps(302, 92);
    g.player(62, 92, 'BW', 'bowler');
    g.gate(218, 68, 218, 116, '#fb923c', '1.2m Gate');
    g.curve('M 74 92 Q 170 92 220 82 Q 260 72 296 66', 'ball');
    g.curve('M 74 92 Q 170 92 220 100 Q 260 106 296 96', 'green');
    g.badge(262, 42, 'Outswing -> Slips', '#fde047');
    g.badge(262, 144, 'Inswing -> Stumps', '#34d399');
    g.footer('Two-tone/taped ball · Upright seam · Pitch full enough to swing through gate');
    return g.svg;
  },
  lib_bowl_spin_flight_drift() {
    const g = createBoard({ caption: 'Spin Flight, Drift & Turn Gate Drill' });
    g.pitchH(42, 68, 276, 48);
    g.stumps(302, 92);
    g.player(62, 92, 'SP', 'bowler');
    g.hoop(212, 86, 12, 9);
    g.gate(266, 66, 266, 90, '#38bdf8', 'Edge Gate');
    g.curve('M 74 94 Q 150 104 212 86', 'ball');
    g.curve('M 216 86 Q 246 80 296 72', 'green');
    g.badge(144, 42, 'Drift in air -> Pitch on spot -> Turn through gate', '#38bdf8');
    g.footer('Toss above eye-line · Alternate stock ball with subtly slower/quicker delivery');
    return g.svg;
  },
  lib_bowl_3ball_variation() {
    const g = createBoard({ caption: 'Three-Ball Pressure Over (Variations)' });
    g.pitchH(42, 68, 276, 48);
    g.stumps(302, 92);
    g.player(62, 92, 'BW', 'bowler');
    g.zone(206, 74, 34, 22, '1. STOCK', '#38bdf8');
    g.zone(266, 80, 26, 24, '2. YORK', '#f87171');
    g.zone(168, 94, 34, 20, '3. SLOW', '#facc15');
    g.arrow(74, 90, 212, 85, 'ball');
    g.arrow(74, 92, 272, 92, 'throw');
    g.arrow(74, 94, 174, 102, 'green');
    g.badge(180, 32, 'Call all 3 balls aloud · Identical run-up & arm speed', '#facc15');
    g.footer('Pace: Stock -> Yorker -> Slower  ·  Spin: Stock -> Arm Ball -> Flighted Wide');
    return g.svg;
  },
  lib_bowl_yorker_death() {
    const g = createBoard({ caption: 'Death Bowling Yorker & Wide-Line Challenge' });
    g.pitchH(42, 66, 276, 52);
    g.stumps(302, 92);
    g.player(62, 92, 'BW', 'bowler');
    // Wide tramline
    g.svg.appendChild(el('line', { x1: 230, y1: 72, x2: 312, y2: 72, stroke: '#38bdf8', 'stroke-width': 1.5, 'stroke-dasharray': '3 2' }));
    g.zone(266, 82, 30, 22, 'YORKER', '#f87171');
    g.zone(244, 62, 46, 14, 'WIDE LINE', '#38bdf8');
    g.arrow(76, 92, 274, 92, 'throw');
    g.arrow(76, 88, 256, 69, 'ball');
    g.badge(170, 34, 'Coach calls target just before run-up', '#fde047');
    g.footer('6-ball death overs alternating Yorker & Wide Tramline · Track CA youth overs');
    return g.svg;
  },

  // === FIELDING (12) ===
  lib_fld_catching_ladder() {
    const g = createBoard({ caption: 'Soft-Hands Catching Ladder' });
    g.player(130, 90, 'P1', 'fielder');
    g.player(230, 90, 'P2', 'fielder');
    g.arrow(142, 84, 218, 84, 'ball');
    g.arrow(218, 96, 142, 96, 'ball');
    g.arrow(116, 90, 62, 90, 'run');
    g.arrow(244, 90, 298, 90, 'run');
    g.badge(180, 36, '2 Clean Catches -> 1 Step Back (2m -> 5m -> 10m)', '#34d399');
    g.badge(180, 142, 'Drop -> 1 Step Closer · 3-min rounds', '#fb923c');
    g.footer('Safe Stage 1 foundation (no close-in bat edges) · Soft hands & eyes on ball');
    return g.svg;
  },
  lib_fld_pentagon_gather() {
    const g = createBoard({ caption: '5-Cone Pentagon Gather & Throw' });
    const pts = [
      [180, 32], [252, 74], [224, 142], [136, 142], [108, 74]
    ];
    // Star throws (skip 1 cone)
    const order = [0, 2, 4, 1, 3, 0];
    for (let i = 0; i < 5; i++) {
      const a = pts[order[i]];
      const b = pts[order[i + 1]];
      g.arrow(a[0], a[1], b[0], b[1], 'ball');
    }
    pts.forEach(([x, y], i) => {
      g.cone(x, y, '#fb923c');
      g.player(x + (x < 180 ? -18 : (x > 180 ? 18 : 0)), y + (i === 0 ? -2 : 0), `C${i + 1}`, 'fielder');
    });
    g.badge(64, 30, 'Zero-Queue Star', '#34d399');
    g.badge(294, 30, 'Follow your throw!', '#38bdf8');
    g.footer('Roll firm ground ball across star -> Sprint to back of that cone · Add 2nd ball');
    return g.svg;
  },
  lib_fld_pickup_stumps() {
    const g = createBoard({ caption: 'Pick-Up & Hit the Stumps (2m / 5m / 10m)' });
    g.stumps(306, 90);
    g.gate(256, 62, 256, 118, '#34d399', '2m Flick');
    g.gate(196, 58, 196, 122, '#facc15', '5m Underarm');
    g.gate(126, 54, 126, 126, '#38bdf8', '10m Overarm');
    g.player(56, 90, 'FD', 'fielder', 'Fielder');
    g.arrow(68, 90, 122, 90, 'run');
    g.arrow(132, 90, 294, 90, 'throw');
    g.badge(306, 54, 'Target Stump', '#fde047');
    g.footer('Attack rolling ball -> Gather cleanly -> Hit stump from inside active gate');
    return g.svg;
  },
  lib_fld_long_barrier() {
    const g = createBoard({ caption: 'Attack, Long Barrier & Overarm Throw' });
    g.player(58, 92, 'F', 'feeder', 'Feeder (10-14m)');
    g.player(290, 92, 'FD', 'fielder', 'Start');
    g.zone(170, 74, 58, 36, 'BARRIER', '#34d399');
    g.arrow(72, 92, 168, 92, 'ball');
    g.arrow(278, 92, 232, 92, 'run');
    g.curve('M 196 74 Q 130 42 72 82', 'throw');
    g.badge(180, 32, 'Knee touching heel (zero gap) -> Overarm return', '#34d399');
    g.footer('Sprint forward -> Drop knee cleanly into long barrier -> Two-hand gather & throw');
    return g.svg;
  },
  lib_fld_4corner_divots() {
    const g = createBoard({ caption: 'Four-Corner High-Tempo Fielding (Divots)' });
    const c = [[92, 46], [268, 46], [268, 134], [92, 134]];
    g.svg.appendChild(el('rect', { x: 92, y: 46, width: 176, height: 88, fill: 'none', stroke: 'rgba(148,163,184,0.3)', 'stroke-dasharray': '4 3' }));
    // Diagonal throws (2 balls)
    g.arrow(102, 54, 256, 126, 'ball');
    g.arrow(258, 54, 104, 126, 'ball');
    // Sprint to next corner
    g.arrow(108, 46, 250, 46, 'run');
    g.arrow(268, 60, 268, 120, 'run');
    g.arrow(250, 134, 108, 134, 'run');
    g.arrow(92, 120, 92, 60, 'run');
    c.forEach(([x, y], i) => {
      g.cone(x, y, '#fb923c');
      g.player(x + (x < 180 ? -24 : 24), y, `Q${i + 1}`, 'fielder');
    });
    g.badge(180, 24, '2 Balls Diagonally · Follow clockwise', '#fde047');
    g.footer('Ground balls -> Flat throws -> High catches · Use soft/incrediballs for U9-U11');
    return g.svg;
  },
  lib_fld_high_catching() {
    const g = createBoard({ caption: 'Skier High Catches & Calling Under Pressure' });
    g.player(56, 124, 'C', 'coach', 'Coach');
    g.player(228, 128, 'F1', 'fielder', '"MINE!"');
    g.player(296, 128, 'F2', 'fielder', 'Back up');
    g.curve('M 66 114 Q 160 12 246 112', 'ball');
    g.arrow(234, 124, 246, 118, 'run');
    g.badge(166, 36, 'High Swirling Skier', '#fde047');
    g.badge(262, 74, 'Call early: "MINE / YOURS"', '#34d399');
    g.footer('Get under ball early · Balanced feet · Cushion into chest · Soft balls U9-U11');
    return g.svg;
  },
  lib_fld_wk_junior_basics() {
    const g = createBoard({ caption: 'Rotating Keeper: Soft-Hands & Standing-Back' });
    g.pitchH(42, 72, 276, 40);
    g.stumps(246, 92);
    g.player(64, 92, 'F', 'feeder', '8-10m');
    g.player(292, 92, 'WK', 'wk', 'Stand Back');
    g.arrow(78, 92, 278, 76, 'ball');
    g.arrow(78, 92, 278, 108, 'ball');
    g.arrow(292, 82, 292, 68, 'run');
    g.arrow(292, 102, 292, 116, 'run');
    g.badge(184, 34, 'Lateral step -> Head behind ball -> Rise with bounce', '#a78bfa');
    g.footer('Stage 1-2 safe keeping (standing back, no hard-ball bat edges) · Soft cupped hands');
    return g.svg;
  },
  lib_fld_slip_reflex() {
    const g = createBoard({ caption: 'Slip Cordon & Gully Reaction Catching' });
    g.pitchH(38, 72, 190, 40);
    g.stumps(192, 92);
    g.player(88, 92, 'C', 'coach', 'Cradle / Edge');
    g.player(236, 92, 'WK', 'wk');
    g.player(254, 66, '1S', 'fielder');
    g.player(274, 48, '2S', 'fielder');
    g.player(294, 36, 'G', 'fielder');
    g.arrow(102, 90, 246, 68, 'ball');
    g.arrow(102, 90, 266, 52, 'ball');
    g.arrow(102, 90, 286, 40, 'ball');
    g.badge(132, 34, 'Stage 2-3+ Only (4-6m)', '#f87171');
    g.footer('Rotate every 6 catches through 1st Slip, 2nd Slip & Gully · Low relaxed base');
    return g.svg;
  },
  lib_fld_wk_glove_go() {
    const g = createBoard({ caption: 'Wicketkeeping Standing-Up & Edge Deflections' });
    g.pitchH(42, 72, 276, 40);
    g.stumps(248, 92);
    g.player(64, 92, 'F', 'feeder', 'Spin / Deflect');
    g.cone(274, 92, '#fb923c');
    g.player(292, 92, 'WK', 'wk', 'Helmet ON');
    g.arrow(78, 92, 242, 86, 'ball');
    g.arrow(248, 86, 282, 74, 'throw');
    g.arrow(248, 98, 282, 112, 'throw');
    g.badge(172, 34, 'Step over cone -> Stay low -> Quick hands to bails', '#a78bfa');
    g.footer('Stage 2-3+ specialist keeping · Helmet mandatory standing up to stumps');
    return g.svg;
  },
  lib_fld_dive_progression() {
    const g = createBoard({ caption: 'Safe Grass Dive Catching & Roll Progression' });
    g.step(64, 88, 1, 'Kneeling', 'Fall onto hip/shoulder');
    g.step(180, 88, 2, 'Low Crouch', 'Step-dive L & R');
    g.step(296, 88, 3, 'Jog-In Dive', 'Coach underarm toss');
    g.arrow(114, 88, 128, 88, 'green', false);
    g.arrow(230, 88, 244, 88, 'green', false);
    g.badge(180, 28, 'Lush Grass · Soft hands · Roll smoothly (protect wrists)', '#34d399');
    g.footer('3-stage confidence builder so players dive safely without bruising wrists/elbows');
    return g.svg;
  },
  lib_fld_runout_pressure() {
    const g = createBoard({ caption: 'Spin, Attack & Direct-Hit Run-Out Circuit' });
    g.stumps(298, 90);
    g.player(74, 90, 'FD', 'fielder', 'Faces away (12m)');
    g.player(154, 144, 'C', 'coach', 'Rolls ball + "YES!"');
    g.arrow(154, 132, 178, 94, 'ball');
    g.curve('M 82 78 A 14 14 0 1 1 82 102', 'run');
    g.arrow(90, 90, 170, 90, 'run');
    g.arrow(188, 90, 286, 90, 'throw');
    g.badge(210, 38, '1-Hand Pick-up -> Flat Direct Hit', '#fb923c');
    g.footer('Alternate close underarm flick & mid-range side-arm/overarm at single stump');
    return g.svg;
  },
  lib_fld_3station_relay() {
    const g = createBoard({ caption: 'Deep Boundary Relay & Rope Catch (2026 Law)' });
    // Boundary rope arc on left
    g.svg.appendChild(el('path', { d: 'M 48 22 Q 22 92 48 162', fill: 'none', stroke: '#facc15', 'stroke-width': 2.5 }));
    g.label(24, 92, 'ROPE', '#facc15', 7.5);
    g.player(62, 92, 'S1', 'fielder', 'Deep');
    g.player(184, 92, 'S2', 'fielder', 'Relay (25m)');
    g.stumps(306, 92);
    g.player(322, 92, 'WK', 'wk');
    g.arrow(76, 92, 170, 92, 'throw');
    g.arrow(198, 92, 294, 92, 'throw');
    g.badge(184, 34, '2026 Law 19.5.2: Toss back inside rope (no bunny-hop)', '#facc15');
    g.footer('S1 fires flat to S2 -> S2 turns side-on & hits WK over stumps');
    return g.svg;
  },

  // === FITNESS & WARM-UP (7) ===
  lib_fit_dynamic_pulse() {
    const g = createBoard({ caption: 'Cricket Dynamic Warm-Up & Shoulder Prep' });
    g.gate(64, 46, 64, 134, '#38bdf8', 'Start');
    g.gate(296, 46, 296, 134, '#34d399', '15m / 20m');
    g.arrow(76, 64, 282, 64, 'run');
    g.arrow(282, 90, 76, 90, 'green');
    g.arrow(76, 116, 282, 116, 'throw');
    g.badge(180, 26, 'Jog -> High Knees -> Shuffle -> Carioca -> Lunges -> Strides', '#38bdf8');
    g.label(180, 146, 'Progressive build-up strides: 60% -> 80% -> 90%', '#fde047', 8.2);
    g.footer('15m shuttles (U9-U11) · 20m shuttles (U12+) · Include shoulder circles');
    return g.svg;
  },
  lib_fit_multiball_circle() {
    const g = createBoard({ caption: 'Multi-Ball Ignition Circle' });
    g.ring(180, 90, 56, 'rgba(56,189,248,0.45)', 'rgba(56,189,248,0.06)');
    const n = 8;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n - Math.PI / 2;
      const x = 180 + 56 * Math.cos(a);
      const y = 90 + 56 * Math.sin(a);
      pts.push([x, y]);
      g.player(x, y, `P${i + 1}`, 'fielder');
    }
    g.arrow(pts[0][0], pts[0][1] + 10, pts[3][0] - 8, pts[3][1] - 6, 'ball');
    g.arrow(pts[2][0] - 10, pts[2][1], pts[6][0] + 10, pts[6][1], 'ball');
    g.arrow(pts[5][0] + 8, pts[5][1] - 6, pts[1][0] - 8, pts[1][1] + 6, 'ball');
    g.badge(64, 34, '8-10m Circle', '#38bdf8');
    g.badge(294, 34, 'Up to 4-5 Balls!', '#fde047');
    g.footer('Loud name calls across circle · Call "SWITCH" to reverse or add squat');
    return g.svg;
  },
  lib_fit_catch_volleyball() {
    const g = createBoard({ caption: 'Catch Volleyball (Agility & Soft-Hands)' });
    g.svg.appendChild(el('rect', { x: 42, y: 34, width: 276, height: 116, rx: 4, fill: 'none', stroke: 'rgba(226,232,240,0.45)', 'stroke-width': 1.4 }));
    g.svg.appendChild(el('line', { x1: 180, y1: 34, x2: 180, y2: 150, stroke: '#facc15', 'stroke-width': 2.2, 'stroke-dasharray': '5 3' }));
    g.label(180, 26, 'CENTRE NET LINE', '#facc15', 8.2);
    g.player(88, 62, 'A1', 'batter');
    g.player(116, 118, 'A2', 'batter');
    g.player(72, 102, 'A3', 'batter');
    g.player(248, 64, 'B1', 'fielder');
    g.player(276, 114, 'B2', 'fielder');
    g.player(236, 126, 'B3', 'fielder');
    g.curve('M 98 62 Q 180 28 242 86', 'ball');
    g.curve('M 246 118 Q 180 144 128 112', 'ball');
    g.footer('2-3 soft balls at once · Catch on the full & return in 2s · 1 pt if ball hits grass');
    return g.svg;
  },
  lib_fit_run_between_wickets() {
    const g = createBoard({ caption: 'Running Between the Wickets & Turning' });
    g.pitchH(48, 68, 264, 46);
    g.stumps(62, 91);
    g.stumps(298, 91);
    g.player(88, 82, 'B1', 'batter');
    g.player(272, 100, 'B2', 'batter');
    g.arrow(100, 82, 268, 82, 'run');
    g.arrow(260, 100, 92, 100, 'green');
    g.curve('M 272 82 Q 288 91 272 100', 'throw');
    g.badge(180, 34, '14-16m (S1) · 18m (S2) · 20m (S3+)', '#38bdf8');
    g.badge(276, 134, 'Slide bat & turn facing ball', '#fb923c');
    g.footer('Sharp 1s, 2s & 3s carrying bats · Crisp "YES / NO / WAIT" calls');
    return g.svg;
  },
  lib_fit_agility_gates() {
    const g = createBoard({ caption: 'Explosive First-Step Agility & Reaction Gates' });
    g.player(180, 92, 'P', 'fielder', 'Ready Base');
    g.gate(88, 42, 114, 58, '#38bdf8', 'BLUE');
    g.gate(246, 42, 272, 58, '#facc15', 'YELLOW');
    g.gate(88, 128, 114, 144, '#34d399', 'GREEN');
    g.gate(246, 128, 272, 144, '#f87171', 'RED');
    g.arrow(170, 84, 112, 56, 'run');
    g.arrow(190, 84, 248, 56, 'ball');
    g.arrow(170, 100, 112, 128, 'green');
    g.arrow(190, 100, 248, 128, 'throw');
    g.footer('Coach calls colour (or drops ball) -> Explode through gate -> Burst back · 6-8 reps');
    return g.svg;
  },
  lib_fit_hit_run_relay() {
    const g = createBoard({ caption: 'Hit & Run Team Conditioning Relay' });
    g.cone(64, 62, '#38bdf8');
    g.cone(64, 126, '#38bdf8');
    g.player(64, 94, 'A', 'batter', 'Team A Shuttles');
    g.arrow(52, 68, 52, 120, 'run');
    g.arrow(76, 120, 76, 68, 'run');
    g.player(168, 52, 'B1', 'fielder');
    g.player(226, 86, 'B2', 'fielder');
    g.player(286, 54, 'B3', 'fielder');
    g.stumps(306, 126);
    g.arrow(180, 58, 216, 80, 'throw');
    g.arrow(238, 80, 276, 60, 'throw');
    g.arrow(290, 66, 304, 114, 'throw');
    g.badge(226, 26, 'Team B passes through EVERY player -> Hit Stumps', '#fb923c');
    g.footer('Team A counts shuttle runs until Team B completes full relay chain to stumps');
    return g.svg;
  },
  lib_fit_cooldown_debrief() {
    const g = createBoard({ bg: 'huddle', caption: 'Cool-Down Mobility & Team Debrief' });
    g.ring(108, 90, 46, 'rgba(52,211,153,0.55)', 'rgba(52,211,153,0.08)');
    for (let i = 0; i < 6; i++) {
      const a = (i * 2 * Math.PI) / 6;
      g.player(108 + 46 * Math.cos(a), 90 + 46 * Math.sin(a), `P${i + 1}`, 'fielder');
    }
    g.label(108, 93, '3m Walk + Stretch', '#34d399', 8);
    g.step(262, 62, 1, '1 Win Tonight', 'Player-led shoutout');
    g.step(262, 124, 2, '1 Sat Focus', 'Simple match cue');
    g.footer('Hamstrings · Hip flexors · Calves · Glutes · Shoulders · 5m player-led debrief');
    return g.svg;
  },

  // === MATCH SIM (11) ===
  lib_mat_diamond_cricket() {
    const g = createBoard({ caption: 'Diamond Cricket (All-In Junior Oval Game)' });
    g.oval(180, 90, 148, 72, 0, 0);
    const bases = [[180, 36], [244, 90], [180, 144], [116, 90]];
    bases.forEach(([x, y], i) => {
      g.stumps(x, y, i % 2 === 0);
      g.player(x + (i === 1 ? 14 : (i === 3 ? -14 : 0)), y + (i === 0 ? -12 : (i === 2 ? 12 : 0)), `B${i + 1}`, 'batter');
    });
    g.player(180, 90, 'BW', 'bowler');
    // Counter-clockwise running arrows
    g.arrow(170, 42, 126, 80, 'run');
    g.arrow(126, 100, 170, 138, 'run');
    g.arrow(190, 138, 234, 100, 'run');
    g.arrow(234, 80, 190, 42, 'run');
    // Outer fielders
    g.player(64, 48, 'F', 'fielder');
    g.player(296, 48, 'F', 'fielder');
    g.player(296, 132, 'F', 'fielder');
    g.player(64, 132, 'F', 'fielder');
    g.footer('Bowler bowls to any of 4 bases · Hit 360° -> All 4 batters run counter-clockwise');
    return g.svg;
  },
  lib_mat_kwik_countdown() {
    const g = createBoard({ caption: 'Stage 1 Modified Game (12-Ball Rotation)' });
    g.oval(180, 90, 150, 74, 0, 0);
    g.ring(180, 90, 48, '#f87171', 'rgba(248,113,113,0.12)');
    g.pitchH(146, 82, 68, 16);
    g.player(156, 90, 'B1', 'batter');
    g.player(204, 90, 'B2', 'batter');
    g.player(120, 90, 'WK', 'wk');
    // Fielders outside 15m ring with clockwise arrows
    const flds = [[116, 36], [244, 36], [292, 90], [244, 144], [116, 144]];
    flds.forEach(([x, y], i) => g.player(x, y, `F${i + 1}`, 'fielder'));
    g.arrow(132, 34, 228, 34, 'green');
    g.arrow(228, 146, 132, 146, 'green');
    g.badge(180, 26, 'NO fielders inside 15m ring (Stage 1)', '#f87171');
    g.footer('14-16m pitch · 12-ball stints (-3 on wicket) · Rotate clockwise every over');
    return g.svg;
  },
  lib_mat_continuous_cricket() {
    const g = createBoard({ caption: 'Continuous Cricket (High-Tempo Oval Game)' });
    g.oval(180, 90, 150, 74, 0, 0);
    g.pitchH(116, 80, 128, 20);
    g.stumps(126, 90);
    g.player(142, 90, 'B', 'batter');
    g.player(236, 90, 'BW', 'bowler');
    g.cone(142, 134, '#fb923c');
    g.curve('M 148 100 Q 158 134 142 140 Q 126 134 136 100', 'run');
    g.player(276, 48, 'F1', 'fielder');
    g.player(286, 126, 'F2', 'fielder');
    g.arrow(266, 56, 244, 82, 'throw');
    g.badge(180, 26, 'Hit -> MUST run around side cone · Instant next ball', '#fde047');
    g.footer('Fielders fire straight to bowler cone · Rotate batters every 6 balls or out');
    return g.svg;
  },
  lib_mat_super_over() {
    const g = createBoard({ caption: 'Pressure Super Over Shootout' });
    g.oval(180, 90, 150, 74, 72, 40);
    g.pitchH(132, 80, 96, 20);
    g.stumps(140, 90);
    g.stumps(220, 90);
    g.player(154, 90, 'B', 'batter');
    g.player(214, 90, 'BW', 'bowler');
    g.player(108, 90, 'WK', 'wk');
    g.badge(180, 28, 'SUPER OVER: 10-12 Runs · 6 Balls · 2 Wickets', '#f87171');
    g.badge(180, 150, 'Rotate bowler & final-ball batter each round', '#38bdf8');
    g.footer('Back-to-back 1-2 over shootouts · Scale pitch & 15m ring for U9-U11');
    return g.svg;
  },
  lib_mat_battlezone() {
    const g = createBoard({ caption: 'Battlezone Centre-Wicket (CLA Game-Sense)' });
    g.oval(180, 90, 150, 74, 76, 42);
    g.pitchV(168, 58, 24, 62);
    g.player(180, 72, 'B', 'batter');
    g.player(180, 114, 'BW', 'bowler');
    g.zone(56, 68, 48, 30, 'COVER +3', '#34d399');
    g.zone(150, 134, 60, 22, 'V ZONE +3', '#facc15');
    g.zone(256, 44, 48, 28, 'BK SQ +3', '#38bdf8');
    g.badge(180, 26, '+3 Zone · +1 Single · -1 (2 Dots) · -5 Wicket', '#34d399');
    g.footer('4-over blocks · Rotate 3 marked Battlezones every over · 12-18 ball stints');
    return g.svg;
  },
  lib_mat_do_or_die_chase() {
    const g = createBoard({ caption: 'Do-or-Die Escalating Over Chase' });
    const bars = [
      { ov: 'Ov 1', r: 6, h: 42 },
      { ov: 'Ov 2', r: 7, h: 52 },
      { ov: 'Ov 3', r: 8, h: 64 },
      { ov: 'Ov 4', r: 9, h: 76 },
      { ov: 'Ov 5', r: 10, h: 88 }
    ];
    bars.forEach((b, i) => {
      const x = 58 + i * 56;
      const y = 140 - b.h;
      g.svg.appendChild(el('rect', { x, y, width: 36, height: b.h, rx: 4, fill: '#38bdf8', 'fill-opacity': 0.35 + i * 0.12, stroke: '#38bdf8', 'stroke-width': 1.2 }));
      g.label(x + 18, y - 6, `${b.r} runs`, '#fde047', 8.5);
      g.label(x + 18, 154, b.ov, '#cbd5e1', 8.2);
    });
    g.badge(180, 24, 'Miss over target -> Next pair in! (-3 per wicket)', '#f87171');
    g.footer('Forces crisp strike rotation early & calculated boundary options as target climbs');
    return g.svg;
  },
  lib_mat_plus_minus_innings() {
    const g = createBoard({ caption: 'Plus-Minus Innings Builder' });
    g.step(64, 88, '+', 'Normal Runs', 'Full value +1 V-bonus');
    g.step(180, 88, '18', 'Ball Stint', 'Stay in for all 18');
    g.step(296, 88, '-', 'Dismissal', '-6 runs penalty');
    g.badge(180, 28, 'Value Your Wicket · Realistic Field Set', '#34d399');
    g.footer('Rewards patient innings-building & ground shots through the V over reckless slogging');
    return g.svg;
  },
  lib_mat_collapse_rebuild() {
    const g = createBoard({ caption: 'Scenario: Collapse & Rebuild (3/30 off 6)' });
    g.oval(180, 90, 150, 74, 72, 40);
    g.pitchH(132, 80, 96, 20);
    g.player(154, 90, 'B1', 'batter');
    g.player(206, 90, 'B2', 'batter');
    // Attacking inner-ring fielders
    for (const [x, y] of [[118, 72], [134, 58], [180, 56], [220, 62], [180, 124], [136, 120]]) {
      g.player(x, y, 'F', 'fielder');
    }
    g.badge(180, 26, 'START: 3/30 (6 ov) · Survive 4-5 ov at 4-5 rpo', '#f87171');
    g.footer('Attacking field · No wickets lost · Rotate strike to relieve dot-ball pressure');
    return g.svg;
  },
  lib_mat_target_chase() {
    const g = createBoard({ caption: 'Scenario: The Chase (40 off 4 / 45 off 5)' });
    g.oval(180, 90, 150, 74, 72, 40);
    g.pitchH(132, 80, 96, 20);
    g.player(154, 90, 'B1', 'batter');
    g.player(206, 90, 'B2', 'batter');
    // Spread death field
    for (const [x, y] of [[68, 52], [290, 52], [290, 128], [68, 128], [180, 26], [180, 150]]) {
      g.player(x, y, 'F', 'fielder');
    }
    g.badge(180, 44, 'TARGET: 40 off 4 ov · Wicket = +5 to target', '#facc15');
    g.footer('Death bowling plans & field placements vs smart risk & hard running');
    return g.svg;
  },
  lib_mat_powerplay_battle() {
    const g = createBoard({ caption: 'Powerplay 6-Over Battle (Ring Field)' });
    g.oval(180, 90, 150, 74, 76, 42);
    g.pitchH(132, 80, 96, 20);
    g.player(154, 90, 'B', 'batter');
    g.player(214, 90, 'BW', 'bowler');
    // 2 outside ring
    g.player(296, 56, 'O1', 'fielder');
    g.player(296, 124, 'O2', 'fielder');
    // Attacking slips & ring
    for (const [x, y] of [[116, 76], [126, 64], [180, 56], [214, 62], [180, 124], [134, 118]]) {
      g.player(x, y, 'F', 'fielder');
    }
    g.badge(180, 26, 'POWERPLAY (6 ov): Max 2 Fielders Outside Ring', '#38bdf8');
    g.footer('New-ball bowlers hunt early wickets (Stage 2+ slips) · Openers punish width');
    return g.svg;
  },
  lib_mat_active_field_setting() {
    const g = createBoard({ caption: 'Active Field-Shift & Gap Challenge' });
    g.oval(180, 90, 150, 74, 74, 42);
    g.pitchV(168, 60, 24, 60);
    g.player(180, 74, 'B', 'batter');
    g.player(180, 112, 'BW', 'bowler');
    g.player(104, 64, 'F1', 'fielder');
    g.player(256, 64, 'F2', 'fielder');
    g.arrow(112, 72, 126, 116, 'run');
    g.arrow(248, 72, 234, 116, 'run');
    g.zone(66, 76, 40, 26, 'GAP +2', '#facc15');
    g.badge(180, 26, '15-Sec Shot Clock · Sprint to New Field every 4 balls', '#34d399');
    g.footer('Captain & bowler set field for 4-ball scenario · Batters pierce gap (+2)');
    return g.svg;
  },

  // === REFLECTION (3) ===
  lib_ref_weekend_review() {
    const g = createBoard({ bg: 'huddle', caption: 'Reflect on the Weekend Game' });
    g.ring(96, 90, 42, 'rgba(56,189,248,0.55)', 'rgba(56,189,248,0.08)');
    for (let i = 0; i < 6; i++) {
      const a = (i * 2 * Math.PI) / 6;
      g.player(96 + 42 * Math.cos(a), 90 + 42 * Math.sin(a), `P${i + 1}`, 'batter');
    }
    g.label(96, 93, 'Team Huddle', '#38bdf8', 8.5);
    g.step(254, 62, 1, '2-3 Wins', 'Effort & team plays');
    g.step(254, 124, 2, '1-2 Focus', 'Sharpen tonight');
    g.footer('Short upbeat circle before/after warm-up · Links weekend match to tonight');
    return g.svg;
  },
  lib_ref_match_plan_cards() {
    const g = createBoard({ bg: 'huddle', caption: 'Match Role & 3-Second Pre-Ball Routine' });
    g.player(64, 90, 'P1', 'batter', 'Pairs');
    g.player(110, 90, 'P2', 'fielder', 'Share');
    g.step(206, 60, 1, 'Superpower', '#1 weekend strength');
    g.step(206, 124, 2, '3-Sec Reset', 'Breath -> Eyes -> Commit');
    g.badge(312, 90, 'Mental Anchor', '#a78bfa');
    g.footer('Practical pre-ball routine so junior players stay calm under match nerves');
    return g.svg;
  },
  lib_ref_weekend_inspire() {
    const g = createBoard({ bg: 'huddle', caption: 'Get Inspired for This Weekend Game' });
    g.step(68, 88, 1, '1 Team Goal', 'Simple & clear');
    g.step(180, 88, 2, 'Controllables', 'Body lang · Back up');
    g.step(292, 88, 3, 'Back Yourself', 'Finish on a high!');
    g.badge(180, 28, 'Player-Led Closing Huddle', '#34d399');
    g.footer('End session upbeat, confident & unified heading into Saturday');
    return g.svg;
  }
};

// Map normalised title -> library id so saved session modules (without sourceDrillId) also get their diagram
const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'into', 'from', 'your', 'this', 'that', 'drill', 'game', 'circuit', 'stage', 'junior', 'youth', 'over', 'overs']);

function titleTokens(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

const TITLE_TO_ID = new Map(
  COACH_TRAINING_LIBRARY.map((d) => [String(d.title || '').trim().toLowerCase(), d.id])
);

const LIB_SEARCH_INDEX = COACH_TRAINING_LIBRARY.map((d) => ({
  id: d.id,
  category: String(d.category || '').toLowerCase(),
  tokens: new Set(titleTokens(d.title))
}));

const KEYWORD_RULES = [
  { id: 'lib_bat_bobble_timing', cat: 'batting', re: /\bbobble\b/i },
  { id: 'lib_bat_cone_tap_footwork', cat: 'batting', re: /cone[\s-]*tap|line[\s-]*and[\s-]*go/i },
  { id: 'lib_bat_drop_feed_gates', cat: 'batting', re: /drop[\s-]*feed|straight[\s-]*drive[\s-]*gate/i },
  { id: 'lib_bat_two_bounce_wait', cat: 'batting', re: /two[\s-]*bounce|back[\s-]*foot[\s-]*punch/i },
  { id: 'lib_bat_hit_call_run', cat: 'batting', re: /slide\s+the\s+bat|hit,?\s*call/i },
  { id: 'lib_bat_gap_zones', cat: 'batting', re: /target\s+zone|gap\s+game|scoring\s+gap/i },
  { id: 'lib_bat_channel_leave', cat: 'batting', re: /leave\s+or\s+play|off[\s-]*stump\s+channel|leave\s+channel/i },
  { id: 'lib_bat_backfoot_pull_cut', cat: 'batting', re: /\bcut\b.*\bpull\b|\bpull\b.*\bcut\b|short[\s-]*outside[\s-]*off/i },
  { id: 'lib_bat_spin_footwork', cat: 'batting', re: /spin\s+footwork|forward\s+press|back[\s-]*foot\s+depth/i },
  { id: 'lib_bat_sweep_progression', cat: 'batting', re: /\bsweep\b|\bpaddle\b/i },
  { id: 'lib_bat_3_strikes_net', cat: 'batting', re: /3[\s-]*strikes|three[\s-]*strikes/i },
  { id: 'lib_bat_power_range', cat: 'batting', re: /range\s+hitting|death[\s-]*over.*bat|power\s+hitting/i },
  { id: 'lib_bowl_windmill_hoop', cat: 'bowling', re: /windmill|target\s+hoop/i },
  { id: 'lib_bowl_accuracy_relay', cat: 'bowling', re: /accuracy\s+relay|bowling\s+relay/i },
  { id: 'lib_bowl_alignment_towel', cat: 'bowling', re: /crease\s+alignment|front[\s-]*arm\s+groove|cone\s+corridor/i },
  { id: 'lib_bowl_pairs_oval', cat: 'bowling', re: /oval\s+pairs|pairs\s+target\s+bowl/i },
  { id: 'lib_bowl_spin_rope_loop', cat: 'bowling', re: /over\s+the\s+rope|rope.*spin|spin.*rope/i },
  { id: 'lib_bowl_noball_line', cat: 'bowling', re: /no[\s-]*ball|front[\s-]*foot.*line|popping\s+crease/i },
  { id: 'lib_bowl_corridor_target', cat: 'bowling', re: /corridor|top[\s-]*of[\s-]*off|4th[\s-]*5th\s+stump/i },
  { id: 'lib_bowl_seam_swing_gate', cat: 'bowling', re: /seam[\s-]*up|swing\s+gate|outswing|inswing/i },
  { id: 'lib_bowl_spin_flight_drift', cat: 'bowling', re: /flight.*drift|turn\s+gate|drift.*turn/i },
  { id: 'lib_bowl_3ball_variation', cat: 'bowling', re: /3[\s-]*ball|three[\s-]*ball|variation/i },
  { id: 'lib_bowl_yorker_death', cat: 'bowling', re: /\byorker\b|death\s+bowl|wide[\s-]*line/i },
  { id: 'lib_fld_catching_ladder', cat: 'fielding', re: /catching\s+ladder|soft[\s-]*hands\s+catch/i },
  { id: 'lib_fld_pentagon_gather', cat: 'fielding', re: /pentagon|5[\s-]*cone/i },
  { id: 'lib_fld_pickup_stumps', cat: 'fielding', re: /pick[\s-]*up\s*(&|and)\s*hit|2m\s*\/\s*5m\s*\/\s*10m/i },
  { id: 'lib_fld_long_barrier', cat: 'fielding', re: /long\s+barrier/i },
  { id: 'lib_fld_4corner_divots', cat: 'fielding', re: /four[\s-]*corner|4[\s-]*corner|\bdivots\b/i },
  { id: 'lib_fld_high_catching', cat: 'fielding', re: /skier|high\s+catch/i },
  { id: 'lib_fld_wk_junior_basics', cat: 'fielding', re: /standing[\s-]*back|rotating\s+keeper/i },
  { id: 'lib_fld_slip_reflex', cat: 'fielding', re: /slip\s+cordon|slip\s+catch|gully\s+reaction/i },
  { id: 'lib_fld_wk_glove_go', cat: 'fielding', re: /standing[\s-]*up|stumping|wicketkeep/i },
  { id: 'lib_fld_dive_progression', cat: 'fielding', re: /\bdive\b|diving/i },
  { id: 'lib_fld_runout_pressure', cat: 'fielding', re: /direct[\s-]*hit|run[\s-]*out/i },
  { id: 'lib_fld_3station_relay', cat: 'fielding', re: /boundary\s+relay|rope\s+catch|19\.5\.2/i },
  { id: 'lib_fit_agility_gates', cat: 'fitness', re: /cone[\s-]*gate|reaction[\s-]*(gate|warm)|agility|first[\s-]*step/i },
  { id: 'lib_fit_dynamic_pulse', cat: 'fitness', re: /dynamic\s+warm|shoulder\s+prep|mobility\s+warm/i },
  { id: 'lib_fit_multiball_circle', cat: 'fitness', re: /multi[\s-]*ball|ignition\s+circle/i },
  { id: 'lib_fit_catch_volleyball', cat: 'fitness', re: /volleyball/i },
  { id: 'lib_fit_run_between_wickets', cat: 'fitness', re: /running\s+between|turning\s+technique/i },
  { id: 'lib_fit_hit_run_relay', cat: 'fitness', re: /hit\s*(&|and)\s*run/i },
  { id: 'lib_fit_cooldown_debrief', cat: 'fitness', re: /cool[\s-]*down|static\s+stretch/i },
  { id: 'lib_mat_diamond_cricket', cat: 'match', re: /diamond\s+cricket/i },
  { id: 'lib_mat_kwik_countdown', cat: 'match', re: /12[\s-]*ball\s+rotation|stage\s*1\s+modified|kwik/i },
  { id: 'lib_mat_continuous_cricket', cat: 'match', re: /continuous\s+cricket/i },
  { id: 'lib_mat_super_over', cat: 'match', re: /super\s+over/i },
  { id: 'lib_mat_battlezone', cat: 'match', re: /battlezone|battle\s+zone/i },
  { id: 'lib_mat_do_or_die_chase', cat: 'match', re: /do[\s-]*or[\s-]*die|escalating\s+over/i },
  { id: 'lib_mat_plus_minus_innings', cat: 'match', re: /plus[\s-]*minus|value\s+your\s+wicket/i },
  { id: 'lib_mat_collapse_rebuild', cat: 'match', re: /collapse|rebuild|3\/30/i },
  { id: 'lib_mat_target_chase', cat: 'match', re: /the\s+chase|40\s+off\s+4|45\s+off\s+5/i },
  { id: 'lib_mat_powerplay_battle', cat: 'match', re: /powerplay/i },
  { id: 'lib_mat_active_field_setting', cat: 'match', re: /field[\s-]*shift|active\s+field|shot\s+clock/i },
  { id: 'lib_ref_weekend_review', cat: 'reflection', re: /weekend.*game|reflect\s+on/i },
  { id: 'lib_ref_match_plan_cards', cat: 'reflection', re: /pre[\s-]*ball|superpower|match\s+role/i },
  { id: 'lib_ref_weekend_inspire', cat: 'reflection', re: /inspired|closing\s+huddle/i }
];

export function resolveDrillDiagramId(drill) {
  if (!drill) return '';
  if (drill.sourceDrillId && DRILL_DRAWERS[drill.sourceDrillId]) return drill.sourceDrillId;
  if (drill.id && DRILL_DRAWERS[drill.id]) return drill.id;
  const t = String(drill.title || '').trim().toLowerCase();
  if (!t) return '';
  if (TITLE_TO_ID.has(t)) return TITLE_TO_ID.get(t);

  const qCat = String(drill.category || '').toLowerCase();
  const sameCatRules = qCat ? KEYWORD_RULES.filter((r) => r.cat === qCat) : KEYWORD_RULES;

  // 1. Keyword match on TITLE within same category
  for (const rule of sameCatRules) {
    if (rule.re.test(t)) return rule.id;
  }

  // 2. Keyword match on TITLE + SETUP within same category (never cross-category!)
  const hay = `${t} ${String(drill.setup || '').toLowerCase()}`;
  for (const rule of sameCatRules) {
    if (rule.re.test(hay)) return rule.id;
  }

  // 3. Fuzzy token-overlap match on TITLE within same category
  const qTokens = titleTokens(t);
  if (qTokens.length >= 2) {
    let bestId = '';
    let bestScore = 0;
    for (const item of LIB_SEARCH_INDEX) {
      if (qCat && item.category && qCat !== item.category) continue;
      let hits = 0;
      for (const tok of qTokens) {
        if (item.tokens.has(tok)) hits += 1;
      }
      if (hits < 2) continue;
      const score = hits / Math.min(qTokens.length, item.tokens.size);
      if (score >= 0.5 && score > bestScore) {
        bestScore = score;
        bestId = item.id;
      }
    }
    if (bestId) return bestId;
  }

  // 4. Only if category was missing, allow title-only cross-category keyword match
  if (!qCat) {
    for (const rule of KEYWORD_RULES) {
      if (rule.re.test(t)) return rule.id;
    }
  }
  return '';
}

function buildCategoryFallbackDiagram(drill) {
  const cat = String(drill?.category || '').toLowerCase();
  const shortTitle = String(drill?.title || 'Training Drill').slice(0, 44);
  if (cat === 'batting') {
    const g = createBoard({ caption: shortTitle });
    g.pitchH(45, 72, 270, 42);
    g.stumps(62, 93);
    g.player(90, 93, 'B', 'batter', 'Batter');
    g.player(292, 93, 'F', 'feeder', 'Feeder / Bowler');
    g.gate(218, 52, 218, 134, '#34d399', 'Target Zone');
    g.arrow(280, 93, 104, 93, 'ball');
    g.arrow(102, 93, 230, 82, 'green', false);
    g.badge(180, 26, shortTitle, '#38bdf8');
    g.footer('Batting station · Follow setup & coaching cues below');
    return g.svg;
  }
  if (cat === 'bowling') {
    const g = createBoard({ caption: shortTitle });
    g.pitchH(45, 72, 270, 42);
    g.stumps(298, 93);
    g.player(66, 93, 'BW', 'bowler', 'Bowler');
    g.zone(216, 74, 40, 24, 'TARGET', '#34d399');
    g.arrow(80, 93, 232, 86, 'ball');
    g.arrow(240, 86, 290, 90, 'green', false);
    g.badge(180, 26, shortTitle, '#f59e0b');
    g.footer('Bowling target station · Respect stage pitch length & workload caps');
    return g.svg;
  }
  if (cat === 'fielding') {
    const g = createBoard({ caption: shortTitle });
    g.stumps(298, 92);
    g.player(66, 92, 'F', 'feeder', 'Feed');
    g.player(190, 92, 'FD', 'fielder', 'Fielder');
    g.arrow(80, 92, 176, 92, 'ball');
    g.arrow(204, 92, 286, 92, 'throw');
    g.badge(180, 28, shortTitle, '#34d399');
    g.footer('Fielding station · Low base, soft hands, sharp release');
    return g.svg;
  }
  if (cat === 'fitness') {
    const g = createBoard({ caption: shortTitle });
    g.gate(64, 52, 64, 132, '#38bdf8', 'Start');
    g.gate(296, 52, 296, 132, '#34d399', 'Finish');
    g.arrow(78, 76, 282, 76, 'run');
    g.arrow(282, 108, 78, 108, 'green');
    g.badge(180, 28, shortTitle, '#38bdf8');
    g.footer('Movement & conditioning shuttle · Scale distance to age stage');
    return g.svg;
  }
  if (cat === 'match') {
    const g = createBoard({ caption: shortTitle });
    g.oval(180, 90, 150, 74, 72, 40);
    g.pitchH(132, 80, 96, 20);
    g.player(154, 90, 'B1', 'batter');
    g.player(206, 90, 'B2', 'batter');
    g.player(108, 90, 'WK', 'wk');
    for (const [x, y] of [[126, 46], [234, 46], [276, 90], [234, 134], [126, 134]]) {
      g.player(x, y, 'F', 'fielder');
    }
    g.badge(180, 26, shortTitle, '#facc15');
    g.footer('Match simulation · Rotate roles & keep stage safety rings');
    return g.svg;
  }
  if (cat === 'transition') {
    const g = createBoard({ bg: 'huddle', caption: shortTitle });
    g.step(64, 88, 1, 'Pair 1 Pads', '2-4 batters (3-5m)');
    g.step(180, 88, 2, 'Squad Sets Up', 'Cones, stumps, drinks');
    g.step(296, 88, 3, 'Pair 2 On-Deck', 'Pads while Pair 1 bats');
    g.arrow(114, 88, 128, 88, 'green', false);
    g.arrow(230, 88, 244, 88, 'green', false);
    g.badge(180, 26, 'Staggered Pad-Up · Zero Whole-Squad Dead Time', '#facc15');
    g.footer('Strip pads during final debrief huddle · Max 1 full-kit block per session');
    return g.svg;
  }
  if (cat === 'reflection') {
    const g = createBoard({ bg: 'huddle', caption: shortTitle });
    g.ring(180, 90, 44, 'rgba(56,189,248,0.55)', 'rgba(56,189,248,0.08)');
    for (let i = 0; i < 6; i++) {
      const a = (i * 2 * Math.PI) / 6;
      g.player(180 + 44 * Math.cos(a), 90 + 44 * Math.sin(a), `P${i + 1}`, 'batter');
    }
    g.label(180, 93, 'Squad Huddle', '#38bdf8', 8.5);
    g.badge(180, 24, shortTitle, '#a78bfa');
    g.footer('Player-led reflection & match-focus huddle');
    return g.svg;
  }
  return null;
}

function isSafeHttpOrDataImage(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  return /^https?:\/\//i.test(u) || /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(u);
}

function isImageUrl(url) {
  const u = String(url || '').trim();
  if (/^data:image\//i.test(u)) return true;
  return /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(u);
}

function extractYouTubeId(url) {
  const u = String(url || '').trim();
  const m = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}

/**
 * Builds a compact visual aid block (tactical SVG diagram + optional custom mediaUrl preview/link).
 * Falls back to a clean category whiteboard for custom/AI drills when allowCategoryFallback is true.
 */
export function buildDrillVisualAid(drill, { allowCategoryFallback = true } = {}) {
  const diagId = resolveDrillDiagramId(drill);
  const mediaUrl = String(drill?.mediaUrl || '').trim();
  const hasValidMedia = isSafeHttpOrDataImage(mediaUrl);
  const fallbackSvg = (!diagId && !hasValidMedia && allowCategoryFallback)
    ? buildCategoryFallbackDiagram(drill)
    : null;
  if (!diagId && !hasValidMedia && !fallbackSvg) return null;

  const wrap = document.createElement('div');
  wrap.className = 'drill-visual-aid';

  if (diagId && DRILL_DRAWERS[diagId]) {
    wrap.appendChild(DRILL_DRAWERS[diagId]());
  } else if (fallbackSvg) {
    wrap.appendChild(fallbackSvg);
  }

  if (hasValidMedia) {
    if (isImageUrl(mediaUrl)) {
      const a = document.createElement('a');
      a.href = mediaUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'drill-media-img-link';
      const img = document.createElement('img');
      img.src = mediaUrl;
      img.alt = `${drill?.title || 'Drill'} visual aid`;
      img.className = 'drill-media-img';
      img.loading = 'lazy';
      a.appendChild(img);
      wrap.appendChild(a);
    } else {
      const ytId = extractYouTubeId(mediaUrl);
      const a = document.createElement('a');
      a.href = mediaUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'btn btn-sm drill-media-link';
      a.textContent = ytId ? 'Watch Video Guide ↗' : 'Open Attached Visual / Guide ↗';
      wrap.appendChild(a);
    }
  }

  return wrap;
}

export const DRILL_DIAGRAM_IDS = Object.keys(DRILL_DRAWERS);
