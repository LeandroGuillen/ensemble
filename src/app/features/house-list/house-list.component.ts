import { ListMotionDirective } from '../../shared/list-motion/list-motion.directive';
import { ViewTabDirective, ViewTabsComponent } from '../../shared/view-tabs/view-tabs.component';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { RecordLinkDirective } from '../../shared/record-panel/record-link.directive';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';
import { NotificationService } from '../../core/services/notification.service';
import { ChangeDetectorRef, Component, DestroyRef, HostListener, inject, Injector, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Character } from '../../core/interfaces/character.interface';
import { Location } from '../../core/interfaces/location.interface';
import { CharacterService } from '../../core/services/character.service';
import { LocationService } from '../../core/services/location.service';
import { ProjectService } from '../../core/services/project.service';
import { House } from '../../core/interfaces/house.interface';
import { HouseService } from '../../core/services/house.service';
import {
  isBlockingDialogOpen,
  isEditableKeyboardTarget,
  moveListSelection,
  plainLetterKey,
  isInteractiveKeyboardTarget,
} from '../../core/utils/list-keyboard.utils';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

@Component({
  selector: 'app-house-list',
  imports: [ListMotionDirective, ViewTabsComponent, ViewTabDirective, ProjectReadOnlyDirective, FormsModule, RouterLink, PageHeaderComponent, RecordLinkDirective],
  templateUrl: './house-list.component.html',
  styleUrls: ['./house-list.component.scss'],
})
export class HouseListComponent implements OnInit {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly toasts = inject(NotificationService);
  readonly houses = inject(HouseService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly characters = inject(CharacterService);
  private readonly locations = inject(LocationService);
  private readonly projects = inject(ProjectService);

  private readonly injector = inject(Injector);
  readonly navigationLayout = inject(NavigationLayoutService);
  private readonly scopeFilter = inject(ScopeFilterMatchesService);
  private selection?: RecordSelectionService;
  selectedRecordId: string | null = null;
  matchingHouseIds: ReadonlySet<string> | null = null;

  records: House[] = [];
  bookId = '';
  private people: Character[] = [];
  private places: Location[] = [];
  crests = new Map<string, string>();
  search = '';
  loading = true;
  selectedHouseIndex = -1;

  ngOnInit(): void {
    this.navigationLayout.layout$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(layout => {
      if (layout === 'shelf' && !this.selection) {
        this.selection = this.injector.get(RecordSelectionService);
        this.selection.selected$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(record => {
          this.selectedRecordId = record?.kind === 'house' ? record.id : null;
          this.cdr.markForCheck();
        });
      }
      this.publishRecords();
      this.cdr.markForCheck();
    });
    this.destroyRef.onDestroy(() => this.selection?.setList([]));
    this.scopeFilter.houses$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(ids => {
      this.matchingHouseIds = ids;
      this.selectedHouseIndex = -1;
      this.publishRecords();
      this.cdr.markForCheck();
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.bookId = params.get('book') || '';
      this.selectedHouseIndex = -1;
      this.publishRecords();
      this.cdr.markForCheck();
    });
    this.characters.getReferenceCharacters().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(people => {
      this.people = people;
      this.publishRecords();
      this.cdr.markForCheck();
    });
    this.locations.getLocations().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(places => {
      this.places = places;
      this.publishRecords();
      this.cdr.markForCheck();
    });
    this.houses.houses$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((records) => {
      this.records = records;
      this.publishRecords();
      this.crests.clear();
      this.selectedHouseIndex = -1;
      for (const house of records) {
        void this.houses
          .loadCrest(house)
          .then((url) => {
            if (!this.destroyRef.destroyed && this.records.includes(house)) {
              if (url) this.crests.set(house.id, url);
              this.cdr.markForCheck();
            }
          })
          .catch(() => undefined);
      }
    });
    void this.refresh();
  }

  get filtered(): House[] {
    const query = this.search.trim().toLowerCase();
    return this.records.filter(house => {
      if (this.matchingHouseIds && !this.matchingHouseIds.has(house.id)) return false;
      if (this.bookId) {
        const member = house.characterIds.some(id => this.people.some(person => person.id === id && person.books.includes(this.bookId)));
        const leadership = house.leadership.some(entry => entry.books.includes(this.bookId));
        const seat = !!house.seatId && this.places.some(place => place.id === house.seatId && place.books.includes(this.bookId));
        if (!member && !leadership && !seat) return false;
      }
      return `${house.name} ${house.motto} ${house.content}`.toLowerCase().includes(query);
    });
  }

  async refresh(): Promise<void> {
    this.loading = true;
    this.publishRecords();
    try {
      const project = this.projects.getCurrentProject();
      await Promise.all([
        this.houses.loadHouses(true),
        ...(project ? [this.characters.loadCharacters(project.path), this.locations.loadLocations(project.path)] : []),
      ]);
    } catch (error) {
      this.toasts.showError(String(error));
    } finally {
      this.loading = false;
      this.publishRecords();
      this.cdr.markForCheck();
    }
  }

  setSearch(value: string): void {
    this.search = value;
    this.publishRecords();
  }

  clearScopeFilter(): void {
    this.scopeFilter.clear();
  }

  selectHouse(house: House): void {
    this.selectedHouseIndex = -1;
    this.selection?.select({ kind: 'house', id: house.id });
  }

  private publishRecords(): void {
    this.selection?.setList(!this.loading && this.navigationLayout.layout === 'shelf'
      ? this.filtered.map(house => ({ kind: 'house', id: house.id }))
      : []);
  }

  createNewHouse(): void {
    void this.router.navigate(['/house'], { queryParams: this.bookId ? { book: this.bookId } : {} });
  }

  openHouse(house: House): void {
    void this.router.navigate(['/house', house.id], { queryParams: this.bookId ? { book: this.bookId } : {} });
  }

  @HostListener('document:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    // A dialog over the list owns the keyboard until it closes.
    if (isBlockingDialogOpen() || isEditableKeyboardTarget(event.target)) {
      return;
    }

    const list = this.filtered;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.length === 0) {
        return;
      }
      this.selectedHouseIndex = moveListSelection(
        this.selectedHouseIndex,
        event.key === 'ArrowDown' ? 'down' : 'up',
        list.length
      );
      this.scrollToSelectedHouse();
      this.cdr.markForCheck();
      return;
    }

    if (event.key === 'Enter' && this.selectedHouseIndex >= 0 && !isInteractiveKeyboardTarget(event.target)) {
      event.preventDefault();
      const selected = list[this.selectedHouseIndex];
      if (selected) {
        this.openHouse(selected);
      }
      return;
    }

    if (plainLetterKey(event) === 'n') {
      event.preventDefault();
      this.createNewHouse();
    }
  }

  private scrollToSelectedHouse(): void {
    if (this.selectedHouseIndex < 0) {
      return;
    }
    setTimeout(() => {
      const selectedElement = document.querySelector(
        `.house-card[data-index="${this.selectedHouseIndex}"]`
      ) as HTMLElement | null;
      selectedElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  }
}
