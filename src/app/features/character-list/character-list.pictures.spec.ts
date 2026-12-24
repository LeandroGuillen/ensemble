import { CharacterListComponent } from './character-list.component';
import { CharacterService } from '../../core/services/character.service';
import { Character } from '../../core/interfaces';
import { BehaviorSubject } from 'rxjs';

describe('Character list book pictures', () => {
  let component: any;
  let service: any;
  let readImage: jasmine.Spy;
  const character = {
    id: 'casimir', name: 'Casimir', relativePath: 'Casimir.md',
    filePath: '/project/characters/Casimir.md', modified: new Date('2026-01-01'),
    thumbnails: { realistic: 'images/main.png', illustrated: 'images/drawing.png' },
    bookThumbnails: { first: { realistic: 'images/first.png' } },
  } as unknown as Character;

  beforeEach(() => {
    readImage = jasmine.createSpy().and.callFake(async (path: string) => `data:${path}`);
    service = Object.create(CharacterService.prototype);
    const portraitEntries = new Map<string, string>();
    Object.assign(service, {
      thumbnailDataUrls: new Map(), thumbnailModificationTimes: new Map(), thumbnailPaths: new Map(),
      thumbnailEpoch: 0, thumbnailVersionSeq: 0,
      thumbnailCharacterVersions: new Map(), thumbnailPathVersions: new Map(),
      charactersSubject: new BehaviorSubject([character]),
      loreSubject: new BehaviorSubject([]),
      draftsSubject: new BehaviorSubject([]),
      projectService: { getCurrentProject: () => ({ path: '/project' }), getDefaultCharacterStyle: () => 'realistic' },
      electronService: { getImageAsDataUrl: readImage }, logger: { error: jasmine.createSpy() },
      portraitCache: {
        load: (path: string) => {
          if (portraitEntries.has(path)) return Promise.resolve(portraitEntries.get(path));
          return Promise.resolve(readImage(path)).then((url: string) => {
            if (url) portraitEntries.set(path, url);
            return url;
          });
        },
        peek: (path: string) => portraitEntries.get(path) ?? null,
        invalidate: (path: string) => { portraitEntries.delete(path); },
        prioritize: () => undefined,
      },
    });
    component = Object.create(CharacterListComponent.prototype);
    Object.assign(component, {
      characterService: service, selectedCharacterStyle: 'realistic', selectedBook: '',
      allCharacters: [character], thumbnailDataUrls: new Map(), thumbnailModificationTimes: new Map(),
      cdr: { detectChanges: jasmine.createSpy() },
      characterFilters: {
        patch: (_collection: string, { selectedBook }: { selectedBook: string }) => {
          component.selectedBook = selectedBook;
          component.refreshBookFilters();
        },
      },
      recomputePovBadgeState: jasmine.createSpy(), applyFilters: jasmine.createSpy(),
    });
  });

  afterEach(() => localStorage.removeItem('characterSelectedBook'));

  it('shows the book picture, falls back for another book, and restores the main picture when cleared', async () => {
    component.selectedBook = 'first';
    await component.loadThumbnailDataUrls([character]);
    expect(component.getCharacterThumbnailDataUrl(character)).toBe('data:/project/images/first.png');
    component.selectedBook = 'second';
    await component.loadThumbnailDataUrls([character]);
    expect(component.getCharacterThumbnailDataUrl(character)).toBe('data:/project/images/main.png');
    component.selectedBook = '';
    await component.loadThumbnailDataUrls([character]);
    expect(component.getCharacterThumbnailDataUrl(character)).toBe('data:/project/images/main.png');
    expect([...component.thumbnailDataUrls.keys()]).toEqual(['casimir']);
  });

  it('falls back within the selected style and shows a placeholder when that style has no picture', async () => {
    component.selectedBook = 'first';
    component.selectedCharacterStyle = 'illustrated';
    await component.loadThumbnailDataUrls([character]);
    expect(component.getCharacterThumbnailDataUrl(character)).toBe('data:/project/images/drawing.png');
    component.selectedCharacterStyle = 'sketch';
    await component.loadThumbnailDataUrls([character]);
    expect(component.getCharacterThumbnailDataUrl(character)).toBeNull();
  });

  it('clears the previous book immediately and ignores its late result after changing the filter', async () => {
    let finishFirst!: (value: string) => void;
    readImage.and.callFake((path: string) => path.endsWith('/first.png')
      ? new Promise<string>(resolve => { finishFirst = resolve; })
      : Promise.resolve(`data:${path}`));
    component.selectedBook = 'first';
    const firstLoad = component.loadThumbnailDataUrls([character]);
    component.onBookChange('second');
    expect(component.getCharacterThumbnailDataUrl(character)).toBeNull();
    await component.loadThumbnailDataUrls([character]);
    finishFirst('data:late-first-book');
    await firstLoad;
    expect(component.getCharacterThumbnailDataUrl(character)).toBe('data:/project/images/main.png');
  });
});
