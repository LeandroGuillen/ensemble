import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CharacterService } from '../../../core/services/character.service';
import { TimelineContext, TimelineService } from '../../../core/services/timeline.service';
import { DEFAULT_CALENDAR, dayToYear } from '../../../core/utils/world-date.utils';
import { LifelinesViewComponent } from './lifelines-view.component';

describe('LifelinesViewComponent', () => {
  let component: LifelinesViewComponent;
  const at = (day: number) => 2010 + dayToYear(day, DEFAULT_CALENDAR);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: TimelineService, useValue: {} }, { provide: CharacterService, useValue: {} }] });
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
});
