import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { HouseService } from './house.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { UndoDeleteService } from './undo-delete.service';
import { HouseFormData } from '../interfaces/house.interface';
import { generateMarkdown, parseMarkdown } from '../utils/markdown.utils';

describe('HouseService', () => {
  let service: HouseService;
  let disk: Map<string, string>;
  let folders: Set<string>;
  let project$: BehaviorSubject<any>;
  let events: Subject<any>;
  let electron: jasmine.SpyObj<ElectronService>;
  let notifications: jasmine.SpyObj<NotificationService>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;

  const data = (name = 'House Stark'): HouseFormData => ({
    name, motto: 'Winter is coming', colors: ['#ffffff'], characterIds: ['ned'], content: '## Origins\n\nLong ago.',
    leadership: [
      { id: 'founder', characterIds: ['founder'], period: 'Years 1–20', books: [], notes: 'Before the books.' },
      { id: 'joint', characterIds: ['ned', 'cat'], period: 'Years 300–320', books: ['b2'], notes: '' },
      { id: 'restored', characterIds: ['founder'], period: '', books: ['b1'], notes: 'Restored to power.' },
    ],
    currentLeadershipId: 'joint',
  });

  beforeEach(() => {
    disk = new Map();
    folders = new Set();
    events = new Subject();
    project$ = new BehaviorSubject({ path: '/project', metadata: { books: [{ id: 'b1' }, { id: 'b2' }] } });
    electron = jasmine.createSpyObj('ElectronService', [
      'fileExists', 'createDirectory', 'readDirectoryRecursive', 'readFile',
      'writeFileAtomic', 'deleteFile', 'stageForTrash', 'restoreFromTrash', 'getImageAsDataUrl',
    ]);
    electron.fileExists.and.callFake(async p => disk.has(p) || folders.has(p));
    electron.createDirectory.and.callFake(async p => { folders.add(p); return { success: true }; });
    electron.readDirectoryRecursive.and.callFake(async p => ({
      success: true,
      files: [...disk.keys()].filter(f => f.startsWith(`${p}/`) && f.endsWith('.md'))
        .map(f => ({ absolutePath: f, relativePath: f.slice(p.length + 1) })),
    }));
    electron.readFile.and.callFake(async p =>
      disk.has(p) ? { success: true, content: disk.get(p) } : { success: false, error: 'Missing file' }
    );
    electron.writeFileAtomic.and.callFake(async (p, raw) => { disk.set(p, raw); return { success: true }; });
    electron.deleteFile.and.callFake(async p => { disk.delete(p); return { success: true }; });
    electron.stageForTrash.and.callFake(async (_project, target) => {
      disk.delete(target);
      return { success: true, token: 'tok-house', expiresAt: Date.now() + 15000 };
    });
    electron.restoreFromTrash.and.resolveTo({ success: true });
    electron.getImageAsDataUrl.and.resolveTo(null);

    notifications = jasmine.createSpyObj('NotificationService', ['showError', 'showWarning']);
    undoDelete = jasmine.createSpyObj('UndoDeleteService', ['register', 'dismissAll']);
    const housesFolder = () =>
      (project$.value?.metadata?.settings?.housesFolder?.trim() || 'houses').replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/') || 'houses';

    TestBed.configureTestingModule({
      providers: [
        HouseService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: {
          currentProject$: project$,
          getCurrentProject: () => project$.value,
          getHousesFolder: housesFolder,
          getHousesFolderPath: () => `${project$.value.path}/${housesFolder()}`,
        } },
        { provide: FileWatcherService, useValue: { fileChanges$: events } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) },
        { provide: NotificationService, useValue: notifications },
        { provide: UndoDeleteService, useValue: undoDelete },
      ],
    });
    service = TestBed.inject(HouseService);
  });

  it('browses read-only Houses (missing or present) without creating folders or persisting generated IDs', async () => {
    project$.next({ ...project$.value, readOnly: true });
    await service.loadHouses();
    expect(electron.createDirectory).not.toHaveBeenCalled();
    expect(electron.readDirectoryRecursive).not.toHaveBeenCalled();

    folders.add('/project/houses');
    const path = '/project/houses/stark/stark.md';
    disk.set(path, generateMarkdown({ ...data(), type: 'house' }, 'House history'));
    electron.createDirectory.and.resolveTo({ success: false, error: 'EACCES' });
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'EACCES' });
    await service.loadHouses(true);
    expect(electron.readFile).toHaveBeenCalledWith(path);
    expect(electron.createDirectory).not.toHaveBeenCalled();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });

  it('reads health snapshots without migrations, repairs orphaned IDs, and rejects stale/last-head repairs', async () => {
    folders.add('/project/houses');
    const path = '/project/houses/stark/stark.md';
    disk.set(path, generateMarkdown({
      ...data(), type: 'house', id: 'stark', currentLeadershipId: 'lost-reign',
      created: '2025-01-01', modified: '2025-01-01', custom: 'preserve me',
    }, 'Historical notes'));

    const [house] = await service.readHealthSnapshot();
    expect(house.currentLeadershipId).toBe('lost-reign');
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    await service.removeOrphanedId(house, 'Current leadership', 'lost-reign');
    const repaired = (await service.readHealthSnapshot())[0];
    expect(repaired.currentLeadershipId).toBeUndefined();
    expect(parseMarkdown<any>(disk.get(path)!).data?.frontmatter.custom).toBe('preserve me');

    await service.removeOrphanedId(repaired, 'Leadership:joint', 'ned');
    const final = (await service.readHealthSnapshot())[0];
    expect(final.leadership[1].characterIds).toEqual(['cat']);
    await expectAsync(service.removeOrphanedId(final, 'Leadership:founder', 'founder')).toBeRejectedWithError(/replacement head/);

    disk.set(path, disk.get(path)! + '\nExternal edit');
    await expectAsync(service.removeOrphanedId(final, 'Members', 'ned')).toBeRejectedWithError(/changed on disk/);
  });

  it('round-trips succession, reorders, renames, preserves custom frontmatter, handles collisions, and validates leadership', async () => {
    await expectAsync(service.createHouse({ ...data(), leadership: [{ ...data().leadership[0], characterIds: [] }] })).toBeRejectedWithError(/at least one head/);
    await expectAsync(service.createHouse({ ...data(), currentLeadershipId: 'missing' })).toBeRejectedWithError(/current head/);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    const one = await service.createHouse(data());
    expect(one.relativePath).toBe('house-stark/house-stark.md');

    // Inject unrecognized frontmatter and verify reload + reorder + rename preserve it & stable identity.
    const parsed = parseMarkdown<Record<string, unknown>>(one.raw).data!;
    disk.set(one.filePath, generateMarkdown({ ...parsed.frontmatter, customLore: 'Preserve me' }, parsed.content));
    await service.loadHouses(true);
    const loaded = service.getById(one.id)!;
    expect(loaded.leadership.map(e => e.id)).toEqual(['founder', 'joint', 'restored']);
    expect(loaded.currentLeadershipId).toBe('joint');

    const updated = await service.updateHouse(loaded.id, {
      ...loaded, name: 'House Winter', leadership: [...loaded.leadership].reverse(),
    }, loaded.raw);
    expect(updated.id).toBe(one.id);
    expect(updated.filePath).toBe(one.filePath);
    await service.loadHouses(true);
    const after = service.getById(one.id)!;
    expect(after.leadership.map(e => e.id)).toEqual(['restored', 'joint', 'founder']);
    expect(after.currentLeadershipId).toBe('joint');
    expect(parseMarkdown<Record<string, unknown>>(disk.get(one.filePath)!).data!.frontmatter['customLore']).toBe('Preserve me');

    // Colliding House name picks a distinct file without overwriting.
    const rawBefore = disk.get(one.filePath);
    const two = await service.createHouse(data());
    expect(two.filePath).not.toBe(one.filePath);
    expect(disk.get(one.filePath)).toBe(rawBefore);
  });

  it('persists missing external House/leadership IDs, rejects stale edits, and retains state on malformed reload', async () => {
    const legacy = data();
    const oldPath = '/project/houses/old/old.md';
    disk.set(oldPath, generateMarkdown({
      type: 'house', ...legacy, currentLeadershipId: undefined,
      leadership: legacy.leadership.map(({ id, ...entry }) => entry),
    }, 'History'));

    await service.loadHouses(true);
    const createdId = service.getSnapshot()[0].id;
    const reignIds = service.getById(createdId)!.leadership.map(e => e.id);
    expect(createdId).toBeTruthy();
    await service.loadHouses(true);
    expect(service.getSnapshot()[0].id).toBe(createdId);
    expect(service.getById(createdId)!.leadership.map(e => e.id)).toEqual(reignIds);

    // External edit makes old raw stale for update and delete.
    const house = service.getById(createdId)!;
    const external = house.raw.replace('Winter is coming', 'Externally edited');
    disk.set(house.filePath, external);
    await service.loadHouses(true);
    await expectAsync(service.updateHouse(house.id, { ...data(), motto: 'Mine' }, house.raw)).toBeRejectedWithError(/changed on disk/);
    await expectAsync(service.deleteHouse(house.id, house.raw)).toBeRejectedWithError(/changed on disk/);
    expect(disk.get(house.filePath)).toBe(external);

    // Malformed YAML retains last valid state.
    const validRaw = service.getById(createdId)!.raw;
    disk.set(house.filePath, '---\ntype: house\nleadership: [\n---');
    await expectAsync(service.loadHouses(true)).toBeRejected();
    expect(service.getById(createdId)!.raw).toBe(validRaw);
  });

  it('stages House deletes preserving sibling artifacts, sanitizes dotted IDs, and tracks namesake Undo conflicts', async () => {
    const one = await service.createHouse(data());
    const two = await service.createHouse(data());
    const image = '/project/houses/house-stark/crest.webp';
    disk.set(image, 'bytes');

    // Dotted ID is sanitized for staging, preserved for Undo.
    (two as any).id = 'house.stark';
    (service as any).subject.next([one, two]);
    await service.deleteHouse('house.stark', two.raw);

    expect(electron.stageForTrash).toHaveBeenCalledWith(
      '/project', two.filePath, jasmine.objectContaining({ kind: 'house', recordId: 'house_stark' })
    );
    expect(electron.deleteFile).not.toHaveBeenCalled();
    expect(disk.has(two.filePath)).toBeFalse();
    expect(disk.has(image)).toBeTrue();

    const entry = undoDelete.register.calls.mostRecent().args[1];
    expect(entry.recordId).toBe('house.stark');
    expect(entry.hasConflict()).toBeFalse(); // pre-existing namesake does not block Undo
    await service.createHouse(data());
    expect(entry.hasConflict()).toBeTrue(); // newly created namesake blocks Undo
  });

  it('handles staging failure and post-stage register failure without losing the House', async () => {
    const house = await service.createHouse(data());

    electron.stageForTrash.and.resolveTo({ success: false, error: 'locked' });
    await expectAsync(service.deleteHouse(house.id, house.raw)).toBeRejectedWithError(/locked/);
    expect(disk.has(house.filePath)).toBeTrue();
    expect(service.getById(house.id)).toBeTruthy();
    expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "${house.name}": locked. Nothing was changed.`);
    expect(undoDelete.register).not.toHaveBeenCalled();

    // Post-stage register throws -> restores from trash and re-lists House.
    electron.stageForTrash.and.callFake(async (_p, target) => { disk.delete(target); return { success: true, token: 'tok-house', expiresAt: Date.now() + 15000 }; });
    electron.restoreFromTrash.and.callFake(async () => { disk.set(house.filePath, house.raw); return { success: true }; });
    undoDelete.register.and.throwError('register boom');
    await expectAsync(service.deleteHouse(house.id, house.raw)).toBeRejected();
    expect(electron.restoreFromTrash).toHaveBeenCalledWith('tok-house');
    expect(service.getById(house.id)).toBeTruthy();
    expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "${house.name}": register boom. Nothing was changed.`);
  });

  it('clears state on project close/switch and discards stale in-flight updates', async () => {
    const house = await service.createHouse(data());
    electron.writeFileAtomic.and.callFake(async (p, raw) => {
      disk.set(p, raw);
      project$.next({ path: '/another', metadata: { books: [] } });
      return { success: true };
    });
    await service.updateHouse(house.id, { ...data(), name: 'Changed' }, house.raw);
    expect(service.getSnapshot()).toEqual([]);

    project$.next(null);
    expect(service.getSnapshot()).toEqual([]);
  });

  it('watches external add/change/unlink events and respects custom Houses folders', async () => {
    const house = await service.createHouse(data());
    disk.set(house.filePath, house.raw.replace('Winter is coming', 'New motto'));
    events.next({ path: house.filePath, filename: 'house-stark.md', type: 'change' });
    await service.loadHouses();
    expect(service.getById(house.id)!.motto).toBe('New motto');

    const secondPath = '/project/houses/tully/tully.md';
    disk.set(secondPath, generateMarkdown({ type: 'house', id: 'tully', ...data('House Tully') }, 'History'));
    events.next({ path: secondPath, filename: 'tully.md', type: 'add' });
    await service.loadHouses();
    expect(service.getById('tully')!.name).toBe('House Tully');

    disk.delete(house.filePath);
    events.next({ path: house.filePath, filename: 'house-stark.md', type: 'unlink' });
    await service.loadHouses();
    expect(service.getById(house.id)).toBeUndefined();

    // Custom Houses folder ignores old default folder and force-reloads when reconfigured.
    project$.next({ path: '/project', metadata: { books: [], settings: { housesFolder: ' //noble//houses/ ' } } });
    await service.forceReloadHouses();
    expect(service.getSnapshot()).toEqual([]);
    events.next({ path: secondPath, filename: 'tully.md', type: 'change' });
    await service.loadHouses();
    expect(service.getSnapshot()).toEqual([]);

    const custom = await service.createHouse(data());
    expect(custom.filePath).toBe('/project/noble/houses/house-stark/house-stark.md');
    project$.next({ path: '/project', metadata: { books: [], settings: { housesFolder: 'other-houses' } } });
    const movedPath = '/project/other-houses/tully/tully.md';
    disk.set(movedPath, generateMarkdown({ type: 'house', id: 'new-house', ...data('House Tully') }, 'History'));
    await service.forceReloadHouses();
    expect(service.getSnapshot().map(h => h.id)).toEqual(['new-house']);
  });

  it('counts and removes character references across membership, shared/solo reigns, and handles mid-loop write failures', async () => {
    const alpha = await service.createHouse({
      ...data('House Alpha'), characterIds: ['char-1', 'char-2'],
      leadership: [
        { id: 'r-solo', characterIds: ['char-1'], period: 'Y1', books: [], notes: '' },
        { id: 'r-shared', characterIds: ['char-1', 'char-3'], period: 'Y2', books: [], notes: '' },
      ],
      currentLeadershipId: 'r-solo',
    });
    const beta = await service.createHouse({
      ...data('House Beta'), characterIds: ['char-1'],
      leadership: [{ id: 'r-b', characterIds: ['char-1', 'char-2'], period: 'Y1', books: [], notes: '' }],
      currentLeadershipId: 'r-b',
    });
    const gamma = await service.createHouse({
      ...data('House Gamma'), characterIds: ['char-1', 'char-3'],
      leadership: [{ id: 'r-g', characterIds: ['char-1', 'char-2'], period: 'Y1', books: [], notes: '' }],
      currentLeadershipId: 'r-g',
    });

    // Dedupes membership + leadership in the same house.
    expect(service.countCharacterReferences('char-1').length).toBe(3);
    expect(service.countCharacterReferences('char-3').length).toBe(2);
    expect(service.countCharacterReferences('missing').length).toBe(0);

    const alphaBefore = structuredClone(service.getById(alpha.id)!);
    const betaBefore = structuredClone(service.getById(beta.id)!);
    electron.writeFileAtomic.and.callFake(async (p, raw) =>
      String(p).includes('house-beta') ? { success: false, error: 'disk full' } : (disk.set(p, raw), { success: true })
    );

    const snap = await service.removeCharacterFromHouses('char-1');
    expect(notifications.showWarning).toHaveBeenCalledWith(`Couldn't update the House "House Beta", so this link was left in place.`);
    expect(snap.removals.map(r => r.houseId).sort()).toEqual([alpha.id, gamma.id].sort());

    // Alpha: solo reign pruned & currentLeadershipId cleared; shared reign trimmed.
    const alphaAfter = service.getById(alpha.id)!;
    expect(alphaAfter.characterIds).toEqual(['char-2']);
    expect(alphaAfter.leadership.map(r => [r.id, r.characterIds])).toEqual([['r-shared', ['char-3']]]);
    expect(alphaAfter.currentLeadershipId).toBeUndefined();
    // Gamma: surviving current reign keeps currentLeadershipId.
    expect(service.getById(gamma.id)!.currentLeadershipId).toBe('r-g');
    // Beta failed -> untouched.
    expect(service.getById(beta.id)!.characterIds).toEqual(betaBefore.characterIds);

    await service.restoreCharacterToHouses(snap);
    expect(service.getById(alpha.id)!.characterIds).toEqual(alphaBefore.characterIds);
    expect(service.getById(alpha.id)!.leadership).toEqual(alphaBefore.leadership);
    expect(service.getById(alpha.id)!.currentLeadershipId).toBe('r-solo');
  });

  it('clears location seatId references across houses, handles mid-loop write failure, and restores', async () => {
    const alpha = await service.createHouse({ ...data('House Alpha'), seatId: 'loc-1' });
    const beta = await service.createHouse({ ...data('House Beta'), seatId: 'loc-1' });
    const other = await service.createHouse({ ...data('House Gamma'), seatId: 'loc-2' });

    electron.writeFileAtomic.and.callFake(async (p, raw) =>
      String(p).includes('house-beta') ? { success: false, error: 'disk full' } : (disk.set(p, raw), { success: true })
    );

    const snap = await service.clearLocationReferences('loc-1');
    expect(notifications.showWarning).toHaveBeenCalledWith(`Couldn't update the House "House Beta", so this link was left in place.`);
    expect(snap.seats.map(s => s.houseId)).toEqual([alpha.id]);
    expect(service.getById(alpha.id)!.seatId).toBeUndefined();
    expect(service.getById(beta.id)!.seatId).toBe('loc-1');
    expect(service.getById(other.id)!.seatId).toBe('loc-2');

    await service.restoreLocationReferences(snap);
    expect(service.getById(alpha.id)!.seatId).toBe('loc-1');
  });

  it('loads crests via PortraitCacheService for display and getImageAsDataUrl for editor preview', async () => {
    const cache = TestBed.inject(PortraitCacheService);
    spyOn(cache, 'load').and.resolveTo('blob:crest');

    expect(await service.loadCrest({ thumbnail: '[[img/crest.png]]' })).toBe('blob:crest');
    expect(cache.load).toHaveBeenCalledWith('/project/img/crest.png');

    electron.getImageAsDataUrl.and.resolveTo('data:image/png;base64,full');
    expect(await service.loadCrest({ thumbnail: '[[img/crest.png]]' }, true)).toBe('data:image/png;base64,full');
    expect(electron.getImageAsDataUrl).toHaveBeenCalledWith('/project/img/crest.png');
  });
});
