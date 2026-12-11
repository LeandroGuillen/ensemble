import { ElementRef } from '@angular/core';
import { StoryTimeComponent } from './story-time.component';
import { TimelineContext } from '../../../core/services/timeline.service';
import { StoryChapter } from '../../../core/utils/timeline.utils';
import { DEFAULT_CALENDAR } from '../../../core/utils/world-date.utils';

function chapter(key: string, start: number, end = start, pov = 'a'): StoryChapter {
  return { key, bookId: 'book', code: key, title: key, line: 0, order: 0,
    whenText: '', date: null, invalid: false, range: { start, end },
    pov: [pov], place: null, placeLabel: null, people: [pov] };
}

function layout(chapters: StoryChapter[]): StoryTimeComponent {
  const component = Object.create(StoryTimeComponent.prototype) as StoryTimeComponent;
  Object.assign(component, {
    ctx: { calendar: DEFAULT_CALENDAR, charactersById: new Map() } satisfies Partial<TimelineContext>,
    chapters, issues: [], mode: 'story', laneBy: 'pov', zoom: 60,
  });
  spyOn<any>(component, 'schedulePath').and.stub();
  component.layout();
  return component;
}

describe('Story time overlapping chapters', () => {
  it('stacks same-day chapters and moves the next PoV lane below them', () => {
    const component = layout([chapter('1', 100), chapter('2', 100), chapter('3', 101), chapter('4', 100, 100, 'b')]);
    const [a, b, nextDay, otherPov] = component.blocks;
    expect(a.x).toBe(b.x);
    expect(b.y - a.y).toBe(50);
    expect(a.w).toBe(58);
    expect(b.w).toBe(58);
    expect(nextDay.y).toBe(a.y);
    expect(otherPov.y).toBeGreaterThan(b.y + 38);
    expect(component.lanes[0].height).toBe(100);
    expect(component.height).toBeGreaterThan(otherPov.y + 38);
  });

  it('keeps the full duration of overlapping ranges', () => {
    const component = layout([chapter('1', 100, 103), chapter('2', 102, 104)]);
    const [a, b] = component.blocks;
    expect(a.w).toBe(238);
    expect(b.w).toBe(178);
    expect(a.y).not.toBe(b.y);
  });
});

describe('Story time wheel zoom', () => {
  it('zooms out on scroll down and back in on scroll up', () => {
    const component = layout([chapter('1', 100)]);
    const initialWidth = component.blocks[0].w;
    const down = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    component.onWheel(down);
    expect(down.defaultPrevented).toBeTrue();
    expect(component.blocks[0].w).toBeLessThan(initialWidth);

    const up = new WheelEvent('wheel', { deltaY: -100, cancelable: true });
    component.onWheel(up);
    expect(up.defaultPrevented).toBeTrue();
    expect(component.zoom).toBe(59);
    component.onWheel(up);
    expect(component.zoom).toBe(60);
  });

  it('preserves horizontal scrolling and ordinary scrolling in reading order', () => {
    const component = layout([chapter('1', 100)]);
    const horizontal = new WheelEvent('wheel', { deltaX: 100, deltaY: 10, cancelable: true });
    component.onWheel(horizontal);
    expect(horizontal.defaultPrevented).toBeFalse();
    expect(component.zoom).toBe(60);

    component.setMode('reading');
    const down = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    component.onWheel(down);
    expect(down.defaultPrevented).toBeFalse();
    expect(component.zoom).toBe(60);
  });
});

describe('Story time drag panning', () => {
  function pointer(type: string, options: PointerEventInit = {}): PointerEvent {
    return new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', buttons: 1, ...options });
  }

  it('scrolls both axes while dragging and stops on release', () => {
    const component = layout([chapter('1', 100)]);
    const viewport = { scrollLeft: 10, scrollTop: 15, setPointerCapture: jasmine.createSpy() };
    component.canvasWrap = new ElementRef(viewport as unknown as HTMLElement);

    component.startPan(pointer('pointerdown', { clientX: 100, clientY: 100 }));
    component.movePan(pointer('pointermove', { clientX: 60, clientY: 70 }));
    expect(viewport.setPointerCapture).toHaveBeenCalledOnceWith(1);
    expect(viewport.scrollLeft).toBe(50);
    expect(viewport.scrollTop).toBe(45);

    component.endPan(pointer('pointerup', { buttons: 0 }));
    component.movePan(pointer('pointermove', { clientX: 40, clientY: 50 }));
    expect(component.panning).toBeFalse();
    expect(viewport.scrollLeft).toBe(50);
    expect(viewport.scrollTop).toBe(45);
  });

  it('leaves pointer capture alone for a click or small movement', () => {
    const component = layout([chapter('1', 100)]);
    const viewport = document.createElement('div');
    const capture = spyOn(viewport, 'setPointerCapture');
    component.canvasWrap = new ElementRef(viewport);

    component.startPan(pointer('pointerdown'));
    component.movePan(pointer('pointermove', { clientX: 1, clientY: 1 }));
    component.endPan(pointer('pointerup', { buttons: 0 }));

    expect(capture).not.toHaveBeenCalled();
    expect(component.panning).toBeFalse();
  });
});

describe('Story time book labels', () => {
  it('names books by their code, not their internal id (after a code change)', () => {
    const component = Object.create(StoryTimeComponent.prototype) as StoryTimeComponent;
    Object.assign(component, {
      ctx: { books: [{ id: 'n26', code: 'b2', name: 'Nueva Alascar', color: '#111' }, { id: 'x', name: 'Untitled', color: '#222' }] },
    });
    expect(component.bookCode('n26')).toBe('b2');
    expect(component.bookName('n26')).toBe('b2 — Nueva Alascar');
    expect(component.bookCode('x')).toBe('Untitled');
    expect(component.bookCode('gone')).toBe('gone');
  });
});
