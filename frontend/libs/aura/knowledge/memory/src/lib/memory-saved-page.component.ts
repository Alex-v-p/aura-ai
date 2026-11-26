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

@Component({ selector: 'aura-memory-page', standalone: true, imports: [A11yModule, DatePipe, FormsModule, RouterLink, RouterLinkActive], changeDetection: ChangeDetectionStrategy.OnPush, templateUrl: './memory-pages.component.html', styleUrl: './memory-pages.component.css' })
export class MemoryPageComponent {
  readonly store = inject(MemoryStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly agents = inject(AgentStore);
  readonly kinds = kinds;
  readonly statuses = statuses;
  readonly selectedId = signal<string | null>(null);
  readonly editing = signal(false);
  readonly creating = signal(false);
  readonly purgeOpen = signal(false);
  readonly lifecycleAction = signal<'disabled' | 'active' | 'archived' | null>(null);
  readonly purgePhrase = signal('');
  readonly relationTargetId = signal('');
  readonly relationAction = signal<'disputed' | 'superseded'>('disputed');
  readonly scopeType = signal<'user' | 'agent'>('user');
  readonly agentProfileId = signal('');
  readonly purgeOpenerId = signal<string | null>(null);
  readonly lifecycleOpenerId = signal<string | null>(null);
  readonly advancedFiltersOpen = signal(false);
  @ViewChild('advancedFilterToggle') private readonly advancedFilterToggle?: ElementRef<HTMLButtonElement>;
  @ViewChild('purgeCloseButton') private readonly purgeCloseButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('lifecycleCancelButton') private readonly lifecycleCancelButton?: ElementRef<HTMLButtonElement>;
  draftContent = '';
  draftReason = '';
  draftKind: MemoryKind = 'semantic';
  draftConfidence = 0.9;
  draftImportance = 0.5;
  draftHalfLife = 365;
  createContent = '';
  createKind: MemoryKind = 'semantic';
  createConfidence = 0.9;
  createImportance = 0.5;
  createHalfLife = 365;
  private readonly initialLoad: Promise<void>;
  private routeActionKey: string | null = null;
  private routeLoadKey: string | null = null;
  constructor() {
    effect(() => {
      if (this.store.resetEpoch() > 0) this.clearLocalState();
    });
    this.initialLoad = this.store.load();
    void this.store.loadConfigurationStatus();
    this.route.paramMap.subscribe((params) => { const id = params.get('id'); this.selectedId.set(id); if (id) void this.openRoute(id, this.route.snapshot.queryParamMap); else this.clearCollectionRoute(); });
    this.route.queryParamMap.subscribe((params) => { const id = this.selectedId(); if (id) void this.openRoute(id, params); else this.clearCollectionRoute(); });
  }
  select(id: string): void { this.selectedId.set(id); this.editing.set(false); this.purgePhrase.set(''); const summary = this.store.memories().items.find((item) => item.id === id); void this.router.navigate(['/memory', id], { queryParams: this.scopeQuery(summary?.scope) }); }
  setScopeFilter(value: string): void {
    const scopeType: MemoryCollectionScopeType | undefined = value === 'user' || value === 'agent' || value === 'all' ? value : undefined;
    void this.store.load(memoryScopeFilterChange(this.store.filters(), scopeType));
  }
  setAgentFilter(agentProfileId: string): void {
    void this.store.load(memoryAgentFilterChange(this.store.filters(), agentProfileId));
  }
  beginCreate(): void { this.creating.set(true); this.createContent = ''; this.scopeType.set('user'); this.agentProfileId.set(''); }
  cancelCreate(): void { this.creating.set(false); this.store.cancelCreateDraft(); }
  async saveCreate(): Promise<void> { if (!this.createContent.trim() || (this.scopeType() === 'agent' && !this.agentProfileId().trim())) return; const scope: MemoryScope = this.scopeType() === 'agent' ? { type: 'agent', agentProfileId: this.agentProfileId().trim() } : { type: 'user' }; if (await this.store.create({ content: this.createContent.trim(), kind: this.createKind, scope, confidence: this.createConfidence, importance: this.createImportance, halfLifeDays: this.createHalfLife })) { this.creating.set(false); } }
  beginCorrection(): void { const current = this.store.selected(); if (!current) return; this.draftContent = current.currentRevision.content; this.draftReason = ''; this.draftKind = current.currentRevision.kind; this.draftConfidence = current.currentRevision.confidence; this.draftImportance = current.currentRevision.importance; this.draftHalfLife = current.currentRevision.halfLifeDays; this.editing.set(true); }
  async saveCorrection(): Promise<void> { const current = this.store.selected(); if (!current || !this.draftContent.trim() || !this.draftReason.trim()) return; if (await this.store.correct(current.id, { content: this.draftContent.trim(), reason: this.draftReason.trim(), kind: this.draftKind, confidence: this.draftConfidence, importance: this.draftImportance, halfLifeDays: this.draftHalfLife, expectedVersion: current.version })) this.editing.set(false); }
  async changeStatus(status: MemoryLifecycleStatus): Promise<void> { await this.store.setStatus(status); }
  retryDetail(): void {
    const id = this.selectedId();
    if (!id) return;
    const params = this.route.snapshot.queryParamMap;
    const queryScope = this.scopeFromQuery(params);
    const summary = this.store.memories().items.find((item) => item.id === id);
    void this.store.loadDetail(id, queryScope ?? summary?.scope);
  }
  openLifecycle(status: 'disabled' | 'active' | 'archived', event?: Event): void { this.lifecycleOpenerId.set((event?.currentTarget as HTMLElement | null)?.id ?? null); this.lifecycleAction.set(status); queueMicrotask(() => this.lifecycleCancelButton?.nativeElement.focus()); }
  cancelLifecycle(): void { this.lifecycleAction.set(null); queueMicrotask(() => { const id = this.lifecycleOpenerId(); const opener = id ? document.getElementById(id) : null; opener?.focus(); }); }
  async confirmLifecycle(): Promise<void> { const action = this.lifecycleAction(); if (!action) return; if (await this.store.setStatus(action)) this.cancelLifecycle(); }
  async relate(): Promise<void> { if (!this.relationTargetId().trim()) return; await this.store.setStatus(this.relationAction(), this.relationTargetId().trim()); }
  openPurge(event: Event): void { this.purgeOpenerId.set((event.currentTarget as HTMLElement | null)?.id ?? null); this.purgePhrase.set(''); this.purgeOpen.set(true); queueMicrotask(() => this.purgeCloseButton?.nativeElement.focus()); }
  closePurge(): void { this.purgeOpen.set(false); this.purgePhrase.set(''); queueMicrotask(() => { const id = this.purgeOpenerId(); const opener = id ? document.getElementById(id) : null; opener?.focus(); }); }
  async purge(): Promise<void> { if (await this.store.purgeSelected(this.purgePhrase())) { this.selectedId.set(null); await this.router.navigate(['/memory']); } this.closePurge(); }
  scopeLabel(scope: MemoryScope): string { return scope.type === 'user' ? 'Shared with you' : `Private to agent ${scope.agentProfileId}`; }
  recencyLabel(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)); }
  relevance(detail: NonNullable<ReturnType<MemoryStore['selected']>>): string { return detail?.currentRelevance === undefined ? 'Not reported' : `${Math.round(detail.currentRelevance * 100)}%`; }
  scopeQuery(scope?: MemoryScope): Record<string, string> { return scope?.type === 'agent' ? { scopeType: 'agent', agentProfileId: scope.agentProfileId } : scope ? { scopeType: 'user' } : {}; }
  hasAdvancedFilters(): boolean { return hasMemoryAdvancedFilters(this.store.filters()); }
  isFirstUse(): boolean { const filters = this.store.filters(); return this.store.modelConfigurationMissing() && !this.store.loading() && !this.store.notice() && this.store.memories().items.length === 0 && !filters.q && !filters.agentProfileId && !filters.kind && !filters.status && !filters.provenanceType && filters.confidenceMin === undefined && !filters.createdFrom && !filters.createdTo && !filters.includeHistorical; }
  isFilteredEmpty(): boolean { const filters = this.store.filters(); return Boolean(filters.q || filters.agentProfileId || filters.kind || filters.status || filters.provenanceType || filters.confidenceMin !== undefined || filters.createdFrom || filters.createdTo || filters.includeHistorical); }
  toggleAdvancedFilters(event?: Event): void { if (event) { if ((event as KeyboardEvent).key !== 'Escape') return; event.preventDefault(); this.advancedFiltersOpen.set(false); queueMicrotask(() => this.advancedFilterToggle?.nativeElement.focus()); return; } this.advancedFiltersOpen.update((open) => !open); }
  private clearCollectionRoute(): void { this.routeLoadKey = null; this.routeActionKey = null; this.editing.set(false); this.lifecycleAction.set(null); this.purgeOpen.set(false); this.store.clearDetail(); }
  private clearLocalState(): void { this.selectedId.set(null); this.editing.set(false); this.creating.set(false); this.purgeOpen.set(false); this.lifecycleAction.set(null); this.purgePhrase.set(''); this.relationTargetId.set(''); this.relationAction.set('disputed'); this.scopeType.set('user'); this.agentProfileId.set(''); this.createContent = ''; this.createKind = 'semantic'; this.createConfidence = 0.9; this.createImportance = 0.5; this.createHalfLife = 365; this.draftContent = ''; this.draftReason = ''; this.draftKind = 'semantic'; this.draftConfidence = 0.9; this.draftImportance = 0.5; this.draftHalfLife = 365; this.advancedFiltersOpen.set(false); this.routeLoadKey = null; this.routeActionKey = null; }
  private async openRoute(id: string, params: ParamMap): Promise<void> {
    const routeLoadKey = `${id}:${params.get('scopeType') ?? ''}:${params.get('agentProfileId') ?? ''}:${params.get('action') ?? ''}`;
    if (this.routeLoadKey === routeLoadKey) return;
    this.routeLoadKey = routeLoadKey;
    await this.initialLoad;
    if (this.selectedId() !== id) return;
    const queryScope = this.scopeFromQuery(params);
    const summary = this.store.memories().items.find((item) => item.id === id);
    const detail = await this.store.loadDetail(id, queryScope ?? summary?.scope);
    const action = params.get('action');
    const actionKey = `${id}:${action ?? ''}`;
    if (!detail || !action || this.routeActionKey === actionKey) return;
    this.routeActionKey = actionKey;
    if (action === 'correct') this.beginCorrection();
    if (action === 'disable' && detail.status !== 'disabled') this.openLifecycle('disabled');
    if (action === 'reactivate' && detail.status === 'disabled') this.openLifecycle('active');
    if (action === 'archive' && detail.status !== 'archived') this.openLifecycle('archived');
  }
  private scopeFromQuery(params: ParamMap): MemoryScope | undefined {
    const type = params.get('scopeType');
    const agentProfileId = params.get('agentProfileId');
    if (type === 'agent' && agentProfileId) return { type: 'agent', agentProfileId };
    if (type === 'user') return { type: 'user' };
    return undefined;
  }
}
