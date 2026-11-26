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

@Component({ selector: 'aura-memory-candidates-page', standalone: true, imports: [DatePipe, PercentPipe, FormsModule, RouterLink], changeDetection: ChangeDetectionStrategy.OnPush, templateUrl: './memory-candidates.component.html', styleUrl: './memory-pages.component.css' })
export class MemoryCandidatesPageComponent {
  readonly store = inject(MemoryStore);
  readonly agents = inject(AgentStore);
  private readonly route = inject(ActivatedRoute);
  readonly kinds = kinds;
  readonly approvalActions = approvalActions;
  readonly editing = signal(false);
  readonly rejectReason = signal('');
  readonly edit = signal<MemoryCandidateEdit | null>(null);
  draftAction: MemoryCandidateAction = 'create';
  draftKind: MemoryKind = 'semantic';
  draftScopeType: 'user' | 'agent' = 'user';
  draftAgentProfileId = '';
  draftValidTo: string | null = null;
  draftRelatedMemoryId: string | null = null;
  constructor() {
    effect(() => { if (this.store.resetEpoch() > 0) this.clearLocalState(); });
    effect(() => { this.store.candidateQueueGeneration(); this.clearLocalState(); });
    void this.store.loadCandidates();
    this.route.queryParamMap.subscribe((params) => { const candidateId = params.get('candidateId'); if (candidateId && this.store.candidate()?.id !== candidateId) void this.store.loadCandidate(candidateId); else if (!candidateId) { this.clearLocalState(); this.store.clearCandidateDetail(); } });
  }
  select(id: string): void { this.editing.set(false); this.rejectReason.set(''); void this.store.loadCandidate(id); }
  async retryCandidates(): Promise<void> { await this.store.loadCandidates(); }
  retryCandidate(): void {
    const candidateId = this.route.snapshot.queryParamMap.get('candidateId');
    if (candidateId) void this.store.loadCandidate(candidateId);
  }
  beginEdit(): void {
    const candidate = this.store.candidate();
    if (!candidate?.content?.trim()) return;
    const action = this.approvalAction(candidate.action);
    const kind = candidate.kind ?? 'semantic';
    const scope = candidate.scope ?? { type: 'user' as const };
    const importance = candidate.importance ?? 0.5;
    const halfLifeDays = candidate.halfLifeDays ?? 30;
    this.edit.set({ content: candidate.content, action, kind, scope, confidence: candidate.confidence, importance, halfLifeDays, validTo: candidate.validTo, relatedMemoryId: candidate.relatedMemoryId });
    this.draftAction = action;
    this.draftKind = kind;
    this.draftScopeType = scope.type;
    this.draftAgentProfileId = scope.type === 'agent' ? scope.agentProfileId : '';
    this.draftValidTo = candidate.validTo;
    this.draftRelatedMemoryId = candidate.relatedMemoryId;
    this.editing.set(true);
  }
  async approve(): Promise<void> {
    const candidate = this.store.candidate();
    if (!candidate?.content?.trim()) return;
    const edit = this.edit();
    if (this.editing() && (!edit || !edit.content.trim() || edit.confidence < 0 || edit.confidence > 1 || edit.importance < 0 || edit.importance > 1 || edit.halfLifeDays < 0.25 || edit.halfLifeDays > 3650 || (this.draftScopeType === 'agent' && !this.draftAgentProfileId.trim()))) return;
    const approved: MemoryCandidateEdit | undefined = this.editing() && edit
      ? { ...edit, action: this.draftAction, kind: this.draftKind, scope: this.draftScopeType === 'agent' ? { type: 'agent' as const, agentProfileId: this.draftAgentProfileId.trim() } : { type: 'user' as const }, validTo: this.draftValidTo, relatedMemoryId: this.draftRelatedMemoryId }
      : undefined;
    if (await this.store.approveCandidate(approved)) this.editing.set(false);
  }
  async reject(): Promise<void> { if (this.rejectReason().trim()) await this.store.rejectCandidate(this.rejectReason()); }
  /**
   * A null candidate body is a defensive diagnostic, never owner content
   * hidden by the API. Keep the fallback explicit so old invalid-provider
   * rows cannot suggest that an actionable review is waiting.
   */
  candidateContent(candidate: MemoryCandidateSummary): string {
    const content = candidate.content?.trim();
    return content || this.candidateDiagnostic(candidate);
  }
  candidateDiagnostic(candidate: MemoryCandidateSummary): string {
    const reason = candidate.decisionReason?.toLowerCase() ?? '';
    if (reason.includes('invalid_provider_output') || reason.includes('malformed') || reason.includes('incomplete')) return 'Aura could not produce a complete memory proposal; this diagnostic is not reviewable.';
    if (reason.includes('missing_content') || reason.includes('empty_content')) return 'Aura did not provide memory content for this proposal.';
    return candidate.state === 'review' ? 'This review proposal has no actionable content.' : 'No memory content was retained for this diagnostic.';
  }
  isCandidateActionable(candidate: MemoryCandidateSummary): boolean { return candidate.state === 'review' && isActionableReviewCandidate(candidate); }
  candidateScope(candidate: NonNullable<ReturnType<MemoryStore['candidate']>>): string { const scope = candidate.scope; return !scope ? 'Unclassified' : scope.type === 'user' ? 'Shared user' : `Agent ${scope.agentProfileId}`; }
  candidateAction(candidate: { readonly action: MemoryCandidateAction }): string { return this.approvalAction(candidate.action); }
  private clearLocalState(): void { this.editing.set(false); this.rejectReason.set(''); this.edit.set(null); this.draftAction = 'create'; this.draftKind = 'semantic'; this.draftScopeType = 'user'; this.draftAgentProfileId = ''; this.draftValidTo = null; this.draftRelatedMemoryId = null; }
  private approvalAction(action: MemoryCandidateAction): Exclude<MemoryCandidateAction, 'ignore' | 'review'> { return action === 'ignore' || action === 'review' ? 'create' : action; }
}
