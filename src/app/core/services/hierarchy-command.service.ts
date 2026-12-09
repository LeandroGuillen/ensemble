import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { HierarchyService } from './hierarchy.service';

@Injectable({ providedIn: 'root' })
export class HierarchyCommandService {
  private readonly destroyRef = inject(DestroyRef);
  private active = false;

  constructor(private hierarchies: HierarchyService, private palette: CommandPaletteService, private router: Router) {
    hierarchies.state$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.publish());
  }

  activate(): void { this.active = true; this.publish(); }
  deactivate(): void { this.active = false; this.publish(); }

  private publish(): void {
    this.palette.replaceGroup('hierarchies', this.active ? [
      {
        id: 'view-hierarchies', label: 'Hierarchies', icon: 'hierarchy', group: 'hierarchies',
        keywords: ['pantheon', 'tree', 'ranks', 'deities', 'tiers'],
        action: () => { void this.router.navigate(['/hierarchies']); },
      },
      ...(this.hierarchies.snapshot?.hierarchies ?? []).map((entry) => ({
        id: `hierarchy-${entry.id}`, label: entry.name, icon: 'hierarchy', group: 'hierarchies',
        keywords: ['hierarchy', 'pantheon', 'tree', 'ranks', 'deities', 'tiers'],
        action: () => { void this.router.navigate(['/hierarchies'], { queryParams: { id: entry.id } }); },
      })),
    ] : []);
  }
}
