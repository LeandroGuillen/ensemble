import { Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, Observable } from 'rxjs';
import { HIERARCHIES_FILE } from '../constants/project.constants';
import {
  emptyHierarchyCollection, emptyHierarchyData, HierarchyCollection, HierarchyData,
  HierarchyMembership, HierarchyTier, NamedHierarchy, parseHierarchies, serializeHierarchies,
  uniqueHierarchyCopyName, uniqueHierarchyId,
} from '../utils/hierarchy.utils';
import { pathJoin } from '../utils/path.utils';
import { CharacterService } from './character.service';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { ProjectService } from './project.service';

export interface HierarchyState {
  hierarchies: NamedHierarchy[];
  activeHierarchy: NamedHierarchy | null;
  activeHierarchyId: string | null;
  readOnly: boolean;
  error: string | null;
  canUndo: boolean;
  canRedo: boolean;
}

const UNDO_LIMIT = 100;
const MAX_NAME_LENGTH = 120;

interface HierarchyHistory {
  collection: HierarchyCollection;
  activeHierarchyId: string | null;
}

/** Saves named hierarchies in one project file and keeps edit history for the open session. */
@Injectable({ providedIn: 'root' })
export class HierarchyService {
  private readonly stateSubject = new BehaviorSubject<HierarchyState | null>(null);
  readonly state$: Observable<HierarchyState | null> = this.stateSubject.asObservable();

  private projectPath: string | null = null;
  private projectReadOnly = false;
  private projectGeneration = 0;
  private fileWritable = true;
  private loadError: string | null = null;
  private editError: string | null = null;
  private loadPromise: Promise<void> | null = null;
  private collection = emptyHierarchyCollection();
  private activeHierarchyId: string | null = null;
  private undoStack: HierarchyHistory[] = [];
  private redoStack: HierarchyHistory[] = [];
  private lastWritten: string | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private electronService: ElectronService,
    projectService: ProjectService,
    private characterService: CharacterService,
    fileWatcherService: FileWatcherService,
    private logger: LoggingService,
  ) {
    projectService.currentProject$.pipe(takeUntilDestroyed()).subscribe((project) => {
      const path = project?.path ?? null;
      const readOnly = !!project?.readOnly;
      const protectionChanged = this.projectReadOnly !== readOnly;
      this.projectReadOnly = readOnly;
      if (path !== this.projectPath) {
        this.projectPath = path;
        this.reset();
      } else if (protectionChanged && this.snapshot) {
        this.emit();
      }
    });
    fileWatcherService.fileChanges$.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (pathJoin(event.path) !== this.filePath() || (!this.snapshot && !this.loadPromise)) return;
      void this.loadFromDisk(true).catch((error) => this.logger.error('Failed to reload hierarchies', error));
    });
  }

  get snapshot(): HierarchyState | null {
    return this.stateSubject.value;
  }

  filePath(): string | null {
    return this.projectPath ? pathJoin(this.projectPath, HIERARCHIES_FILE) : null;
  }

  get lastError(): string | null {
    return this.editError;
  }

  load(force = false): Promise<void> {
    if (!force && this.loadPromise) return this.loadPromise;
    if (!force && this.snapshot) return Promise.resolve();
    return this.loadFromDisk();
  }

  selectHierarchy(id: string): void {
    if (id === this.activeHierarchyId || !this.collection.hierarchies.some((entry) => entry.id === id)) return;
    this.emit(this.collection, id);
  }

  createHierarchy(
    name: string,
    options?: { membership?: HierarchyMembership; tiers?: HierarchyTier[] },
  ): Promise<NamedHierarchy | null> {
    return this.edit(null, async () => {
      const clean = this.validateName(name);
      if (!clean) return null;
      const hierarchy = emptyHierarchyData(true);
      if (options?.membership) hierarchy.membership = structuredClone(options.membership);
      if (options?.tiers) hierarchy.tiers = structuredClone(options.tiers);
      const entry: NamedHierarchy = { id: this.newId(clean), name: clean, hierarchy };
      const saved = await this.applyCollection({ hierarchies: [...this.collection.hierarchies, entry] }, entry.id);
      return saved ? entry : null;
    });
  }

  renameHierarchy(id: string, name: string): Promise<boolean> {
    return this.edit(false, async () => {
      const entry = this.collection.hierarchies.find((candidate) => candidate.id === id);
      if (!entry) return false;
      const clean = this.validateName(name, id);
      if (!clean) return false;
      if (clean === entry.name) return true;
      return this.replaceHierarchy({ ...entry, name: clean });
    });
  }

  duplicateHierarchy(id: string): Promise<NamedHierarchy | null> {
    return this.edit(null, async () => {
      const source = this.collection.hierarchies.find((entry) => entry.id === id);
      if (!source) return null;
      const names = this.collection.hierarchies.map((entry) => entry.name);
      let stem = source.name;
      let name = uniqueHierarchyCopyName(stem, names);
      while (name.length > MAX_NAME_LENGTH) {
        // Leave room for the suffix chosen by the copy-name helper.
        stem = stem.slice(0, stem.length - (name.length - MAX_NAME_LENGTH)).trimEnd();
        name = uniqueHierarchyCopyName(stem, names);
      }
      const copy: NamedHierarchy = { id: this.newId(name), name, hierarchy: structuredClone(source.hierarchy) };
      const saved = await this.applyCollection({ hierarchies: [...this.collection.hierarchies, copy] }, copy.id);
      return saved ? copy : null;
    });
  }

  deleteHierarchy(id: string): Promise<boolean> {
    return this.edit(false, async () => {
      const index = this.collection.hierarchies.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      const hierarchies = this.collection.hierarchies.filter((entry) => entry.id !== id);
      const activeId = id === this.activeHierarchyId ? hierarchies[Math.max(0, index - 1)]?.id ?? null : this.activeHierarchyId;
      return this.applyCollection({ hierarchies }, activeId);
    });
  }

  apply(next: HierarchyData): Promise<boolean> {
    const id = this.activeHierarchyId;
    return this.edit(false, async () => {
      const entry = this.collection.hierarchies.find((candidate) => candidate.id === id);
      return entry ? this.replaceHierarchy({ ...entry, hierarchy: structuredClone(next) }) : false;
    });
  }

  undo(): Promise<boolean> {
    return this.edit(false, async () => {
      const previous = this.undoStack.at(-1);
      if (!previous) return false;
      return this.commit(previous, this.undoStack.slice(0, -1), [...this.redoStack, this.history()]);
    });
  }

  redo(): Promise<boolean> {
    return this.edit(false, async () => {
      const next = this.redoStack.at(-1);
      if (!next) return false;
      return this.commit(next, [...this.undoStack, this.history()], this.redoStack.slice(0, -1));
    });
  }

  private validateName(name: string, exceptId?: string): string | null {
    const clean = name.trim();
    if (!clean || clean.length > MAX_NAME_LENGTH) {
      this.editError = `Enter a hierarchy name between 1 and ${MAX_NAME_LENGTH} characters.`;
      return null;
    }
    if (this.collection.hierarchies.some((entry) => entry.id !== exceptId && entry.name.toLowerCase() === clean.toLowerCase())) {
      this.editError = 'A hierarchy with that name already exists.';
      return null;
    }
    return clean;
  }

  private newId(name: string): string {
    return uniqueHierarchyId(name, this.collection.hierarchies.map((entry) => entry.id));
  }

  private replaceHierarchy(next: NamedHierarchy): Promise<boolean> {
    return this.applyCollection({
      hierarchies: this.collection.hierarchies.map((entry) => entry.id === next.id ? next : entry),
    });
  }

  private history(): HierarchyHistory {
    return { collection: this.collection, activeHierarchyId: this.activeHierarchyId };
  }

  private applyCollection(collection: HierarchyCollection, activeHierarchyId = this.activeHierarchyId): Promise<boolean> {
    const undo = [...this.undoStack.slice(1 - UNDO_LIMIT), this.history()];
    return this.commit({ collection, activeHierarchyId }, undo, []);
  }

  /** Queue the whole edit so each operation starts from the previous successful save. */
  private edit<T>(fallback: T, operation: () => Promise<T>): Promise<T> {
    const generation = this.projectGeneration;
    return this.enqueue(async () => {
      if (generation !== this.projectGeneration || !this.snapshot || this.snapshot.readOnly) return fallback;
      this.editError = null;
      return operation();
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeChain.then(operation);
    this.writeChain = result.then(() => undefined, () => undefined);
    return result;
  }

  private reset(): void {
    this.projectGeneration++;
    this.collection = emptyHierarchyCollection();
    this.activeHierarchyId = null;
    this.fileWritable = true;
    this.loadError = null;
    this.editError = null;
    this.undoStack = [];
    this.redoStack = [];
    this.lastWritten = null;
    this.loadPromise = null;
    this.stateSubject.next(null);
  }

  private selectionKey(): string {
    return `ensemble:active-hierarchy:${this.projectPath}`;
  }

  private emit(collection = this.collection, activeId = this.activeHierarchyId): void {
    this.collection = collection;
    const activeHierarchy = collection.hierarchies.find((entry) => entry.id === activeId) ?? collection.hierarchies[0] ?? null;
    this.activeHierarchyId = activeHierarchy?.id ?? null;
    try {
      if (this.activeHierarchyId) localStorage.setItem(this.selectionKey(), this.activeHierarchyId);
      else if (!this.loadError) localStorage.removeItem(this.selectionKey());
    } catch { /* Storage can be unavailable. */ }
    this.stateSubject.next({
      hierarchies: collection.hierarchies,
      activeHierarchy,
      activeHierarchyId: this.activeHierarchyId,
      readOnly: this.projectReadOnly || !this.fileWritable || !!this.loadError,
      error: this.loadError,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    });
  }

  private loadFromDisk(ignoreUnchanged = false): Promise<void> {
    const filePath = this.filePath();
    if (!filePath) return Promise.resolve();
    const generation = this.projectGeneration;
    const promise = this.enqueue(async () => {
      if (generation !== this.projectGeneration) return;
      let collection = emptyHierarchyCollection();
      let error: string | null = null;
      let content: string | null = null;
      if (await this.electronService.fileExists(filePath)) {
        const result = await this.electronService.readFile(filePath);
        if (result.success) content = result.content ?? '';
        else error = result.error || 'Could not read the hierarchies file.';
      }
      if (ignoreUnchanged && this.snapshot && !error && content === this.lastWritten) return;
      if (content !== null) {
        const parsed = parseHierarchies(content);
        collection = parsed.collection;
        error = parsed.error ?? null;
      }
      // The IPC checks the parent directory too, including when the file is absent.
      const writable = await this.electronService.isWritable(filePath);
      if (generation !== this.projectGeneration) return;
      this.fileWritable = writable;
      this.loadError = error;
      this.editError = null;
      this.lastWritten = content;
      this.undoStack = [];
      this.redoStack = [];
      let selection = this.activeHierarchyId;
      try { selection = localStorage.getItem(this.selectionKey()) ?? selection; } catch { /* Use the current selection. */ }
      this.emit(collection, selection);
    }).finally(() => {
      if (this.loadPromise === promise) this.loadPromise = null;
    });
    this.loadPromise = promise;
    return promise;
  }

  private async commit(next: HierarchyHistory, undo: HierarchyHistory[], redo: HierarchyHistory[]): Promise<boolean> {
    const filePath = this.filePath();
    if (!filePath) return false;
    const generation = this.projectGeneration;
    const selection = this.activeHierarchyId;
    try {
      const names = new Map([
        ...this.characterService.getCharactersSnapshot(),
        ...this.characterService.getLoreFiguresSnapshot(),
      ].map(({ id, name }) => [id, name]));
      const content = serializeHierarchies(next.collection, names);
      const result = await this.electronService.writeFileAtomic(filePath, content);
      if (!result.success) throw new Error(result.error || 'Failed to save hierarchies.');
      if (generation !== this.projectGeneration) return false;
      this.lastWritten = content;
      this.undoStack = undo;
      this.redoStack = redo;
      const activeId = selection === this.activeHierarchyId ? next.activeHierarchyId : this.activeHierarchyId;
      this.emit(next.collection, activeId);
      return true;
    } catch (error) {
      this.logger.error('Failed to save hierarchies', error);
      const writable = await this.electronService.isWritable(filePath).catch(() => false);
      if (generation === this.projectGeneration) {
        this.editError = error instanceof Error ? error.message : String(error);
        this.fileWritable = writable;
        this.emit();
      }
      return false;
    }
  }
}
