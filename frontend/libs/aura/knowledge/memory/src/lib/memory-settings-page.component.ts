import { ChangeDetectionStrategy, Component, effect, ElementRef, inject, signal, ViewChild } from '@angular/core';
import { DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive, type ParamMap } from '@angular/router';
import type { AgentMemoryPolicy, MemoryCandidateAction, MemoryCandidateEdit, MemoryCandidateSummary, MemoryCollectionScopeType, MemoryKind, MemoryLifecycleStatus, MemoryRecallMode, MemoryScope } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { canSaveMemoryConfiguration, defaultMemoryPolicySettings, hasMemoryAdvancedFilters, hydratedMemoryModelIds, hydratedMemoryPolicySettings, isActionableReviewCandidate, isSelectableMemoryModel, memoryAgentFilterChange, memoryScopeFilterChange, recommendedMemoryModelId } from './memory-models';
import { MemoryStore } from './memory-store';

const kinds: ReadonlyArray<MemoryKind> = ['episodic', 'semantic', 'procedural', 'preference', 'system'];
const statuses: ReadonlyArray<MemoryLifecycleStatus> = ['active', 'dormant', 'archived', 'disabled', 'disputed', 'superseded'];
const approvalActions: ReadonlyArray<Exclude<MemoryCandidateAction, 'ignore' | 'review'>> = ['create', 'reinforce', 'supersede', 'dispute'];

@Component({ selector: 'aura-memory-settings-page', standalone: true, imports: [DatePipe, FormsModule, RouterLink], changeDetection: ChangeDetectionStrategy.OnPush, templateUrl: './memory-settings.component.html', styleUrl: './memory-pages.component.css' })
export class MemorySettingsPageComponent {
  readonly store = inject(MemoryStore);
  extractionModelId = '';
  embeddingModelId = '';
  confirmSetup = false;
  private readonly initialResetEpoch = this.store.resetEpoch();
  constructor() { effect(() => { if (this.store.resetEpoch() !== this.initialResetEpoch) this.clearLocalState(); }); void this.initialize(); }
  async initialize(): Promise<void> { await this.store.loadSettings(); this.hydrateSelections(); }
  inventory(capability: 'structured_output' | 'embedding') { return this.store.modelInventory()?.models.filter((model) => isSelectableMemoryModel(model) && model.capabilities.includes(capability)) ?? []; }
  recommended(capability: 'structured_output' | 'embedding'): string | null { return recommendedMemoryModelId(capability, this.store.modelInventory()?.models ?? []); }
  isRecommended(modelId: string, capability: 'structured_output' | 'embedding'): boolean { return modelId === this.recommended(capability) && (capability === 'structured_output' ? modelId === 'qwen3:8b' : modelId === 'qwen3-embedding:4b'); }
  async retry(): Promise<void> { await this.initialize(); }
  private hydrateSelections(): void {
    const selections = hydratedMemoryModelIds(this.store.modelConfiguration(), this.store.modelInventory()?.models ?? []);
    this.extractionModelId = selections.extractionModelId;
    this.embeddingModelId = selections.embeddingModelId;
  }
  private clearLocalState(): void { this.extractionModelId = ''; this.embeddingModelId = ''; this.confirmSetup = false; }
  async save(): Promise<void> { if (!canSaveMemoryConfiguration(this.store.modelConfigurationMissing(), this.confirmSetup)) return; if (this.extractionModelId && this.embeddingModelId) await this.store.saveSettings(this.extractionModelId, this.embeddingModelId); }
  async resume(): Promise<void> { await this.store.resumeReindex(); }
}
