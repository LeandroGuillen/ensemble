import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterService } from '../../core/services/character.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { SkinService } from '../../core/services/skin.service';
import { ThemeService } from '../../core/services/theme.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { ScopeFilterMatchesService } from '../scope-filter/scope-filter-matches.service';
import { SagaMapComponent } from './saga-map.component';

describe('SagaMapComponent', () => {
  it('fits the map beside the panel and uses the same selection and chapter navigation as the page', async () => {
    const first = { id: 'arden', name: 'Arden', category: 'crew' };
    const second = { id: 'varo', name: 'Varo', category: 'crew' };
    const book = { id: 'bay', name: 'The Bay', code: 'B', color: 'rgb(200, 30, 60)' };
    const category = { id: 'crew', name: 'Crew', color: '' };
    const matches = new BehaviorSubject<ReadonlySet<string> | null>(null);
    const chapter = (line: number, title: string) => ({
      bookId: book.id, title, line, code: String(line),
      mentions: [{ id: first.id, kind: 'character', source: 'pov', line, count: 1 }],
    });
    TestBed.configureTestingModule({
      imports: [SagaMapComponent],
      providers: [
        provideRouter([]),
        { provide: ProjectService, useValue: {
          currentProject$: of({ path: '/fake/saga', metadata: { categories: [category], books: [book] } }),
          getCurrentProject: () => ({ metadata: { categories: [category] } }),
        } },
        { provide: ThemeService, useValue: { currentTheme$: of(null) } },
        { provide: SkinService, useValue: { currentSkin$: of(null) } },
        { provide: ScopeFilterMatchesService, useValue: { people$: matches } },
        { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'book', bookId: book.id }) } },
        { provide: CharacterFilterService, useValue: { filters$: () => of(EMPTY_CHARACTER_FILTERS) } },
        { provide: CharacterService, useValue: {
          getCharacters: () => of([first, second]), getCharacterById: () => first, loadThumbnailForCharacter: () => Promise.resolve(null),
        } },
        { provide: HouseService, useValue: { houses$: of([]) } },
        { provide: LocationService, useValue: { getLocations: () => of([]) } },
        { provide: ChapterMentionsService, useValue: {
          mentions$: of(new Map([[book.id, [chapter(2, 'Arrive'), chapter(8, 'Depart')]]])),
        } },
      ],
    });
    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(SagaMapComponent);
    const host = fixture.nativeElement as HTMLElement;
    Object.assign(host.style, { width: '340px', height: '440px' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const picture = host.querySelector<HTMLElement>('.saga-picture')!;
    expect(document.activeElement).toBe(picture);
    expect(host.querySelector('.book-header.current')?.getAttribute('aria-label')).toBe('Open The Bay');
    expect(host.querySelector('.row-name')?.textContent).toContain('Arden');
    expect(host.querySelector('.saga-summary a')?.getAttribute('href')).toBe('/characters');

    // Marks take their book's color, not the accent.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = host.querySelector('canvas')!;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let inBookColor = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 200 && pixels[i + 1] === 30 && pixels[i + 2] === 60 && pixels[i + 3] === 255) inBookColor++;
    }
    expect(inBookColor).toBeGreaterThan(50);

    const press = (key: string) => picture.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('ArrowRight');
    fixture.detectChanges();
    expect(host.querySelector('[aria-live]')?.textContent).toContain('Arden, The Bay, Depart');
    press(' ');
    expect(TestBed.inject(RecordSelectionService).selected).toEqual({ kind: 'character', id: first.id });
    expect(router.navigate).not.toHaveBeenCalled();
    press('Enter');
    expect(router.navigate).toHaveBeenCalledWith(['/book', book.id], { queryParams: { line: 8 } });

    matches.next(new Set([second.id]));
    fixture.detectChanges();
    expect(host.querySelector('.row-name')).toBeNull();
    expect(host.querySelector('.empty')?.textContent).toContain('No chapter names the people matching this filter.');
  });
});
