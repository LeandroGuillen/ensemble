import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { asciiSlugify } from '../utils/slug.utils';
import { buildWikiLinkTargets } from '../utils/wiki-links.utils';
import { Character } from '../interfaces/character.interface';
import { CharacterDuplicateNoticeService } from './character-duplicate-notice.service';
import { CharacterDuplicateService } from './character-duplicate.service';
import { CharacterService } from './character.service';
import { HouseService } from './house.service';
import { LocationService } from './location.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ProjectService } from './project.service';

describe('CharacterDuplicateService', () => {
  let service: CharacterDuplicateService;
  let characters: jasmine.SpyObj<CharacterService>;
  let locations: jasmine.SpyObj<LocationService>;
  let houses: jasmine.SpyObj<HouseService>;
  let router: jasmine.SpyObj<Router>;
  let notifications: jasmine.SpyObj<NotificationService>;

  const mara = { id: 'mara-id', name: 'Mara', relativePath: 'mara/mara.md' } as Character;

  beforeEach(() => {
    characters = jasmine.createSpyObj('CharacterService', ['duplicateCharacter', 'getRecordNames']);
    characters.getRecordNames.and.returnValue(['Mara', 'mara', 'Mara (copy)', 'mara-copy']);
    locations = jasmine.createSpyObj('LocationService', ['loadLocations', 'getLocationsSnapshot']);
    locations.loadLocations.and.resolveTo();
    locations.getLocationsSnapshot.and.returnValue([{ name: 'Mara (copy 2)', relativePath: '_harbor.md' }] as any);
    houses = jasmine.createSpyObj('HouseService', ['loadHouses', 'getSnapshot']);
    houses.loadHouses.and.resolveTo();
    houses.getSnapshot.and.returnValue([]);
    const projects = jasmine.createSpyObj('ProjectService', ['getCurrentProject']);
    projects.getCurrentProject.and.returnValue({ path: '/p' } as any);
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    notifications = jasmine.createSpyObj('NotificationService', ['showError', 'showSuccess']);

    TestBed.configureTestingModule({
      providers: [
        CharacterDuplicateService,
        { provide: CharacterService, useValue: characters },
        { provide: LocationService, useValue: locations },
        { provide: HouseService, useValue: houses },
        { provide: ProjectService, useValue: projects },
        { provide: Router, useValue: router },
        { provide: NotificationService, useValue: notifications },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'warn']) },
      ],
    });
    service = TestBed.inject(CharacterDuplicateService);
  });

  it('names copies uniquely across records/aliases, navigates to character or draft route, and manages notices', async () => {
    const notices = TestBed.inject(CharacterDuplicateNoticeService);
    characters.duplicateCharacter.and.callFake(async (_id, name) => ({ ...mara, id: 'new-id', name }));

    const copy = await service.duplicate(mara);
    expect(characters.duplicateCharacter).toHaveBeenCalledWith('mara-id', 'Mara (copy 3)');
    expect(copy?.id).toBe('new-id');
    expect(router.navigate).toHaveBeenCalledWith(['/character', 'new-id'], { state: { duplicatedFrom: 'Mara' } });
    expect(notifications.showSuccess).toHaveBeenCalledWith('Created “Mara (copy 3)”.');

    // Draft opens on draft route; cancelled navigation still keeps the notice.
    router.navigate.and.resolveTo(false);
    characters.duplicateCharacter.and.resolveTo({ ...mara, id: 'd2', draft: true } as Character);
    await service.duplicate({ ...mara, name: 'Second', draft: true } as Character);
    expect(router.navigate.calls.mostRecent().args[0]).toEqual(['/character-draft', 'd2']);

    // Notices are isolated per copy and per project.
    expect(notices.get('/p', 'new-id')).toBe('Mara');
    expect(notices.get('/p', 'd2')).toBe('Second');
    expect(notices.get('/other', 'new-id')).toBeNull();
    notices.remember('/other', 'new-id', 'Other');
    notices.dismiss('/p', 'new-id');
    expect(notices.get('/p', 'new-id')).toBeNull();
    expect(notices.get('/p', 'd2')).toBe('Second');
    expect(notices.get('/other', 'new-id')).toBe('Other');
  });

  it('preserves location and house alias wikilinks when choosing the copy name and stem', async () => {
    for (const kind of ['location', 'house'] as const) {
      const owner = { id: 'owner', name: 'Other record', relativePath: 'other.md', aliases: ['mArA (CoPy)', 'mara-copy-2'] };
      characters.getRecordNames.and.returnValue(['Mara']);
      locations.getLocationsSnapshot.and.returnValue(kind === 'location' ? [owner as any] : []);
      houses.getSnapshot.and.returnValue(kind === 'house' ? [owner as any] : []);
      const collection = { targets: [owner], folder: kind === 'location' ? 'locations' : 'houses', route: kind, singular: kind };
      const before = buildWikiLinkTargets([collection]);
      characters.duplicateCharacter.and.callFake(async (_id, name) => ({
        ...mara, id: 'copy', name, relativePath: `${asciiSlugify(name)}/${asciiSlugify(name)}.md`,
      }));

      const copy = await service.duplicate(mara);
      expect(copy?.name).toBe('Mara (copy 3)');
      const after = buildWikiLinkTargets([collection, { targets: [mara, copy!], folder: 'characters', route: 'character', singular: 'Character' }]);
      owner.aliases.forEach(alias => expect(after.resolve(alias)).toEqual(before.resolve(alias)));
    }
  });

  it('shows an error toast and stays put on failure', async () => {
    characters.duplicateCharacter.and.rejectWith(new Error('Failed to duplicate character: EIO'));

    expect(await service.duplicate(mara)).toBeNull();
    expect(notifications.showError).toHaveBeenCalledWith('Failed to duplicate character: EIO');
    expect(notifications.showSuccess).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
