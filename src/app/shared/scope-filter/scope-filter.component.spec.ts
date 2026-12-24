import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { ScopeFilterComponent } from './scope-filter.component';

describe('ScopeFilterComponent', () => {
  it('counts shared filters, excludes the Book filter in a book and clears the Characters collection', () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Ari', selectedBook: 'b' });
    const clear = jasmine.createSpy('clear').and.callFake(() => state.next(EMPTY_CHARACTER_FILTERS));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [{
      provide: CharacterFilterService,
      useValue: {
        filters$: () => state,
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [] }),
        presets$: of([]),
        clear,
      },
    }] });
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('(2)');
    fixture.componentRef.setInput('bookId', 'other');
    fixture.detectChanges();
    expect(host.textContent).toContain('(1)');
    host.querySelector<HTMLButtonElement>('button[aria-label="Clear character filters"]')!.click();
    fixture.detectChanges();
    expect(clear).toHaveBeenCalledWith('characters');
    expect(host.textContent).not.toContain('Clear');
  });

  it('applies a saved filter in the popover without replacing the current book scope', async () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, selectedBook: 'world-book' });
    const set = jasmine.createSpy('set').and.callFake((_, filters) => state.next(filters));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [{
      provide: CharacterFilterService,
      useValue: {
        filters$: () => state,
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [{ id: 'saved-book', name: 'Saved book' }] }),
        presets$: of([{ id: 'preset', name: 'Harbor crew', filters: {
          ...EMPTY_CHARACTER_FILTERS, searchTerm: 'crew', selectedBook: 'saved-book',
        } }]),
        set,
      },
    }] });
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.componentRef.setInput('bookId', 'current-book');
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const saved = overlay.querySelector<HTMLButtonElement>('.saved-apply')!;
    expect(saved.textContent?.trim()).toBe('Harbor crew');
    saved.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(set).toHaveBeenCalledWith('characters', jasmine.objectContaining({ searchTerm: 'crew', selectedBook: 'world-book' }));
    expect(overlay.querySelector<HTMLInputElement>('input.search-input')?.value).toBe('crew');
    expect(fixture.nativeElement.textContent).toContain('(1)');
  });
});
