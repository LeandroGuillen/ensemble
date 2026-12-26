import { TestBed } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { NavigationLayoutService } from './navigation-layout.service';
import { ProjectService } from './project.service';
import { TimelineViewService, readTimelineViewState } from './timeline-view.service';

describe('TimelineViewService', () => {
  const clear = () => ['/p1', '/p2'].forEach(path => localStorage.removeItem(`ensemble:timeline-view:${path}`));
  beforeEach(clear);
  afterEach(clear);

  function setup() {
    const events = new Subject<unknown>();
    const project$ = new BehaviorSubject<unknown>({ path: '/p1' });
    const layout = { layout: 'shelf' };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: Router, useValue: { events, url: '/' } },
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: NavigationLayoutService, useValue: layout },
    ] });
    return { service: TestBed.inject(TimelineViewService), project$, layout, go: (url: string) => events.next(new NavigationEnd(1, url, url)) };
  }

  it('remembers the last timeline seen and the Lifelines setup per project and across sessions', () => {
    const { service, project$, layout, go } = setup();
    go('/timeline?view=lifelines');
    go('/characters');
    expect(service.state.lifelines).toBeTrue();
    go('/book/b1?view=timeline');
    expect(service.state.lifelines).toBeFalse();
    go('/timeline?book=b1&view=lifelines');
    layout.layout = 'classic';
    go('/book/b1?view=timeline');
    expect(service.state.lifelines).toBeTrue();

    const window = { preset: null, range: [300, 320] as [number, number], pin: 310, bookId: 'b1' };
    service.update({ colorBy: 'house', groupBy: 'age', window });
    project$.next({ path: '/p2' });
    expect(service.state).toEqual({ lifelines: false, colorBy: 'place', groupBy: 'house', window: null });
    expect(setup().service.state).toEqual({ lifelines: true, colorBy: 'house', groupBy: 'age', window });
  });

  it('falls back to defaults for malformed saved values', () => {
    for (const raw of [null, '', '{', '3', '{"window":{"range":[5,1]},"colorBy":"x"}', '{"window":{"range":[null,1]}}']) {
      expect(readTimelineViewState(raw)).withContext(String(raw)).toEqual({ lifelines: false, colorBy: 'place', groupBy: 'house', window: null });
    }
  });
});
