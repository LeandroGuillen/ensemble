import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { characterFilterTestProviders } from '../../core/services/character-filter.testing';
import { ModalService } from '../../core/services/modal.service';
import { CharacterFilterOptions, EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { Project } from '../../core/interfaces/project.interface';
import { SavedFiltersComponent } from '../../shared/saved-filters/saved-filters.component';

describe('Characters saved filters', () => {
  let component: SavedFiltersComponent;
  let fixture: ComponentFixture<SavedFiltersComponent>;
  let filters: CharacterFilterService;
  let project: Project;
  let options: CharacterFilterOptions;
  let confirm: jasmine.Spy;
  let previousStorage: Record<string, string>;

  beforeEach(() => {
    previousStorage = Object.fromEntries(Object.entries(localStorage));
    localStorage.clear();
    project = { path: '/test/presets', metadata: {
      projectName: 'Rook', version: '1', categories: [], tags: [{ id: 'magic', name: 'Magic', color: '#111' }],
      books: [{ id: 'book-2', name: 'Second book', color: '#222' }], characterFilterPresets: [],
      settings: { defaultCategory: 'guest' },
    } as any };
    options = {
      categories: [], tags: [{ id: 'magic', name: 'Magic', color: '#111' }],
      books: [{ id: 'book-2', name: 'Second book', color: '#222' }],
      casts: [], houses: [],
    };
    confirm = jasmine.createSpy('confirm').and.resolveTo(true);
    TestBed.configureTestingModule({
      imports: [SavedFiltersComponent],
      providers: [
        ...characterFilterTestProviders(new BehaviorSubject<Project | null>(project)),
        { provide: ModalService, useValue: { confirm } },
      ],
    });
    filters = TestBed.inject(CharacterFilterService);
    fixture = TestBed.createComponent(SavedFiltersComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('collection', 'characters');
    fixture.componentRef.setInput('options', options);
  });

  afterEach(() => {
    localStorage.clear();
    Object.entries(previousStorage).forEach(([name, value]) => localStorage.setItem(name, value));
  });

  async function render() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const presets = () => project.metadata.characterFilterPresets ?? [];

  it('saves, applies, updates, renames and deletes filters while keeping independent snapshots', async () => {
    filters.patch('characters', { selectedBook: 'book-2', selectedTags: ['magic'] });
    await render();
    await component.save();
    const first = presets()[0];
    expect(first.name).toBe('Magic, Second book');
    expect(component.editingId()).toBe(first.id);
    component.editName.set('Book 2 magic');
    await component.commitRename(first);

    filters.patch('characters', { selectedTags: [], selectedBook: '', selectedPromptFilter: 'with' });
    await render();
    await component.save();
    component.editName.set('Has prompts');
    await component.commitRename(presets()[1]);
    expect(presets().map(preset => preset.name)).toEqual(['Book 2 magic', 'Has prompts']);

    component.apply(presets()[0]);
    expect(filters.get('characters').selectedBook).toBe('book-2');
    expect(filters.get('characters').selectedTags).toEqual(['magic']);
    expect(filters.get('characters').selectedPromptFilter).toBe('');

    // Editing the applied filter later does not change its saved snapshot.
    filters.patch('characters', { selectedTags: ['magic', 'temporary'] });
    component.apply(presets()[1]);
    expect(filters.get('characters').selectedBook).toBe('');
    expect(filters.get('characters').selectedTags).toEqual([]);
    expect(filters.get('characters').selectedPromptFilter).toBe('with');
    expect(presets()[0].filters.selectedTags).toEqual(['magic']);

    filters.patch('characters', { selectedTags: ['magic'], selectedBook: 'book-2' });
    await component.update(presets()[0]);
    component.startRename(presets()[1]);
    component.editName.set('Prompt links');
    await component.commitRename(presets()[1]);
    expect(presets()[1].name).toBe('Prompt links');
    expect(presets()[1].filters.selectedPromptFilter).toBe('with');

    await component.remove(presets()[1]);
    expect(confirm).toHaveBeenCalled();
    expect(presets().map(preset => preset.name)).toEqual(['Book 2 magic']);
  });

  it('reports removed criteria, applies valid ones and keeps the active filters when all are missing', async () => {
    filters.patch('characters', { selectedBook: 'book-2', selectedTags: ['magic'] });
    await render();
    await component.save();
    const preset = presets()[0];

    const noBooks: CharacterFilterOptions = { ...options, books: [] };
    fixture.componentRef.setInput('options', noBooks);
    fixture.detectChanges();
    filters.patch('characters', { selectedBook: 'other-book', selectedPromptFilter: 'with' });
    component.apply(preset);
    expect(component.notice()).toContain('Book "Second book"');
    expect(filters.get('characters').selectedBook).toBe('');
    expect(filters.get('characters').selectedTags).toEqual(['magic']);
    expect(filters.get('characters').selectedPromptFilter).toBe('');

    fixture.componentRef.setInput('options', { ...noBooks, tags: [] });
    fixture.detectChanges();
    filters.patch('characters', { selectedBook: 'other-book', selectedPromptFilter: 'with', selectedTags: [] });
    component.apply(preset);
    expect(component.notice()).toContain('Tag "Magic"');
    expect(component.notice()).toContain('Current filters were kept.');
    expect(filters.get('characters').selectedPromptFilter).toBe('with');
    expect(filters.get('characters').selectedTags).toEqual([]);
    expect(presets()[0].filters.selectedBook).toBe('book-2');
    expect(filters.get('characters').selectedTags).toEqual([]);
  });
});
