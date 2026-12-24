import { ChangeDetectorRef, Component, Input, DestroyRef, OnInit, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { ProjectHealthService } from '../../core/services/project-health.service';
import { ProjectService } from '../../core/services/project.service';
import { HealthFinding } from '../../core/utils/project-health.utils';

@Component({
  selector: 'app-project-health',
  imports: [RouterLink, PageHeaderComponent],
  host: { '[class.embedded]': 'embedded' },
  template: `
    @if (!embedded) {
      <app-page-header [shelfLabel]="true" title="Project health">
        <button type="button" class="btn btn-secondary" (click)="refresh()" [disabled]="busy">
          @if (busy) { <span class="spinner spinner-sm" aria-hidden="true"></span> }
          Run checks
        </button>
      </app-page-header>
    }
    <main [attr.aria-busy]="busy">
      <p class="health-intro">Check wiki links, names and aliases, references, and portraits for the selected character style.</p>
      <div class="health-controls">
        <div class="health-style-field">
          <label class="form-label" for="health-portrait-style">Portrait style</label>
          <select id="health-portrait-style" class="form-control" [value]="portraitStyle" [disabled]="busy" (change)="changeStyle($event)">
            @for (style of portraitStyles; track style.id) { <option [value]="style.id">{{ style.name }}</option> }
          </select>
        </div>
        @if (embedded) {
          <button type="button" class="btn btn-secondary" (click)="refresh()" [disabled]="busy">
            @if (busy) { <span class="spinner spinner-sm" aria-hidden="true"></span> }
            Run checks
          </button>
        }
      </div>
      <p class="field-hint">Checks are read-only. Removing an orphaned ID requires confirmation.</p>
      @if (inspectedPinboard; as board) {
        <section class="health-card" aria-label="Pinboard record">
          <h2>Pinboard: {{ board.name }}</h2>
          <p class="health-meta">ID: <code>{{ board.id }}</code></p>
          <h3>Nodes</h3>
          <ul>@for (node of board.nodes; track $index) { <li>{{ node.name || node.id }} ({{ node.id }})</li> }</ul>
          <h3>Connections</h3>
          <ul>@for (edge of board.edges; track $index) { <li>{{ edge.label || edge.id }}: {{ edge.source }} → {{ edge.target }}</li> }</ul>
        </section>
      }
      @if (error) { <p class="health-error" role="alert">{{ error }}</p> }
      <p class="health-status" role="status">
        @if (busy) {
          <span class="spinner spinner-sm" aria-hidden="true"></span>
          <span>Checking project…</span>
        } @else if (completed) {
          <span>{{ count }} findings</span>
        }
      </p>
      @if (completed && !count && !error) { <p class="health-empty">No issues found.</p> }
      @for (group of groups; track group.name) {
        <section class="health-card">
          <h2>{{ group.name }} <span>({{ group.findings.length }})</span></h2>
          <ul>
            @for (finding of group.findings; track $index) {
              <li>
                <div class="finding-body">
                  <a [routerLink]="finding.route" [queryParams]="finding.queryParams">{{ finding.name }}</a>
                  <p>{{ finding.message }}</p>
                </div>
                @if (finding.fix) {
                  <button type="button" class="btn btn-secondary btn-sm" [disabled]="busy" (click)="repair(finding)"
                    [attr.aria-label]="'Remove orphaned ID from ' + finding.name">Remove ID…</button>
                }
              </li>
            }
          </ul>
        </section>
      }
    </main>`,
  styles: [`
    :host { display: block; flex: 1; min-width: 0; overflow: auto; background: var(--color-bg-primary); }
    :host(.embedded) { overflow: visible; background: transparent; }
    main { padding: var(--spacing-xl); max-width: 1160px; margin: 0 auto; }
    :host(.embedded) main { padding: 0; max-width: none; margin: 0; }
    .health-intro { margin: 0 0 var(--spacing-md); color: var(--color-text-secondary); }
    .health-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--spacing-md); margin-bottom: var(--spacing-sm); }
    .health-style-field { display: flex; flex-direction: column; gap: var(--spacing-xs); flex: 1 1 12rem; max-width: 240px; min-width: 0; }
    .health-style-field .form-label { margin-bottom: 0; }
    .health-error {
      margin: var(--spacing-md) 0;
      padding: var(--spacing-md);
      border-radius: var(--radius-md);
      background: color-mix(in srgb, var(--color-error) 10%, transparent);
      border: 1px solid color-mix(in srgb, var(--color-error) 28%, transparent);
      color: var(--color-error);
    }
    .health-status {
      display: flex;
      align-items: center;
      gap: var(--spacing-sm);
      margin: var(--spacing-md) 0 0;
      font-size: 0.875rem;
      color: var(--color-text-secondary);
      min-height: 1.5rem;
    }
    .health-empty { margin: var(--spacing-sm) 0 0; color: var(--color-text-secondary); }
    .health-card {
      margin-top: var(--spacing-lg);
      padding: var(--spacing-lg);
      background: var(--color-bg-secondary);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-lg);
    }
    .health-meta { margin: 0 0 var(--spacing-md); font-size: 0.8125rem; color: var(--color-text-secondary); }
    h2 { font-size: 1.0625rem; font-weight: 600; margin: 0 0 var(--spacing-sm); }
    h2 span { opacity: 0.65; font-weight: 500; }
    h3 { font-size: 0.9375rem; font-weight: 600; margin: var(--spacing-md) 0 var(--spacing-xs); }
    ul { padding: 0; margin: 0; list-style: none; }
    li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--spacing-sm) var(--spacing-lg);
      padding: var(--spacing-md) 0;
      border-bottom: 1px solid var(--color-border-subtle);
    }
    li:last-child { border-bottom: none; padding-bottom: 0; }
    .finding-body { min-width: 0; flex: 1 1 16rem; }
    a { color: var(--color-accent-primary); font-weight: 500; }
    li p { margin: var(--spacing-xs) 0 0; overflow-wrap: anywhere; }
    button { flex-shrink: 0; }
    @media (max-width: 768px) {
      main { padding: var(--spacing-md); }
    }
  `],
})
export class ProjectHealthComponent implements OnInit {
  @Input() embedded = false;
  private readonly health = inject(ProjectHealthService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly projects = inject(ProjectService);
  get inspectedPinboard() {
    return this.projects.getCurrentProject()?.metadata.pinboards?.find(board => board.id === this.route.snapshot.paramMap.get('pinboardId'));
  }
  portraitStyle = this.projects.getCurrentProject()?.metadata.lastSession?.lastCharacterListStyle
    || this.projects.getCurrentProject()?.metadata.settings.defaultCharacterStyle || 'default';
  get portraitStyles() {
    return this.projects.getCurrentProject()?.metadata.settings.characterStyles?.length
      ? this.projects.getCurrentProject()!.metadata.settings.characterStyles! : [{ id: 'default', name: 'Default' }];
  }
  changeStyle(event: Event): void {
    this.portraitStyle = (event.target as HTMLSelectElement).value;
    void this.refresh();
  }
  busy = false;
  completed = false;
  error = '';
  count = 0;
  groups: { name: string; findings: HealthFinding[] }[] = [];

  ngOnInit(): void { void this.refresh(); }

  async refresh(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    try { await this.runChecks(); }
    catch (error) { this.error = error instanceof Error ? error.message : 'Could not check project.'; }
    finally { this.busy = false; if (!this.destroyRef.destroyed) this.cdr.detectChanges(); }
  }

  private async runChecks(): Promise<void> {
    const findings = await this.health.scan(this.portraitStyle);
    const grouped = new Map<string, HealthFinding[]>();
    for (const finding of findings) {
      if (!grouped.has(finding.group)) grouped.set(finding.group, []);
      grouped.get(finding.group)!.push(finding);
    }
    this.groups = [...grouped].map(([name, items]) => ({ name, findings: items }));
    this.count = findings.length;
    this.completed = true;
  }

  async repair(finding: HealthFinding): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    try { if (await this.health.repair(finding)) await this.runChecks(); }
    catch (error) { this.error = error instanceof Error ? error.message : 'Could not remove the ID.'; }
    finally { this.busy = false; if (!this.destroyRef.destroyed) this.cdr.detectChanges(); }
  }
}
