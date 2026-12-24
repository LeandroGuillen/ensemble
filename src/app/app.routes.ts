import { houseEditorGuard } from "./core/guards/house-editor.guard";
import { knowledgeEditorGuard } from "./core/guards/knowledge-editor.guard";
import { locationEditorGuard } from "./core/guards/location-editor.guard";
import { bookPlanEditorGuard } from "./core/guards/book-plan-editor.guard";
import { Routes } from "@angular/router";
import { projectGuard } from "./core/guards/project.guard";
import { characterPickerGuard } from "./core/guards/character-picker.guard";

export const routes: Routes = [
  // Don't redirect '' immediately - let app.component handle initial navigation
  { path: "", pathMatch: "full", children: [] },
  {
    path: "project-selector",
    loadComponent: () =>
      import("./features/project-selector/project-selector.component").then(
        (m) => m.ProjectSelectorComponent
      ),
  },
  {
    path: "characters",
    loadComponent: () =>
      import("./features/character-list/character-list.component").then(
        (m) => m.CharacterListComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "character/:id",
    loadComponent: () =>
      import("./features/character-detail/character-detail.component").then(
        (m) => m.CharacterDetailComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [characterPickerGuard],
  },
  {
    path: "character",
    loadComponent: () =>
      import("./features/character-detail/character-detail.component").then(
        (m) => m.CharacterDetailComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [characterPickerGuard],
  },
  {
    path: "character-draft/:id",
    loadComponent: () =>
      import("./features/character-detail/character-detail.component").then(
        (m) => m.CharacterDetailComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [characterPickerGuard],
    data: { draft: true },
  },
  {
    path: "character-draft",
    loadComponent: () =>
      import("./features/character-detail/character-detail.component").then(
        (m) => m.CharacterDetailComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [characterPickerGuard],
    data: { draft: true },
  },
  {
    path: "pinboard",
    redirectTo: "/casts",
    pathMatch: "full",
  },
  {
    path: "settings",
    loadComponent: () =>
      import("./features/settings/settings.component").then(
        (m) => m.SettingsComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "metadata",
    redirectTo: () => "/settings?section=general",
    pathMatch: "full",
  },
  {
    path: "ai-settings",
    redirectTo: () => "/settings?section=ai",
    pathMatch: "full",
  },
  {
    path: "library",
    loadComponent: () =>
      import("./features/library-management/library-management.component").then(
        (m) => m.LibraryManagementComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "book/:id",
    loadComponent: () =>
      import("./features/book-plan/book-plan.component").then(
        (m) => m.BookPlanComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [bookPlanEditorGuard],
  },
  {
    path: "concepts",
    loadComponent: () =>
      import("./features/backstage/backstage.component").then(
        (m) => m.BackstageComponent
      ),
    canActivate: [projectGuard],
    data: { mode: "concepts" },
  },
  {
    path: "names",
    loadComponent: () =>
      import("./features/backstage/backstage.component").then(
        (m) => m.BackstageComponent
      ),
    canActivate: [projectGuard],
    data: { mode: "nameLists" },
  },
  {
    path: "backstage",
    redirectTo: "/concepts",
    pathMatch: "full",
  },
  {
    path: "plot-board",
    canActivate: [projectGuard],
    children: [
      {
        path: "",
        pathMatch: "full",
        loadComponent: () =>
          import("./features/plot-board/plot-board.component").then(
            (m) => m.PlotBoardComponent
          ),
      },
      {
        path: "**",
        loadComponent: () =>
          import("./features/plot-board/plot-board.component").then(
            (m) => m.PlotBoardComponent
          ),
      },
    ],
  },
  {
    path: "prompts",
    loadComponent: () =>
      import("./features/prompts/prompts.component").then(
        (m) => m.PromptsComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "casts",
    loadComponent: () =>
      import("./features/cast-list/cast-list.component").then(
        (m) => m.CastListComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "cast/:id",
    loadComponent: () =>
      import("./features/cast-detail/cast-detail.component").then(
        (m) => m.CastDetailComponent
      ),
    canActivate: [projectGuard],
    children: [
      { path: '', pathMatch: 'full', children: [] },
      { path: 'pinboard', children: [] },
    ],
  },
  {
    path: "locations",
    loadComponent: () =>
      import("./features/world-map/world-map.component").then(
        (m) => m.WorldMapComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [locationEditorGuard],
    data: { mapCanvas: true },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  },
  {
    path: "location/:id",
    loadComponent: () =>
      import("./features/world-map/world-map.component").then(
        (m) => m.WorldMapComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [locationEditorGuard],
    data: { mapCanvas: true },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  },
  {
    path: "location",
    loadComponent: () =>
      import("./features/world-map/world-map.component").then(
        (m) => m.WorldMapComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [locationEditorGuard],
    data: { mapCanvas: true },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  },
  {
    path: "world-map",
    loadComponent: () =>
      import("./features/world-map/world-map.component").then(
        (m) => m.WorldMapComponent
      ),
    canActivate: [projectGuard],
    canDeactivate: [locationEditorGuard],
    data: { mapCanvas: true },
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  },
  {
    path: "timeline",
    loadComponent: () =>
      import("./features/timeline/timeline.component").then(
        (m) => m.TimelineComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "hierarchies",
    loadComponent: () =>
      import("./features/hierarchies/hierarchies.component").then(
        (m) => m.HierarchiesComponent
      ),
    canActivate: [projectGuard],
  },
  {
    path: "houses",
    loadComponent: () => import("./features/house-list/house-list.component").then(m => m.HouseListComponent),
    canActivate: [projectGuard],
  },
  {
    path: "house",
    loadComponent: () => import("./features/house-detail/house-detail.component").then(m => m.HouseDetailComponent),
    canActivate: [projectGuard],
    canDeactivate: [houseEditorGuard],
  },
  {
    path: "house/:id",
    loadComponent: () => import("./features/house-detail/house-detail.component").then(m => m.HouseDetailComponent),
    canActivate: [projectGuard],
    canDeactivate: [houseEditorGuard],
  },
  {
    path: "knowledge",
    loadComponent: () => import("./features/knowledge-list/knowledge-list.component").then(m => m.KnowledgeListComponent),
    canActivate: [projectGuard],
  },
  {
    path: "knowledge/note",
    loadComponent: () => import("./features/knowledge-detail/knowledge-detail.component").then(m => m.KnowledgeDetailComponent),
    canActivate: [projectGuard],
    canDeactivate: [knowledgeEditorGuard],
    runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  },
  {
    path: "project-health/pinboard/:pinboardId",
    loadComponent: () => import("./features/project-health/project-health.component").then(m => m.ProjectHealthComponent),
    canActivate: [projectGuard],
  },
  {
    path: "project-health",
    loadComponent: () => import("./features/project-health/project-health.component").then(m => m.ProjectHealthComponent),
    canActivate: [projectGuard],
  },
  { path: "**", redirectTo: "/project-selector" },
];
