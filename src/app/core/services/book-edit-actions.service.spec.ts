import { TestBed } from '@angular/core/testing';
import { BookEditActionsService, BookFormData } from './book-edit-actions.service';
import { MetadataService } from './metadata.service';
import { ModalService } from './modal.service';
import { CharacterService } from './character.service';
import { Book } from '../interfaces/project.interface';

describe('BookEditActionsService', () => {
  let service: BookEditActionsService;
  let metadata: jasmine.SpyObj<MetadataService>;
  let characters: jasmine.SpyObj<CharacterService>;
  let modal: jasmine.SpyObj<ModalService>;
  const moves = [{ from: '/c/ilse/ilse.lc2.md', to: '/c/ilse/ilse.tb.md', name: 'Ilse' }];
  const book: Book = { id: 'tidebreak', code: 'lc2', name: 'Tidebreak', color: '#111' };
  const form = (code?: string): BookFormData => ({ name: 'Tidebreak', code, color: '#111' });

  beforeEach(() => {
    metadata = jasmine.createSpyObj('MetadataService', ['addBook', 'updateBook', 'moveBook', 'removeBook', 'assertBookCodeAvailable']);
    metadata.updateBook.and.callFake(async (id: string, updates: any) => ({ ...book, ...updates, id }));
    metadata.removeBook.and.resolveTo();
    characters = jasmine.createSpyObj('CharacterService', ['planBookPageRename', 'applyBookPageRename', 'undoBookPageRename']);
    characters.planBookPageRename.and.resolveTo(moves);
    characters.applyBookPageRename.and.resolveTo();
    modal = jasmine.createSpyObj('ModalService', ['confirm']);

    TestBed.configureTestingModule({
      providers: [
        BookEditActionsService,
        { provide: MetadataService, useValue: metadata },
        { provide: ModalService, useValue: modal },
        { provide: CharacterService, useValue: characters },
      ],
    });
    service = TestBed.inject(BookEditActionsService);
  });

  it('renames character pages on code change, handles id fallbacks, and skips case-only edits', async () => {
    await service.save(book, form('tb'));
    expect(characters.planBookPageRename).toHaveBeenCalledWith('lc2', 'tb');
    expect(characters.applyBookPageRename).toHaveBeenCalledWith(moves);

    await service.save(book, form(''));
    expect(characters.planBookPageRename).toHaveBeenCalledWith('lc2', 'tidebreak');

    await service.save({ ...book, code: undefined }, form('tb'));
    expect(characters.planBookPageRename).toHaveBeenCalledWith('tidebreak', 'tb');

    characters.planBookPageRename.calls.reset();
    characters.applyBookPageRename.calls.reset();
    await service.save(book, form('LC2'));
    expect(characters.planBookPageRename).not.toHaveBeenCalled();
    expect(characters.applyBookPageRename).not.toHaveBeenCalled();
  });

  it('aborts on code clash, preflight or metadata failure, rolls back rename failure, and confirms deletes', async () => {
    metadata.assertBookCodeAvailable.and.throwError(new Error('would share character notes files'));
    await expectAsync(service.save(book, form('LC1.'))).toBeRejectedWithError(/would share character notes files/);
    expect(characters.planBookPageRename).not.toHaveBeenCalled();
    metadata.assertBookCodeAvailable.and.stub();

    characters.planBookPageRename.and.rejectWith(new Error('already have notes'));
    await expectAsync(service.save(book, form('tb'))).toBeRejectedWithError(/already have notes/);
    expect(metadata.updateBook).not.toHaveBeenCalled();
    characters.planBookPageRename.and.resolveTo(moves);

    metadata.updateBook.and.rejectWith(new Error('Invalid book'));
    await expectAsync(service.save(book, form('tb'))).toBeRejectedWithError(/Invalid book/);
    expect(characters.applyBookPageRename).not.toHaveBeenCalled();

    metadata.updateBook.calls.reset();
    metadata.updateBook.and.callFake(async (id: string, updates: any) => ({ ...book, ...updates, id }));
    characters.applyBookPageRename.and.rejectWith(new Error("Couldn't rename the notes of \"Ilse\""));
    await expectAsync(service.save(book, form('tb'))).toBeRejectedWithError(/Ilse.*The book was not changed/);
    expect(metadata.updateBook).toHaveBeenCalledTimes(2);
    expect(metadata.updateBook.calls.mostRecent().args).toEqual(['tidebreak', jasmine.objectContaining({ code: 'lc2' })]);

    modal.confirm.and.resolveTo(false);
    expect(await service.confirmAndDelete(book)).toBeFalse();
    expect(metadata.removeBook).not.toHaveBeenCalled();

    modal.confirm.and.resolveTo(true);
    expect(await service.confirmAndDelete(book)).toBeTrue();
    expect(metadata.removeBook).toHaveBeenCalledWith('tidebreak');
  });
});
