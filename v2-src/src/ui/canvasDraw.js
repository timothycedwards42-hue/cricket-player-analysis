export const DRAW_TOOL_DEFS = [
  ['pen', 'Free', 'Freehand pen'],
  ['line', 'Line', 'Straight reference line'],
  ['arrow', 'Arrow', 'Directional arrow (bat path / momentum)'],
  ['circle', 'Circle', 'Highlight circle (head / ball / front foot)'],
  ['plumb', 'Plumb', 'Click frame to drop a vertical anchor line'],
  ['angle', 'Angle', 'Click 3 points (leg, vertex, leg) to measure angle']
];

export const DRAW_COLORS = [
  ['#38bdf8', 'Sky Blue'],
  ['#10b981', 'Green'],
  ['#f59e0b', 'Amber'],
  ['#ef4444', 'Red'],
  ['#a855f7', 'Purple'],
  ['#ffffff', 'White']
];

export const DRAW_WIDTHS = [
  [1, 'Thin'],
  [1.5, 'Med'],
  [2.3, 'Bold']
];

export function mapViewportNormToImageNorm(u, v, zoom = 1, panX = 0.5, panY = 0.5) {
  const clamp01 = (val) => Math.max(0, Math.min(1, Number(val) || 0));
  const nu = clamp01(u);
  const nv = clamp01(v);
  const z = Math.max(1, Number(zoom) || 1);
  if (z <= 1) return { x: nu, y: nv };
  const half = 0.5 / z;
  const px = Math.max(half, Math.min(1 - half, Number.isFinite(Number(panX)) ? Number(panX) : 0.5));
  const py = Math.max(half, Math.min(1 - half, Number.isFinite(Number(panY)) ? Number(panY) : 0.5));
  const normSx = Math.max(0, Math.min(1 - 1 / z, px - half));
  const normSy = Math.max(0, Math.min(1 - 1 / z, py - half));
  return {
    x: clamp01(normSx + nu / z),
    y: clamp01(normSy + nv / z)
  };
}

export function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'webm' };
  const candidates = [
    ['video/mp4;codecs=avc1', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm']
  ];
  for (const [m, ext] of candidates) {
    if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) {
      return { mimeType: m, ext };
    }
  }
  return { mimeType: '', ext: 'webm' };
}

export function drawAnnotationShape(ctx, iw, ih, d, isPreview = false) {
  if (!d || !ctx || !iw || !ih) return;
  const color = d.color || '#38bdf8';
  const lw = Math.max(2, iw * 0.0032) * (d.widthMul || 1.5);
  const haloLw = lw + 2.5;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (isPreview) ctx.globalAlpha = 0.85;

  const strokeBoth = (buildPath) => {
    ctx.beginPath();
    buildPath();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = haloLw;
    ctx.stroke();
    ctx.beginPath();
    buildPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
  };

  if (d.type === 'pen' && Array.isArray(d.points) && d.points.length >= 2) {
    strokeBoth(() => {
      ctx.moveTo(d.points[0].x * iw, d.points[0].y * ih);
      for (let i = 1; i < d.points.length; i++) {
        ctx.lineTo(d.points[i].x * iw, d.points[i].y * ih);
      }
    });
  } else if (d.type === 'line') {
    strokeBoth(() => {
      ctx.moveTo(d.x1 * iw, d.y1 * ih);
      ctx.lineTo(d.x2 * iw, d.y2 * ih);
    });
  } else if (d.type === 'arrow') {
    const x1 = d.x1 * iw;
    const y1 = d.y1 * ih;
    const x2 = d.x2 * iw;
    const y2 = d.y2 * ih;
    strokeBoth(() => {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    });
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(12, lw * 4.5);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(ang - 0.45), y2 - headLen * Math.sin(ang - 0.45));
    ctx.lineTo(x2 - headLen * Math.cos(ang + 0.45), y2 - headLen * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  } else if (d.type === 'circle') {
    const cx = d.x1 * iw;
    const cy = d.y1 * ih;
    const rad = Math.max(4, Math.hypot((d.x2 - d.x1) * iw, (d.y2 - d.y1) * ih));
    strokeBoth(() => {
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    });
  } else if (d.type === 'plumb') {
    const px = d.x1 * iw;
    const tick = Math.max(10, lw * 3.5);
    ctx.setLineDash([Math.max(8, lw * 2.5), Math.max(5, lw * 1.6)]);
    strokeBoth(() => {
      ctx.moveTo(px, 0);
      ctx.lineTo(px, ih);
    });
    ctx.setLineDash([]);
    strokeBoth(() => {
      ctx.moveTo(px - tick, lw * 1.5);
      ctx.lineTo(px + tick, lw * 1.5);
      ctx.moveTo(px - tick, ih - lw * 1.5);
      ctx.lineTo(px + tick, ih - lw * 1.5);
    });
  } else if (d.type === 'angle' && Array.isArray(d.points) && d.points.length >= 2) {
    const [p1, v, p3] = d.points;
    strokeBoth(() => {
      ctx.moveTo(p1.x * iw, p1.y * ih);
      ctx.lineTo(v.x * iw, v.y * ih);
      if (p3) ctx.lineTo(p3.x * iw, p3.y * ih);
    });
    const dotR = Math.max(3.5, lw * 1.2);
    for (const pt of d.points) {
      ctx.beginPath();
      ctx.arc(pt.x * iw, pt.y * ih, dotR, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (p3) {
      const v1x = (p1.x - v.x) * iw;
      const v1y = (p1.y - v.y) * ih;
      const v2x = (p3.x - v.x) * iw;
      const v2y = (p3.y - v.y) * ih;
      const m1 = Math.hypot(v1x, v1y);
      const m2 = Math.hypot(v2x, v2y);
      if (m1 > 1 && m2 > 1) {
        const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
        const deg = (Math.acos(cos) * 180) / Math.PI;
        const a1 = Math.atan2(v1y, v1x);
        const a2 = Math.atan2(v2y, v2x);
        let diff = a2 - a1;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const arcR = Math.max(16, Math.min(m1, m2) * 0.28, lw * 5);
        ctx.beginPath();
        ctx.arc(v.x * iw, v.y * ih, arcR, a1, a1 + diff, diff < 0);
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, lw * 0.7);
        ctx.stroke();

        const label = `${Math.round(deg)}°`;
        const fontSize = Math.max(12, Math.round(iw * 0.017));
        ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        const tw = ctx.measureText(label).width;
        const padX = Math.round(fontSize * 0.45);
        const padY = Math.round(fontSize * 0.28);
        const bw = tw + padX * 2;
        const bh = fontSize + padY * 2;
        const midA = a1 + diff * 0.5;
        const lx = Math.max(bw / 2 + 4, Math.min(iw - bw / 2 - 4, v.x * iw + Math.cos(midA) * (arcR + fontSize * 0.9)));
        const ly = Math.max(bh / 2 + 4, Math.min(ih - bh / 2 - 4, v.y * ih + Math.sin(midA) * (arcR + fontSize * 0.9)));
        const rx = lx - bw / 2;
        const ry = ly - bh / 2;
        const rr = 6;
        ctx.beginPath();
        ctx.moveTo(rx + rr, ry);
        ctx.lineTo(rx + bw - rr, ry);
        ctx.quadraticCurveTo(rx + bw, ry, rx + bw, ry + rr);
        ctx.lineTo(rx + bw, ry + bh - rr);
        ctx.quadraticCurveTo(rx + bw, ry + bh, rx + bw - rr, ry + bh);
        ctx.lineTo(rx + rr, ry + bh);
        ctx.quadraticCurveTo(rx, ry + bh, rx, ry + bh - rr);
        ctx.lineTo(rx, ry + rr);
        ctx.quadraticCurveTo(rx, ry, rx + rr, ry);
        ctx.closePath();
        ctx.fillStyle = 'rgba(11, 15, 23, 0.86)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx, ly + 0.5);
      }
    }
  }
  ctx.restore();
}

export function drawPendingAngle(ctx, iw, ih, points, hoverPoint, color, widthMul = 1.5) {
  if (!ctx || !Array.isArray(points) || !points.length) return;
  if (points.length === 1 && hoverPoint) {
    drawAnnotationShape(ctx, iw, ih, { type: 'angle', points: [points[0], hoverPoint], color, widthMul }, true);
  } else if (points.length === 2) {
    const previewPts = hoverPoint ? [points[0], points[1], hoverPoint] : points;
    drawAnnotationShape(ctx, iw, ih, { type: 'angle', points: previewPts, color, widthMul }, true);
  } else if (points.length === 1) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(points[0].x * iw, points[0].y * ih, Math.max(4, iw * 0.005), 0, Math.PI * 2);
    ctx.fillStyle = color || '#38bdf8';
    ctx.fill();
    ctx.restore();
  }
}
