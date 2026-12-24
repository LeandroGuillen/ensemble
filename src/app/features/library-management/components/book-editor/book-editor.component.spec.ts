import { TestBed } from '@angular/core/testing';
import { Book } from '../../../../core/interfaces/project.interface';
import { CharacterPickerService } from '../../../../core/services/character-picker.service';
import { CharacterService } from '../../../../core/services/character.service';
import { ModalService } from '../../../../core/services/modal.service';
import { ProjectService } from '../../../../core/services/project.service';
import { SlotRect, insertionIndexAt } from '../../book-drop-position';
import { BookEditorComponent } from './book-editor.component';

describe('BookEditorComponent and shelf drop positioning', () => {
  const book: Book = { id: 'lc2', code: 'lc2', name: 'Tidebreak', color: '#3498db' };

  it('submits from header, emits delete without its own confirm, and keeps actions fixed when scrolling', async () => {
    const modal = jasmine.createSpyObj('ModalService', ['confirm']);
    await TestBed.configureTestingModule({
      imports: [BookEditorComponent],
      providers: [
        { provide: CharacterPickerService, useValue: { pick: async () => null } },
        { provide: CharacterService, useValue: { getCharacterById: () => undefined } },
        { provide: ProjectService, useValue: { getCurrentProject: () => null, getDefaultCharacterStyle: () => '' } },
        { provide: ModalService, useValue: modal },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BookEditorComponent);
    fixture.componentRef.setInput('isVisible', true);
    fixture.componentRef.setInput('book', book);
    fixture.detectChanges();
    await fixture.whenStable();

    const save = spyOn(fixture.componentInstance.save, 'emit');
    fixture.nativeElement.querySelector('.book-editor-header .btn-primary').click();
    expect(save).toHaveBeenCalledWith(jasmine.objectContaining({ name: 'Tidebreak' }));

    const del = spyOn(fixture.componentInstance.delete, 'emit');
    fixture.componentInstance.onDelete();
    expect(modal.confirm).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith(book);

    const page = fixture.nativeElement.querySelector('.book-editor-page') as HTMLElement;
    const content = fixture.nativeElement.querySelector('.page-content') as HTMLElement;
    const header = fixture.nativeElement.querySelector('.book-editor-header') as HTMLElement;
    page.style.maxHeight = '300px';
    page.style.transition = 'none';
    content.scrollTop = content.scrollHeight;
    expect(content.scrollTop).toBeGreaterThan(0);
    expect(header.getBoundingClientRect().bottom).toBeLessThanOrEqual(content.getBoundingClientRect().top);
  });

  it('initializes new book placement from the creating shelf', () => {
    const editor = Object.create(BookEditorComponent.prototype) as BookEditorComponent;
    const patched: Record<string, unknown>[] = [];
    Object.assign(editor, {
      book: null, bookForm: { reset: (value: Record<string, unknown>) => patched.push(value) },
      refreshPovCharacters: () => Promise.resolve(),
    });
    editor.newBookPlacement = { seriesId: 'uqu', sagaId: 'saga-1' };
    (editor as any).initializeForm();
    editor.newBookPlacement = null;
    (editor as any).initializeForm();
    expect(patched[0]).toEqual(jasmine.objectContaining({ seriesId: 'uqu', sagaId: 'saga-1' }));
    expect(patched[1]).toEqual(jasmine.objectContaining({ seriesId: '', sagaId: '' }));
  });

  it('computes grid and list insertion indexes for book drag-and-drop', () => {
    const box = (left: number, top: number, w = 100, h = 150): SlotRect => ({ left, right: left + w, top, bottom: top + h });
    const grid = [box(0, 0), box(110, 0), box(220, 0), box(0, 170), box(110, 170)];
    expect([
      insertionIndexAt(grid, 10, 50, 'grid'), insertionIndexAt(grid, 60, 50, 'grid'),
      insertionIndexAt(grid, 300, 50, 'grid'), insertionIndexAt(grid, 10, 200, 'grid'),
      insertionIndexAt(grid, 180, 200, 'grid'), insertionIndexAt(grid, 10, 160, 'grid'),
      insertionIndexAt(grid, 10, 900, 'grid'), insertionIndexAt(grid, 10, -20, 'grid'),
      insertionIndexAt([], 0, 0, 'grid'),
    ]).toEqual([0, 1, 3, 3, 5, 0, 5, 0, 0]);
    const rows = [box(0, 0, 400, 40), box(0, 44, 400, 40), box(0, 88, 400, 40)];
    expect([
      insertionIndexAt(rows, 0, 10, 'list'), insertionIndexAt(rows, 0, 30, 'list'),
      insertionIndexAt(rows, 0, 70, 'list'), insertionIndexAt(rows, 0, 500, 'list'),
    ]).toEqual([0, 1, 2, 3]);
  });
});
