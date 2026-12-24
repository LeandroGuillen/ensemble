import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { MetadataService } from './metadata.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { CastService } from './cast.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { Project, ProjectMetadata } from '../interfaces/project.interface';
import { bookPageSuffix } from '../utils/book-display.utils';

describe('MetadataService', () => {
  let service: MetadataService;
  let electronService: jasmine.SpyObj<ElectronService>;
  let projectService: jasmine.SpyObj<ProjectService>;
  let project$: BehaviorSubject<Project | null>;

  const createValidMetadata = (): ProjectMetadata => ({
    projectName: 'Test Project',
    version: '1.0.0',
    categories: [{ id: 'main-character', name: 'Main Character', color: '#FF0000' }],
    tags: [{ id: 'magic-user', name: 'Magic User', color: '#0000FF' }],
    casts: [],
    books: [],
    settings: { defaultCategory: 'main-character' },
  });

  const setProject = (metadata: ProjectMetadata = createValidMetadata()): Project => {
    const project: Project = { path: '/test/project', metadata };
    projectService.getCurrentProject.and.returnValue(project);
    project$.next(project);
    return project;
  };

  beforeEach(() => {
    project$ = new BehaviorSubject<Project | null>(null);
    electronService = jasmine.createSpyObj('ElectronService', [
      'isElectron', 'readDirectoryRecursive', 'readFile', 'writeFile', 'writeFileAtomic', 'stageForTrash',
    ]);
    projectService = jasmine.createSpyObj('ProjectService', [
      'getCurrentProject', 'updateMetadata', 'getCharactersFolderPath', 'getLocationsFolderPath', 'getHousesFolderPath',
    ], { currentProject$: project$ });

    projectService.updateMetadata.and.resolveTo();
    projectService.getCharactersFolderPath.and.returnValue('/test/project/characters');
    projectService.getLocationsFolderPath.and.returnValue('/test/project/locations');
    projectService.getHousesFolderPath.and.returnValue('/test/project/houses');
    electronService.readDirectoryRecursive.and.resolveTo({ success: true, files: [] });

    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        { provide: ElectronService, useValue: electronService },
        { provide: ProjectService, useValue: projectService },
        { provide: CastService, useValue: jasmine.createSpyObj('CastService', ['createCast', 'updateCast', 'deleteCast']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
      ],
    });
    service = TestBed.inject(MetadataService);
    setProject();
  });

  it('loads, reads, validates, and saves metadata', async () => {
    expect(service.getCurrentMetadata()?.projectName).toBe('Test Project');
    expect((await service.loadMetadata('/test/project')).projectName).toBe('Test Project');
    await expectAsync(service.loadMetadata('/different/path')).toBeRejected();

    const valid = createValidMetadata();
    await service.saveMetadata(valid);
    expect(projectService.updateMetadata).toHaveBeenCalledWith(valid);

    const invalid: any = { ...valid, projectName: '' };
    await expectAsync(service.saveMetadata(invalid)).toBeRejected();

    projectService.getCurrentProject.and.returnValue(null);
    project$.next(null);
    expect(service.getCurrentMetadata()).toBeNull();
    await expectAsync(service.loadMetadata('/test/project')).toBeRejected();
    await expectAsync(service.saveMetadata(valid)).toBeRejected();
  });

  it('manages categories, preserves legacy folder settings, and reuses renamed category names safely', async () => {
    const color = '#123456';
    const meta = createValidMetadata();
    meta.categories[0] = { ...meta.categories[0], folderMode: 'specify', folderPath: 'heroes' };
    meta.categories.push(
      { id: 'supporting', name: 'Secondary', color },
      { id: 'supporting-2', name: 'Recurring', color }
    );
    setProject(meta);

    expect(service.getCategories()[0].id).toBe('main-character');
    const renamed = await service.updateCategory('main-character', { name: 'Lead' });
    expect(renamed).toEqual({ ...meta.categories[0], name: 'Lead' });
    expect(service.getSettings()?.defaultCategory).toBe('main-character');

    // Reusing old name gets a fresh ID; numeric suffix avoids occupied IDs; duplicates & missing IDs fail.
    const reused = await service.addCategory({ name: 'Main Character', color });
    expect(reused.id).not.toBe('main-character');
    expect(electronService.writeFileAtomic).not.toHaveBeenCalled();

    const supporting = await service.addCategory({ name: 'Supporting', color });
    expect(supporting.id).toBe('supporting-3');
    await expectAsync(service.addCategory({ name: 'lead', color })).toBeRejectedWithError(/Category.*Lead.*already exists/);
    await expectAsync(service.addCategory({ name: 'SUPPORTING', color })).toBeRejectedWithError(/Category.*Supporting.*already exists/);
    await expectAsync(service.updateCategory('non-existent', { name: 'X' })).toBeRejected();
    await expectAsync(service.removeCategory('main-character')).toBeRejected();

    await service.removeCategory('supporting-3');
    expect(service.getCategories().find(c => c.id === 'supporting-3')).toBeUndefined();
  });

  it('manages tags (including accented IDs) and reuses renamed tag names safely', async () => {
    expect(service.getTags()[0].id).toBe('magic-user');
    const accented = await service.addTag({ name: 'Ceós', color: '#FFFF00' });
    expect(accented.id).toBe('ceós');

    await service.updateTag('magic-user', { name: 'Mage' });
    const reused = await service.addTag({ name: 'Magic User', color: '#123456' });
    expect(reused.id).not.toBe('magic-user');
    expect(service.getTags().find(t => t.id === 'magic-user')?.name).toBe('Mage');
    expect(electronService.writeFileAtomic).not.toHaveBeenCalled();

    await expectAsync(service.updateTag(reused.id, { name: 'MAGE' })).toBeRejectedWithError(/Tag.*Mage.*already exists/);
    await expectAsync(service.updateTag('non-existent', { name: 'X' })).toBeRejected();

    await service.removeTag('ceós');
    expect(service.getTags().find(t => t.id === 'ceós')).toBeUndefined();
  });

  it('reuses series and saga names after rename without disturbing child placements', async () => {
    const color = '#123456';
    const series = await service.addSeries({ name: 'High Seas' });
    const saga = await service.addSaga({ name: 'First Voyage', seriesId: series.id });
    await service.addBook({ name: 'Departure', color, sagaId: saga.id });

    const renamedSeries = await service.updateSeries(series.id, { name: 'Open Seas' });
    const addedSeries = await service.addSeries({ name: 'High Seas' });
    expect(renamedSeries.id).toBe(series.id);
    expect(addedSeries.id).not.toBe(series.id);
    expect(service.getCurrentMetadata()?.sagas?.[0].seriesId).toBe(series.id);
    expect(service.getBooks()[0].seriesId).toBe(series.id);
    await expectAsync(service.updateSeries(addedSeries.id, { name: 'OPEN SEAS' })).toBeRejectedWithError(/Series.*Open Seas.*already exists/);

    const renamedSaga = await service.updateSaga(saga.id, { name: 'Maiden Voyage' });
    const addedSaga = await service.addSaga({ name: 'First Voyage', seriesId: series.id });
    expect(renamedSaga.id).toBe(saga.id);
    expect(addedSaga.id).not.toBe(saga.id);
    expect(service.getBooks()[0].sagaId).toBe(saga.id);
    await expectAsync(service.addSaga({ name: 'MAIDEN VOYAGE', seriesId: series.id })).toBeRejectedWithError(/Saga.*Maiden Voyage.*already exists/);
  });

  it('manages books, reuses old codes/titles with distinct IDs/suffixes, and blocks notes-file slug clashes', async () => {
    const color = '#123456';

    // Code reuse keeps original ID and gives new book a separate ID & suffix.
    const b1 = await service.addBook({ name: 'Departure', code: 'B1', color });
    const renamedCode = await service.updateBook(b1.id, { code: 'B2' });
    const reusedCode = await service.addBook({ name: 'Return', code: 'B1', color });
    expect(renamedCode.id).toBe(b1.id);
    expect(reusedCode.id).not.toBe(b1.id);
    expect(bookPageSuffix(renamedCode)).toBe('b2');
    expect(bookPageSuffix(reusedCode)).toBe('b1');
    await expectAsync(service.addBook({ name: 'Third', code: 'b1', color })).toBeRejectedWithError(/Book code 'b1'.*Return/);

    // Codeless book title colliding with another book's code gets a free suffix.
    const codelessClash = await service.addBook({ name: 'B2', color });
    expect(bookPageSuffix(codelessClash)).not.toBe(bookPageSuffix(renamedCode));

    // Codeless title reuse keeps original suffix and gives new book a separate suffix.
    const orig = await service.addBook({ name: 'Voyage', color });
    const renamedTitle = await service.updateBook(orig.id, { name: 'Outbound' });
    const reusedTitle = await service.addBook({ name: 'Voyage', color });
    expect(renamedTitle.id).toBe(orig.id);
    expect(reusedTitle.id).not.toBe(orig.id);
    expect(bookPageSuffix(renamedTitle)).toBe(bookPageSuffix(orig));
    expect(bookPageSuffix(reusedTitle)).not.toBe(bookPageSuffix(orig));
    await expectAsync(service.addBook({ name: 'VOYAGE', color })).toBeRejectedWithError(/Book.*Voyage.*already exists/);

    // Slug-clashing book codes are rejected by addBook, updateBook, and assertBookCodeAvailable.
    const withBooks = (books: any[]) => {
      const meta = createValidMetadata();
      meta.books = books;
      setProject(meta);
      projectService.updateMetadata.calls.reset();
    };
    for (const [existing, candidate] of [['lc1', 'LC1.'], ['B1', 'B.1'], ['A1', 'Á1'], ['n23', 'N23!']]) {
      if (candidate !== 'Á1') {
        withBooks([{ id: 'one', name: 'One', code: existing, color: '#000' }]);
        await expectAsync(service.addBook({ name: 'Two', code: candidate, color: '#111' })).toBeRejectedWithError(/would share character notes files/);
        expect(projectService.updateMetadata).not.toHaveBeenCalled();
      }
      withBooks([{ id: 'one', name: 'One', code: existing, color: '#000' }, { id: 'two', name: 'Two', code: 'zz9', color: '#111' }]);
      await expectAsync(service.updateBook('two', { code: candidate })).toBeRejectedWithError(/would share character notes files/);
      expect(projectService.updateMetadata).not.toHaveBeenCalled();
    }

    // Code matching the id-based suffix of a codeless book is rejected.
    withBooks([{ id: 'lc1', name: 'LC1', color: '#000' }, { id: 'other', name: 'Other', code: 'zz9', color: '#111' }]);
    await expectAsync(service.updateBook('other', { code: 'LC1.' })).toBeRejectedWithError(/would share character notes files \(\*\.lc1\.md\)/);

    // assertBookCodeAvailable + allowing own code and distinct codes.
    withBooks([{ id: 'one', name: 'One', code: 'lc1', color: '#000' }, { id: 'two', name: 'Two', code: 'lc2', color: '#111' }]);
    expect(() => service.assertBookCodeAvailable('two', 'lc1')).toThrowError(/already used by another book/);
    expect(() => service.assertBookCodeAvailable('two', 'LC1.')).toThrowError(/would share character notes files/);
    expect(() => service.assertBookCodeAvailable('two', 'tb')).not.toThrow();
    expect(() => service.assertBookCodeAvailable('two', '')).not.toThrow();
    expect(projectService.updateMetadata).not.toHaveBeenCalled();
    await expectAsync(service.updateBook('one', { code: 'LC1', name: 'One again' })).toBeResolved();
    await expectAsync(service.addBook({ name: 'Three', code: 'lc3', color: '#222' })).toBeResolved();
  });

  describe('file cleanup on removeBook, removeTag, and removeCategory', () => {
    const C = '/test/project/characters';
    const L = '/test/project/locations';
    const H = '/test/project/houses';
    let files: Map<string, string>;
    let staged: string[];

    beforeEach(() => {
      staged = [];
      files = new Map([
        [`${C}/mara/mara.md`, [
          '---', 'id: mara', 'name: Mara', 'category: main-character',
          'tags:', '  - magic-user', '  - tide-touched',
          'books:', '  - lc1', '  - lc2',
          'bookCategories:', '  lc1: antagonist', '  lc2: main-character',
          'bookTags:', '  lc1:', '    - magic-user', '    - tide-touched', '  lc2:', '    - tide-touched',
          'thumbnails:', '  default: "[[img/mara.jpg]]"',
          'bookThumbnails:', '  lc1:', '    default: "[[img/mara-lc1.jpg]]"', '  lc2:', '    default: "[[img/mara-lc2.jpg]]"',
          '---', '', 'Mara body.',
        ].join('\n')],
        [`${C}/mara/mara.lc1.md`, 'Notes lc1 tide-touched antagonist.'],
        [`${C}/mara/mara.lc2.md`, 'Notes lc2.'],
        [`${C}/@drafts/saffi/saffi.md`, '---\nid: saffi\nname: Saffi\nbooks:\n  - lc2\nbookCategories:\n  lc2: antagonist\n---\n\nDraft.'],
        [`${C}/@drafts/saffi/saffi.lc2.md`, 'Draft notes lc2.'],
        [`${C}/_legacy-olm.md`, '---\nname: Olm\nbooks:\n  - lc2\n---\n\nLegacy.'],
        [`${C}/_legacy-olm-lc2.md`, 'Legacy notes lc2.'],
        [`${C}/plain/plain.md`, '---\nid: plain\nname: Plain\ncategory: main-character\n---\n\nPlain.'],
        [`${L}/coast/_lighthouse.md`, '---\nid: lighthouse\nname: Lighthouse\nbooks:\n  - lc1\n  - lc2\n---\n\nLight.'],
        [`${L}/_harbor.md`, '---\nid: harbor\nname: Harbor\nbooks:\n  - lc1\n---\n\nHarbor.'],
        [`${H}/vell/vell.md`, '---\ntype: house\nid: house-vell\nname: House Vell\ncharacterIds:\n  - mara\nleadership:\n  - id: reign-1\n    characterIds:\n      - mara\n    period: ""\n    books:\n      - lc1\n      - lc2\n    notes: ""\n---\n\nHistory.'],
      ]);

      electronService.readDirectoryRecursive.and.callFake(async (dir: string, pattern: string) => ({
        success: true,
        files: [...files.keys()]
          .filter(p => p.startsWith(`${dir}/`))
          .filter(p => {
            const name = p.slice(p.lastIndexOf('/') + 1);
            return pattern === '_*.md' ? name.startsWith('_') && name.endsWith('.md') : name.endsWith('.md');
          })
          .map(p => ({ relativePath: p.slice(dir.length + 1), absolutePath: p })),
      }));
      electronService.readFile.and.callFake(async p =>
        files.has(p) ? { success: true, content: files.get(p)! } : { success: false, error: 'ENOENT' }
      );
      electronService.writeFileAtomic.and.callFake(async (p, content) => { files.set(p, content); return { success: true }; });
      electronService.stageForTrash.and.callFake(async (_project, p) => {
        staged.push(p);
        files.delete(p);
        return { success: true, token: `t${staged.length}` };
      });

      const meta = createValidMetadata();
      meta.categories.push({ id: 'antagonist', name: 'Antagonist', color: '#000' });
      meta.tags.push({ id: 'tide-touched', name: 'Tide Touched', color: '#0FF' });
      meta.books = [
        { id: 'b1', name: 'Book One', code: 'lc1', color: '#F00' },
        { id: 'lc2', name: 'Book Two', code: 'LC2', color: '#0F0' },
      ];
      setProject(meta);
    });

    it('removeBook stages book notes to trash, strips book overrides from characters/locations/houses, and allows clean code reuse', async () => {
      await service.removeBook('lc2');

      expect(staged.sort()).toEqual([
        `${C}/@drafts/saffi/saffi.lc2.md`,
        `${C}/_legacy-olm-lc2.md`,
        `${C}/mara/mara.lc2.md`,
      ]);
      expect(electronService.stageForTrash).toHaveBeenCalledWith(
        '/test/project', `${C}/mara/mara.lc2.md`, jasmine.objectContaining({ kind: 'book-page', recordId: 'lc2' })
      );
      expect(files.get(`${C}/mara/mara.lc1.md`)).toBe('Notes lc1 tide-touched antagonist.');

      const recreated = await service.addBook({ name: 'New Book Two', code: 'LC2', color: '#0F0' });
      expect(recreated.id).toBe('lc2');
      expect(files.has(`${C}/mara/mara.${bookPageSuffix(recreated)}.md`)).toBeFalse();

      const mara = files.get(`${C}/mara/mara.md`)!;
      expect(mara).not.toContain('lc2');
      expect(mara).not.toContain('mara-lc2.jpg');
      expect(mara).toContain('mara-lc1.jpg');
      expect(mara).toMatch(/books:\s*\n\s*- lc1/);
      expect(mara).toContain('Mara body.');
      expect(files.get(`${C}/@drafts/saffi/saffi.md`)).not.toContain('lc2');
      expect(files.get(`${C}/_legacy-olm.md`)).not.toContain('lc2');

      // Locations & Houses cleaned; untouched files skipped.
      expect(files.get(`${L}/coast/_lighthouse.md`)!).not.toContain('lc2');
      expect(files.get(`${L}/coast/_lighthouse.md`)!).toMatch(/books:\s*\n\s*- lc1/);
      expect(electronService.writeFileAtomic).not.toHaveBeenCalledWith(`${L}/_harbor.md`, jasmine.anything());
      expect(files.get(`${H}/vell/vell.md`)!).not.toContain('lc2');
      expect(files.get(`${H}/vell/vell.md`)!).toContain('reign-1');
    });

    it('removeTag and removeCategory strip overrides across characters and drafts without touching notes or unaffected files', async () => {
      await service.removeTag('tide-touched');
      let mara = files.get(`${C}/mara/mara.md`)!;
      expect(mara).not.toContain('tide-touched');
      expect(mara).toMatch(/tags:\s*\n\s*- magic-user/);
      expect(mara).toMatch(/bookTags:\s*\n\s*lc1:\s*\n\s*- magic-user/);
      expect(mara).not.toMatch(/lc2:\s*\n\s*-/);
      expect(files.get(`${C}/mara/mara.lc1.md`)).toBe('Notes lc1 tide-touched antagonist.');
      expect(electronService.writeFileAtomic).not.toHaveBeenCalledWith(`${C}/plain/plain.md`, jasmine.anything());

      await service.removeCategory('antagonist');
      mara = files.get(`${C}/mara/mara.md`)!;
      expect(mara).not.toContain('antagonist');
      expect(mara).toMatch(/bookCategories:\s*\n\s*lc2: main-character/);
      const draft = files.get(`${C}/@drafts/saffi/saffi.md`)!;
      expect(draft).not.toContain('antagonist');
      expect(draft).not.toContain('bookCategories');
      expect(electronService.writeFileAtomic).not.toHaveBeenCalledWith(`${C}/plain/plain.md`, jasmine.anything());
    });

    it('touches no files when saving metadata fails on removeBook, removeTag, or removeCategory', async () => {
      projectService.updateMetadata.and.rejectWith(new Error('disk full'));

      await expectAsync(service.removeBook('lc2')).toBeRejected();
      await expectAsync(service.removeTag('tide-touched')).toBeRejected();
      await expectAsync(service.removeCategory('antagonist')).toBeRejected();

      expect(electronService.writeFileAtomic).not.toHaveBeenCalled();
      expect(electronService.stageForTrash).not.toHaveBeenCalled();
    });
  });

  it('reads and updates settings and rejects unknown defaultCategory', async () => {
    expect(service.getSettings()?.defaultCategory).toBe('main-character');
    expect((await service.updateSettings({ charactersFolder: 'personajes' })).charactersFolder).toBe('personajes');
    await expectAsync(service.updateSettings({ defaultCategory: 'non-existent' })).toBeRejected();
  });
});
