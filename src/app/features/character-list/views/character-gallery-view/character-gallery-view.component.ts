import { ListMotionDirective } from '../../../../shared/list-motion/list-motion.directive';
import { isPlainRecordClick } from '../../../../shared/record-panel/record-click';
import { IncrementalCharactersDirective } from '../incremental-characters.directive';
import { Component, Input, Output, EventEmitter } from "@angular/core";

import { DragDropModule } from '@angular/cdk/drag-drop';
import { Character, Tag } from "../../../../core/interfaces";
import { getCharacterDisplayName } from "../../../../core/utils/character-display.utils";
import { CharacterPortraitCardComponent } from "../../../../shared/character-portrait-card/character-portrait-card.component";

@Component({
    selector: "app-character-gallery-view",
    imports: [ListMotionDirective, IncrementalCharactersDirective, DragDropModule, CharacterPortraitCardComponent],
    templateUrl: "./character-gallery-view.component.html",
    styleUrls: ["./character-gallery-view.component.scss"]
})
export class CharacterGalleryViewComponent {
  readonly getCharacterDisplayName = getCharacterDisplayName;
  @Input() characters: Character[] = [];
  @Input() tags: Tag[] = [];
  @Input() thumbnailDataUrls: Map<string, string> = new Map();
  @Input() thumbnailSize: 'big' | 'medium' | 'small' = 'big';
  /** Flat keyboard-nav index of the highlighted occurrence (-1 = none). */
  @Input() selectedNavIndex = -1;
  /** Global nav-index offset for the first card in this view instance. */
  @Input() navIndexOffset = 0;
  @Input() dndEnabled = false;
  /** Character IDs that are PoV under the current book filter context. */
  @Input() povCharacterIds: Set<string> = new Set();
  /** Color for the PoV badge pill. */
  @Input() povBadgeColor = 'var(--color-accent-primary)';

  @Input() recordPanel = false;
  @Input() selectedRecordId: string | null = null;
  @Output() characterPick = new EventEmitter<Character>();
  @Output() characterClick = new EventEmitter<Character>();
  @Output() dragStarted = new EventEmitter<void>();
  @Output() dragEnded = new EventEmitter<void>();

  dragInProgress = false;

  /** Highlight by occurrence in the flattened nav list, not by character id. */
  isOccurrenceSelected(localIndex: number): boolean {
    return (
      this.selectedNavIndex >= 0 &&
      this.selectedNavIndex === this.navIndexOffset + localIndex
    );
  }

  isPov(character: Character): boolean {
    return this.povCharacterIds.has(character.id);
  }

  getCharacterThumbnailDataUrl(character: Character): string | null {
    return this.thumbnailDataUrls.get(character.id) || null;
  }

  /** Enter/Space open the card only when the card itself has focus, not one of its buttons. */
  onCardKeydown(event: Event, character: Character): void {
    if (event.target !== event.currentTarget) {
      return;
    }
    event.preventDefault();
    this.onCharacterClick(character);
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

  onImageError(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img) {
      img.style.display = "none";
    }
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
}
