import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { characterFilterTestProviders } from '../../core/services/character-filter.testing';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { CharacterFilterOptions, EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import type { Project } from '../../core/interfaces/project.interface';
import { SavedFiltersComponent } from './saved-filters.component';

describe('SavedFiltersComponent', () => {
  const options: CharacterFilterOptions = {
    categories: [{ id: 'lead', name: 'Lead', color: '#111' }],
    tags: [{ id: 'council', name: 'Council', color: '#333' }, { id: 'smuggler', name: 'Smuggler', color: '#444' }],
    casts: [],
    houses: [{ id: 'dunmore', name: 'House Dunmore' } as CharacterFilterOptions['houses'][number]],
    books: [{ id: 'b', name: 'Tidebreak', color: '#555' }],
  };
  let fixture: ComponentFixture<SavedFiltersComponent>;
  let host: HTMLElement;
  let project: Project;
  let projects: BehaviorSubject<Project | null>;
  let service: CharacterFilterService;
  let bookId: string | null;
  let previousStorage: Record<string, string>;

  beforeEach(() => {
    previousStorage = Object.fromEntries(Object.entries(localStorage));
    localStorage.clear();
    project = {
      path: '/test/saved-filters',
      metadata: { projectName: 'Rook', version: '1', categories: options.categories, tags: options.tags,
        books: options.books, characterFilterPresets: [], settings: { defaultCategory: 'lead' } } as never,
    };
    projects = new BehaviorSubject<Project | null>(project);
    TestBed.configureTestingModule({ imports: [SavedFiltersComponent], providers: [
      ...characterFilterTestProviders(projects),
    ] });
    service = TestBed.inject(CharacterFilterService);
    fixture = TestBed.createComponent(SavedFiltersComponent);
    host = fixture.nativeElement;
    bookId = null;
    fixture.componentRef.setInput('collection', 'characters');
    fixture.componentRef.setInput('options', options);
  });

  afterEach(() => {
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = null;
    localStorage.clear();
    Object.entries(previousStorage).forEach(([name, value]) => localStorage.setItem(name, value));
  });

  async function render() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const saveButton = () => host.querySelector<HTMLButtonElement>('.saved-save');
  const savedButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.saved-apply'));
  const menu = () => TestBed.inject(OverlayContainer).getContainerElement().querySelector<HTMLElement>('.saved-menu');
  const menuItem = (text: string) => Array.from(menu()!.querySelectorAll<HTMLButtonElement>('button'))
    .find(button => button.textContent?.trim() === text)!;

  async function saveCurrent(keepEditing = false) {
    saveButton()!.click();
    await render();
    if (keepEditing) return;
    const input = host.querySelector<HTMLInputElement>('.saved-edit');
    if (!input) return;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await render();
  }

  it('shows nothing until a filter is on, saves in one click with a name from its contents and edits it inline', async () => {
    await render();
    expect(host.querySelector('.saved-row')).toBeNull();

    service.patch('characters', { selectedTags: ['council'], selectedHouse: 'dunmore' });
    await render();
    expect(host.querySelector('.saved-label')).toBeNull();
    expect(saveButton()?.textContent).toContain('Save this filter');

    await saveCurrent(true);
    expect(project.metadata.characterFilterPresets?.map(preset => preset.name)).toEqual(['Council, House Dunmore']);
    const input = host.querySelector<HTMLInputElement>('.saved-edit')!;
    expect(input).not.toBeNull();
    expect(input.value).toBe('Council, House Dunmore');

    input.value = 'Harbor council';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await render();
    expect(project.metadata.characterFilterPresets?.[0].name).toBe('Harbor council');
    expect(host.querySelector('.saved-edit')).toBeNull();
    expect(savedButtons().map(button => button.textContent?.trim())).toEqual(['Harbor council']);
  });

  it('adds no row for an unsaved filter when the host has the save button', async () => {
    fixture.componentRef.setInput('saveInRow', false);
    service.patch('characters', { selectedTags: ['council'] });
    await render();
    expect(host.querySelector('.saved-row')).toBeNull();
    expect(fixture.componentInstance.showSave()).toBeTrue();
  });

  it('keeps the automatic name on Escape and prevents the default', async () => {
    service.patch('characters', { selectedTags: ['smuggler'] });
    await render();
    await saveCurrent(true);
    const input = host.querySelector<HTMLInputElement>('.saved-edit')!;
    input.value = 'Something else';
    input.dispatchEvent(new Event('input'));
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(escape);
    await render();
    expect(escape.defaultPrevented).toBeTrue();
    expect(project.metadata.characterFilterPresets?.[0].name).toBe('Smuggler');
    expect(host.querySelector('.saved-edit')).toBeNull();
    expect(savedButtons().map(button => button.textContent?.trim())).toEqual(['Smuggler']);
  });

  it('marks the equal saved filter active and clears the filter when clicked again', async () => {
    service.patch('characters', { selectedTags: ['council'] });
    await render();
    await saveCurrent();
    const button = savedButtons()[0];
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(saveButton()).toBeNull();

    button.click();
    await render();
    expect(service.get('characters')).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('false');

    service.patch('characters', { selectedTags: ['smuggler'] });
    await render();
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('false');
    savedButtons()[0].click();
    await render();
    expect(service.get('characters').selectedTags).toEqual(['council']);
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('ignores the book criterion when the book is the current scope', async () => {
    bookId = 'b';
    fixture.componentRef.setInput('bookId', bookId);
    service.patch('characters', { selectedTags: ['council'], selectedBook: 'b' });
    await render();
    // A saved filter with no book equals the current scoped filter.
    project.metadata.characterFilterPresets = [{
      id: 'saved', name: 'Council', filters: { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['council'] },
    }];
    projects.next(project);
    await render();
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('true');
    expect(saveButton()).toBeNull();

    service.patch('characters', { selectedTags: ['smuggler'], selectedBook: '' });
    await render();
    await saveCurrent();
    expect(project.metadata.characterFilterPresets?.[1].filters.selectedBook).toBe('');
    expect(project.metadata.characterFilterPresets?.map(preset => preset.name)).toEqual(['Council', 'Smuggler']);
  });

  it('offers Rename, Update with the current filter and Delete in a small menu via right click and the row button', async () => {
    service.patch('characters', { selectedTags: ['council'] });
    await render();
    await saveCurrent();
    expect(host.querySelector('.saved-menu-trigger')?.textContent?.trim()).toBe('⋯');

    service.patch('characters', { selectedTags: ['smuggler'] });
    await render();
    savedButtons()[0].dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await render();
    expect(menu()).not.toBeNull();
    expect(menu()!.textContent).toContain('Update with the current filter');
    menuItem('Update with the current filter').click();
    await render();
    expect(project.metadata.characterFilterPresets?.[0].filters.selectedTags).toEqual(['smuggler']);

    host.querySelector<HTMLButtonElement>('.saved-menu-trigger')!.click();
    await render();
    menuItem('Rename').click();
    await render();
    const input = host.querySelector<HTMLInputElement>('.saved-edit')!;
    expect(input.value).toBe('Council');
    input.value = 'Smugglers';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await render();
    expect(project.metadata.characterFilterPresets?.[0].name).toBe('Smugglers');

    host.querySelector<HTMLButtonElement>('.saved-menu-trigger')!.click();
    await render();
    menuItem('Delete').click();
    await render();
    expect(project.metadata.characterFilterPresets).toEqual([]);
    expect(savedButtons()).toEqual([]);
    expect(saveButton()?.textContent).toContain('Save this filter');

    // Deleting never opens a dialog (it would sit behind the popover); it can be undone.
    host.querySelector<HTMLButtonElement>('.saved-undo')!.click();
    await render();
    expect(project.metadata.characterFilterPresets?.map(preset => preset.name)).toEqual(['Smugglers']);
    expect(host.querySelector('.saved-undo')).toBeNull();
  });

  it('keeps showing a notice when applying a saved filter with missing criteria', async () => {
    project.metadata.characterFilterPresets = [{
      id: 'missing', name: 'Old book', filters: { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'gone' },
    }];
    projects.next(project);
    await render();
    savedButtons()[0].click();
    await render();
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Book "gone"');
  });

  it('disables saving and the menu actions in read-only projects while still applying saved filters', async () => {
    service.patch('characters', { selectedTags: ['council'] });
    await render();
    await saveCurrent();
    service.patch('characters', { selectedTags: ['smuggler'] });
    TestBed.inject(ProjectWriteProtectionService).readOnlyPath = '/test/saved-filters';
    await render();

    expect(saveButton()?.disabled).toBeTrue();
    expect(host.querySelector<HTMLButtonElement>('.saved-menu-trigger')?.disabled).toBeTrue();
    savedButtons()[0].click();
    await render();
    expect(service.get('characters').selectedTags).toEqual(['council']);
    expect(savedButtons()[0].getAttribute('aria-pressed')).toBe('true');
  });
});
