import { activeScopeTab, ScopeTabId } from './core/utils/scope-tabs.utils';
import { SagaMapComponent } from './shared/saga-map/saga-map.component';
import { SagaZoomService } from './core/services/saga-zoom.service';
import { RecordSelectionService } from './core/services/record-selection.service';
import { PageTopService } from './shared/page-header/page-top.directive';
import { EmptyClickDirective } from './shared/record-panel/empty-click.directive';
import { RecordPanelComponent } from './shared/record-panel/record-panel.component';
import { SagaStripComponent } from './shared/saga-strip/saga-strip.component';
import { ScopeTabsComponent } from './shared/scope-tabs/scope-tabs.component';
import { NavigationLayoutService } from './core/services/navigation-layout.service';
import { DestroyRef, ElementRef, Injector, NgZone, inject, Component, OnInit, HostListener, ViewChild, afterNextRender } from "@angular/core";
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterOutlet, NavigationEnd, NavigationStart, NavigationSkipped } from "@angular/router";

import { Title } from "@angular/platform-browser";
import { HouseCommandService } from "./core/services/house-command.service";
import { HouseService } from "./core/services/house.service";
import { HierarchyCommandService } from "./core/services/hierarchy-command.service";
import { HierarchyService } from "./core/services/hierarchy.service";
import { KnowledgeCommandService } from "./core/services/knowledge-command.service";
import { KnowledgeService } from "./core/services/knowledge.service";
import { PromptService } from "./core/services/prompt.service";
import { FilterDockComponent } from "./shared/scope-filter/filter-dock.component";
import { FilterDockService } from "./shared/scope-filter/filter-dock.service";
import { BookEditDialogService } from "./core/services/book-edit-dialog.service";
import { PlanCommandService } from "./core/services/plan-command.service";
import { BookEditDialogComponent } from "./shared/book-edit-dialog/book-edit-dialog.component";
import { ProjectService, ElectronService, ThemeService, SkinService, LoggingService, ZoomService, AddNameCommandService, AddConceptCommandService, CharacterCommandService, CharacterService, LocationCommandService, LocationService, FileWatcherService } from "./core/services";
import { distinctUntilChanged, filter, map, skip } from "rxjs/operators";
import { remapCharacterRoute } from "./core/utils/character-id.utils";
import { CommandPaletteComponent } from "./shared/command-palette/command-palette.component";
import { CommandPaletteService } from "./shared/command-palette/command-palette.service";
import { SidebarComponent } from "./shared/sidebar/sidebar.component";
import { NotificationComponent } from "./shared/notification/notification.component";
import { ConfirmationDialogComponent } from "./shared/confirmation-dialog/confirmation-dialog.component";
import { KeyboardShortcutsDialogComponent } from "./shared/keyboard-shortcuts-dialog/keyboard-shortcuts-dialog.component";
import { KeyboardShortcutsService } from "./shared/keyboard-shortcuts-dialog/keyboard-shortcuts.service";
import { ModalService, ConfirmationRequest } from "./core/services/modal.service";
import { Book } from "./core/interfaces/project.interface";
import {
  DEFAULT_HOUSES_FOLDER,
  DEFAULT_KNOWLEDGE_FOLDER,
  DEFAULT_WORKFLOWS_FOLDER,
  HIERARCHIES_FILE,
  WORLD_MAP_FILE,
} from "./core/constants/project.constants";
import { TextSearchComponent } from "./shared/text-search/text-search.component";
import { PendingEditsService } from "./core/services/pending-edits.service";

@Component({
    selector: "app-root",
    imports: [EmptyClickDirective, FilterDockComponent, BookEditDialogComponent, SagaMapComponent, RecordPanelComponent, SagaStripComponent, ScopeTabsComponent, TextSearchComponent, RouterOutlet, CommandPaletteComponent, SidebarComponent, NotificationComponent, ConfirmationDialogComponent, KeyboardShortcutsDialogComponent],
    templateUrl: "./app.component.html",
    styleUrls: ["./app.component.scss"]
})
export class AppComponent implements OnInit {
  readonly sagaZoom = inject(SagaZoomService);
  private readonly selection = inject(RecordSelectionService);
  private sagaReturnFocus: HTMLElement | null = null;
  private sagaCommandAvailable = false;
  private readonly captureSagaEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.showScopeTabs) this.sagaZoom.captureEscape(event, document);
  };

  readonly navigationLayout = inject(NavigationLayoutService);
  get showScopeTabs(): boolean {
    if (!this.hasProject || this.isWelcomeScreen) return false;
    const path = this.router.url.split(/[?#]/)[0];
    return path !== '/' && path !== '/project-selector' && path !== '/settings' && !path.startsWith('/settings/') && this.navigationLayout.layout === 'shelf';
  }
  title = "Ensemble";
  @ViewChild(RouterOutlet) private outlet?: RouterOutlet;
  @ViewChild(CommandPaletteComponent) private palette?: CommandPaletteComponent;
  @ViewChild('mainContent') private mainContent?: ElementRef<HTMLElement>;
  hasProject = false;
  readOnlyProject = false;
  isWelcomeScreen = false;
  private projectLoadedAndReady = false;
  private watchedProjectKey: string | null = null;
  private watcherTransition: Promise<void> = Promise.resolve();
  private hierarchyCommandService?: HierarchyCommandService;
  private knowledgeCommandService?: KnowledgeCommandService;
  private planCommandService?: PlanCommandService;
  readonly filterDock = inject(FilterDockService);
  readonly pageTop = inject(PageTopService);
  readonly bookEditDialog = inject(BookEditDialogService);
  private readonly destroyRef = inject(DestroyRef);
  @ViewChild('routedPage') private routedPage?: ElementRef<HTMLElement>;
  private pageTab: ScopeTabId | null = null;
  private pageFade?: Animation;
  private pendingPageFade?: ReturnType<typeof afterNextRender>;

  private fadeScopePage(url: string): void {
    const previous = this.pageTab;
    const tab = activeScopeTab(url);
    // Pages may adjust their own URL right after opening. Let the fade finish.
    if (tab === previous) return;
    this.pageTab = tab;
    this.pendingPageFade?.destroy();
    this.pendingPageFade = undefined;
    this.pageFade?.cancel();
    this.pageFade = undefined;
    if (!previous || !tab || !this.showScopeTabs) return;
    this.pendingPageFade = afterNextRender({
      write: () => {
        this.pendingPageFade = undefined;
        if (this.showScopeTabs && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          this.pageFade = this.routedPage?.nativeElement.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 240, easing: 'ease-out',
          });
        }
      },
    }, { injector: this.injector });
  }

  private readonly ngZone = inject(NgZone);
  /** IPC arrives outside Angular's zone; re-enter so the conflict dialog is change-detected. */
  private readonly prepareToLeaveHandler = () => {
    void this.ngZone.run(() => this.handlePrepareToLeaveRequest());
  };

  // Confirmation dialog state
  confirmationVisible = false;
  currentConfirmation: ConfirmationRequest | null = null;

  constructor(
    private projectService: ProjectService,
    private router: Router,
    private commandPaletteService: CommandPaletteService,
    private shortcutsService: KeyboardShortcutsService,
    private titleService: Title,
    private electronService: ElectronService,
    private themeService: ThemeService,
    private skinService: SkinService,
    private logger: LoggingService,
    private modalService: ModalService,
    // Injected for its constructor: applies the saved zoom level at startup.
    _zoom: ZoomService,
    private addNameCommandService: AddNameCommandService,
    private addConceptCommandService: AddConceptCommandService,
    private characterCommandService: CharacterCommandService,
    private characterService: CharacterService,
    private locationCommandService: LocationCommandService,
    private locationService: LocationService,
    private promptService: PromptService,
    private houseService: HouseService,
    private houseCommandService: HouseCommandService,
    private fileWatcherService: FileWatcherService,
    private injector: Injector,
  ) {}


  /** Keyboard bypass for the navigation sidebar: move focus to the page heading. */
  skipToContent(): void {
    const main = this.mainContent?.nativeElement;
    if (!main) return;
    if (this.sagaZoom.zoomed()) {
      main.querySelector<HTMLElement>('#saga-chapter-map')?.focus();
      return;
    }
    const heading = main.querySelector<HTMLElement>('h1');
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus();
    } else {
      main.focus();
    }
  }

  async ngOnInit() {
    this.bindSagaZoom();

    // Main process close/quit/reload runs the renderer leave guards through IPC.
    this.electronService.onPrepareToLeaveRequest(this.prepareToLeaveHandler);
    this.destroyRef.onDestroy(() => {
      this.electronService.removePrepareToLeaveRequestListener(this.prepareToLeaveHandler);
    });

    // Set the app title with version
    try {
      const version = await this.electronService.getVersion();
      this.titleService.setTitle(`Ensemble v${version} - Character Management`);
    } catch (error) {
      console.warn('Failed to get app version:', error);
      this.titleService.setTitle('Ensemble - Character Management');
    }

    // Try to auto-load the most recent project
    const mostRecentProject = this.projectService.getMostRecentProject();

    if (mostRecentProject) {
      try {
        await this.projectService.loadProject(mostRecentProject);
        this.projectLoadedAndReady = true;

        // Restore the last visited route if it exists
        const lastRoute = this.projectService.getLastRoute();

        if (lastRoute && lastRoute !== '/project-selector') {
          // Navigate to last route
          this.router.navigateByUrl(lastRoute);
        } else {
          // Default to characters page if no last route
          this.router.navigate(['/characters']);
        }
      } catch (error) {
        console.warn('Failed to auto-load most recent project:', error);
        // If loading fails, navigate to project selector
        this.router.navigate(["/project-selector"]);
      }
    } else {
      // No recent project, go to project selector
      this.router.navigate(["/project-selector"]);
    }

    this.projectService.currentProject$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((project: any) => {
        this.hasProject = !!project;
        this.updateSagaCommand();
        this.readOnlyProject = !!project?.readOnly;
        const folders = project ? [
          // Search includes plot boards and configured names files anywhere in the project.
          '.',
          project.metadata.settings?.charactersFolder?.trim() || 'characters',
          project.metadata.settings?.locationsFolder?.trim() || 'locations',
          project.metadata.settings?.promptsFolder?.trim() || 'prompts',
          project.metadata.settings?.housesFolder?.trim() || DEFAULT_HOUSES_FOLDER,
          project.metadata.settings?.workflowsFolder?.trim() || DEFAULT_WORKFLOWS_FOLDER,
          project.metadata.settings?.knowledgeFolder?.trim() || DEFAULT_KNOWLEDGE_FOLDER,
          // Watch these project files directly at the root.
          WORLD_MAP_FILE,
          HIERARCHIES_FILE,
          // Book plan files can live anywhere in the project; watch each file directly.
          ...(project.metadata.books || [])
            .map((book: Book) => book.plan?.path?.trim())
            .filter((path: string | undefined): path is string => !!path),
        ] : [];
        const watchKey = project ? JSON.stringify([project.path, folders]) : null;
        if (watchKey !== this.watchedProjectKey) {
          this.watchedProjectKey = watchKey;
          this.watcherTransition = this.watcherTransition
            .catch(() => undefined)
            .then(async () => {
              if (project) {
                await this.fileWatcherService.startWatching(project.path, folders);
              } else {
                await this.fileWatcherService.stopWatching();
              }
            })
            .catch((error) => this.logger.error('Failed to update project file watcher', error));
        }
        // Only redirect to project selector if we're already past initial load
        // and the project becomes null (e.g., user closes project)
        if (!project && this.projectLoadedAndReady) {
          this.characterCommandService.deactivate();
          this.locationCommandService.deactivate();
          this.houseCommandService.deactivate();
          this.hierarchyCommandService?.deactivate();
          this.knowledgeCommandService?.deactivate();
          this.planCommandService?.deactivate();
          this.bookEditDialog.close();
          this.router.navigate(["/project-selector"]);
        } else if (project) {
          // Initialize theme and skin when project loads
          this.themeService.initialize();
          this.skinService.initialize();
          // Register theme and skin commands
          this.registerAppearanceCommands();
          this.addNameCommandService.register();
          this.addConceptCommandService.register();
          this.characterCommandService.activate();
          this.locationCommandService.activate();
          this.houseCommandService.activate();
          this.hierarchyCommandService ??= this.injector.get(HierarchyCommandService);
          this.hierarchyCommandService.activate();
          this.knowledgeCommandService ??= this.injector.get(KnowledgeCommandService);
          this.knowledgeCommandService.activate();
          this.planCommandService ??= this.injector.get(PlanCommandService);
          this.planCommandService.activate();
          void this.characterService.loadCharacters(project.path).catch((error) => {
            this.logger.error('Failed to load characters for command palette', error);
          });
          void this.houseService.loadHouses().catch(error => this.logger.error('Failed to load houses', error));
          // Let the lazily injected service receive this project emission before loading.
          void Promise.resolve()
            .then(() => this.injector.get(HierarchyService).load())
            .catch(error => this.logger.error('Failed to load hierarchies', error));
          void Promise.resolve()
            .then(() => this.injector.get(KnowledgeService).load())
            .catch(error => this.logger.error('Failed to load knowledge', error));
          void this.locationService.loadLocations(project.path).catch((error) => {
            this.logger.error('Failed to load locations for command palette', error);
          });
          // Also starts the one-time move of character-frontmatter prompts into prompt files.
          void this.promptService.ensureLoaded().catch((error) => {
            this.logger.error('Failed to load prompts', error);
          });
        } else {
          this.characterCommandService.deactivate();
          this.locationCommandService.deactivate();
          this.houseCommandService.deactivate();
          this.hierarchyCommandService?.deactivate();
          this.knowledgeCommandService?.deactivate();
          this.planCommandService?.deactivate();
          this.bookEditDialog.close();
        }
      });

    // Track route changes and save to project settings
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event: NavigationEnd) => {
        this.isWelcomeScreen = event.url === '/project-selector' || event.url === '/';
        this.updateSagaCommand();
        this.fadeScopePage(event.urlAfterRedirects);

        // Save the current route to project settings (but not the project selector)
        if (this.hasProject && !this.isWelcomeScreen) {
          // Use setTimeout to debounce rapid navigation changes
          setTimeout(() => {
            const route = remapCharacterRoute(
              // Hierarchy selection is already stored locally per project.
              event.url.startsWith('/hierarchies?') ? '/hierarchies' : event.url,
              (id) => this.characterService.getCharacterById(id)?.id
            );
            this.projectService.saveLastRoute(route);
          }, 500);
        }
      });

    // Subscribe to confirmation requests (may emit from outside NgZone via IPC).
    this.modalService.confirmation$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((request) => {
        this.ngZone.run(() => {
          this.currentConfirmation = request;
          this.confirmationVisible = true;
        });
      });
  }

  private bindSagaZoom(): void {
    this.ngZone.runOutsideAngular(() => document.addEventListener('keydown', this.captureSagaEscape, true));
    this.destroyRef.onDestroy(() => document.removeEventListener('keydown', this.captureSagaEscape, true));
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      if (event instanceof NavigationStart || event instanceof NavigationSkipped) this.closeSagaForNavigation();
    });
    this.projectService.currentProject$.pipe(
      map(project => project?.path), distinctUntilChanged(), skip(1), takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.closeSagaForNavigation());
    this.navigationLayout.layout$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(layout => {
      if (layout !== 'shelf') this.closeSagaForNavigation();
      this.updateSagaCommand();
    });
  }

  toggleSagaZoom(returnFocus?: HTMLElement | null): void {
    if (!this.showScopeTabs) return;
    if (this.sagaZoom.zoomed()) {
      const previous = this.sagaReturnFocus;
      this.closeSagaForNavigation();
      afterNextRender(() => {
        const main = this.mainContent?.nativeElement;
        const fallback = main?.querySelector<HTMLElement>('.saga-zoom-toggle');
        if (!this.sagaZoom.zoomed()) (previous?.isConnected ? previous : fallback)?.focus({ preventScroll: true });
      }, { injector: this.injector });
    } else if (!this.sagaZoom.openOverlays(document).some(overlay => !overlay.closest('app-command-palette'))) {
      const active = returnFocus === undefined ? document.activeElement : returnFocus;
      this.sagaReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
      this.sagaZoom.toggle();
    }
  }

  private closeSagaForNavigation(): void {
    this.sagaReturnFocus = null;
    this.sagaZoom.close();
  }

  private updateSagaCommand(): void {
    const available = this.showScopeTabs;
    if (this.sagaCommandAvailable === available) return;
    this.sagaCommandAvailable = available;
    this.commandPaletteService.replaceGroup('Whole saga', available ? [{
      id: 'zoom-out-saga',
      group: 'Whole saga',
      label: 'Zoom out to the whole saga',
      keywords: ['chapters', 'books', 'appearance map'],
      action: () => {
        if (!this.sagaZoom.zoomed()) this.toggleSagaZoom(this.palette?.focusBeforeOpen ?? null);
      },
    }] : []);
  }

  @HostListener('window:keydown', ['$event'])
  onSagaEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !this.showScopeTabs || !this.sagaZoom.canUseEscape(event)) return;
    // In either listener order the panel gets the key before zoom.
    if (this.selection.selected && this.selection.selected.kind !== 'knowledge') return;
    const path = this.router.url.split(/[?#]/)[0];
    if (!this.sagaZoom.zoomed() && /^\/(character(?:-draft)?|location|house|knowledge\/note)(?:\/|$)/.test(path)) return;
    event.preventDefault();
    this.toggleSagaZoom();
  }

  @HostListener('document:keydown', ['$event'])
  handleGlobalKeydown(event: KeyboardEvent): void {
    // Handle keyboard shortcuts dialog (Ctrl+? or Cmd+?)
    if ((event.ctrlKey || event.metaKey) && event.key === '?') {
      event.preventDefault();
      event.stopPropagation();
      this.shortcutsService.open();
      return;
    }

    // Handle command palette shortcuts at the app level
    if ((event.ctrlKey && event.key === 'p') || 
        (event.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA')) {
      event.preventDefault();
      event.stopPropagation();
      this.commandPaletteService.open();
      return;
    }
  }

  /**
   * Register theme and skin switching commands in the command palette
   */
  private registerAppearanceCommands(): void {
    const themes = this.themeService.getAvailableThemes();
    const skins = this.skinService.getAvailableSkins();

    this.commandPaletteService.replaceGroup('Appearance', [
      ...(['shelf', 'classic'] as const).map(layout => ({
        id: `navigation-layout-${layout}`, label: `Use ${layout} navigation`,
        keywords: ['navigation', 'sidebar', 'layout', layout], group: 'Appearance',
        action: () => this.navigationLayout.setLayout(layout),
      })),
      ...themes.map((theme) => ({
        id: `theme-${theme.id}`,
        label: `Switch to ${theme.name}`,
        keywords: ['theme', 'appearance', 'color', 'style', theme.name.toLowerCase(), theme.id],
        action: () => {
          this.themeService.setTheme(theme.id).catch((error) => {
            this.logger.error('Failed to set theme', error);
          });
        },
        group: 'Appearance',
      })),
      ...skins.map((skin) => ({
        id: `skin-${skin.id}`,
        label: `Switch to ${skin.name} Skin`,
        keywords: ['skin', 'appearance', 'style', 'look', skin.name.toLowerCase(), skin.id],
        action: () => {
          this.skinService.setSkin(skin.id).catch((error) => {
            this.logger.error('Failed to set skin', error);
          });
        },
        group: 'Appearance',
      })),
    ]);

    this.commandPaletteService.replaceGroup('Help', [
      {
        id: 'project-health', label: 'Project health', group: 'Help',
        keywords: ['consistency', 'check', 'orphan', 'duplicates', 'portraits', 'links'],
        action: () => { void this.router.navigate(['/project-health']); },
      },
      {
        id: 'keyboard-shortcuts',
        label: 'Show Keyboard Shortcuts',
        keywords: ['shortcuts', 'keyboard', 'keys', 'help', '?'],
        action: () => {
          this.shortcutsService.open();
        },
        group: 'Help',
      },
    ]);
  }

  onConfirmationConfirm(): void {
    if (this.currentConfirmation) {
      this.currentConfirmation.resolve(true);
      this.currentConfirmation = null;
      this.confirmationVisible = false;
    }
  }

  onConfirmationSecondary(): void {
    if (this.currentConfirmation) {
      this.currentConfirmation.resolve('secondary');
      this.currentConfirmation = null;
      this.confirmationVisible = false;
    }
  }

  onConfirmationCancel(): void {
    if (this.currentConfirmation) {
      this.currentConfirmation.resolve(false);
      this.currentConfirmation = null;
      this.confirmationVisible = false;
    }
  }

  /**
   * Respond to main-process prepare-to-leave (close / quit / reload).
   * Ack first so a conflict modal is not raced by the unresponsive timeout.
   */
  private async handlePrepareToLeaveRequest(): Promise<void> {
    this.electronService.replyPrepareToLeaveAck();
    try {
      // Use the same editor guard as route navigation before main closes/reloads.
      const editor = this.outlet?.isActivated
        ? this.outlet.component as { canLeave?: (discardAndClose?: boolean) => boolean | Promise<boolean> }
        : null;
      if (editor?.canLeave && !(await editor.canLeave(this.readOnlyProject))) {
        this.electronService.replyPrepareToLeaveResult(false);
        return;
      }
      // Debounced autosaves (Settings) first, so quit/reload does not drop them.
      await this.injector.get(PendingEditsService).flushAll();
      const { BookPlanService } = await import('./core/services/book-plan.service');
      const bookPlan = this.injector.get(BookPlanService);
      const allowed = await Promise.resolve(bookPlan.prepareToLeave(this.readOnlyProject));
      this.electronService.replyPrepareToLeaveResult(allowed);
    } catch (error) {
      this.logger.error('prepareToLeave for window lifecycle failed', error);
      // Fail open so a broken renderer cannot pin the window forever.
      this.electronService.replyPrepareToLeaveResult(true);
    }
  }
}
