import { ListMotionDirective } from '../../../../shared/list-motion/list-motion.directive';
import { isPlainRecordClick } from '../../../../shared/record-panel/record-click';
import { IncrementalCharactersDirective } from '../incremental-characters.directive';
import { ProjectReadOnlyDirective } from '../../../../shared/project-read-only.directive';
import { Component, Input, Output, EventEmitter } from "@angular/core";

import { DragDropModule } from '@angular/cdk/drag-drop';
import { Character, Tag, Category } from "../../../../core/interfaces";
import { MetadataHelperService } from "../../../../core/services/metadata-helper.service";
import { resolveEffectiveCategory, resolveEffectiveTags } from "../../../../core/utils/character-category.utils";
import { getCharacterDisplayName } from "../../../../core/utils/character-display.utils";
import { ExcerptPipe } from "../../../../shared/pipes/excerpt.pipe";

@Component({
    selector: "app-character-grid-view",
    imports: [ListMotionDirective, IncrementalCharactersDirective, ProjectReadOnlyDirective, DragDropModule, ExcerptPipe],
    templateUrl: "./character-grid-view.component.html",
    styleUrls: ["./character-grid-view.component.scss"]
})
export class CharacterGridViewComponent {
  readonly getCharacterDisplayName = getCharacterDisplayName;
  @Input() characters: Character[] = [];
  @Input() categories: Category[] = [];
  @Input() tags: Tag[] = [];
  /** Flat keyboard-nav index of the highlighted occurrence (-1 = none). */
  @Input() selectedNavIndex = -1;
  /** Global nav-index offset for the first card in this view instance. */
  @Input() navIndexOffset = 0;
  @Input() dndEnabled = false;
  @Input() thumbnailDataUrls: Map<string, string> = new Map();
  /** When set, category and tags use book-specific overrides when present. */
  @Input() categoryContextBookId = '';
  /** Character IDs that are PoV under the current book filter context. */
  @Input() povCharacterIds: Set<string> = new Set();
  /** Color for the PoV badge pill. */
  @Input() povBadgeColor = 'var(--color-accent-primary)';

  @Input() recordPanel = false;
  @Input() selectedRecordId: string | null = null;
  @Output() characterPick = new EventEmitter<Character>();
  @Output() characterClick = new EventEmitter<Character>();
  @Output() characterDuplicate = new EventEmitter<Character>();
  @Output() characterDelete = new EventEmitter<{
    character: Character;
    event: Event;
  }>();
  @Output() dragStarted = new EventEmitter<void>();
  @Output() dragEnded = new EventEmitter<void>();

  dragInProgress = false;

  constructor(public metadataHelper: MetadataHelperService) {}

  /** Highlight by occurrence in the flattened nav list, not by character id. */
  isOccurrenceSelected(localIndex: number): boolean {
    return (
      this.selectedNavIndex >= 0 &&
      this.selectedNavIndex === this.navIndexOffset + localIndex
    );
  }

  getDisplayCategoryId(character: Character): string {
    return resolveEffectiveCategory(character, this.categoryContextBookId);
  }

  getCategoryName(categoryId: string): string {
    return categoryId ? this.metadataHelper.getCategoryName(categoryId) : 'No category';
  }

  getCategoryColor(categoryId: string): string {
    return this.metadataHelper.getCategoryColor(categoryId);
  }

  getEffectiveTagIds(character: Character): string[] {
    return resolveEffectiveTags(character, this.categoryContextBookId);
  }

  getCharacterTagsInOrder(tagIds: string[]): Tag[] {
    return this.tags.filter((tag) => tagIds.includes(tag.id));
  }

  getCharacterThumbnailDataUrl(character: Character): string | null {
    return this.thumbnailDataUrls.get(character.id) || null;
  }

  onCharacterClick(character: Character, event?: MouseEvent): void {
    if (this.dragInProgress) {
      return;
    }
    if (this.recordPanel && event && isPlainRecordClick(event)) {
      this.characterPick.emit(character);
      return;
    }
    this.characterClick.emit(character);
  }

  onCharacterDoubleClick(character: Character, event: MouseEvent): void {
    if (this.recordPanel && !this.dragInProgress && isPlainRecordClick(event) &&
        !(event.target instanceof Element && event.target.closest('button, a, input, select, textarea'))) {
      this.characterClick.emit(character);
    }
  }

  onCharacterClickWithStop(character: Character, event: Event): void {
    event.stopPropagation();
    if (this.dragInProgress) {
      return;
    }
    this.characterClick.emit(character);
  }

  onCharacterDelete(character: Character, event: Event): void {
    this.characterDelete.emit({ character, event });
  }

  onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img) {
      img.style.display = "none";
    }
  }

  onCharacterDuplicate(character: Character, event: Event): void {
    event.stopPropagation();
    if (this.dragInProgress) return;
    this.characterDuplicate.emit(character);
  }

  onDragStarted(): void {
    this.dragInProgress = true;
    this.dragStarted.emit();
  }

  onDragEnded(): void {
    setTimeout(() => {
      this.dragInProgress = false;
      this.dragEnded.emit();
    }, 0);
  }

  getPlaceholderColor(character: Character): string {
    if (character.tags && character.tags.length > 0) {
      const firstTagId = character.tags[0];
      const tag = this.tags.find(t => t.id === firstTagId);
      if (tag?.color) {
        return tag.color;
      }
    }
    return '#6b7280'; // Default gray
  }

  isPov(character: Character): boolean {
    return this.povCharacterIds.has(character.id);
  }
}
