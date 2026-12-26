/** Engraved hills, mountains and great peaks, drawn once and stamped across the map. */
export const INK = '#2b241c';
export const PAPER = '#f4eddd';

const VARIANTS = 9;
const DETAIL = 3;
const BASE = 40;

type Point = [number, number];

/** Small seeded random generator: the same map always looks the same. */
function random(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** `[hills, mountains, great peaks]`, each with nine variants of 48 × 44 px (three times that in pixels). */
export function createMountainStamps(): HTMLCanvasElement[][] {
  return [0, 1, 2].map(type => Array.from({ length: VARIANTS }, (_, i) => stamp(type, type * 100 + i + 3)));
}

function stamp(type: number, seed: number): HTMLCanvasElement {
  const next = random(seed);
  const canvas = document.createElement('canvas');
  canvas.width = 48 * DETAIL;
  canvas.height = 44 * DETAIL;
  const x = canvas.getContext('2d')!;
  x.scale(DETAIL, DETAIL);
  x.lineCap = x.lineJoin = 'round';
  x.strokeStyle = INK;
  x.fillStyle = PAPER;
  if (type === 0) drawHill(x, next); else drawMountain(x, next, type === 2);
  return canvas;
}

function drawHill(x: CanvasRenderingContext2D, next: () => number): void {
  const half = 12 + next() * 4, height = 6 + next() * 3, middle = 24;
  x.beginPath();
  x.moveTo(middle - half, BASE);
  x.bezierCurveTo(middle - half * 0.6, BASE - height * 1.25, middle + half * 0.45, BASE - height * 1.35, middle + half, BASE);
  x.fill();
  x.lineWidth = 0.8;
  x.stroke();
  x.lineWidth = 0.5;
  for (let i = 0; i < 4; i++) {
    const t = 0.3 + i * 0.17, px = middle + half * t, py = BASE - height * (1 - t * t) * 0.86;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + 1.4, Math.min(BASE, py + 2.2 + next() * 2));
    x.stroke();
  }
}

function drawMountain(x: CanvasRenderingContext2D, next: () => number, great: boolean): void {
  const half = great ? 19 : 14, height = great ? 36 : 19 * (0.85 + next() * 0.3);
  const middle = 24 + (next() - 0.5) * 4, top = BASE - height;
  const rough = (ax: number, ay: number, bx: number, by: number, parts: number, amount: number): Point[] => {
    const points: Point[] = [[ax, ay]];
    for (let i = 1; i < parts; i++) {
      const t = i / parts;
      points.push([ax + (bx - ax) * t + (next() - 0.5) * amount, ay + (by - ay) * t + (next() - 0.5) * amount]);
    }
    points.push([bx, by]);
    return points;
  };
  const along = (points: Point[], t: number): Point => {
    const i = Math.min(points.length - 2, Math.floor(t * (points.length - 1))), u = t * (points.length - 1) - i;
    return [points[i][0] + (points[i + 1][0] - points[i][0]) * u, points[i][1] + (points[i + 1][1] - points[i][1]) * u];
  };
  const trace = (points: Point[]) => {
    x.beginPath();
    points.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
  };
  const left = rough(24 - half, BASE, middle, top, 6, 2.2);
  const right = rough(middle, top, 24 + half, BASE, 6, 2.2);
  const ridge = rough(middle, top, middle + (next() - 0.3) * 5, BASE - height * 0.12, 5, 3.4);
  trace([...left, ...right]);
  x.fill();

  // Shade on the right face, a few strokes on the left.
  x.lineWidth = 0.55;
  const strokes = great ? 10 : 7, first = great ? 0.38 : 0.08;
  for (let i = 0; i < strokes; i++) {
    const t = first + (1 - first) * i / strokes, a = along(ridge, t * 0.95), e = along(right, Math.min(1, t + 0.13)), reach = 0.55 + next() * 0.42;
    x.beginPath();
    x.moveTo(e[0], e[1]);
    x.lineTo(e[0] + (a[0] - e[0]) * reach, e[1] + (a[1] - e[1]) * reach + 1.6);
    x.stroke();
  }
  for (let i = 0; i < (great ? 5 : 2); i++) {
    const a = along(left, 1 - ((great ? 0.45 : 0.35) + 0.5 * next()));
    x.beginPath();
    x.moveTo(a[0] + 1.5, a[1] + 1);
    x.lineTo(a[0] + 3.5 + next() * 2, a[1] + 4 + next() * 3);
    x.stroke();
  }
  if (great) { // the snow line
    x.lineWidth = 0.7;
    const a = along(left, 0.64), e = along(right, 0.36);
    x.beginPath();
    x.moveTo(a[0], a[1]);
    for (let i = 1; i < 6; i++) x.lineTo(a[0] + (e[0] - a[0]) * i / 6, a[1] + (e[1] - a[1]) * i / 6 + (i % 2 ? 3.2 : -1.6) + next());
    x.lineTo(e[0], e[1]);
    x.stroke();
  }
  x.lineWidth = 0.6;
  trace(ridge);
  x.stroke();
  x.lineWidth = 1;
  trace(left);
  x.stroke();
  x.lineWidth = 1.25;
  trace(right);
  x.stroke();
}
