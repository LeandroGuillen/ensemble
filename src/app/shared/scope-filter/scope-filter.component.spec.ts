import { OverlayContainer } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterCollection, CharacterFilterService } from '../../core/services/character-filter.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { ScopeFilterComponent } from './scope-filter.component';

@Component({ template: '' })
class BlankPageComponent {}

describe('ScopeFilterComponent', () => {
  it('reserves the trigger width and clears the Characters collection from inside the popover', async () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Ari', selectedBook: 'b' });
    const clear = jasmine.createSpy('clear').and.callFake(() => state.next(EMPTY_CHARACTER_FILTERS));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [provideRouter([]), {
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
    const trigger = host.querySelector('button')!;
    const initialWidth = trigger.getBoundingClientRect().width;
    expect(host.textContent).toContain('(2)');
    fixture.componentRef.setInput('bookId', 'other');
    fixture.detectChanges();
    expect(host.textContent).toContain('(1)');
    expect(host.querySelectorAll('button').length).toBe(1);
    trigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    overlay.querySelector<HTMLButtonElement>('.clear-search-filter')!.click();
    fixture.detectChanges();
    expect(clear).toHaveBeenCalledWith('characters');
    expect(host.textContent).not.toContain('(1)');
    expect(trigger.getBoundingClientRect().width).toBe(initialWidth);
  });

  it('applies a saved filter in the popover without replacing the current book scope', async () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, selectedBook: 'world-book' });
    const set = jasmine.createSpy('set').and.callFake((_, filters) => state.next(filters));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [provideRouter([]), {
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

  it('follows the People collection and writes to the same collection used by the list', async () => {
    const states = {
      characters: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'sailor' }),
      lore: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'harbor', selectedTags: ['port'] }),
      drawer: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'outline' }),
    };
    const patch = jasmine.createSpy('patch');
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [
      provideRouter([
        { path: 'characters', component: BlankPageComponent },
        { path: 'houses', component: BlankPageComponent },
      ]),
      { provide: CharacterFilterService, useValue: {
        filters$: (collection: CharacterCollection) => states[collection],
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [{ id: 'b', name: 'The Wake' }] }),
        presets$: of([]),
        patch,
      } },
    ] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/characters?lore=true');
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const search = overlay.querySelector<HTMLInputElement>('input.search-input')!;
    expect(search.value).toBe('harbor');
    expect(fixture.nativeElement.textContent).toContain('(2)');

    await router.navigateByUrl('/characters?drawer=true');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search.value).toBe('outline');
    expect(overlay.querySelector('.pov-filter-row')).toBeNull();
    search.value = 'new';
    search.dispatchEvent(new Event('input'));
    expect(patch).toHaveBeenCalledWith('drawer', { searchTerm: 'new' });
    expect(fixture.nativeElement.textContent).toContain('(1)');

    await router.navigateByUrl('/houses?drawer=true');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search.value).toBe('sailor');
    expect(overlay.querySelector('.pov-filter-row')).not.toBeNull();
  });
});
