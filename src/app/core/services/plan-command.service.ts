import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { ParsedBookPlan, PlanHeading } from '../interfaces/book-plan.interface';
import { Book } from '../interfaces/project.interface';
import { Command, CommandPaletteService, CommandSource } from '../../shared/command-palette/command-palette.service';
import { getBookDisplayName, getBookLabel } from '../utils/book-display.utils';
import { PLAN_MARKER_LABELS, PlanSearchItem, foldForSearch, searchPlan } from '../utils/plan-search.utils';
import { BookEditDialogService } from './book-edit-dialog.service';
import { CharacterService } from './character.service';
import { LoggingService } from './logging.service';
import { NavigationScopeService } from './navigation-scope.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

/** Plan lines shown among the other results of a search in plain words. */
const MIXED_LIMIT = 40;
const LIMIT = 300;
/** Text kept before the first match, so a hit deep in a long line stays visible. */
const LEAD = 60;

/**
 * Book plans in the global Search: chapters by code or title, any text, `@name`
 * and `!todo` in every plan, the open book's first. Ctrl+J on the plan page limits
 * the same box to that plan. Also publishes "Edit book…" for the open book.
 */
@Injectable({ providedIn: 'root' })
export class PlanCommandService {
  private readonly palette = inject(CommandPaletteService);
  private readonly timeline = inject(TimelineService);
  private readonly projects = inject(ProjectService);
  private readonly characters = inject(CharacterService);
  private readonly scope = inject(NavigationScopeService);
  private readonly bookEditDialog = inject(BookEditDialogService);
  private readonly router = inject(Router);
  private readonly logger = inject(LoggingService);

  private plans: ReadonlyMap<string, ParsedBookPlan> = new Map();
  private active = false;
  private removeSource?: () => void;

  constructor() {
    this.timeline.plans$.pipe(takeUntilDestroyed()).subscribe((plans) => (this.plans = plans));
    this.scope.scope$.pipe(takeUntilDestroyed()).subscribe(() => this.publish());
  }

  activate(): void {
    this.active = true;
    this.removeSource ??= this.palette.addSource({ search: (query) => this.search(query) });
    this.publish();
    // Let TimelineService see this project before it reads the plans.
    void Promise.resolve()
      .then(() => this.timeline.ensureLoaded())
      .catch((error) => this.logger.error('Failed to load book plans for search', error));
  }

  deactivate(): void {
    this.active = false;
    this.removeSource?.();
    this.removeSource = undefined;
    this.publish();
  }

  /** Opens Search for one plan only; an empty query lists its chapters. */
  openPlanSearch(bookId: string): void {
    const book = this.projects.getBooks().find((candidate) => candidate.id === bookId);
    if (!book) return;
    const source: CommandSource = {
      placeholder: `Search the plan of ${getBookLabel(book)}…`,
      hints: [
        { query: '@', label: 'character' },
        { query: '!todo', label: 'TODOs' },
        { query: '!oculto', label: 'hidden info' },
        { query: '!relectura', label: 'rereading' },
        { query: '!ojo', label: 'continuity' },
        { query: '!lugar', label: 'places' },
      ],
      search: (query) => this.searchBook(book, dropBareSigns(query)).slice(0, LIMIT),
    };
    this.palette.openSource(source);
  }

  private search(query: string): Command[] {
    const text = dropBareSigns(query);
    // One letter matches nearly every line.
    if (text.length < 2) return [];
    const limit = /(^|\s)[!@]|^\d+(\s|$)/.test(text) ? LIMIT : MIXED_LIMIT;
    const books = this.projects.getBooks();
    const open = this.scope.book?.id;
    const ordered = [...books.filter((book) => book.id === open), ...books.filter((book) => book.id !== open)];
    const results: Command[] = [];
    for (const book of ordered) {
      if (results.length >= limit) break;
      results.push(...this.searchBook(book, text));
    }
    return results.slice(0, limit);
  }

  private searchBook(book: Book, query: string): Command[] {
    const plan = this.plans.get(book.id);
    if (!plan) return [];
    const section = `Plan of ${getBookLabel(book)}`;
    const groups = searchPlan(plan, query, this.characters.getReferenceCharactersSnapshot());
    const found = groups.flatMap((group) => {
      const chapter = [group.code, group.title].filter(Boolean).join(' ');
      return group.items.map((item) => this.toCommand(book, section, chapter, item));
    });
    const lines = new Set(groups.flatMap((group) => group.items.map((item) => item.line)));
    const byPov = plan.chapters.filter((chapter) => !lines.has(chapter.line) && this.povMatches(chapter, query));
    return [
      ...byPov.map((chapter) => this.toCommand(book, section, `PoV ${this.povNames(chapter).join(', ')}`, {
        kind: 'heading', line: chapter.line, text: chapter.heading, markers: [], highlights: [],
      })),
      ...found,
    ];
  }

  private toCommand(book: Book, section: string, chapter: string, item: PlanSearchItem): Command {
    const { text, highlights } = excerpt(item);
    return {
      id: `plan-${book.id}-${item.line}`,
      label: text,
      highlights,
      badges: item.markers.map((marker) => PLAN_MARKER_LABELS[marker]),
      icon: item.kind === 'heading' ? 'book-open' : 'file-text',
      // A chapter's own heading needs no second line naming the chapter.
      metadata: item.kind === 'heading' && !chapter.startsWith('PoV ') ? undefined : chapter,
      multiline: true,
      section,
      action: () => {
        void this.router.navigate(['/book', book.id], { queryParams: { line: item.line } });
      },
    };
  }

  private povNames(chapter: PlanHeading): string[] {
    return chapter.pov.map((pov) => this.characters.getCharacterById(pov.characterId)?.name ?? pov.name);
  }

  /** Every word of the query starts a word of the chapter's PoV names. */
  private povMatches(chapter: PlanHeading, query: string): boolean {
    if (!chapter.pov.length) return false;
    const words = foldForSearch(query).trim().split(/\s+/).map((word) => word.replace(/^@/, '')).filter(Boolean);
    const names = this.povNames(chapter).flatMap((name) => foldForSearch(name).split(/\s+/));
    return words.length > 0 && words.every((word) => names.some((name) => name.startsWith(word)));
  }

  private publish(): void {
    const book = this.active ? this.scope.book : null;
    this.palette.replaceGroup('Plan', book ? [{
      id: 'edit-open-book',
      label: `Edit book: ${getBookDisplayName(book)}`,
      icon: 'edit',
      group: 'Plan',
      mutatesProject: true,
      keywords: ['edit book', 'cover', 'status', 'plan file'],
      action: () => this.bookEditDialog.open(book.id),
    }] : []);
  }
}

/** An `@` or `!` with nothing after it yet searches for nothing. */
function dropBareSigns(query: string): string {
  return query.trim().split(/\s+/).filter((word) => word !== '@' && word !== '!').join(' ');
}

function excerpt(item: PlanSearchItem): Pick<PlanSearchItem, 'text' | 'highlights'> {
  const first = item.highlights[0]?.[0] ?? 0;
  if (first <= LEAD * 2) return item;
  const space = item.text.indexOf(' ', first - LEAD);
  const start = space > 0 && space < first ? space + 1 : first - LEAD;
  return {
    text: '…' + item.text.slice(start),
    highlights: item.highlights.map(([from, to]) => [from - start + 1, to - start + 1]),
  };
}
