import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { Character, Project } from '../interfaces';
import { EMPTY_CHARACTER_FILTERS } from '../utils/character-filter.utils';
import { CharacterFilterService } from './character-filter.service';
import { characterFilterTestProviders } from './character-filter.testing';
import { PendingEditsService } from './pending-edits.service';

describe('CharacterFilterService', () => {
  const meta = () => ({
    projectName: 'Rook', version: '1', categories: [], tags: [], settings: { defaultCategory: 'crew' },
    books: [{ id: 'wake', name: 'The Wake', color: '' }, { id: 'fog', name: 'The Fog', color: '' }],
  });
  const project: Project = { path: '/fake/filter-service', metadata: meta() };
  const other: Project = { path: '/fake/other-filter-service', metadata: meta() };
  const key = `characterCollectionFilters:${project.path}:`;
  let projects: BehaviorSubject<Project | null>;
  let prev: Record<string, string>;

  beforeEach(() => {
    prev = Object.fromEntries(Object.entries(localStorage));
    localStorage.clear();
    project.metadata = meta();
    other.metadata = meta();
    projects = new BehaviorSubject<Project | null>(project);
    TestBed.configureTestingModule({ providers: characterFilterTestProviders(projects) });
  });

  afterEach(() => {
    localStorage.clear();
    Object.entries(prev).forEach(([k, v]) => localStorage.setItem(k, v));
  });

  it('migrates legacy storage, isolates collections across project switches, and manages presets/book-scoped matchingIds$', async () => {
    localStorage.setItem('characterSearchTerm', 'Heron');
    localStorage.setItem('characterDisabledCategories', 'broken');
    localStorage.setItem('characterSelectedTags', '["crew",2]');
    localStorage.setItem('characterPovOnly', 'true');
    localStorage.setItem(key + 'lore', '{bad');
    localStorage.setItem(`characterCollectionFilters:${other.path}:characters`, '{"selectedBook":"fog"}');

    const service = TestBed.inject(CharacterFilterService);
    expect(service.get('characters')).toEqual({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Heron', selectedTags: ['crew'], povOnly: true });
    expect(service.get('lore')).toEqual(EMPTY_CHARACTER_FILTERS);

    const booksSeen: string[] = [];
    const sub = service.filters$('characters').subscribe(f => booksSeen.push(f.selectedBook));
    service.patch('characters', { searchTerm: 'Linn', selectedBook: 'wake' });
    service.patch('lore', { searchTerm: 'Fenn' });
    service.patch('drawer', { searchTerm: 'Sora', povOnly: true });
    expect(service.get('drawer')).toEqual({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Sora' });
    service.clear('lore');
    expect(service.get('lore')).toEqual(EMPTY_CHARACTER_FILTERS);

    projects.next(other); projects.next(null); projects.next(project);
    expect(booksSeen).toEqual(['', 'wake', 'fog', '', 'wake']);
    sub.unsubscribe();

    // Presets CRUD + PendingEdits tracking
    const options = await firstValueFrom(service.options$);
    const filters = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['crew'], selectedBook: 'wake' };
    const { selection: id } = await service.savePreset('  Night watch ', filters, options);
    expect(await service.savePreset('night watch', filters, options)).toEqual({ notice: 'A saved filter already uses that name.' });
    filters.selectedTags.push('mutated');
    expect((await firstValueFrom(service.presets$))[0].filters.selectedTags).toEqual(['crew']);

    await service.renamePreset(id!, 'Wake crew');
    await service.updatePreset(id!, { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'fog' }, options);
    expect(project.metadata.characterFilterPresets?.[0]).toEqual(jasmine.objectContaining({ name: 'Wake crew', criterionLabels: { 'Book:fog': 'The Fog' } }));
    await service.deletePreset(id!);
    expect(project.metadata.characterFilterPresets).toEqual([]);
    expect(TestBed.inject(PendingEditsService).track).toHaveBeenCalledTimes(4);

    // Validated book scope override without mutating stored filter
    service.clear('drawer');
    service.patch('drawer', { selectedBook: 'wake' });
    const chars = of([{ id: 'linn', name: 'Linn', category: '', books: ['wake'] }, { id: 'fenn', name: 'Fenn', category: '', books: ['fog'] }] as Character[]);
    expect(await firstValueFrom(service.matchingIds$(chars, 'drawer', of('fog')))).toEqual(new Set(['fenn']));
    expect(await firstValueFrom(service.matchingIds$(chars, 'drawer', of('missing')))).toEqual(new Set(['linn']));
    expect(service.get('drawer').selectedBook).toBe('wake');
  });
});
