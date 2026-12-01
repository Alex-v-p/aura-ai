import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ConversationTurn, ConversationWebCitation, DocumentCitation } from '../../conversation-store';
import { fileCitationKey, uniqueWebCitations, webCitationKey } from './chat-citations';
import { citationLocator, webHost } from './thread-copy';

const VISIBLE_WEB_SOURCES = 5;

/**
 * CHAT-09: files, web sources and research results under an answer. Each file and web source is a
 * numbered button that opens the sources panel at that source (`openSource` emits its key, the same
 * keys `chatCitationSources` builds). Web pages are opened from the panel, not from here.
 */
@Component({
  selector: 'aura-chat-sources',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (files().length) {
      <section class="group" aria-label="From your files">
        <p class="group-label">From your files</p>
        <ul class="chips">
          @for (citation of files(); track fileKey(citation); let i = $index) {
            <li>
              <button type="button" class="chip" aria-haspopup="dialog" [class.is-on]="isOn(fileKey(citation))" [attr.aria-expanded]="isOn(fileKey(citation)) ? 'true' : null" [attr.aria-label]="fileLabel(citation, i + 1)" [title]="citation.displayLabel + ' · ' + locator(citation)" (click)="openSource.emit(fileKey(citation))">
                <span class="cite" aria-hidden="true">{{ i + 1 }}</span><span class="chip-text">{{ citation.displayLabel }}</span>
              </button>
            </li>
          }
        </ul>
      </section>
    }
    @if (web().length) {
      <section class="group" aria-label="From the web">
        <p class="group-label">From the web</p>
        <ul class="web">
          @for (citation of visibleWeb(); track citation.sourceId; let i = $index) {
            <li>
              @if (citation.kind === 'web') {
                <button type="button" class="web-row" aria-haspopup="dialog" [class.is-on]="isOn(webKey(citation))" [attr.aria-expanded]="isOn(webKey(citation)) ? 'true' : null" [attr.aria-label]="webLabel(citation, webNumber(i))" (click)="openSource.emit(webKey(citation))">
                  <span class="cite" aria-hidden="true">{{ webNumber(i) }}</span>
                  <span class="web-title">{{ citation.label }}</span>
                  @if (citation.locator) { <span class="web-locator">{{ citation.locator }}</span> }
                  @if (host(citation); as site) { <span class="web-host">{{ site }}</span> }
                </button>
              } @else {
                <span class="web-row is-gone"><span class="cite" aria-hidden="true">{{ webNumber(i) }}</span><span class="web-title">Source no longer available</span><span class="web-host">removed from Research</span></span>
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
    .chip { display: inline-flex; align-items: center; gap: var(--space-2); max-width: 260px; min-height: 32px; padding: 0 var(--space-3) 0 var(--space-1); border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text); text-decoration: none; font: var(--text-meta); cursor: pointer; }
    .chip:hover { background: var(--surface-subtle); }
    .chip.is-on { border-color: var(--accent); }
    .chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cite { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 4px; border-radius: 6px; background: var(--accent-subtle); color: var(--accent-text); font-size: 11px; font-weight: 700; }
    .web { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
    .web-row { box-sizing: border-box; width: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); min-height: 32px; padding: var(--space-1) var(--space-2); border: 0; border-radius: var(--r-sm); background: none; color: var(--text); text-align: start; text-decoration: none; font: var(--text-meta); }
    button.web-row { cursor: pointer; }
    button.web-row:hover { background: var(--surface-subtle); }
    .web-title { overflow-wrap: anywhere; }
    .web-locator { color: var(--text-muted); }
    .web-host { color: var(--text-muted); }
    .is-gone .web-title { color: var(--text-muted); }
    button:hover .cite, .is-on .cite { background: var(--accent); color: var(--on-accent); }
    .is-gone .cite { background: var(--surface-subtle); color: var(--text-muted); }
    .results { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .link-button { align-self: flex-start; display: inline-flex; align-items: center; min-height: 24px; padding: 2px var(--space-1); border: 0; border-radius: var(--r-sm); background: none; font: var(--text-meta); color: var(--accent-text); cursor: pointer; text-decoration: none; }
    .link-button:hover { background: var(--surface-subtle); }
    .chip:focus-visible, .web-row:focus-visible, .link-button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    @media (pointer: coarse) { .link-button, .chip, .web-row { min-height: 44px; } }
  `],
})
export class ChatSourcesComponent {
  // Decorator input (not a signal input) so the component also binds in JIT component tests.
  @Input({ required: true }) set turn(value: ConversationTurn) { this.turnValue.set(value); }
  /** Emits the key of the file or web source to show in the sources panel. */
  @Output() readonly openSource = new EventEmitter<string>();
  /** The key of the source the panel is showing, if it is open for this answer; that chip or row looks "on". */
  @Input() set activeKey(value: string | null) { this.activeKeyValue.set(value); }
  readonly activeKeyValue = signal<string | null>(null);
  readonly turnValue = signal<ConversationTurn>({ id: '', role: 'assistant', text: '' });
  readonly showAllWeb = signal(false);
  readonly files = computed(() => this.turnValue().citations ?? []);
  /** Repeated web sources are listed once, numbered as the markers in the answer are. */
  readonly web = computed(() => uniqueWebCitations(this.turnValue()));
  readonly visibleWeb = computed(() => this.showAllWeb() ? this.web() : this.web().slice(0, VISIBLE_WEB_SOURCES));
  readonly hiddenWeb = computed(() => this.web().length - this.visibleWeb().length);
  readonly locator = citationLocator;
  readonly host = webHost;
  readonly fileKey = fileCitationKey;
  readonly webKey = webCitationKey;

  isOn(key: string): boolean { return this.activeKeyValue() === key; }

  /** Web sources are numbered after the files, the same way the markers in the answer are. */
  webNumber(index: number): number { return this.files().length + index + 1; }

  fileLabel(citation: DocumentCitation, number: number): string {
    return `Source ${number}: ${citation.displayLabel}, ${citationLocator(citation)}. Show the passage`;
  }

  webLabel(citation: ConversationWebCitation, number: number): string {
    if (citation.kind !== 'web') return `Source ${number}: ${citation.label}`;
    return `Source ${number}: ${citation.label}${citation.locator ? `, ${citation.locator}` : ''}. Show the passage`;
  }

  /** Several "Open report" links read the same, so each gets its place in the list (WCAG 2.4.4). Refs carry no title yet. */
  resultLabel(text: string, index: number, count: number): string | null {
    return count > 1 ? `${text} ${index + 1} of ${count}` : null;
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
