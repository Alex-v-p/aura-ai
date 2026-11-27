import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '@aura/shared/ui';
import type { ConversationTurn, ConversationWebCitation } from '../../conversation-store';
import { citationLocator, webHost } from './thread-copy';

const VISIBLE_WEB_SOURCES = 5;

/** CHAT-09: files, web sources and research results under an answer. */
@Component({
  selector: 'aura-chat-sources',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (files().length) {
      <section class="group" aria-label="From your files">
        <p class="group-label">From your files</p>
        <ul class="chips">
          @for (citation of files(); track citation.documentId + ':' + citation.locator; let i = $index) {
            <li>
              <a class="chip" [routerLink]="['/documents', citation.documentId]" [attr.aria-label]="'Open ' + citation.displayLabel + ', ' + locator(citation)" (click)="focusDestination()" [title]="citation.displayLabel + ' · ' + locator(citation)">
                <span class="cite" aria-hidden="true">{{ i + 1 }}</span><span class="chip-text">{{ citation.displayLabel }}</span>
              </a>
            </li>
          }
        </ul>
      </section>
    }
    @if (web().length) {
      <section class="group" aria-label="From the web">
        <p class="group-label">From the web</p>
        <ul class="web">
          @for (citation of visibleWeb(); track citation.sourceId) {
            <li>
              @if (citation.kind === 'web') {
                <a class="web-row" [href]="citation.url" target="_blank" rel="noreferrer noopener" [attr.aria-label]="webLabel(citation)">
                  <span class="web-title">{{ citation.label }}</span>
                  @if (citation.locator) { <span class="web-locator">{{ citation.locator }}</span> }
                  <span class="web-host">{{ host(citation) }} <aura-icon name="external-link" [size]="12" /></span>
                </a>
              } @else {
                <span class="web-row is-gone"><span class="web-title">Source no longer available</span><span class="web-host">removed from Research</span></span>
              }
            </li>
          }
        </ul>
        @if (hiddenWeb() > 0) {
          <button type="button" class="link-button" (click)="showAllWeb.set(true)">Show {{ hiddenWeb() }} more {{ hiddenWeb() === 1 ? 'source' : 'sources' }}</button>
        }
      </section>
    }
    @if (turnValue().taskRefs?.length || turnValue().artifactRefs?.length) {
      <section class="group" aria-label="Research results">
        <p class="group-label">Research results</p>
        <div class="results">
          @for (reference of turnValue().taskRefs ?? []; track reference.taskId; let i = $index, count = $count) {
            <a class="link-button" [routerLink]="['/tasks', reference.taskId]" [attr.aria-label]="resultLabel('Open research', i, count)" (click)="focusDestination()">Open research</a>
          }
          @for (reference of turnValue().artifactRefs ?? []; track reference.artifactId; let i = $index, count = $count) {
            <a class="link-button" [routerLink]="['/artifacts', reference.artifactId]" [attr.aria-label]="resultLabel('Open report', i, count)" (click)="focusDestination()">Open report</a>
          }
        </div>
      </section>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); }
    :host:empty { display: none; }
    .group { display: flex; flex-direction: column; gap: var(--space-2); }
    .group-label { margin: 0; font: var(--text-nav-section); color: var(--text-muted); }
    .chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .chip { display: inline-flex; align-items: center; gap: var(--space-2); max-width: 260px; min-height: 32px; padding: 0 var(--space-3) 0 var(--space-1); border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text); text-decoration: none; font: var(--text-meta); }
    .chip:hover { background: var(--surface-subtle); }
    .chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cite { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 4px; border-radius: 6px; background: var(--accent-subtle); color: var(--accent-text); font-size: 11px; font-weight: 700; }
    .web { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
    .web-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-2); min-height: 32px; padding: var(--space-1) var(--space-2); border-radius: var(--r-sm); color: var(--text); text-decoration: none; font: var(--text-meta); }
    a.web-row:hover { background: var(--surface-subtle); }
    .web-title { overflow-wrap: anywhere; }
    .web-locator { color: var(--text-muted); }
    .web-host { color: var(--text-muted); display: inline-flex; align-items: center; gap: 4px; }
    .is-gone .web-title { color: var(--text-muted); }
    .results { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .link-button { align-self: flex-start; display: inline-flex; align-items: center; min-height: 24px; padding: 2px var(--space-1); border: 0; border-radius: var(--r-sm); background: none; font: var(--text-meta); color: var(--accent-text); cursor: pointer; text-decoration: none; }
    .link-button:hover { background: var(--surface-subtle); }
    @media (pointer: coarse) { .link-button, .chip, .web-row { min-height: 44px; } }
  `],
})
export class ChatSourcesComponent {
  // Decorator input (not a signal input) so the component also binds in JIT component tests.
  @Input({ required: true }) set turn(value: ConversationTurn) { this.turnValue.set(value); }
  readonly turnValue = signal<ConversationTurn>({ id: '', role: 'assistant', text: '' });
  readonly showAllWeb = signal(false);
  readonly files = computed(() => this.turnValue().citations ?? []);
  readonly web = computed(() => this.turnValue().webCitations ?? []);
  readonly visibleWeb = computed(() => this.showAllWeb() ? this.web() : this.web().slice(0, VISIBLE_WEB_SOURCES));
  readonly hiddenWeb = computed(() => this.web().length - this.visibleWeb().length);
  readonly locator = citationLocator;
  readonly host = webHost;

  /** Several "Open report" links read the same, so each gets its place in the list (WCAG 2.4.4). Refs carry no title yet. */
  resultLabel(text: string, index: number, count: number): string | null {
    return count > 1 ? `${text} ${index + 1} of ${count}` : null;
  }

  webLabel(citation: ConversationWebCitation): string {
    if (citation.kind !== 'web') return citation.label;
    return `${citation.label}${citation.locator ? `, ${citation.locator}` : ''}, opens in a new tab`;
  }

  /** Route activation can replace the thread before the browser picks a new focus target, so focus the destination heading. */
  focusDestination(): void {
    if (typeof document === 'undefined') return;
    const focus = (): void => {
      const target = document.getElementById('detail-heading') ?? document.getElementById('main-content');
      if (!(target instanceof HTMLElement)) return;
      if (target.id === 'detail-heading') target.tabIndex = -1;
      target.focus();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    else setTimeout(focus, 0);
  }
}
