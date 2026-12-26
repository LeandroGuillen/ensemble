/**
 * Drawn maps (`*.inkmap.json`): one world drawn by Ensemble at every zoom, from the
 * whole planet down to the houses of a town. The file holds geometry only; how it
 * looks is decided by `InkMapRenderer`. Format in `docs/data-format.md`.
 */
export type InkPoint = [number, number];
/** min x, min y, max x, max y */
export type InkBox = [number, number, number, number];

/** Closed rings as `[x0, y0, dx, dy, …]` integers; divide by `q` for map units. */
export interface InkCoastLevel { q: number; r: number[][]; }

export interface InkGrid {
  /** Greyscale `data:` image; one unit of elevation is 42 grey levels. */
  image: string;
  box: InkBox;
  /** Map units per pixel. */
  cell: number;
  /** Width of the soft edge on the left, top, right and bottom, where the next grid takes over. */
  fade?: [number, number, number, number];
}

export interface InkLabel {
  name: string;
  x: number;
  y: number;
  kind: 'land' | 'area';
  size: number;
  /** Radians. */
  rotate?: number;
  /** Zoom (px per unit) where it starts to appear, is solid, starts to fade and is gone. */
  zoom: [number, number, number, number];
  layer?: 'other';
}

export type InkPlaceKind = 'capital' | 'city' | 'town' | 'village' | 'other' | 'halt' | 'pass';
/** Label beside the mark: b(elow), r(ight), l(eft), t(op). */
export type InkSide = 'b' | 'r' | 'l' | 't';

export interface InkMapPlace { name: string; x: number; y: number; kind: InkPlaceKind; zoom: number; side?: InkSide; }

export type InkRoadKind = 'royal' | 'main' | 'track';
export interface InkRoad { kind: InkRoadKind; name?: string; points: InkPoint[]; }

export interface InkPlanLayer {
  id: string;
  fill?: string | null;
  stroke?: string | null;
  /** Stroke width in km, and the least it may shrink to in px. */
  width?: number;
  minPx?: number;
  zoom?: number;
  alpha?: number;
  /** `[closed, x0, y0, dx, dy, …]` in plan units (`perKm` of them in a km). */
  shapes: number[][];
}
export type InkPlanLabelKind = 'district' | 'ground' | 'way';
export interface InkPlanLabel { text: string; x: number; y: number; kind: InkPlanLabelKind; rotate: number; }
export interface InkPlanMark { glyph: string; name: string; x: number; y: number; side?: InkSide; }

/** A city or town plan. Positions are km from its centre; `|` in a name is a line break. */
export interface InkPlan {
  place: string;
  x: number;
  y: number;
  perKm: number;
  /** Makes a small town appear and gain detail at a closer zoom than a city. */
  scale: number;
  layers: InkPlanLayer[];
  labels: InkPlanLabel[];
  marks: InkPlanMark[];
  /** `[x, y, 0 hill | 1 mountain]` */
  hills: [number, number, number][];
}

export interface InkView { name: string; x: number; y: number; width: number; height: number; }

export interface InkMapData {
  format: 'ensemble-ink-map';
  version: 1;
  name: string;
  kmPerUnit: number;
  /** The point of the drawing that sits at 0,0 of the map canvas. */
  origin: InkPoint;
  frame: InkBox;
  views: InkView[];
  coast: InkCoastLevel[];
  borders: InkPoint[][];
  minorBorders: InkPoint[][];
  relief: { grids: InkGrid[]; peaks: [number, number, number][] };
  labels: InkLabel[];
  places: InkMapPlace[];
  roads: InkRoad[];
  railways: { name?: string; points: InkPoint[] }[];
  plans: InkPlan[];
  /** Outline and details of each mark, as SVG path data around its foot (0,0). */
  glyphs: Record<string, [string, string]>;
}

export const INK_MAP_EXTENSION = 'inkmap.json';
/** Closest zoom, in px per map unit. */
export const INK_MAX_ZOOM = 8000;

export function isInkMapFile(file: string | undefined): boolean {
  return !!file && file.toLowerCase().endsWith(`.${INK_MAP_EXTENSION}`);
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const numbers = (value: unknown, length?: number): value is number[] =>
  Array.isArray(value) && (length === undefined || value.length === length) && value.every(finite);
const line = (value: unknown): value is InkPoint[] => Array.isArray(value) && value.length > 1 && value.every(point => numbers(point, 2));
const list = (value: unknown): Record<string, unknown>[] | null =>
  Array.isArray(value) && value.every(item => !!item && typeof item === 'object') ? value as Record<string, unknown>[] : null;

/** Reads a drawn map, or throws with the part that is wrong. Optional parts may be missing. */
export function parseInkMap(text: string): InkMapData {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text) as Record<string, unknown>; }
  catch { throw new Error('This drawn map is not valid JSON.'); }
  if (!raw || typeof raw !== 'object' || raw['format'] !== 'ensemble-ink-map') throw new Error('This JSON file is not a drawn map.');
  if (raw['version'] !== 1) throw new Error('This drawn map needs a newer version of Ensemble.');
  const need = (ok: unknown, part: string) => { if (!ok) throw new Error(`This drawn map has an invalid "${part}".`); };
  const named = (item: Record<string, unknown>) => typeof item['name'] === 'string' && finite(item['x']) && finite(item['y']);
  const items = (key: string, valid: (item: Record<string, unknown>) => boolean): Record<string, unknown>[] => {
    if (raw[key] === undefined) return [];
    const value = list(raw[key]);
    need(value?.every(valid), key);
    return value!;
  };

  need(finite(raw['kmPerUnit']) && raw['kmPerUnit'] > 0, 'kmPerUnit');
  need(numbers(raw['origin'], 2), 'origin');
  const frame = raw['frame'];
  need(numbers(frame, 4) && frame[2] > frame[0] && frame[3] > frame[1], 'frame');
  const coast = items('coast', level => finite(level['q']) && level['q'] > 0 && Array.isArray(level['r'])
    && level['r'].every(ring => numbers(ring) && ring.length >= 6 && ring.length % 2 === 0));
  need(coast.length, 'coast');
  const lines = (key: string) => {
    need(raw[key] === undefined || (Array.isArray(raw[key]) && raw[key].every(line)), key);
    return (raw[key] ?? []) as InkPoint[][];
  };
  const relief = (raw['relief'] ?? {}) as Record<string, unknown>;
  const grids = relief['grids'] === undefined ? [] : list(relief['grids']);
  need(grids?.every(grid => typeof grid['image'] === 'string' && /^data:image\/(png|webp);base64,/.test(grid['image'])
    && numbers(grid['box'], 4) && finite(grid['cell']) && grid['cell'] > 0), 'relief');
  const peaks = relief['peaks'] ?? [];
  need(Array.isArray(peaks) && peaks.every(peak => numbers(peak, 3)), 'relief');
  const plans = items('plans', plan => typeof plan['place'] === 'string' && finite(plan['x']) && finite(plan['y'])
    && finite(plan['perKm']) && plan['perKm'] > 0 && finite(plan['scale']) && plan['scale'] > 0
    && !!list(plan['layers'])?.every(layer => Array.isArray(layer['shapes']) && layer['shapes'].every(shape => numbers(shape) && shape.length >= 5))
    && !!list(plan['labels'] ?? []) && !!list(plan['marks'] ?? []) && Array.isArray(plan['hills'] ?? []));

  return {
    format: 'ensemble-ink-map', version: 1,
    name: typeof raw['name'] === 'string' ? raw['name'] : 'Drawn map',
    kmPerUnit: raw['kmPerUnit'] as number, origin: raw['origin'] as InkPoint, frame: frame as InkBox,
    views: items('views', view => named(view) && finite(view['width']) && finite(view['height'])) as unknown as InkView[],
    coast: coast as unknown as InkCoastLevel[],
    borders: lines('borders'), minorBorders: lines('minorBorders'),
    relief: { grids: grids as unknown as InkGrid[], peaks: peaks as [number, number, number][] },
    labels: items('labels', label => named(label) && finite(label['size']) && numbers(label['zoom'], 4)) as unknown as InkLabel[],
    places: items('places', place => named(place) && finite(place['zoom'])) as unknown as InkMapPlace[],
    roads: items('roads', road => line(road['points'])) as unknown as InkRoad[],
    railways: items('railways', road => line(road['points'])) as unknown as InkMapData['railways'],
    plans: plans.map(plan => ({ ...plan, labels: plan['labels'] ?? [], marks: plan['marks'] ?? [], hills: plan['hills'] ?? [] })) as unknown as InkPlan[],
    glyphs: (raw['glyphs'] ?? {}) as InkMapData['glyphs'],
  };
}

/** Smooth step from 0 at `a` to 1 at `b`. */
export function smooth(a: number, b: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Names match regardless of accents, case and spacing. */
export function inkKey(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s|]+/g, ' ').trim();
}

/** Something the drawing names, which a Location of the same name can take over. */
export interface InkPlaceRef {
  key: string;
  name: string;
  /** Canvas coordinates, ready for a pin. */
  x: number;
  y: number;
  /** Written as large lettering, without a mark: a country, a range, a district. */
  text: boolean;
  glyph?: string;
  place?: InkMapPlace;
  /** The plan this belongs to. */
  inside?: InkPlan;
  /** The plan that replaces its mark when the map is close enough. */
  plan?: InkPlan;
  label?: InkLabel;
}

/** A parsed drawn map plus the lookups that the page and the renderer share. */
export class InkMap {
  readonly places = new Map<string, InkPlaceRef>();

  constructor(readonly data: InkMapData) {
    const [ox, oy] = data.origin;
    const add = (ref: Omit<InkPlaceRef, 'key'>) => {
      const key = inkKey(ref.name);
      if (!this.places.has(key)) this.places.set(key, { ...ref, key, x: ref.x - ox, y: ref.y - oy });
    };
    for (const place of data.places) {
      add({ name: place.name, x: place.x, y: place.y, text: false, place, plan: data.plans.find(plan => inkKey(plan.place) === inkKey(place.name)) });
    }
    for (const label of data.labels) add({ name: label.name, x: label.x, y: label.y, text: true, label });
    for (const plan of data.plans) {
      const at = (x: number, y: number) => ({ x: plan.x + x / data.kmPerUnit, y: plan.y + y / data.kmPerUnit });
      for (const mark of plan.marks) add({ name: mark.name.replace(/\|/g, ' '), ...at(mark.x, mark.y), text: false, glyph: mark.glyph, inside: plan });
      for (const label of plan.labels) if (label.kind === 'district') add({ name: label.text.replace(/\|/g, ' '), ...at(label.x, label.y), text: true, inside: plan });
    }
  }

  /** The drawn place with one of these names (a Location's name, then its aliases). */
  find(names: readonly string[]): InkPlaceRef | undefined {
    for (const name of names) {
      const place = this.places.get(inkKey(name));
      if (place) return place;
    }
    return undefined;
  }

  /** How much of a plan shows at zoom `k`, from 0 to 1. */
  planAlpha(plan: InkPlan, k: number): number { return smooth(26, 70, k * plan.scale); }

  /** Zoom as seen on a full-size window, so small windows show as much of a country as large ones. */
  static relativeZoom(k: number, width: number, height: number): number { return k / Math.min(1, width / 1400, height / 815); }

  /** 0 when a place is not drawn at this zoom, 1 when it is solid. */
  visibility(place: InkPlaceRef, k: number, width: number, height: number): number {
    const inside = place.inside;
    if (inside) {
      const zoom = k * inside.scale;
      return place.text ? this.planAlpha(inside, k) * districtAlpha(zoom) : smooth(62, 100, zoom);
    }
    const zoom = InkMap.relativeZoom(k, width, height);
    if (place.label) return labelAlpha(place.label, zoom);
    return smooth(place.place!.zoom * 0.75, place.place!.zoom, zoom) * (place.plan ? 1 - this.planAlpha(place.plan, k) : 1);
  }
}

export const districtAlpha = (zoom: number): number => smooth(55, 90, zoom) * (1 - smooth(900, 1500, zoom));
export const labelAlpha = (label: InkLabel, zoom: number): number =>
  smooth(label.zoom[0], label.zoom[1], zoom) * (1 - smooth(label.zoom[2], label.zoom[3], zoom));
