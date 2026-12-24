import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { KnowledgeService } from './knowledge.service';
import { CommandPaletteService } from '../../shared/command-palette/command-palette.service';

@Injectable({ providedIn: 'root' })
export class KnowledgeCommandService {
  private readonly destroyRef = inject(DestroyRef);
  private active = false;

  constructor(
    private knowledge: KnowledgeService,
    private palette: CommandPaletteService,
    private router: Router
  ) {
    knowledge.notes$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.publish());
  }

  activate(): void {
    this.active = true;
    this.publish();
  }

  deactivate(): void {
    this.active = false;
    this.publish();
  }

  private publish(): void {
    this.palette.replaceGroup(
      'knowledge',
      this.active
        ? [
            {
              id: 'view-knowledge',
              label: 'Go to Knowledge',
              icon: 'book-open',
              keywords: ['knowledge', 'worldbuilding', 'notes', 'lore'],
              group: 'knowledge',
              action: () => {
                void this.router.navigate(['/knowledge']);
              },
            },
            {
              id: 'new-knowledge-note',
              mutatesProject: true,
              label: 'New knowledge note',
              icon: 'plus',
              keywords: ['create', 'knowledge', 'worldbuilding', 'note'],
              group: 'knowledge',
              action: () => {
                void this.router.navigate(['/knowledge'], { queryParams: { new: '1' } });
              },
            },
            ...this.knowledge.getSnapshot().map((note) => ({
              id: `knowledge-${note.id}`,
              label: note.name,
              icon: 'file-text',
              metadata: note.subPath || note.type,
              keywords: ['knowledge', note.type, note.folderPath, note.id],
              group: 'knowledge',
              action: () => {
                void this.router.navigate(['/knowledge/note'], { queryParams: { path: note.id } });
              },
            })),
          ]
        : []
    );
  }
}
