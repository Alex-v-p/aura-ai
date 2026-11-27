import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ComponentSummary } from '@aura/observatory-api-client';
import { AuraPreferencesService, ButtonComponent, PillComponent } from '@aura/shared/ui';
import { partName } from './part-names';
import { defaultVersion, healthWord, partLink, usageLine, versionChoices } from './parts-view';

/**
 * One list of parts (OBS-M-02). Full rows on the catalogue; `compact` rows next to the detail
 * panel. Long names truncate, with the full name and exact ID in the tooltip.
 */
@Component({
  selector: 'obs-parts-list',
  standalone: true,
  imports: [RouterLink, ButtonComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="list" [class.compact]="compact" [attr.aria-label]="label">
      @for (part of partsState(); track part.componentId) {
        <li class="row" [class.active]="part.componentId === activeId">
          <div class="main">
            <span class="name" [attr.title]="partName(part.componentId) + ' (' + part.componentId + ')'">{{ partName(part.componentId) }}</span>
            <span class="meta">{{ meta(part) }}</span>
            @if (prefs.showTechnicalDetails() && !compact) { <span class="meta mono">{{ part.componentId }}</span> }
          </div>
          @if (!compact) {
            <div class="version">
              @if (choices(part).length > 1 && part.definitionState === 'declared') {
                <label class="sr-only" [for]="'part-version-' + $index">Version of {{ partName(part.componentId) }}</label>
                <select
                  class="aura-input select"
                  [id]="'part-version-' + $index"
                  [value]="pickedVersion(part)"
                  (change)="pickVersion(part.componentId, $event)"
                >
                  @for (version of choices(part); track version) { <option [value]="version">Version {{ version }}</option> }
                </select>
              } @else if (defaultVersion(part); as version) {
                <span class="meta">Version {{ version }}</span>
              }
            </div>
          }
          <aura-pill class="health" [tone]="healthWord(part.health).tone">{{ healthWord(part.health).word }}</aura-pill>
          @if (part.definitionState === 'declared' && pickedVersion(part)) {
            <a
              auraButton
              size="sm"
              class="open"
              [routerLink]="partLink(part.componentId, pickedVersion(part))"
              [attr.aria-current]="part.componentId === activeId ? 'page' : null"
              [attr.aria-label]="'Open ' + partName(part.componentId)"
              (click)="opened.emit(part.componentId)"
            >Open</a>
          } @else {
            <span class="no-details" title="Aura's code has no description for this part, so there's nothing more to open.">No details</span>
          }
        </li>
      }
    </ul>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .list { display: grid; gap: 0; list-style: none; margin: 0; padding: 0; }
    .row { align-items: center; border-bottom: 1px solid var(--border); display: grid; gap: var(--space-2) var(--space-4); grid-template-columns: minmax(0, 1fr) minmax(8rem, 11rem) auto 5.5rem; min-height: 64px; padding: var(--space-3) var(--space-2); }
    .row:last-child { border-bottom: 0; }
    .row.active { background: var(--surface-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    .main { display: grid; gap: 2px; min-width: 0; }
    .name { color: var(--text); font: var(--text-label); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .select { max-width: 100%; min-height: 32px; }
    .open { justify-self: end; }
    .no-details { color: var(--text-muted); font: var(--text-meta); justify-self: end; text-align: right; }
    .compact .row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'main open' 'health open'; min-height: 56px; }
    .compact .main { grid-area: main; }
    .compact .health { grid-area: health; justify-self: start; }
    .compact .open, .compact .no-details { grid-area: open; }
    .sr-only { clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .row { grid-template-areas: 'main main' 'version version' 'health open'; grid-template-columns: minmax(0, 1fr) auto; }
      .main { grid-area: main; }
      .version { grid-area: version; }
      .health { grid-area: health; justify-self: start; }
      .open, .no-details { grid-area: open; }
      .version:empty { display: none; }
    }
  `],
})
export class ObsPartsListComponent {
  // Decorator inputs (not input()): the vitest JIT renderer only binds decorator metadata.
  @Input({ required: true }) set parts(value: ReadonlyArray<ComponentSummary>) { this.partsState.set(value ?? []); }
  @Input() label = 'Parts of Aura';
  @Input() compact = false;
  @Input() activeId: string | null = null;
  @Output() readonly opened = new EventEmitter<string>();

  readonly prefs = inject(AuraPreferencesService);
  readonly partsState = signal<ReadonlyArray<ComponentSummary>>([]);
  /** Version picked per part on this page (changes the detail target of Open). */
  private readonly picked = signal<Readonly<Record<string, string>>>({});
  readonly versionsById = computed(() => Object.fromEntries(this.partsState().map((part) => [part.componentId, versionChoices(part)])));

  readonly partName = partName;
  readonly healthWord = healthWord;
  readonly partLink = partLink;
  readonly defaultVersion = defaultVersion;

  choices(part: ComponentSummary): ReadonlyArray<string> {
    return this.versionsById()[part.componentId] ?? [];
  }

  pickedVersion(part: ComponentSummary): string {
    return this.picked()[part.componentId] ?? defaultVersion(part) ?? '';
  }

  pickVersion(componentId: string, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.picked.update((current) => ({ ...current, [componentId]: value }));
  }

  meta(part: ComponentSummary): string {
    if (!this.compact) return usageLine(part.health);
    const failed = part.health.errorRate === null ? null : `${Math.round(part.health.errorRate * 100)}% failed`;
    const description = part.definitionState === 'declared' ? (defaultVersion(part) ? `version ${defaultVersion(part)}` : null) : 'no description';
    return [failed, description].filter(Boolean).join(' · ') || 'No recent activity';
  }
}
