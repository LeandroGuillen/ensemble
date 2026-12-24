import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of, firstValueFrom } from 'rxjs';
import { WikiLinkRoute, WikiLinkTargetsService } from './wiki-link-targets.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { ProjectService } from './project.service';
import { LoggingService } from './logging.service';

describe('WikiLinkTargetsService', () => {
  const mara = { id: 'c-mara', name: 'Mara Vell', relativePath: 'mara-vell/mara-vell.md' };
  const heir = { id: 'd-heir', name: 'Secret Heir', relativePath: '@drafts/secret-heir/secret-heir.md' };
  const project = { path: '/w', metadata: { settings: {} } };

  const targetsFor = (primary: WikiLinkRoute, drafts: object[] = [heir], settings: object = {}, houses: object[] = []) => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: CharacterService, useValue: { getReferenceCharacters: () => of([mara]), getDrafts: () => of(drafts) } },
      { provide: LocationService, useValue: { getLocations: () => of([]), loadLocations: async () => {} } },
      { provide: HouseService, useValue: { houses$: of(houses), loadHouses: async () => {} } },
      { provide: ProjectService, useValue: { currentProject$: of({ ...project, metadata: { settings } }), getHousesFolder: () => (settings as any).housesFolder || 'houses' } },
      { provide: LoggingService, useValue: { error: () => {} } },
    ] });
    return firstValueFrom(TestBed.inject(WikiLinkTargetsService).targets$(primary));
  };

  it('recordName$ ignores body/unrelated saves and reacts to renames, alias/path mutations, folder settings, and removals', () => {
    const initial = { ...mara, aliases: ['Alias#7'], content: 'Before' };
    const characters$ = new BehaviorSubject([initial]);
    const project$ = new BehaviorSubject(project);
    TestBed.configureTestingModule({ providers: [
      { provide: CharacterService, useValue: { getReferenceCharacters: () => characters$, getDrafts: () => of([]) } },
      { provide: LocationService, useValue: { getLocations: () => of([]), loadLocations: async () => {} } },
      { provide: HouseService, useValue: { houses$: of([]), loadHouses: async () => {} } },
      { provide: ProjectService, useValue: { currentProject$: project$, getHousesFolder: () => 'houses' } },
      { provide: LoggingService, useValue: { error: () => {} } },
    ] });
    const seen: ((target: string) => string | undefined)[] = [];
    const sub = TestBed.inject(WikiLinkTargetsService).recordName$().subscribe(v => seen.push(v));

    characters$.next([{ ...initial, content: 'Saved' }]);
    project$.next({ ...project, metadata: { settings: { theme: 'dark' } } });
    expect(seen.length).toBe(1);

    characters$.next([{ ...initial, name: 'Mara#7' }]);
    expect(seen[1]('Mara#7#Heading')).toBe('Mara#7');
    characters$.value[0].aliases.push('New#Alias');
    characters$.next(characters$.value);
    expect(seen[2]('New#Alias#Heading')).toBe('New#Alias');
    characters$.value[0].relativePath = 'new/new.md';
    characters$.next(characters$.value);
    project$.next({ ...project, metadata: { settings: { charactersFolder: 'people' } } });
    expect(seen[4]('people/new/new#Heading')).toBe('people/new/new');
    characters$.next([]);
    expect(seen[5]('Mara#7')).toBeUndefined();
    sub.unsubscribe();
  });

  it('resolves custom folders, drafts, missing primary routes, character/draft name collisions, and duplicate drafts', async () => {
    const h = await targetsFor('house', [], { housesFolder: 'noble-houses' }, [{ id: 'h-vell', name: 'House Vell', relativePath: 'vell/vell.md' }]);
    expect(h.resolve('noble-houses/vell/vell#H').id).toBe('h-vell');
    expect(h.resolve('houses/vell/vell').state).toBe('missing');

    const c = await targetsFor('character');
    expect(c.resolve('Secret Heir')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'd-heir', route: 'character-draft' }));
    expect(c.resolve('characters/@drafts/secret-heir/secret-heir').id).toBe('d-heir');

    const l = await targetsFor('location');
    expect(l.resolve('@drafts/secret-heir/secret-heir').href).toBe('#/character-draft/d-heir');
    expect(l.resolve('Missing').href).toBe('#/location?name=Missing&fromLink=1');

    const maraDraft = { id: 'd-mara', name: 'Mara Vell', relativePath: '@drafts/mara-vell/mara-vell.md' };
    const col = await targetsFor('location', [maraDraft], { charactersFolder: 'people' });
    expect(col.resolve('Mara Vell').id).toBe('c-mara');
    expect(col.resolve('people/@drafts/mara-vell/mara-vell')).toEqual(jasmine.objectContaining({ id: 'd-mara', route: 'character-draft' }));
    expect(col.resolve('@drafts/mara-vell/mara-vell').id).toBe('d-mara');
    expect(col.suggestions.map(s => [s.target, s.type])).toEqual([['Mara Vell', 'character'], ['people/@drafts/mara-vell/mara-vell', 'character-draft']]);

    const dup = await targetsFor('character', [heir, { id: 'd-heir-2', name: 'Secret Heir', relativePath: '@drafts/secret-heir-2/secret-heir-2.md' }]);
    expect(dup.resolve('Secret Heir').state).toBe('ambiguous');
  });
});
