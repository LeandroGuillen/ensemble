import { TestBed } from '@angular/core/testing';
import { NavigationLayoutService } from './navigation-layout.service';

describe('NavigationLayoutService', () => {
  beforeEach(() => { localStorage.removeItem('navigationLayout'); TestBed.configureTestingModule({}); });
  afterEach(() => localStorage.removeItem('navigationLayout'));

  it('defaults to shelf and broadcasts a persisted live choice', () => {
    const service = TestBed.inject(NavigationLayoutService);
    const seen: string[] = [];
    service.layout$.subscribe(layout => seen.push(layout));
    service.setLayout('classic');
    expect(seen).toEqual(['shelf', 'classic']);
    expect(localStorage.getItem('navigationLayout')).toBe('classic');
  });

  it('restores the saved choice and ignores unknown values', () => {
    localStorage.setItem('navigationLayout', 'classic');
    expect(TestBed.inject(NavigationLayoutService).layout).toBe('classic');
    TestBed.resetTestingModule();
    localStorage.setItem('navigationLayout', 'invalid');
    expect(TestBed.inject(NavigationLayoutService).layout).toBe('shelf');
  });
});
