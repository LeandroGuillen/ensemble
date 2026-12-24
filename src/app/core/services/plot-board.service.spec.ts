import { TestBed } from '@angular/core/testing';
import { PlotBoardService } from './plot-board.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { LoggingService } from './logging.service';
import { Project } from '../interfaces/project.interface';

describe('PlotBoardService', () => {
  let service: PlotBoardService;
  let electron: jasmine.SpyObj<ElectronService>;
  let project: Project;
  let logging: jasmine.SpyObj<LoggingService>;
  const P = '/test/project';
  const thread = (id: string, name: string, characters: string[] = [], color = '#000000') => ({ id, name, characters, color, books: [] });
  const toRaw = (threads: ReturnType<typeof thread>[]) => `---\n${JSON.stringify({ threads }, null, 2)}\n---\n\n| Thread |\n|--------|\n`;

  beforeEach(() => {
    electron = jasmine.createSpyObj('ElectronService', ['readDirectoryRecursive', 'readFile', 'writeFileAtomic']);
    logging = jasmine.createSpyObj('LoggingService', ['error', 'warn']);
    project = { path: P, metadata: { projectName: 'T', version: '1', categories: [], tags: [], books: [], pinboards: [],
      settings: { defaultCategory: 'main', characterStyles: [{ id: 'default', name: 'Default' }], defaultCharacterStyle: 'default' } } };
    TestBed.configureTestingModule({ providers: [
      PlotBoardService,
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { getCurrentProject: () => project } },
      { provide: LoggingService, useValue: logging },
    ] });
    service = TestBed.inject(PlotBoardService);
  });

  it('skips read-only saves, counts character references, and removes characters from affected boards despite write failures', async () => {
    project.readOnly = true;
    service.setCurrentRelativePath('story.pinboard.md');
    await service.savePlotBoard({ threads: [], rows: [], cells: {}, cellMeta: {} });
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    project.readOnly = false;

    const b1 = toRaw([thread('t1', 'T1', ['c1', 'c2']), thread('t2', 'T2', ['c3'])]);
    const b2 = toRaw([thread('t3', 'T3', ['c3', 'c4'])]);
    const setup = (files: Record<string, string>) => {
      electron.readDirectoryRecursive.and.resolveTo(
        { success: true, files: Object.keys(files).map(r => ({ relativePath: r, absolutePath: `${P}/${r}` })) },
      );
      electron.readFile.and.callFake(async (p: string) => {
        const k = Object.keys(files).find(f => p.includes(f));
        return k ? { success: true, content: files[k] } : { success: false };
      });
    };

    setup({ 'arc1.plotboard.md': b1, 'arc2.plotboard.md': b2 });
    expect(await service.countCharacterReferences('c1')).toEqual([{ id: 'arc1.plotboard.md', name: 'arc1' }]);
    setup({ 'arc2.plotboard.md': b2 });
    expect(await service.countCharacterReferences('c1')).toEqual([]);

    setup({ 'arc1.plotboard.md': b1, 'arc2.plotboard.md': b2 });
    electron.writeFileAtomic.and.resolveTo({ success: true });
    await service.removeCharacterFromThreads('c1');
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(1);
    expect(service.parseFile(electron.writeFileAtomic.calls.first().args[1]).threads.map(t => t.characters)).toEqual([['c2'], ['c3']]);

    electron.writeFileAtomic.calls.reset();
    setup({ 'b1.plotboard.md': b1, 'b2.plotboard.md': b1 });
    electron.writeFileAtomic.and.returnValues(Promise.resolve({ success: false, error: 'EIO' }), Promise.resolve({ success: true }));
    await service.removeCharacterFromThreads('c1');
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(2);
    expect(logging.error).toHaveBeenCalledWith(jasmine.stringContaining('b1.plotboard.md'), jasmine.any(String));
  });

  it('finds boards of both names in one scan, sorted, and nothing when the scan fails', async () => {
    electron.readDirectoryRecursive.and.resolveTo({ success: true, files: ['b/Two.plotboard.md', 'a\\one.pinboard.md'].map(r => ({ relativePath: r, absolutePath: `${P}/${r}` })) });
    expect(await service.discoverPlotboardFiles()).toEqual(['a/one.pinboard.md', 'b/Two.plotboard.md']);
    expect(electron.readDirectoryRecursive).toHaveBeenCalledOnceWith(P, '*.{pinboard,plotboard}.md', { skipHiddenFolders: true });
    electron.readDirectoryRecursive.and.resolveTo({ success: false, error: 'EACCES', files: [] });
    expect(await service.discoverPlotboardFiles()).toEqual([]);
  });

  it('round-trips board structure, cellMeta, escaping, reordered legacy columns, and duplicate thread names', () => {
    const id1 = service.generateThreadId('New Thread', []);
    const id2 = service.generateThreadId('New Thread', [thread(id1, 'New Thread')]);
    expect(id2).not.toBe(id1);
    expect(service.uniqueThreadName('New Thread', [thread('a', 'New Thread'), thread('b', 'New Thread 2')])).toBe('New Thread 3');

    const board = {
      threads: [thread(id1, 'X', ['a'], '#111111'), thread('b', 'Y', [], '#222222'), thread(id2, 'X')],
      rows: [{ name: 'Ch 1' }, { name: 'Ch 2' }],
      cells: { '0': { [id1]: 'stay | go', b: 'back\\slash', [id2]: 'line1\nline2' }, '1': { [id2]: 'trailing \\\\' } },
      cellMeta: { '0': { [id1]: { icon: '★', color: '#111111' }, [id2]: { color: '#ff0000' } } },
    };
    const parsed = service.parseFile(service.generateFile(board as any));
    expect(parsed.threads.map(t => [t.name, t.color])).toEqual([['X', '#111111'], ['Y', '#222222'], ['X', '#000000']]);
    expect(parsed.cells).toEqual(board.cells);
    expect(parsed.cellMeta).toEqual(board.cellMeta as any);

    for (const tricky of ['literal \\| pipe', 'trailing \\', '| edges |']) {
      const b = { threads: [thread('a', tricky)], rows: [{ name: tricky }], cells: { '0': { a: tricky } }, cellMeta: {} };
      const p = service.parseFile(service.generateFile(b as any));
      expect([p.threads[0].name, p.rows[0].name, p.cells['0']['a']]).toEqual([tricky, tricky, tricky]);
    }

    const legacy = '---\nthreads:\n  - id: main\n    name: Main\n    characters: []\n  - id: sub\n    name: Sub\n    characters: []\n---\n\n|| Sub | Main |\n|---|---|---|\n| Ch 1 | Storm<br>hits | Ana |\n';
    expect(service.parseFile(legacy).cells).toEqual({ '0': { sub: 'Storm\nhits', main: 'Ana' } });
  });
});
