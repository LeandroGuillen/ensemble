import { ScopeSearchService } from '../../shared/scope-filter/scope-search.service';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';
import { NotificationService } from '../../core/services/notification.service';
import { DestroyRef, inject, Component, OnInit, NgZone, ChangeDetectorRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from "@angular/router";

import { FormsModule } from "@angular/forms";
import { Cast, Category } from "../../core/interfaces/project.interface";
import { Character } from "../../core/interfaces/character.interface";
import {
  MetadataService,
  CharacterService,
  CastService,
  ElectronService,
  ProjectService,
  LoggingService,
  ModalService,
  MetadataHelperService,
} from "../../core/services";
import { pathJoin } from "../../core/utils/path.utils";
import { aliasesMatchSearch } from "../../core/utils/character-alias.utils";
import { PageHeaderComponent } from "../../shared/page-header/page-header.component";
import { deleteFailureMessage } from '../../core/trash/trash-record-id';

@Component({
    selector: "app-cast-list",
    imports: [ProjectReadOnlyDirective, FormsModule, PageHeaderComponent],
    templateUrl: "./cast-list.component.html",
    styleUrls: ["./cast-list.component.scss"]
})
export class CastListComponent implements OnInit {
  private readonly toasts = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  casts: Cast[] = [];
  allCasts: Cast[] = [];
  filteredCasts: Cast[] = [];
  characters: Character[] = [];
  categories: Category[] = [];
  characterThumbnails: Map<string, string> = new Map();
  castThumbnails: Map<string, string> = new Map();

  readonly scopeSearch = inject(ScopeSearchService);
  searchTerm = "";
  viewMode: "grid" | "list" = "grid";
  isLoading = false;

  constructor(
    private metadataService: MetadataService,
    private characterService: CharacterService,
    private castService: CastService,
    private electronService: ElectronService,
    private projectService: ProjectService,
    private router: Router,
    private ngZone: NgZone,
    private cdr: ChangeDetectorRef,
    private logger: LoggingService,
    private modalService: ModalService,
    private metadataHelper: MetadataHelperService
  ) {}

  ngOnInit(): void {
    // Load saved view mode preference
    const savedViewMode = localStorage.getItem("castViewMode") as
      | "grid"
      | "list";
    if (savedViewMode) {
      this.viewMode = savedViewMode;
    }

    // Load saved search term
    const savedSearchTerm = localStorage.getItem("castSearchTerm");
    if (savedSearchTerm && !this.scopeSearch.active) {
      this.searchTerm = savedSearchTerm;
    }
    this.scopeSearch.term$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((term) => {
      if (term === null) return;
      this.searchTerm = term;
      this.applyFilters();
      this.cdr.markForCheck();
    });

    // Ensure characters are loaded for the current project
    this.loadCharactersIfNeeded();

    // Ensure casts are loaded for the current project
    this.loadCastsIfNeeded();

    // Subscribe to CastService for casts with folder data
    this.castService
      .getCasts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((casts) => {
        this.allCasts = casts;
        this.casts = casts;
        this.applyFilters();
        this.loadCastThumbnails(casts);
      });

    // Subscribe to metadata changes for categories
    this.metadataService.metadata$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((metadata) => {
        if (metadata) {
          this.categories = metadata.categories || [];
        }
      });

    // Subscribe to character changes
    this.characterService
      .getReferenceCharacters()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((characters) => {
        this.characters = characters;
        this.applyFilters();
        this.loadCharacterThumbnails(characters);
      });
  }

  private async loadCharactersIfNeeded(): Promise<void> {
    const project = this.projectService.getCurrentProject();
    if (!project) {
      return;
    }

    try {
      await this.characterService.loadCharacters(project.path);
    } catch (error) {
      this.logger.error("Failed to load characters:", error);
    }
  }

  private async loadCastsIfNeeded(): Promise<void> {
    const project = this.projectService.getCurrentProject();
    if (!project) {
      return;
    }

    try {
      await this.castService.loadCasts(project.path);
    } catch (error) {
      this.logger.error("Failed to load casts:", error);
    }
  }

  private async loadCharacterThumbnails(
    characters: Character[]
  ): Promise<void> {
    await this.ngZone.runOutsideAngular(async () => {
      const thumbnailPromises = characters
        .filter((char) => !this.characterThumbnails.has(char.id))
        .map(async (character) => {
          try {
            const dataUrl = await this.getCharacterThumbnailDataUrl(character);
            if (dataUrl) {
              this.characterThumbnails.set(character.id, dataUrl);
            }
          } catch (error) {
            this.logger.error(
              `Failed to load thumbnail for character ${character.name}:`,
              error
            );
          }
        });

      await Promise.all(thumbnailPromises);
    });

    this.cdr.detectChanges();
  }

  private async getCharacterThumbnailDataUrl(character: Character): Promise<string | null> {
    const cached = this.characterService.getCachedThumbnail(character.id);
    if (cached) {
      return cached;
    }
    return this.characterService.loadThumbnailForCharacter(character);
  }

  private async loadCastThumbnails(casts: Cast[]): Promise<void> {
    await this.ngZone.runOutsideAngular(async () => {
      const thumbnailPromises = casts
        .filter(
          (cast) =>
            cast.thumbnail &&
            cast.folderPath &&
            !this.castThumbnails.has(cast.id)
        )
        .map(async (cast) => {
          try {
            const thumbnailPath = pathJoin(
              cast.folderPath!,
              cast.thumbnail!
            );
            const dataUrl = await this.electronService.getImageAsDataUrl(
              thumbnailPath
            );
            if (dataUrl) {
              this.castThumbnails.set(cast.id, dataUrl);
            }
          } catch (error) {
            this.logger.error(
              `Failed to load thumbnail for cast ${cast.name}:`,
              error
            );
          }
        });

      await Promise.all(thumbnailPromises);
    });

    this.cdr.detectChanges();
  }

  onSearchChange(): void {
    localStorage.setItem("castSearchTerm", this.searchTerm);
    this.applyFilters();
  }

  clearSearchTerm(): void {
    if (this.scopeSearch.active) {
      this.scopeSearch.clear();
      return;
    }
    this.searchTerm = "";
    localStorage.removeItem("castSearchTerm");
    this.applyFilters();
  }

  private applyFilters(): void {
    if (!this.searchTerm.trim()) {
      this.filteredCasts = this.allCasts;
      return;
    }

    const searchLower = this.searchTerm.toLowerCase();
    this.filteredCasts = this.allCasts.filter((cast) => {
      // Search by cast name
      if (cast.name.toLowerCase().includes(searchLower)) {
        return true;
      }

      // Search by character names in the cast
      const castCharacters = this.getCastCharacters(cast);
      return castCharacters.some(
        (char) =>
          char.name.toLowerCase().includes(searchLower) ||
          aliasesMatchSearch(char.aliases, searchLower)
      );
    });
  }

  setViewMode(mode: "grid" | "list"): void {
    this.viewMode = mode;
    localStorage.setItem("castViewMode", this.viewMode);
  }

  createNewCast(): void {
    this.router.navigate(["/cast/new"]);
  }

  editCast(cast: Cast): void {
    this.router.navigate(["/cast", cast.id]);
  }

  async deleteCast(cast: Cast, event: Event): Promise<void> {
    event.stopPropagation();

    if (
      await this.modalService.confirm(
        `Are you sure you want to delete the cast "${cast.name}"?\n\nThis will not delete the characters themselves.\n\nIt will be moved to the system Trash. You can undo for 15 seconds.`,
        'Delete cast',
        { confirmText: 'Delete cast', danger: true }
      )
    ) {
      try {
        await this.metadataService.removeCast(cast.id);
      } catch (error) {
        this.logger.error("Failed to delete cast:", error);
        const message = deleteFailureMessage(error, 'cast');
        if (message) this.toasts.showError(message);
      }
    }
  }

  getCastCharacters(cast: Cast): Character[] {
    return this.characters.filter((char) =>
      cast.characterIds.includes(char.id)
    );
  }

  getCastCharacterCount(cast: Cast): number {
    return cast.characterIds.length;
  }

  // Get cast thumbnail (custom or character collage)
  getCastThumbnail(cast: Cast): string | null {
    // First, check if cast has a custom thumbnail
    if (this.castThumbnails.has(cast.id)) {
      return this.castThumbnails.get(cast.id)!;
    }
    return null;
  }

  // Get up to 4 character thumbnails for collage, ordered by category
  getCastThumbnailCollage(cast: Cast): string[] {
    const castCharacters = this.getCastCharacters(cast).filter((char) =>
      this.characterThumbnails.has(char.id)
    );

    // Sort by category order (as defined in categories array)
    const sortedCharacters = castCharacters.sort((a, b) => {
      const aIndex = this.categories.findIndex((cat) => cat.id === a.category);
      const bIndex = this.categories.findIndex((cat) => cat.id === b.category);
      return aIndex - bIndex;
    });

    // Get up to 4 thumbnails
    return sortedCharacters
      .slice(0, 4)
      .map((char) => this.characterThumbnails.get(char.id)!)
      .filter((url) => url);
  }

  getCategoryName(categoryId: string): string {
    return this.metadataHelper.getCategoryName(categoryId);
  }
}
