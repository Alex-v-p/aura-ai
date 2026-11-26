import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AgentDraft, AgentProfile, AgentRevision, AgentStatus } from './agent-models';
import { AgentStore } from './agent-store';
import { PersonaStore } from '@aura/aura/interaction/personas';
import { ToolPolicyStore } from './tool-policy-store';

const blankDraft = (): AgentDraft => ({ displayName: '', purpose: '', behavioralInstructions: '', personaRevisionId: '' });
const defaultMemoryPolicy = (): NonNullable<AgentDraft['initialMemoryPolicy']> => ({ recallMode: 'automatic', sharedUserRead: true, currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: 0.7, maxMemories: 8, contextBudgetFraction: 0.15, fallbackAgentProfileIds: [] });
const effectiveMemoryLabel = (draft: Pick<AgentDraft, 'initialMemoryPolicy'>): string => draft.initialMemoryPolicy ? 'Automatic recall of authorized memories' : 'No automatic recall';

@Component({ selector: 'aura-agent-list-page', standalone: true, imports: [RouterLink], changeDetection: ChangeDetectionStrategy.OnPush, template: `
  <section class="feature-page" data-feature-root><header class="feature-heading"><div><p class="eyebrow">Personalize · mission control</p><h1>Agents</h1><p class="lede">Focused configurations for the way Aura helps you think and act.</p></div>@if (!store.loadFailed()) { <a class="primary-button" routerLink="/agents/new">Create agent</a> }</header>
 @if (!store.loadFailed() && !store.loading()) { <div class="page-intro"><span class="count">{{ store.agents().length }} {{ store.agents().length === 1 ? 'agent' : 'agents' }}</span><p>Each agent has an immutable revision history. Technical policy details stay available when you need them.</p></div> } @if (store.loadFailed()) { <p class="notice" role="alert">{{ store.notice() }}</p><section class="state-panel"><strong>Agents are unavailable</strong><span>We could not confirm the current library. Your data has not been changed.</span><button class="secondary-button" type="button" (click)="store.load()">Try again</button></section> }
  @else if (store.loading()) { <p class="state-panel" role="status" aria-live="polite"><strong>Loading your agents</strong><span>Gathering the latest configurations…</span></p> }
  @else if (store.agents().length === 0) { <section class="state-panel empty-state"><strong>No agents yet</strong><span>Create one to give a conversation a focused purpose.</span><a class="primary-button" routerLink="/agents/new">Create your first agent</a></section> }
  @else { <div class="card-grid" aria-label="Agent library">@for (agent of store.agents(); track agent.id) { <a class="feature-card" [routerLink]="['/agents', agent.id]"><div class="card-top"><span class="status" [class.disabled]="agent.status === 'disabled'">{{ agent.status === 'active' ? 'Active' : 'Disabled' }}</span><span class="revision">Revision {{ agent.revisions.at(-1)?.revision }}</span></div><h2>{{ agent.displayName }}</h2><p>{{ agent.revisions.at(-1)?.purpose }}</p><div class="card-meta"><span>{{ personaName(agent.revisions.at(-1)?.personaRevisionId) }}</span><span>{{ agent.revisions.length }} {{ agent.revisions.length === 1 ? 'revision' : 'revisions' }}</span></div><span class="card-link">Open workspace <span aria-hidden="true">→</span></span></a> }</div> }
  </section>`, styleUrl: './agent-pages.component.css' })
export class AgentListPageComponent { readonly store = inject(AgentStore); readonly personaStore = inject(PersonaStore); personaName(id: string | undefined): string { if (this.personaStore.loading()) return 'Loading persona…'; if (this.personaStore.loadFailed()) return 'Persona unavailable'; return this.personaStore.personas().flatMap((persona) => persona.revisions).find((revision) => revision.id === id)?.displayName ?? 'Persona unavailable'; } }
