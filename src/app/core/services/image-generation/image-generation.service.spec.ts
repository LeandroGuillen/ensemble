import { TestBed } from '@angular/core/testing';
import { buildGeneratedImagePath, defaultImageGenerationSettings, ImageGenerationService, normalizeRelativeDirectory } from './image-generation.service';
import {
  applyComfyFilenamePrefix, applyComfyPrompts, describeComfyWorkflowIncompatibility, extractComfyImageRef,
  findPromptFieldsInApiPrompt, isComfyApiFormat, normalizeComfyUiBaseUrl, randomizeComfySeeds,
  resolveComfyWorkflowPath, safeComfyWorkflowFilename, toCompatibleComfyWorkflow,
} from './comfyui.provider';
import { buildInvokeGraph, extractImageName, extractWorkflowPromptTemplates, normalizeInvokeAiBaseUrl, toCompatibleWorkflow } from './invokeai.provider';
import { ElectronService } from '../electron.service';
import { ProjectService } from '../project.service';

describe('ImageGenerationService & providers', () => {
  it('builds safe generated image paths, resolves settings, and lists ComfyUI workflows', async () => {
    const d = new Date(2026, 6, 13, 15, 51, 0);
    expect(buildGeneratedImagePath('img', 'Dessir Galsea', 'PNG', d)).toBe('img/@new/dessir-galsea-20260713-155100.png');
    expect(buildGeneratedImagePath('/art/', 'José / B', '.webp', d, 'img/sub/')).toBe('img/sub/jose-b-20260713-155100.webp');
    expect(normalizeRelativeDirectory('/characters\\main/')).toBe('characters/main');
    expect(() => normalizeRelativeDirectory('../outside')).toThrowError('Invalid image directory');

    const electron = jasmine.createSpyObj<ElectronService>('ElectronService', ['fileExists', 'readDirectoryFiles', 'readFile']);
    let currentProject: any = null;
    TestBed.configureTestingModule({ providers: [
      ImageGenerationService,
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { getCurrentProject: () => currentProject, getWorkflowsFolder: () => 'my-wf', getWorkflowsFolderPath: () => '/p/my-wf' } },
    ] });
    const service = TestBed.inject(ImageGenerationService);
    expect(defaultImageGenerationSettings().invokeai.baseUrl).toBe('http://localhost:9090');
    expect(service.getSettings().invokeai.baseUrl).toBe('http://localhost:9090');

    currentProject = { path: '/p', metadata: { settings: { workflowsFolder: 'my-wf', imageGeneration: {
      enabled: true, provider: 'comfyui', invokeai: { baseUrl: 'http://my-invoke.lan:9090', defaultWorkflowId: 'wf-1' },
      comfyui: { baseUrl: 'http://127.0.0.1:8188' }, openai: { apiKey: '' }, gemini: { apiKey: '' },
    } } } };
    expect(service.getSettings().invokeai).toEqual(jasmine.objectContaining({ baseUrl: 'http://my-invoke.lan:9090', defaultWorkflowId: 'wf-1' }));

    const apiWf = {
      '1': { class_type: 'StringConcatenate', inputs: { string_a: 'quality', string_b: '', delimiter: ', ' }, _meta: { title: 'Positive Prompt' } },
      '2': { class_type: 'StringConcatenate', inputs: { string_a: 'bad', string_b: '', delimiter: ', ' }, _meta: { title: 'Negative Prompt' } },
    };
    electron.fileExists.and.callFake(async (p: string) => p === '/p/my-wf' || p === '/p/my-wf/custom.json');
    electron.readDirectoryFiles.and.resolveTo({ success: true, files: ['custom.json'] });
    electron.readFile.and.resolveTo({ success: true, content: JSON.stringify(apiWf) });
    expect((await service.listWorkflows()).map(w => w.id)).toEqual(['custom.json']);
  });

  it('handles ComfyUI and InvokeAI provider workflow helpers', () => {
    // ComfyUI
    const apiPrompt = {
      '1': { class_type: 'StringConcatenate', inputs: { string_a: 'score_9', string_b: ['x', 0], delimiter: ',' }, _meta: { title: 'Positive Prompt' } },
      '2': { class_type: 'StringConcatenate', inputs: { string_a: 'worst', string_b: '', delimiter: '' }, _meta: { title: 'Negative Prompt' } },
      '3': { class_type: 'SaveImage', inputs: { images: ['x', 0], filename_prefix: 'test' }, _meta: { title: 'Save Image' } },
      '4': { class_type: 'SeedNode', inputs: { seed: 42 }, _meta: { title: 'Seed' } },
    };
    expect(normalizeComfyUiBaseUrl('http://127.0.0.1:8188/')).toBe('http://127.0.0.1:8188');
    expect(safeComfyWorkflowFilename('/tmp/My Wf!.json')).toBe('My_Wf_.json');
    expect(() => resolveComfyWorkflowPath('/p/wf', '../secret.json')).toThrow();
    expect(resolveComfyWorkflowPath('/p/wf', 'ok.json')).toBe('/p/wf/ok.json');
    expect(isComfyApiFormat({ nodes: [], links: [] })).toBeFalse();
    expect(toCompatibleComfyWorkflow('ui.json', { nodes: [], links: [] })).toBeNull();
    expect(describeComfyWorkflowIncompatibility({ nodes: [], links: [] })).toContain('Export (API)');
    expect(describeComfyWorkflowIncompatibility({ '1': { class_type: 'CLIPTextEncode', inputs: { text: 'hi' }, _meta: { title: 'P' } } })).toContain('Positive Prompt');
    expect(toCompatibleComfyWorkflow('m.api.json', apiPrompt)).toEqual(jasmine.objectContaining({ name: 'm.api', positivePromptTemplate: 'score_9', negativePromptTemplate: 'worst' }));

    const p = structuredClone(apiPrompt);
    randomizeComfySeeds(p);
    expect(p['4'].inputs.seed).not.toBe(42);
    const fields = findPromptFieldsInApiPrompt(p)!;
    applyComfyPrompts(p, fields.positive, fields.negative, { positivePrompt: 'hero', negativePrompt: 'blurry' });
    applyComfyFilenamePrefix(p, 'Dessir Galsea');
    expect([p['1'].inputs.string_b, p['2'].inputs.string_b, p['3'].inputs.filename_prefix]).toEqual(['hero', 'blurry', 'dessir-galsea']);
    expect(extractComfyImageRef({ '1': { images: [{ filename: 'out.png', type: 'output' }] }, '2': { images: [{ filename: 't.png', type: 'temp' }] } }))
      .toEqual({ filename: 'out.png', type: 'output' });

    // InvokeAI
    const inv = (id: string, type: string, label: string, vals: Record<string, unknown>): any => ({
      id, type: 'invocation', data: { id, type, label, isIntermediate: true, useCache: true,
        inputs: Object.fromEntries(Object.entries(vals).map(([n, value]) => [n, { name: n, label: n === 'value' ? label : '', value }])) },
    });
    const pos = { nodeId: 'pos', fieldName: 'value' }, neg = { nodeId: 'neg', fieldName: 'value' };
    const wf = {
      id: 'm', exposedFields: [pos, neg],
      nodes: [
        inv('pos', 'string', 'Positive Prompt', { value: 'old' }), inv('neg', 'string', 'Negative Prompt', { value: 'old' }),
        inv('denoise', 'denoise_latents', 'D', { steps: 32 }), inv('out', 'l2i', 'O', { board: 'auto' }),
        inv('board-out', 'l2i', 'O', { board: 'portraits' }),
        inv('pj', 'string_join', 'P', { string_left: 'score_9,', string_right: '' }),
        inv('nj', 'string_join', 'N', { string_left: 'blurry,', string_right: '' }),
      ],
      edges: [
        { source: 'pos', sourceHandle: 'value', target: 'denoise', targetHandle: 'prompt' },
        { source: 'g', sourceHandle: null, target: 'denoise', targetHandle: null },
        { source: 'pos', sourceHandle: 'value', target: 'pj', targetHandle: 'string_right' },
        { source: 'neg', sourceHandle: 'value', target: 'nj', targetHandle: 'string_right' },
      ],
    };
    expect(normalizeInvokeAiBaseUrl('http://invoke.test/app/')).toBe('http://invoke.test');
    expect(extractWorkflowPromptTemplates(wf, pos, neg)).toEqual({ positive: 'score_9,', negative: 'blurry,' });
    expect(toCompatibleWorkflow({ workflow_id: 'w', name: 'M', workflow: wf } as any)).toEqual(jasmine.objectContaining({ positivePromptTemplate: 'score_9,', negativePromptTemplate: 'blurry,' }));
    const graph = buildInvokeGraph(wf, pos, neg, 'Dessir', 'crown');
    expect([graph.nodes.pos.value, graph.nodes.neg.value, graph.nodes.denoise.steps, graph.nodes.out.board, graph.edges.length]).toEqual(['Dessir', 'crown', 32, undefined, 3]);
    expect(graph.nodes['board-out'].board).toEqual({ board_id: 'portraits' });
    expect(extractImageName({ a: { image: { image_name: 'p.png' } }, b: { type: 'image_output', image: { image_name: 'final.png' } } })).toBe('final.png');
  });
});
