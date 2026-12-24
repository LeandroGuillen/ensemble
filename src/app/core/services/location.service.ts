import { normalizeLocationMapIcon, normalizeDestinationMapId } from '../interfaces/location.interface';
import { normalizeAliases } from '../utils/character-alias.utils';
import { Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, Observable } from 'rxjs';
import { isLocationType, Location, LocationFormData, LocationFrontmatter } from '../interfaces/location.interface';
import { parseMarkdown, generateMarkdown } from '../utils/markdown.utils';
import { asciiSlugify } from '../utils/slug.utils';
import { generateId } from '../utils/id.utils';
import { pathJoin, pathDirname } from '../utils/path.utils';
import { parseThumbnailReference, resolveThumbnailPath } from '../utils/thumbnail.utils';
import { assertIpcSuccess } from '../utils/ipc.utils';
import { requireProject } from '../utils/project.utils';
import { LocationReferenceSnapshot } from '../interfaces/reference-snapshot.interface';
import { Project } from '../interfaces/project.interface';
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
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { ProjectService } from './project.service';
import { LoggingService } from './logging.service';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { NotificationService } from './notification.service';
import { createNamesakeConflictCheck, UndoDeleteEntry, UndoDeleteService } from './undo-delete.service';
import { PortraitCacheService } from './portrait-cache.service';

function normalizeLocationRelativePath(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
}

@Injectable({
  providedIn: 'root',
})
export class LocationService {
  private locationsSubject = new BehaviorSubject<Location[]>([]);
  public locations$ = this.locationsSubject.asObservable();
  private hasLoadedForCurrentProject = false;
  private currentProjectPath: string | null = null;

  private thumbnailDataUrls: Map<string, string> = new Map();
  private thumbnailPaths: Map<string, string> = new Map();
  private thumbnailEpoch = 0;
  private thumbnailVersionSeq = 0;
  private thumbnailOwnerVersions: Map<string, number> = new Map();
  private thumbnailPathVersions: Map<string, number> = new Map();
  /** Book ids of the last seen project metadata, to notice book deletes. */
  private knownBookIds: Set<string> | null = null;
  private knownBooksProjectPath: string | null = null;

  constructor(
    private electronService: ElectronService,
    private projectService: ProjectService,
    private fileWatcherService: FileWatcherService,
    private logger: LoggingService,
    private referenceCleanup: ReferenceCleanupService,
    private notificationService: NotificationService,
    private undoDelete: UndoDeleteService,
    private portraitCache: PortraitCacheService
  ) {
    this.fileWatcherService.fileChanges$.pipe(takeUntilDestroyed()).subscribe((event) => {
      this.handleFileChange(event);
    });
    this.projectService.currentProject$?.pipe(takeUntilDestroyed()).subscribe((project) => {
      this.dropRemovedBooks(project);
      const nextPath = project?.path ?? null;
      if (this.currentProjectPath && nextPath !== this.currentProjectPath) {
        this.clearThumbnailCache();
      }
    });
  }

  /**
   * When a book disappears from the project's metadata (book delete), drop it
   * from the in-memory locations so a later save does not write it back.
   * MetadataService.removeBook rewrites the location files themselves.
   */
  private dropRemovedBooks(project: Project | null): void {
    const previousIds = this.knownBookIds;
    const previousPath = this.knownBooksProjectPath;
    this.knownBookIds = new Set((project?.metadata.books || []).map((book) => book.id));
    this.knownBooksProjectPath = project?.path ?? null;
    if (!project || !previousIds || previousPath !== project.path) {
      return;
    }

    const removed = [...previousIds].filter((id) => !this.knownBookIds!.has(id));
    if (removed.length === 0) {
      return;
    }

    let changed = false;
    const locations = this.locationsSubject.value.map((location) => {
      if (!location.books?.some((id) => removed.includes(id))) {
        return location;
      }
      changed = true;
      return { ...location, books: location.books.filter((id) => !removed.includes(id)) };
    });
    if (changed) {
      this.locationsSubject.next(locations);
    }
  }

  getLocations(): Observable<Location[]> {
    return this.locations$;
  }

  getLocationsSnapshot(): Location[] {
    return this.locationsSubject.value;
  }

  getLocationById(id: string): Location | undefined {
    return this.locationsSubject.value.find((loc) => loc.id === id);
  }

  /** Reloads from disk. `keepPictures`: see `CharacterService.forceReloadCharacters`. */
  async forceReloadLocations(options: { keepPictures?: boolean } = {}): Promise<void> {
    this.hasLoadedForCurrentProject = false;
    const projectPath = this.currentProjectPath || this.projectService.getCurrentProject()?.path;
    if (projectPath) {
      this.clearThumbnailCache();
      if (!options.keepPictures) this.portraitCache.invalidateAll();
      this.locationsSubject.next([]);
      await this.loadLocations(projectPath);
    }
  }

  /** Fresh health-check input without directory creation or ID persistence. */
  async readHealthSnapshot(): Promise<Location[]> {
    const root = this.projectService.getLocationsFolderPath();
    if (!(await this.electronService.fileExists(root))) return [];
    const scan = await this.electronService.readDirectoryRecursive(root, '_*.md');
    if (!scan.success || !scan.files) throw new Error(scan.error || 'Could not scan locations.');
    const files = scan.files.filter(file => !file.relativePath.split(/[\\/]/).some(part => part.startsWith('.')));
    const records: Location[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(12, files.length) }, async () => {
      while (next < files.length) {
        const file = files[next++];
        const loaded = await this.loadLocationFromFile(file.absolutePath, file.relativePath);
        if (!loaded) throw new Error(`Could not read location ${file.relativePath}.`);
        records.push(loaded.location);
      }
    }));
    return records;
  }

  async loadLocations(projectPath: string): Promise<void> {
    if (this.currentProjectPath === projectPath && this.hasLoadedForCurrentProject) {
      return;
    }

    if (this.currentProjectPath !== projectPath) {
      this.currentProjectPath = projectPath;
      this.hasLoadedForCurrentProject = false;
      this.locationsSubject.next([]);
      this.clearThumbnailCache();
    }

    try {
      const locationsPath = this.projectService.getLocationsFolderPath();

      const dirExists = await this.electronService.fileExists(locationsPath);
      if (!dirExists) {
        if (this.projectService.getCurrentProject()?.readOnly) {
          this.hasLoadedForCurrentProject = true;
          return;
        }
        assertIpcSuccess(
          await this.electronService.createDirectory(locationsPath),
          'Create locations directory'
        );
        this.hasLoadedForCurrentProject = true;
        return;
      }

      const scanResult = await this.electronService.readDirectoryRecursive(locationsPath, '_*.md');
      if (!scanResult.success || !scanResult.files) {
        this.hasLoadedForCurrentProject = true;
        return;
      }

      const locations: Location[] = [];
      const needsIdPersist: Location[] = [];

      for (const { relativePath, absolutePath } of scanResult.files) {
        try {
          const loaded = await this.loadLocationFromFile(absolutePath, relativePath);
          if (loaded) {
            locations.push(loaded.location);
            if (loaded.assignedId) {
              needsIdPersist.push(loaded.location);
            }
          }
        } catch (error) {
          this.logger.error(`Failed to load location from ${relativePath}:`, error);
        }
      }

      this.assignUniqueLocationIds(locations, needsIdPersist);

      for (const location of needsIdPersist) {
        try {
          await this.saveLocationToFile(location);
        } catch (error) {
          this.logger.error(`Failed to persist stable id for ${location.relativePath}`, error);
        }
      }

      locations.sort((a, b) => a.name.localeCompare(b.name));
      this.locationsSubject.next(locations);
      this.hasLoadedForCurrentProject = true;
    } catch (error) {
      this.logger.error('Failed to load locations', error);
      throw new Error(`Failed to load locations: ${error}`);
    }
  }

  /**
   * Find an available filename for a location, avoiding collisions.
   * Pattern: _<slug>.md, or _<slug>-<id-suffix>.md if that exists.
   */
  private async findAvailableFilename(
    parentPath: string,
    name: string,
    id: string,
    currentFilePath?: string
  ): Promise<string> {
    const base = asciiSlugify(name) || 'location';
    const normalizedCurrent = currentFilePath?.replace(/\\/g, '/');

    const isAvailable = async (filename: string): Promise<boolean> => {
      const candidate = pathJoin(parentPath, filename);
      if (candidate === normalizedCurrent) return true;
      return !(await this.electronService.fileExists(candidate));
    };

    const baseFilename = `_${base}.md`;
    if (await isAvailable(baseFilename)) return baseFilename;

    // Add id suffix (last 8 chars of id)
    const idPart = asciiSlugify(id).slice(-8) || 'location';
    const withId = `_${base}-${idPart}.md`;
    if (await isAvailable(withId)) return withId;

    // If still colliding, add numeric suffix
    let suffix = 2;
    while (!(await isAvailable(`_${base}-${idPart}-${suffix}.md`))) {
      suffix += 1;
    }
    return `_${base}-${idPart}-${suffix}.md`;
  }

  async createLocation(data: LocationFormData): Promise<Location> {
    try {
      const books = data.books || [];
      await this.validateBookReferences(books);

      const id = generateId();
      const locationsPath = this.projectService.getLocationsFolderPath();
      const filename = await this.findAvailableFilename(locationsPath, data.name, id);
      const filePath = pathJoin(locationsPath, filename);
      const relativePath = filename;

      const now = new Date();
      const location: Location = {
        id,
        name: data.name,
        aliases: normalizeAliases(data.aliases),
        type: isLocationType(data.type) ? data.type : undefined,
        mapIcon: normalizeLocationMapIcon(data.mapIcon),
        destinationMapId: normalizeDestinationMapId(data.destinationMapId),
        books,
        thumbnail: data.thumbnail?.trim() || undefined,
        content: data.content || '',
        created: now,
        modified: now,
        relativePath,
        filePath,
      };

      await this.saveLocationToFile(location);

      const updated = [...this.locationsSubject.value, location].sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      this.locationsSubject.next(updated);

      return location;
    } catch (error) {
      this.logger.error('Failed to create location', error);
      throw new Error(`Failed to create location: ${error}`);
    }
  }

  async updateLocation(id: string, data: Partial<LocationFormData>): Promise<Location | null> {
    try {
      if (data.books) {
        await this.validateBookReferences(data.books);
      }

      const locations = this.locationsSubject.value;
      const existing = locations.find((loc) => loc.id === id);
      const index = existing ? locations.findIndex((loc) => loc.id === existing.id) : -1;

      if (!existing || index === -1) {
        return null;
      }

      let newFilePath = existing.filePath;
      let newRelativePath = existing.relativePath;
      const nameChanged = data.name && data.name !== existing.name;

      if (nameChanged) {
        const newName = data.name || existing.name;
        const parentDir = pathDirname(existing.filePath);
        const newFilename = await this.findAvailableFilename(
          parentDir,
          newName,
          existing.id,
          existing.filePath
        );
        
        const lastSlash = existing.relativePath.lastIndexOf('/');
        const oldRelDir = lastSlash === -1 ? '' : existing.relativePath.slice(0, lastSlash);
        newRelativePath = oldRelDir ? pathJoin(oldRelDir, newFilename) : newFilename;

        const destFilePath = pathJoin(parentDir, newFilename);
        
        // Only move if the path actually changed (handles case-only renames on case-insensitive filesystems)
        if (existing.filePath !== destFilePath) {
          const moveResult = await this.electronService.moveDirectory(existing.filePath, destFilePath);
          if (!moveResult.success) {
            throw new Error(`Failed to move location file: ${moveResult.error}`);
          }
        }
        newFilePath = destFilePath;
      }

      const nextThumbnail =
        'thumbnail' in data
          ? data.thumbnail?.trim() || undefined
          : existing.thumbnail;

      const updatedLocation: Location = {
        ...existing,
        name: data.name ?? existing.name,
        aliases: 'aliases' in data ? normalizeAliases(data.aliases) : existing.aliases,
        type: 'type' in data ? (isLocationType(data.type) ? data.type : undefined) : existing.type,
        mapIcon: 'mapIcon' in data ? normalizeLocationMapIcon(data.mapIcon) : existing.mapIcon,
        destinationMapId: 'destinationMapId' in data ? normalizeDestinationMapId(data.destinationMapId) : existing.destinationMapId,
        books: data.books ?? existing.books,
        thumbnail: nextThumbnail,
        content: data.content !== undefined ? data.content : existing.content,
        modified: new Date(),
        relativePath: newRelativePath,
        filePath: newFilePath,
      };

      await this.saveLocationToFile(updatedLocation);

      if ('thumbnail' in data) {
        const previousThumbnailPath = this.resolveLocationThumbnailPath(existing);
        const nextThumbnailPath = this.resolveLocationThumbnailPath(updatedLocation);
        this.removeLocationThumbnail(existing.id);
        if (previousThumbnailPath && previousThumbnailPath === nextThumbnailPath) {
          this.invalidateThumbnailPaths([previousThumbnailPath]);
        }
      }

      const updatedLocations = [...locations];
      updatedLocations[index] = updatedLocation;
      this.locationsSubject.next(
        updatedLocations.sort((a, b) => a.name.localeCompare(b.name))
      );

      return updatedLocation;
    } catch (error) {
      this.logger.error('Failed to update location', error);
      throw new Error(`Failed to update location: ${error}`);
    }
  }

  /** Prompt files that link a location, for the delete dialog. */
  async countLocationReferences(id: string): Promise<{ prompts: { id: string; name: string }[] }> {
    return this.referenceCleanup.countLocationReferences(id);
  }

  async deleteLocation(id: string): Promise<boolean> {
    try {
      const locations = this.locationsSubject.value;
      const location = locations.find((loc) => loc.id === id);
      if (!location) {
        return false;
      }

      const project = requireProject(this.projectService.getCurrentProject());
      const name = location.name || 'Untitled';
      // Before anything moves: a prompt link left behind (unreadable prompt
      // file, failed rollback) must show this name, not "Missing location".
      try {
        await this.referenceCleanup.rememberPromptLinkName('locations', location.id, name);
      } catch (nameError) {
        const err = `could not save its name for prompt links (${errorMessage(nameError)})`;
        this.notificationService.showError(trashStagingFailureMessage(name, err));
        throw new TrashStagingError(err);
      }

      const stageResult = await this.electronService.stageForTrash(
        project.path,
        location.filePath,
        {
          kind: 'location',
          recordId: sanitizeTrashRecordId(location.id),
          name,
        }
      );
      if (!stageResult.success || !stageResult.token) {
        const err = stageResult.error || 'Unknown error';
        this.notificationService.showError(trashStagingFailureMessage(name, err));
        throw new TrashStagingError(err);
      }

      const token = stageResult.token;
      const recordId = location.id;
      let referenceSnapshot: LocationReferenceSnapshot | null = null;

      const hasConflict = createNamesakeConflictCheck(
        recordId,
        name,
        () => this.locationsSubject.value,
        () => !!this.getLocationById(recordId)
      );

      const buildUndoEntry = (): UndoDeleteEntry => ({
        kind: 'location',
        recordId,
        name,
        referenceSnapshot,
        expiresAt: stageResult.expiresAt,
        hasConflict,
        reload: async () => {
          await this.forceReloadLocations({ keepPictures: true });
        },
        restoreReferences: async (snapshot) => {
          if (!snapshot) {
            return { restored: 0, skipped: [] };
          }
          return this.referenceCleanup.restoreLocationReferences(
            snapshot as LocationReferenceSnapshot
          );
        },
      });

      try {
        this.removeLocationThumbnail(location.id);
        this.locationsSubject.next(locations.filter((loc) => loc.id !== location.id));

        // House failures are handled inside; a prompt file that cannot be
        // unlinked throws here and cancels the delete (see the catch below).
        referenceSnapshot = await this.referenceCleanup.clearLocationReferences(location.id);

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
          this.locationsSubject.next(locations);
          if (referenceSnapshot) {
            try {
              await this.referenceCleanup.restoreLocationReferences(referenceSnapshot);
            } catch (refError) {
              this.logger.error('Failed to restore location references after abort', refError);
            }
          }
          this.notificationService.showError(trashStagingFailureMessage(name, errMsg));
        }
        throw new TrashStagingError(errMsg);
      }

      return true;
    } catch (error) {
      if (isTrashStagingError(error)) {
        throw error;
      }
      this.logger.error('Failed to delete location', error);
      throw new Error(`Failed to delete location: ${errorMessage(error)}`);
    }
  }

  async refreshLocation(id: string): Promise<Location | null> {
    try {
      const locations = this.locationsSubject.value;
      const existing = locations.find((loc) => loc.id === id);
      if (!existing) {
        return null;
      }

      const loaded = await this.loadLocationFromFile(existing.filePath, existing.relativePath);
      if (!loaded) {
        return null;
      }

      const index = locations.findIndex((loc) => loc.id === id);
      if (index === -1) {
        return null;
      }

      const updated = [...locations];
      updated[index] = loaded.location;
      this.locationsSubject.next(updated.sort((a, b) => a.name.localeCompare(b.name)));
      this.removeLocationThumbnail(id);
      return loaded.location;
    } catch (error) {
      this.logger.error('Failed to refresh location', error);
      return null;
    }
  }

  getCachedThumbnail(locationId: string): string | null {
    const cached = this.thumbnailDataUrls.get(locationId);
    if (!cached) return null;
    const path = this.thumbnailPaths.get(locationId);
    if (!path) return cached;
    const current = this.portraitCache.peek(path);
    if (current === cached) return cached;
    if (current) {
      this.thumbnailDataUrls.set(locationId, current);
      return current;
    }
    this.thumbnailDataUrls.delete(locationId);
    this.thumbnailPaths.delete(locationId);
    return null;
  }

  /**
   * Loads a location's thumbnail. The editor preview passes `original` to keep
   * the full-resolution picture; card callers use the shared small portrait.
   */
  async loadThumbnailForLocation(location: Location, original = false): Promise<string | null> {
    const absolutePath = this.resolveLocationThumbnailPath(location);
    if (!absolutePath) {
      return null;
    }
    if (original) {
      try {
        return await this.electronService.getImageAsDataUrl(absolutePath);
      } catch (error) {
        this.logger.error(`Failed to load thumbnail for location ${location.name}:`, error);
        return null;
      }
    }
    const epoch = this.thumbnailEpoch;
    const ownerVersion = this.thumbnailOwnerVersions.get(location.id) || 0;
    const pathVersion = this.thumbnailPathVersions.get(absolutePath) || 0;
    try {
      const dataUrl = await this.portraitCache.load(absolutePath);
      if (!dataUrl) return null;
      if (
        epoch !== this.thumbnailEpoch ||
        (this.thumbnailOwnerVersions.get(location.id) || 0) !== ownerVersion ||
        (this.thumbnailPathVersions.get(absolutePath) || 0) !== pathVersion
      ) {
        return null;
      }
      this.thumbnailDataUrls.set(location.id, dataUrl);
      this.thumbnailPaths.set(location.id, absolutePath);
      return dataUrl;
    } catch (error) {
      this.logger.error(`Failed to load thumbnail for location ${location.name}:`, error);
      return null;
    }
  }

  private resolveLocationThumbnailPath(location: Pick<Location, 'thumbnail'>): string | null {
    if (!location.thumbnail) return null;
    const project = this.projectService.getCurrentProject();
    if (!project?.path) return null;
    const parsed = parseThumbnailReference(location.thumbnail);
    if (!parsed) return null;
    return resolveThumbnailPath(project.path, parsed);
  }

  private clearThumbnailCache(): void {
    this.thumbnailEpoch++;
    this.thumbnailDataUrls.clear();
    this.thumbnailPaths.clear();
    this.thumbnailOwnerVersions.clear();
    this.thumbnailPathVersions.clear();
  }

  private removeLocationThumbnail(locationId: string): void {
    this.thumbnailOwnerVersions.set(locationId, ++this.thumbnailVersionSeq);
    this.thumbnailDataUrls.delete(locationId);
    this.thumbnailPaths.delete(locationId);
  }

  private invalidateThumbnailPaths(paths: Iterable<string>): void {
    for (const absolutePath of new Set(paths)) {
      this.thumbnailPathVersions.set(absolutePath, ++this.thumbnailVersionSeq);
      this.portraitCache.invalidate(absolutePath);
      for (const [locationId, path] of [...this.thumbnailPaths]) {
        if (path === absolutePath) {
          this.thumbnailDataUrls.delete(locationId);
          this.thumbnailPaths.delete(locationId);
        }
      }
    }
  }

  async loadThumbnailsForLocations(locations: Location[]): Promise<void> {
    const toLoad = locations.filter(
      (loc) => !!loc.thumbnail && !this.thumbnailDataUrls.has(loc.id)
    );
    await Promise.all(toLoad.map((loc) => this.loadThumbnailForLocation(loc)));
  }

  private async loadLocationFromFile(
    absolutePath: string,
    relativePath: string
  ): Promise<{ location: Location; assignedId: boolean } | null> {
    try {
      const readResult = await this.electronService.readFile(absolutePath);
      if (!readResult.success) {
        this.logger.error(`Failed to read location file ${absolutePath}:`, readResult.error);
        return null;
      }

      const parseResult = parseMarkdown<LocationFrontmatter>(readResult.content!);
      if (!parseResult.success) {
        this.logger.error(`Failed to parse location file ${absolutePath}:`, parseResult.error);
        return null;
      }

      const { frontmatter, content } = parseResult.data!;
      if (!frontmatter.name) {
        this.logger.error(`Location file missing required name field: ${absolutePath}`);
        return null;
      }

      const { created, modified } = await this.resolveTimestamps(
        absolutePath,
        frontmatter.created,
        frontmatter.modified
      );
      const storedId = typeof frontmatter.id === 'string' ? frontmatter.id.trim() : '';
      const assignedId = !storedId;
      const thumbnail =
        typeof frontmatter.thumbnail === 'string' ? frontmatter.thumbnail.trim() : '';

      const location: Location = {
        id: storedId || generateId(),
        name: frontmatter.name,
        aliases: normalizeAliases(frontmatter.aliases),
        type: isLocationType(frontmatter.type) ? frontmatter.type : undefined,
        mapIcon: normalizeLocationMapIcon(frontmatter.mapIcon),
        destinationMapId: normalizeDestinationMapId(frontmatter.destinationMapId),
        books: frontmatter.books || [],
        thumbnail: thumbnail || undefined,
        content: content || '',
        created,
        modified,
        relativePath: normalizeLocationRelativePath(relativePath),
        filePath: absolutePath,
      };

      return { location, assignedId };
    } catch (error) {
      this.logger.error(`Failed to load location from ${absolutePath}`, error);
      return null;
    }
  }

  private assignUniqueLocationIds(locations: Location[], needsIdPersist: Location[]): void {
    const seen = new Set<string>();
    for (const location of locations) {
      if (!location.id || seen.has(location.id)) {
        location.id = generateId();
        if (!needsIdPersist.includes(location)) {
          needsIdPersist.push(location);
        }
      }
      seen.add(location.id);
    }
  }

  private async resolveTimestamps(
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

  private async saveLocationToFile(location: Location): Promise<void> {
    try {
      const frontmatter: LocationFrontmatter = {
        aliases: location.aliases?.length ? location.aliases : undefined,
        id: location.id,
        name: location.name,
        ...(location.type ? { type: location.type } : {}),
        ...(location.mapIcon ? { mapIcon: location.mapIcon } : {}),
        ...(location.destinationMapId ? { destinationMapId: location.destinationMapId } : {}),
        books: location.books,
        ...(location.thumbnail ? { thumbnail: location.thumbnail } : {}),
        created: location.created.toISOString(),
        modified: location.modified.toISOString(),
      };

      const markdownContent = generateMarkdown(frontmatter, location.content);
      const writeResult = await this.electronService.writeFileAtomic(location.filePath, markdownContent);
      if (!writeResult.success) {
        throw new Error(writeResult.error);
      }
    } catch (error) {
      throw new Error(`Failed to save location to ${location.filePath}: ${error}`);
    }
  }

  private async validateBookReferences(books: string[]): Promise<void> {
    if (!books || books.length === 0) {
      return;
    }

    const project = requireProject(this.projectService.getCurrentProject());
    const availableBookIds = (project.metadata.books || []).map((book) => book.id);

    for (const bookId of books) {
      if (!availableBookIds.includes(bookId)) {
        throw new Error(`Referenced book '${bookId}' does not exist in project metadata`);
      }
    }
  }

  private async handleFileChange(event: { type: string; path: string; filename: string }): Promise<void> {
    if (!this.currentProjectPath) {
      return;
    }

    if (!event.filename.endsWith('.md') || !event.filename.startsWith('_')) {
      return;
    }

    try {
      const locationsPath = this.projectService.getLocationsFolderPath();
      if (!event.path.startsWith(locationsPath)) {
        return;
      }

      const locations = this.locationsSubject.value;
      const location = locations.find((loc) => loc.filePath === event.path);

      if (event.type === 'unlink') {
        if (location) {
          this.locationsSubject.next(locations.filter((loc) => loc.filePath !== event.path));
          this.removeLocationThumbnail(location.id);
          this.logger.log(`Location removed: ${location.name}`);
        }
      } else if (event.type === 'change' || event.type === 'add') {
        if (location) {
          await this.refreshLocation(location.id);
          this.logger.log(`Location reloaded: ${location.name}`);
        } else {
          await this.forceReloadLocations({ keepPictures: true });
          this.logger.log('Locations reloaded due to new file');
        }
      }
    } catch (error) {
      this.logger.error('Error handling location file change', error);
    }
  }
}
