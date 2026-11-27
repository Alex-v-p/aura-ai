import { ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemoryActivity } from '@aura/aura-api-client';
import { AuraPreferencesService, IconButtonComponent, IconComponent } from '@aura/shared/ui';
import { ConversationStore, visibleMemoryActivities, type ConversationTurn } from '../../conversation-store';
import { memoryActionLabel, memoryLine, memoryLineText, memoryScopeText } from './thread-copy';

const VISIBLE_MEMORIES = 4;

/** CHAT-12: "Used 1 memory · Why?" under an answer, with what Aura remembered one click away. */
@Component({
  selector: 'aura-chat-memory-line',
  standalone: true,
  imports: [RouterLink, IconButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (activities().length) {
      <p class="mem">
        <aura-icon name="brain" [size]="14" />
        <span>{{ lineText() }}</span>
        <span aria-hidden="true">·</span>
        <button #whyButton type="button" class="link-button" aria-haspopup="dialog" [attr.aria-expanded]="open()" [attr.aria-controls]="panelId()" (click)="toggle()">Why?</button>
      </p>
      @if (open()) {
        <section class="mem-panel" role="dialog" aria-modal="false" [id]="panelId()" [attr.aria-labelledby]="panelId() + '-title'" (keydown.escape)="close()">
          <div class="mem-head">
            <h3 class="mem-title" [id]="panelId() + '-title'">What Aura remembered</h3>
            <button #closeButton auraIconButton icon="x" size="sm" type="button" aria-label="Close what Aura remembered" (click)="close()"></button>
          </div>
          @if (loadError()) {
            <div class="mem-error" role="alert">
              <p>Couldn't load what Aura remembered. The answer itself isn't affected.</p>
              <button type="button" class="link-button" (click)="load()">Try again</button>
            </div>
          }
          <ul class="mem-list">
            @for (activity of visibleActivities(); track activity.id) {
              <li class="mem-row">
                <div class="mem-row-main">
                  <span class="mem-content">{{ content(activity) }}</span>
                  <span class="mem-meta">{{ actionLabel(activity) }}@if (scope(activity)) { · {{ scope(activity) }} }</span>
                </div>
                <div class="mem-actions">
                  @if (activity.memoryId) {
                    <a class="link-button" [routerLink]="['/memory', activity.memoryId]" (click)="close(false)">Open</a>
                    <a class="link-button" [routerLink]="['/memory', activity.memoryId]" [queryParams]="{ action: 'correct' }" (click)="close(false)">Correct</a>
                    <a class="link-button" [routerLink]="['/memory', activity.memoryId]" [queryParams]="{ action: 'disable' }" (click)="close(false)">Turn off</a>
                  }
                  @if (activity.candidateId && !activity.memoryId) {
                    <a class="link-button" routerLink="/memory/candidates" [queryParams]="{ candidateId: activity.candidateId }" (click)="close(false)">Review suggestion</a>
                  }
                </div>
                @if (preferences.showTechnicalDetails()) {
                  <details class="mem-advanced">
                    <summary>Advanced</summary>
                    <dl>
                      <dt>Status</dt><dd>{{ activity.status }}</dd>
                      <dt>Record</dt><dd class="mono">{{ activity.memoryId ?? activity.candidateId ?? 'none' }}</dd>
                      <dt>Saved</dt><dd>{{ activity.reconciliationStatus }}</dd>
                    </dl>
                  </details>
                }
              </li>
            }
          </ul>
          <p class="mem-foot">
            {{ activities().length }} {{ activities().length === 1 ? 'memory' : 'memories' }} ·
            <a class="link-button" routerLink="/memory" (click)="close(false)">Manage memory</a>
          </p>
        </section>
      }
    }
  `,
  styles: [`
    :host { display: block; position: relative; }
    .mem { margin: 0; display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); font: var(--text-meta); color: var(--text-muted); }
    .link-button { display: inline-flex; align-items: center; min-height: 24px; padding: 2px var(--space-1); border: 0; border-radius: var(--r-sm); background: none; font: var(--text-meta); color: var(--accent-text); cursor: pointer; text-decoration: none; }
    .link-button:hover { background: var(--surface-subtle); }
    .mem-panel { margin-top: var(--space-2); padding: var(--space-3) var(--space-4); border: 1px solid var(--border); border-radius: var(--r-md); background: var(--surface-raised); box-shadow: var(--shadow-md); max-width: 460px; display: flex; flex-direction: column; gap: var(--space-2); }
    .mem-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .mem-title { margin: 0; font: var(--text-label); color: var(--text); }
    .mem-error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font: var(--text-meta); color: var(--danger-text); }
    .mem-error p { margin: 0; }
    .mem-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); max-height: 320px; overflow: auto; }
    .mem-row { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-2) 0; border-top: 1px solid var(--border); }
    .mem-row:first-child { border-top: 0; }
    .mem-row-main { display: flex; flex-direction: column; gap: 2px; }
    .mem-content { font: var(--text-body); color: var(--text); overflow-wrap: anywhere; }
    .mem-meta, .mem-foot { margin: 0; font: var(--text-meta); color: var(--text-muted); }
    .mem-actions { display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .mem-advanced summary { cursor: pointer; font: var(--text-meta); color: var(--text-muted); }
    .mem-advanced dl { display: grid; grid-template-columns: auto 1fr; gap: 2px var(--space-3); margin: var(--space-1) 0 0; font: var(--text-meta); }
    .mem-advanced dd { margin: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    @media (pointer: coarse) { .link-button { min-height: 44px; } }
  `],
})
export class ChatMemoryLineComponent {
  // Decorator input and queries (not signal ones) so the component also works in JIT component tests.
  @Input({ required: true }) set turn(value: ConversationTurn) { this.turnValue.set(value); }
  readonly turnValue = signal<ConversationTurn>({ id: '', role: 'assistant', text: '' });
  private readonly store = inject(ConversationStore);
  readonly preferences = inject(AuraPreferencesService);
  readonly open = signal(false);
  @ViewChild('whyButton') private whyButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('closeButton', { read: ElementRef }) private closeButton?: ElementRef<HTMLButtonElement>;

  readonly activities = computed(() => visibleMemoryActivities(this.turnValue().memoryActivities ?? []));
  readonly lineText = computed(() => memoryLineText(memoryLine(this.activities())));
  readonly visibleActivities = computed(() => this.activities().slice(0, VISIBLE_MEMORIES));
  readonly panelId = computed(() => `memory-${this.turnValue().id}`);
  readonly loadError = computed(() => this.activities().some((activity) => this.store.memoryPopupError(activity.id)));
  readonly actionLabel = memoryActionLabel;
  readonly scope = memoryScopeText;

  toggle(): void { if (this.open()) this.close(); else { this.open.set(true); this.load(); setTimeout(() => this.closeButton?.nativeElement.focus()); } }
  close(returnFocus = true): void { this.open.set(false); if (returnFocus) setTimeout(() => this.whyButton?.nativeElement.focus()); }
  load(): void { void this.store.loadMemoryPopup(this.turnValue().id); }

  content(activity: MemoryActivity): string {
    const record = this.store.memoryPopupRecord(activity.id);
    if (record?.kind === 'memory') return record.detail.currentRevision.content;
    if (record?.kind === 'candidate' && record.detail.content) return record.detail.content;
    if (this.store.memoryPopupIsLoading(activity.id)) return 'Loading…';
    return activity.reconciliationStatus === 'pending' ? 'Still being saved' : 'A memory';
  }
}
