import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraPreferencesService, IconComponent, PillComponent, TruncateComponent } from '@aura/shared/ui';
import { isBuiltInAuraAgent, type AgentProfile } from './agent-models';
import { currentRevision } from './agent-list-state';

/**
 * One assistant on /agents: icon, Turned on/off pill, name (truncates), purpose (2 lines),
 * personality. The whole card links to the assistant page. "Used in N workflows" is not
 * shown: there is no workflows-by-assistant lookup yet.
 */
@Component({
  selector: 'aura-agent-list-card',
  standalone: true,
  imports: [IconComponent, PillComponent, RouterLink, TruncateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="aura-card interactive acard" [class.off]="!isOn" [routerLink]="['/agents', agent.id]">
      <div class="top">
        <span class="tile" [class.muted]="!isOn"><aura-icon [name]="builtIn ? 'sparkles' : 'bot'" [size]="18" /></span>
        <aura-pill [tone]="isOn ? 'success' : 'neutral'">{{ isOn ? 'Turned on' : 'Turned off' }}</aura-pill>
      </div>
      <div class="copy">
        <h2 class="name"><aura-truncate [text]="agent.displayName" /></h2>
        @if (purpose) { <aura-truncate class="purpose" [text]="purpose" [lines]="2" /> }
      </div>
      @if (personality || showTechnical()) {
        <div class="facts">
          @if (personality) { <span class="fact"><aura-icon name="message-circle" [size]="16" /><span class="fact-text">Personality: {{ personality }}</span></span> }
          @if (showTechnical() && revisionNumber) { <span class="fact"><aura-icon name="history" [size]="16" /><span class="fact-text">Version {{ revisionNumber }} · {{ agent.revisions.length }} {{ agent.revisions.length === 1 ? 'version' : 'versions' }}</span></span> }
        </div>
      }
    </a>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .acard { display: flex; flex-direction: column; gap: 12px; height: 100%; }
    .acard:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .acard.off { background: var(--surface-subtle); }
    .top { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; }
    .tile { align-items: center; background: var(--accent-subtle); border-radius: var(--r-sm); color: var(--accent-text); display: inline-flex; flex: 0 0 auto; height: 36px; justify-content: center; width: 36px; }
    .tile.muted { background: var(--surface-sunken); color: var(--text-muted); }
    .copy { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .name { color: var(--text); font: var(--text-card-title); margin: 0; min-width: 0; }
    .purpose { color: var(--text-muted); font: var(--text-meta); }
    .facts { border-top: 1px solid var(--border); color: var(--text-muted); display: flex; flex-direction: column; font: var(--text-meta); gap: 6px; margin-top: auto; padding-top: 12px; }
    .fact { align-items: center; display: flex; gap: 8px; min-width: 0; }
    .fact aura-icon { flex: 0 0 auto; }
    .fact-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `],
})
export class AgentListCardComponent {
  private readonly preferences = inject(AuraPreferencesService);
  @Input({ required: true }) agent!: AgentProfile;
  /** Personality name, or null to omit the line. */
  @Input() personality: string | null = null;

  readonly showTechnical = this.preferences.showTechnicalDetails;
  get isOn(): boolean { return this.agent.status === 'active'; }
  get builtIn(): boolean { return isBuiltInAuraAgent(this.agent); }
  get purpose(): string { return currentRevision(this.agent)?.purpose ?? ''; }
  get revisionNumber(): number | null { return currentRevision(this.agent)?.revision ?? null; }
}
