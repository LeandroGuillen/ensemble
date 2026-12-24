import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, combineLatest, map, Observable } from 'rxjs';
import { Character, CharacterFormData, CharacterFrontmatter, CharacterPrompt } from '../interfaces/character.interface';
import { parseMarkdown, generateMarkdown } from '../utils/markdown.utils';
import { asciiSlugify } from '../utils/slug.utils';
import { generateId } from '../utils/id.utils';
import {
  buildCharacterIdRemap,
  normalizeCharacterRelativePath,
} from '../utils/character-id.utils';
import { pathJoin, pathBasename, pathDirname } from '../utils/path.utils';
import {
  CHARACTER_DRAFTS_FOLDER,
  isFolderBasedCharacterPath,
  isLegacyCharacterMainFile,
  parseCharacterMainFileLocation,
} from '../utils/character-path.utils';
import { parseThumbnailReference, resolveThumbnailPath, resolveThumbnailForBookStyle, normalizeThumbnailsMap, normalizeBookThumbnailsMap, thumbnailCacheKey, formatThumbnailWikiLink } from '../utils/thumbnail.utils';
import { normalizeBookCategories, normalizeBookTags } from '../utils/character-category.utils';
import { normalizeAliases } from '../utils/character-alias.utils';
import { bookPageSuffix } from '../utils/book-display.utils';
import { assertIpcSuccess } from '../utils/ipc.utils';
import { requireProject } from '../utils/project.utils';
import {
  CharacterReferenceSnapshot,
} from '../interfaces/reference-snapshot.interface';
import {
  isTrashStagingError,
  sanitizeTrashRecordId,
  trashStagingFailureMessage,
  TrashStagingError,
} from '../trash/trash-record-id';
import {
  errorMessage,
  restoreStagedOrOfferUndo,
} from '../trash/trash-delete-rollback';
import { CharacterDuplicateNoticeService } from './character-duplicate-notice.service';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { ProjectService } from './project.service';
import { LoggingService } from './logging.service';
import { PlotBoardService } from './plot-board.service';
import { CastService } from './cast.service';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { lifeFields, lifeFrontmatter, normalizeLifeDate, normalizeResidence } from '../utils/character-life.utils';
import { NotificationService } from './notification.service';
import { PortraitCacheService } from './portrait-cache.service';
import { createNamesakeConflictCheck, UndoDeleteEntry, UndoDeleteService } from './undo-delete.service';

/** Coerces a raw frontmatter `prompts` value into a clean CharacterPrompt[]. */
function normalizePrompts(raw: unknown): CharacterPrompt[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: any) => ({
    name: typeof item?.name === 'string' ? item.name : '',
    positive: typeof item?.positive === 'string' ? item.positive : '',
    negative: typeof item?.negative === 'string' ? item.negative : '',
  }));
}

/** One per-book character page to rename when a book's code changes. */
export interface BookPageMove {
  from: string;
  to: string;
  name: string;
}

@Injectable({
  providedIn: 'root',
})
export class CharacterService {
  private readonly duplicateNotices = inject(CharacterDuplicateNoticeService);
  private charactersSubject = new BehaviorSubject<Character[]>([]);
  public characters$ = this.charactersSubject.asObservable();
  private loreSubject = new BehaviorSubject<Character[]>([]);
  public lore$ = this.loreSubject.asObservable();
  private draftsSubject = new BehaviorSubject<Character[]>([]);
  public drafts$ = this.draftsSubject.asObservable();
  private readonly referenceCharacters$ = combineLatest([this.characters$, this.lore$]).pipe(
    map(([characters, lore]) => [...characters, ...lore].sort((a, b) => a.name.localeCompare(b.name)))
  );
  private hasLoadedForCurrentProject = false;
  private currentProjectPath: string | null = null;
  
  // Persistent thumbnail cache (survives component destruction)
  private thumbnailDataUrls: Map<string, string> = new Map();
  private thumbnailModificationTimes: Map<string, string> = new Map();
  private thumbnailPaths: Map<string, string> = new Map();
  private thumbnailEpoch = 0;
  private thumbnailVersionSeq = 0;
  private thumbnailCharacterVersions: Map<string, number> = new Map();
  private thumbnailPathVersions: Map<string, number> = new Map();

  constructor(
    private electronService: ElectronService,
    private projectService: ProjectService,
    private fileWatcherService: FileWatcherService,
    private logger: LoggingService,
    private plotBoardService: PlotBoardService,
    private castService: CastService,
    private referenceCleanup: ReferenceCleanupService,
    private notificationService: NotificationService,
    private undoDelete: UndoDeleteService,
    private portraitCache: PortraitCacheService
  ) {
    this.projectService.currentProject$?.pipe(takeUntilDestroyed()).subscribe((project) => {
      const nextPath = project?.path ?? null;
      if (this.currentProjectPath && nextPath !== this.currentProjectPath) {
        this.clearThumbnailCache();
      }
    });
    // Subscribe to file changes to auto-reload characters
    this.fileWatcherService.fileChanges$.pipe(takeUntilDestroyed()).subscribe((event) => {
      this.handleFileChange(event);
    });
  }

  getCharacters(): Observable<Character[]> {
    return this.characters$;
  }

  getLoreFigures(): Observable<Character[]> { return this.lore$; }
  getLoreFiguresSnapshot(): Character[] { return this.loreSubject.value; }
  /** All named references, including Lore; drafts remain excluded. */
  getReferenceCharacters(): Observable<Character[]> { return this.referenceCharacters$; }
  getReferenceCharactersSnapshot(): Character[] {
    return [...this.charactersSubject.value, ...this.loreSubject.value].sort((a, b) => a.name.localeCompare(b.name));
  }
  private collectionFor(character?: Character): BehaviorSubject<Character[]> {
    return character?.draft ? this.draftsSubject : character?.lore ? this.loreSubject : this.charactersSubject;
  }

  /** Drafts are deliberately isolated from all normal character consumers. */
  getDrafts(): Observable<Character[]> {
    return this.drafts$;
  }

  getDraftsSnapshot(): Character[] {
    return this.draftsSubject.value;
  }

  /** Returns the currently cached characters for consumers that need an immediate snapshot. */
  getCharactersSnapshot(): Character[] {
    return this.charactersSubject.value;
  }

  getCharacterById(id: string): Character | undefined {
    return this.findCharacter(id);
  }

  getDraftById(id: string): Character | undefined {
    return this.findInCollection(this.draftsSubject.value, id);
  }

  /** Matches stable id, or a leftover path-based id via `relativePath`. */
  private findCharacter(id: string): Character | undefined {
    return this.findInCollection(this.getReferenceCharactersSnapshot(), id);
  }

  /** Internal lookup for operations shared by active characters and drafts. */
  private findRecord(id: string): Character | undefined {
    return this.findCharacter(id) || this.getDraftById(id);
  }

  private findInCollection(characters: Character[], id: string): Character | undefined {
    const normalized = normalizeCharacterRelativePath(id);
    return characters.find(
      (char) =>
        char.id === id ||
        char.id === normalized ||
        char.relativePath === normalized ||
        char.relativePath === id
    );
  }

  /** Returns the absolute file path for `<character-slug>.<book-code>.md`. */
  getBookPageFilePath(character: Character, bookId: string): string {
    const normalizedPath = character.filePath.replace(/\\/g, '/');
    const dir = pathDirname(normalizedPath);
    const base = pathBasename(normalizedPath, '.md');
    if (!isFolderBasedCharacterPath(character.relativePath)) {
      return pathJoin(dir, `${base}-${bookId}.md`);
    }
    const book = this.projectService
      .getCurrentProject()
      ?.metadata.books?.find((candidate) => candidate.id === bookId);
    const suffix = bookPageSuffix({ id: bookId, code: book?.code });
    return pathJoin(dir, `${base}.${suffix}.md`);
  }

  /** `<dir>/<base>.<suffix>.md` for folder-based records, else null (legacy pages use the book id). */
  private bookPagePathForSuffix(character: Character, suffix: string): string | null {
    if (!isFolderBasedCharacterPath(character.relativePath)) return null;
    const normalizedPath = character.filePath.replace(/\\/g, '/');
    return pathJoin(pathDirname(normalizedPath), `${pathBasename(normalizedPath, '.md')}.${suffix}.md`);
  }

  /**
   * Read-only preflight for a book code change: every character, Lore figure and
   * draft page named with `oldSuffix` and the path it moves to. Throws (and
   * changes nothing) when a target file already exists.
   */
  async planBookPageRename(oldSuffix: string, newSuffix: string): Promise<BookPageMove[]> {
    if (oldSuffix === newSuffix) return [];
    const records = [
      ...this.charactersSubject.value,
      ...this.loreSubject.value,
      ...this.draftsSubject.value,
    ];
    const moves: BookPageMove[] = [];
    const conflicts: string[] = [];
    for (const record of records) {
      const from = this.bookPagePathForSuffix(record, oldSuffix);
      const to = this.bookPagePathForSuffix(record, newSuffix);
      if (!from || !to || !(await this.electronService.fileExists(from))) continue;
      if (await this.electronService.fileExists(to)) {
        conflicts.push(`${record.name || record.id} (${pathBasename(to)})`);
        continue;
      }
      moves.push({ from, to, name: record.name || record.id });
    }
    if (conflicts.length > 0) {
      throw new Error(
        `Can't change the book code: these characters already have notes under the new code: ${conflicts.join(', ')}. ` +
          `Move or merge those files first.`
      );
    }
    return moves;
  }

  /**
   * Applies planned book page moves. On a failure, already-moved files are moved
   * back and the error is rethrown, so notes are never left split.
   */
  async applyBookPageRename(moves: BookPageMove[]): Promise<void> {
    const done: BookPageMove[] = [];
    for (const move of moves) {
      const result = await this.electronService.moveFile(move.from, move.to);
      if (!result.success) {
        await this.undoBookPageRename(done);
        throw new Error(
          `Couldn't rename the notes of "${move.name}" (${pathBasename(move.from)}): ${result.error || 'unknown error'}`
        );
      }
      done.push(move);
    }
  }

  /** Moves pages back (reverse order); best effort, logs what could not be undone. */
  async undoBookPageRename(moves: BookPageMove[]): Promise<void> {
    for (const move of [...moves].reverse()) {
      const back = await this.electronService.moveFile(move.to, move.from);
      if (!back.success) {
        this.logger.error(`Failed to move ${move.to} back to ${move.from}: ${back.error}`);
      }
    }
  }

  /**
   * Loads the content of a character's book page. Returns null if the file does not exist.
   * Book pages are plain markdown (no frontmatter).
   */
  async getBookPageContent(characterId: string, bookId: string): Promise<string | null> {
    const character = this.findRecord(characterId);
    if (!character) return null;
    const filePath = this.getBookPageFilePath(character, bookId);
    const exists = await this.electronService.fileExists(filePath);
    if (!exists) return null;
    const result = await this.electronService.readFile(filePath);
    if (!result.success || result.content == null) return null;
    return result.content;
  }

  /**
   * Saves content to a character's book page file. Creates the file if it does not exist.
   */
  async saveBookPage(characterId: string, bookId: string, content: string): Promise<void> {
    const character = this.findRecord(characterId);
    if (!character) {
      throw new Error(`Character not found: ${characterId}`);
    }
    const filePath = this.getBookPageFilePath(character, bookId);
    const writeResult = await this.electronService.writeFileAtomic(filePath, content ?? '');
    if (!writeResult.success) {
      throw new Error(writeResult.error ?? 'Failed to save book page');
    }
  }

  /**
   * Creates a new book page file for the character with empty content.
   */
  async createBookPage(characterId: string, bookId: string): Promise<void> {
    await this.saveBookPage(characterId, bookId, '');
  }

  /**
   * Forces a reload of characters from disk. `keepPictures` is for reloads the user did
   * not ask for: the file watcher already drops every picture that changed.
   */
  async forceReloadCharacters(options: { keepPictures?: boolean } = {}): Promise<void> {
    this.hasLoadedForCurrentProject = false;
    
    // Get project path from current state or from projectService
    let projectPath = this.currentProjectPath;
    if (!projectPath) {
      const project = this.projectService.getCurrentProject();
      projectPath = project?.path || null;
      this.currentProjectPath = projectPath;
    }
    
    if (projectPath) {
      this.clearThumbnailCache();
      if (!options.keepPictures) this.portraitCache.invalidateAll();
      // Clear current characters before reloading
      this.charactersSubject.next([]);
      this.loreSubject.next([]);
      this.draftsSubject.next([]);
      await this.loadCharacters(projectPath);
    }
  }

  /**
   * Attempts to load a specific character file by filename (for testing)
   * @deprecated Legacy method - use forceReloadCharacters instead
   */
  async loadSpecificCharacterFile(filename: string): Promise<Character | null> {
    this.logger.warn('loadSpecificCharacterFile is deprecated - use forceReloadCharacters instead');
    await this.forceReloadCharacters();
    return null;
  }

  /**
   * Scans for existing character files more aggressively
   * @deprecated Legacy method - use forceReloadCharacters instead
   */
  async scanForExistingCharacters(): Promise<number> {
    this.logger.warn('scanForExistingCharacters is deprecated - use forceReloadCharacters instead');
    await this.forceReloadCharacters();
    return this.charactersSubject.value.length;
  }

  /**
   * Loads all characters from the current project's characters directory
   * Loads one conventionally named main file per character folder. Drafts live
   * below `@drafts`; unrelated markdown and book pages are ignored.
   */
  /** Fresh health-check input: no ID persistence, remapping, directory creation or publication. */
  async readHealthSnapshot(): Promise<Character[]> {
    const root = this.projectService.getCharactersFolderPath();
    if (!(await this.electronService.fileExists(root))) return [];
    const scan = await this.electronService.readDirectoryRecursive(root, '*.md');
    if (!scan.success || !scan.files) throw new Error(scan.error || 'Could not scan characters.');
    const files = scan.files.filter(file => !file.relativePath.split(/[\\/]/).some(part => part.startsWith('.')) &&
      (parseCharacterMainFileLocation(file.relativePath) || isLegacyCharacterMainFile(file.relativePath)));
    const records: Character[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(12, files.length) }, async () => {
      while (next < files.length) {
        const file = files[next++];
        const loaded = await this.loadCharacterFromFile(file.absolutePath, file.relativePath,
          parseCharacterMainFileLocation(file.relativePath)?.draft);
        if (!loaded) throw new Error(`Could not read character ${file.relativePath}.`);
        records.push(loaded.character);
      }
    }));
    return records;
  }

  /**
   * Loads one conventionally named main file per character folder. Drafts live
   * below `@drafts`; unrelated markdown and book pages are ignored.
   */
  async loadCharacters(projectPath: string): Promise<void> {
    // If this is the same project and we've already loaded, don't reload
    if (this.currentProjectPath === projectPath && this.hasLoadedForCurrentProject) {
      return;
    }

    // If this is a different project, reset the state and clear thumbnail cache
    if (this.currentProjectPath !== projectPath) {
      this.currentProjectPath = projectPath;
      this.hasLoadedForCurrentProject = false;
      this.charactersSubject.next([]);
      this.loreSubject.next([]);
      this.draftsSubject.next([]);
      // Clear thumbnail cache when switching projects
      this.clearThumbnailCache();
    }

    try {
      const charactersPath = this.projectService.getCharactersFolderPath();

      // Check if characters directory exists
      const dirExists = await this.electronService.fileExists(charactersPath);
      if (!dirExists) {
        if (this.projectService.getCurrentProject()?.readOnly) {
          this.hasLoadedForCurrentProject = true;
          return;
        }
        // Create characters directory if it doesn't exist
        assertIpcSuccess(
          await this.electronService.createDirectory(charactersPath),
          'Create characters directory'
        );
        this.hasLoadedForCurrentProject = true;
        return;
      }

      const scanResult = await this.electronService.readDirectoryRecursive(charactersPath, '*.md');
      if (!scanResult.success || !scanResult.files) {
        // Not marked as loaded, so a retry really reloads. Callers toast this.
        throw new Error(
          `Could not read the characters folder (${charactersPath}): ${scanResult.error || 'unknown error'}`
        );
      }

      const records: Character[] = [];
      const needsIdPersist: Character[] = [];

      for (const { relativePath, absolutePath } of scanResult.files) {
        try {
          const location = parseCharacterMainFileLocation(relativePath);
          const isLegacy = isLegacyCharacterMainFile(relativePath);
          if (!location && !isLegacy) continue;

          const loaded = await this.loadCharacterFromFile(
            absolutePath,
            relativePath,
            location?.draft
          );
          if (loaded) {
            records.push(loaded.character);
            if (loaded.assignedId) {
              needsIdPersist.push(loaded.character);
            }
          }
        } catch (error) {
          this.logger.error(`Failed to load character from ${relativePath}:`, error);
        }
      }

      this.assignUniqueCharacterIds(records, needsIdPersist);

      const characters = records
        .filter((record) => !record.draft && !record.lore)
        .sort((a, b) => a.name.localeCompare(b.name));
      const lore = records.filter(record => !record.draft && record.lore).sort((a, b) => a.name.localeCompare(b.name));
      const drafts = records
        .filter((record) => record.draft)
        .sort((a, b) => b.modified.getTime() - a.modified.getTime());
      await this.persistAssignedIdsAndRemap(records, needsIdPersist);
      this.charactersSubject.next(characters);
      this.loreSubject.next(lore);
      this.draftsSubject.next(drafts);
      this.hasLoadedForCurrentProject = true;
    } catch (error) {
      this.logger.error('Failed to load characters', error);
      throw new Error(`Failed to load characters: ${error}`);
    }
  }

  /**
   * Loads a character from its main markdown file.
   */
  private async loadCharacterFromFile(
    absolutePath: string,
    relativePath: string,
    draftFromPath?: boolean
  ): Promise<{ character: Character; assignedId: boolean } | null> {
    try {
      const readResult = await this.electronService.readFile(absolutePath);
      if (!readResult.success) {
        this.logger.error(`Failed to read character file ${absolutePath}:`, readResult.error);
        return null;
      }

      const parseResult = parseMarkdown<CharacterFrontmatter>(readResult.content!);
      if (!parseResult.success) {
        this.logger.error(`Failed to parse character file ${absolutePath}:`, parseResult.error);
        return null;
      }

      const { frontmatter, content } = parseResult.data!;

      // Folder-based records derive lifecycle state from their location. The
      // frontmatter flag remains readable only for the legacy flat-file format.
      const isDraft = draftFromPath ?? frontmatter.draft === true;
      // Active character files retain their existing integrity requirement.
      if (!isDraft && !frontmatter.name) {
        this.logger.error(`Character file missing required name field: ${absolutePath}`);
        return null;
      }

      const books = frontmatter.books || [];
      const { created, modified } = await this.resolveCharacterTimestamps(
        absolutePath,
        frontmatter.created,
        frontmatter.modified
      );
      const normalizedRelativePath = normalizeCharacterRelativePath(relativePath);
      const storedId = typeof frontmatter.id === 'string' ? frontmatter.id.trim() : '';
      const assignedId = !storedId;
      const character: Character = {
        id: storedId || generateId(),
        draft: isDraft || undefined,
        lore: !isDraft && frontmatter.lore === true || undefined,
        name: typeof frontmatter.name === 'string' ? frontmatter.name : '',
        aliases: normalizeAliases(frontmatter.aliases),
        category: frontmatter.category || (frontmatter.lore ? '' : 'uncategorized'),
        tags: frontmatter.tags || [],
        books,
        bookCategories: normalizeBookCategories(frontmatter.bookCategories, books),
        bookTags: normalizeBookTags(frontmatter.bookTags, books),
        thumbnails: normalizeThumbnailsMap(frontmatter.thumbnails),
        bookThumbnails: normalizeBookThumbnailsMap(frontmatter.bookThumbnails, books),
        prompts: normalizePrompts(frontmatter.prompts),
        ...lifeFields(frontmatter.born, frontmatter.died, frontmatter.residence),
        content: content || '',
        created,
        modified,
        relativePath: normalizedRelativePath,
        filePath: absolutePath,
      };

      return { character, assignedId };
    } catch (error) {
      this.logger.error(`Failed to load character from ${absolutePath}`, error);
      return null;
    }
  }

  private assignUniqueCharacterIds(characters: Character[], needsIdPersist: Character[]): void {
    const seen = new Set<string>();
    for (const character of characters) {
      if (!character.id || seen.has(character.id)) {
        character.id = generateId();
        if (!needsIdPersist.includes(character)) {
          needsIdPersist.push(character);
        }
      }
      seen.add(character.id);
    }
  }

  private async persistAssignedIdsAndRemap(
    characters: Character[],
    needsIdPersist: Character[]
  ): Promise<void> {
    for (const character of needsIdPersist) {
      try {
        await this.saveCharacterToFile(character);
      } catch (error) {
        this.logger.error(`Failed to persist stable id for ${character.relativePath}`, error);
      }
    }

    const idMap = buildCharacterIdRemap(characters);
    if (idMap.size === 0) {
      return;
    }

    try {
      await this.projectService.remapCharacterIds(idMap);
    } catch (error) {
      this.logger.error('Failed to remap character ids in project metadata', error);
    }

    try {
      await this.plotBoardService.remapCharacterIdsAcrossProject(idMap);
    } catch (error) {
      this.logger.error('Failed to remap character ids in plot boards', error);
    }

    // Cast references live in casts.json (CastService handles the rewrite)
    try {
      await this.castService.remapCharacterIds(idMap);
    } catch (error) {
      this.logger.error('Failed to remap character ids in casts.json', error);
    }
  }

  /**
   * Parse frontmatter ISO timestamps into Dates; when missing, backfill from file stats.
   * Character keeps Date; CharacterFrontmatter stores ISO strings on disk.
   */
  private async resolveCharacterTimestamps(
    absolutePath: string,
    createdRaw?: string,
    modifiedRaw?: string
  ): Promise<{ created: Date; modified: Date }> {
    let created = createdRaw ? new Date(createdRaw) : null;
    let modified = modifiedRaw ? new Date(modifiedRaw) : null;

    if (created && Number.isNaN(created.getTime())) {
      created = null;
    }
    if (modified && Number.isNaN(modified.getTime())) {
      modified = null;
    }

    if (!created || !modified) {
      const statsResult = await this.electronService.getFileStats(absolutePath);
      if (statsResult.success && statsResult.stats) {
        const ctime = new Date(statsResult.stats.ctime);
        const mtime = new Date(statsResult.stats.mtime);
        if (!created && !Number.isNaN(ctime.getTime())) {
          created = ctime;
        }
        if (!modified && !Number.isNaN(mtime.getTime())) {
          modified = mtime;
        }
      }
    }

    const fallback = new Date();
    return {
      created: created ?? fallback,
      modified: modified ?? created ?? fallback,
    };
  }

  private async findAvailableFolderName(
    parentPath: string,
    name: string,
    id: string,
    currentFolderPath?: string
  ): Promise<string> {
    const base = asciiSlugify(name) || 'unnamed';
    const normalizedCurrent = currentFolderPath?.replace(/\\/g, '/');
    const isAvailable = async (folderName: string): Promise<boolean> => {
      const candidate = pathJoin(parentPath, folderName);
      return candidate === normalizedCurrent || !(await this.electronService.fileExists(candidate));
    };

    if (await isAvailable(base)) return base;

    const idPart = asciiSlugify(id).slice(-8) || 'character';
    const withId = `${base}-${idPart}`;
    if (await isAvailable(withId)) return withId;

    let suffix = 2;
    while (!(await isAvailable(`${withId}-${suffix}`))) suffix += 1;
    return `${withId}-${suffix}`;
  }

  private characterPaths(
    charactersPath: string,
    folderName: string,
    draft: boolean
  ): { folderPath: string; filePath: string; relativePath: string } {
    const relativeFolder = draft
      ? pathJoin(CHARACTER_DRAFTS_FOLDER, folderName)
      : folderName;
    const relativePath = pathJoin(relativeFolder, `${folderName}.md`);
    const folderPath = pathJoin(charactersPath, relativeFolder);
    return {
      folderPath,
      filePath: pathJoin(charactersPath, relativePath),
      relativePath,
    };
  }

  /**
   * Creates `<characters>/<slug>/<slug>.md`.
   */
  async createCharacter(data: CharacterFormData): Promise<Character> {
    if (data.lore && !data.name.trim()) throw new Error('A name is required for a Lore figure.');
    let createdFolderPath: string | null = null;
    try {
      const books = data.books || [];
      // Validate book references
      await this.validateBookReferences(books);
      const bookCategories = normalizeBookCategories(data.bookCategories, books);
      await this.validateBookCategoryReferences(bookCategories);
      const bookTags = normalizeBookTags(data.bookTags, books);
      await this.validateBookTagReferences(bookTags);

      const id = generateId();
      const charactersPath = this.projectService.getCharactersFolderPath();
      const folderName = await this.findAvailableFolderName(charactersPath, data.name, id);
      const { folderPath, filePath, relativePath } = this.characterPaths(
        charactersPath,
        folderName,
        false
      );
      assertIpcSuccess(
        await this.electronService.createDirectory(folderPath),
        'Create character directory'
      );
      createdFolderPath = folderPath;

      const now = new Date();
      const character: Character = {
        id,
        name: data.name,
        lore: data.lore || undefined,
        aliases: normalizeAliases(data.aliases),
        category: data.category || '',
        tags: data.tags || [],
        books,
        bookCategories,
        bookTags,
        thumbnails: normalizeThumbnailsMap(data.thumbnails),
        bookThumbnails: normalizeBookThumbnailsMap(data.bookThumbnails, books),
        prompts: normalizePrompts(data.prompts),
        ...lifeFields(data.born, data.died, data.residence),
        content: data.content || '',
        created: now,
        modified: now,
        relativePath,
        filePath,
      };

      // Save character to file
      await this.saveCharacterToFile(character);

      // Update in-memory list
      const subject = this.collectionFor(character);
      const currentCharacters = subject.value;
      const updatedCharacters = [...currentCharacters, character].sort((a, b) => a.name.localeCompare(b.name));
      subject.next(updatedCharacters);

      return character;
    } catch (error) {
      if (createdFolderPath) {
        // Rollback only: permanent delete of a folder we just created. Never stage.
        await this.electronService.deleteDirectoryRecursive(createdFolderPath);
      }
      this.logger.error('Failed to create character', error);
      throw new Error(`Failed to create character: ${error}`);
    }
  }

  /** Creates a draft. User-authored fields may all be empty. */
  async createDraft(data: CharacterFormData): Promise<Character> {
    let createdFolderPath: string | null = null;
    try {
      const books = data.books || [];
      await this.validateBookReferences(books);
      const bookCategories = normalizeBookCategories(data.bookCategories, books);
      await this.validateBookCategoryReferences(bookCategories);
      const bookTags = normalizeBookTags(data.bookTags, books);
      await this.validateBookTagReferences(bookTags);

      const id = generateId();
      const charactersPath = this.projectService.getCharactersFolderPath();
      const draftsPath = pathJoin(charactersPath, CHARACTER_DRAFTS_FOLDER);
      const folderName = await this.findAvailableFolderName(draftsPath, data.name, id);
      const { folderPath, filePath, relativePath } = this.characterPaths(
        charactersPath,
        folderName,
        true
      );
      assertIpcSuccess(
        await this.electronService.createDirectory(folderPath),
        'Create character draft directory'
      );
      createdFolderPath = folderPath;
      const now = new Date();
      const draft: Character = {
        id,
        draft: true,
        name: data.name || '',
        aliases: normalizeAliases(data.aliases),
        category: data.category || '',
        tags: data.tags || [],
        books,
        bookCategories,
        bookTags,
        thumbnails: normalizeThumbnailsMap(data.thumbnails),
        bookThumbnails: normalizeBookThumbnailsMap(data.bookThumbnails, books),
        prompts: normalizePrompts(data.prompts),
        ...lifeFields(data.born, data.died, data.residence),
        content: data.content || '',
        created: now,
        modified: now,
        relativePath,
        filePath,
      };

      const localizedDraft = await this.localizeDraftImages(draft);

      await this.saveCharacterToFile(localizedDraft);
      this.draftsSubject.next([localizedDraft, ...this.draftsSubject.value]);
      return localizedDraft;
    } catch (error) {
      if (createdFolderPath) {
        // Rollback only: permanent delete of a folder we just created. Never stage.
        await this.electronService.deleteDirectoryRecursive(createdFolderPath);
      }
      this.logger.error('Failed to create character draft', error);
      throw new Error(`Failed to create character draft: ${error}`);
    }
  }

  /**
   * Copies draft thumbnails stored in the shared images folder into the draft's
   * own `img/` folder and rewrites their references, so drafts are self-contained.
   * References already inside the character folder are left untouched.
   */
  private async localizeDraftImages(character: Character): Promise<Character> {
    if (!character.draft || !isFolderBasedCharacterPath(character.relativePath)) {
      return character;
    }
    const imagesRoot = (
      this.projectService.getCurrentProject()?.metadata?.settings?.imagesFolder?.trim() || 'img'
    ).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!imagesRoot) {
      return character;
    }
    const prefix = `${imagesRoot}/`;
    return this.copyReferencedImages(character, character, (ref) => ref.startsWith(prefix), false);
  }

  /**
   * Copies each portrait of `source` accepted by `shouldCopy` into `<target folder>/img/`
   * (never overwriting: names get `-1`, `-2`…) and returns `target` with those
   * references rewritten to project-relative wikilinks. Missing images keep their
   * reference. With `strict`, a failed copy throws instead of keeping the reference.
   */
  private async copyReferencedImages(
    target: Character,
    source: Character,
    shouldCopy: (projectRelativeRef: string) => boolean,
    strict: boolean
  ): Promise<Character> {
    const projectPath = this.projectService.getCurrentProject()?.path;
    if (!projectPath) return target;
    const projectRoot = projectPath.replace(/\\/g, '/').replace(/\/+$/, '');
    const sourceDirectory = isFolderBasedCharacterPath(source.relativePath)
      ? pathDirname(source.filePath)
      : undefined;
    const targetDirectory = pathJoin(pathDirname(target.filePath), 'img');
    const targetRelativeDirectory = targetDirectory.replace(/\\/g, '/').startsWith(`${projectRoot}/`)
      ? targetDirectory.replace(/\\/g, '/').slice(projectRoot.length + 1)
      : null;
    if (!targetRelativeDirectory) return target;

    const copied = new Map<string, string>();
    const copyOne = async (raw: string): Promise<string> => {
      const parsed = parseThumbnailReference(raw || '');
      if (!parsed) return raw;
      const normalized = parsed.replace(/\\/g, '/').replace(/^\.?\/+/, '');
      if (!shouldCopy(normalized)) return raw;
      const sourceAbsolute = resolveThumbnailPath(projectPath, normalized, sourceDirectory);
      const already = copied.get(sourceAbsolute);
      if (already) return already;
      try {
        if (!(await this.electronService.fileExists(sourceAbsolute))) {
          return raw;
        }
        if (!(await this.electronService.isDirectory(targetDirectory))) {
          assertIpcSuccess(
            await this.electronService.createDirectory(targetDirectory),
            'Create character image directory'
          );
        }

        const fileName = normalized.split('/').pop() || 'image';
        const dotIndex = fileName.lastIndexOf('.');
        const stem = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
        const extension = dotIndex > 0 ? fileName.slice(dotIndex) : '';
        let availableName = fileName;
        for (
          let attempt = 1;
          await this.electronService.fileExists(pathJoin(targetDirectory, availableName));
          attempt++
        ) {
          availableName = `${stem}-${attempt}${extension}`;
        }

        assertIpcSuccess(
          await this.electronService.copyFile(sourceAbsolute, pathJoin(targetDirectory, availableName)),
          'Copy image into character folder'
        );
        const rewritten = formatThumbnailWikiLink(`${targetRelativeDirectory}/${availableName}`);
        copied.set(sourceAbsolute, rewritten);
        return rewritten;
      } catch (error) {
        if (strict) throw error;
        this.logger.error('Failed to copy image into character folder', error);
        return raw;
      }
    };

    let changed = false;
    const nextThumbnails: Record<string, string> = {};
    for (const [style, raw] of Object.entries(source.thumbnails || {})) {
      const rewritten = await copyOne(raw);
      if (rewritten !== raw) changed = true;
      nextThumbnails[style] = rewritten;
    }
    const nextBookThumbnails: Record<string, Record<string, string>> = {};
    for (const [bookId, bookMap] of Object.entries(source.bookThumbnails || {})) {
      const inner: Record<string, string> = {};
      for (const [style, raw] of Object.entries(bookMap || {})) {
        const rewritten = await copyOne(raw);
        if (rewritten !== raw) changed = true;
        inner[style] = rewritten;
      }
      nextBookThumbnails[bookId] = inner;
    }

    if (!changed) {
      return target;
    }
    return {
      ...target,
      thumbnails: source.thumbnails ? nextThumbnails : target.thumbnails,
      bookThumbnails: source.bookThumbnails ? nextBookThumbnails : target.bookThumbnails,
    };
  }

  private rewriteMovedThumbnailReferences(
    character: Character,
    oldFolderPath: string,
    newFolderPath: string
  ): Pick<Character, 'thumbnails' | 'bookThumbnails'> {
    const projectPath = this.projectService.getCurrentProject()?.path?.replace(/\\/g, '/');
    if (!projectPath) {
      return { thumbnails: character.thumbnails, bookThumbnails: character.bookThumbnails };
    }

    const toRelative = (absolutePath: string): string =>
      absolutePath.replace(/\\/g, '/').replace(`${projectPath.replace(/\/+$/, '')}/`, '');
    const oldPrefix = `${toRelative(oldFolderPath).replace(/\/+$/, '')}/`;
    const newPrefix = `${toRelative(newFolderPath).replace(/\/+$/, '')}/`;
    const rewrite = (raw: string): string => {
      const parsed = parseThumbnailReference(raw);
      if (!parsed || !parsed.replace(/\\/g, '/').startsWith(oldPrefix)) return raw;
      return raw.replace(parsed, `${newPrefix}${parsed.replace(/\\/g, '/').slice(oldPrefix.length)}`);
    };
    const rewriteMap = (map?: Record<string, string>): Record<string, string> | undefined =>
      map
        ? Object.fromEntries(Object.entries(map).map(([style, raw]) => [style, rewrite(raw)]))
        : undefined;

    return {
      thumbnails: rewriteMap(character.thumbnails),
      bookThumbnails: character.bookThumbnails
        ? Object.fromEntries(
            Object.entries(character.bookThumbnails).map(([bookId, map]) => [
              bookId,
              rewriteMap(map) || {},
            ])
          )
        : undefined,
    };
  }

  /** Moves a folder-based record and keeps its main/book filenames aligned with the folder. */
  private async relocateFolderCharacter(
    character: Character,
    name: string,
    draft: boolean
  ): Promise<Character> {
    const charactersPath = this.projectService.getCharactersFolderPath();
    const oldFolderPath = pathDirname(character.filePath);
    const targetParent = draft
      ? pathJoin(charactersPath, CHARACTER_DRAFTS_FOLDER)
      : charactersPath;
    const folderName = await this.findAvailableFolderName(
      targetParent,
      name,
      character.id,
      oldFolderPath
    );
    const destination = this.characterPaths(charactersPath, folderName, draft);
    const oldMainName = pathBasename(character.filePath);
    const stagedMainPath = pathJoin(destination.folderPath, oldMainName);

    if (oldFolderPath !== destination.folderPath) {
      const folderMove = await this.electronService.moveDirectory(
        oldFolderPath,
        destination.folderPath
      );
      if (!folderMove.success) {
        throw new Error(`Failed to move character directory: ${folderMove.error}`);
      }
    }

    const movedSidecars: Array<{ from: string; to: string }> = [];
    try {
      if (oldMainName !== pathBasename(destination.filePath)) {
        const stagedRecord = { ...character, filePath: stagedMainPath };
        const destinationRecord = { ...character, filePath: destination.filePath };
        for (const bookId of character.books || []) {
          const from = this.getBookPageFilePath(stagedRecord, bookId);
          if (!(await this.electronService.fileExists(from))) continue;
          const to = this.getBookPageFilePath(destinationRecord, bookId);
          const sidecarMove = await this.electronService.moveDirectory(from, to);
          if (!sidecarMove.success) {
            throw new Error(`Failed to rename book page: ${sidecarMove.error}`);
          }
          movedSidecars.push({ from, to });
        }

        const mainMove = await this.electronService.moveDirectory(
          stagedMainPath,
          destination.filePath
        );
        if (!mainMove.success) {
          throw new Error(`Failed to rename character file: ${mainMove.error}`);
        }
      }
    } catch (error) {
      for (const moved of movedSidecars.reverse()) {
        await this.electronService.moveDirectory(moved.to, moved.from);
      }
      if (oldFolderPath !== destination.folderPath) {
        await this.electronService.moveDirectory(destination.folderPath, oldFolderPath);
      }
      throw error;
    }

    return {
      ...character,
      ...this.rewriteMovedThumbnailReferences(
        character,
        oldFolderPath,
        destination.folderPath
      ),
      draft: draft || undefined,
      name,
      relativePath: destination.relativePath,
      filePath: destination.filePath,
    };
  }

  /**
   * Duplicates a character, Lore figure or draft (as last saved) under `name`.
   * The copy gets a new id, its own folder (in `@drafts/` for a draft), copies of
   * its per-book pages renamed to the new slug, no aliases, and its own copy of every
   * referenced portrait in `<folder>/img/`. Only files inside the new folder are
   * written: the original and House, cast, pinboard, plot-board and project
   * files are untouched, so the copy belongs to none of them. On failure the new
   * folder is removed. Callers pick a unique name ({@link nextCopyName}).
   */
  async duplicateCharacter(id: string, name: string): Promise<Character> {
    const source = this.findRecord(id);
    if (!source) throw new Error('Character not found');

    let createdFolderPath: string | null = null;
    try {
      const newId = generateId();
      const draft = !!source.draft;
      const charactersPath = this.projectService.getCharactersFolderPath();
      const parentPath = draft ? pathJoin(charactersPath, CHARACTER_DRAFTS_FOLDER) : charactersPath;
      const folderName = await this.findAvailableFolderName(parentPath, name, newId);
      const { folderPath, filePath, relativePath } = this.characterPaths(charactersPath, folderName, draft);
      assertIpcSuccess(
        await this.electronService.createDirectory(folderPath),
        'Create character directory'
      );
      createdFolderPath = folderPath;

      const now = new Date();
      let copy: Character = {
        ...source,
        id: newId,
        name,
        // Aliases identify the original; copying them would make existing links ambiguous.
        aliases: [],
        tags: [...source.tags],
        books: [...source.books],
        bookCategories: source.bookCategories ? { ...source.bookCategories } : undefined,
        bookTags: source.bookTags
          ? Object.fromEntries(Object.entries(source.bookTags).map(([book, tags]) => [book, [...tags]]))
          : undefined,
        prompts: (source.prompts || []).map((prompt) => ({ ...prompt })),
        created: now,
        modified: now,
        relativePath,
        filePath,
      };

      for (const bookId of source.books) {
        const from = this.getBookPageFilePath(source, bookId);
        if (!(await this.electronService.fileExists(from))) continue;
        assertIpcSuccess(
          await this.electronService.copyFile(from, this.getBookPageFilePath(copy, bookId)),
          'Copy book page'
        );
      }

      copy = await this.copyReferencedImages(copy, source, () => true, true);
      await this.saveCharacterToFile(copy);

      const subject = this.collectionFor(copy);
      if (!subject.value.some((candidate) => candidate.id === copy.id)) {
        subject.next(
          draft
            ? [copy, ...subject.value]
            : [...subject.value, copy].sort((a, b) => a.name.localeCompare(b.name))
        );
      }
      return copy;
    } catch (error) {
      if (createdFolderPath) {
        // Rollback only: permanent delete of a folder we just created. Never stage.
        await this.electronService.deleteDirectoryRecursive(createdFolderPath);
      }
      this.logger.error('Failed to duplicate character', error);
      throw new Error(`Failed to duplicate character: ${error instanceof Error ? error.message : error}`);
    }
  }

  /** All names, aliases and wikilink stems used by characters, Lore and drafts. */
  getRecordNames(): string[] {
    return [...this.getReferenceCharactersSnapshot(), ...this.draftsSubject.value].flatMap((record) => [
      record.name,
      ...normalizeAliases(record.aliases),
      pathBasename(record.relativePath.replace(/\\/g, '/'), '.md'),
    ]);
  }

  /** Moves an explicitly saved draft into Characters or Lore, preserving its identity. */
  async promoteDraft(id: string, collection: 'characters' | 'lore' = 'characters'): Promise<Character> {
    const draft = this.getDraftById(id);
    if (!draft) {
      throw new Error('Character draft not found');
    }
    if (!draft.name.trim()) {
      throw new Error('A name is required before promoting this draft');
    }
    if (collection === 'characters' && !draft.category.trim()) {
      throw new Error('A category is required before promoting this draft');
    }

    const localizedDraft = await this.localizeDraftImages(draft);

    const relocated = isFolderBasedCharacterPath(localizedDraft.relativePath)
      ? await this.relocateFolderCharacter(localizedDraft, localizedDraft.name, false)
      : localizedDraft;
    const promoted: Character = { ...relocated, draft: undefined, lore: collection === 'lore' || undefined, modified: new Date() };
    try {
      await this.saveCharacterToFile(promoted);
    } catch (error) {
      if (relocated.filePath !== draft.filePath) {
        await this.relocateFolderCharacter(relocated, draft.name, true);
      }
      throw error;
    }

    this.draftsSubject.next(this.draftsSubject.value.filter((item) => item.id !== id));
    const destination = this.collectionFor(promoted);
    destination.next(
      [...destination.value, promoted].sort((a, b) => a.name.localeCompare(b.name))
    );
    return promoted;
  }

  /** Demotes an active folder-based character back into the drafts collection. */
  async moveToDraft(id: string): Promise<Character> {
    const character = this.getCharacterById(id);
    if (!character) {
      throw new Error('Character not found');
    }
    if (!isFolderBasedCharacterPath(character.relativePath)) {
      throw new Error('Only characters stored in folders can be moved to drafts');
    }

    const relocated = await this.relocateFolderCharacter(character, character.name, true);
    const draft: Character = { ...relocated, draft: true, lore: undefined, modified: new Date() };
    try {
      await this.saveCharacterToFile(draft);
    } catch (error) {
      if (relocated.filePath !== character.filePath) {
        await this.relocateFolderCharacter(relocated, character.name, false);
      }
      throw error;
    }

    const source = this.collectionFor(character);
    source.next(source.value.filter((item) => item.id !== id));
    this.draftsSubject.next([...this.draftsSubject.value, draft]);
    return draft;
  }

  /**
   * Updates an existing character and saves changes to disk.
   *
   * Moving/renaming the file is only done when the character `name` changes.
   * Changing `category` or `name` keeps `character.id` stable; only `relativePath` changes on rename.
   */
  async updateCharacter(
    id: string,
    data: Partial<CharacterFormData>
  ): Promise<Character | null> {
    requireProject(this.projectService.getCurrentProject());

    try {
      // Validate book references if books are being updated
      if (data.books) {
        await this.validateBookReferences(data.books);
      }

      const isDraft = !!this.getDraftById(id);
      const sourceSubject = this.collectionFor(this.findRecord(id));
      const characters = sourceSubject.value;
      const existingCharacter = this.findRecord(id);
      const index = existingCharacter
        ? characters.findIndex((char) => char.id === existingCharacter.id)
        : -1;

      if (!existingCharacter || index === -1) {
        return null;
      }

      const nextLore = !isDraft && (data.lore ?? existingCharacter.lore);
      if (nextLore && !(data.name ?? existingCharacter.name).trim()) {
        throw new Error('A name is required for a Lore figure.');
      }

      let newFilePath = existingCharacter.filePath;
      let newRelativePath = existingCharacter.relativePath;
      let relocatedCharacter = existingCharacter;

      // Category changes only update frontmatter; file moves/renames happen only on name changes.
      const nameChanged = data.name && data.name !== existingCharacter.name;

      if (nameChanged) {
        const newName = data.name || existingCharacter.name;
        if (isFolderBasedCharacterPath(existingCharacter.relativePath)) {
          relocatedCharacter = await this.relocateFolderCharacter(
            existingCharacter,
            newName,
            isDraft
          );
          newFilePath = relocatedCharacter.filePath;
          newRelativePath = relocatedCharacter.relativePath;
        } else {
          // Transitional behavior for the former `_name.md` layout.
          const newFilename = `_${asciiSlugify(newName) || 'unnamed'}.md`;
          const oldRelDir = pathDirname(existingCharacter.relativePath);
          newRelativePath = oldRelDir === '.'
            ? newFilename
            : pathJoin(oldRelDir, newFilename);
          const destFilePath = pathJoin(pathDirname(existingCharacter.filePath), newFilename);
          const moveResult = await this.electronService.moveDirectory(
            existingCharacter.filePath,
            destFilePath
          );
          if (!moveResult.success) {
            throw new Error(`Failed to move character file: ${moveResult.error}`);
          }
          newFilePath = destFilePath;
        }
      }

      const nextBooks = data.books ?? existingCharacter.books;
      // Overrides naming a category or tag deleted in Settings are dropped, not
      // rejected, so a stale id can never make the character unsaveable.
      const { bookCategories: nextBookCategories, bookTags: nextBookTags } =
        this.dropDeletedOverrideIds(
          normalizeBookCategories(
            'bookCategories' in data ? data.bookCategories : existingCharacter.bookCategories,
            nextBooks
          ),
          normalizeBookTags(
            'bookTags' in data ? data.bookTags : existingCharacter.bookTags,
            nextBooks
          )
        );
      await this.validateBookCategoryReferences(nextBookCategories);
      await this.validateBookTagReferences(nextBookTags);
      const nextBookThumbnails = normalizeBookThumbnailsMap(
        'bookThumbnails' in data ? data.bookThumbnails : relocatedCharacter.bookThumbnails,
        nextBooks
      );

      // Create updated character
      const updatedCharacter: Character = {
        ...relocatedCharacter,
        name: data.name ?? existingCharacter.name,
        lore: nextLore || undefined,
        aliases: 'aliases' in data ? normalizeAliases(data.aliases) : existingCharacter.aliases,
        category: data.category ?? existingCharacter.category,
        tags: data.tags ?? existingCharacter.tags,
        books: nextBooks,
        bookCategories: nextBookCategories,
        bookTags: nextBookTags,
        thumbnails: 'thumbnails' in data
          ? normalizeThumbnailsMap(data.thumbnails)
          : relocatedCharacter.thumbnails,
        bookThumbnails: nextBookThumbnails,
        prompts: data.prompts !== undefined ? normalizePrompts(data.prompts) : existingCharacter.prompts,
        born: 'born' in data ? normalizeLifeDate(data.born) : existingCharacter.born,
        died: 'died' in data ? normalizeLifeDate(data.died) : existingCharacter.died,
        residence: 'residence' in data ? normalizeResidence(data.residence) : existingCharacter.residence,
        content: data.content !== undefined ? data.content : existingCharacter.content,
        modified: new Date(),
        relativePath: newRelativePath,
        filePath: newFilePath,
      };

      // Drafts whose thumbnails still reference the shared images folder become self-contained.
      const finalCharacter = isDraft
        ? await this.localizeDraftImages(updatedCharacter)
        : updatedCharacter;

      // Save updated character to file
      await this.saveCharacterToFile(finalCharacter);

      // Portrait edits must refresh cached URLs, including files overwritten under the same name.
      const thumbnailsProvided = 'thumbnails' in data || 'bookThumbnails' in data;
      const thumbnailsChanged =
        ('thumbnails' in data && !thumbnailsMapsEqual(data.thumbnails, existingCharacter.thumbnails)) ||
        ('bookThumbnails' in data && !bookThumbnailsMapsEqual(data.bookThumbnails, existingCharacter.bookThumbnails));
      if (thumbnailsProvided || thumbnailsChanged) {
        const oldPaths = this.collectCharacterThumbnailPaths(existingCharacter);
        const newPaths = this.collectCharacterThumbnailPaths(finalCharacter);
        const overwritten = [...oldPaths].filter((thumbnailPath) => newPaths.has(thumbnailPath));
        this.removeCachedThumbnailsForCharacter(existingCharacter.id);
        this.invalidateThumbnailPaths(overwritten);
      }

      // Update in-memory list
      const updatedCharacters = [...characters];
      updatedCharacters[index] = updatedCharacter;
      const sortedCharacters = updatedCharacters.sort((a, b) =>
        isDraft
          ? b.modified.getTime() - a.modified.getTime()
          : a.name.localeCompare(b.name)
      );
      const destinationSubject = this.collectionFor(finalCharacter);
      if (destinationSubject !== sourceSubject) {
        sourceSubject.next(characters.filter(character => character.id !== finalCharacter.id));
        destinationSubject.next([...destinationSubject.value, finalCharacter].sort((a, b) => a.name.localeCompare(b.name)));
      } else sourceSubject.next(sortedCharacters);

      return finalCharacter;
    } catch (error) {
      this.logger.error('Failed to update character', error);
      throw new Error(`Failed to update character: ${error}`);
    }
  }

  /**
   * Count affected resources for a character deletion (for confirmation dialog)
   */
  /**
   * Drops legacy frontmatter `prompts` once PromptService has moved them into a
   * prompt file. Leaves `modified` alone: this is a storage migration, not an edit.
   */
  async clearLegacyPrompts(id: string): Promise<void> {
    const existing = this.findRecord(id);
    if (!existing || !existing.prompts?.length) return;
    const subject = this.collectionFor(existing);
    const updated: Character = { ...existing, prompts: [] };
    await this.saveCharacterToFile(updated);
    subject.next(subject.value.map((c) => (c.id === id ? updated : c)));
  }

  async countCharacterReferences(id: string): Promise<{
    houses: { id: string; name: string }[];
    casts: { id: string; name: string }[];
    pinboards: { id: string; name: string }[];
    plotBoards: { id: string; name: string }[];
    prompts: { id: string; name: string }[];
  }> {
    const character = this.findRecord(id);
    if (!character) {
      return { houses: [], casts: [], pinboards: [], plotBoards: [], prompts: [] };
    }

    const isDraft = !!this.getDraftById(id);
    if (isDraft) {
      // Drafts are only ever linked from prompt files.
      const { prompts } = await this.referenceCleanup.countDraftReferences(id);
      return { houses: [], casts: [], pinboards: [], plotBoards: [], prompts };
    }

    return this.referenceCleanup.countCharacterReferences(id);
  }

  /**
   * Stage a character / draft / Lore figure for OS trash + Undo.
   * Order: remember name for prompt links → stageForTrash → memory/thumbnail → reference cleanup → UndoDeleteService.
   * Post-stage failures restore the staged path and roll back in-memory/refs.
   */
  async deleteCharacter(id: string): Promise<boolean> {
    try {
      const isDraft = !!this.getDraftById(id);
      const sourceSubject = this.collectionFor(this.findRecord(id));
      const characters = sourceSubject.value;
      const character = this.findRecord(id);

      if (!character) {
        return false;
      }

      const project = requireProject(this.projectService.getCurrentProject());
      const kind = character.draft ? 'draft' : character.lore ? 'lore' : 'character';
      const name = character.name || (isDraft ? 'Unnamed draft' : 'Untitled');
      const targetPath = isFolderBasedCharacterPath(character.relativePath)
        ? pathDirname(character.filePath)
        : character.filePath;

      // Before anything moves: a prompt link left behind (unreadable prompt
      // file, failed rollback) must show this name, not "Missing character".
      try {
        await this.referenceCleanup.rememberPromptLinkName('characters', character.id, name);
      } catch (nameError) {
        const err = `could not save its name for prompt links (${errorMessage(nameError)})`;
        this.notificationService.showError(trashStagingFailureMessage(name, err));
        throw new TrashStagingError(err);
      }

      const stageResult = await this.electronService.stageForTrash(
        project.path,
        targetPath,
        {
          kind,
          recordId: sanitizeTrashRecordId(character.id),
          name,
        }
      );
      if (!stageResult.success || !stageResult.token) {
        const err = stageResult.error || 'Unknown error';
        this.notificationService.showError(trashStagingFailureMessage(name, err));
        throw new TrashStagingError(err);
      }

      const token = stageResult.token;
      const recordId = character.id;
      const collection = sourceSubject;
      let referenceSnapshot: CharacterReferenceSnapshot | null = null;
      let cleanedRefs = false;

      const hasConflict = createNamesakeConflictCheck(
        recordId,
        name,
        () => collection.value,
        () => !!this.findRecord(recordId)
      );

      const buildUndoEntry = (): UndoDeleteEntry => ({
        kind,
        recordId,
        name,
        referenceSnapshot,
        expiresAt: stageResult.expiresAt,
        hasConflict,
        reload: async () => {
          await this.forceReloadCharacters({ keepPictures: true });
        },
        restoreReferences: async (snapshot) => {
          if (!snapshot) {
            return { restored: 0, skipped: [] };
          }
          return this.referenceCleanup.restoreCharacterReferences(
            snapshot as CharacterReferenceSnapshot
          );
        },
      });

      try {
        this.removeCachedThumbnailsForCharacter(character.id);
        sourceSubject.next(characters.filter((char) => char.id !== character.id));

        referenceSnapshot = isDraft
          ? await this.referenceCleanup.removeDraftReferences(character.id)
          : await this.referenceCleanup.removeCharacterReferences(character.id);
        cleanedRefs = true;

        this.undoDelete.register(token, buildUndoEntry());
      } catch (postError) {
        const errMsg = errorMessage(postError);
        const outcome = await restoreStagedOrOfferUndo({
          electron: this.electronService,
          undoDelete: this.undoDelete,
          notifications: this.notificationService,
          token,
          name,
          projectPath: project.path,
          buildUndoEntry,
        });

        if (outcome === 'restored') {
          sourceSubject.next(characters);
          if (cleanedRefs && referenceSnapshot) {
            try {
              await this.referenceCleanup.restoreCharacterReferences(referenceSnapshot);
            } catch (refError) {
              this.logger.error('Failed to restore character references after abort', refError);
            }
          }
          this.notificationService.showError(trashStagingFailureMessage(name, errMsg));
        }
        throw new TrashStagingError(errMsg);
      }

      this.duplicateNotices.dismiss(project.path, id);
      return true;
    } catch (error) {
      if (isTrashStagingError(error)) {
        throw error;
      }
      this.logger.error('Failed to delete character', error);
      throw new Error(`Failed to delete character: ${errorMessage(error)}`);
    }
  }

  /**
   * Refreshes a single character from disk (useful for external edits)
   */
  async refreshCharacter(id: string): Promise<Character | null> {
    try {
      const isDraft = !!this.getDraftById(id);
      const sourceSubject = this.collectionFor(this.findRecord(id));
      const characters = sourceSubject.value;
      const existingCharacter = this.findRecord(id);

      if (!existingCharacter) {
        return null;
      }

      // Check if file still exists
      const fileExists = await this.electronService.fileExists(existingCharacter.filePath);
      if (!fileExists) {
        // File was deleted externally, remove from memory
        const filteredCharacters = characters.filter((char) => char.id !== existingCharacter.id);
        sourceSubject.next(filteredCharacters);
        return null;
      }

      // Reload character from file
      const loaded = await this.loadCharacterFromFile(
        existingCharacter.filePath,
        existingCharacter.relativePath,
        parseCharacterMainFileLocation(existingCharacter.relativePath)?.draft
      );
      if (!loaded) {
        return null;
      }

      const refreshedCharacter = loaded.character;
      if (loaded.assignedId) {
        refreshedCharacter.id = existingCharacter.id;
      }

      // An external edit may change a record's draft or Lore status.
      // Repartition the public collections instead of leaving the
      // record in the collection it occupied before the edit.
      if (!!refreshedCharacter.draft !== isDraft || !!refreshedCharacter.lore !== !!existingCharacter.lore) {
        await this.forceReloadCharacters({ keepPictures: true });
        return this.findRecord(refreshedCharacter.id) || null;
      }

      // Update in-memory list
      const index = characters.findIndex((char) => char.id === existingCharacter.id);
      if (index !== -1) {
        const updatedCharacters = [...characters];
        updatedCharacters[index] = refreshedCharacter;
        const sortedCharacters = updatedCharacters.sort((a, b) =>
          isDraft
            ? b.modified.getTime() - a.modified.getTime()
            : a.name.localeCompare(b.name)
        );
        sourceSubject.next(sortedCharacters);
      }

      return refreshedCharacter;
    } catch (error) {
      this.logger.error('Failed to refresh character', error);
      return null;
    }
  }

  /**
   * Saves a character to a markdown file
   */
  private async saveCharacterToFile(character: Character): Promise<void> {
    try {
      const frontmatter: CharacterFrontmatter = {
        id: character.id,
        ...(character.lore ? { lore: true } : {}),
        // Folder-based drafts are identified by `@drafts`, not duplicated in metadata.
        ...(character.draft && !isFolderBasedCharacterPath(character.relativePath)
          ? { draft: true }
          : {}),
        name: character.name,
        ...(character.aliases && character.aliases.length > 0
          ? { aliases: character.aliases }
          : {}),
        ...(character.lore && !character.category ? {} : { category: character.category }),
        tags: character.tags,
        books: character.books,
        ...(character.bookCategories && Object.keys(character.bookCategories).length > 0
          ? { bookCategories: character.bookCategories }
          : {}),
        ...(character.bookTags && Object.keys(character.bookTags).length > 0
          ? { bookTags: character.bookTags }
          : {}),
        ...(character.thumbnails && Object.keys(character.thumbnails).length > 0
          ? { thumbnails: character.thumbnails }
          : {}),
        ...(character.bookThumbnails && Object.keys(character.bookThumbnails).length > 0
          ? { bookThumbnails: character.bookThumbnails }
          : {}),
        ...(character.prompts && character.prompts.length > 0 ? { prompts: character.prompts } : {}),
        ...lifeFrontmatter(character),
        created: character.created.toISOString(),
        modified: character.modified.toISOString(),
      };

      const markdownContent = generateMarkdown(frontmatter, character.content);

      const writeResult = await this.electronService.writeFileAtomic(character.filePath, markdownContent);
      if (!writeResult.success) {
        throw new Error(writeResult.error);
      }
    } catch (error) {
      throw new Error(`Failed to save character to ${character.filePath}: ${error}`);
    }
  }

  /**
   * Validates that all referenced books exist in project metadata
   */
  private async validateBookReferences(books: string[]): Promise<void> {
    if (!books || books.length === 0) {
      return; // No books to validate
    }

    // Get current project metadata to validate book references
    const project = requireProject(this.projectService.getCurrentProject());

    const availableBooks = project.metadata.books || [];
    const availableBookIds = availableBooks.map((book) => book.id);

    for (const bookId of books) {
      if (!availableBookIds.includes(bookId)) {
        throw new Error(`Referenced book '${bookId}' does not exist in project metadata`);
      }
    }
  }

  /**
   * Removes per-book category/tag override ids that are no longer in project
   * metadata (deleted in Settings). Empty overrides are dropped, as on load.
   */
  private dropDeletedOverrideIds(
    bookCategories: Record<string, string> | undefined,
    bookTags: Record<string, string[]> | undefined
  ): { bookCategories?: Record<string, string>; bookTags?: Record<string, string[]> } {
    const metadata = requireProject(this.projectService.getCurrentProject()).metadata;
    const categoryIds = new Set((metadata.categories || []).map((category) => category.id));
    const tagIds = new Set((metadata.tags || []).map((tag) => tag.id));

    const keptCategories = Object.entries(bookCategories ?? {}).filter(([, id]) => categoryIds.has(id));
    const keptTags = Object.entries(bookTags ?? {})
      .map(([bookId, tags]) => [bookId, tags.filter((id) => tagIds.has(id))] as const)
      .filter(([, tags]) => tags.length > 0);

    return {
      bookCategories: keptCategories.length > 0 ? Object.fromEntries(keptCategories) : undefined,
      bookTags: keptTags.length > 0 ? Object.fromEntries(keptTags) : undefined,
    };
  }

  /**
   * Validates that bookCategories keys are known books and values are known categories.
   */
  private async validateBookCategoryReferences(
    bookCategories?: Record<string, string>
  ): Promise<void> {
    if (!bookCategories || Object.keys(bookCategories).length === 0) {
      return;
    }

    const project = requireProject(this.projectService.getCurrentProject());

    const availableBookIds = new Set((project.metadata.books || []).map((book) => book.id));
    const availableCategoryIds = new Set(
      (project.metadata.categories || []).map((category) => category.id)
    );

    for (const [bookId, categoryId] of Object.entries(bookCategories)) {
      if (!availableBookIds.has(bookId)) {
        throw new Error(`Referenced book '${bookId}' does not exist in project metadata`);
      }
      if (!availableCategoryIds.has(categoryId)) {
        throw new Error(
          `Book category override '${categoryId}' for book '${bookId}' does not exist in project metadata`
        );
      }
    }
  }

  /**
   * Validates that bookTags keys are known books and values are known tags.
   */
  private async validateBookTagReferences(
    bookTags?: Record<string, string[]>
  ): Promise<void> {
    if (!bookTags || Object.keys(bookTags).length === 0) {
      return;
    }

    const project = requireProject(this.projectService.getCurrentProject());

    const availableBookIds = new Set((project.metadata.books || []).map((book) => book.id));
    const availableTagIds = new Set(
      (project.metadata.tags || []).map((tag) => tag.id)
    );

    for (const [bookId, tags] of Object.entries(bookTags)) {
      if (!availableBookIds.has(bookId)) {
        throw new Error(`Referenced book '${bookId}' does not exist in project metadata`);
      }
      for (const tagId of tags) {
        if (!availableTagIds.has(tagId)) {
          throw new Error(
            `Book tag override '${tagId}' for book '${bookId}' does not exist in project metadata`
          );
        }
      }
    }
  }

  /**
   * Handles file change events from the file watcher
   */
  private async handleFileChange(event: { type: string; path: string; filename: string }): Promise<void> {
    this.logger.log('File change detected:', event);

    if (!this.currentProjectPath) {
      return;
    }

    if (!event.filename.toLowerCase().endsWith('.md')) {
      return;
    }

    try {
      const charactersPath = this.projectService.getCharactersFolderPath();
      if (!event.path.startsWith(charactersPath)) {
        return;
      }

      const activeCharacters = this.charactersSubject.value;
      const drafts = this.draftsSubject.value;
      const character = [...activeCharacters, ...this.loreSubject.value, ...drafts].find(
        (char) => char.filePath === event.path
      );
      const normalizedRoot = charactersPath.replace(/\\/g, '/').replace(/\/+$/, '');
      const relativePath = event.path
        .replace(/\\/g, '/')
        .slice(normalizedRoot.length)
        .replace(/^\/+/, '');
      const isPotentialMainFile =
        !!parseCharacterMainFileLocation(relativePath) || isLegacyCharacterMainFile(relativePath);

      if (event.type === 'unlink') {
        if (character) {
          const collection = this.collectionFor(character);
          collection.next(collection.value.filter(char => char.filePath !== event.path));
          this.logger.log(`Character removed: ${character.name}`);
        }
      } else if (event.type === 'change' || event.type === 'add') {
        if (character) {
          await this.refreshCharacter(character.id);
          this.logger.log(`Character reloaded: ${character.name}`);
        } else if (isPotentialMainFile) {
          await this.forceReloadCharacters({ keepPictures: true });
          this.logger.log('Characters reloaded due to new file');
        }
      }
    } catch (error) {
      this.logger.error('Error handling file change', error);
    }
  }

  getCachedThumbnail(characterId: string, styleId?: string, bookId?: string): string | null {
    const style = styleId || this.projectService.getDefaultCharacterStyle();
    const key = thumbnailCacheKey(characterId, style, bookId);
    const cached = this.thumbnailDataUrls.get(key);
    if (cached && this.isThumbnailCached(key, cached)) return cached;
    if (cached) this.removeThumbnailKey(key);
    const character = this.findRecord(characterId);
    if (!character) return null;
    const absolutePath = this.resolveCharacterThumbnailPath(character, style, bookId);
    if (!absolutePath) return null;
    const shared = this.portraitCache.peek(absolutePath);
    if (!shared) return null;
    this.storeThumbnail(key, shared, character.modified?.toISOString() ?? '', absolutePath);
    return shared;
  }

  /**
   * Loads a character's thumbnail for a style from disk and caches it.
   * Resolves Obsidian wiki-link format [[img/path.png]] or plain paths.
   * Returns null when the style has no thumbnail set (caller should show placeholder).
   */
  async loadThumbnailForCharacter(
    character: Character,
    styleId?: string,
    bookId?: string
  ): Promise<string | null> {
    const style = styleId || this.projectService.getDefaultCharacterStyle();
    const raw = resolveThumbnailForBookStyle(
      character.thumbnails,
      character.bookThumbnails,
      bookId,
      style
    );
    if (!raw) {
      return null;
    }
    const absolutePath = this.resolveCharacterThumbnailPath(character, style, bookId);
    if (!absolutePath) {
      return null;
    }
    const epoch = this.thumbnailEpoch;
    const characterVersion = this.thumbnailCharacterVersions.get(character.id) || 0;
    const pathVersion = this.thumbnailPathVersions.get(absolutePath) || 0;
    try {
      const dataUrl = await this.portraitCache.load(absolutePath);
      if (!dataUrl) return null;
      if (
        epoch !== this.thumbnailEpoch ||
        (this.thumbnailCharacterVersions.get(character.id) || 0) !== characterVersion ||
        (this.thumbnailPathVersions.get(absolutePath) || 0) !== pathVersion
      ) {
        return null;
      }
      const key = thumbnailCacheKey(character.id, style, bookId);
      const modTime = character.modified?.toISOString() ?? '';
      this.storeThumbnail(key, dataUrl, modTime, absolutePath);
      return dataUrl;
    } catch (error) {
      this.logger.error(`Failed to load thumbnail for character ${character.name}:`, error);
      return null;
    }
  }

  /**
   * Batch loads thumbnails for characters for the given style (default style if omitted).
   */
  async loadThumbnailsForCharacters(
    characters: Character[],
    styleId?: string,
    bookId?: string
  ): Promise<void> {
    const project = this.projectService.getCurrentProject();
    if (!project?.path) {
      return;
    }
    const style = styleId || this.projectService.getDefaultCharacterStyle();
    const toLoad = characters.filter((c) => {
      const raw = resolveThumbnailForBookStyle(c.thumbnails, c.bookThumbnails, bookId, style);
      return !!raw && !this.thumbnailDataUrls.has(thumbnailCacheKey(c.id, style, bookId));
    });
    const loads = toLoad.map((char) => this.loadThumbnailForCharacter(char, style, bookId));
    const paths = toLoad
      .map((char) => this.resolveCharacterThumbnailPath(char, style, bookId))
      .filter((thumbnailPath): thumbnailPath is string => !!thumbnailPath);
    this.portraitCache.prioritize(paths);
    await Promise.all(loads);
  }

  setCachedThumbnail(
    characterId: string,
    styleId: string,
    dataUrl: string,
    modificationTime: string,
    bookId?: string
  ): void {
    const key = thumbnailCacheKey(characterId, styleId, bookId);
    this.storeThumbnail(key, dataUrl, modificationTime);
  }

  getCachedThumbnailModTime(characterId: string, styleId?: string, bookId?: string): string | null {
    const style = styleId || this.projectService.getDefaultCharacterStyle();
    return this.thumbnailModificationTimes.get(thumbnailCacheKey(characterId, style, bookId)) || null;
  }

  /** Removes all cached style variants for a character. */
  removeCachedThumbnailsForCharacter(characterId: string): void {
    this.thumbnailCharacterVersions.set(characterId, ++this.thumbnailVersionSeq);
    const prefix = `${characterId}:`;
    for (const key of [...this.thumbnailDataUrls.keys()]) {
      if (key.startsWith(prefix) || key === characterId) {
        this.removeThumbnailKey(key);
      }
    }
  }

  /**
   * Gets cached thumbnail data URLs for a style as Map<characterId, dataUrl>
   * (for passing to child components that key by character id only).
   */
  getAllCachedThumbnails(styleId?: string, bookId?: string): Map<string, string> {
    const style = styleId || this.projectService.getDefaultCharacterStyle();
    const result = new Map<string, string>();
    const suffix = bookId ? `:${bookId}:${style}` : `:${style}`;
    for (const [key, value] of [...this.thumbnailDataUrls]) {
      // Book-specific cache entries also end with :style; exclude them from the
      // main-context map so switching back from a book cannot show the wrong image.
      if (!bookId && key.split(':').length !== 2) continue;
      if (!this.isThumbnailCached(key, value)) {
        this.removeThumbnailKey(key);
        continue;
      }
      if (key.endsWith(suffix)) {
        const characterId = key.slice(0, -suffix.length);
        result.set(characterId, value);
      }
    }
    const known = [
      ...this.charactersSubject.value,
      ...this.loreSubject.value,
      ...this.draftsSubject.value,
    ];
    for (const character of known) {
      if (result.has(character.id)) continue;
      const key = thumbnailCacheKey(character.id, style, bookId);
      const direct = this.thumbnailDataUrls.get(key);
      if (direct && this.isThumbnailCached(key, direct)) {
        result.set(character.id, direct);
        continue;
      }
      if (direct) this.removeThumbnailKey(key);
      const absolutePath = this.resolveCharacterThumbnailPath(character, style, bookId);
      if (!absolutePath) continue;
      const shared = this.portraitCache.peek(absolutePath);
      if (!shared) continue;
      this.storeThumbnail(key, shared, character.modified?.toISOString() ?? '', absolutePath);
      result.set(character.id, shared);
    }
    return result;
  }

  private resolveCharacterThumbnailPath(
    character: Character,
    style: string,
    bookId?: string
  ): string | null {
    const raw = resolveThumbnailForBookStyle(
      character.thumbnails,
      character.bookThumbnails,
      bookId,
      style
    );
    if (!raw) return null;
    const parsed = parseThumbnailReference(raw);
    if (!parsed) return null;
    const project = this.projectService.getCurrentProject();
    if (!project?.path) return null;
    return resolveThumbnailPath(
      project.path,
      parsed,
      isFolderBasedCharacterPath(character.relativePath)
        ? pathDirname(character.filePath)
        : undefined
    );
  }

  private collectCharacterThumbnailPaths(character: Character): Set<string> {
    const paths = new Set<string>();
    const project = this.projectService.getCurrentProject();
    if (!project?.path) return paths;
    const localDirectory = isFolderBasedCharacterPath(character.relativePath)
      ? pathDirname(character.filePath)
      : undefined;
    const add = (raw: string | undefined): void => {
      if (!raw) return;
      const parsed = parseThumbnailReference(raw);
      if (!parsed) return;
      paths.add(resolveThumbnailPath(project.path, parsed, localDirectory));
    };
    for (const raw of Object.values(character.thumbnails || {})) add(raw);
    for (const styleMap of Object.values(character.bookThumbnails || {})) {
      for (const raw of Object.values(styleMap || {})) add(raw);
    }
    return paths;
  }

  private storeThumbnail(
    key: string,
    url: string,
    modificationTime: string,
    absolutePath?: string
  ): void {
    this.thumbnailDataUrls.set(key, url);
    this.thumbnailModificationTimes.set(key, modificationTime);
    if (absolutePath) this.thumbnailPaths.set(key, absolutePath);
    else this.thumbnailPaths.delete(key);
  }

  private removeThumbnailKey(key: string): void {
    this.thumbnailDataUrls.delete(key);
    this.thumbnailModificationTimes.delete(key);
    this.thumbnailPaths.delete(key);
  }

  private isThumbnailCached(key: string, url: string): boolean {
    const path = this.thumbnailPaths.get(key);
    return !path || this.portraitCache.peek(path) === url;
  }

  private clearThumbnailCache(): void {
    this.thumbnailEpoch++;
    this.thumbnailDataUrls.clear();
    this.thumbnailModificationTimes.clear();
    this.thumbnailPaths.clear();
    this.thumbnailCharacterVersions.clear();
    this.thumbnailPathVersions.clear();
  }

  private invalidateThumbnailPaths(paths: Iterable<string>): void {
    for (const absolutePath of new Set(paths)) {
      this.thumbnailPathVersions.set(absolutePath, ++this.thumbnailVersionSeq);
      this.portraitCache.invalidate(absolutePath);
      for (const [key, path] of [...this.thumbnailPaths]) {
        if (path === absolutePath) this.removeThumbnailKey(key);
      }
    }
  }

}

function thumbnailsMapsEqual(
  a: Record<string, string> | undefined | null,
  b: Record<string, string> | undefined | null
): boolean {
  const normA = normalizeThumbnailsMap(a) || {};
  const normB = normalizeThumbnailsMap(b) || {};
  const keysA = Object.keys(normA);
  const keysB = Object.keys(normB);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => normA[k] === normB[k]);
}

function bookThumbnailsMapsEqual(
  a: Record<string, Record<string, string>> | undefined | null,
  b: Record<string, Record<string, string>> | undefined | null
): boolean {
  return JSON.stringify(normalizeBookThumbnailsMap(a) || {}) ===
    JSON.stringify(normalizeBookThumbnailsMap(b) || {});
}
