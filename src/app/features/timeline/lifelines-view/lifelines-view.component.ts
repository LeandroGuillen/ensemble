import { Input, AfterViewInit, Component, DestroyRef, ElementRef, NgZone, OnChanges, OnInit, SimpleChanges, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Character } from '../../../core/interfaces/character.interface';
import { CharacterService } from '../../../core/services/character.service';
import { TimelineContext, TimelineService } from '../../../core/services/timeline.service';
import { LifelinesColorBy, LifelinesGroupBy, LifelinesPreset, TimelineViewService } from '../../../core/services/timeline-view.service';
import { povColor } from '../../../core/utils/book-plan.utils';
import { eraStarts } from '../../../core/utils/chronicle-file.utils';
import { Lifeline, TimelineItem, bookSpans, buildLifelines, chronicleItem } from '../../../core/utils/timeline.utils';
import {
  WorldCalendar,
  dateFromDay,
  dayNumber,
  dayToYear,
  daysInYear,
  formatWorldDate,
  formatYear,
  shortMonthName,
} from '../../../core/utils/world-date.utils';
import { PovChipComponent } from '../../book-plan/pov-chip.component';
import { TimelinePortraits } from '../timeline-shared';
import { getBookLabel, getBookSpineLabel } from '../../../core/utils/book-display.utils';

interface LaneSegment { x1: number; x2: number; color: string; lost: boolean; title: string }
interface LaneReign { x: number; w: number; title: string }
interface Lane {
  id: string;
  name: string;
  y: number;
  cy: number;
  segments: LaneSegment[];
  reigns: LaneReign[];
  bornX: number | null;
  bornColor: string;
  diedX: number | null;
  openEndX: number | null;
  /** Died before the visible range. */
  diedBefore: string | null;
  dim: boolean;
}
interface GroupRow { y: number; label: string; color: string }
interface EventMark { index: number; x: number; ys: number[]; minY: number; maxY: number; title: string; dim: boolean }
interface Tick { x: number; label: string; major: boolean }
interface Band { x: number; w: number; label: string; color?: string; showLabel: boolean }
interface BookBand { id: string; name: string; label: string; color: string; x: number; w: number; labelX: number; y: number }
interface LifelineBook { id: string; name: string; label: string; color: string; from: number; to: number }
/** A book on the overview: its span (`x`, `w`) and its button (`chipX`, `chipW`), moved aside where buttons would overlap. */
interface OverviewBook { book: LifelineBook; x: number; w: number; chipX: number; chipW: number; label: string }
interface Pill { y: number; x: number; w: number; text: string; muted: boolean }

const LEFT = 180;
const PLACE_PALETTE = ['#e6b957', '#48a9a6', '#bd819c', '#6fa3e0', '#93c47d', '#d98b4a', '#a58bd0', '#c9b27a', '#5fb3c9', '#e07a7a'];
const RIGHT = 20;
const AXIS = 60;
const BOOK_ROW = 20;
const LANE = 34;
const GROUP = 26;
/** Room above the overview for the lines joining book buttons to their dates. */
const OVERVIEW_BOOKS = 8;
const CHIP_GAP = 3;

/**
 * Lifelines: one line per character from birth to death, grouped by House, coloured by
 * residence or House, with House reigns, chronicle events joining the people involved, and
 * book bands. Hover reads everyone's age; a pinned year lists who is alive and where.
 * With `bookId`, only that book's characters and the events they take part in.
 */
@Component({
  selector: 'app-lifelines-view',
  imports: [RouterLink, PovChipComponent],
  templateUrl: './lifelines-view.component.html',
  styleUrl: './lifelines-view.component.scss',
})
export class LifelinesViewComponent implements OnInit, OnChanges, AfterViewInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly timeline = inject(TimelineService);
  private readonly characterService = inject(CharacterService);
  private readonly zone = inject(NgZone);
  private readonly saved = inject(TimelineViewService);

  @ViewChild('chartHost') chartHost?: ElementRef<HTMLElement>;
  @ViewChild('overview') overview?: ElementRef<SVGSVGElement>;

  ctx: TimelineContext | null = null;
  calendar: WorldCalendar | null = null;
  lines: Lifeline[] = [];
  undated: Character[] = [];
  events: TimelineItem[] = [];
  books: LifelineBook[] = [];
  eras: { title: string; from: number; to: number }[] = [];
  now = 0;
  full: [number, number] = [0, 1];
  range: [number, number] = [0, 1];

  colorBy: LifelinesColorBy = this.saved.state.colorBy;
  groupBy: LifelinesGroupBy = this.saved.state.groupBy;
  preset: LifelinesPreset | null = 'living';
  pin: number | null = null;
  hover: number | null = null;
  focusId: string | null = null;
  eventIndex: number | null = null;

  width = 900;
  height = 300;
  readonly left = LEFT;
  readonly right = RIGHT;
  axis = AXIS;
  get headerHeight(): number { return this.axis + 1; }
  lanes: Lane[] = [];
  groupRows: GroupRow[] = [];
  marks: EventMark[] = [];
  ticks: Tick[] = [];
  tickLabels: { x: number; label: string }[] = [];
  eraBands: Band[] = [];
  bookBands: BookBand[] = [];
  undatedY = 0;
  cursor: { x: number; label: string; labelX: number; labelWidth: number; pinned: boolean; pills: Pill[] } | null = null;
  tooltip: { x: number; y: number; title: string; detail: string } | null = null;

  overviewWidth = 800;
  overviewLines: { x1: number; x2: number; y: number; color: string }[] = [];
  overviewEvents: number[] = [];
  overviewTicks: { x: number; label: string }[] = [];
  overviewBooks: OverviewBook[] = [];
  overviewTop = 0;
  windowX = 0;
  windowW = 0;

  private readonly portraits = new TimelinePortraits(this.characterService);
  private initialized = false;
  private drag: { mode: 'move' | 'left' | 'right'; startYear: number; range: [number, number] } | null = null;

  @Input() matchingPeople: ReadonlySet<string> | null = null;
  /** Show only this book's characters. */
  @Input() bookId: string | null = null;

  isEventDimmed(people: readonly string[]): boolean {
    return !!this.matchingPeople && !people.some(id => this.matchingPeople!.has(id));
  }

  ngOnInit(): void {
    void this.timeline.ensureLoaded().then(() => {
      if (this.destroyRef.destroyed) return;
      // The first range and pin come from the books' dates, so wait for the plans.
      this.timeline.context$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((ctx) => {
        this.ctx = ctx;
        this.calendar = ctx.calendar;
        this.prepare();
      });
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['bookId'] || !this.ctx) return;
    this.eventIndex = null;
    this.tooltip = null;
    this.prepare();
    const book = this.scopedBook;
    if (book) {
      this.pinBook(book);
      this.revealPin();
      this.layout();
    }
  }

  /** The open book, when its plan has dated chapters. */
  private get scopedBook(): LifelineBook | undefined {
    return this.books.find((book) => book.id === this.bookId);
  }

  get bookName(): string {
    const book = this.ctx?.books.find((b) => b.id === this.bookId);
    return book ? getBookLabel(book) : '';
  }

  ngAfterViewInit(): void {
    const host = this.chartHost?.nativeElement;
    if (!host) return;
    const observer = new ResizeObserver(() => this.zone.run(() => this.layout()));
    observer.observe(host);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  // ------------------------------------------------------------ data

  private prepare(): void {
    const ctx = this.ctx!;
    const cal = ctx.calendar;
    const inScope = (character: Character | undefined) => !this.bookId || !!character?.books?.includes(this.bookId);
    const events = (ctx.chronicle?.parsed.entries ?? [])
      .map((entry) => chronicleItem(entry, cal, ctx.resolve))
      .filter((item) => item.range && item.people.length);
    this.events = events.filter((item) => item.people.some((id) => inScope(ctx.charactersById.get(id))));
    const spans = bookSpans({ books: ctx.books, plans: ctx.plans, calendar: cal });
    this.books = ctx.books
      .filter((b) => spans.has(b.id))
      .map((b) => ({ id: b.id, name: b.name, label: getBookSpineLabel(b), color: b.color, from: dayToYear(spans.get(b.id)!.start, cal), to: dayToYear(spans.get(b.id)!.end + 1, cal) }));

    // The axis covers the whole world in a book too, so the overview stays put when the scope changes.
    const marks = [
      ...events.map((e) => dayToYear(e.range!.end + 1, cal)),
      ...this.books.map((b) => b.to),
    ];
    const provisional = buildLifelines(ctx.characters, ctx.houses, cal, 0);
    const borns = provisional.lines.map((l) => l.born!);
    const deaths = provisional.lines.map((l) => l.died ?? l.born!);
    const latest = Math.max(...marks, ...borns, ...deaths, ...provisional.lines.flatMap((l) => l.reigns.map((r) => r.from)));
    this.now = Number.isFinite(latest) ? Math.floor(latest) + 1 : 1;
    const built = buildLifelines(ctx.characters, ctx.houses, cal, this.now);
    this.assignPlaceColors(built.lines);
    this.lines = built.lines.filter((line) => inScope(ctx.charactersById.get(line.id)));
    this.undated = built.undated.filter(inScope);
    if (this.focusId && !this.lines.some((line) => line.id === this.focusId)) this.focusId = null;

    const earliest = Math.min(...borns, ...events.map((e) => dayToYear(e.range!.start, cal)), ...this.books.map((b) => b.from));
    this.full = Number.isFinite(earliest) ? [Math.floor(earliest) - 2, this.now + 1] : [this.now - 50, this.now + 1];

    const chronicle = ctx.chronicle?.parsed;
    this.eras = [];
    if (chronicle?.eras.length) {
      const starts = eraStarts(chronicle, cal).map((day) => (day === null ? null : dayToYear(day, cal)));
      chronicle.eras.forEach((era, index) => {
        const from = starts[index];
        if (from === null) return;
        const next = starts.slice(index + 1).find((s): s is number => s !== null);
        this.eras.push({ title: era.title, from, to: next ?? this.full[1] + 1000 });
      });
    }

    if (!this.initialized && this.lines.length) {
      this.initialized = true;
      if (!this.restoreWindow()) this.openWindow();
    } else if (this.preset) {
      this.applyPreset(this.preset, false);
    }
    this.layout();
    void this.portraits.load(ctx.characters.filter((c) => this.lines.some((l) => l.id === c.id))).then((changed) => {
      if (changed) this.layout();
    });
  }

  /** Range and pin of a first visit. */
  private openWindow(): void {
    this.applyPreset(this.books.length ? 'living' : 'all', false);
    const book = this.scopedBook ?? this.books[0];
    if (book) {
      this.pinBook(book);
      if (this.bookId) this.revealPin();
    } else {
      this.pin = this.lines[0].born! + 20;
    }
  }

  /** Range and pin as they were left. Opening another book moves the pin into it, as switching books here does. */
  private restoreWindow(): boolean {
    const saved = this.saved.state.window;
    if (!saved) return false;
    const [f0, f1] = this.full;
    if (saved.preset) {
      this.applyPreset(saved.preset, false);
    } else {
      const span = Math.min(f1 - f0, Math.max(this.minSpan, saved.range[1] - saved.range[0]));
      const start = Math.max(f0, Math.min(f1 - span, saved.range[0]));
      this.preset = null;
      this.range = [start, start + span];
    }
    this.pin = saved.pin === null ? null : Math.max(f0, Math.min(f1, saved.pin));
    const book = this.scopedBook;
    if (book && saved.bookId !== this.bookId) {
      this.pinBook(book);
      this.revealPin();
    }
    return true;
  }

  private remember(): void {
    const { colorBy, groupBy, preset, range, pin, bookId } = this;
    // Without anyone to show, the range is not set up yet: keep the saved one.
    this.saved.update({ colorBy, groupBy, ...(this.initialized ? { window: { preset, range, pin, bookId } } : {}) });
  }

  private pinBook(book: LifelineBook): void {
    if (this.pin === null || this.pin < book.from || this.pin > book.to) this.pin = (book.from + book.to) / 2;
  }

  /** Move the visible range, keeping its length, when the pin is outside it. */
  private revealPin(): void {
    const [from, to] = this.range;
    if (this.pin === null || (this.pin >= from && this.pin <= to)) return;
    const w = to - from;
    const a = Math.max(this.full[0], Math.min(this.full[1] - w, this.pin - w / 2));
    this.range = [a, a + w];
    this.preset = null;
  }

  /** The dates of one or more books with a little room at both sides. */
  private booksRange(books: LifelineBook[]): [number, number] {
    const from = Math.min(...books.map((b) => b.from));
    const to = Math.max(...books.map((b) => b.to));
    const pad = Math.max(7 / daysInYear(this.calendar!), (to - from) * 0.08);
    return [Math.max(this.full[0], from - pad), Math.min(this.full[1], to + pad)];
  }

  zoomToBook(book: LifelineBook): void {
    this.range = this.booksRange([book]);
    this.preset = null;
    this.hover = null;
    this.eventIndex = null;
    this.pinBook(book);
    this.layout();
  }

  presetRange(preset: LifelinesPreset): [number, number] {
    if (preset === 'all') return [...this.full];
    if (preset === 'books' && this.books.length) return this.booksRange(this.books);
    // Living memory: from the earliest birth among people alive at the end.
    const alive = this.lines.filter((l) => l.died === null || l.died >= this.now - 1);
    const from = alive.length ? Math.min(...alive.map((l) => l.born!)) : this.full[0];
    return [Math.max(this.full[0], Math.floor(from) - 3), this.full[1]];
  }

  applyPreset(preset: LifelinesPreset, relayout = true): void {
    this.preset = preset;
    this.range = this.presetRange(preset);
    if (relayout) this.layout();
  }

  private get minSpan(): number {
    return this.calendar ? 2 / daysInYear(this.calendar) : 1;
  }

  get canZoomIn(): boolean {
    return this.range[1] - this.range[0] > this.minSpan + 1e-9;
  }

  get canZoomOut(): boolean {
    return this.range[1] - this.range[0] < this.full[1] - this.full[0] - 1e-9;
  }

  zoom(direction: 'in' | 'out'): void {
    const [a, b] = this.range;
    const center = this.pin !== null && this.pin >= a && this.pin <= b ? this.pin : (a + b) / 2;
    this.zoomAt(center, direction === 'in' ? 0.5 : 2);
  }

  private zoomAt(center: number, factor: number): void {
    if (factor < 1 ? !this.canZoomIn : !this.canZoomOut) return;
    const [a, b] = this.range;
    const span = Math.min(this.full[1] - this.full[0], Math.max(this.minSpan, (b - a) * factor));
    const start = Math.max(this.full[0], Math.min(this.full[1] - span, center - span / 2));
    this.range = [start, start + span];
    this.preset = null;
    this.hover = null;
    this.layout();
  }

  setColorBy(value: LifelinesColorBy): void {
    this.colorBy = value;
    this.layout();
  }

  setGroupBy(value: LifelinesGroupBy): void {
    this.groupBy = value;
    this.layout();
  }

  // ------------------------------------------------------------ layout

  x(year: number): number {
    const [a, b] = this.range;
    return LEFT + ((year - a) / (b - a)) * (this.width - LEFT - RIGHT);
  }

  private yearAt(x: number): number {
    const [a, b] = this.range;
    return a + ((x - LEFT) / (this.width - LEFT - RIGHT)) * (b - a);
  }

  /** Places get distinct colors from a fixed palette, in name order, so neighbours never look alike. */
  private placeColors = new Map<string, string>();

  placeColor(id: string | null): string {
    return id ? this.placeColors.get(id) ?? povColor(id) : 'var(--color-text-muted)';
  }

  private assignPlaceColors(lines: Lifeline[]): void {
    const ctx = this.ctx!;
    const ids = [...new Set(lines.flatMap((l) => l.segments.map((s) => s.place)).filter((p): p is string => !!p))]
      .sort((a, b) => (ctx.locationsById.get(a)?.name ?? a).localeCompare(ctx.locationsById.get(b)?.name ?? b));
    this.placeColors = new Map(ids.map((id, i) => [id, PLACE_PALETTE[i % PLACE_PALETTE.length]]));
  }

  houseColor(id: string | undefined): string {
    return this.ctx?.houses.find((h) => h.id === id)?.colors[0] || '#8a93a6';
  }

  layout(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const host = this.chartHost?.nativeElement;
    if (host) this.width = Math.max(520, host.clientWidth);
    const [r0, r1] = this.range;
    const focus = this.focusSet();
    this.layoutBookBands();

    // Groups
    const groups: { label: string; color: string; ids: string[] }[] = [];
    if (this.groupBy === 'house') {
      const placed = new Set<string>();
      for (const house of ctx.houses) {
        const ids = this.lines.filter((l) => l.houses[0] === house.id && !placed.has(l.id)).map((l) => l.id);
        ids.forEach((id) => placed.add(id));
        if (ids.length) groups.push({ label: house.name, color: house.colors[0] || '#8a93a6', ids });
      }
      const rest = this.lines.filter((l) => !placed.has(l.id)).map((l) => l.id);
      if (rest.length) groups.push({ label: groups.length ? 'No House' : 'Everyone', color: 'var(--color-text-muted)', ids: rest });
    } else {
      groups.push({ label: 'Oldest first', color: 'var(--color-text-muted)', ids: this.lines.map((l) => l.id) });
    }

    let y = this.axis + 6;
    this.groupRows = [];
    this.lanes = [];
    const laneY = new Map<string, number>();
    for (const group of groups) {
      this.groupRows.push({ y, label: group.label, color: group.color });
      y += GROUP;
      for (const id of group.ids) {
        const line = this.lines.find((l) => l.id === id)!;
        const cy = y + LANE / 2;
        laneY.set(id, cy);
        this.lanes.push(this.lane(line, y, cy, focus));
        y += LANE;
      }
    }
    this.undatedY = y + 6;
    this.height = y + (this.undated.length ? 34 : 12);

    // Axis
    const span = r1 - r0;
    const step = span > 400 ? 50 : span > 150 ? 20 : span > 60 ? 10 : span > 25 ? 5 : span > 6 ? 1 : 0;
    this.ticks = [];
    if (this.showDays) {
      const yearDays = daysInYear(ctx.calendar);
      const maxLabels = Math.max(2, Math.floor((this.width - LEFT - RIGHT) / 96));
      const dayStep = Math.max(1, Math.ceil(span * yearDays / maxLabels));
      for (let day = Math.ceil(r0 * yearDays / dayStep - 1e-7) * dayStep; day <= r1 * yearDays + 1e-7; day += dayStep) {
        const date = dateFromDay(day, ctx.calendar);
        this.ticks.push({ x: this.x(day / yearDays), label: formatWorldDate(date, ctx.calendar), major: date.day === 1 });
      }
    } else if (step) {
      for (let t = Math.ceil(r0 / step) * step; t <= r1; t += step) this.ticks.push({ x: this.x(t), label: formatYear(t), major: true });
    } else {
      const months = ctx.calendar.months.length;
      for (let year = Math.floor(r0); year <= r1; year++) {
        for (let month = 1; month <= months; month++) {
          const at = dayToYear(dayNumber({ year, month }, ctx.calendar), ctx.calendar);
          this.ticks.push({ x: this.x(at), label: month === 1 ? formatYear(year) : shortMonthName(ctx.calendar, month), major: month === 1 });
        }
      }
    }
    this.ticks = this.ticks.filter((t) => t.x >= LEFT - 1 && t.x <= this.width - RIGHT + 1);
    this.layoutTickLabels();

    this.eraBands = this.eras
      .map((era) => {
        const a = Math.max(this.x(era.from), LEFT);
        const b = Math.min(this.x(era.to), this.width - RIGHT);
        return { x: a, w: b - a, label: era.title, showLabel: b - a > era.title.length * 7 + 14 };
      })
      .filter((band) => band.w > 0);
    // Events
    this.marks = [];
    this.events.forEach((event, index) => {
      const x = this.x(dayToYear((event.range!.start + event.range!.end + 1) / 2, ctx.calendar));
      if (x < LEFT || x > this.width - RIGHT) return;
      const ys = event.people.map((id) => laneY.get(id)).filter((v): v is number => v !== undefined);
      if (!ys.length) return;
      this.marks.push({ index, x, ys, minY: Math.min(...ys), maxY: Math.max(...ys), title: event.title, dim: !!focus && !event.people.includes(this.focusId!) });
    });

    this.updateCursor();
    this.layoutOverview();
    this.remember();
  }

  private layoutTickLabels(): void {
    const labels: { x: number; label: string; from: number; to: number }[] = [];
    // Reserve room for year boundaries before filling the gaps with months.
    const candidates = [...this.ticks.filter((tick) => tick.major), ...this.ticks.filter((tick) => !tick.major)];
    for (const tick of candidates) {
      const halfWidth = (Array.from(tick.label).length * 7 + 10) / 2;
      if (halfWidth * 2 > this.width) continue;
      const x = Math.max(halfWidth, Math.min(this.width - halfWidth, tick.x));
      const from = x - halfWidth;
      const to = x + halfWidth;
      if (labels.some((label) => from < label.to && to > label.from)) continue;
      labels.push({ x, label: tick.label, from, to });
    }
    this.tickLabels = labels.sort((a, b) => a.x - b.x);
  }

  private layoutBookBands(): void {
    const right = this.width - RIGHT;
    const maxChars = Math.floor((right - LEFT - 12) / 7);
    const bands = this.books
      .filter((book) => book.to > this.range[0] && book.from < this.range[1])
      .map((book) => {
        const x = Math.max(LEFT, this.x(book.from));
        const end = Math.min(right, this.x(book.to));
        const label = book.label.length > maxChars ? `${book.label.slice(0, maxChars - 1)}…` : book.label;
        const halfLabel = (label.length * 7 + 12) / 2;
        const labelX = Math.max(LEFT + halfLabel, Math.min(right - halfLabel, (x + end) / 2));
        return { ...book, x, w: end - x, label, labelX, start: Math.min(x, labelX - halfLabel), end: Math.max(end, labelX + halfLabel) };
      })
      .sort((a, b) => a.start - b.start);

    const rowEnds: number[] = [];
    this.bookBands = bands.map((band) => {
      const available = rowEnds.findIndex((end) => end <= band.start);
      const row = available === -1 ? rowEnds.length : available;
      rowEnds[row] = band.end;
      return { ...band, y: 29 + row * BOOK_ROW };
    });
    this.axis = AXIS + rowEnds.length * BOOK_ROW;
  }

  private lane(line: Lifeline, y: number, cy: number, focus: Set<string> | null): Lane {
    const ctx = this.ctx!;
    const [r0, r1] = this.range;
    const end = line.died ?? this.now;
    const clip = (v: number) => Math.min(Math.max(v, r0 - (r1 - r0)), r1 + (r1 - r0));
    const houseColor = this.houseColor(line.houses[0]);
    const segments = line.segments
      .filter((s) => s.to > r0 && s.from < r1)
      .map((s) => ({
        x1: this.x(clip(s.from)),
        x2: this.x(clip(s.to)),
        color: this.colorBy === 'place' ? this.placeColor(s.place) : houseColor,
        lost: !!s.note,
        title: `${line.name} · ${s.place ? ctx.locationsById.get(s.place)?.name ?? s.place : 'Unknown place'}${s.note ? ` (${s.note})` : ''} · ${formatYear(Math.floor(s.from))}–${s.to >= this.now ? 'now' : formatYear(Math.floor(s.to))}`,
      }));
    const reigns = line.reigns
      .filter((r) => (r.to ?? this.now) > r0 && r.from < r1)
      .map((r) => ({
        x: this.x(clip(r.from)),
        w: Math.max(2, this.x(clip(Math.min(r.to ?? end, end))) - this.x(clip(r.from))),
        title: `Head of ${ctx.houses.find((h) => h.id === r.houseId)?.name ?? r.houseId}${r.label ? ` · ${r.label}` : ''}`,
      }));
    const inRange = (v: number) => v >= r0 && v <= r1;
    return {
      id: line.id,
      name: line.name,
      y,
      cy,
      segments,
      reigns,
      bornX: inRange(line.born!) ? this.x(line.born!) : null,
      bornColor: segments[0]?.color ?? houseColor,
      diedX: line.died !== null && inRange(line.died) ? this.x(line.died) : null,
      openEndX: line.died === null && inRange(this.now) ? this.x(this.now) : null,
      diedBefore: line.died !== null && line.died < r0 ? `died ${formatYear(line.diedDate!.year)}` : line.born! > r1 ? `born ${formatYear(line.bornDate!.year)}` : null,
      dim: !!focus && !focus.has(line.id),
    };
  }

  private focusSet(): Set<string> | null {
    if (!this.focusId) return null;
    const set = new Set([this.focusId]);
    for (const event of this.events) if (event.people.includes(this.focusId)) event.people.forEach((p) => set.add(p));
    return set;
  }

  // ------------------------------------------------------------ cursor & interaction

  private updateCursor(): void {
    const at = this.hover ?? this.pin;
    if (at === null || at < this.range[0] || at > this.range[1] || !this.calendar) {
      this.cursor = null;
      return;
    }
    const x = this.x(at);
    const right = x + 44 < this.width;
    const pills: Pill[] = this.lanes.map((lane) => {
      const line = this.lines.find((l) => l.id === lane.id)!;
      let text: string;
      let muted = false;
      if (at < line.born!) {
        text = `−${Math.ceil(line.born! - at)}`;
        muted = true;
      } else if (line.died !== null && at > line.died) {
        text = '†';
        muted = true;
      } else {
        text = String(Math.floor(at - line.born! + 1e-9));
      }
      const w = text.length * 7 + 10;
      return { y: lane.cy, x: right ? x + 6 : x - 6 - w, w, text, muted };
    });
    const label = this.yearLabel(at);
    const labelWidth = label.length * 7 + 18;
    const labelX = Math.max(labelWidth / 2 + 4, Math.min(this.width - labelWidth / 2 - 4, x));
    this.cursor = { x, label, labelX, labelWidth, pinned: this.hover === null, pills };
  }

  yearLabel(at: number): string {
    const cal = this.calendar!;
    const date = this.dateAt(at);
    if (this.showDays) return formatWorldDate(date, cal);
    const { year, month } = date;
    if (this.range[1] - this.range[0] > 12) return formatYear(year);
    return `${shortMonthName(cal, month)} ${formatYear(year)}`;
  }

  private get showDays(): boolean {
    return this.range[1] - this.range[0] <= 0.25 + 1e-9;
  }

  private dateAt(at: number) {
    const cal = this.calendar!;
    return dateFromDay(Math.floor(at * daysInYear(cal) + 1e-7), cal);
  }

  private chartX(event: MouseEvent): number {
    const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    return ((event.clientX - rect.left) * this.width) / rect.width;
  }

  onMove(event: MouseEvent): void {
    const x = this.chartX(event);
    const target = (event.target as Element).closest?.('[data-event]');
    if (target) {
      const item = this.events[Number(target.getAttribute('data-event'))];
      this.tooltip = { x: event.clientX + 14, y: event.clientY + 14, title: item.title, detail: `${this.itemDate(item)} · ${this.peopleNames(item)}` };
    } else {
      this.tooltip = null;
    }
    this.hover = x < LEFT ? null : Math.max(this.range[0], Math.min(this.range[1], this.yearAt(x)));
    this.updateCursor();
  }

  onLeave(): void {
    this.hover = null;
    this.tooltip = null;
    this.updateCursor();
  }

  onClick(event: MouseEvent): void {
    const x = this.chartX(event);
    if (x < LEFT || x > this.width - RIGHT) return;
    const fine = this.range[1] - this.range[0] < 12;
    const cal = this.calendar!;
    const { year, month, day } = this.dateAt(this.yearAt(x));
    this.pin = dayToYear(dayNumber({ year, month: fine ? month : undefined, day: this.showDays ? day : undefined }, cal), cal);
    this.focusId = null;
    this.eventIndex = null;
    this.layout();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const cal = this.calendar!;
    const fine = this.range[1] - this.range[0] < 12;
    const step = (event.shiftKey ? 10 : 1) * (event.key === 'ArrowLeft' ? -1 : 1);
    const at = this.pinnedYear;
    let next = at + step;
    if (this.showDays) {
      next = at + dayToYear(step, cal);
    } else if (fine) {
      const { year, month } = this.dateAt(at);
      const months = cal.months.length;
      const index = month - 1 + step;
      const yearOffset = Math.floor(index / months);
      next = dayToYear(dayNumber({ year: year + yearOffset, month: index - yearOffset * months + 1 }, cal), cal);
    }
    this.pin = Math.max(this.full[0], Math.min(this.now, next));
    this.eventIndex = null;
    this.focusId = null;
    this.revealPin();
    this.layout();
  }

  toggleFocus(id: string): void {
    this.focusId = this.focusId === id ? null : id;
    this.eventIndex = null;
    this.layout();
  }

  selectEvent(index: number, event?: Event): void {
    event?.stopPropagation();
    const item = this.events[index];
    this.eventIndex = index;
    this.focusId = null;
    this.pin = dayToYear(item.range!.start, this.calendar!);
    this.revealPin();
    this.layout();
  }

  clearFocus(): void {
    this.focusId = null;
    this.layout();
  }

  // ------------------------------------------------------------ overview brush

  private layoutOverview(): void {
    const host = this.overview?.nativeElement;
    if (host) this.overviewWidth = Math.max(300, host.clientWidth);
    const [f0, f1] = this.full;
    const ox = (t: number) => ((t - f0) / (f1 - f0)) * this.overviewWidth;
    const rowH = Math.min(3.6, 40 / Math.max(1, this.lines.length));
    this.overviewLines = this.lines.map((line, i) => ({ x1: ox(line.born!), x2: ox(line.died ?? this.now), y: 5 + i * rowH, color: povColor(line.id) }));
    this.overviewEvents = this.events.map((e) => ox(dayToYear(e.range!.start, this.calendar!)));
    const span = f1 - f0;
    const step = span > 400 ? 100 : span > 150 ? 50 : span > 60 ? 20 : span > 20 ? 5 : 1;
    this.overviewTicks = [];
    for (let t = Math.ceil(f0 / step) * step; t <= f1; t += step) this.overviewTicks.push({ x: ox(t), label: formatYear(t) });
    this.layoutOverviewBooks(ox);
    const start = ox(this.range[0]);
    const end = ox(this.range[1]);
    this.windowW = Math.max(18, end - start);
    this.windowX = Math.max(0, Math.min(this.overviewWidth - this.windowW, (start + end - this.windowW) / 2));
  }

  /** One button per book above its dates. Books often share a few years, so buttons that would overlap sit side by side. */
  private layoutOverviewBooks(ox: (year: number) => number): void {
    this.overviewTop = this.books.length ? OVERVIEW_BOOKS : 0;
    const books = this.books
      .map((book) => {
        const label = book.label.length > 10 ? `${book.label.slice(0, 9)}…` : book.label;
        const x = ox(book.from);
        return { book, label, x, w: Math.max(3, ox(book.to) - x), chipX: 0, chipW: label.length * 7 + 12 };
      })
      .sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2));
    const total = books.reduce((sum, b) => sum + b.chipW + CHIP_GAP, 0);
    const scale = Math.min(1, this.overviewWidth / total);
    let end = 0;
    for (const b of books) {
      if (scale < 1) {
        b.chipW = Math.max(4, (b.chipW + CHIP_GAP) * scale - CHIP_GAP);
        b.label = '';
      }
      b.chipX = Math.max(end, b.x + (b.w - b.chipW) / 2);
      end = b.chipX + b.chipW + CHIP_GAP;
    }
    let limit = this.overviewWidth;
    for (const b of [...books].reverse()) {
      b.chipX = Math.max(0, Math.min(b.chipX, limit - b.chipW));
      limit = b.chipX - CHIP_GAP;
    }
    this.overviewBooks = books;
  }

  private overviewYear(event: MouseEvent): number {
    const rect = this.overview!.nativeElement.getBoundingClientRect();
    const px = ((event.clientX - rect.left) * this.overviewWidth) / rect.width;
    return this.full[0] + (px / this.overviewWidth) * (this.full[1] - this.full[0]);
  }

  onOverviewWheel(event: WheelEvent): void {
    const mode = event.deltaMode;
    const delta = event.deltaY;
    if (event.ctrlKey || event.shiftKey || !delta || Math.abs(event.deltaX) >= Math.abs(delta) || this.drag) return;
    event.preventDefault();
    const pixels = delta * (mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? 100 : 1);
    const factor = 2 ** Math.max(-1, Math.min(1, pixels / 100));
    this.zoomAt(this.overviewYear(event), factor);
  }

  onOverviewDown(event: PointerEvent, mode: 'move' | 'left' | 'right' | 'jump'): void {
    event.stopPropagation();
    const year = this.overviewYear(event);
    if (mode === 'jump') {
      const w = this.range[1] - this.range[0];
      const a = Math.max(this.full[0], Math.min(this.full[1] - w, year - w / 2));
      this.range = [a, a + w];
      this.preset = null;
      this.layout();
      mode = 'move';
    }
    this.drag = { mode, startYear: year, range: [...this.range] };
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  }

  onOverviewMove(event: PointerEvent): void {
    if (!this.drag) return;
    const delta = this.overviewYear(event) - this.drag.startYear;
    let [a, b] = this.drag.range;
    const minSpan = this.minSpan;
    if (this.drag.mode === 'move') {
      const w = b - a;
      a = Math.max(this.full[0], Math.min(this.full[1] - w, a + delta));
      b = a + w;
    } else if (this.drag.mode === 'left') {
      a = Math.max(this.full[0], Math.min(b - minSpan, a + delta));
    } else {
      b = Math.min(this.full[1], Math.max(a + minSpan, b + delta));
    }
    this.range = [a, b];
    this.preset = null;
    this.layout();
  }

  onOverviewUp(): void {
    this.drag = null;
  }

  bookYears(book: LifelineBook): string {
    const from = formatYear(Math.floor(book.from + 1e-9));
    const to = formatYear(Math.floor(book.to - 1e-6));
    return from === to ? from : `${from}–${to}`;
  }

  get rangeLabel(): string {
    return `${this.yearLabel(this.range[0])} – ${this.yearLabel(this.range[1])}`;
  }

  // ------------------------------------------------------------ side panel

  name(id: string): string {
    return this.ctx?.charactersById.get(id)?.name ?? id;
  }

  peopleNames(item: TimelineItem): string {
    return item.people.map((id) => this.name(id)).join(', ');
  }

  portrait(id: string): string | null {
    return this.portraits.get(id);
  }

  itemDate(item: TimelineItem): string {
    const cal = this.calendar!;
    const d = item.date!.start;
    return `${d.day !== undefined && d.month !== undefined ? `${d.day} ` : ''}${d.month !== undefined ? `${shortMonthName(cal, d.month)} ` : ''}${formatYear(d.year)}`;
  }

  get pinnedYear(): number {
    return this.pin ?? this.range[0];
  }

  get eraAtPin(): string {
    const at = this.pinnedYear;
    return this.eras.find((e) => at >= e.from && at < e.to)?.title ?? '';
  }

  get selectedEvent(): TimelineItem | null {
    return this.eventIndex !== null ? this.events[this.eventIndex] ?? null : null;
  }

  get snapshot() {
    const at = this.pinnedYear;
    const ctx = this.ctx!;
    const alive = this.lines
      .filter((l) => at >= l.born! && (l.died === null || at <= l.died))
      .map((l) => {
        const segment = l.segments.find((s) => at >= s.from && at < s.to) ?? l.segments[l.segments.length - 1];
        const reign = l.reigns.find((r) => at >= r.from && at < (r.to ?? Infinity));
        return {
          id: l.id,
          name: l.name,
          age: Math.floor(at - l.born! + 1e-9),
          place: segment?.place ? ctx.locationsById.get(segment.place)?.name ?? null : null,
          note: segment?.note ?? null,
          reign: reign ? ctx.houses.find((h) => h.id === reign.houseId)?.name ?? null : null,
        };
      });
    const year = Math.floor(at + 1e-9);
    const events = this.events
      .map((e, index) => ({ e, index }))
      .filter(({ e }) => Math.floor(dayToYear(e.range!.start, ctx.calendar)) === year);
    return {
      alive,
      unborn: this.lines.filter((l) => at < l.born!).sort((a, b) => a.born! - b.born!),
      events,
      books: this.books.filter((b) => year >= Math.floor(b.from) && year <= Math.floor(b.to - 1e-6)),
    };
  }

  get focused() {
    if (!this.focusId || !this.ctx) return null;
    const line = this.lines.find((l) => l.id === this.focusId);
    if (!line) return null;
    const ctx = this.ctx;
    const events = this.events.map((e, index) => ({ e, index })).filter(({ e }) => e.people.includes(line.id));
    const met = [...(this.focusSet() ?? [])].filter((id) => id !== line.id);
    const ageBook = this.scopedBook ?? this.books[this.books.length - 1];
    return {
      line,
      houses: line.houses.map((id) => ctx.houses.find((h) => h.id === id)?.name ?? id).join(', '),
      events: events.map(({ e, index }) => ({ index, title: e.title, date: this.itemDate(e), age: Math.floor(dayToYear(e.range!.start, ctx.calendar) - line.born! + 1e-9), book: e.books[0] ?? '' })),
      met: met.length,
      stays: line.segments.map((s) => ({ place: s.place ? ctx.locationsById.get(s.place)?.name ?? s.place : 'Unknown', color: this.placeColor(s.place), from: formatYear(Math.floor(s.from)), to: s.to >= this.now && line.died === null ? 'now' : s.to === line.died ? formatYear(line.diedDate!.year) : formatYear(Math.floor(s.to)), note: s.note })),
      reigns: line.reigns.map((r) => ({ house: ctx.houses.find((h) => h.id === r.houseId)?.name ?? r.houseId, label: r.label, from: formatYear(Math.floor(r.from)), to: r.to === null ? 'now' : formatYear(Math.floor(r.to)) })),
      ageNote: line.died !== null
        ? `lived ${Math.floor(line.died - line.born!)} years`
        : ageBook ? `age ${Math.floor(ageBook.from - line.born!)} in ${ageBook.name}` : `age ${Math.floor(this.now - line.born!)} at the latest date`,
    };
  }

  get legend(): { label: string; color: string }[] {
    const ctx = this.ctx;
    if (!ctx) return [];
    if (this.colorBy === 'house') return ctx.houses.filter((h) => this.lines.some((l) => l.houses[0] === h.id)).map((h) => ({ label: h.name, color: h.colors[0] || '#8a93a6' }));
    const places = new Set(this.lines.flatMap((l) => l.segments.map((s) => s.place)).filter((p): p is string => !!p));
    return [...places].map((id) => ({ label: ctx.locationsById.get(id)?.name ?? id, color: this.placeColor(id) }));
  }

  get undatedNames(): string {
    const names = this.undated.map((c) => c.name);
    return names.length > 8 ? `${names.slice(0, 8).join(', ')} and ${names.length - 8} more` : names.join(', ');
  }
}
