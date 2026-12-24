import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { BackstageService } from './backstage.service';

describe('BackstageService name list descriptions', () => {
  it('parses, saves, updates, and clears descriptions across heading formats', async () => {
    const electron = { writeFileAtomic: jasmine.createSpy().and.resolveTo({ success: true }) };
    const service = TestBed.runInInjectionContext(() => new BackstageService(
      electron as any,
      { currentProject$: of(null), getNamesFilePath: () => '/project/names.md' } as any,
      { error: jasmine.createSpy() } as any,
    ));

    expect((service as any).parseNameListsMarkdown(
      '## Coastal names\n\nNames from the coast.\nA second line.\n\nAnother paragraph.\n\n- Mira\n\t- A sailor\n- Tavi\n',
    )).toEqual([{
      title: 'Coastal names',
      description: 'Names from the coast.\nA second line.\n\nAnother paragraph.',
      names: [{ name: 'Mira', notes: '\tA sailor' }, { name: 'Tavi', notes: undefined }],
    }]);

    for (const heading of ['#', '##']) {
      const lists = (service as any).parseNameListsMarkdown(`${heading} Original\n\n- Mira\n`);
      expect(lists[0]).toEqual({ title: 'Original', description: undefined, names: [{ name: 'Mira', notes: undefined }] });
    }

    await service.addNameList({ title: 'Coastal names', description: 'Names from the coast.', names: [{ name: 'Mira', notes: '\tA sailor' }] });
    await service.addNameList({ title: 'Unused ideas', description: 'Still collecting.', names: [] });
    await service.updateNameList(0, { description: 'Coastal families.\n\nPassed down through generations.' });
    const updated = electron.writeFileAtomic.calls.mostRecent().args[1];
    expect(updated).toContain('## Coastal names\n\nCoastal families.\n\nPassed down through generations.\n\n- Mira\n\t- A sailor');
    expect((service as any).parseNameListsMarkdown(updated)).toEqual(service.getNameLists());

    await service.updateNameList(0, { description: undefined });
    const cleared = electron.writeFileAtomic.calls.mostRecent().args[1];
    expect(cleared).toContain('## Coastal names\n\n- Mira\n\t- A sailor\n');
    expect((service as any).parseNameListsMarkdown(cleared)[0].description).toBeUndefined();
  });
});
