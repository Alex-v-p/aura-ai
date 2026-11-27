import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, inject, signal } from '@angular/core';
import {
  AuraInputDirective, AuraPreferencesService, ButtonComponent, DialogComponent, FieldComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent,
} from '@aura/shared/ui';
import type { PersonaProfile, PersonaRevision } from './persona-models';
import { diffSides, otherFieldsSummary } from './persona-versions-diff';

export const PERSONA_VERSIONS_PAGE = 50;
let nextVersionsId = 0;

/** "18 Nov", or "18 Nov 2025" outside the current year. */
export function versionDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const short = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? short : `${short} ${date.getFullYear()}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function versionSavedLabel(revision: PersonaRevision, now = new Date()): string {
  const date = versionDate(revision.createdAt, now);
  if (!date) return '';
  return `${revision.revision === 1 ? 'Created' : 'Saved'} ${date}`;
}

/**
 * Personality History (PERS-11) with the Compare versions panel (PERS-12).
 * `<aura-persona-versions [persona]="persona" [loading]="store.detailLoading()" [error]="store.detailError()" (retry)="reload()" />`
 * Newest first, Version N + date + Current, each older row opens to show its How it talks,
 * 50 at a time (client-side), and a side-by-side word diff of two versions.
 */
@Component({
  selector: 'aura-persona-versions',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, IconComponent, LoadMoreComponent, PillComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="versions" [attr.aria-labelledby]="headingValue() ? headingId : null" [attr.aria-busy]="loadingValue() ? 'true' : null" data-persona-versions>
      @if (headingValue()) {
        @if (headingLevelValue() === 2) { <h2 class="title" [id]="headingId">{{ headingValue() }}</h2> } @else { <h3 class="title" [id]="headingId">{{ headingValue() }}</h3> }
      }
      @if (loadingValue()) {
        <span class="sr-only">Loading versions…</span>
        <aura-skeleton variant="row" [count]="2" />
      } @else if (errorValue()) {
        <p class="err" data-versions-error><aura-icon name="circle-alert" [size]="16" />Couldn't load history.</p>
        <div><button auraButton type="button" size="sm" icon="refresh" (click)="retry.emit()">Try again</button></div>
      } @else if (versions().length) {
        <ol class="list" aria-label="Versions, newest first">
          @for (version of shown(); track version.id) {
            <li class="row" [attr.data-version]="version.revision">
              @if (version.id === currentId()) {
                <div class="top"><b>Version {{ version.revision }}</b><aura-pill tone="accent" [dot]="false">Current</aura-pill></div>
                <p class="fine">{{ savedLabel(version) }}</p>
              } @else {
                <details>
                  <summary class="top"><aura-icon class="chev" name="chevron-right" [size]="16" /><b>Version {{ version.revision }}</b><span class="fine">{{ savedLabel(version) }}</span></summary>
                  <div class="how"><p class="how-label">How it talked then</p><p class="how-text">{{ version.behavioralInstructions }}</p></div>
                </details>
              }
              @if (showTechnical()) { <p class="tech">Revision id {{ version.id }}</p> }
            </li>
          }
        </ol>
        @if (versions().length === 1) { <p class="fine">Only one version so far.</p> }
        @if (versions().length > page) {
          <aura-load-more [shown]="shown().length" [total]="versions().length" [hasMore]="shown().length < versions().length" itemLabel="versions" (loadMore)="loadMore()" />
        }
        @if (versions().length > 1) {
          <div><button auraButton type="button" variant="ghost" size="sm" class="compare-link" (click)="openCompare()">Compare versions</button></div>
        }
      }
    </section>

    <aura-dialog [open]="compareOpen()" title="Compare versions" size="lg" (closed)="closeCompare()">
      <div class="pickers">
        <aura-field label="Compare" [for]="leftId">
          <select auraInput [id]="leftId" (change)="pick('left', $event)">
            <option value="" [selected]="!leftPick()">Pick a version</option>
            @for (version of versions(); track version.id) { <option [value]="version.id" [selected]="version.id === leftPick()">{{ optionLabel(version) }}</option> }
          </select>
        </aura-field>
        <aura-field label="with" [for]="rightId" [error]="sameVersion() ? 'Pick two different versions.' : null">
          <select auraInput [id]="rightId" (change)="pick('right', $event)">
            <option value="" [selected]="!rightPick()">Pick a version</option>
            @for (version of versions(); track version.id) { <option [value]="version.id" [selected]="version.id === rightPick()">{{ optionLabel(version) }}</option> }
          </select>
        </aura-field>
      </div>
      @if (comparison(); as cmp) {
        <div class="diff">
          <section class="colx" role="region" tabindex="0" [attr.aria-labelledby]="leftId + '-h'">
            <h3 class="colx-title" [id]="leftId + '-h'">Version {{ cmp.left.revision }} · How it talks @if (cmp.left.id === currentId()) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }</h3>
            <p class="diff-text">@for (seg of cmp.diff.before; track $index) {@if (seg.kind === 'removed') {<del><span class="sr-only">[Removed: </span>{{ seg.text }}<span class="sr-only">]</span></del>} @else {<span>{{ seg.text }}</span>}}</p>
          </section>
          <section class="colx" role="region" tabindex="0" [attr.aria-labelledby]="rightId + '-h'">
            <h3 class="colx-title" [id]="rightId + '-h'">Version {{ cmp.right.revision }} · How it talks @if (cmp.right.id === currentId()) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }</h3>
            <p class="diff-text">@for (seg of cmp.diff.after; track $index) {@if (seg.kind === 'added') {<ins><span class="sr-only">[Added: </span>{{ seg.text }}<span class="sr-only">]</span></ins>} @else {<span>{{ seg.text }}</span>}}</p>
          </section>
        </div>
        <p class="fine legend" data-compare-legend>
          @if (cmp.diff.changed) {
            <ins>Underlined green</ins> was added, <del>struck-through red</del> was removed, going from Version {{ cmp.left.revision }} to Version {{ cmp.right.revision }}.
          } @else {
            How it talks is the same in both versions.
          }
          {{ cmp.others }}
        </p>
      } @else if (!sameVersion()) {
        <p class="fine">Pick two versions.</p>
      }
      <div dialogActions><button auraButton type="button" (click)="closeCompare()">Close</button></div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .versions { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .title { font: var(--text-card-title); margin: 0 0 var(--space-1); }
    .list { list-style: none; margin: 0; padding: 0; }
    .row { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; padding: var(--space-3) 0; }
    .row:first-child { border-top: 0; padding-top: 0; }
    .top { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .top b { font: var(--text-label); }
    summary.top { border-radius: var(--r-sm); cursor: pointer; list-style: none; min-height: 32px; }
    summary.top::-webkit-details-marker { display: none; }
    summary.top:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .chev { color: var(--text-muted); transition: transform .15s ease-out; }
    details[open] .chev { transform: rotate(90deg); }
    .how { display: flex; flex-direction: column; gap: 4px; padding: var(--space-2) 0 0 22px; }
    .how-label { color: var(--text-muted); font: var(--text-meta); font-weight: 600; margin: 0; }
    .how-text { font: var(--text-body); font-size: .875rem; margin: 0; max-height: 240px; overflow: auto; overflow-wrap: anywhere; white-space: pre-wrap; }
    .fine, .tech { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .tech { font-family: var(--font-mono); overflow-wrap: anywhere; }
    .err { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: 6px; margin: 0; }
    .compare-link { color: var(--accent-text); margin-left: -12px; }
    .pickers { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-4); margin-bottom: var(--space-4); }
    .pickers aura-field { flex: 1 1 14rem; }
    .diff { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .colx { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; max-height: 260px; min-width: 0; overflow: auto; padding: 14px 16px; }
    .colx:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .colx-title { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); margin: 0 0 var(--space-2); }
    .diff-text { font: var(--text-body); font-size: .875rem; line-height: 1.6; margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    ins { background: var(--success-surface); border-radius: 3px; color: var(--success-text); padding: 0 2px; text-decoration: underline dotted; }
    del { background: var(--danger-surface); border-radius: 3px; color: var(--danger-text); padding: 0 2px; text-decoration: line-through; }
    .legend { margin-top: var(--space-3); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .diff { grid-template-columns: minmax(0, 1fr); } }
    @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
  `],
})
export class PersonaVersionsComponent {
  private readonly preferences = inject(AuraPreferencesService);
  readonly page = PERSONA_VERSIONS_PAGE;
  private readonly uid = `persona-versions-${nextVersionsId++}`;
  readonly headingId = `${this.uid}-heading`;
  readonly leftId = `${this.uid}-left`;
  readonly rightId = `${this.uid}-right`;

  readonly personaValue = signal<PersonaProfile | null>(null);
  readonly loadingValue = signal(false);
  readonly errorValue = signal<string | null>(null);
  readonly headingValue = signal('History');
  readonly headingLevelValue = signal<2 | 3>(3);

  @Input({ required: true }) set persona(value: PersonaProfile | null | undefined) {
    if (value?.id !== this.personaValue()?.id) { this.limit.set(PERSONA_VERSIONS_PAGE); this.compareOpen.set(false); }
    this.personaValue.set(value ?? null);
  }
  @Input({ transform: booleanAttribute }) set loading(value: boolean) { this.loadingValue.set(value); }
  /** Any truthy text shows "Couldn't load history." with Try again. */
  @Input() set error(value: string | null | undefined) { this.errorValue.set(value || null); }
  /** Section heading; pass '' when the host already titles it (e.g. a "History" disclosure). */
  @Input() set heading(value: string) { this.headingValue.set(value ?? ''); }
  @Input() set headingLevel(value: 2 | 3) { this.headingLevelValue.set(value); }
  @Output() readonly retry = new EventEmitter<void>();

  private readonly limit = signal(PERSONA_VERSIONS_PAGE);
  readonly compareOpen = signal(false);
  readonly leftPick = signal('');
  readonly rightPick = signal('');

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly versions = computed(() => [...(this.personaValue()?.revisions ?? [])].sort((a, b) => b.revision - a.revision));
  readonly currentId = computed(() => this.personaValue()?.currentRevisionId ?? this.versions()[0]?.id ?? '');
  readonly shown = computed(() => this.versions().slice(0, this.limit()));
  readonly sameVersion = computed(() => !!this.leftPick() && this.leftPick() === this.rightPick());
  readonly comparison = computed(() => {
    const left = this.versions().find((v) => v.id === this.leftPick());
    const right = this.versions().find((v) => v.id === this.rightPick());
    if (!left || !right || left.id === right.id) return null;
    return { left, right, diff: diffSides(left.behavioralInstructions, right.behavioralInstructions), others: otherFieldsSummary(left, right) };
  });

  savedLabel(version: PersonaRevision): string { return versionSavedLabel(version); }

  optionLabel(version: PersonaRevision): string {
    const date = versionDate(version.createdAt);
    return `Version ${version.revision}${date ? ` · ${date}` : ''}${version.id === this.currentId() ? ' (current)' : ''}`;
  }

  loadMore(): void { this.limit.update((value) => value + PERSONA_VERSIONS_PAGE); }

  openCompare(): void {
    const versions = this.versions();
    const current = versions.find((v) => v.id === this.currentId()) ?? versions[0];
    const previous = versions.find((v) => v.id !== current?.id && v.revision < (current?.revision ?? 0)) ?? versions.find((v) => v.id !== current?.id);
    this.leftPick.set(previous?.id ?? '');
    this.rightPick.set(current?.id ?? '');
    this.compareOpen.set(true);
  }

  closeCompare(): void { this.compareOpen.set(false); }

  pick(side: 'left' | 'right', event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    (side === 'left' ? this.leftPick : this.rightPick).set(value);
  }
}
