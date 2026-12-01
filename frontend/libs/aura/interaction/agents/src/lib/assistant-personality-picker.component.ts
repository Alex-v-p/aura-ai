import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PersonaStore, type PersonaProfile } from '@aura/aura/interaction/personas';
import {
  ButtonComponent, FieldComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
  MenuTriggerDirective, SkeletonComponent,
} from '@aura/shared/ui';

export const PERSONALITY_DEFAULT_EMPTY_MESSAGE = "Aura's default voice will be used.";

export interface PersonalityOption {
  readonly profileId: string;
  readonly revisionId: string;
  readonly name: string;
  /** One line about how it talks. */
  readonly preview: string;
  readonly active: boolean;
}

let nextPickerId = 0;

/** First sentence (or first line) of a text, for the one-line "how it talks" preview. */
export function personalityPreview(description: string, instructions: string): string {
  const source = (description || instructions || '').trim();
  if (!source) return '';
  const firstLine = source.split(/\r?\n/)[0].trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(firstLine)?.[1] ?? firstLine;
  return sentence;
}

export function toPersonalityOption(persona: PersonaProfile): PersonalityOption {
  const current = persona.revisions.find((revision) => revision.id === persona.currentRevisionId) ?? persona.revisions.at(-1);
  return {
    profileId: persona.id,
    revisionId: current?.id ?? persona.currentRevisionId,
    name: current?.displayName || persona.displayName,
    preview: personalityPreview(current?.description ?? '', current?.behavioralInstructions ?? ''),
    active: persona.status === 'active',
  };
}

/**
 * Personality field for assistant forms (New assistant, assistant Basics): a field-styled trigger that
 * opens an `aura-menu` of the turned-on personalities with a one-line "how it talks" preview, plus
 * New personality (round trip through `returnTo`) and Manage personalities.
 * The value is a persona revision id ('' = nothing picked). Keyboard support comes from the CDK menu.
 */
@Component({
  selector: 'aura-assistant-personality-picker',
  standalone: true,
  imports: [
    ButtonComponent, FieldComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent,
    MenuTriggerDirective, RouterLink, SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-field [label]="label" [for]="triggerId" [error]="error || null">
      @if (store.loading()) {
        <div class="picker picker-static" [id]="triggerId">
          <span class="busy" aria-busy="true"><aura-skeleton variant="circle" width="32px" height="32px" /></span>
          <span class="grow"><span class="loading-text" role="status">Loading personalities…</span><span class="busy" aria-busy="true"><aura-skeleton variant="line" width="60%" /></span></span>
        </div>
      } @else if (store.loadFailed()) {
        <div class="picker picker-static picker-error" [id]="triggerId" role="alert">
          <aura-icon name="circle-alert" [size]="20" />
          <span class="grow"><b>Personalities couldn't load.</b><span>Nothing you typed is lost.</span></span>
          <button auraButton type="button" size="sm" icon="refresh" (click)="retry()">Try again</button>
        </div>
      } @else if (options().length === 0 && !selected()) {
        <div class="picker picker-static" [id]="triggerId" role="group" [attr.aria-describedby]="helpId">
          <span class="ico" aria-hidden="true"><aura-icon name="sparkles" [size]="18" /></span>
          <span class="grow"><b>No personalities yet</b><span>{{ emptyMessage }}</span></span>
          @if (!disabled) { <a auraButton size="sm" icon="plus" routerLink="/personas/new" [queryParams]="returnQuery()">Create a personality</a> }
        </div>
      } @else {
        <button type="button" class="picker" [id]="triggerId" [disabled]="disabled" [auraMenuTriggerFor]="menu"
          [attr.aria-describedby]="helpId" (auraMenuOpened)="open.set(true)" (auraMenuClosed)="open.set(false)" [class.open]="open()">
          <span class="ico" aria-hidden="true"><aura-icon name="sparkles" [size]="18" /></span>
          @if (selected(); as current) {
            <span class="grow"><b class="aura-truncate" [title]="current.name">{{ current.name }}@if (!current.active) { <span class="off"> (turned off)</span> }</b>@if (current.preview) { <span class="aura-truncate" [title]="current.preview">{{ current.preview }}</span> }</span>
          } @else {
            <span class="grow"><b class="placeholder">{{ value ? 'Personality not found' : 'Pick a personality' }}</b><span>How your assistant talks</span></span>
          }
          <aura-icon class="chevron" name="chevron-down" [size]="18" />
        </button>
      }
      <p class="help" [id]="helpId">How it talks. It doesn't change what it can do. <a routerLink="/personas">Manage personalities</a></p>
    </aura-field>

    <ng-template #menu>
      <aura-menu class="persona-menu" [attr.aria-label]="label">
        @for (option of options(); track option.profileId) {
          <button auraMenuItem type="button" class="persona-option" [attr.role]="'menuitemradio'" [attr.aria-checked]="isSelected(option)" [class.is-selected]="isSelected(option)" (triggered)="select(option)">
            <span class="opt"><b class="aura-truncate" [title]="option.name">{{ option.name }}</b>@if (option.preview) { <span class="aura-truncate" [title]="option.preview">{{ option.preview }}</span> }</span>
            @if (isSelected(option)) { <aura-icon class="tick" name="check" [size]="16" /> }
          </button>
        } @empty {
          <aura-menu-label>No turned-on personalities yet.</aura-menu-label>
        }
        <aura-menu-separator />
        <a auraMenuItem icon="plus" routerLink="/personas/new" [queryParams]="returnQuery()"><span class="opt"><b>New personality</b>@if (returnTo) { <span>Comes back here with it picked</span> }</span></a>
        <a auraMenuItem icon="settings" routerLink="/personas">Manage personalities</a>
        <aura-menu-label>Turned-off personalities aren't listed.</aura-menu-label>
      </aura-menu>
    </ng-template>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .picker { align-items: center; background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-sm); box-sizing: border-box; color: var(--text); cursor: pointer; display: flex; font: inherit; gap: 12px; min-height: 56px; padding: 8px 12px; text-align: left; width: 100%; }
    button.picker:hover { border-color: var(--text-muted); }
    button.picker:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    button.picker.open { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    button.picker:disabled { background: var(--surface-subtle); cursor: not-allowed; opacity: .7; }
    .picker[aria-invalid='true'] { border-color: var(--danger); }
    .picker-static { cursor: default; flex-wrap: wrap; }
    .picker-error { border-color: var(--danger); color: var(--danger-text); }
    .picker-error .grow span { color: var(--text-muted); }
    .ico { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; flex: 0 0 32px; height: 32px; justify-content: center; width: 32px; }
    .grow { display: flex; flex: 1 1 12rem; flex-direction: column; gap: 2px; min-width: 0; }
    .grow b { font: var(--text-label); }
    .grow span, .loading-text { color: var(--text-muted); font: var(--text-meta); }
    .placeholder { color: var(--text-muted); }
    .off { color: var(--text-muted); font-weight: 400; }
    .chevron { color: var(--text-muted); flex: 0 0 auto; }
    .help { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .help a { color: var(--accent-text); font-weight: 600; }
    .persona-menu { width: min(480px, calc(100vw - 32px)); }
    .opt { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 6px 0; }
    .opt b { font: var(--text-label); }
    .opt span { color: var(--text-muted); font: var(--text-meta); }
    .persona-option { min-height: 52px; }
    .persona-option.is-selected { background: var(--accent-subtle); }
    .tick { color: var(--accent-text); flex: 0 0 auto; }
    .busy { display: contents; }
  `],
})
export class AssistantPersonalityPickerComponent {
  readonly store = inject(PersonaStore);
  private readonly uid = nextPickerId++;
  readonly triggerId = `aura-personality-${this.uid}`;
  readonly helpId = `aura-personality-${this.uid}-note`;
  readonly open = signal(false);
  private readonly valueSignal = signal('');

  /** Persona revision id, or '' when nothing is picked. */
  @Input() set value(value: string | null | undefined) { this.valueSignal.set(value ?? ''); }
  get value(): string { return this.valueSignal(); }
  @Input({ transform: booleanAttribute }) disabled = false;
  @Input() label = 'Personality';
  /** URL the New personality page returns to (sent as `/personas/new?returnTo=`). */
  @Input() returnTo = '';
  /** Inline error under the field (for example when a form requires a personality). */
  @Input() error = '';
  /** Text in the "No personalities yet" state. */
  @Input() emptyMessage = PERSONALITY_DEFAULT_EMPTY_MESSAGE;
  @Output() readonly valueChange = new EventEmitter<string>();

  /** Turned-on personalities only. */
  readonly options = computed(() => this.store.activePersonas().map(toPersonalityOption));
  /** The picked personality, matched on any of its revisions (an assistant may pin an older one). */
  readonly selected = computed<PersonalityOption | null>(() => {
    const value = this.valueSignal();
    if (!value) return null;
    const persona = this.store.personas().find((item) => item.currentRevisionId === value || item.revisions.some((revision) => revision.id === value));
    return persona ? toPersonalityOption(persona) : null;
  });

  /** One comparison for "picked": the same personality (any of its revisions). */
  isSelected(option: PersonalityOption): boolean { return option.profileId === this.selected()?.profileId; }

  returnQuery(): Record<string, string> | null { return this.returnTo ? { returnTo: this.returnTo } : null; }

  select(option: PersonalityOption): void {
    if (this.disabled) return;
    // Keep a pinned older revision when the same personality is picked again.
    if (this.isSelected(option)) return;
    this.valueSignal.set(option.revisionId);
    this.valueChange.emit(option.revisionId);
  }

  retry(): void { void this.store.load(); }
}
