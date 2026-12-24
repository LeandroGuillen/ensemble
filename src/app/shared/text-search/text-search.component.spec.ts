import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { ProjectService } from '../../core/services/project.service';
import { TextSearchService } from '../../core/services/text-search.service';
import { TextSearchIndex } from '../../core/utils/text-search.utils';
import { TextSearchComponent } from './text-search.component';

describe('TextSearchComponent', () => {
  it('opens on Ctrl+Shift+F with a project, searches/highlights safely, reports status, navigates, and reacts to index updates', async () => {
    let project: object | null = {};
    const index = new TextSearchIndex();
    index.replace([
      { id: 'c', type: 'Characters', title: 'Mara', text: 'José <script>alert(1)</script>', route: ['/character', 'c'], book: 'Winter', queryParams: { book: 'b' } },
      { id: 'l', type: 'Locations', title: 'Harbor', text: 'José arrived here.', route: ['/location', 'l'] },
    ]);
    const changed$ = new Subject<void>();
    const navigate = jasmine.createSpy('navigate').and.resolveTo(true);
    await TestBed.configureTestingModule({ imports: [TextSearchComponent], providers: [
      { provide: TextSearchService, useValue: { index, changed$, loading$: new BehaviorSubject(false), error$: new BehaviorSubject(''), rebuild: async () => {} } },
      { provide: ProjectService, useValue: { getCurrentProject: () => project } },
      { provide: Router, useValue: { navigate } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(TextSearchComponent);
    const cmp = fixture.componentInstance;
    const el: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();

    const shortcut = new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, cancelable: true });
    document.dispatchEvent(shortcut);
    expect(shortcut.defaultPrevented).toBeTrue();
    expect(cmp.isOpen).toBeTrue();

    for (const [query, status] of [['alert', '1 result'], ['missing', 'No matches.'], ['jose', '2 results']]) {
      cmp.query = query;
      cmp.search();
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      expect(el.querySelector('[role="status"]')?.textContent?.trim()).toBe(status);
    }
    await fixture.whenStable();
    expect([...el.querySelectorAll('h4')].map(h => h.textContent)).toEqual(['Characters', 'Locations']);
    expect(el.querySelector('mark')?.textContent).toBe('José');
    expect(el.querySelector('script')).toBeNull();
    expect(el.textContent).toContain('<script>');

    await cmp.select(cmp.groups[0].results[0]);
    expect(navigate).toHaveBeenCalledWith(['/character', 'c'], { queryParams: { book: 'b' } });
    expect(cmp.isOpen).toBeFalse();

    index.replace([]);
    changed$.next();
    expect(cmp.count).toBe(0);

    project = null;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, shiftKey: true }));
    expect(cmp.isOpen).toBeFalse();
  });
});
