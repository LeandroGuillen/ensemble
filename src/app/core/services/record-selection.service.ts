import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, distinctUntilChanged, map, skip } from 'rxjs';
import { ProjectService } from './project.service';

export type RecordKind = 'character' | 'location' | 'house' | 'knowledge';
/** A record by its stable id (Knowledge notes: the path inside the Knowledge folder). */
export interface RecordRef { kind: RecordKind; id: string; }

/** A plan chapter by its 0-based heading line. */
export interface OpenChapter { bookId: string; line: number; }

export const sameRecord = (a: RecordRef | null, b: RecordRef | null): boolean => a?.kind === b?.kind && a?.id === b?.id;

/**
 * The record shown in the side panel and followed by the saga strip. It stays
 * selected while moving between tabs and books, until it is closed or the
 * project changes.
 */
@Injectable({ providedIn: 'root' })
export class RecordSelectionService {
  private readonly selectedSubject = new BehaviorSubject<RecordRef | null>(null);
  private readonly listSubject = new BehaviorSubject<readonly RecordRef[]>([]);

  readonly selected$ = this.selectedSubject.pipe(distinctUntilChanged(sameRecord));
  /** What the page currently lists, in order: the panel steps through it. */
  readonly list$ = this.listSubject.asObservable();

  private readonly openChapterSubject = new BehaviorSubject<OpenChapter | null>(null);
  /** The chapter being read on a book's page, which the saga strip marks and follows from. */
  readonly openChapter$ = this.openChapterSubject.pipe(
    distinctUntilChanged((a, b) => a?.bookId === b?.bookId && a?.line === b?.line));

  constructor() {
    inject(ProjectService).currentProject$
      .pipe(map(project => project?.path), distinctUntilChanged(), skip(1))
      .subscribe(() => { this.clear(); this.setList([]); });
  }

  get selected(): RecordRef | null { return this.selectedSubject.value; }

  select(record: RecordRef): void { this.selectedSubject.next(record); }

  clear(): void { this.selectedSubject.next(null); }

  setOpenChapter(chapter: OpenChapter | null): void { this.openChapterSubject.next(chapter); }

  /** Pages publish their visible records, and an empty list when they are left. */
  setList(records: readonly RecordRef[]): void { this.listSubject.next(records); }

  /** The record's place in the list, or -1. */
  indexOf(ref: RecordRef): number { return this.listSubject.value.findIndex(record => sameRecord(record, ref)); }

  /** Selects the next (1) or previous (-1) listed record; stops at both ends. */
  step(delta: 1 | -1): void {
    const list = this.listSubject.value;
    const index = this.selected ? this.indexOf(this.selected) : -1;
    const next = index < 0 ? list[0] : list[index + delta];
    if (next) this.select(next);
  }
}
