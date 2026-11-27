import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PillComponent, TruncateComponent } from '@aura/shared/ui';
import type { PersonaProfile } from './persona-models';
import { currentRevision, usedByLabel } from './persona-list-support';

/** The personalities list (left column on desktop, full screen on phone). Rows link to /personas/:id. */
@Component({
  selector: 'aura-persona-list-rows',
  standalone: true,
  imports: [RouterLink, PillComponent, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="plist" aria-label="Personalities">
      @for (persona of personas; track persona.id) {
        <a class="prow" [routerLink]="['/personas', persona.id]" [class.on]="persona.id === selectedId"
          [attr.aria-current]="persona.id === selectedId ? 'page' : null">
          <aura-truncate class="name" [text]="persona.displayName" />
          @if (descriptionOf(persona); as description) {
            <aura-truncate class="desc" [text]="description" [lines]="2" />
          }
          <span class="meta">
            <span>{{ usedBy(persona.assignedAgentCount) }}</span>
            @if (persona.status === 'disabled') { <aura-pill tone="neutral" [dot]="false">Turned off</aura-pill> }
          </span>
        </a>
      }
    </nav>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .plist { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; overflow: hidden; }
    .prow { color: var(--text); display: flex; flex-direction: column; gap: 2px; min-height: 60px; min-width: 0; padding: 12px 14px; text-decoration: none; box-sizing: border-box; }
    .prow + .prow { border-top: 1px solid var(--border); }
    .prow:hover { background: var(--surface-subtle); }
    .prow:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
    .prow.on { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .name { font: var(--text-label); }
    .desc { color: var(--text-muted); font: var(--text-meta); }
    .meta { align-items: center; color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: 6px; margin-top: 2px; }
    @media (max-width: 760px) {
      .prow.on { background: none; box-shadow: none; }
    }
    @media (forced-colors: active) { .prow.on { outline: 2px solid Highlight; outline-offset: -2px; } }
  `],
})
export class PersonaListRowsComponent {
  @Input() personas: ReadonlyArray<PersonaProfile> = [];
  @Input() selectedId: string | null = null;

  usedBy(count: number): string { return usedByLabel(count); }
  descriptionOf(persona: PersonaProfile): string { return currentRevision(persona)?.description?.trim() ?? ''; }
}
