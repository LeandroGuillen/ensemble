import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AddConceptCommandService } from '../../core/services/add-concept-command.service';
import { AddNameCommandService } from '../../core/services/add-name-command.service';
import { BackstageService } from '../../core/services/backstage.service';
import { CharacterCommandService } from '../../core/services/character-command.service';
import { CharacterDuplicateService } from '../../core/services/character-duplicate.service';
import { CharacterEditDialogService } from '../../core/services/character-edit-dialog.service';
import { CharacterPickerService } from '../../core/services/character-picker.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseCommandService } from '../../core/services/house-command.service';
import { HouseService } from '../../core/services/house.service';
import { LocationCommandService } from '../../core/services/location-command.service';
import { LocationService } from '../../core/services/location.service';
import { LoggingService } from '../../core/services/logging.service';
import { MetadataHelperService } from '../../core/services/metadata-helper.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { CommandPaletteComponent } from './command-palette.component';
import { Command, CommandPaletteService } from './command-palette.service';

describe('CommandPaletteComponent', () => {
  it('supports ARIA combobox/listbox, keyboard nav, live sources, and scoped single-source mode', fakeAsync(() => {
    const ran: string[] = [];
    TestBed.configureTestingModule({ imports: [CommandPaletteComponent] });
    const service = TestBed.inject(CommandPaletteService);
    service.replaceGroup('Test', [
      { id: 'a', label: 'Mara Vell', action: () => ran.push('a') },
      { id: 'b', label: 'Mara Vell (Lore)', action: () => ran.push('b') },
      { id: 'c', label: 'Oren Vell', action: () => ran.push('c') },
    ]);
    const fixture = TestBed.createComponent(CommandPaletteComponent);
    const root: HTMLElement = fixture.nativeElement;
    const render = () => { fixture.componentRef.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
    const key = (k: string) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); document.dispatchEvent(e); render(); return e; };
    const opener = document.body.appendChild(document.createElement('button'));
    try {
      fixture.detectChanges();
      opener.focus(); service.open(); render(); tick();
      const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(input.getAttribute('aria-controls')).toBe(root.querySelector('[role="listbox"]')!.id);
      expect(document.activeElement).toBe(input);

      input.value = 'mara'; input.dispatchEvent(new Event('input')); render();
      expect(root.querySelector('[role="status"]')?.textContent?.trim()).toBe('2 results');
      expect(key('ArrowDown').defaultPrevented).toBeTrue();
      expect(key('Tab').defaultPrevented).toBeTrue();
      key('Enter'); tick();
      expect(ran).toEqual(['b']);

      const remove = service.addSource({ search: q => [{ id: 'p1', label: `Meets ${q}`, highlights: [[6, 6 + q.length]], section: 'Plan', badges: ['TODO'], action: () => {} }] });
      opener.focus(); service.open(); render(); tick();
      fixture.componentInstance.searchQuery = 'mara'; fixture.componentInstance.onSearchChange(); render();
      expect(root.querySelector('mark')?.textContent).toBe('mara');
      expect(root.querySelector('.command-badge')?.textContent).toBe('TODO');
      key('Escape'); tick();
      expect(document.activeElement).toBe(opener);
      remove();

      service.openSource({ placeholder: 'Search plan', hints: [{ query: '!todo', label: 'TODOs' }], search: q => [{ id: 'x', label: `Only ${q}`, action: () => {} }] });
      render(); tick();
      root.querySelector<HTMLButtonElement>('.command-hints button')!.click(); render();
      expect(root.querySelector('.command-label')?.textContent).toBe('Only !todo');
      key('Escape'); service.open(); render();
      expect(root.querySelectorAll('[role="option"]').length).toBe(3);
      flush();
    } finally {
      service.close(); opener.remove();
    }
  }));

  it('hides and blocks mutating commands in read-only projects and restores them when writable', async () => {
    const mutating = ['new-character', 'duplicate-character', 'new-location', 'new-house', 'add-concept', 'add-name'];
    const refs = new BehaviorSubject<any[]>([{ id: 'mara', name: 'Mara', category: 'main', tags: [], books: [] }]);
    const edit = jasmine.createSpyObj('CharacterEditDialogService', ['openCreate', 'openEdit']);
    TestBed.configureTestingModule({ providers: [
      { provide: CharacterService, useValue: { getReferenceCharacters: () => refs, getReferenceCharactersSnapshot: () => refs.value, getCachedThumbnail: () => null, loadThumbnailsForCharacters: () => Promise.resolve() } },
      { provide: LocationService, useValue: { getLocations: () => new BehaviorSubject([]), getLocationsSnapshot: () => [], loadThumbnailsForLocations: () => Promise.resolve() } },
      { provide: HouseService, useValue: { houses$: new BehaviorSubject([]), getSnapshot: () => [] } },
      { provide: CharacterEditDialogService, useValue: edit },
      { provide: CharacterPickerService, useValue: jasmine.createSpyObj('CharacterPickerService', ['pick']) },
      { provide: MetadataHelperService, useValue: { getCategoryName: () => 'Main' } },
      { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
      ...[CharacterDuplicateService, BackstageService, NotificationService, LoggingService].map(provide => ({ provide, useValue: {} })),
    ] });
    const palette = TestBed.inject(CommandPaletteService);
    const protection = TestBed.inject(ProjectWriteProtectionService);
    let commands: Command[] = [];
    palette.commands$.subscribe(v => (commands = v));
    TestBed.inject(CharacterCommandService).activate();
    TestBed.inject(LocationCommandService).activate();
    TestBed.inject(HouseCommandService).activate();
    TestBed.inject(AddConceptCommandService).register();
    TestBed.inject(AddNameCommandService).register();

    const stale = commands.find(c => c.id === 'new-character')!;
    protection.readOnlyPath = '/ro';
    stale.action();
    expect(edit.openCreate).not.toHaveBeenCalled();
    palette.open(); await Promise.resolve();
    for (const id of mutating) expect(commands.map(c => c.id)).not.toContain(id);
    commands.find(c => c.id === 'character-mara')!.action();
    expect(edit.openEdit).toHaveBeenCalledWith('mara');
    protection.readOnlyPath = null; palette.open();
    for (const id of mutating) expect(commands.map(c => c.id)).toContain(id);
    palette.close();
  });
});
