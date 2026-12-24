import { BehaviorSubject, of } from 'rxjs';
import { Project, ProjectMetadata } from '../interfaces/project.interface';
import { CastService } from './cast.service';
import { HouseService } from './house.service';
import { LoggingService } from './logging.service';
import { MetadataHelperService } from './metadata-helper.service';
import { PendingEditsService } from './pending-edits.service';
import { ProjectService } from './project.service';
import { PromptService } from './prompt.service';

export function characterFilterTestProviders(projects: BehaviorSubject<Project | null>) {
  const getCurrentProject = () => projects.value;
  return [
    { provide: ProjectService, useValue: {
      currentProject$: projects,
      getCurrentProject,
      getCategories: () => getCurrentProject()?.metadata.categories ?? [],
      getTags: () => getCurrentProject()?.metadata.tags ?? [],
      getBooks: () => getCurrentProject()?.metadata.books ?? [],
      getCharacterStyles: () => [{ id: 'ink', name: 'Ink' }, { id: 'paint', name: 'Paint' }],
      getDefaultCharacterStyle: () => 'ink',
      getLastCharacterListStyle: () => getCurrentProject()?.metadata.lastSession?.lastCharacterListStyle,
      saveLastCharacterListStyle: async (styleId: string) => {
        const project = getCurrentProject()!;
        project.metadata.lastSession = { ...project.metadata.lastSession, lastCharacterListStyle: styleId };
      },
      updateMetadata: async (updates: Partial<ProjectMetadata>) => {
        const project = getCurrentProject()!;
        Object.assign(project.metadata, updates);
        projects.next(project);
      },
    } },
    { provide: CastService, useValue: { casts$: of([]), loadCasts: async () => undefined } },
    { provide: HouseService, useValue: { houses$: of([]), loadHouses: async () => undefined } },
    { provide: PromptService, useValue: { prompts$: of([]), ensureLoaded: async () => undefined } },
    { provide: PendingEditsService, useValue: { track: jasmine.createSpy('track') } },
    { provide: LoggingService, useValue: { error: jasmine.createSpy('error') } },
    MetadataHelperService,
  ];
}
