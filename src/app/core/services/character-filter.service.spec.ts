import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { Character, Project } from '../interfaces';
import { EMPTY_CHARACTER_FILTERS } from '../utils/character-filter.utils';
import { CharacterFilterService } from './character-filter.service';
import { characterFilterTestProviders } from './character-filter.testing';
import { PendingEditsService } from './pending-edits.service';

describe('CharacterFilterService', () => {
  const metadata = () => ({ projectName: 'Rook', version: '1', categories: [], tags: [], settings: { defaultCategory: 'crew' },
    books: [{ id: 'wake', name: 'The Wake', color: '' }, { id: 'fog', name: 'The Fog', color: '' }] });
  const project: Project = { path: '/fake/filter-service', metadata: metadata() };
  const other: Project = { path: '/fake/other-filter-service', metadata: metadata() };
  const key = `characterCollectionFilters:${project.path}:`;
  let projects: BehaviorSubject<Project | null>;
  let previousStorage: Record<string, string>;

  beforeEach(() => {
    previousStorage = Object.fromEntries(Object.entries(localStorage));
    localStorage.clear();
    project.metadata = metadata();
    other.metadata = metadata();
    projects = new BehaviorSubject<Project | null>(project);
    TestBed.configureTestingModule({ providers: characterFilterTestProviders(projects) });
  });

  afterEach(() => {
    localStorage.clear();
    Object.entries(previousStorage).forEach(([name, value]) => localStorage.setItem(name, value));
  });

  it('keeps three collections separate and persists only the saved filter shape', async () => {
    const service = TestBed.inject(CharacterFilterService);
    service.patch('characters', { searchTerm: 'Linn', selectedBook: 'wake' });
    service.patch('lore', { searchTerm: 'Fenn' });
    service.patch('drawer', { searchTerm: 'Sora', povOnly: true });

    expect(await firstValueFrom(service.filters$('characters')))
      .toEqual({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Linn', selectedBook: 'wake' });
    expect(service.get('lore').searchTerm).toBe('Fenn');
    expect(service.get('drawer')).toEqual({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Sora' });
    expect(JSON.parse(localStorage.getItem(key + 'characters')!)).toEqual(service.get('characters'));
    service.clear('lore');
    expect(service.get('lore')).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(service.get('characters').searchTerm).toBe('Linn');
  });

  it('emits the other project’s filters on switch and restores the first project’s state on return', () => {
    localStorage.setItem(`characterCollectionFilters:${other.path}:characters`, '{"selectedBook":"fog"}');
    const service = TestBed.inject(CharacterFilterService);
    const values: string[] = [];
    const subscription = service.filters$('characters').subscribe(filters => values.push(filters.selectedBook));
    service.patch('characters', { selectedBook: 'wake' });
    projects.next(other);
    projects.next(null);
    projects.next(project);
    expect(values).toEqual(['', 'wake', 'fog', '', 'wake']);
    subscription.unsubscribe();
  });

  it('migrates legacy Character preferences on the initial project and tolerates invalid saved data', () => {
    localStorage.setItem('characterSearchTerm', 'Heron');
    localStorage.setItem('characterDisabledCategories', 'broken');
    localStorage.setItem('characterSelectedTags', '["crew",2]');
    localStorage.setItem('characterPovOnly', 'true');
    localStorage.setItem(key + 'lore', '{bad');
    const service = TestBed.inject(CharacterFilterService);
    expect(service.get('characters')).toEqual({
      ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Heron', selectedTags: ['crew'], povOnly: true,
    });
    expect(service.get('lore')).toEqual(EMPTY_CHARACTER_FILTERS);
    projects.next(other);
    expect(service.get('characters')).toEqual(EMPTY_CHARACTER_FILTERS);
  });

  it('saves, renames, updates and deletes presets through project metadata', async () => {
    const service = TestBed.inject(CharacterFilterService);
    const options = await firstValueFrom(service.options$);
    const filters = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['crew'], selectedBook: 'wake' };
    const { selection: id } = await service.savePreset('  Night watch ', filters, options);
    expect(id).toBeTruthy();
    expect(await service.savePreset('night watch', filters, options))
      .toEqual({ notice: 'A saved filter already uses that name.' });
    filters.selectedTags.push('new');
    expect(await firstValueFrom(service.presets$)).toEqual([{
      id: id!, name: 'Night watch', filters: { ...filters, selectedTags: ['crew'] },
      criterionLabels: { 'Book:wake': 'The Wake' },
    }]);
    await service.renamePreset(id!, 'Wake crew');
    await service.updatePreset(id!, { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'fog' }, options);
    expect(project.metadata.characterFilterPresets?.[0]).toEqual({
      id: id!, name: 'Wake crew', filters: { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'fog' },
      criterionLabels: { 'Book:fog': 'The Fog' },
    });
    await service.deletePreset(id!);
    expect(project.metadata.characterFilterPresets).toEqual([]);
    expect(TestBed.inject(PendingEditsService).track).toHaveBeenCalledTimes(4);
  });

  it('exposes matching IDs with a validated book scope without writing it to storage', async () => {
    const service = TestBed.inject(CharacterFilterService);
    service.patch('drawer', { selectedBook: 'wake' });
    const characters = of([
      { id: 'linn', books: ['wake'] },
      { id: 'fenn', books: ['fog'] },
    ] as Character[]);
    expect(await firstValueFrom(service.matchingIds$(characters, 'drawer', of('fog')))).toEqual(new Set(['fenn']));
    expect(await firstValueFrom(service.matchingIds$(characters, 'drawer', of('missing')))).toEqual(new Set(['linn']));
    expect(service.get('drawer').selectedBook).toBe('wake');
  });
});
