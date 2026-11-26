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

@Component({ selector: 'aura-agent-memory-policy-page', standalone: true, imports: [DatePipe, DecimalPipe, FormsModule, RouterLink], changeDetection: ChangeDetectionStrategy.OnPush, templateUrl: './memory-policy.component.html', styleUrl: './memory-pages.component.css' })
export class AgentMemoryPolicyPageComponent {
  private readonly route = inject(ActivatedRoute);
  readonly store = inject(MemoryStore);
  agentId = '';
  private readonly defaults = defaultMemoryPolicySettings();
  recallMode: MemoryRecallMode = this.defaults.recallMode;
  automaticRecallThreshold = this.defaults.automaticRecallThreshold;
  sharedUserRead = this.defaults.sharedUserRead;
  currentAgentRead = this.defaults.currentAgentRead;
  sharedUserPromotion = this.defaults.sharedUserPromotion;
  fallbackThreshold = this.defaults.fallbackRelevanceThreshold;
  maxMemories = this.defaults.maxMemories;
  budgetFraction = this.defaults.contextBudgetFraction;
  fallbackAgents = this.defaults.fallbackAgentProfileIds.join(', ');
  private hydratedPolicyId: string | null = null;
  constructor() {
    effect(() => {
      if (this.store.resetEpoch() > 0) this.clearLocalState();
    });
    effect(() => {
      const attachedId = this.store.attachedPolicyRevisionId();
      const attached = this.store.policies().find((policy) => policy.id === attachedId);
      if (attached && attached.id !== this.hydratedPolicyId) this.hydrate(attached);
    });
    this.route.paramMap.subscribe((params) => {
      const nextAgentId = params.get('id') ?? '';
      if (nextAgentId === this.agentId) return;
      this.agentId = nextAgentId;
      this.clearLocalState();
      if (this.agentId) void this.store.loadPolicies(this.agentId);
    });
  }
  async create(): Promise<void> {
    if (!this.valid()) return;
    await this.store.createPolicy(this.agentId, { recallMode: this.recallMode, automaticRecallThreshold: this.automaticRecallThreshold, sharedUserRead: this.sharedUserRead, currentAgentRead: this.currentAgentRead, sharedUserPromotion: this.sharedUserPromotion, fallbackRelevanceThreshold: this.fallbackThreshold, maxMemories: this.maxMemories, contextBudgetFraction: this.budgetFraction, fallbackAgentProfileIds: this.fallbackAgents.split(',').map((id) => id.trim()).filter(Boolean), expectedRevision: this.store.policies().at(-1)?.revision ?? 0 });
  }
  async attach(policy: AgentMemoryPolicy): Promise<void> { await this.store.attachPolicy(this.agentId, policy.id); }
  valid(): boolean { return this.automaticRecallThreshold >= 0 && this.automaticRecallThreshold <= 1 && this.fallbackThreshold >= 0 && this.fallbackThreshold <= 1 && this.maxMemories >= 1 && this.maxMemories <= 8 && this.budgetFraction > 0 && this.budgetFraction <= 0.2; }
  private clearLocalState(): void { const defaults = defaultMemoryPolicySettings(); this.hydratedPolicyId = null; this.recallMode = defaults.recallMode; this.automaticRecallThreshold = defaults.automaticRecallThreshold; this.sharedUserRead = defaults.sharedUserRead; this.currentAgentRead = defaults.currentAgentRead; this.sharedUserPromotion = defaults.sharedUserPromotion; this.fallbackThreshold = defaults.fallbackRelevanceThreshold; this.maxMemories = defaults.maxMemories; this.budgetFraction = defaults.contextBudgetFraction; this.fallbackAgents = defaults.fallbackAgentProfileIds.join(', '); }
  private hydrate(policy: AgentMemoryPolicy): void {
    const settings = hydratedMemoryPolicySettings(policy);
    this.hydratedPolicyId = policy.id;
    this.recallMode = settings.recallMode;
    this.automaticRecallThreshold = settings.automaticRecallThreshold;
    this.sharedUserRead = settings.sharedUserRead;
    this.currentAgentRead = settings.currentAgentRead;
    this.sharedUserPromotion = settings.sharedUserPromotion;
    this.fallbackThreshold = settings.fallbackRelevanceThreshold;
    this.maxMemories = settings.maxMemories;
    this.budgetFraction = settings.contextBudgetFraction;
    this.fallbackAgents = settings.fallbackAgentProfileIds.join(', ');
  }
}
