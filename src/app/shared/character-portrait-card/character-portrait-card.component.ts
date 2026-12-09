import { Component, Input } from '@angular/core';

/**
 * Reusable portrait card shared by the Characters Gallery view and Hierarchies canvas.
 * Shows a prominent portrait (or color-tinted placeholder) with the name and optional subtitle below.
 */
@Component({
  selector: 'app-character-portrait-card',
  templateUrl: './character-portrait-card.component.html',
  styleUrl: './character-portrait-card.component.scss',
})
export class CharacterPortraitCardComponent {
  @Input() name = '';
  @Input() subtitle = '';
  @Input() placeholderColor = '#6b7280';
  @Input() isPov = false;
  @Input() povBadgeColor = 'var(--color-accent-primary)';
  @Input() size: 'big' | 'medium' | 'small' = 'big';
  /** When true, fills the host's fixed box height (e.g., inside an SVG foreignObject). */
  @Input() fill = false;

  imageBroken = false;
  private _thumbnailUrl: string | null = null;

  @Input()
  set thumbnailUrl(value: string | null | undefined) {
    const next = value || null;
    if (next !== this._thumbnailUrl) {
      this._thumbnailUrl = next;
      this.imageBroken = false;
    }
  }

  get thumbnailUrl(): string | null {
    return this._thumbnailUrl;
  }
}
