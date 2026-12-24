import { Injectable } from '@angular/core';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { BehaviorSubject, Subscription } from 'rxjs';

export interface Command {
  id: string;
  label: string;
  /** Symbol id from assets/ui-icons.svg. */
  icon?: string;
  action: () => void;
  /** Hide project editing actions when browsing a read-only project. */
  mutatesProject?: boolean;
  keywords?: string[];
  /** Alternative names; shown as "a.k.a." when a search hits them instead of the label. */
  aliases?: string[];
  thumbnail?: string;
  metadata?: string;
  group?: string;
  /** Heading shown above the first of a run of results with the same section. */
  section?: string;
  /** [from, to) ranges of `label` to mark. */
  highlights?: Array<[number, number]>;
  badges?: string[];
  /** Let a long label wrap instead of cutting it to one line. */
  multiline?: boolean;
}

/** Results worked out from what is typed, instead of a fixed list of commands. */
export interface CommandSource {
  search(query: string): Command[];
  /** Used when the palette is opened for this source alone. */
  placeholder?: string;
  /** Queries offered as buttons when the palette is opened for this source alone. */
  hints?: Array<{ query: string; label: string }>;
}

/** Display order for command groups. Unknown groups sort after these, before ungrouped. */
const GROUP_ORDER = [
  'create',
  'Concepts',
  'Names',
  'characters',
  'Plan',
  'view',
  'Appearance',
  'Help',
] as const;

@Injectable({
  providedIn: 'root'
})
export class CommandPaletteService {
  private isOpenSubject = new BehaviorSubject<boolean>(false);
  public isOpen$ = this.isOpenSubject.asObservable();

  /** What the palette UI currently shows (durable list, or a temporary pick/prompt list). */
  private commandsSubject = new BehaviorSubject<Command[]>([]);
  public commands$ = this.commandsSubject.asObservable();

  private placeholderSubject = new BehaviorSubject<string>('Type a command or search...');
  public placeholder$ = this.placeholderSubject.asObservable();

  private enterLabelSubject = new BehaviorSubject<string>('Execute');
  public enterLabel$ = this.enterLabelSubject.asObservable();

  private promptModeSubject = new BehaviorSubject<boolean>(false);
  public promptMode$ = this.promptModeSubject.asObservable();

  /** Source of truth for registered commands — never overwritten by pick/prompt UI. */
  private durableCommands: Command[] = [];
  private transientActive = false;

  private readonly sources: CommandSource[] = [];
  /** The only source searched while the palette is open for it; null for the usual palette. */
  private soloSource: CommandSource | null = null;

  private pickResolver: ((command: Command | null) => void) | null = null;
  private promptResolver: ((value: string | null) => void) | null = null;
  private modeCloseSub: Subscription | null = null;

  constructor(private readonly protection: ProjectWriteProtectionService) { }

  open(): void {
    this.soloSource = null;
    // Normal open must always show the durable registry, never a leftover pick/prompt list.
    if (!this.transientActive) {
      this.publishDurable();
      this.resetChrome();
    }
    this.isOpenSubject.next(true);
  }

  /** Opens the palette for one source alone, without the commands. */
  openSource(source: CommandSource): void {
    if (this.transientActive) return;
    this.soloSource = source;
    this.placeholderSubject.next(source.placeholder ?? 'Search...');
    this.enterLabelSubject.next('Open');
    this.promptModeSubject.next(false);
    this.isOpenSubject.next(true);
  }

  /** Adds results to every search of the usual palette. Returns a function that removes them. */
  addSource(source: CommandSource): () => void {
    this.sources.push(source);
    return () => {
      const index = this.sources.indexOf(source);
      if (index !== -1) this.sources.splice(index, 1);
    };
  }

  get solo(): CommandSource | null {
    return this.soloSource;
  }

  get isOpen(): boolean {
    return this.isOpenSubject.value;
  }

  /** Live results for the usual palette; none in pick and prompt mode or before typing. */
  searchSources(query: string): Command[] {
    return this.transientActive || !query.trim() ? [] : this.sources.flatMap((source) => source.search(query));
  }

  close(): void {
    this.isOpenSubject.next(false);
    if (this.soloSource) {
      this.soloSource = null;
      this.resetChrome();
    }
  }

  toggle(): void {
    if (this.isOpenSubject.value) {
      this.close();
    } else {
      this.open();
    }
  }

  /**
   * Replace all commands in a group, preserving every other group and this group's slot.
   * Safe to call while prompt/pick is open — updates the durable list only.
   */
  replaceGroup(group: string, commands: Command[]): void {
    const firstIdx = this.durableCommands.findIndex((cmd) => cmd.group === group);
    const others = this.durableCommands.filter((cmd) => cmd.group !== group);

    if (commands.length === 0) {
      this.durableCommands = others;
    } else if (firstIdx === -1) {
      this.durableCommands = [...others, ...commands];
    } else {
      const insertAt = this.durableCommands
        .slice(0, firstIdx)
        .filter((cmd) => cmd.group !== group).length;
      this.durableCommands = [
        ...others.slice(0, insertAt),
        ...commands,
        ...others.slice(insertAt),
      ];
    }

    if (!this.transientActive) {
      this.publishDurable();
    }
  }

  /**
   * Opens the palette in picker mode with the given commands.
   * Returns the selected command, or null if the user cancelled.
   */
  pick(commands: Command[], placeholder?: string): Promise<Command | null> {
    return new Promise((resolve) => {
      this.beginTransientMode();
      this.pickResolver = resolve;

      if (placeholder) {
        this.placeholderSubject.next(placeholder);
      }
      this.enterLabelSubject.next('Select');
      this.promptModeSubject.next(false);

      const pickerCommands = commands.map((cmd) => ({
        ...cmd,
        action: () => {
          this.resolvePick(cmd);
        },
      }));

      this.commandsSubject.next(pickerCommands);
      this.isOpenSubject.next(true);
      this.watchCloseForCancel(() => this.resolvePick(null));
    });
  }

  /**
   * Opens the palette in free-text prompt mode.
   * Enter submits the current query; Escape / backdrop cancels.
   */
  prompt(placeholder = 'Enter text...'): Promise<string | null> {
    return new Promise((resolve) => {
      this.beginTransientMode();
      this.promptResolver = resolve;

      this.placeholderSubject.next(placeholder);
      this.enterLabelSubject.next('Confirm');
      this.promptModeSubject.next(true);
      this.commandsSubject.next([]);
      this.isOpenSubject.next(true);
      this.watchCloseForCancel(() => this.resolvePrompt(null));
    });
  }

  /** Submit the typed value while in prompt mode (called by the palette UI). */
  submitPrompt(value: string): void {
    if (!this.promptResolver) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    this.resolvePrompt(trimmed);
  }

  private publishDurable(): void {
    const commands = this.durableCommands
      .filter(command => !command.mutatesProject || !this.protection.readOnlyPath)
      .map(command => command.mutatesProject ? {
        ...command,
        // A selection captured before a project switch must also respect protection.
        action: () => {
          if (!this.protection.readOnlyPath) command.action();
        },
      } : command);
    this.commandsSubject.next(this.sortCommands(commands));
  }

  private sortCommands(commands: Command[]): Command[] {
    const rank = (group?: string): number => {
      if (!group) return GROUP_ORDER.length + 1;
      const idx = (GROUP_ORDER as readonly string[]).indexOf(group);
      return idx === -1 ? GROUP_ORDER.length : idx;
    };

    return [...commands]
      .map((cmd, index) => ({ cmd, index }))
      .sort((a, b) => {
        const byGroup = rank(a.cmd.group) - rank(b.cmd.group);
        if (byGroup !== 0) return byGroup;
        return a.index - b.index;
      })
      .map(({ cmd }) => cmd);
  }

  private resetChrome(): void {
    this.placeholderSubject.next('Type a command or search...');
    this.enterLabelSubject.next('Execute');
    this.promptModeSubject.next(false);
  }

  private beginTransientMode(): void {
    this.soloSource = null;
    this.transientActive = true;
  }

  private watchCloseForCancel(onCancel: () => void): void {
    this.modeCloseSub?.unsubscribe();
    this.modeCloseSub = this.isOpen$.subscribe((isOpen) => {
      if (!isOpen && (this.pickResolver || this.promptResolver)) {
        onCancel();
      }
    });
  }

  private resolvePick(result: Command | null): void {
    const resolver = this.pickResolver;
    this.pickResolver = null;
    this.endTransientMode();
    resolver?.(result);
  }

  private resolvePrompt(result: string | null): void {
    const resolver = this.promptResolver;
    this.promptResolver = null;
    this.endTransientMode();
    resolver?.(result);
  }

  private endTransientMode(): void {
    this.modeCloseSub?.unsubscribe();
    this.modeCloseSub = null;
    this.transientActive = false;

    this.publishDurable();
    this.resetChrome();

    if (this.isOpenSubject.value) {
      this.close();
    }
  }
}
