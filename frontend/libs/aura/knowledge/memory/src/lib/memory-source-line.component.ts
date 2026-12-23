import { ChangeDetectionStrategy, Component, computed, Input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemorySource } from '@aura/aura-api-client';
import { memorySourceView } from './memory-source';

/**
 * Inline "where it came from" for a memory row's meta line: "From a chat" (a link to the chat at the
 * message), "Added by you", etc. Renders nothing without a source; the row adds its own " · " only
 * when `memorySourceView(source)` is non-null. A sibling of the row's title link, never inside it.
 */
@Component({
  selector: 'aura-memory-source-line',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      @if (v.link; as link) {
        <a class="chat" [routerLink]="link.commands" [queryParams]="link.queryParams" [attr.aria-label]="v.label + ': open the chat this memory came from'">{{ v.label }}</a>
      } @else {<span>{{ v.label }}</span>}
    }
  `,
  styles: [`
    :host { display: inline; font: inherit; color: inherit; }
    .chat { border-radius: 4px; color: var(--accent-text); }
    .chat:hover { color: var(--accent-hover); }
    .chat:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  `],
})
export class MemorySourceLineComponent {
  readonly sourceValue = signal<MemorySource | null | undefined>(null);
  @Input() set source(value: MemorySource | null | undefined) { this.sourceValue.set(value); }

  readonly view = computed(() => memorySourceView(this.sourceValue()));
}
