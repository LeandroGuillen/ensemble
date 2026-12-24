import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import { AsyncPipe } from '@angular/common';
import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { distinctUntilChanged, filter, map, startWith, switchMap } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { CharacterFilterPreset, CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { EMPTY_CHARACTER_FILTERS, resolveCharacterFilterPreset } from '../../core/utils/character-filter.utils';
import { CharacterFilterComponent } from '../character-filter/character-filter.component';
import { scopeFilterCollection } from './filter-collection';
import { countScopeFilters } from './scope-filter-matches.service';

@Component({
  selector: 'app-scope-filter',
  imports: [AsyncPipe, CharacterFilterComponent, CdkTrapFocus, OverlayModule],
  templateUrl: './scope-filter.component.html',
  styleUrl: './scope-filter.component.scss',
})
export class ScopeFilterComponent {
  readonly bookId = input<string | null>(null);
  private readonly router = inject(Router);
  private readonly service = inject(CharacterFilterService);
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly collection$ = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
    startWith(this.router.url),
    map(scopeFilterCollection),
    distinctUntilChanged(),
  );
  readonly collection = toSignal(this.collection$, { requireSync: true });
  readonly filters = toSignal(this.collection$.pipe(
    switchMap(collection => this.service.filters$(collection)),
  ), { initialValue: EMPTY_CHARACTER_FILTERS });
  readonly filterLabel = computed(() => ({
    characters: 'Character filters',
    lore: 'Lore filters',
    drawer: 'Drawer filters',
  })[this.collection()]);
  readonly options = toSignal(this.service.options$);
  readonly presets$ = this.service.presets$;
  readonly count = computed(() => countScopeFilters(this.filters(), this.bookId()));
  readonly enabledCategories = computed(() => this.options()?.categories
    .filter(category => !this.filters().disabledCategoryIds.includes(category.id)).map(category => category.id) ?? []);
  readonly open = signal(false);
  notice = '';
  readonly positions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ];

  patch(changes: Partial<CharacterFilters>): void {
    this.notice = '';
    this.service.patch(this.collection(), changes);
  }

  setCategories(enabled: string[]): void {
    this.patch({ disabledCategoryIds: this.options()?.categories.filter(category => !enabled.includes(category.id))
      .map(category => category.id) ?? [] });
  }

  clear(): void {
    this.notice = '';
    this.service.clear(this.collection());
  }

  applyPreset(id: string, presets: CharacterFilterPreset[]): void {
    const preset = presets.find(item => item.id === id);
    const options = this.options();
    if (!preset || !options) return;
    const { filters, notice } = resolveCharacterFilterPreset(preset, options);
    this.notice = notice;
    if (!filters) return;
    if (this.bookId()) filters.selectedBook = this.filters().selectedBook;
    this.service.set(this.collection(), filters);
  }

  dismiss(event?: KeyboardEvent): void {
    const owner = event?.target instanceof Element ? event.target.closest('[role="dialog"], [role="menu"]') : null;
    if (event?.defaultPrevented || (owner && !owner.matches('.filter-popover'))) return;
    event?.preventDefault();
    this.open.set(false);
    this.trigger()?.nativeElement.focus();
  }
}
