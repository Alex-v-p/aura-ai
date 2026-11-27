import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { ButtonComponent, StatusMessageComponent, type StatusTone } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { EvaluationWorkspaceStore, type EvaluationWorkspaceState } from '../evaluation/evaluation-workspace.store';
import { capitalize, scopeLabel, scopeList } from './quality-wording';

export type QualityBannerAction = 'retry-all' | 'retry-scope' | 'reconnect' | 'reload' | 'refresh' | 'sign-in';

export interface QualityBannerButton {
  readonly label: string;
  readonly action: QualityBannerAction;
  readonly scope?: string;
  readonly primary?: boolean;
}

export interface QualityBannerModel {
  readonly tone: StatusTone;
  readonly title: string;
  readonly body: string;
  readonly actions: ReadonlyArray<QualityBannerButton>;
  /** More than 2 parts: one "Retry one part" disclosure instead of a button per part. */
  readonly retryOne: ReadonlyArray<QualityBannerButton>;
  readonly busy: boolean;
}

export interface QualityBannerInput {
  readonly state: EvaluationWorkspaceState;
  /** Some check data is on screen (an action failure can set 'error' after a good load). */
  readonly hasData?: boolean;
  readonly unavailable: ReadonlyArray<string>;
  readonly rejected: ReadonlyArray<string>;
  readonly busyAction: string | null;
  readonly lastUpdatedAt: string | null;
}

const retryButtons = (scopes: ReadonlyArray<string>): QualityBannerButton[] =>
  scopes.map((scope) => ({ label: `Retry ${scopeLabel(scope)}`, action: 'retry-scope', scope }));

/** Store state -> the missing check data banner (OBS-Q-17, board W2ObsQStatesQuality). Null hides it. */
export function qualityBannerModel(input: QualityBannerInput, now: number = Date.now()): QualityBannerModel | null {
  const retrying = input.busyAction?.startsWith('retry:') ? input.busyAction.slice('retry:'.length) : null;
  if (retrying) {
    return {
      tone: 'info',
      title: `Retrying ${scopeLabel(retrying)}…`,
      body: 'Everything else stays on screen while we try again.',
      actions: [],
      retryOne: [],
      busy: true,
    };
  }
  switch (input.state) {
    case 'partial':
    case 'rejected': {
      const refused = input.state === 'rejected';
      const scopes = refused ? input.rejected : input.unavailable;
      if (!scopes.length) return null;
      const many = scopes.length > 2;
      const title = refused
        ? scopes.length === 1 ? `${capitalize(scopes[0] === 'history' ? 'check history' : scopeLabel(scopes[0]))} couldn't be loaded` : `Some check data couldn't be loaded: ${many ? `${scopes.length} parts` : scopeList(scopes)}`
        : `Some check data is unavailable: ${many ? `${scopes.length} parts` : scopeList(scopes)}`;
      const body = refused
        ? 'The Observatory refused this part of the request. Other parts may still work.'
        : many
          ? `${capitalize(scopeList(scopes, 3))} did not answer. What is shown is still correct.`
          : `Everything else on this page is up to date. Only the ${scopeList(scopes)} ${scopes.length === 1 ? 'part' : 'parts'} did not answer.`;
      return {
        tone: refused ? 'danger' : 'warning',
        title,
        body,
        actions: [{ label: 'Retry all', action: 'retry-all', primary: true }, ...(many ? [] : retryButtons(scopes))],
        retryOne: many ? retryButtons(scopes) : [],
        busy: false,
      };
    }
    case 'disconnected':
      return {
        tone: 'warning',
        title: 'Live updates paused',
        body: input.lastUpdatedAt
          ? `Showing what was loaded at ${formatClockTime(input.lastUpdatedAt, now)}. Updates resume when the connection is back.`
          : 'Showing what was loaded last. Updates resume when the connection is back.',
        actions: [{ label: 'Try again', action: 'reconnect', primary: true }],
        retryOne: [],
        busy: false,
      };
    case 'provider-unavailable':
      return {
        tone: 'warning',
        title: "The AI judge isn't running",
        body: "Rule-based checks still work. AI-judged scores will show once it's back.",
        actions: [{ label: 'Try again', action: 'reload', primary: true }],
        retryOne: [],
        busy: false,
      };
    case 'stale':
      return {
        tone: 'warning',
        title: 'Some numbers may be out of date',
        body: "A live update couldn't be applied. Refresh to load the latest.",
        actions: [{ label: 'Refresh', action: 'refresh', primary: true }],
        retryOne: [],
        busy: false,
      };
    case 'unauthorized':
      return {
        tone: 'danger',
        title: 'Your session ended',
        body: 'Sign in again to keep working. Nothing you entered was lost.',
        actions: [{ label: 'Sign in', action: 'sign-in', primary: true }],
        retryOne: [],
        busy: false,
      };
    case 'error':
      if (input.hasData) {
        return {
          tone: 'warning',
          title: "Some check data couldn't be refreshed",
          body: "What's shown may be out of date. Try again in a moment.",
          actions: [{ label: 'Try again', action: 'reload', primary: true }],
          retryOne: [],
          busy: false,
        };
      }
      return {
        tone: 'danger',
        title: "Couldn't load the check data",
        body: "The Observatory didn't answer. Try again in a moment.",
        actions: [{ label: 'Try again', action: 'reload', primary: true }],
        retryOne: [],
        busy: false,
      };
    default:
      return null;
  }
}

/**
 * Missing check data banner (OBS-Q-17) for every page that shows EvaluationWorkspaceStore data
 * (/quality, /quality/history, /more/experiments). Renders nothing while the data is fine.
 */
@Component({
  selector: 'obs-quality-data-banner',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (model(); as banner) {
      <aura-status-message [tone]="banner.tone" [title]="banner.title" [live]="banner.tone === 'danger' ? 'assertive' : 'polite'">
        <p class="body">{{ banner.body }}</p>
        @if (banner.busy) {
          <div class="actions">
            <button auraButton type="button" size="sm" busy disabled>Retrying…</button>
          </div>
        } @else if (banner.actions.length || banner.retryOne.length) {
          <div class="actions">
            @for (button of banner.actions; track button.label) {
              <button auraButton type="button" size="sm" [variant]="button.primary ? 'primary' : 'secondary'" [disabled]="storeBusy() && button.action !== 'reconnect' && button.action !== 'sign-in'" (click)="run(button)">
                {{ button.label }}
              </button>
            }
          </div>
          @if (banner.retryOne.length) {
            <details class="one">
              <summary>Retry one part</summary>
              <div class="actions">
                @for (button of banner.retryOne; track button.label) {
                  <button auraButton type="button" size="sm" [disabled]="storeBusy()" (click)="run(button)">{{ button.label }}</button>
                }
              </div>
            </details>
          }
        }
      </aura-status-message>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    :host:empty { display: none; }
    .body { margin: 2px 0 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .one { margin-top: var(--space-2); }
    .one summary { cursor: pointer; font: var(--text-label); min-height: 24px; display: inline-flex; align-items: center; }
  `],
})
export class ObsQualityDataBannerComponent {
  /** Scopes the page already explains next to its own content (e.g. Check history), left out here. */
  @Input() set handledScopes(value: ReadonlyArray<string>) { this.handled.set(value ?? []); }
  private readonly handled = signal<ReadonlyArray<string>>([]);
  private readonly store = inject(EvaluationWorkspaceStore);
  private readonly session = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);

  readonly model = computed(() => qualityBannerModel({
    state: this.store.state(),
    unavailable: this.store.unavailableScopes().filter((scope) => !this.handled().includes(scope)),
    rejected: this.store.rejectedScopes().filter((scope) => !this.handled().includes(scope)),
    busyAction: this.handled().some((scope) => this.store.busyAction() === `retry:${scope}`) ? null : this.store.busyAction(),
    lastUpdatedAt: this.store.lastUpdatedAt(),
    hasData: this.store.hasData(),
  }));
  /** Another store action is running: its retry would be ignored, so the buttons wait. */
  readonly storeBusy = computed(() => !!this.store.busyAction());

  run(button: QualityBannerButton): void {
    switch (button.action) {
      case 'retry-scope': if (button.scope) void this.store.retryScope(button.scope); break;
      case 'retry-all': case 'reload': void this.store.load(); break;
      case 'reconnect': this.session.reconnectEvaluationLive(); break;
      case 'refresh': this.refresh.request(); break;
      case 'sign-in': this.session.requireSession(); break;
    }
  }
}
