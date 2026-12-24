import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { Command, CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { KnowledgeCommandService } from './knowledge-command.service';
import { KnowledgeNote, KnowledgeService } from './knowledge.service';
import { ProjectWriteProtectionService } from './project-write-protection.service';

describe('KnowledgeCommandService', () => {
  let service: KnowledgeCommandService;
  let palette: CommandPaletteService;
  let protection: ProjectWriteProtectionService;
  let router: jasmine.SpyObj<Router>;
  let notes$: BehaviorSubject<KnowledgeNote[]>;
  let commands: Command[];

  beforeEach(() => {
    notes$ = new BehaviorSubject<KnowledgeNote[]>([
      {
        id: 'magic/wick-binding.md',
        filePath: '/p/worldbuilding/magic/wick-binding.md',
        name: 'Wick Binding',
        type: 'Magic',
        typeFolder: 'magic',
        subPath: '',
        folderPath: 'magic',
        body: 'Costly magic.',
        books: [],
        raw: '# Wick Binding\n\nCostly magic.\n',
        hasFrontmatter: false,
        nameSource: 'heading',
      },
    ]);
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);

    TestBed.configureTestingModule({
      providers: [
        KnowledgeCommandService,
        {
          provide: KnowledgeService,
          useValue: {
            notes$: notes$.asObservable(),
            getSnapshot: () => notes$.value,
          },
        },
        { provide: Router, useValue: router },
      ],
    });

    service = TestBed.inject(KnowledgeCommandService);
    palette = TestBed.inject(CommandPaletteService);
    protection = TestBed.inject(ProjectWriteProtectionService);
    commands = [];
    palette.commands$.subscribe((value) => (commands = value));
  });

  it('publishes Go to Knowledge, New knowledge note, and one entry per note', () => {
    service.activate();
    expect(commands.map((c) => c.label)).toEqual([
      'Go to Knowledge',
      'New knowledge note',
      'Wick Binding',
    ]);

    commands.find((c) => c.id === 'knowledge-magic/wick-binding.md')!.action();
    expect(router.navigate).toHaveBeenCalledWith(['/knowledge/note'], {
      queryParams: { path: 'magic/wick-binding.md' },
    });

    commands.find((c) => c.id === 'new-knowledge-note')!.action();
    expect(router.navigate).toHaveBeenCalledWith(['/knowledge'], { queryParams: { new: '1' } });
  });

  it('hides New knowledge note in read-only projects and clears on deactivate', () => {
    protection.readOnlyPath = '/read-only';
    service.activate();
    expect(commands.map((c) => c.id)).not.toContain('new-knowledge-note');
    expect(commands.map((c) => c.id)).toContain('view-knowledge');

    service.deactivate();
    expect(commands).toEqual([]);
  });
});
