import { ChangeDetectionStrategy, Component, Input, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { DurableTaskDetail, ResearchActivity } from '@aura/aura-api-client';
import { ButtonComponent, IconComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';
import { ConversationResearchActivityApi } from '../../conversation-research-activity-api';
import { RESEARCH_STATE_LABEL, researchCardMessage, researchCardState, type ResearchCardState } from './thread-copy';

const POLL_MS = 5000;

/** CHAT-10: the research activity card under an answer. Polls the task while it runs. */
@Component({
  selector: 'aura-chat-research-card',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="research" [attr.aria-labelledby]="headingId()">
      <span class="research-icon" aria-hidden="true"><aura-icon name="search" [size]="18" /></span>
      <div class="research-body">
        <div class="research-head">
          <h3 class="research-title" [id]="headingId()">{{ title() }}</h3>
          <aura-pill [tone]="tone()">{{ stateLabel() }}</aura-pill>
        </div>
        <p class="research-message">{{ message() }}</p>
        <div class="research-actions">
          @if (state() === 'finished' && reportId(); as artifactId) {
            <a auraButton variant="primary" size="sm" [routerLink]="['/artifacts', artifactId]">Open report</a>
          }
          @if (state() !== 'cant-start') {
            <a auraButton variant="ghost" size="sm" [routerLink]="researchLink()">Open research</a>
          } @else {
            <a auraButton variant="ghost" size="sm" routerLink="/agents">Change what the assistant can use</a>
          }
        </div>
      </div>
      <span class="sr-only" aria-live="polite" aria-atomic="true">{{ announcement() }}</span>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .research { display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface); }
    .research-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 32px; height: 32px; border-radius: var(--r-sm); background: var(--accent-subtle); color: var(--accent-text); }
    .research-body { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; flex: 1; }
    .research-head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
    .research-title { margin: 0; font: var(--text-label); color: var(--text); overflow-wrap: anywhere; }
    .research-message { margin: 0; font: var(--text-meta); color: var(--text-muted); }
    .research-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  `],
})
export class ChatResearchCardComponent implements OnDestroy {
  // Decorator inputs (not signal inputs) so the component also binds in JIT component tests.
  @Input({ required: true }) set activity(value: ResearchActivity) { this.activityValue.set(value); }
  readonly activityValue = signal<ResearchActivity>({ taskRef: { taskId: '' }, mode: 'standard', admissionState: 'admitted' } as unknown as ResearchActivity);
  private readonly api = inject(ConversationResearchActivityApi);
  readonly task = signal<DurableTaskDetail | null>(null);
  readonly unavailable = signal(false);
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly headingId = computed(() => `research-${this.activityValue().taskRef.taskId}`);
  readonly state = computed<ResearchCardState>(() => researchCardState(this.task(), this.activityValue().admissionState === 'rejected', this.unavailable()));
  readonly stateLabel = computed(() => RESEARCH_STATE_LABEL[this.state()]);
  readonly message = computed(() => researchCardMessage(this.state(), this.task()));
  readonly title = computed(() => {
    const label = this.task()?.displayLabel?.trim();
    return label ? `Research: ${label}` : 'Research';
  });
  readonly reportId = computed(() => this.task()?.artifactRefs[0]?.artifactId ?? null);
  readonly researchLink = computed(() => {
    const task = this.task();
    return task?.sourceKind === 'research' ? ['/research', task.sourceId] : ['/tasks', this.activityValue().taskRef.taskId];
  });
  readonly tone = computed<AuraPillTone>(() => {
    const state = this.state();
    return state === 'finished' ? 'success' : state === 'failed' ? 'danger' : state === 'cant-start' ? 'warning' : state === 'running' || state === 'background' ? 'info' : 'neutral';
  });
  readonly announcement = computed(() => {
    const state = this.state();
    return state === 'finished' ? 'Research finished.' : state === 'failed' ? "Research couldn't finish." : state === 'stopped' ? 'Research stopped.' : '';
  });

  constructor() {
    effect(() => {
      const taskId = this.activityValue().taskRef.taskId;
      untracked(() => this.start(taskId));
    });
  }

  ngOnDestroy(): void { this.clearTimer(); this.generation += 1; }

  private start(taskId: string): void {
    this.clearTimer();
    this.generation += 1;
    this.task.set(null);
    this.unavailable.set(false);
    if (!taskId || this.activityValue().admissionState === 'rejected') return;
    this.refresh(taskId, this.generation);
  }

  private refresh(taskId: string, generation: number): void {
    this.api.getTask(taskId).then((snapshot) => {
      if (generation !== this.generation || snapshot.id !== taskId) return;
      this.task.set(snapshot);
      this.unavailable.set(false);
      if (snapshot.status === 'queued' || snapshot.status === 'running' || snapshot.status === 'waiting') this.timer = setTimeout(() => this.refresh(taskId, generation), POLL_MS);
    }).catch(() => { if (generation === this.generation) this.unavailable.set(true); });
  }

  private clearTimer(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; }
}
