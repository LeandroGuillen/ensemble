import {
  InkBox, InkCoastLevel, InkMap, InkMapPlace, InkPlan, InkPlanLayer, InkPoint, InkSide,
  districtAlpha, inkKey, labelAlpha, smooth,
} from '../../core/utils/ink-map.utils';
import { createMountainStamps, hash, INK, PAPER } from './ink-mountains';

const SEA = '#e7dfcb';
const RED = '#9b3122';
const SERIF = "'IM Fell English', serif";
const CAPITALS = "'IM Fell English SC', serif";
/** The fonts the canvas needs before its first drawing. */
export const INK_FONTS = [`20px ${SERIF}`, `italic 20px ${SERIF}`, `20px ${CAPITALS}`];

const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value);

export interface InkLayers { relief: boolean; borders: boolean; roads: boolean; railways: boolean; other: boolean; }
export const DEFAULT_INK_LAYERS: InkLayers = { relief: true, borders: true, roads: true, railways: true, other: true };

/** What to draw. `x`, `y` and `moved` are canvas coordinates; `reserved` boxes are screen px. */
export interface InkScene {
  tx: number;
  ty: number;
  k: number;
  layers: InkLayers;
  /** Names that already have a pin on top, so the drawing leaves out its own mark. */
  pinned: ReadonlySet<string>;
  /** Lettering that follows its Location when that is not where the drawing has it. */
  moved: ReadonlyMap<string, { x: number; y: number }>;
  /** Names to write in red (the open Location). */
  selected: string | null;
  reserved: readonly InkBox[];
}

interface Chunk { path: Path2D; box: InkBox; }
interface Coast { fill: Path2D; chunks: Chunk[]; }
interface PlanLayer extends InkPlanLayer { path: Path2D; box: InkBox; }
interface Plan { plan: InkPlan; layers: PlanLayer[]; box: InkBox; }
interface Way { kind: string; name: string; points: InkPoint[]; lengths: number[]; length: number; box: InkBox; }
interface Elevation { box: InkBox; cell: number; fade: number[]; width: number; height: number; data: Uint8Array; }
interface Peak { x: number; y: number; level: number; type: number; variant: number; }
interface TextStyle { align?: CanvasTextAlign; spacing?: number; halo?: number; color?: string; }

const newBox = (): InkBox => [Infinity, Infinity, -Infinity, -Infinity];
const grow = (box: InkBox, x: number, y: number) => {
  if (x < box[0]) box[0] = x;
  if (y < box[1]) box[1] = y;
  if (x > box[2]) box[2] = x;
  if (y > box[3]) box[3] = y;
};

/**
 * Draws a drawn map on a canvas in the ink style. Everything is vector and placed in
 * one coordinate system, so any zoom is sharp; detail appears as it becomes legible.
 */
export class InkMapRenderer {
  private readonly coast: Coast[];
  private readonly borders: Path2D;
  private readonly minorBorders: Path2D;
  private readonly roads: Way[];
  private readonly railways: Way[];
  private readonly plans: Plan[];
  private readonly glyphs: Record<string, [Path2D, Path2D]> = {};
  private elevations: Elevation[] = [];
  private stamps: HTMLCanvasElement[][] = [];
  private readonly peakCache = new Map<string, Peak>();

  private g!: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private k = 1;
  private camX = 0;
  private camY = 0;
  private boxes: InkBox[] = [];

  constructor(readonly map: InkMap) {
    const { data } = map;
    this.coast = data.coast.map(buildCoast);
    this.borders = polylines(data.borders);
    this.minorBorders = polylines(data.minorBorders);
    this.roads = data.roads.map(road => buildWay(road.kind, road.name ?? '', road.points));
    this.railways = data.railways.map(road => buildWay('rail', road.name ?? '', road.points));
    this.plans = data.plans.map(buildPlan);
    for (const [id, paths] of Object.entries(data.glyphs)) this.glyphs[id] = [new Path2D(paths[0]), new Path2D(paths[1])];
  }

  /** Decodes the elevation and draws the mountain stamps. Call once before `draw`. */
  async prepare(): Promise<void> {
    this.stamps = createMountainStamps();
    this.elevations = await Promise.all(this.map.data.relief.grids.map(async grid => {
      const image = new Image();
      image.src = grid.image;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const data = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4];
      return { box: grid.box, cell: grid.cell, fade: grid.fade ?? [0, 0, 0, 0], width: canvas.width, height: canvas.height, data };
    }));
  }

  draw(context: CanvasRenderingContext2D, width: number, height: number, ratio: number, scene: InkScene): void {
    const [originX, originY] = this.map.data.origin;
    this.g = context;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    this.k = scene.k;
    this.camX = (width / 2 - scene.tx) / scene.k + originX;
    this.camY = (height / 2 - scene.ty) / scene.k + originY;
    const zoom = InkMap.relativeZoom(scene.k, width, height);
    const plans = this.plans.map(plan => ({ plan, alpha: this.planOnScreen(plan) ? this.map.planAlpha(plan.plan, scene.k) : 0 })).filter(({ alpha }) => alpha > 0.01);

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = SEA;
    context.fillRect(0, 0, width, height);
    this.drawCoast();
    const closest = plans.reduce((max, { alpha }) => Math.max(max, alpha), 0);
    if (scene.layers.borders) this.drawBorders(1 - closest);
    if (scene.layers.relief) this.drawRelief();
    for (const { plan, alpha } of plans) this.drawPlan(plan, alpha);
    if (scene.layers.roads) this.drawRoads(zoom);
    if (scene.layers.railways) for (const way of this.railways) this.drawRailway(way, zoom);
    this.drawNames(scene, zoom, plans, closest);
    this.drawScale();
  }

  // ---- Projection ----------------------------------------------------------

  private sx(x: number): number { return (x - this.camX) * this.k + this.width / 2; }
  private sy(y: number): number { return (y - this.camY) * this.k + this.height / 2; }
  private wx(x: number): number { return (x - this.width / 2) / this.k + this.camX; }
  private wy(y: number): number { return (y - this.height / 2) / this.k + this.camY; }
  /** Draw in map units; line widths then need dividing by `k`. */
  private useMapUnits(): void {
    const { g, ratio, k } = this;
    g.setTransform(ratio * k, 0, 0, ratio * k, ratio * (this.width / 2 - this.camX * k), ratio * (this.height / 2 - this.camY * k));
  }

  // ---- Land ----------------------------------------------------------------

  private drawCoast(): void {
    const { g, k } = this;
    const level = this.coast[Math.min(this.coast.length - 1, k < 0.35 ? 0 : k < 4 ? 1 : 2)];
    const pad = 36 / k;
    const left = this.wx(0) - pad, top = this.wy(0) - pad, right = this.wx(this.width) + pad, bottom = this.wy(this.height) + pad;
    const shore = level.chunks.filter(({ box }) => box[2] > left && box[0] < right && box[3] > top && box[1] < bottom);
    const spread = 0.45 + 0.55 * smooth(0.05, 0.5, k);
    g.save();
    this.useMapUnits();
    g.lineCap = g.lineJoin = 'round';
    // Water lines: each ring is a dark stroke with a slightly thinner light one on top.
    const rings: [number, string, string][] = [
      [22, '#d3c8b0', '#e5ddc8'], [16, '#c6baa0', '#e3dac4'], [11, '#b5a88d', '#e0d6bf'], [6.5, '#9f9177', '#ddd2ba'], [3, '#85775f', '#d9ceb5'],
    ];
    for (const [distance, dark, light] of rings) {
      const width = distance * spread * 2;
      g.strokeStyle = dark;
      g.lineWidth = (width + 1.1) / k;
      for (const { path } of shore) g.stroke(path);
      g.strokeStyle = light;
      g.lineWidth = (width - 0.7) / k;
      for (const { path } of shore) g.stroke(path);
    }
    g.fillStyle = PAPER;
    g.fill(level.fill, 'evenodd');
    g.strokeStyle = INK;
    g.lineWidth = (k < 0.2 ? 0.8 : 1.5) / k;
    for (const { path } of shore) g.stroke(path);
    g.restore();
  }

  private drawBorders(alpha: number): void {
    const { g, k } = this;
    g.save();
    this.useMapUnits();
    g.strokeStyle = RED;
    g.lineWidth = 1.4 / k;
    g.setLineDash([7 / k, 4 / k, 1.5 / k, 4 / k]);
    g.globalAlpha = 0.75 * smooth(0.07, 0.16, k) * alpha;
    g.stroke(this.borders);
    g.globalAlpha = 0.65 * smooth(1, 2, k) * alpha;
    g.stroke(this.minorBorders);
    g.restore();
  }

  // ---- Relief --------------------------------------------------------------

  private elevation(x: number, y: number): number {
    let height = 0, left = 1;
    for (const grid of this.elevations) {
      const [x0, y0, x1, y1] = grid.box;
      if (x <= x0 || y <= y0 || x >= x1 || y >= y1) continue;
      const [l, t, r, b] = grid.fade;
      const edge = Math.min(l ? (x - x0) / l : 1, t ? (y - y0) / t : 1, r ? (x1 - x) / r : 1, b ? (y1 - y) / b : 1);
      const share = smooth(0, 1, edge) * left;
      height += share * sample(grid, (x - x0) / grid.cell, (y - y0) / grid.cell);
      left -= share;
      if (left <= 0) break;
    }
    return height;
  }

  /** A mountain only stands where most of what is around it is not higher (keeps valleys open). */
  private inBasin(x: number, y: number, elevation: number): boolean {
    let sum = 0;
    for (const [dx, dy] of [[7, 0], [-7, 0], [0, 7], [0, -7], [5, 5], [-5, 5], [5, -5], [-5, -5]]) sum += this.elevation(x + dx, y + dy);
    return sum / 8 > elevation + 0.12;
  }

  /** Every mountain has one fixed place: zooming in keeps it and adds new ones between. */
  private peak(level: number, i: number, j: number): Peak {
    const key = `${level},${i},${j}`;
    const known = this.peakCache.get(key);
    if (known) return known;
    const cell = 512 / 2 ** level;
    if (level > 0) {
      const parent = this.peak(level - 1, i >> 1, j >> 1);
      if (Math.floor(parent.x / cell) === i && Math.floor(parent.y / cell) === j) {
        this.peakCache.set(key, parent);
        return parent;
      }
    }
    const h = hash(i, j, level);
    const x = (i + 0.18 + 0.64 * (h % 997) / 997) * cell;
    const y = (j + 0.18 + 0.64 * ((h >>> 10) % 991) / 991) * cell;
    const reach = Math.min(cell * 0.45, 1.2);
    const west = this.elevation(x - reach, y), east = this.elevation(x + reach, y);
    const elevation = Math.min(west, east) < 0.25 ? 0 : Math.min(this.elevation(x, y), west + 1.2, east + 1.2);
    let type = -1;
    if (level < 2 && elevation < 1.8) type = -1;
    else if (elevation > 2.4) type = 1;
    else if (elevation > 1 && (h >>> 5) % 5 < 3 && !this.inBasin(x, y, elevation)) type = 0;
    const peak = { x, y, level, type, variant: h % 9 };
    if (this.peakCache.size > 250_000) this.peakCache.clear();
    this.peakCache.set(key, peak);
    return peak;
  }

  private drawRelief(): void {
    const { g, k } = this;
    const strength = 1 - smooth(420, 800, k);
    if (strength <= 0 || !this.stamps.length) return;
    // Towns draw their own hills, and nothing should stand on their streets.
    const towns = this.plans.filter(({ plan }) => plan.scale < 1).map(({ plan }) => ({ plan, alpha: this.map.planAlpha(plan, k) }));
    const spacing = 27 + 9 * smooth(3, 12, k);
    const level = clamp(Math.ceil(Math.log2(512 * k / spacing)), 1, 16);
    const cell = 512 / 2 ** level;
    const arriving = smooth(spacing * 0.62, spacing, cell * k);
    const pad = 46 / k;
    const small: Peak[] = [];
    for (let j = Math.floor((this.wy(0) - pad) / cell); j <= Math.floor((this.wy(this.height) + pad) / cell); j++) {
      for (let i = Math.floor((this.wx(0) - pad) / cell); i <= Math.floor((this.wx(this.width) + pad) / cell); i++) {
        const peak = this.peak(level, i, j);
        if (peak.type >= 0) small.push(peak);
      }
    }
    const great = this.map.data.relief.peaks.flatMap(([x, y, gap]) => {
      const alpha = smooth(26, 38, gap * k);
      const px = this.sx(x), py = this.sy(y);
      return alpha > 0 && px > -40 && px < this.width + 40 && py > -40 && py < this.height + 50
        ? [{ x, y, level: -1, type: 2, variant: hash(x * 100 | 0, y * 100 | 0, 1) % 9, alpha }] : [];
    });
    const covered = (peak: Peak) => great.some(top => top.alpha > 0.5 && Math.abs(top.x - peak.x) * k < 21
      && (peak.y - top.y) * k < 9 && (top.y - peak.y) * k < 24);
    const all = [
      ...small.filter(peak => !covered(peak)).map(peak => ({ ...peak, alpha: peak.level === level ? arriving : 1, size: peak.level === level ? 0.6 + 0.4 * arriving : 1 })),
      ...great.map(peak => ({ ...peak, size: 1.35 })),
    ].sort((a, b) => a.y - b.y);
    for (const peak of all) {
      let alpha = peak.alpha;
      for (const { plan, alpha: shown } of towns) {
        const distance = Math.hypot(peak.x - plan.x, peak.y - plan.y - 0.02);
        if (distance < 0.62) alpha *= distance < 0.3 ? 1 - smooth(18, 60, k) : 1 - shown;
      }
      if (alpha < 0.02) continue;
      g.globalAlpha = alpha * strength;
      const width = 46 * peak.size, height = width * 44 / 48;
      g.drawImage(this.stamps[peak.type][peak.variant], this.sx(peak.x) - width / 2, this.sy(peak.y) - height * 0.88, width, height);
    }
    g.globalAlpha = 1;
  }

  // ---- City and town plans ---------------------------------------------------

  private planUnit(plan: InkPlan): number { return this.k / this.map.data.kmPerUnit / plan.perKm; }

  private planOnScreen({ plan, box }: Plan): boolean {
    const unit = this.planUnit(plan), x = this.sx(plan.x), y = this.sy(plan.y);
    return x + box[2] * unit > -60 && x + box[0] * unit < this.width + 60 && y + box[3] * unit > -60 && y + box[1] * unit < this.height + 60;
  }

  private drawPlan({ plan, layers }: Plan, shown: number): void {
    const { g, ratio } = this;
    const zoom = this.k * plan.scale;
    const unit = this.planUnit(plan);
    const x = this.sx(plan.x), y = this.sy(plan.y);
    const view: InkBox = [-x / unit, -y / unit, (this.width - x) / unit, (this.height - y) / unit];
    g.save();
    g.setTransform(ratio * unit, 0, 0, ratio * unit, ratio * x, ratio * y);
    g.lineJoin = 'round';
    for (const layer of layers) {
      const { box } = layer;
      if (box[0] > view[2] || box[2] < view[0] || box[1] > view[3] || box[3] < view[1]) continue;
      const alpha = shown * (layer.alpha ?? 1) * (layer.zoom ? smooth(layer.zoom * 0.6, layer.zoom * 1.1, zoom) : 1);
      if (alpha < 0.02) continue;
      g.globalAlpha = alpha;
      if (layer.fill) {
        g.fillStyle = layer.fill;
        g.fill(layer.path, 'evenodd');
      }
      if (layer.stroke) {
        g.strokeStyle = layer.stroke;
        g.lineWidth = Math.max((layer.width ?? 0) * plan.perKm, (layer.minPx ?? 0) * Math.min(1, zoom / 130) / unit);
        g.stroke(layer.path);
      }
    }
    g.restore();
    if (this.stamps.length) {
      const size = 46 * clamp(zoom / 170, 0.5, 1.5);
      g.globalAlpha = shown;
      plan.hills.forEach(([hx, hy, type], i) => {
        const at = this.planPoint(plan, hx, hy), width = type ? size * 1.25 : size;
        g.drawImage(this.stamps[type ? 1 : 0][i % 9], this.sx(at[0]) - width / 2, this.sy(at[1]) - width * 0.8, width, width * 44 / 48);
      });
      g.globalAlpha = 1;
    }
  }

  private planPoint(plan: InkPlan, x: number, y: number): InkPoint {
    const { kmPerUnit } = this.map.data;
    return [plan.x + x / kmPerUnit, plan.y + y / kmPerUnit];
  }

  // ---- Roads and railways ----------------------------------------------------

  private wayOnScreen({ box }: Way): boolean {
    return this.sx(box[2]) > -20 && this.sx(box[0]) < this.width + 20 && this.sy(box[3]) > -20 && this.sy(box[1]) < this.height + 20;
  }

  private trace(way: Way): void {
    const { g, width, height } = this;
    let lifted = true;
    g.beginPath();
    for (let i = 1; i < way.points.length; i++) {
      const ax = this.sx(way.points[i - 1][0]), ay = this.sy(way.points[i - 1][1]), bx = this.sx(way.points[i][0]), by = this.sy(way.points[i][1]);
      if ((ax < -20 && bx < -20) || (ay < -20 && by < -20) || (ax > width + 20 && bx > width + 20) || (ay > height + 20 && by > height + 20)) {
        lifted = true;
        continue;
      }
      if (lifted) g.moveTo(ax, ay);
      g.lineTo(bx, by);
      lifted = false;
    }
  }

  private drawRoads(zoom: number): void {
    const { g, k } = this;
    const px = k / this.map.data.kmPerUnit;
    g.lineJoin = 'round';
    // Edges first, then every road's paper, so crossings stay open.
    for (const pass of ['ink', 'paper']) {
      for (const kind of ['track', 'main', 'royal']) {
        const alpha = kind === 'track' ? smooth(7, 10, k) : smooth(1.3, 2.2, zoom);
        if (alpha < 0.02) continue;
        const width = kind === 'royal' ? clamp(0.075 * px, 3, 8) : kind === 'main' ? clamp(0.05 * px, 1.3, 7) : clamp(0.0085 * px, 1.2, 7);
        const double = kind === 'royal' || width > 3;
        if (pass === 'paper' && !double) continue;
        g.globalAlpha = alpha;
        for (const way of this.roads) {
          if (way.kind !== kind || !this.wayOnScreen(way)) continue;
          this.trace(way);
          if (pass === 'paper') {
            g.lineCap = 'round';
            g.strokeStyle = PAPER;
            g.lineWidth = width - 1.7;
            g.stroke();
            continue;
          }
          g.lineCap = 'butt';
          g.strokeStyle = PAPER;
          g.lineWidth = width + 3;
          g.stroke();
          g.strokeStyle = INK;
          g.lineWidth = width;
          if (kind === 'track' && !double) g.setLineDash([5, 3]);
          g.stroke();
          g.setLineDash([]);
        }
      }
    }
    g.lineCap = 'butt';
    g.globalAlpha = 1;
  }

  private drawRailway(way: Way, zoom: number): void {
    const { g, k } = this;
    const alpha = smooth(1.3, 2.2, zoom);
    if (alpha < 0.02 || !this.wayOnScreen(way)) return;
    const width = clamp(k / 60, 1.3, 2.2);
    g.globalAlpha = alpha;
    g.lineCap = 'butt';
    this.trace(way);
    g.strokeStyle = PAPER;
    g.lineWidth = width + 4.5;
    g.stroke();
    g.strokeStyle = INK;
    g.lineWidth = width;
    g.stroke();
    // Sleepers sit at fixed places along the line, twice as many each time there is room.
    const step = 2 ** Math.ceil(Math.log2(5.5 / k)), half = clamp(k / 50, 2.6, 4.2);
    g.lineWidth = clamp(k / 90, 1, 1.4);
    g.beginPath();
    for (let i = 1; i < way.points.length; i++) {
      const ax = this.sx(way.points[i - 1][0]), ay = this.sy(way.points[i - 1][1]), bx = this.sx(way.points[i][0]), by = this.sy(way.points[i][1]);
      if (Math.max(ax, bx) < -9 || Math.max(ay, by) < -9 || Math.min(ax, bx) > this.width + 9 || Math.min(ay, by) > this.height + 9) continue;
      const start = way.lengths[i - 1], length = way.lengths[i] - start;
      if (!length) continue;
      const nx = -(by - ay) / (length * k) * half, ny = (bx - ax) / (length * k) * half;
      for (let d = Math.ceil(start / step) * step; d < way.lengths[i]; d += step) {
        const t = (d - start) / length, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        g.moveTo(x - nx, y - ny);
        g.lineTo(x + nx, y + ny);
      }
    }
    g.stroke();
    g.globalAlpha = 1;
  }

  // ---- Names -----------------------------------------------------------------

  private text(value: string, x: number, y: number, font: string, alpha: number, style: TextStyle = {}): void {
    const { g } = this;
    g.font = font;
    g.textAlign = style.align ?? 'center';
    g.textBaseline = 'middle';
    g.letterSpacing = `${style.spacing ?? 0}px`;
    g.globalAlpha = alpha;
    g.lineJoin = 'round';
    g.strokeStyle = PAPER;
    g.lineWidth = style.halo ?? 5;
    g.strokeText(value, x, y);
    g.fillStyle = style.color ?? INK;
    g.fillText(value, x, y);
    g.letterSpacing = '0px';
    g.globalAlpha = 1;
  }

  private free(box: InkBox): boolean {
    return !this.boxes.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
  }

  private drawNames(scene: InkScene, zoom: number, plans: { plan: Plan; alpha: number }[], closest: number): void {
    this.boxes = scene.reserved.map(box => [...box] as InkBox);
    this.drawLabels(scene, zoom);
    for (const { plan, alpha } of plans) this.drawPlanNames(plan.plan, alpha, scene);
    this.drawPlaces(scene, zoom);
    for (const { plan } of plans) this.drawMarks(plan.plan, scene);
    const alpha = 1 - closest;
    if (scene.layers.roads) {
      for (const way of this.roads) {
        if (way.name) this.nameAlong(way, (way.kind === 'track' ? smooth(60, 90, this.k) : smooth(2.6, 3.3, zoom)) * alpha, scene);
      }
    }
    if (scene.layers.railways) for (const way of this.railways) if (way.name) this.nameAlong(way, smooth(2.9, 3.4, zoom) * alpha, scene);
  }

  private at(scene: InkScene, key: string, x: number, y: number): InkPoint {
    const moved = scene.moved.get(key), [originX, originY] = this.map.data.origin;
    return moved ? [this.sx(moved.x + originX), this.sy(moved.y + originY)] : [this.sx(x), this.sy(y)];
  }

  private drawLabels(scene: InkScene, zoom: number): void {
    const { g } = this;
    for (const place of this.map.places.values()) {
      const label = place.label;
      if (!label || (label.layer === 'other' && !scene.layers.other && !scene.pinned.has(place.key))) continue;
      const alpha = labelAlpha(label, zoom);
      if (alpha < 0.02) continue;
      const [x, y] = this.at(scene, place.key, label.x, label.y);
      const color = scene.selected === place.key ? RED : INK;
      if (label.kind === 'area') {
        g.save();
        g.translate(x, y);
        if (label.rotate) g.rotate(label.rotate);
        this.text(label.name, 0, 0, `italic ${label.size}px ${SERIF}`, alpha, { spacing: label.rotate ? 3 : 1, halo: 6, color });
        g.restore();
        if (!label.rotate) this.boxes.push([x - 55, y - 10, x + 55, y + 10]);
        continue;
      }
      const words = label.name.split(' '), half = Math.ceil(words.length / 2);
      const lines = label.name.length > 18 && words.length > 1 ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : [label.name];
      const size = landSize(label.size, this.width);
      lines.forEach((value, i) => {
        this.text(value, x, y + (i - (lines.length - 1) / 2) * size * 1.1, `${size}px ${CAPITALS}`, alpha, { spacing: size * 0.16, halo: 7, color });
        const reach = g.measureText(value).width * 1.25 / 2;
        this.boxes.push([x - reach, y - size * 0.6 * lines.length, x + reach, y + size * 0.6 * lines.length]);
      });
    }
  }

  private drawPlanNames(plan: InkPlan, shown: number, scene: InkScene): void {
    const { g } = this;
    const zoom = this.k * plan.scale, f = clamp(zoom / 190, 0.55, 1.7);
    for (const label of plan.labels) {
      const district = label.kind === 'district';
      const alpha = district ? shown * districtAlpha(zoom) : smooth(120, 175, zoom);
      if (alpha < 0.02) continue;
      const lines = label.text.split('|');
      const point = this.planPoint(plan, label.x, label.y);
      const key = inkKey(label.text);
      const [x, y] = district ? this.at(scene, key, ...point) : [this.sx(point[0]), this.sy(point[1])];
      if (x < -200 || x > this.width + 200 || y < -80 || y > this.height + 80) continue;
      if (district) {
        const color = scene.selected === key ? RED : INK;
        const big = lines[lines.length - 1];
        if (lines.length > 1) this.text(lines[0], x, y, `${12.5 * f}px ${CAPITALS}`, alpha, { spacing: 1.4 * f, halo: 4, color });
        this.text(big, x, y + 19 * f, `${24 * f}px ${CAPITALS}`, alpha, { spacing: 3 * f, color });
        const reach = g.measureText(big).width / 2 + 22 * f;
        this.boxes.push([x - reach, y - 8 * f, x + reach, y + 30 * f]);
        continue;
      }
      const size = (label.kind === 'ground' ? 20 : 15) * f;
      g.save();
      g.translate(x, y);
      g.rotate(label.rotate * Math.PI / 180);
      lines.forEach((value, i) => this.text(value, 0, i * size * 1.1, `italic ${size}px ${SERIF}`, alpha, { spacing: label.kind === 'ground' ? 1.6 : 0.8, halo: 4 }));
      g.restore();
    }
  }

  private drawPlaces(scene: InkScene, zoom: number): void {
    for (const ref of this.map.places.values()) {
      const place = ref.place;
      if (!place || scene.pinned.has(ref.key)) continue;
      if ((place.kind === 'other' && !scene.layers.other) || (place.kind === 'halt' && !scene.layers.railways)) continue;
      const x = this.sx(place.x), y = this.sy(place.y);
      if (x < -60 || y < -30 || x > this.width + 60 || y > this.height + 30) continue;
      const alpha = smooth(place.zoom * 0.75, place.zoom, zoom) * (ref.plan ? 1 - this.map.planAlpha(ref.plan, this.k) : 1)
        * (place.kind === 'pass' ? 1 - smooth(300, 600, this.k) : 1);
      if (alpha < 0.03) continue;
      this.drawPlaceMark(place.kind, x, y, alpha);
      const minor = place.kind === 'other' || place.kind === 'halt' || place.kind === 'pass';
      const size = { capital: 20, city: 18, town: 17, village: 14.5, other: 15, halt: 14, pass: 14 }[place.kind];
      this.boxes.push([x - 6, y - 6, x + 6, y + 6]);
      this.placeName([place.name], x, y, size, `${minor ? 'italic ' : ''}${size}px ${SERIF}`, alpha, place.side,
        { r: [x + 12, y], l: [x - 12, y], t: [x, y - 20], b: [x, y + 18] });
    }
  }

  private drawPlaceMark(kind: InkMapPlace['kind'], x: number, y: number, alpha: number): void {
    const { g } = this;
    g.globalAlpha = alpha;
    g.lineWidth = 1.5;
    g.strokeStyle = INK;
    g.fillStyle = PAPER;
    if (kind === 'capital' || kind === 'city') {
      const s = kind === 'city' ? 0.85 : 1;
      g.beginPath();
      CITY_OUTLINE.forEach(([dx, dy], i) => (i ? g.lineTo(x + dx * s, y + dy * s) : g.moveTo(x + dx * s, y + dy * s)));
      g.closePath();
      g.fill();
      g.stroke();
    } else if (kind === 'halt') {
      g.fillRect(x - 3.5, y - 3.5, 7, 7);
      g.strokeRect(x - 3.5, y - 3.5, 7, 7);
    } else if (kind === 'pass') {
      g.beginPath();
      g.arc(x - 8, y, 5.5, -1, 1);
      g.moveTo(x + 8 + 5.5 * Math.cos(2.14), y + 5.5 * Math.sin(2.14));
      g.arc(x + 8, y, 5.5, 2.14, 4.14);
      g.strokeStyle = PAPER;
      g.lineWidth = 5;
      g.stroke();
      g.strokeStyle = INK;
      g.lineWidth = 1.6;
      g.stroke();
    } else {
      g.beginPath();
      g.arc(x, y, kind === 'other' ? 3.6 : kind === 'village' ? 3.4 : 5, 0, 7);
      g.fill();
      g.stroke();
      if (kind !== 'other') {
        g.beginPath();
        g.arc(x, y, kind === 'village' ? 1.3 : 1.9, 0, 7);
        g.fillStyle = INK;
        g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  private drawMarks(plan: InkPlan, scene: InkScene): void {
    const { g } = this;
    const zoom = this.k * plan.scale, alpha = smooth(62, 100, zoom);
    if (alpha < 0.03) return;
    const s = clamp(zoom / 185, 0.62, 1.35);
    const marks = plan.marks.map(mark => ({ mark, at: this.planPoint(plan, mark.x, mark.y) }))
      .map(({ mark, at }) => ({ mark, x: this.sx(at[0]), y: this.sy(at[1]), key: inkKey(mark.name) }))
      .filter(({ x, y, key }) => !scene.pinned.has(key) && x > -60 && y > -30 && x < this.width + 60 && y < this.height + 30);
    for (const { mark, x, y } of marks) {
      const glyph = this.glyphs[mark.glyph];
      if (glyph) {
        g.save();
        g.globalAlpha = alpha;
        g.translate(x, y + 8 * s);
        g.scale(s, s);
        g.lineJoin = g.lineCap = 'round';
        g.strokeStyle = PAPER;
        g.lineWidth = 5;
        g.stroke(glyph[0]);
        g.fillStyle = PAPER;
        g.fill(glyph[0]);
        g.strokeStyle = INK;
        g.lineWidth = 1.5;
        g.stroke(glyph[0]);
        g.lineWidth = 1.1;
        g.stroke(glyph[1]);
        g.restore();
      }
      this.boxes.push([x - 15 * s, y - 20 * s, x + 15 * s, y + 8 * s]);
    }
    if (zoom < 115) return;
    for (const { mark, x, y } of marks) {
      const lines = mark.name.split('|'), size = clamp(16 * s, 13, 19);
      this.placeName(lines, x, y, size, `${size}px ${SERIF}`, alpha, mark.side, {
        b: [x, y + 8 * s + size * 0.72], r: [x + 20 * s, y - 6 * s], l: [x - 20 * s, y - 6 * s], t: [x, y - 30 * s - (lines.length - 1) * size],
      });
    }
  }

  /** Writes a name on the first side of its mark that is free, or nowhere. */
  private placeName(lines: string[], x: number, y: number, size: number, font: string, alpha: number, side: InkSide | undefined, sides: Record<InkSide, InkPoint>): void {
    this.g.font = font;
    const width = Math.max(...lines.map(value => this.g.measureText(value).width));
    for (const option of [...(side ? [side] : []), 'r', 'l', 'b', 't'] as InkSide[]) {
      const [px, py] = sides[option];
      const left = option === 'r' ? px : option === 'l' ? px - width : px - width / 2;
      const box: InkBox = [left - 3, py - size * 0.55, left + width + 3, py + size * (lines.length - 1 + 0.55)];
      if (box[0] <= 0 || box[2] >= this.width || !this.free(box)) continue;
      this.boxes.push(box);
      lines.forEach((value, i) => this.text(value, px, py + i * size, font, alpha, { align: option === 'r' ? 'left' : option === 'l' ? 'right' : 'center', halo: 4.5 }));
      return;
    }
  }

  /** A name along its road, repeated at fixed places so it does not slide while zooming. */
  private nameAlong(way: Way, alpha: number, scene: InkScene): void {
    if (alpha < 0.03 || !this.wayOnScreen(way)) return;
    const { g, k } = this;
    const font = `italic 14px ${SERIF}`;
    g.font = font;
    g.letterSpacing = '1px';
    const width = g.measureText(way.name).width;
    g.letterSpacing = '0px';
    if (way.length * k < width * 1.7) return;
    const others = [...(scene.layers.roads ? this.roads : []), ...(scene.layers.railways ? this.railways : [])].filter(other => other !== way && this.wayOnScreen(other));
    const step = 2 ** Math.ceil(Math.log2(430 / k)), stride = Math.min(step, way.length);
    for (let middle = stride / 2; middle < way.length; middle += step) {
      for (const shift of [0, 1, -1, 2, -2, 3, -3]) {
        if (this.tryNameAt(way, middle + shift * stride / 8, width, font, alpha, others)) break;
      }
    }
  }

  private tryNameAt(way: Way, distance: number, width: number, font: string, alpha: number, others: Way[]): boolean {
    const { g, k } = this;
    const half = width / 2 / k;
    if (distance < half || distance + half > way.length) return false;
    const center = pointAlong(way, distance), cx = this.sx(center[0]), cy = this.sy(center[1]);
    if (cx < 50 || cy < 30 || cx > this.width - 50 || cy > this.height - 30) return false;
    const start = pointAlong(way, distance - half), end = pointAlong(way, distance + half);
    const mx = (start[0] + end[0]) / 2, my = (start[1] + end[1]) / 2;
    if (Math.hypot(mx - center[0], my - center[1]) * k > 6) return false; // too bent to write on
    let angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle <= -Math.PI / 2) angle += Math.PI;
    for (const offset of [-13, 14]) {
      const x = this.sx(mx) - Math.sin(angle) * offset, y = this.sy(my) + Math.cos(angle) * offset;
      const points = [-0.42, -0.2, 0, 0.2, 0.42].map((t): InkPoint => [x + Math.cos(angle) * width * t, y + Math.sin(angle) * width * t]);
      const boxes = points.map(([px, py]): InkBox => [px - 9, py - 7, px + 9, py + 7]);
      if (!boxes.every(box => this.free(box)) || others.some(other => this.runsNear(other, points, 9))) continue;
      this.boxes.push(...boxes);
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      this.text(way.name, 0, 0, font, alpha, { spacing: 1, halo: 4 });
      g.restore();
      return true;
    }
    return false;
  }

  private runsNear(way: Way, points: InkPoint[], distance: number): boolean {
    for (let i = 1; i < way.points.length; i++) {
      const ax = this.sx(way.points[i - 1][0]), ay = this.sy(way.points[i - 1][1]);
      const dx = this.sx(way.points[i][0]) - ax, dy = this.sy(way.points[i][1]) - ay, squared = dx * dx + dy * dy || 1;
      for (const [x, y] of points) {
        const t = clamp(((x - ax) * dx + (y - ay) * dy) / squared, 0, 1);
        if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < distance) return true;
      }
    }
    return false;
  }

  private drawScale(): void {
    const { g } = this;
    const unit = this.k / this.map.data.kmPerUnit;
    const km = SCALE_STEPS.filter(step => step * unit < 150).pop() ?? SCALE_STEPS[0];
    const length = km * unit, x = this.width - 20 - length, y = this.height - 18;
    g.beginPath();
    g.moveTo(x, y - 6);
    g.lineTo(x, y);
    g.lineTo(x + length, y);
    g.lineTo(x + length, y - 6);
    g.strokeStyle = PAPER;
    g.lineWidth = 6;
    g.stroke();
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.stroke();
    this.text(km < 1 ? `${Math.round(km * 1000)} m` : `${km.toLocaleString('en')} km`, x + length / 2, y - 14, `16px ${SERIF}`, 1);
  }
}

const SCALE_STEPS = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
/** A small walled city with a tower, around its centre. */
export const CITY_OUTLINE: readonly InkPoint[] = [[-9, 6], [-9, -5], [-5, -5], [-5, -1], [-3, -1], [-3, -10], [0, -13], [3, -10], [3, -1], [5, -1], [5, -5], [9, -5], [9, 6]];

/** Country lettering shrinks a little in small windows. */
export const landSize = (size: number, width: number): number => size * clamp(0.62 + width / 2600, 0.7, 1.05);

function sample(grid: Elevation, x: number, y: number): number {
  const px = clamp(x - 0.5, 0, grid.width - 1.01), py = clamp(y - 0.5, 0, grid.height - 1.01);
  const i = px | 0, j = py | 0, u = px - i, v = py - j, at = j * grid.width + i, { data } = grid;
  return ((data[at] * (1 - u) + data[at + 1] * u) * (1 - v) + (data[at + grid.width] * (1 - u) + data[at + grid.width + 1] * u) * v) / 42;
}

function polylines(lines: InkPoint[][]): Path2D {
  const path = new Path2D();
  for (const line of lines) line.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
  return path;
}

/** One fill for the land, and short pieces of shore so that only the visible ones are stroked. */
function buildCoast(level: InkCoastLevel): Coast {
  const fill = new Path2D(), chunks: Chunk[] = [];
  for (const ring of level.r) {
    let x = ring[0], y = ring[1];
    const points: InkPoint[] = [[x / level.q, y / level.q]];
    for (let i = 2; i < ring.length; i += 2) {
      x += ring[i];
      y += ring[i + 1];
      points.push([x / level.q, y / level.q]);
    }
    points.push(points[0]);
    points.forEach(([px, py], i) => (i ? fill.lineTo(px, py) : fill.moveTo(px, py)));
    fill.closePath();
    for (let i = 0; i < points.length - 1; i += 48) {
      const path = new Path2D(), box = newBox();
      points.slice(i, i + 50).forEach(([px, py], j) => {
        if (j) path.lineTo(px, py); else path.moveTo(px, py);
        grow(box, px, py);
      });
      chunks.push({ path, box });
    }
  }
  return { fill, chunks };
}

function buildPlan(plan: InkPlan): Plan {
  const all = newBox();
  const layers = plan.layers.map(layer => {
    const path = new Path2D(), box = newBox();
    for (const shape of layer.shapes) {
      let x = shape[1], y = shape[2];
      path.moveTo(x, y);
      grow(box, x, y);
      for (let i = 3; i + 1 < shape.length; i += 2) {
        x += shape[i];
        y += shape[i + 1];
        path.lineTo(x, y);
        grow(box, x, y);
      }
      if (shape[0]) path.closePath();
    }
    if (layer.shapes.length) {
      grow(all, box[0], box[1]);
      grow(all, box[2], box[3]);
    }
    return { ...layer, path, box };
  });
  return { plan, layers, box: all };
}

function buildWay(kind: string, name: string, points: InkPoint[]): Way {
  const lengths = [0], box = newBox();
  points.forEach(([x, y], i) => {
    if (i) lengths.push(lengths[i - 1] + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]));
    grow(box, x, y);
  });
  return { kind, name, points, lengths, length: lengths[lengths.length - 1], box };
}

function pointAlong(way: Way, distance: number): InkPoint {
  let low = 0, high = way.lengths.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (way.lengths[middle] <= distance) low = middle; else high = middle;
  }
  const t = (distance - way.lengths[low]) / (way.lengths[high] - way.lengths[low] || 1), a = way.points[low], b = way.points[high];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
