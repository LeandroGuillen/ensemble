import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { WikiLinkRenameService } from './wiki-link-rename.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { ModalService } from './modal.service';
import { WikiLinkTargetsService } from './wiki-link-targets.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { buildWikiLinkTargets } from '../utils/wiki-links.utils';

describe('WikiLinkRenameService', () => {
  let service: WikiLinkRenameService;
  let electron: jasmine.SpyObj<ElectronService>;
  let modal: jasmine.SpyObj<ModalService>;
  let collections: any[];
  const old = { id: 'dess', name: 'Dess', relativePath: 'dess/dess.md', filePath: '/project/characters/dess/dess.md', content: '', aliases: ['The Lamplighter'] };
  const saved = () => ({ ...old, name: 'Dessir', filePath: '/project/characters/dessir/dessir.md', relativePath: 'dessir/dessir.md' });

  function setup(cols: any[]) {
    collections = cols;
    electron = jasmine.createSpyObj('ElectronService', ['readDirectoryRecursive', 'readFile', 'rewriteWikiLinks']);
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: [
      { relativePath: 'characters/other/other.md', absolutePath: '/project/characters/other/other.md' },
      { relativePath: 'characters/dessir/dessir.b1.md', absolutePath: '/project/characters/dessir/dessir.b1.md' },
      { relativePath: '.ensemble-trash/deleted.md', absolutePath: '/project/.ensemble-trash/deleted.md' },
    ] });
    electron.readFile.and.callFake(async (p: string) => ({
      success: true,
      content: p === saved().filePath ? '---\nid: dess\nname: Dessir\n---\nNotes'
        : '---\nthumbnail: "[[Dess]]"\n---\n[[Dess|witch]], [[characters/dess/dess#H]], [[The Lamplighter]], `[[Dess]]`',
    }));
    electron.rewriteWikiLinks.and.resolveTo({ success: true });
    modal = jasmine.createSpyObj('ModalService', ['confirmLinkRename', 'confirm']);
    modal.confirmLinkRename.and.resolveTo({ update: true, alias: false });
    modal.confirm.and.resolveTo(true);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ path: '/project', metadata: { settings: {} } }), getHousesFolder: () => 'houses' } },
      { provide: ModalService, useValue: modal },
      { provide: WikiLinkTargetsService, useValue: { targets$: () => of(buildWikiLinkTargets(collections)) } },
      { provide: CharacterService, useValue: { forceReloadCharacters: async () => {} } },
      { provide: LocationService, useValue: { forceReloadLocations: async () => {} } },
      { provide: HouseService, useValue: { loadHouses: async () => {} } },
    ] });
    service = TestBed.inject(WikiLinkRenameService);
  }

  it('batches inbound link rewrites, skips unchanged/declined/no-link/alias links, adds aliases, and rolls back batch errors', async () => {
    setup([{ folder: 'characters', route: 'character', singular: 'Character', targets: [old, { ...saved(), id: 'new', aliases: [] }] }]);

    // Unchanged name skips scan
    const saveSame = jasmine.createSpy('save').and.resolveTo(old);
    await service.run(old, old.name, 'character', saveSame);
    expect(electron.readDirectoryRecursive).not.toHaveBeenCalled();

    // Previews counts/paths, skips surviving alias & frontmatter & inline code
    await service.run(old, 'Dessir', 'character', async () => saved());
    expect(modal.confirmLinkRename).toHaveBeenCalledWith(jasmine.stringMatching('Update 4 links in 2 files'));
    const changes = electron.rewriteWikiLinks.calls.mostRecent().args[0];
    expect(changes[0].content).toContain('[[characters/dessir/dessir|witch]]');
    expect(changes[0].content).toContain('[[The Lamplighter]]');
    expect(changes[0].content).toContain('thumbnail: "[[Dess]]"');
    expect(changes[0].content).toContain('`[[Dess]]`');

    // Declined confirm and no-links perform no writes
    electron.rewriteWikiLinks.calls.reset();
    modal.confirmLinkRename.and.resolveTo({ update: false, alias: false });
    await service.run(old, 'Dessir', 'character', async () => saved());
    expect(electron.rewriteWikiLinks).not.toHaveBeenCalled();

    modal.confirmLinkRename.calls.reset();
    electron.readFile.and.resolveTo({ success: true, content: 'No links' });
    await service.run(old, 'Dessir', 'character', async () => saved());
    expect(modal.confirmLinkRename).not.toHaveBeenCalled();

    // Alias batch preserves another record's canonical name links; batch error leaves alias unset
    setup([{ folder: 'characters', route: 'character', singular: 'Character', targets: [old, { id: 'canonical', name: 'Dess', relativePath: 'c/c.md' }] }]);
    modal.confirmLinkRename.and.resolveTo({ update: true, alias: true });
    const aliased = await service.run(old, 'Dessir', 'character', async () => saved());
    expect((aliased as any).aliases).toContain('Dess');
    const aliasBatch = electron.rewriteWikiLinks.calls.mostRecent().args[0];
    expect(aliasBatch[0].content).toContain('[[Dess|witch]]');
    expect(aliasBatch[0].content).toContain('[[characters/dessir/dessir#H]]');

    electron.rewriteWikiLinks.and.resolveTo({ success: false, error: 'changed on disk' });
    const failed = { ...saved(), aliases: undefined };
    await expectAsync(service.run(old, 'Dessir', 'character', async () => failed)).toBeRejectedWithError('changed on disk');
    expect(failed.aliases).toBeUndefined();
  });

  it('warns before saving on alias/name conflicts across collections and supports cancelling', async () => {
    const self = { id: 'oren', name: 'Oren Vell', relativePath: 'oren/oren.md', filePath: '/project/characters/oren/oren.md', content: '', aliases: ['Old Oren'] };
    const other = { id: 'mara', name: 'Mara Vell', relativePath: 'mara/mara.md', aliases: ['The Lamplighter'] };
    const house = { id: 'h', name: 'House Lamp', relativePath: 'h/h.md', aliases: ['the lamplighter'] };
    setup([
      { folder: 'characters', route: 'character', singular: 'Character', targets: [self, other] },
      { folder: 'houses', route: 'house', singular: 'House', targets: [house] },
    ]);
    electron.readFile.and.resolveTo({ success: true, content: '---\nn: "[[The Lamplighter]]"\n---\n[[The Lamplighter]] [[The Lamplighter#P|her]] [[Mara Vell]]' });
    modal.confirmLinkRename.and.resolveTo({ update: false, alias: false });

    // Cancel aborts before save
    modal.confirm.and.resolveTo(false);
    const save = jasmine.createSpy('save').and.resolveTo({ ...self, name: 'The Lamplighter' });
    await expectAsync(service.run(self, 'The Lamplighter', 'character', save)).toBeRejectedWith(jasmine.objectContaining({ name: 'RenameCancelledError' }));
    expect(save).not.toHaveBeenCalled();

    // Own alias & unused name skip warning
    modal.confirm.calls.reset();
    modal.confirm.and.resolveTo(true);
    await service.run(self, 'Old Oren', 'character', async () => ({ ...self, name: 'Old Oren' }));
    await service.run(self, 'Someone New', 'character', async () => ({ ...self, name: 'Someone New' }));
    expect(modal.confirm).not.toHaveBeenCalled();

    // Multi-collection alias conflict warns before save; name conflict warns about ambiguity
    let warnedBeforeSave = false;
    await service.run(self, 'The Lamplighter', 'character', async () => { warnedBeforeSave = modal.confirm.calls.count() === 1; return { ...self, name: 'The Lamplighter' }; });
    expect(warnedBeforeSave).toBeTrue();
    expect(modal.confirm.calls.mostRecent().args[0]).toContain('Mara Vell (Character)');
    expect(modal.confirm.calls.mostRecent().args[0]).toContain('House Lamp (House)');

    await service.run(self, 'mara vell', 'character', async () => ({ ...self, name: 'mara vell' }));
    expect(modal.confirm.calls.mostRecent().args[0]).toContain('no longer resolve (ambiguous)');
  });
});
