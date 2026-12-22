import { ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CharacterService } from '../../../core/services/character.service';
import { TimelineContext, TimelineService } from '../../../core/services/timeline.service';
import { DEFAULT_CALENDAR, dayToYear } from '../../../core/utils/world-date.utils';
import { LifelinesViewComponent } from './lifelines-view.component';

describe('Lifelines chart', () => {
  let component: LifelinesViewComponent;
  const at = (day: number) => 2010 + dayToYear(day, DEFAULT_CALENDAR);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      { provide: TimelineService, useValue: {} },
      { provide: CharacterService, useValue: {} },
    ] });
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

  it('stacks books sharing a date and reuses rows for distant labels', () => {
    component.layout();
    const [first, second, third] = component.bookBands;
    expect(first.x).toBe(second.x);
    expect(first.y).not.toBe(second.y);
    expect(third.y).toBe(first.y);
    expect(component.axis).toBeGreaterThan(second.y + 7);
  });

  it('clips visible date bars and keeps labels inside the plot when zoomed', () => {
    component.range = [at(30.5), at(32.5)];
    component.layout();
    expect(component.bookBands.map(({ id }) => id)).toEqual(['first', 'second']);
    for (const band of component.bookBands) {
      expect(band.x).toBe(component.left);
      expect(band.labelX - band.label.length * 4).toBeGreaterThan(component.left);
      expect(band.w).toBeCloseTo((component.width - component.left - component.right) / 4, 5);
    }
  });

  it('shares a row when zoom separates adjacent one-day books', () => {
    component.books[1].from = at(31);
    component.books[1].to = at(32);
    component.layout();
    expect(component.bookBands[0].y).not.toBe(component.bookBands[1].y);

    component.range = [at(29), at(33)];
    component.layout();
    expect(component.bookBands[0].y).toBe(component.bookBands[1].y);
  });

  it('spaces month labels by their width while keeping year labels and monthly grid lines', () => {
    component.range = [2010, 2013];
    component.width = 520;
    component.layout();

    const labels = component.tickLabels;
    expect(component.ticks.length).toBe(37);
    expect(labels.map(({ label }) => label)).toEqual(jasmine.arrayContaining(['2010', '2011', '2012', '2013']));
    expect(labels.length).toBeGreaterThan(4);
    expect(labels.length).toBeLessThan(component.ticks.length);
    for (let i = 1; i < labels.length; i++) {
      const previous = labels[i - 1];
      const current = labels[i];
      const minimumGap = (previous.label.length + current.label.length) * 3.5 + 10;
      expect(current.x - previous.x).toBeGreaterThanOrEqual(minimumGap - 1e-6);
    }

    component.width = 1600;
    component.layout();
    expect(component.tickLabels.length).toBeGreaterThan(labels.length);
  });

  it('zooms around the pin down to a two-day window and back to all history', () => {
    component.pin = at(30);
    for (let i = 0; i < 20 && component.canZoomIn; i++) component.zoom('in');
    expect(component.canZoomIn).toBeFalse();
    expect(component.range[0]).toBeCloseTo(at(29), 8);
    expect(component.range[1]).toBeCloseTo(at(31), 8);
    expect(component.yearLabel(component.pin)).toBe('31 Jan 2010');
    expect(component.ticks.map(({ label }) => label)).toContain('1 Feb 2010');

    for (let i = 0; i < 20 && component.canZoomOut; i++) component.zoom('out');
    expect(component.range).toEqual(component.full);
    expect(component.canZoomOut).toBeFalse();
  });

  it('zooms around the pointer when scrolling over the overview', () => {
    const overview = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    spyOn(overview, 'getBoundingClientRect').and.returnValue(new DOMRect(100, 0, 400, 56));
    component.overview = new ElementRef(overview);
    component.pin = 2005;

    const up = new WheelEvent('wheel', { clientX: 400, deltaY: -100, cancelable: true });
    component.onOverviewWheel(up);
    expect(component.range).toEqual([2010, 2020]);
    expect(component.pin).toBe(2005);
    expect(up.defaultPrevented).toBeTrue();

    const horizontal = new WheelEvent('wheel', { clientX: 400, deltaX: 100, deltaY: 1, cancelable: true });
    component.onOverviewWheel(horizontal);
    expect(component.range).toEqual([2010, 2020]);
    expect(horizontal.defaultPrevented).toBeFalse();

    component.onOverviewWheel(new WheelEvent('wheel', { clientX: 400, deltaY: 100, cancelable: true }));
    expect(component.range).toEqual(component.full);
  });
});
