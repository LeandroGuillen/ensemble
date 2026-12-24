import { TestBed } from '@angular/core/testing';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { HouseService } from './house.service';
import { PinboardService } from './pinboard.service';
import { PlotBoardService } from './plot-board.service';
import { CastService } from './cast.service';
import { MetadataService } from './metadata.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { PromptService } from './prompt.service';

describe('ReferenceCleanupService', () => {
  let service: ReferenceCleanupService;
  let houseService: jasmine.SpyObj<HouseService>;
  let pinboardService: jasmine.SpyObj<PinboardService>;
  let plotBoardService: jasmine.SpyObj<PlotBoardService>;
  let castService: jasmine.SpyObj<CastService>;
  let metadataService: jasmine.SpyObj<MetadataService>;
  let loggingService: jasmine.SpyObj<LoggingService>;
  let notificationService: jasmine.SpyObj<NotificationService>;
  let promptService: jasmine.SpyObj<PromptService>;

  const emptySnap = (characterId: string) => ({ characterId, removals: [] as never[] });
  const promptSnap = (field: 'characters' | 'locations', targetId: string) => ({
    field,
    targetId,
    removals: [{ relativePath: 'a/Mara.md', promptName: 'Mara', index: 0 }],
  });

  beforeEach(() => {
    houseService = jasmine.createSpyObj('HouseService', [
      'countCharacterReferences', 'removeCharacterFromHouses', 'restoreCharacterToHouses',
      'clearLocationReferences', 'restoreLocationReferences',
    ]);
    pinboardService = jasmine.createSpyObj('PinboardService', [
      'countCharacterReferences', 'removeCharacterConnections', 'restoreCharacterConnections',
    ]);
    plotBoardService = jasmine.createSpyObj('PlotBoardService', [
      'countCharacterReferences', 'removeCharacterFromThreads', 'restoreCharacterToThreads',
    ]);
    castService = jasmine.createSpyObj('CastService', [
      'countCharacterInCasts', 'removeCharacterFromCasts', 'restoreCharacterToCasts',
    ]);
    metadataService = jasmine.createSpyObj('MetadataService', [
      'removeCharacterFromBookPovs', 'restoreCharacterToBookPovs',
    ]);
    loggingService = jasmine.createSpyObj('LoggingService', ['error', 'warn']);
    notificationService = jasmine.createSpyObj('NotificationService', ['showError', 'showWarning']);
    promptService = jasmine.createSpyObj('PromptService', ['countLinks', 'removeLinks', 'restoreLinks']);

    houseService.countCharacterReferences.and.returnValue([]);
    castService.countCharacterInCasts.and.returnValue([]);
    pinboardService.countCharacterReferences.and.returnValue([]);
    plotBoardService.countCharacterReferences.and.resolveTo([]);
    promptService.countLinks.and.resolveTo([]);

    metadataService.removeCharacterFromBookPovs.and.callFake(async id => emptySnap(id));
    castService.removeCharacterFromCasts.and.callFake(async id => emptySnap(id));
    houseService.removeCharacterFromHouses.and.callFake(async id => emptySnap(id));
    pinboardService.removeCharacterConnections.and.callFake(async id => emptySnap(id));
    plotBoardService.removeCharacterFromThreads.and.callFake(async id => emptySnap(id));
    houseService.clearLocationReferences.and.callFake(async id => ({ locationId: id, seats: [] }));
    promptService.removeLinks.and.callFake(async (field, targetId) => ({ field, targetId, removals: [] }));

    for (const restore of [
      metadataService.restoreCharacterToBookPovs,
      castService.restoreCharacterToCasts,
      houseService.restoreCharacterToHouses,
      pinboardService.restoreCharacterConnections,
      plotBoardService.restoreCharacterToThreads,
      houseService.restoreLocationReferences,
      promptService.restoreLinks,
    ]) {
      restore.and.resolveTo({ restored: 0, skipped: [] });
    }

    TestBed.configureTestingModule({
      providers: [
        ReferenceCleanupService,
        { provide: PromptService, useValue: promptService },
        { provide: HouseService, useValue: houseService },
        { provide: PinboardService, useValue: pinboardService },
        { provide: PlotBoardService, useValue: plotBoardService },
        { provide: CastService, useValue: castService },
        { provide: MetadataService, useValue: metadataService },
        { provide: LoggingService, useValue: loggingService },
        { provide: NotificationService, useValue: notificationService },
      ],
    });
    service = TestBed.inject(ReferenceCleanupService);
  });

  it('counts references across all services and degrades gracefully on errors', async () => {
    houseService.countCharacterReferences.and.returnValue([{ id: 'h1', name: 'House Stark' }]);
    castService.countCharacterInCasts.and.returnValue([{ id: 'c1', name: 'Cast 1' }]);
    pinboardService.countCharacterReferences.and.returnValue([{ id: 'p1', name: 'Pinboard 1' }]);
    plotBoardService.countCharacterReferences.and.resolveTo([{ id: 'plot.plotboard.md', name: 'plot' }]);
    promptService.countLinks.and.resolveTo([{ id: 'a/Mara.md', name: 'Mara' }]);

    expect(await service.countCharacterReferences('char-1')).toEqual({
      houses: [{ id: 'h1', name: 'House Stark' }],
      casts: [{ id: 'c1', name: 'Cast 1' }],
      pinboards: [{ id: 'p1', name: 'Pinboard 1' }],
      plotBoards: [{ id: 'plot.plotboard.md', name: 'plot' }],
      prompts: [{ id: 'a/Mara.md', name: 'Mara' }],
    });
    expect(await service.countDraftReferences('draft-1')).toEqual({ prompts: [{ id: 'a/Mara.md', name: 'Mara' }] });
    expect(await service.countLocationReferences('loc-1')).toEqual({ prompts: [{ id: 'a/Mara.md', name: 'Mara' }] });
    expect(promptService.countLinks.calls.allArgs()).toEqual([
      ['characters', 'char-1'], ['characters', 'draft-1'], ['locations', 'loc-1'],
    ]);

    // Prompt failure still counts other references.
    promptService.countLinks.and.rejectWith(new Error('no prompts folder'));
    const partial = await service.countCharacterReferences('char-1');
    expect(partial.houses).toEqual([{ id: 'h1', name: 'House Stark' }]);
    expect(partial.prompts).toEqual([]);

    // Non-prompt failure returns empty non-prompt arrays and logs.
    houseService.countCharacterReferences.and.throwError('Database error');
    const failed = await service.countCharacterReferences('char-1');
    expect(failed).toEqual({ houses: [], casts: [], pinboards: [], plotBoards: [], prompts: [] });
    expect(loggingService.error).toHaveBeenCalled();
  });

  it('removes and restores all character references including prompt links', async () => {
    const prompts = promptSnap('characters', 'char-1');
    promptService.removeLinks.and.resolveTo(prompts);
    promptService.restoreLinks.and.resolveTo({ restored: 1, skipped: [] });

    const snapshot = await service.removeCharacterReferences('char-1');
    expect(promptService.removeLinks).toHaveBeenCalledWith('characters', 'char-1');
    expect(snapshot.prompts).toEqual(prompts);
    for (const step of [
      metadataService.removeCharacterFromBookPovs,
      castService.removeCharacterFromCasts,
      houseService.removeCharacterFromHouses,
      pinboardService.removeCharacterConnections,
      plotBoardService.removeCharacterFromThreads,
    ]) {
      expect(step).toHaveBeenCalledWith('char-1');
    }

    const result = await service.restoreCharacterReferences(snapshot);
    expect(promptService.restoreLinks).toHaveBeenCalledWith(prompts);
    expect(result.restored).toBe(1);
  });

  it('draft cleanup only touches prompts', async () => {
    const prompts = promptSnap('characters', 'draft-1');
    promptService.removeLinks.and.resolveTo(prompts);

    const snapshot = await service.removeDraftReferences('draft-1');
    expect(snapshot.prompts).toEqual(prompts);
    expect(houseService.removeCharacterFromHouses).not.toHaveBeenCalled();
    expect(castService.removeCharacterFromCasts).not.toHaveBeenCalled();
  });

  it('aborts character, draft, and location cleanup before touching other services if prompt unlink fails', async () => {
    const failure = new Error('could not update prompt "Mara"');
    promptService.removeLinks.and.rejectWith(failure);

    await expectAsync(service.removeCharacterReferences('char-1')).toBeRejectedWith(failure);
    await expectAsync(service.removeDraftReferences('draft-1')).toBeRejectedWith(failure);
    await expectAsync(service.clearLocationReferences('loc-1')).toBeRejectedWith(failure);

    for (const step of [
      metadataService.removeCharacterFromBookPovs,
      castService.removeCharacterFromCasts,
      houseService.removeCharacterFromHouses,
      pinboardService.removeCharacterConnections,
      plotBoardService.removeCharacterFromThreads,
      houseService.clearLocationReferences,
    ]) {
      expect(step).not.toHaveBeenCalled();
    }
  });

  it('continues best-effort character cleanup when non-prompt steps fail and preserves partial House snapshots', async () => {
    castService.removeCharacterFromCasts.and.rejectWith(new Error('Cast error'));
    plotBoardService.removeCharacterFromThreads.and.rejectWith(new Error('Plot error'));
    const pinSnap = { characterId: 'char-1', removals: [{ pinboardId: 'p1', pinboardName: 'Board', nodes: [], edges: [] }] };
    const housePartial = {
      characterId: 'char-1',
      removals: [{
        houseId: 'h-ok', houseName: 'House Ok', characterIds: ['char-1'],
        leadership: [], currentLeadershipId: undefined, prunedReigns: [],
      }],
    };
    pinboardService.removeCharacterConnections.and.resolveTo(pinSnap as any);
    const houseError: any = Object.assign(new Error('mid-loop'), {
      partialSnapshot: housePartial,
      failedHouseNames: ['House Fail'],
    });
    houseService.removeCharacterFromHouses.and.rejectWith(houseError);

    const snapshot = await service.removeCharacterReferences('char-1');

    expect(metadataService.removeCharacterFromBookPovs).toHaveBeenCalledWith('char-1');
    expect(snapshot.houses).toEqual(housePartial as any);
    expect(snapshot.pinboards).toEqual(pinSnap as any);
    expect(loggingService.error).toHaveBeenCalledTimes(2);
    expect(loggingService.warn).toHaveBeenCalled();
    expect(notificationService.showWarning).toHaveBeenCalledWith(
      `Couldn't update the House "House Fail", so this link was left in place.`
    );
  });

  it('handles location cleanup, restore, errors, and partial House seat snapshots', async () => {
    const prompts = promptSnap('locations', 'loc-1');
    promptService.removeLinks.and.resolveTo(prompts);
    promptService.restoreLinks.and.resolveTo({
      restored: 0,
      skipped: [{ kind: 'prompt', id: 'a/Mara.md', label: 'Mara' }],
    });

    const snapshot = await service.clearLocationReferences('loc-1');
    expect(snapshot).toEqual({ locationId: 'loc-1', seats: [], prompts });
    const restored = await service.restoreLocationReferences(snapshot);
    expect(houseService.restoreLocationReferences).toHaveBeenCalledWith(snapshot);
    expect(restored.skipped).toEqual([{ kind: 'prompt', id: 'a/Mara.md', label: 'Mara' }]);

    // Plain House error logs and returns empty seats.
    houseService.clearLocationReferences.and.rejectWith(new Error('House error'));
    const failed = await service.clearLocationReferences('loc-1');
    expect(failed.seats).toEqual([]);
    expect(loggingService.error).toHaveBeenCalledTimes(1);

    // Partial House seat snapshot warns without logging error.
    loggingService.error.calls.reset();
    const partial = { locationId: 'loc-1', seats: [{ houseId: 'h1', houseName: 'House Ok', seatId: 'loc-1' }] };
    houseService.clearLocationReferences.and.rejectWith(
      Object.assign(new Error('mid-loop'), { partialSnapshot: partial, failedHouseNames: ['House Fail'] })
    );
    const partialResult = await service.clearLocationReferences('loc-1');
    expect(partialResult).toEqual({ ...partial, prompts });
    expect(notificationService.showWarning).toHaveBeenCalledWith(
      `Couldn't update the House "House Fail", so this link was left in place.`
    );
    expect(loggingService.error).not.toHaveBeenCalled();
  });
});
