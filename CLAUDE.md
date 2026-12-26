# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Ensemble is an Electron + Angular 21 desktop application for character management in worldbuilding and writing projects. All data is stored as **plain text files** (markdown for characters, JSON for project metadata) in user-defined work folders, enabling external editing and version control.

## Architecture

### Three-Layer Architecture

1. **UI Layer**: Angular 21 standalone components (lazy-loaded via routes)
2. **Application Layer**: Angular services managing business logic and state
3. **Data Layer**: Electron IPC bridge to Node.js file system operations

### Key Architectural Patterns

- **File-based storage**: All character data lives in work folders as `.md` files with YAML frontmatter
- **IPC communication**: Angular calls `ElectronService` → IPC handlers in `main.js` → Node.js fs operations
- **Reactive state**: Services use RxJS `BehaviorSubject` for state management
- **Standalone components**: Using Angular 21's modern standalone API (no NgModules)
- **Lazy loading**: All feature components loaded via dynamic imports in routes

### Core Services

Located in `src/app/core/services/`:

- **ElectronService**: IPC bridge to Electron main process for all file system operations (including directory operations)
- **ProjectService**: Manages work folder selection and `ensemble.json` (categories, tags, settings, `lastSession`, pinboards). `loadProject()` first asks the main process for the folder to open (`resolveProjectFolder`, `lib/demo-project.js`): the committed demo (`.ensemble-demo` marker) inside a git checkout opens as a writable copy under `<userData>/demo-projects/`
- **ProjectIconService**: Sidebar project icon (`ensemble.json` → `projectIcon`, a project-relative image path). Images picked from outside the project are copied to `<imagesFolder>/project-icon.<ext>`
- **CurrentBookService**: The open book, or the last one opened in this project (localStorage), and its chapter progress (plan chapters vs `<code>-*` files in `manuscriptDir`, re-read when the plan changes on disk and when the window regains focus). The classic sidebar shows it as a card just above the Story section; the shelf uses `readProgress()` for the open book
- **PlanCommandService**: Puts every book's plan in the global Search (`CommandPaletteService.addSource()`: words, chapter codes, `@name`, `!todo`; the open book first). `openPlanSearch()` (Ctrl+J on the plan) opens the palette for one plan only. Also publishes "Edit book" for the open book
- **CharacterService**: CRUD operations for convention-based character folders under `characters/`
- **LocationService**: CRUD operations for location files (`_*.md`), recursive scan under `locations/`, flat-file format
- **PortraitCacheService**: Small (max 640 px) copies of portraits, place pictures and crests as `blob:` URLs, keyed by file path and shared by every book and page. Edit pages load the original through `getImageAsDataUrl`. The main process keeps the copies between sessions in `<userData>/portrait-cache/` (`lib/portrait-cache.js`: named by path, size and file times, at most 200 MB, least recently used deleted first). Refresh and in-app picture changes read the file again; reloads the user did not ask for pass `keepPictures`
- **CharacterDuplicateService**: Duplicate action (character page, grid/list views, palette): picks a unique `<Name> (copy N)` across characters, Lore, drafts, locations and Houses, calls `CharacterService.duplicateCharacter()` (new folder, renamed book pages, portraits copied into `<folder>/img/`, never touches other files), opens the copy
- **CastService**: CRUD operations for cast folders under the casts folder
- **PinboardService**: Manages pinboard data (nodes/edges) across multiple pinboards stored in `ensemble.json`
- **PromptService**: Prompt repository: every `*.md` under the prompts folder (`settings.promptsFolder`, default `prompts`). Files are addressed by path relative to that folder; links to characters/locations live in the prompt file (`promptsForCharacter()` derives the reverse). Format parsed/serialized by `prompt-file.utils.ts`. Also moves legacy character-frontmatter `prompts:` into `prompts/characters/<name>.md` on load. Character/location deletes unlink prompts (`removeLinks`, Undo via `restoreLinks`) after `rememberDeletedName()` stores the name for links that may survive (`ensemble.json` → `deletedRecordNames`)
- **WorldMapService**: World map (`world-map.md` at the project root): location pins (x/y, by location id) and roads. Writes every edit straight away, keeps a session undo/redo stack, reloads on external edits, and opens read-only when the project or file is not writable (`isWritable` IPC) or the file cannot be parsed. Format in `world-map.utils.ts` and `docs/data-format.md`
- **Drawn maps** (`*.inkmap.json` map backgrounds): one world that Ensemble draws on a canvas at every zoom. `ink-map.utils.ts` parses the file and finds drawn places by location name (`InkMap`); `InkMapRenderer` in `src/app/shared/ink-map/` decides how everything looks; `WorldMapComponent` keeps the pins, areas and roads in its SVG above the canvas (`pinLooks`, `inkScene`). Positions on drawn maps keep four decimals. Format in `docs/data-format.md`
- **HierarchyService** saves named hierarchies atomically to `hierarchies.md` at the project root. It keeps session undo/redo, remembers selection locally per project, and reloads external edits. Editing requires a writable project and a parseable file. `HierarchyCommandService` publishes the page and named hierarchies to the Command Palette.
- **KnowledgeService**: Plain-Markdown worldbuilding notes under `settings.knowledgeFolder` (default `worldbuilding/`), preserving existing frontmatter and line endings byte-for-byte, watching external edits, and staging deletes via `UndoDeleteService`; `KnowledgeCommandService` publishes Knowledge actions and notes to the Command Palette.
- **PlotBoardService**: Discovers and manages plot-board Markdown files anywhere under the project (`*.pinboard.md`, plus legacy `*.plotboard.md`), except in hidden folders such as `.git`
- **BookPlanService**: Loads, autosaves (1s idle) and watches a book's plan file (`Book.plan.path`); external edits reload when there are no unsaved changes, otherwise they surface as a conflict
- **BookEditActionsService**: Create/update/delete books from the Edit Book modal; shared by the Books page (`/library`) and `BookEditDialogComponent`, which `BookEditDialogService.open(bookId)` shows over any page (the "Edit book" button on the open book's card in the shelf; the book page's header in classic)
- **MetadataService**: Validates characters against project metadata (categories/tags)
- **FileWatcherService**: Monitors work folder for external file changes (using chokidar)
- **WikiLinkTargetsService**: `[[wikilink]]` resolver and completion entries (characters, locations, Houses) for the Markdown description editors; `recordName$()` feeds the `excerpt` / `wikiText` preview pipes so `[[C#]]` shows the `C#` record it opens
- **SkinService**: Applies the UI skin (`settings.skin`, per project) by setting `html[data-skin]`. Skins change shape/type/motion independently of the color theme; registry in `src/app/core/skins/`, styles in `src/styles/skins/_<id>.scss` scoped to `html[data-skin='<id>']`
- **PendingEditsService**: Debounced autosaves that must survive leaving. Pages `register()` a flusher while open and `track()` the save they start on destroy; `AppComponent` (quit/reload/close) and `ProjectService` (project switch) call `flushAll()` first. Used by Settings (Project Name and the settings form)
- **TimelineService**: Data for the Timeline page and the book page's story time: loads and watches the chronicle file (`settings.chronicleFile`, default `chronicle.md`) and every book's plan (the open plan comes live from `BookPlanService`), exposes the project calendar (`settings.calendar`) and a combined `context$`. Chronicle edits rewrite only the touched entry and refuse when the file changed on disk; `setChapterWhen()` writes a chapter's `When:` line
- **TimelineViewService**: Per project (localStorage): whether Lifelines was the last timeline seen, so the Timeline tab reopens it, and its range, pin, color and grouping
- **SagaZoomService**: Holds the shelf’s whole-saga view state and records which Escape presses belong to open controls.
- **ScopeFilterStateService** / **FilterDockService** (`src/app/shared/scope-filter/`): The one filter's state, and whether it is pinned as a panel at the right (`filterPinned` in localStorage; `canDockFilter()` lists the pages). `FilterPanelComponent` is the filter itself, shown by the top bar's popover or by the dock; the record panel slides over the dock and leaves a shaded strip
- **PageTopService** (`src/app/shared/page-header/page-top.directive.ts`): Height of the open page's toolbar (`appPageTop`, on the page header and the map toolbar). The side panels start below it, so the toolbar keeps the full width and none of its controls move when one opens; `app.component.scss` pads the rest of the page
- **UndoDeleteService**: 15 s Undo toast after staging a delete; restores files via `restoreFromTrash` and reapplies snapshots. Subscribes once to sticky `trash-commit-failed` errors.

### OS trash (deletes)

- Deleting a character, draft, Lore figure, location, House, or cast **stages** into `<project>/.ensemble-trash/<entryId>/` (with `manifest.json`), shows an Undo toast for 15 s, then moves the item to the system Trash via `shell.trashItem`.
- Any future backup, snapshot, or export **must exclude** `.ensemble-trash/`.
- `deleteDirectoryRecursive` is for **rollbacks only** (e.g. half-created character folders in `createCharacter` / `createCharacterDraft`). User-facing deletes must not call it on those paths.

### List motion

`appListMotion` (`src/app/shared/list-motion/`) animates cards that enter, leave or move when the list or its order changes. Put it on the element that holds the cards and give each card `data-list-motion-key`. A change that makes the page wider or narrower cancels the motion unless `ListMotionRender.reflow()` is called before it renders, as the record panel does when it opens or closes.

### Core Utilities

Located in `src/app/core/utils/`:

- **slug.utils.ts**: Slug generation for folder names, filename-to-field-name conversion, plot-board duplicate stem utilities
- **markdown.utils.ts**: Markdown parsing and frontmatter handling
- **character-alias.utils.ts**: Normalize and search character alternative names (a.k.a.'s)
- **book-plan.utils.ts** / **plan-search.utils.ts**: Book plan parser (outline, PoV and `When:` lines, markers, focus targets) and plan search (`2180`, `@name`, `!todo`…)
- **world-date.utils.ts**: In-world calendar: parse/format `322`, `322-03-09`, `c. 1`, spans with `→`; day numbers and decimal years
- **chronicle-file.utils.ts** / **timeline.utils.ts**: Chronicle file parser and line-preserving edits; Chronicle items (authored + derived births, deaths, reigns, book spans), story-time chapters, continuity checks and lifelines
- **character-life.utils.ts**: Normalize/serialize character `born`, `died`, `residence` (YAML may read dates as numbers or Dates)
- **hierarchy.utils.ts** parses and serializes the hierarchy collection and handles membership, tier layout, links, and progenitor color inheritance.

### Data Flow

1. User action in component
2. Component calls service method
3. Service calls `ElectronService` method
4. `ElectronService` invokes IPC handler via `ipcRenderer.invoke()`
5. `main.js` IPC handler executes Node.js fs operation
6. Result returns through IPC
7. Service updates BehaviorSubject
8. Components react to observable changes

## Development Commands

### Running the Application

```bash
# Full desktop app in dev mode (Angular dev server + Electron window)
npm start

# Same as npm start (explicit name)
npm run electron-dev

# Angular dev server only (default http://localhost:4200), no Electron window
npm run serve

# Alternate port when 4200 is taken (ng serve, wait-on, and Electron share ENSEMBLE_DEV_PORT)
ENSEMBLE_DEV_PORT=4301 npm start

# Build and run in production mode
npm run electron-prod
```

`ENSEMBLE_DEV_PORT` defaults to `4200`. For a second Electron instance, also pass a separate `--user-data-dir` after `--` (e.g. `npm start -- --user-data-dir=/tmp/x`) or set `XDG_CONFIG_HOME` on Linux; there is no Ensemble-specific user-data env var. `"start"` is `node scripts/electron-dev.js` so npm forwards those flags.

When testing your code, do not try to bring up the app. Do only the build to check for compilation errors. App may be already running and may error out on port conflicts.

### Building for Distribution

```bash
# Build for current platform
npm run build-electron

# Platform-specific builds
npm run build-electron-linux        # AppImage + .deb
npm run build-electron-linux-appimage  # AppImage only
npm run build-electron-linux-deb    # .deb only
npm run build-electron-win          # Windows (requires proper icons)

# Build Linux and Windows
npm run dist
```

There is no macOS build target. Windows builds need proper icons. See `docs/releasing.md` for how releases are cut.

### Testing

```bash
# Main-process Node tests (lib/*.test.js)
npm run test:main

# Runs test:main first, then Angular/Karma tests
npm test

# Verify project setup
npm run verify
```

## Work Folder Structure

Each project has this structure:

```
project-folder/
├── ensemble.json           # Project metadata: categories, tags, settings (incl. calendar), lastSession, pinboards
├── chronicle.md            # Timeline chronicle: `#` eras, `## <date> · <title>` entries (path configurable)
├── .ensemble-trash/        # Staged deletes before OS trash (exclude from backups/exports)
├── comfyui-workflows/      # ComfyUI API-format workflow JSON (optional; image generation; path configurable)
├── world-map.md            # World map: location pins and roads (created on first pin)
├── hierarchies.md          # Named hierarchies with tiers, nodes, and links (created on first save)
├── locations/              # Location files (recursively scanned)
│   └── _<slug>.md          # Location file (e.g., "_grey-harbor.md")
├── prompts/                # Prompt files in any subfolders (configurable; see docs/data-format.md)
│   └── _images/            # Images attached from outside the project
├── houses/                 # House folders (one folder per House; path configurable)
│   └── <house-slug>/
│       └── <house-slug>.md # House frontmatter + Markdown history
├── worldbuilding/          # Knowledge notes (path configurable)
├── characters/             # Configurable character root
│   ├── <character-slug>/
│   │   ├── <character-slug>.md
│   │   ├── <character-slug>.<book-code>.md
│   │   └── <selected thumbnail images>
│   ├── @drafts/<draft-slug>/<draft-slug>.md
│   └── casts/              # Cast folders (one folder per cast)
└── **/*.pinboard.md   # Plot boards (any subfolder; also matches legacy *.plotboard.md)
```

Plot boards are Markdown files matching `*.pinboard.md` (or legacy `*.plotboard.md`) anywhere under the project, except in hidden folders. The app discovers them at startup and via Refresh; which file is open is stored in `ensemble.json` under `lastSession.lastPlotboardPath` (relative path) and in the URL under `/plot-board/...`. New boards created in-app are written at the project root as `<slug>.pinboard.md`. Duplicate (sidebar) copies the file beside the original with an auto-generated stem: increment a trailing `-123` or digit suffix, otherwise append `-2`.

### Character File Format

Each active character has a direct child folder under `characters/`. Its main file
must match the folder name (`mara-vell/mara-vell.md`). Draft folders live
under `characters/@drafts/`. Book pages use the book code as a dotted suffix, such
as `mara-vell/mara-vell.lc1.md`. Managed folder names, main filenames, and
book-code suffixes are always ASCII-only. Other files are ignored.

```markdown
---
id: m0k3r5abc123
name: Dessir Galsea
aliases:
  - Dess
  - The Grey Witch
category: main-character
tags:
  - magic-user
  - pogo
books:
  - n23
  - n26
thumbnails:
  default: "[[img/default/dessir.jpg]]"
  realistic: "[[img/realistic/dessir.jpg]]"
created: "2024-01-15T10:30:00Z"
modified: "2024-01-20T14:45:00Z"
---

(single markdown body, no required section headers)
```

Optional timeline fields: `born`, `died` (world dates such as `312`, `c. 1`) and `residence` (`[{ from, place: <location id>, note? }]`).

Character ID is a stable value stored in frontmatter (`id`). The file path under `characters/` is location only and can change on rename. Existing files without `id` are assigned one on first load, and leftover path-based refs (casts, pinboards, book PoVs, plot threads) are remapped.

**Character drafts**: A character folder below `@drafts` is shown only in the Character Drawer. Draft user fields (including `name` and `category`) may be empty, and book assignments do not promote a draft. `CharacterService` exposes drafts separately from active characters so casts, pinboards, plot boards, PoV pickers, and ordinary character counts do not include them. Promotion is explicit, preserves the stable ID and all content, requires the normal character fields (`name` and `category`), and moves the whole folder out of `@drafts`.

**Character styles**: Project settings define `characterStyles` (seeded with a single `Default` style) and `defaultCharacterStyle`. When more than one style exists, the character list shows a Character Style dropdown. With only one style, the list selector is hidden and character detail offers a subtle link to Settings to add another. Missing style portraits show a placeholder. Pinboard/casts use `defaultCharacterStyle`.

### Book Plan File Format

A book's plan is any Markdown file in the project, set per book in the Edit Book modal (`books[].plan.path`, plus optional `plan.manuscriptDir`). The book page shows it as an outline with a focus editor:

```markdown
# Fase 1: El Prodigio            ← section (phase); intro text below it
## 2010 - Llegando (T)           ← chapter: `<code> - <title>`; a trailing `(…)` is hidden in the outline
PoV: m0k3r5abc123 Terom Bardez   ← optional, one or more, directly below the chapter heading
When: 2010-03-09 → 2010-03-12    ← optional story-time date (project calendar), next to PoV lines
- Lugar: …
### 1. Escena                    ← scene
```

Lines are tagged with markers `TODO`, `OJO`, `RE-LECTURA`, `Información oculta` (nested items inherit it), `Lugar:` and `Objetivo principal:`. A chapter counts as drafted when `manuscriptDir` contains a file named `<code>-*`.

### Location File Format

Location files match the pattern `_*.md` under `locations/` (recursively scanned; create writes to the folder root):

```markdown
---
id: m0k3r5abc123
name: Grey Harbor
books:
  - n23
thumbnail: "[[img/locations/grey-harbor.jpg]]"
created: "2024-01-15T10:30:00Z"
modified: "2024-01-20T14:45:00Z"
---

(single markdown body)
```

Location ID is stable in frontmatter. Locations use project books and a single `thumbnail` (not character styles). They do not use categories or tags.

### Removed Features

- In-app Trash browser (`_deleted/` folder, restore, empty trash) — including the cast trash folder (user deletes now stage to `.ensemble-trash/` then the OS trash)
- Images library (multiple images per character)
- Additional fields (extra `.md` files in character folders)
- `mangamaster` field
- Relationship visualization (`graph-view` component, `RelationshipService`, and `relationships.json`)
- Legacy `graphView`/`GraphViewState` settings alias (pinboard view state now lives in `pinboards[].viewState` and `settings.pinboardView`)

## Key Implementation Details

### Markdown Processing

- Uses `unified/remark` ecosystem for parsing/generating markdown with YAML frontmatter
- See `src/app/core/utils/markdown.utils.ts` for frontmatter extraction/injection
- Character service handles conversion between markdown files and `Character` interface
- Character, location, and House descriptions are edited with `MarkdownEditorComponent` (`src/app/shared/markdown-editor/`): CodeMirror 6 with Obsidian-style live preview (syntax hidden except on the cursor line), `[[` completion for characters/aliases/locations/Houses, Ctrl/Cmd+click to open links, and Ctrl+B/I/K formatting. It is a form control (`formControlName`/`ngModel`); Ctrl+Enter is left to the page (save). Pages get the link resolver and suggestions from `WikiLinkTargetsService.targets$(primary)` (characters, locations and Houses; `primary` decides which "New …" page a missing link opens), built by `buildWikiLinkTargets()` / `resolveWikiLinkTarget()` in `wiki-links.utils.ts`

### Pinboard Visualization

- Uses **vis.js Network** library for interactive pinboard graphs (nodes/edges)
- `PinboardViewComponent` (`src/app/features/pinboard-view/`) manages vis.js integration
- Pinboard data (nodes, edges, view state) is stored in `ensemble.json` under `pinboards[]`
- Supports multiple pinboards, drag-and-drop, edge editing, colors, labels

### IPC Security Model

- **No `contextIsolation`**: Uses legacy Electron security model (for development speed). Any HTML injection in the renderer is code execution, so never bypass Angular's sanitizer (`bypassSecurityTrust*`) and never put unescaped project text into `innerHTML`
- The window is locked to the app (`lib/window.js`): navigation to other documents is blocked and `window.open` / `target="_blank"` links open in the system browser (http, https, mailto only)
- `openFileInEditor` only hands document types to the OS (`EDITABLE_EXTENSIONS` in `lib/fs-handlers.js`); project files choose those paths, and the OS runs programs it "opens"
- File IPC is limited to the work folder plus dialog-picked paths (`lib/path-guard.js`). It catches bad paths, not a hostile renderer
- All file operations go through Electron main process
- `main.js` contains all IPC handlers (`ipcMain.handle()`)
- Angular accesses via `window.require('electron').ipcRenderer`

### Routing

All routes defined in `src/app/app.routes.ts`:

The default sidebar shelf and the scope tabs use `NavigationScopeService` (URL-derived): `/book/:id` selects a book and `?book=<id>` narrows People, Places and Houses. The classic sidebar remains available in Settings → Appearance. In the shelf, controls in the sidebar, top bar and page toolbars must not move when the user clicks something: fixed controls come first, changing text (the sentence) last, and pages show no title because the tab names them. Other pages retain the previous scope.

- `/project-selector` - Work folder selection (default route)
- `/characters` - Character list with search/filter
- `/character/:id` - Edit existing character
- `/character` - Create new character
- `/character-draft/:id` - Edit existing character draft
- `/character-draft` - Create new character draft
- `/pinboard` - Pinboard visualization (vis.js)
- `/settings` - Settings (General, Appearance, Timeline, Backup, Categories, Tags, Character Styles, AI, Image Generation)
- `/metadata` - Manage categories/tags
- `/ai-settings` - AI provider configuration
- `/library` - Books page (series, sagas and books; clicking a book opens `/book/:id`)
- `/book/:id` - Book page: the book's plan (outline + focused Markdown editor, `?line=` jumps); `?view=timeline` shows its chapters in story time (`StoryTimeComponent`) with continuity checks
- `/timeline` - Timeline: Chronicle (default) and Lifelines (`?view=lifelines`; add `&book=<id>` for one book's characters). In the shelf, `BookTimelineTabsComponent` switches a book between its chapters and its Lifelines
- `/hierarchies` - Tiered charts for Characters and Lore figures (`?id=` opens a named hierarchy)
- `/concepts` - Concepts (titled notes in `concepts.md`)
- `/names` - Name lists
- `/backstage` - Backstage (concept/name generation)
- `/plot-board` - Plot boards (with optional path param)
- `/prompts` - Prompts library (folder tree, editor, `?path=` opens a file). The per-character overview is the Characters page's Prompts view (`/characters?view=prompts`), which also has a Prompts with/without filter
- `/casts` - Cast list
- `/cast/:id` - Cast detail (with a `pinboard` sub-route)
- `/locations` - Location list with search/filter
- `/location/:id` - Edit existing location
- `/location` - Create new location
- `/world-map` - World map (location pins and roads on a canvas)
- `/houses` - House list
- `/house/:id` - Edit existing House
- `/house` - Create new House
- `/knowledge` - Knowledge notes list (grouped by folder type or A–Z, `?book=` scoped)
- `/knowledge/note` - Edit a Knowledge note (`?path=<id>`)

## File Organization

```
src/app/
├── core/
│   ├── interfaces/     # TypeScript interfaces (Character, Project, Relationship)
│   ├── services/       # Core services (see "Core Services" above)
│   └── utils/          # Utilities (markdown parsing, validation)
├── features/           # Feature components (lazy-loaded)
│   ├── character-list/
│   ├── character-detail/
│   ├── pinboard-view/
│   ├── metadata-management/
│   └── project-selector/
└── app.routes.ts       # Route configuration

main.js                 # Electron main process (IPC handlers, window management)
```

> **Note**: This is an abbreviated view. The `features/` directory also contains `ai-settings`, `backstage`, `cast-list`, `cast-detail`, `library-management`, and `plot-board`.

## Technical Notes

### Angular 21 Modern Features

- All components are **standalone** (no NgModules)
- Uses traditional structural directives: `*ngIf`, `*ngFor` (for compatibility)
- Lazy loading via dynamic imports in routes
- Reactive forms for character editing

### Electron Integration

- Development: `lib/window.js` loads `http://localhost:${ENSEMBLE_DEV_PORT||4200}` (see `lib/dev-server.js`)
- Production: Loads from `dist/index.html`
- `nodeIntegration: true` and `contextIsolation: false` for direct Node.js access

### File System Operations

All fs operations are **atomic** where possible:
- Use `write-file-atomic` IPC handler for safe writes (temp file → rename)
- `FileWatcherService` debounces rapid changes
- Services handle race conditions when loading/saving

## Common Tasks

### Adding a New Character Field

1. Update `Character` and `CharacterFrontmatter` in `src/app/core/interfaces/character.interface.ts`
2. Update frontmatter parsing in `CharacterService.loadCharacterFromFile()`
3. Update frontmatter in `CharacterService.saveCharacterToFile()`
4. Update form in `CharacterDetailComponent`

### Adding a New IPC Handler

1. Add the channel to `ipc-channels.json` (project root — shared by `main.js` and the Angular bundle) **and** to the `IpcChannels` interface in `src/app/core/ipc/ipc-channels.ts`.
2. Add handler in `main.js`: `ipcMain.handle(IPC.handlerName, async (event, ...args) => {...})`. Return `ok()` / `ok({ ...fields })` on success and `err(error.message)` on failure (never reject). If the handler cannot settle on the standard `{success, error?}` shape (e.g. `ai-request` overrides it to return `{success:false, error}` only on failure so legacy success payloads stay unchanged), document that exception in the handler comment.
3. Add method in `ElectronService`: `async methodName(...args) { return await this.ipcRenderer.invoke(IpcChannels.handlerName, ...args); }` (with an `isElectron()` guard returning a sensible default for non-Electron environments).
4. Call from any service/component via `this.electronService.methodName()` — never touch `ElectronService.ipcRenderer` (it is private by design).

### Working with External File Changes

- `FileWatcherService` automatically monitors work folder
- Services reload data when files change externally
- Use `forceReloadCharacters()` in `CharacterService` to manually refresh

## Project Context

Requirements and open work are tracked on the project board and in GitHub Issues. In-repo references:

- `docs/user-guide.md` - Concepts and how to use Ensemble
- `docs/data-format.md` - On-disk file format for Houses, Lore and Locations
- `docs/development.md` - Dev server port, a second instance, production builds
- `docs/releasing.md` - How releases are cut
