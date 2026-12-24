import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { CommandPaletteComponent } from './command-palette.component';
import { CommandPaletteService } from './command-palette.service';

describe('CommandPaletteComponent accessibility', () => {
  let fixture: ComponentFixture<CommandPaletteComponent>;
  let service: CommandPaletteService;
  let opener: HTMLButtonElement;
  const ran: string[] = [];

  /** State changes from services/events are outside the zoneless test's knowledge. */
  const render = () => {
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
  };

  const key = (k: string) => {
    const event = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    render();
    return event;
  };

  beforeEach(async () => {
    ran.length = 0;
    await TestBed.configureTestingModule({ imports: [CommandPaletteComponent] }).compileComponents();
    service = TestBed.inject(CommandPaletteService);
    service.replaceGroup('Test', [
      { id: 'a', label: 'Mara Vell', action: () => ran.push('a') },
      { id: 'b', label: 'Mara Vell (Lore)', action: () => ran.push('b') },
      { id: 'c', label: 'Oren Vell', action: () => ran.push('c') },
    ]);
    fixture = TestBed.createComponent(CommandPaletteComponent);
    fixture.detectChanges();

    opener = document.createElement('button');
    opener.textContent = 'Search';
    document.body.appendChild(opener);
  });

  afterEach(() => {
    service.close();
    opener.remove();
  });

  it('is a modal dialog with a labelled combobox that owns a listbox of options', fakeAsync(() => {
    opener.focus();
    service.open();
    render();
    tick();

    const root: HTMLElement = fixture.nativeElement;
    const dialog = root.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-label')).toBeTruthy();

    const input = root.querySelector('input[role="combobox"]') as HTMLInputElement;
    expect(input.getAttribute('aria-label')).toBeTruthy();
    expect(document.activeElement).toBe(input);

    const listbox = root.querySelector('[role="listbox"]')!;
    expect(input.getAttribute('aria-controls')).toBe(listbox.id);
    expect(input.getAttribute('aria-expanded')).toBe('true');

    const options = Array.from(root.querySelectorAll('[role="option"]'));
    expect(options.length).toBe(3);
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id);
    expect(options[0].getAttribute('aria-selected')).toBe('true');
    flush();
  }));

  it('moves the active option with the arrows, announces the count, keeps Tab inside and returns focus on Escape', fakeAsync(() => {
    opener.focus();
    service.open();
    render();
    tick();

    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector('input[role="combobox"]') as HTMLInputElement;
    input.value = 'mara';
    input.dispatchEvent(new Event('input'));
    render();
    expect(root.querySelector('[role="status"]')!.textContent!.trim()).toBe('2 results');

    expect(key('ArrowDown').defaultPrevented).toBeTrue();
    const options = Array.from(root.querySelectorAll('[role="option"]'));
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id);
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(options[0].getAttribute('aria-selected')).toBe('false');

    expect(key('Tab').defaultPrevented).toBeTrue();
    expect(document.activeElement).toBe(input);

    key('Escape');
    tick();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    flush();
  }));

  it('runs the active option on Enter', fakeAsync(() => {
    service.open();
    render();
    tick();
    key('ArrowDown');
    key('ArrowDown');
    key('Enter');
    tick();
    expect(ran).toEqual(['c']);
    flush();
  }));

  it('adds live results after the commands, under their section, with the match marked', fakeAsync(() => {
    const remove = service.addSource({ search: query => [
      { id: 'p1', label: `Meets ${query}`, highlights: [[6, 6 + query.length]], section: 'Plan of Ashes', badges: ['TODO'], action: () => ran.push('p1') },
      { id: 'p2', label: 'Second', section: 'Plan of Ashes', action: () => ran.push('p2') },
    ] });
    service.open();
    render();
    tick();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelectorAll('[role="option"]').length).toBe(3);

    fixture.componentInstance.searchQuery = 'mara';
    fixture.componentInstance.onSearchChange();
    render();
    expect(Array.from(root.querySelectorAll('.command-label')).map(el => el.textContent)).toEqual(['Mara Vell', 'Mara Vell (Lore)', 'Meets mara', 'Second']);
    expect(Array.from(root.querySelectorAll('.command-section')).map(el => el.textContent)).toEqual(['Plan of Ashes']);
    expect(root.querySelector('mark')?.textContent).toBe('mara');
    expect(root.querySelector('.command-badge')?.textContent).toBe('TODO');
    remove();
    flush();
  }));

  it('searches one source alone, and is the usual palette again afterwards', fakeAsync(() => {
    service.openSource({
      placeholder: 'Search the plan', hints: [{ query: '!todo', label: 'TODOs' }],
      search: query => [{ id: 'x', label: `Only ${query}`, action: () => undefined }],
    });
    render();
    tick();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('input')?.placeholder).toBe('Search the plan');
    root.querySelector<HTMLButtonElement>('.command-hints button')!.click();
    render();
    expect(root.querySelector('.command-label')?.textContent).toBe('Only !todo');
    key('Escape');
    service.open();
    render();
    expect(root.querySelectorAll('[role="option"]').length).toBe(3);
    expect(root.querySelector('.command-hints')).toBeNull();
    flush();
  }));
});
