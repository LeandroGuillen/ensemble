import { ElementRef, SimpleChange } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CharacterService } from '../../../core/services/character.service';
import { TimelineContext, TimelineService } from '../../../core/services/timeline.service';
import { TimelineViewService, TimelineViewState } from '../../../core/services/timeline-view.service';
import { DEFAULT_CALENDAR, dayToYear } from '../../../core/utils/world-date.utils';
import { LifelinesViewComponent } from './lifelines-view.component';

describe('LifelinesViewComponent', () => {
  let component: LifelinesViewComponent;
  let saved: { state: TimelineViewState; update: (changes: Partial<TimelineViewState>) => void };
  const at = (day: number) => 2010 + dayToYear(day, DEFAULT_CALENDAR);

  beforeEach(() => {
    saved = {
      state: { lifelines: true, colorBy: 'place', groupBy: 'house', window: null },
      update(changes) { this.state = { ...this.state, ...changes }; },
    };
    TestBed.configureTestingModule({ providers: [{ provide: TimelineService, useValue: {} }, { provide: TimelineViewService, useValue: saved }, { provide: CharacterService, useValue: { loadThumbnailsForCharacters: async () => undefined, getCachedThumbnail: () => null } }] });
    component = TestBed.runInInjectionContext(() => new LifelinesViewComponent());
    component.calendar = DEFAULT_CALENDAR;
    component.ctx = { calendar: DEFAULT_CALENDAR, houses: [] } as unknown as TimelineContext;
    component.full = [2000, 2020];
    component.range = [...component.full];
    component.books = [
      { id: 'first', name: 'First book', label: 'b1', color: 'orange', from: at(30), to: at(31) },
      { id: 'second', name: 'Second book', label: 'b2', color: 'blue', from: at(30), to: at(31) },
      { id: 'third', name: 'Third book', label: 'b3', color: 'green', from: 2016, to: 2017 },
    ];
  });

  it('stacks, clips, and reuses book band rows and spaces tick labels by viewport width', () => {
    component.layout();
    const [first, second, third] = component.bookBands;
    expect(first.x).toBe(second.x);
    expect(first.y).not.toBe(second.y);
    expect(third.y).toBe(first.y);

    component.range = [at(30.5), at(32.5)];
    component.layout();
    expect(component.bookBands.map(b => b.id)).toEqual(['first', 'second']);
    expect(component.bookBands[0].x).toBe(component.left);

    component.books[1].from = at(31);
    component.books[1].to = at(32);
    component.range = [at(29), at(33)];
    component.layout();
    expect(component.bookBands[0].y).toBe(component.bookBands[1].y);

    component.range = [2010, 2013];
    component.width = 520;
    component.layout();
    const narrowCount = component.tickLabels.length;
    expect(component.ticks.length).toBe(37);
    expect(component.tickLabels.map(t => t.label)).toEqual(jasmine.arrayContaining(['2010', '2011', '2012', '2013']));
    component.width = 1600;
    component.layout();
    expect(component.tickLabels.length).toBeGreaterThan(narrowCount);
  });

  it('zooms around the pin down to two days and zooms around the pointer on overview wheel', () => {
    component.pin = at(30);
    for (let i = 0; i < 20 && component.canZoomIn; i++) component.zoom('in');
    expect(component.canZoomIn).toBeFalse();
    expect(component.range[0]).toBeCloseTo(at(29), 8);
    expect(component.range[1]).toBeCloseTo(at(31), 8);
    expect(component.yearLabel(component.pin)).toBe('31 Jan 2010');
    for (let i = 0; i < 20 && component.canZoomOut; i++) component.zoom('out');
    expect(component.range).toEqual(component.full);

    const overview = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    spyOn(overview, 'getBoundingClientRect').and.returnValue(new DOMRect(100, 0, 400, 56));
    component.overview = new ElementRef(overview);
    component.pin = 2005;
    const up = new WheelEvent('wheel', { clientX: 400, deltaY: -100, cancelable: true });
    component.onOverviewWheel(up);
    expect(up.defaultPrevented).toBeTrue();
    expect(component.range).toEqual([2010, 2020]);
    const horiz = new WheelEvent('wheel', { clientX: 400, deltaX: 100, deltaY: 1, cancelable: true });
    component.onOverviewWheel(horiz);
    expect(horiz.defaultPrevented).toBeFalse();
    component.onOverviewWheel(new WheelEvent('wheel', { clientX: 400, deltaY: 100, cancelable: true }));
    expect(component.range).toEqual(component.full);
  });

  it('limits the lines to the open book, moves the pin into it, and reopens as it was left', async () => {
    const person = (id: string, born: string, books: string[]) => ({ id, name: id, born, books });
    const characters = [person('ana', '1980', ['first']), person('ben', '1990', ['second']), person('cleo', '', ['first'])];
    const chapter = (text: string) => ({ chapters: [{ when: { text } }] });
    const entry = (line: number, who: string, year: number) =>
      ({ line, kind: 'event', title: who, date: { start: { year }, end: null }, where: [], with: [who], books: [], body: '', eraIndex: -1 });
    component.ctx = {
      calendar: DEFAULT_CALENDAR, houses: [], characters, charactersById: new Map(characters.map(c => [c.id, c])),
      books: [{ id: 'first', name: 'First book', color: 'orange' }, { id: 'second', name: 'Second book', color: 'blue' }],
      plans: new Map([['first', chapter('2010')], ['second', chapter('2015')]]),
      chronicle: { parsed: { entries: [entry(1, 'ana', 2001), entry(2, 'ben', 2002)], eras: [] } },
      locationsById: new Map(), resolve: (id: string) => ({ state: 'resolved', route: 'character', id }),
    } as unknown as TimelineContext;
    const openBook = (bookId: string | null) => {
      component.bookId = bookId;
      component.ngOnChanges({ bookId: new SimpleChange(null, bookId, false) });
    };

    openBook(null);
    expect(component.lines.map(line => line.id)).toEqual(['ana', 'ben']);
    const { full } = component;
    openBook('second');
    expect(component.lines.map(line => line.id)).toEqual(['ben']);
    expect(component.undated).toEqual([]);
    expect(component.events.map(event => event.title)).toEqual(['ben']);
    expect(Math.floor(component.pin!)).toBe(2015);
    expect(component.full).toEqual(full);
    openBook('first');
    expect(component.undated.map(c => c.id)).toEqual(['cleo']);
    expect(Math.floor(component.pin!)).toBe(2010);

    // Leaving and coming back keeps the range, pin, color and group; another book still gets the pin.
    Object.assign(TestBed.inject(TimelineService), { ensureLoaded: async () => undefined, context$: of(component.ctx) });
    const reopen = async (bookId: string | null) => {
      component = TestBed.runInInjectionContext(() => new LifelinesViewComponent());
      component.bookId = bookId;
      component.ngOnInit();
      await Promise.resolve();
      await Promise.resolve();
    };
    component.setColorBy('house');
    component.setGroupBy('age');
    component.range = [1995, 2005];
    component.pin = 2001;
    component.preset = null;
    component.layout();
    await reopen('first');
    expect(component.pin as number | null).toBe(2001);
    expect([component.colorBy, component.groupBy, component.preset]).toEqual(['house', 'age', null]);
    expect(component.range[0]).toBeCloseTo(1995, 8);
    expect(component.range[1]).toBeCloseTo(2005, 8);
    component.applyPreset('all');
    await reopen(null);
    expect(component.preset as string | null).toBe('all');
    expect(component.pin as number | null).toBe(2001);
    await reopen('second');
    expect(Math.floor(component.pin!)).toBe(2015);
  });

  it('marks every book on the overview without overlapping buttons, and zooms to one', () => {
    component.layout();
    const chips = component.overviewBooks;
    expect(chips.map(c => c.book.id)).toEqual(['first', 'second', 'third']);
    expect(chips[0].x).toBe(chips[1].x);
    for (let i = 1; i < chips.length; i++) expect(chips[i].chipX).toBeGreaterThanOrEqual(chips[i - 1].chipX + chips[i - 1].chipW);

    component.zoomToBook(component.books[2]);
    expect(component.range[0]).toBeCloseTo(2015.92, 6);
    expect(component.range[1]).toBeCloseTo(2017.08, 6);
    expect(component.pin).toBe(2016.5);

    component.books = Array.from({ length: 60 }, (_, i) => ({ id: `b${i}`, name: `Book ${i}`, label: `book${i}`, color: 'red', from: 2019, to: 2020 }));
    component.layout();
    const crowded = component.overviewBooks;
    expect(crowded[0].chipX).toBeGreaterThanOrEqual(0);
    expect(crowded[59].chipX + crowded[59].chipW).toBeLessThanOrEqual(component.overviewWidth + 0.01);
  });
});
