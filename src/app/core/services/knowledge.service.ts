import { Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, Observable } from 'rxjs';
import {
  KnowledgeNote,
  KnowledgeOwnedPaths,
  OTHER_KNOWLEDGE_TYPE,
  buildKnowledgeNote,
  isKnowledgeNoteFile,
  knowledgePathInfo,
  normalizeKnowledgeId,
  normalizeSlashPath,
  parseKnowledgeFile,
  replaceKnowledgeBody,
  replaceKnowledgeFrontmatterName,
  replaceLeadingHeading,
  sanitizeKnowledgeFileName,
  sanitizeKnowledgeSegment,
  setKnowledgeBooks,
} from '../utils/knowledge-file.utils';
import { pathBasename, pathDirname, pathJoin, projectRelativePath } from '../utils/path.utils';
import { requireProject } from '../utils/project.utils';
import {
  sanitizeTrashRecordId,
  trashStagingFailureMessage,
  TrashStagingError,
} from '../trash/trash-record-id';
import { errorMessage, restoreStagedOrOfferUndo } from '../trash/trash-delete-rollback';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ProjectService } from './project.service';
import { chronicleRelativePath } from './timeline.service';
import { UndoDeleteEntry, UndoDeleteService } from './undo-delete.service';

export type { KnowledgeNote } from '../utils/knowledge-file.utils';

/** Thrown when saving or deleting a note whose contents changed on disk since it was read. */
export class KnowledgeConflictError extends Error {
  constructor(
    readonly diskContent: string | null,
    message = 'This note changed on disk. Reload or keep your version.'
  ) {
    super(message);
    this.name = 'KnowledgeConflictError';
  }
}

export interface KnowledgeSaveChanges {
  body?: string;
  books?: readonly string[];
  name?: string;
}

function sortNotes(notes: KnowledgeNote[]): KnowledgeNote[] {
  return [...notes].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id, undefined, { sensitivity: 'base', numeric: true });
  });
}

/**
 * Plain-Markdown Knowledge notes under the project's Knowledge folder
 * (`settings.knowledgeFolder`, default `worldbuilding/`).
 * Works with user notes as they are: never adds frontmatter, ids or timestamps
 * unless the user explicitly links books.
 */
@Injectable({ providedIn: 'root' })
export class KnowledgeService {
  private readonly notesSubject = new BehaviorSubject<KnowledgeNote[]>([]);
  readonly notes$: Observable<KnowledgeNote[]> = this.notesSubject.asObservable();

  private loadedKey: string | null = null;
  private loadPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private electronService: ElectronService,
    private projectService: ProjectService,
    private fileWatcherService: FileWatcherService,
    private logger: LoggingService,
    private notificationService: NotificationService,
    private undoDelete: UndoDeleteService
  ) {
    this.projectService.currentProject$.pipe(takeUntilDestroyed()).subscribe((project) => {
      const nextKey = project ? this.projectScopeKey() : null;
      if (nextKey !== this.loadedKey) {
        this.loadedKey = null;
        this.loadPromise = null;
        this.notesSubject.next([]);
      }
    });

    this.fileWatcherService.fileChanges$.pipe(takeUntilDestroyed()).subscribe((event) => {
      void this.handleFileChange(event);
    });
  }

  getSnapshot(): KnowledgeNote[] {
    return this.notesSubject.value;
  }

  getById(id: string): KnowledgeNote | undefined {
    const normalized = normalizeKnowledgeId(id);
    return this.notesSubject.value.find((note) => note.id === normalized);
  }

  /** Distinct display types currently present, alphabetically with 'Other' last. */
  getExistingTypes(notes: readonly KnowledgeNote[] = this.notesSubject.value): string[] {
    const types = new Set<string>();
    for (const note of notes) {
      if (note.type) types.add(note.type);
    }
    return [...types].sort((a, b) => {
      if (a === OTHER_KNOWLEDGE_TYPE && b !== OTHER_KNOWLEDGE_TYPE) return 1;
      if (b === OTHER_KNOWLEDGE_TYPE && a !== OTHER_KNOWLEDGE_TYPE) return -1;
      return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
    });
  }

  /** Loads notes once per project/folder; concurrent callers share the scan. */
  async load(force = false): Promise<void> {
    const project = this.projectService.getCurrentProject();
    if (!project) {
      this.loadedKey = null;
      this.loadPromise = null;
      this.notesSubject.next([]);
      return;
    }
    const scopeKey = this.projectScopeKey();
    if (!force && this.loadedKey === scopeKey && this.loadPromise) {
      return this.loadPromise;
    }
    this.loadedKey = scopeKey;
    const promise = this.scan(scopeKey);
    this.loadPromise = promise;
    try {
      await promise;
    } catch (error) {
      if (this.loadPromise === promise) {
        this.loadedKey = null;
        this.loadPromise = null;
      }
      throw error;
    }
  }

  async forceReload(): Promise<void> {
    await this.load(true);
  }

  /**
   * Creates a new Knowledge note. Writes plain Markdown with no frontmatter unless
   * initial `books` are provided.
   */
  createNote(name: string, typeInput: string, books: readonly string[] = []): Promise<KnowledgeNote> {
    return this.serial(async () => {
      requireProject(this.projectService.getCurrentProject());
      await this.load();

      const trimmedName = (name || '').trim();
      if (!trimmedName) {
        throw new Error('Enter a name for the note.');
      }
      const fileStem = sanitizeKnowledgeFileName(trimmedName);
      if (!fileStem) {
        throw new Error('Enter a valid file name for the note.');
      }

      const typeFolder = this.resolveTypeFolder(typeInput);
      const basePath = typeFolder ? `${typeFolder}/${fileStem}` : fileStem;
      const relativePath = await this.availablePath(basePath);
      const filePath = this.absolutePathFor(relativePath);

      const dir = pathDirname(filePath);
      const dirResult = await this.electronService.createDirectory(dir);
      if (!dirResult.success) {
        throw new Error(dirResult.error || 'Could not create the folder.');
      }

      let raw = `# ${trimmedName}\n`;
      if (books.length > 0) {
        raw = setKnowledgeBooks(raw, books, relativePath);
      }

      const written = await this.electronService.writeFileAtomic(filePath, raw);
      if (!written.success) {
        throw new Error(written.error || `Could not create ${relativePath}`);
      }

      const note = buildKnowledgeNote(raw, relativePath, filePath);
      this.upsert(note);
      return note;
    });
  }

  /** Saves only the Markdown body, preserving existing frontmatter and line endings byte-for-byte. */
  saveBody(
    id: string,
    body: string,
    expectedRaw: string,
    options: { force?: boolean } = {}
  ): Promise<KnowledgeNote> {
    return this.saveChanges(id, { body }, expectedRaw, options);
  }

  /** Updates only the `books` frontmatter entry (creating/removing frontmatter as needed). */
  setBooks(
    id: string,
    books: readonly string[],
    expectedRaw: string,
    options: { force?: boolean } = {}
  ): Promise<KnowledgeNote> {
    return this.saveChanges(id, { books }, expectedRaw, options);
  }

  /**
   * Atomically applies body, book-link, and/or name edits to a note without
   * altering unrelated frontmatter lines or line endings.
   */
  saveChanges(
    id: string,
    changes: KnowledgeSaveChanges,
    expectedRaw: string,
    options: { force?: boolean } = {}
  ): Promise<KnowledgeNote> {
    const projectPath = this.projectService.getCurrentProject()?.path;
    return this.serial(async () => {
      if (!projectPath || projectPath !== this.projectService.getCurrentProject()?.path) {
        throw new Error('The project changed. Reopen the note.');
      }
      const existing = this.getById(id);
      if (!existing) {
        throw new Error('This note no longer exists.');
      }

      if (!options.force) {
        await this.checkRevision(existing.filePath, expectedRaw);
      }

      const baseParsed = parseKnowledgeFile(expectedRaw, existing.id);
      let nextRaw = expectedRaw;

      const bodyChanged = changes.body !== undefined && changes.body !== baseParsed.body;
      if (bodyChanged) {
        nextRaw = replaceKnowledgeBody(nextRaw, changes.body!, existing.id);
      }

      let renameFileStem: string | null = null;
      if (changes.name !== undefined) {
        const trimmedName = changes.name.trim();
        if (!trimmedName) {
          throw new Error('Enter a name for the note.');
        }
        if (trimmedName !== baseParsed.name) {
          if (baseParsed.nameSource === 'frontmatter') {
            nextRaw = replaceKnowledgeFrontmatterName(nextRaw, trimmedName, existing.id);
          } else if (baseParsed.nameSource === 'heading') {
            // Only rewrite the heading when the user did not already edit it directly in the body.
            const currentParsed = parseKnowledgeFile(nextRaw, existing.id);
            if (currentParsed.name === baseParsed.name) {
              const updatedBody = replaceLeadingHeading(currentParsed.body, trimmedName);
              nextRaw = replaceKnowledgeBody(nextRaw, updatedBody, existing.id);
            }
          } else {
            const stem = sanitizeKnowledgeFileName(trimmedName);
            if (!stem) {
              throw new Error('Enter a valid file name for the note.');
            }
            renameFileStem = stem;
          }
        }
      }

      if (changes.books !== undefined) {
        nextRaw = setKnowledgeBooks(nextRaw, changes.books, existing.id);
      }

      const contentChanged = nextRaw !== expectedRaw || !!options.force;
      if (contentChanged) {
        if (options.force) {
          const dirResult = await this.electronService.createDirectory(pathDirname(existing.filePath));
          if (!dirResult.success) {
            throw new Error(dirResult.error || 'Could not create the folder.');
          }
        }
        const write = await this.electronService.writeFileAtomic(existing.filePath, nextRaw);
        if (!write.success) {
          throw new Error(write.error || `Could not save ${existing.id}`);
        }
      }

      let finalId = existing.id;
      let finalPath = existing.filePath;
      if (renameFileStem) {
        const folder = pathDirname(existing.id);
        const basePath = folder === '.' ? renameFileStem : `${folder}/${renameFileStem}`;
        const caseOnly = `${basePath}.md`.toLowerCase() === existing.id.toLowerCase();
        const targetId = caseOnly ? `${basePath}.md` : await this.availablePath(basePath, existing.id);
        if (targetId !== existing.id) {
          const destPath = this.absolutePathFor(targetId);
          const moved = await this.electronService.moveFile(existing.filePath, destPath);
          if (!moved.success) {
            throw new Error(moved.error || `Could not rename ${existing.id}`);
          }
          finalId = targetId;
          finalPath = destPath;
        }
      }

      const updated = buildKnowledgeNote(nextRaw, finalId, finalPath);
      if (projectPath === this.projectService.getCurrentProject()?.path) {
        this.notesSubject.next(
          sortNotes([...this.notesSubject.value.filter((n) => n.id !== existing.id && n.id !== updated.id), updated])
        );
      }
      return updated;
    });
  }

  /**
   * Moves a note file to another type folder (or to the root when moving to 'Other' / ''),
   * leaving the file's contents completely untouched.
   */
  moveToType(id: string, targetType: string): Promise<KnowledgeNote> {
    const projectPath = this.projectService.getCurrentProject()?.path;
    return this.serial(async () => {
      if (!projectPath || projectPath !== this.projectService.getCurrentProject()?.path) {
        throw new Error('The project changed. Reopen the note.');
      }
      const existing = this.getById(id);
      if (!existing) {
        throw new Error('This note no longer exists.');
      }

      const targetFolder = this.resolveTypeFolder(targetType);
      const fileStem = knowledgePathInfo(existing.id).stem;
      const basePath = targetFolder ? `${targetFolder}/${fileStem}` : fileStem;
      const desiredId = `${basePath}.md`;
      if (desiredId === existing.id) {
        return existing;
      }

      const caseOnly = desiredId.toLowerCase() === existing.id.toLowerCase();
      const finalId = caseOnly ? desiredId : await this.availablePath(basePath, existing.id);
      const destPath = this.absolutePathFor(finalId);
      const dirResult = await this.electronService.createDirectory(pathDirname(destPath));
      if (!dirResult.success) {
        throw new Error(dirResult.error || 'Could not create the target folder.');
      }
      const moved = await this.electronService.moveFile(existing.filePath, destPath);
      if (!moved.success) {
        throw new Error(moved.error || 'Could not move the note.');
      }

      const note = buildKnowledgeNote(existing.raw, finalId, destPath);
      if (projectPath === this.projectService.getCurrentProject()?.path) {
        this.notesSubject.next(
          sortNotes([...this.notesSubject.value.filter((n) => n.id !== existing.id && n.id !== note.id), note])
        );
      }
      return note;
    });
  }

  /**
   * Stages the note file into `.ensemble-trash` and offers 15 s Undo via `UndoDeleteService`.
   * The parent folder is never removed.
   */
  deleteNote(id: string, expectedRaw?: string): Promise<void> {
    const projectPath = this.projectService.getCurrentProject()?.path;
    return this.serial(async () => {
      if (!projectPath || projectPath !== this.projectService.getCurrentProject()?.path) {
        throw new Error('The project changed.');
      }
      const existing = this.getById(id);
      if (!existing) {
        throw new Error('This note no longer exists.');
      }
      if (expectedRaw !== undefined) {
        await this.checkRevision(existing.filePath, expectedRaw);
      }

      const name = existing.name || 'Untitled';
      const priorNotes = this.notesSubject.value;
      const staged = await this.electronService.stageForTrash(projectPath, existing.filePath, {
        kind: 'note',
        recordId: sanitizeTrashRecordId(existing.id),
        name,
      });
      if (!staged.success || !staged.token) {
        const err = staged.error || 'Unknown error';
        this.notificationService.showError(trashStagingFailureMessage(name, err));
        throw new TrashStagingError(err);
      }

      const token = staged.token;
      const recordId = existing.id;
      const buildUndoEntry = (): UndoDeleteEntry => ({
        kind: 'note',
        recordId,
        name,
        referenceSnapshot: null,
        expiresAt: staged.expiresAt,
        hasConflict: () => !!this.getById(recordId),
        reload: async () => {
          await this.load(true);
        },
        restoreReferences: async () => ({ restored: 0, skipped: [] }),
      });

      try {
        if (projectPath === this.projectService.getCurrentProject()?.path) {
          this.notesSubject.next(this.notesSubject.value.filter((n) => n.id !== recordId));
        }
        this.undoDelete.register(token, buildUndoEntry());
      } catch (postError) {
        const errMsg = errorMessage(postError);
        const outcome = await restoreStagedOrOfferUndo({
          electron: this.electronService,
          undoDelete: this.undoDelete,
          notifications: this.notificationService,
          token,
          name,
          projectPath,
          buildUndoEntry,
        });
        if (outcome === 'restored') {
          if (projectPath === this.projectService.getCurrentProject()?.path) {
            this.notesSubject.next(priorNotes);
          }
          this.notificationService.showError(trashStagingFailureMessage(name, errMsg));
        }
        throw new TrashStagingError(errMsg);
      }
    });
  }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private projectScopeKey(): string {
    const project = this.projectService.getCurrentProject();
    if (!project) return '';
    return JSON.stringify([project.path, this.projectService.getKnowledgeFolderPath()]);
  }

  private ownedPaths(): KnowledgeOwnedPaths {
    const project = this.projectService.getCurrentProject();
    if (!project) return { directories: [], files: [] };
    const directories: string[] = [];
    const getters = [
      () => this.projectService.getLocationsFolderPath(),
      () => this.projectService.getHousesFolderPath(),
      () => this.projectService.getPromptsFolderPath(),
      () => this.projectService.getCharactersFolderPath(),
      () => this.projectService.getCastsFolderPath(),
    ];
    for (const getPath of getters) {
      try {
        directories.push(getPath());
      } catch {
        // Ignore if a getter fails during project teardown.
      }
    }
    const chroniclePath = pathJoin(project.path, chronicleRelativePath(project));
    return { directories, files: [chroniclePath] };
  }

  private async scan(scopeKey: string): Promise<void> {
    const root = this.projectService.getKnowledgeFolderPath();
    if (!(await this.electronService.fileExists(root))) {
      if (this.projectScopeKey() !== scopeKey) return;
      this.notesSubject.next([]);
      return;
    }

    const result = await this.electronService.readDirectoryRecursive(root, '*.md');
    if (!result.success || !result.files) {
      throw new Error(result.error || 'Could not scan the Knowledge folder.');
    }

    const owned = this.ownedPaths();
    const notes: KnowledgeNote[] = [];

    for (const file of result.files) {
      if (!isKnowledgeNoteFile(file.relativePath, file.absolutePath, root, owned)) {
        continue;
      }
      const read = await this.electronService.readFile(file.absolutePath);
      if (!read.success || read.content === undefined) {
        this.logger.warn(`Could not read knowledge note ${file.relativePath}`, read.error);
        continue;
      }
      notes.push(buildKnowledgeNote(read.content, file.relativePath, file.absolutePath));
    }

    if (this.projectScopeKey() !== scopeKey) return;
    this.notesSubject.next(sortNotes(notes));
  }

  private absolutePathFor(relativePath: string): string {
    return pathJoin(this.projectService.getKnowledgeFolderPath(), relativePath);
  }

  /**
   * Resolves a user-entered type label to a folder name under the Knowledge folder.
   * Empty or 'Other' maps to the root (`''`) unless an explicit `other/` folder already exists.
   * Reuses an existing folder's casing when matched case-insensitively.
   */
  private resolveTypeFolder(typeInput: string): string {
    const trimmed = (typeInput || '').trim();
    if (!trimmed) return '';
    const cleaned = sanitizeKnowledgeSegment(trimmed);
    if (!cleaned) return '';

    const lower = cleaned.toLowerCase();
    const existingFolder = this.notesSubject.value.find(
      (note) => note.typeFolder && note.typeFolder.toLowerCase() === lower
    )?.typeFolder;
    if (existingFolder) return existingFolder;

    if (lower === OTHER_KNOWLEDGE_TYPE.toLowerCase()) return '';
    return cleaned;
  }

  private async availablePath(base: string, ignore?: string): Promise<string> {
    const taken = async (candidate: string): Promise<boolean> => {
      const lower = candidate.toLowerCase();
      if (ignore && lower === ignore.toLowerCase()) return false;
      if (this.notesSubject.value.some((note) => note.id.toLowerCase() === lower)) return true;
      return this.electronService.fileExists(this.absolutePathFor(candidate));
    };
    let candidate = `${base}.md`;
    let suffix = 2;
    while (await taken(candidate)) {
      candidate = `${base}-${suffix}.md`;
      suffix += 1;
    }
    return candidate;
  }

  private async checkRevision(filePath: string, expectedRaw: string): Promise<void> {
    const read = await this.electronService.readFile(filePath);
    if (!read.success || read.content === undefined) {
      throw new KnowledgeConflictError(null, 'This note was removed or cannot be read from disk.');
    }
    if (read.content !== expectedRaw) {
      throw new KnowledgeConflictError(read.content);
    }
  }

  private upsert(note: KnowledgeNote): void {
    const others = this.notesSubject.value.filter((item) => item.id !== note.id);
    this.notesSubject.next(sortNotes([...others, note]));
  }

  private async handleFileChange(event: FileChangeEvent): Promise<void> {
    if (!event || !this.loadPromise || !event.filename.toLowerCase().endsWith('.md')) return;
    const project = this.projectService.getCurrentProject();
    if (!project) return;
    let root: string;
    try {
      root = this.projectService.getKnowledgeFolderPath();
    } catch {
      return;
    }

    const relative = projectRelativePath(root, event.path);
    if (!relative) return;
    const owned = this.ownedPaths();
    if (!isKnowledgeNoteFile(relative, event.path, root, owned)) return;

    const id = normalizeKnowledgeId(relative);
    if (event.type === 'unlink') {
      if (this.getById(id)) {
        this.notesSubject.next(this.notesSubject.value.filter((note) => note.id !== id));
      }
      return;
    }

    const read = await this.electronService.readFile(event.path);
    if (!read.success || read.content === undefined) return;
    if (this.projectService.getCurrentProject()?.path !== project.path) return;
    if (normalizeSlashPath(this.projectService.getKnowledgeFolderPath()) !== normalizeSlashPath(root)) return;

    const current = this.getById(id);
    if (current && current.raw === read.content) return;

    this.upsert(buildKnowledgeNote(read.content, id, event.path));
  }
}
