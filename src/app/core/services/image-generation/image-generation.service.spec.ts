import { TestBed } from '@angular/core/testing';
import {
  buildGeneratedImagePath,
  defaultImageGenerationSettings,
  ImageGenerationService,
  normalizeRelativeDirectory,
} from './image-generation.service';
import { ElectronService } from '../electron.service';
import { ProjectService } from '../project.service';
import { ImageGenerationSettings } from '../../interfaces/project.interface';

describe('ImageGenerationService path helpers', () => {
  it('builds a project-relative generated portrait path', () => {
    const path = buildGeneratedImagePath(
      'img',
      'Dessir Galsea',
      'PNG',
      new Date(2026, 6, 13, 15, 51, 0)
    );
    expect(path).toBe('img/@new/dessir-galsea-20260713-155100.png');
  });

  it('normalizes custom image folders and unsafe extensions', () => {
    const path = buildGeneratedImagePath(
      '/art/portraits/',
      'A / B',
      '.webp',
      new Date(2026, 0, 2, 3, 4, 5)
    );
    expect(path).toBe('art/portraits/@new/a-b-20260102-030405.webp');
  });

  it('transliterates accented characters in generated portrait filenames', () => {
    const path = buildGeneratedImagePath(
      'img',
      'José García',
      'png',
      new Date(2026, 6, 13, 15, 51, 0)
    );
    expect(path).toBe('img/@new/jose-garcia-20260713-155100.png');
  });

  it('writes into the provided thumbnail directory when one is given', () => {
    const path = buildGeneratedImagePath(
      'img',
      'Dessir Galsea',
      'png',
      new Date(2026, 6, 13, 15, 51, 0),
      'img/_pjs/zzz_all_cast/'
    );
    expect(path).toBe('img/_pjs/zzz_all_cast/dessir-galsea-20260713-155100.png');
  });

  it('normalizes image-browser directories without allowing traversal', () => {
    expect(normalizeRelativeDirectory('/characters\\main/')).toBe('characters/main');
    expect(() => normalizeRelativeDirectory('../outside')).toThrowError(
      'Invalid image directory'
    );
  });
});

describe('ImageGenerationService InvokeAI default baseUrl', () => {
  let service: ImageGenerationService;
  let projectService: { getCurrentProject: jasmine.Spy };

  beforeEach(() => {
    projectService = {
      getCurrentProject: jasmine.createSpy('getCurrentProject').and.returnValue(null),
    };
    TestBed.configureTestingModule({
      providers: [
        ImageGenerationService,
        { provide: ElectronService, useValue: {} },
        { provide: ProjectService, useValue: projectService },
      ],
    });
    service = TestBed.inject(ImageGenerationService);
  });

  it('uses http://localhost:9090 when there are no saved AI settings', () => {
    projectService.getCurrentProject.and.returnValue(null);
    expect(defaultImageGenerationSettings().invokeai.baseUrl).toBe('http://localhost:9090');
    expect(service.getSettings().invokeai.baseUrl).toBe('http://localhost:9090');
  });

  it('keeps a saved InvokeAI baseUrl after load (no migration)', () => {
    const saved: ImageGenerationSettings = {
      enabled: true,
      provider: 'invokeai',
      invokeai: { baseUrl: 'http://my-invoke.lan:9090', defaultWorkflowId: 'wf-1' },
      comfyui: { baseUrl: 'http://127.0.0.1:8188' },
      openai: { apiKey: '' },
      gemini: { apiKey: '' },
    };
    projectService.getCurrentProject.and.returnValue({
      path: '/project',
      metadata: {
        settings: { imageGeneration: saved },
      },
    });

    expect(service.getSettings().invokeai.baseUrl).toBe('http://my-invoke.lan:9090');
    expect(service.getSettings().invokeai.defaultWorkflowId).toBe('wf-1');
  });
});

describe('ImageGenerationService ComfyUI workflows folder', () => {
  let service: ImageGenerationService;
  let electron: jasmine.SpyObj<ElectronService>;
  const apiWorkflow = {
    '1': {
      class_type: 'StringConcatenate',
      inputs: { string_a: 'quality', string_b: '', delimiter: ', ' },
      _meta: { title: 'Positive Prompt' },
    },
    '2': {
      class_type: 'StringConcatenate',
      inputs: { string_a: 'worst quality', string_b: '', delimiter: ', ' },
      _meta: { title: 'Negative Prompt' },
    },
  };

  beforeEach(() => {
    electron = jasmine.createSpyObj('ElectronService', [
      'fileExists',
      'readDirectoryFiles',
      'readFile',
    ]);
    const projectService = {
      getCurrentProject: () => ({
        path: '/project',
        metadata: {
          settings: {
            workflowsFolder: 'my-workflows',
            imageGeneration: {
              enabled: true,
              provider: 'comfyui',
              invokeai: { baseUrl: 'http://localhost:9090' },
              comfyui: { baseUrl: 'http://127.0.0.1:8188' },
            },
          },
        },
      }),
      getWorkflowsFolder: () => 'my-workflows',
      getWorkflowsFolderPath: () => '/project/my-workflows',
    };
    TestBed.configureTestingModule({
      providers: [
        ImageGenerationService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
      ],
    });
    service = TestBed.inject(ImageGenerationService);
  });

  it('lists workflows from the configured folder', async () => {
    electron.fileExists.and.callFake(async (path: string) =>
      path === '/project/my-workflows' || path === '/project/my-workflows/custom.json'
    );
    electron.readDirectoryFiles.and.resolveTo({ success: true, files: ['custom.json'] });
    electron.readFile.and.resolveTo({ success: true, content: JSON.stringify(apiWorkflow) });

    const workflows = await service.listWorkflows();

    expect(electron.readDirectoryFiles).toHaveBeenCalledWith('/project/my-workflows');
    expect(workflows.map(workflow => workflow.id)).toEqual(['custom.json']);
  });
});
