import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, IconComponent, PageHeaderComponent, type AuraIconName } from '@aura/shared/ui';
import { checkStatusWord, type CheckStatus, type ChecksView, type TodayStripView, type VerdictView } from './health-view-model';

const CHECK_ICON: Record<CheckStatus, AuraIconName> = { met: 'circle-check', not_met: 'circle-x', unknown: 'circle-help' };

/**
 * Verdict card (OBS-H-13): the page's h1 is the verdict itself, then the "Based on 4 checks"
 * explainer (OBS-H-14) and the "Today" strip (answers + failed, OBS-H-15).
 */
@Component({
  selector: 'obs-health-verdict',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, PageHeaderComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="verdict-card" aria-labelledby="health-verdict">
      <div class="verdict">
        <span class="big" [class]="'big tone-' + verdict.tone" aria-hidden="true">
          <aura-icon [name]="verdict.icon" [size]="34" />
        </span>
        <div class="copy">
          <aura-page-header headingId="health-verdict" [title]="verdict.title" [description]="verdict.message">
            @if (sessionEnded) {
              <a auraButton variant="primary" size="sm" [href]="signInHref">Sign in as owner</a>
            }
            @if (verdict.kind === 'cannot_check') {
              <button auraButton type="button" size="sm" icon="refresh" [busy]="busy" [disabled]="busy" (click)="retry.emit()">
                Try again
              </button>
            }
          </aura-page-header>

          <details #explainer class="checks">
            <summary #explainerSummary (keydown.escape)="closeExplainer()">
              <aura-icon name="info" [size]="16" />
              Based on {{ checks.checks.length }} checks
            </summary>
            <div class="checks-box" role="note">
              <p class="intro">{{ checks.intro }}</p>
              <ul>
                @for (check of checks.checks; track check.rule) {
                  <li [class]="'check status-' + check.status">
                    <aura-icon class="check-icon" [name]="checkIcon(check.status)" [size]="18" />
                    <span class="check-text">
                      <span class="rule">{{ check.rule }}</span>
                      <span class="value">{{ check.value }}</span>
                    </span>
                    <span class="word">{{ statusWord(check.status) }}</span>
                  </li>
                }
              </ul>
              <p class="closing">{{ checks.closing }}</p>
              <p class="scope">{{ checks.note }}</p>
            </div>
          </details>
        </div>
      </div>

      <div class="strip">
        <span class="strip-label">{{ today.label }}</span>
        @if (today.empty) {
          <span>No answers yet today</span>
        } @else {
          <span class="num"><b>{{ today.answers }}</b></span>
          <span class="sep" aria-hidden="true"></span>
          <span class="num" [class.failed]="today.failures > 0"><b>{{ today.failed }}</b></span>
          @if (today.cancelled; as cancelled) {
            <span class="sep" aria-hidden="true"></span>
            <span class="num">{{ cancelled }}</span>
          }
          <a auraButton size="sm" routerLink="/problems">{{ today.linkLabel }}</a>
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .verdict-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 28px; }
    .verdict { align-items: flex-start; display: flex; gap: 20px; }
    .big { align-items: center; border-radius: 18px; display: flex; flex: 0 0 64px; height: 64px; justify-content: center; width: 64px; }
    .tone-success { background: var(--success-surface); color: var(--success-text); }
    .tone-warning { background: var(--warning-surface); color: var(--warning-text); }
    .tone-danger { background: var(--danger-surface); color: var(--danger-text); }
    .tone-neutral { background: var(--surface-subtle); color: var(--text-muted); }
    .copy { display: flex; flex: 1 1 auto; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .checks > summary { align-items: center; color: var(--text-muted); cursor: pointer; display: inline-flex; font: var(--text-meta); gap: 4px; list-style: none; min-height: 24px; width: fit-content; }
    .checks > summary::-webkit-details-marker { display: none; }
    .checks > summary:hover { color: var(--text); }
    .checks-box { background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-md); box-shadow: var(--shadow-md); box-sizing: border-box; font: var(--text-meta); margin-top: 10px; max-width: 520px; padding: 14px 16px; }
    .intro { color: var(--text); font-weight: 600; margin: 0; }
    ul { display: flex; flex-direction: column; gap: 10px; list-style: none; margin: 10px 0 0; padding: 0; }
    .check { align-items: flex-start; display: flex; gap: 8px; }
    .check-icon { flex: 0 0 auto; margin-top: 1px; }
    .check-text { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
    .rule { color: var(--text); }
    .value { color: var(--text-muted); }
    .word { flex: 0 0 auto; font-weight: 600; }
    .status-met .check-icon, .status-met .word { color: var(--success-text); }
    .status-not_met .check-icon, .status-not_met .word { color: var(--danger-text); }
    .status-unknown .check-icon, .status-unknown .word { color: var(--text-muted); }
    .closing { color: var(--text-muted); margin: 10px 0 0; }
    .scope { border-top: 1px solid var(--border); color: var(--text-muted); font-size: 12px; margin: 10px 0 0; padding-top: 8px; }
    .strip { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; font-size: 15px; gap: var(--space-3) 20px; margin-top: 20px; padding-top: var(--space-4); }
    .strip-label { color: var(--text-muted); }
    .strip .failed b { color: var(--danger-text); }
    .sep { background: var(--border); height: 20px; width: 1px; }
    @media (max-width: 760px) {
      .verdict-card { padding: 20px; }
      .verdict { gap: 14px; }
      .big { border-radius: 14px; flex-basis: 48px; height: 48px; width: 48px; }
      .strip { gap: 10px; }
      .sep { display: none; }
    }
    @media (pointer: coarse) { .checks > summary { min-height: 44px; } }
  `],
})
export class ObsHealthVerdictComponent {
  @Input({ required: true }) verdict!: VerdictView;
  @Input({ required: true }) checks!: ChecksView;
  @Input({ required: true }) today!: TodayStripView;
  @Input() sessionEnded = false;
  @Input() signInHref = '';
  @Input() busy = false;
  @Output() readonly retry = new EventEmitter<void>();

  @ViewChild('explainer') private explainer?: ElementRef<HTMLDetailsElement>;
  @ViewChild('explainerSummary') private explainerSummary?: ElementRef<HTMLElement>;

  checkIcon(status: CheckStatus): AuraIconName { return CHECK_ICON[status]; }
  statusWord(status: CheckStatus): string { return checkStatusWord(status); }

  closeExplainer(): void {
    const details = this.explainer?.nativeElement;
    if (!details?.open) return;
    details.open = false;
    this.explainerSummary?.nativeElement.focus();
  }
}
