import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';
import { Component, Input, OnInit, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { debounceTime, merge } from 'rxjs';
import {
  AiSettings,
  ImageGenerationProviderId,
  ImageGenerationSettings,
} from '../../core/interfaces/project.interface';
import { ImageWorkflow } from '../../core/interfaces/image-generation.interface';
import { AiService, AiTestConnectionResult } from '../../core/services/ai.service';
import { ImageGenerationService } from '../../core/services/image-generation/image-generation.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import type { SettingsSectionId } from '../settings/settings-section';
import { SettingsSearchableDirective } from '../settings/settings-searchable.directive';

@Component({
    selector: 'app-ai-settings',
    imports: [ProjectReadOnlyDirective, FormsModule, ReactiveFormsModule, SettingsSearchableDirective],
    templateUrl: './ai-settings.component.html',
    styleUrls: ['./ai-settings.component.scss']
})
export class AiSettingsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);

  /** Which settings panel section to render (driven by parent Settings page). */
  @Input() activeSection: SettingsSectionId = 'ai';

  aiForm: FormGroup;
  imageForm: FormGroup;
  saving = false;
  testing = false;
  testResult: AiTestConnectionResult | null = null;
  imageTesting = false;
  imageTestMessage: string | null = null;
  imageWorkflows: ImageWorkflow[] = [];
  imageWorkflowBusy = false;
  private saveChain: Promise<void> = Promise.resolve();

  providers = [
    { id: 'ollama', name: 'Ollama (Local)', description: 'Free local AI server' },
    { id: 'lm-studio', name: 'LM Studio (Local)', description: 'Local AI with GUI' },
    { id: 'openai', name: 'OpenAI (Cloud)', description: 'Requires API key', disabled: true },
    { id: 'anthropic', name: 'Anthropic (Cloud)', description: 'Requires API key', disabled: true },
  ];

  imageProviders = [
    { id: 'invokeai', name: 'InvokeAI', description: 'Self-hosted server with workflows' },
    { id: 'comfyui', name: 'ComfyUI', description: 'Self-hosted ComfyUI with workflows' },
    { id: 'openai', name: 'OpenAI / ChatGPT (Cloud)', description: 'Requires API key' },
    { id: 'gemini', name: 'Google Gemini (Cloud)', description: 'Requires API key' },
  ];

  constructor(
    private fb: FormBuilder,
    private aiService: AiService,
    private imageGenerationService: ImageGenerationService,
    private notifications: NotificationService,
    private projectService: ProjectService
  ) {
    this.aiForm = this.createForm();
    const imageSettings = this.imageGenerationService.getSettings();
    this.imageForm = this.fb.group({
      enabled: [imageSettings.enabled],
      provider: [imageSettings.provider],
      baseUrl: [imageSettings.invokeai.baseUrl],
      defaultWorkflowId: [imageSettings.invokeai.defaultWorkflowId || ''],
      comfyBaseUrl: [imageSettings.comfyui?.baseUrl || 'http://127.0.0.1:8188'],
      comfyDefaultWorkflowId: [imageSettings.comfyui?.defaultWorkflowId || ''],
      openaiApiKey: [imageSettings.openai?.apiKey || ''],
      openaiModel: [imageSettings.openai?.model || ''],
      geminiApiKey: [imageSettings.gemini?.apiKey || ''],
      geminiModel: [imageSettings.gemini?.model || ''],
    });
  }

  ngOnInit(): void {
    this.loadSettings();
    this.loadImageSettings();
    merge(this.aiForm.valueChanges, this.imageForm.valueChanges)
      .pipe(debounceTime(600), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        void this.saveSettings(true);
      });
  }

  private loadImageSettings(): void {
    const settings = this.imageGenerationService.getSettings();
    this.imageForm.patchValue(
      {
        enabled: settings.enabled,
        provider: settings.provider,
        baseUrl: settings.invokeai.baseUrl,
        defaultWorkflowId: settings.invokeai.defaultWorkflowId || '',
        comfyBaseUrl: settings.comfyui?.baseUrl || 'http://127.0.0.1:8188',
        comfyDefaultWorkflowId: settings.comfyui?.defaultWorkflowId || '',
        openaiApiKey: settings.openai?.apiKey || '',
        openaiModel: settings.openai?.model || '',
        geminiApiKey: settings.gemini?.apiKey || '',
        geminiModel: settings.gemini?.model || '',
      },
      { emitEvent: false }
    );
    if (settings.enabled && settings.provider === 'invokeai') {
      void this.refreshImageWorkflows(false);
    } else if (settings.enabled && settings.provider === 'comfyui') {
      void this.refreshComfyWorkflows(false);
    }
  }

  get imageProvider(): ImageGenerationProviderId {
    return this.imageForm.get('provider')?.value || 'invokeai';
  }

  get workflowsFolder(): string {
    return this.projectService.getWorkflowsFolder();
  }

  get usesLocalWorkflowProvider(): boolean {
    return this.imageProvider === 'invokeai' || this.imageProvider === 'comfyui';
  }

  onImageProviderChange(): void {
    this.imageWorkflows = [];
    this.imageTestMessage = null;
    if (this.imageProvider === 'invokeai') {
      void this.refreshImageWorkflows(false);
    } else if (this.imageProvider === 'comfyui') {
      void this.refreshComfyWorkflows(false);
    }
  }

  /** Builds the full settings candidate from the current form state. */
  private buildImageSettings(): ImageGenerationSettings {
    const value = this.imageForm.getRawValue();
    return {
      enabled: !!value.enabled,
      provider: value.provider || 'invokeai',
      invokeai: {
        baseUrl: value.baseUrl,
        defaultWorkflowId: value.defaultWorkflowId || undefined,
      },
      comfyui: {
        baseUrl: value.comfyBaseUrl,
        defaultWorkflowId: value.comfyDefaultWorkflowId || undefined,
      },
      openai: { apiKey: value.openaiApiKey || '', model: value.openaiModel?.trim() || undefined },
      gemini: { apiKey: value.geminiApiKey || '', model: value.geminiModel?.trim() || undefined },
    };
  }

  private createForm(): FormGroup {
    return this.fb.group({
      enabled: [false],
      provider: ['ollama', Validators.required],
      localServerUrl: ['http://localhost:11434', Validators.required],
      modelName: ['', Validators.required],
      apiKey: [''],
      temperature: [0.7, [Validators.required, Validators.min(0), Validators.max(1)]],
      maxTokens: [100, [Validators.required, Validators.min(1), Validators.max(2000)]],
    });
  }

  private loadSettings(): void {
    this.aiService
      .getAiSettings()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((settings) => {
        if (settings) {
          this.aiForm.patchValue(settings, { emitEvent: false });
          this.onProviderChange(); // Update URL placeholder based on provider
        }
      });
  }

  onProviderChange(): void {
    const provider = this.aiForm.get('provider')?.value;
    const currentUrl = this.aiForm.get('localServerUrl')?.value;
    const currentModel = this.aiForm.get('modelName')?.value;

    // Only set defaults if URL is empty or from another provider
    if (provider === 'ollama') {
      // Set default URL only if empty or from LM Studio
      if (!currentUrl || currentUrl === 'http://localhost:1234') {
        this.aiForm.patchValue({
          localServerUrl: 'http://localhost:11434',
        });
      }
      // Clear modelName only if it's the LM Studio default
      if (currentModel === 'local-model') {
        this.aiForm.patchValue({
          modelName: '',
        });
      }
    } else if (provider === 'lm-studio') {
      // Set default URL only if empty or from Ollama
      if (!currentUrl || currentUrl === 'http://localhost:11434') {
        this.aiForm.patchValue({
          localServerUrl: 'http://localhost:1234',
        });
      }
      // Set default modelName only if empty
      if (!currentModel) {
        this.aiForm.patchValue({
          modelName: 'local-model',
        });
      }
    }
  }

  async testConnection(): Promise<void> {
    // Save settings first before testing
    await this.saveSettings(false);

    this.testing = true;
    this.testResult = null;

    try {
      // Result (success or failure) is shown inline next to the button.
      this.testResult = await this.aiService.testConnection();
    } catch (error) {
      this.testResult = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error during test',
      };
    } finally {
      this.testing = false;
    }
  }

  async saveSettings(showMessage = true): Promise<void> {
    if (this.aiForm.invalid || this.imageForm.invalid) {
      return;
    }

    const formData: AiSettings = this.aiForm.getRawValue();
    const imageSettings = this.buildImageSettings();
    const save = async () => {
      this.saving = true;
      try {
        await this.aiService.updateAiSettings(formData);
        await this.imageGenerationService.updateSettings(imageSettings);
        if (showMessage) {
          this.notifications.showSuccess('Settings saved', 1800);
        }
      } catch (error) {
        this.notifications.showError(
          `Failed to save AI settings: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      } finally {
        this.saving = false;
      }
    };
    this.saveChain = this.saveChain.then(save, save);
    await this.saveChain;
  }

  async refreshImageWorkflows(showResult = true): Promise<void> {
    const provider = this.imageProvider;
    if (provider === 'comfyui') {
      await this.testComfyConnection(showResult);
      return;
    }
    if (provider !== 'invokeai') return;

    const baseUrl = this.imageForm.value.baseUrl?.trim();
    if (!baseUrl) return;

    this.imageTesting = true;
    this.imageTestMessage = null;
    try {
      const candidate = { ...this.buildImageSettings(), provider };
      const connection = await this.imageGenerationService.testConnection(candidate);
      if (!connection.success) {
        throw new Error(connection.error || 'Could not connect to InvokeAI');
      }
      this.imageWorkflows = await this.imageGenerationService.listWorkflows(candidate);
      this.imageTestMessage = showResult
        ? `Connected to InvokeAI${connection.version ? ` ${connection.version}` : ''}. Found ${this.imageWorkflows.length} compatible workflow(s).`
        : null;
      const current = this.imageForm.value.defaultWorkflowId;
      if (current && !this.imageWorkflows.some((workflow) => workflow.id === current)) {
        this.imageForm.patchValue({ defaultWorkflowId: '' });
      }
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Failed to load InvokeAI workflows: ${error.message}` : 'Failed to load InvokeAI workflows');
      this.imageWorkflows = [];
    } finally {
      this.imageTesting = false;
    }
  }

  /** Test ComfyUI reachability only (workflows live in the project folder). */
  async testComfyConnection(showResult = true): Promise<void> {
    const baseUrl = this.imageForm.value.comfyBaseUrl?.trim();
    if (!baseUrl) return;

    this.imageTesting = true;
    this.imageTestMessage = null;
    try {
      const candidate = { ...this.buildImageSettings(), provider: 'comfyui' as const };
      const connection = await this.imageGenerationService.testConnection(candidate);
      if (!connection.success) {
        throw new Error(connection.error || 'Could not connect to ComfyUI');
      }
      await this.refreshComfyWorkflows(false);
      this.imageTestMessage = showResult
        ? `Connected to ComfyUI${connection.version ? ` ${connection.version}` : ''}. ${this.imageWorkflows.length} project workflow(s).`
        : null;
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Failed to connect to ComfyUI: ${error.message}` : 'Failed to connect to ComfyUI');
    } finally {
      this.imageTesting = false;
    }
  }

  /** Reload ComfyUI workflows from the project's configured workflows folder. */
  async refreshComfyWorkflows(showResult = true): Promise<void> {
    this.imageWorkflowBusy = true;
    try {
      const candidate = { ...this.buildImageSettings(), provider: 'comfyui' as const };
      this.imageWorkflows = await this.imageGenerationService.listWorkflows(candidate);
      const current = this.imageForm.value.comfyDefaultWorkflowId;
      if (current && !this.imageWorkflows.some((workflow) => workflow.id === current)) {
        this.imageForm.patchValue({ comfyDefaultWorkflowId: '' });
      }
      if (showResult) {
        this.imageTestMessage = `Found ${this.imageWorkflows.length} project workflow(s).`;
      }
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Failed to load project ComfyUI workflows: ${error.message}` : 'Failed to load project ComfyUI workflows');
      this.imageWorkflows = [];
    } finally {
      this.imageWorkflowBusy = false;
    }
  }

  async addComfyWorkflow(): Promise<void> {
    this.imageTestMessage = null;
    this.imageWorkflowBusy = true;
    try {
      const imported = await this.imageGenerationService.pickAndImportComfyWorkflow();
      if (!imported) return;
      await this.refreshComfyWorkflows(false);
      this.imageForm.patchValue({ comfyDefaultWorkflowId: imported.id });
      this.imageTestMessage = `Added workflow "${imported.name}".`;
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Failed to add ComfyUI workflow: ${error.message}` : 'Failed to add ComfyUI workflow');
    } finally {
      this.imageWorkflowBusy = false;
    }
  }

  async removeComfyWorkflow(): Promise<void> {
    const workflowId = this.imageForm.value.comfyDefaultWorkflowId?.trim();
    if (!workflowId) return;
    this.imageTestMessage = null;
    this.imageWorkflowBusy = true;
    try {
      await this.imageGenerationService.deleteComfyWorkflow(workflowId);
      this.imageForm.patchValue({ comfyDefaultWorkflowId: '' });
      await this.refreshComfyWorkflows(false);
      this.imageTestMessage = `Removed workflow "${workflowId.replace(/\.json$/i, '')}".`;
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Failed to remove ComfyUI workflow: ${error.message}` : 'Failed to remove ComfyUI workflow');
    } finally {
      this.imageWorkflowBusy = false;
    }
  }

  /** Tests connectivity/credentials for the selected cloud image provider. */
  async testCloudImageConnection(): Promise<void> {
    this.imageTesting = true;
    this.imageTestMessage = null;
    try {
      const candidate = this.buildImageSettings();
      const connection = await this.imageGenerationService.testConnection(candidate);
      if (!connection.success) {
        throw new Error(connection.error || 'Connection test failed');
      }
      const providerName =
        this.imageProviders.find((p) => p.id === candidate.provider)?.name || candidate.provider;
      this.imageTestMessage = `Connected to ${providerName}.`;
    } catch (error) {
      this.notifications.showError(error instanceof Error ? `Connection test failed: ${error.message}` : 'Connection test failed');
    } finally {
      this.imageTesting = false;
    }
  }

  getProviderHelp(): string {
    const provider = this.aiForm.get('provider')?.value;

    switch (provider) {
      case 'ollama':
        return 'Install Ollama from ollama.com, then run "ollama pull llama3.2" to download a model.';
      case 'lm-studio':
        return 'Install LM Studio from lmstudio.ai, download a model, and start the local server.';
      case 'openai':
        return 'Get an API key from platform.openai.com. Cloud provider - requires internet connection.';
      case 'anthropic':
        return 'Get an API key from console.anthropic.com. Cloud provider - requires internet connection.';
      default:
        return '';
    }
  }

  isLocalProvider(): boolean {
    const provider = this.aiForm.get('provider')?.value;
    return provider === 'ollama' || provider === 'lm-studio';
  }

  isCloudProvider(): boolean {
    const provider = this.aiForm.get('provider')?.value;
    return provider === 'openai' || provider === 'anthropic';
  }

  getFieldError(fieldName: string): string | null {
    const field = this.aiForm.get(fieldName);
    if (field && field.invalid && field.touched) {
      if (field.errors?.['required']) {
        return `${fieldName} is required`;
      }
      if (field.errors?.['min']) {
        return `${fieldName} must be at least ${field.errors['min'].min}`;
      }
      if (field.errors?.['max']) {
        return `${fieldName} must be at most ${field.errors['max'].max}`;
      }
    }
    return null;
  }

  hasAvailableModels(): boolean {
    return !!(this.testResult?.models && this.testResult.models.length > 0);
  }

  getAvailableModels(): string {
    return this.testResult?.models?.join(', ') || '';
  }
}
