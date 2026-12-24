import { Directive, EmbeddedViewRef, Input, OnChanges, OnDestroy, TemplateRef, ViewContainerRef, inject } from '@angular/core';
import { Character } from '../../../core/interfaces';
import { ListMotionDirective } from '../../../shared/list-motion/list-motion.directive';
import { CharacterRenderScheduler } from './character-render-scheduler.service';

interface CharacterContext {
  $implicit: Character;
  index: number;
}

/** Keep the ordinary card layout and drag/drop ancestry, but yield between cards.
 * Existing IDs retain their views on saves and sorting, including DOM scroll/focus.
 * The complete data array remains in the parent for search, grouping and drops.
 */
@Directive({ selector: '[appIncrementalCharacters]' })
export class IncrementalCharactersDirective implements OnChanges, OnDestroy {
  @Input() appIncrementalCharactersOf: Character[] = [];
  private readonly template = inject<TemplateRef<CharacterContext>>(TemplateRef);
  private readonly container = inject(ViewContainerRef);
  private readonly scheduler = inject(CharacterRenderScheduler);
  private readonly views = new Map<string, EmbeddedViewRef<CharacterContext>>();
  private cursor = 0;
  private readonly motion = inject(ListMotionDirective, { optional: true });

  constructor() {
    if (this.motion) {
      this.motion.fillVisible = (bounds, budget) => this.fillVisible(bounds.bottom, budget);
      this.motion.deferRemaining = this.scheduler.deferRemaining;
    }
  }

  private advance(): void {
    const characters = this.appIncrementalCharactersOf;
    while (this.cursor < characters.length && this.views.has(characters[this.cursor].id)) this.cursor++;
  }

  private fillVisible(bottom: number, budget: { remaining: number }): boolean {
    const host = this.motion!.host;
    if (!host.isConnected || host.getBoundingClientRect().top >= bottom) return true;
    const columns = Math.max(1, getComputedStyle(host).gridTemplateColumns.split(' ').length);
    const characters = this.appIncrementalCharactersOf;
    this.advance();
    while (this.cursor < characters.length) {
      const rowStart = this.cursor - this.cursor % columns;
      if (rowStart > 0) {
        const previous = this.views.get(characters[rowStart - 1].id);
        const node = previous?.rootNodes.find(node => node.nodeType === Node.ELEMENT_NODE) as HTMLElement | undefined;
        if (node && node.getBoundingClientRect().bottom >= bottom) return true;
      }
      const end = Math.min(rowStart + columns, characters.length);
      while (this.cursor < end) {
        if (budget.remaining <= 0) return false;
        budget.remaining--;
        this.step();
        this.advance();
      }
    }
    this.scheduler.cancel(this.step);
    return true;
  }

  private readonly step = (): boolean => {
    const characters = this.appIncrementalCharactersOf;
    this.advance();
    if (this.cursor >= characters.length) return false;
    const index = this.cursor++;
    const character = characters[index];
    const view = this.container.createEmbeddedView(this.template, { $implicit: character, index }, { index });
    this.views.set(character.id, view);
    view.detectChanges();
    return this.cursor < characters.length;
  };

  ngOnChanges(): void {
    this.scheduler.cancel(this.step);
    const characters = this.appIncrementalCharactersOf;
    const ids = new Set(characters.map(character => character.id));
    for (const [id, view] of this.views) {
      if (!ids.has(id)) {
        this.container.remove(this.container.indexOf(view));
        this.views.delete(id);
      }
    }
    // Move retained views in their new order before scheduling missing ones.
    let position = 0;
    characters.forEach((character, index) => {
      const view = this.views.get(character.id);
      if (!view) return;
      view.context.$implicit = character;
      view.context.index = index;
      if (this.container.indexOf(view) !== position) this.container.move(view, position);
      position++;
    });
    this.cursor = 0;
    if (characters.length <= 24 && !this.motion?.needsVisibleCards) {
      // Small collections appear immediately, within the budget shared by all groups.
      this.scheduler.renderSmall(this.step);
    } else {
      this.scheduler.enqueue(this.step);
    }
  }

  ngOnDestroy(): void {
    this.scheduler.cancel(this.step);
  }

  static ngTemplateContextGuard(_directive: IncrementalCharactersDirective, context: unknown): context is CharacterContext {
    return true;
  }
}
