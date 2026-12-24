import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import type { Project } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { characterFilterTestProviders } from '../../core/services/character-filter.testing';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { CharacterFilterOptions, EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { SavedFiltersComponent } from './saved-filters.component';
import { autoFilterName, sameCharacterFilters, uniqueFilterName } from './saved-filters.utils';

describe('SavedFiltersComponent and helpers', () => {
  const options: CharacterFilterOptions = {
    categories: [{ id: 'lead', name: 'Lead', color: '#111' }, { id: 'side', name: 'Side', color: '#222' }],
    tags: [{ id: 'council', name: 'Council', color: '#333' }, { id: 'smuggler', name: 'Smuggler', color: '#444' }],
    casts: [{ id: 'crew', name: 'The crew', characterIds: [] }],
    houses: [{ id: 'dunmore', name: 'House Dunmore' } as CharacterFilterOptions['houses'][number]],
    books: [{ id: 'b', name: 'Tidebreak', color: '#555' }],
  };

  afterEach(() => { TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null; localStorage.clear(); });

  it('saves, renames, toggles, updates, deletes with Undo, enforces read-only, handles missing criteria, and formats names', async () => {
    localStorage.clear();
    const project: Project = {
      path: '/test/saved-filters',
      metadata: { projectName: 'Rook', version: '1', categories: options.categories, tags: options.tags, books: options.books, characterFilterPresets: [], settings: { defaultCategory: 'lead' } } as never,
    };
    const projects = new BehaviorSubject<Project | null>(project);
    TestBed.configureTestingModule({ imports: [SavedFiltersComponent], providers: [...characterFilterTestProviders(projects)] });
    const service = TestBed.inject(CharacterFilterService);
    const fixture = TestBed.createComponent(SavedFiltersComponent);
    const host: HTMLElement = fixture.nativeElement;
    fixture.componentRef.setInput('collection', 'characters');
    fixture.componentRef.setInput('options', options);
    const render = async () => { fixture.detectChanges(); await fixture.whenStable(); await new Promise(r => setTimeout(r)); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    const savedButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.saved-apply'));
    const menuItem = (t: string) => Array.from(TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll<HTMLButtonElement>('.saved-menu button')).find(b => b.textContent?.trim() === t)!;

    await render();
    expect(host.querySelector('.saved-row')).toBeNull();

    // Save + inline rename + toggle off/on
    service.patch('characters', { selectedTags: ['council'], selectedHouse: 'dunmore' });
    await render();
    host.querySelector<HTMLButtonElement>('.saved-save')!.click();
    await render();
    const input = host.querySelector<HTMLInputElement>('.saved-edit')!;
    expect(input.value).toBe('Council, House Dunmore');
    input.value = 'Harbor council'; input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await render();
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('true');
    savedButtons()[0].click();
    await render();
    expect(service.get('characters')).toEqual(EMPTY_CHARACTER_FILTERS);

    // Context menu update, Escape rename cancel, delete + Undo
    service.patch('characters', { selectedTags: ['smuggler'] });
    await render();
    savedButtons()[0].dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await render();
    menuItem('Update with the current filter').click();
    await render();
    expect(project.metadata.characterFilterPresets?.[0].filters.selectedTags).toEqual(['smuggler']);

    host.querySelector<HTMLButtonElement>('.saved-menu-trigger')!.click();
    await render();
    menuItem('Rename').click();
    await render();
    const edit = host.querySelector<HTMLInputElement>('.saved-edit')!;
    edit.value = 'Cancelled'; edit.dispatchEvent(new Event('input'));
    edit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await render();
    expect(project.metadata.characterFilterPresets?.[0].name).toBe('Harbor council');

    host.querySelector<HTMLButtonElement>('.saved-menu-trigger')!.click();
    await render();
    menuItem('Delete').click();
    await render();
    expect(project.metadata.characterFilterPresets).toEqual([]);
    host.querySelector<HTMLButtonElement>('.saved-undo')!.click();
    await render();
    expect(project.metadata.characterFilterPresets?.length).toBe(1);

    // Read-only disables save & menu while still applying presets; missing criteria notice
    service.patch('characters', { selectedTags: ['council'] });
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/test/saved-filters';
    await render();
    expect(host.querySelector<HTMLButtonElement>('.saved-save')?.disabled).toBeTrue();
    savedButtons()[0].click();
    await render();
    expect(service.get('characters').selectedTags).toEqual(['smuggler']);

    project.metadata.characterFilterPresets = [{ id: 'm', name: 'Old', filters: { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'gone' } }];
    projects.next(project);
    await render();
    savedButtons()[0].click();
    await render();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Book "gone"');

    // Pure utils
    const base = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['council', 'smuggler'] };
    expect(sameCharacterFilters(base, { ...base, selectedTags: ['smuggler', 'council'] })).toBeTrue();
    expect(sameCharacterFilters(base, { ...base, selectedBook: 'b' }, 'b')).toBeTrue();
    expect(sameCharacterFilters(base, { ...base, selectedBook: 'b' }, null)).toBeFalse();
    expect(autoFilterName({ ...EMPTY_CHARACTER_FILTERS, selectedPictureFilter: 'without', povOnly: true }, options)).toBe('Without pictures, PoV only');
    expect(uniqueFilterName('council', ['Council', 'Council 2'])).toBe('council 3');
  });
});
