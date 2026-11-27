import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild } from '@angular/core';
import { ButtonComponent, IconComponent, type AuraIconName } from '@aura/shared/ui';
import { WifiOff, type IconNode } from 'lucide';
import { ownerLoginHref, type ObservatoryAuthState } from '../../observatory-models';
import { obsAuthCopy, type ObsAuthAction, type ObsAuthButton, type ObsAuthCopy } from './auth-copy';

/**
 * Whole-page session states (OBS-H-04..10): checking, sign in, signed out, expired, sign-in
 * denied or failed, sign-out not confirmed, identity service down. The shell renders it inside
 * <main> under a brand-only header. The h1 takes focus when the state changes (focus()).
 */
@Component({
  selector: 'obs-auth-state-page',
  standalone: true,
  imports: [NgTemplateOutlet, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" [attr.aria-labelledby]="'auth-title'" [attr.aria-busy]="checking ? 'true' : null">
      @if (copy.announcement) {
        <div class="sr-only" role="status" aria-live="polite">{{ copy.announcement }}</div>
      }
      <div class="icon" [class]="'icon tone-' + copy.tone" aria-hidden="true">
        @if (checking) {
          <span class="spin"></span>
        } @else if (iconNode; as node) {
          <aura-icon [icon]="node" [size]="24" />
        } @else {
          <aura-icon [name]="iconName" [size]="24" />
        }
      </div>
      <p class="kicker">Aura Observatory</p>
      <h1 #heading id="auth-title" tabindex="-1">{{ copy.title }}</h1>
      @if (checking) {
        <p class="msg" role="status">{{ copy.message }}</p>
      } @else {
        @if (copy.namesAccount && accountName) {
          <p class="msg">You're signed in as <strong class="account">{{ accountName }}</strong>.</p>
        }
        <p class="msg">{{ copy.message }}</p>
      }
      @if (copy.primary || copy.secondary) {
        <div class="acts">
          @if (copy.primary; as button) {
            <ng-container *ngTemplateOutlet="action; context: { $implicit: button, primary: true }" />
          }
          @if (copy.secondary; as button) {
            <ng-container *ngTemplateOutlet="action; context: { $implicit: button, primary: false }" />
          }
        </div>
      }
      @if (copy.footnote) { <p class="foot">{{ copy.footnote }}</p> }
    </section>

    <ng-template #action let-button let-primary="primary">
      @if (button.action === 'login' && !busy) {
        <a auraButton [variant]="primary ? 'primary' : 'secondary'" [href]="loginHref">{{ button.label }}</a>
      } @else if (button.action === 'login') {
        <!-- While another action runs, sign-in waits: a disabled button, not a dead link. -->
        <button auraButton type="button" [variant]="primary ? 'primary' : 'secondary'" disabled>{{ button.label }}</button>
      } @else {
        <button auraButton type="button" [variant]="primary ? 'primary' : 'secondary'" [busy]="busy"
          [disabled]="busy" (click)="run(button)">{{ busy && button.busyLabel ? button.busyLabel : button.label }}</button>
      }
    </ng-template>
  `,
  styles: [`
    :host { align-items: flex-start; box-sizing: border-box; display: flex; justify-content: center; padding: 96px 24px 48px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); box-sizing: border-box; display: flex; flex-direction: column; gap: 14px; max-width: 520px; overflow-wrap: anywhere; padding: 32px; width: 100%; }
    .icon { align-items: center; border-radius: 14px; display: flex; height: 48px; justify-content: center; width: 48px; }
    .tone-accent { background: var(--accent-subtle); color: var(--accent-text); }
    .tone-neutral { background: var(--surface-sunken); color: var(--text-muted); }
    .tone-warning { background: var(--warning-surface); color: var(--warning-text); }
    .tone-danger { background: var(--danger-surface); color: var(--danger-text); }
    .spin { animation: obs-spin 1s linear infinite; border: 3px solid currentColor; border-radius: 999px; border-right-color: transparent; box-sizing: border-box; height: 22px; width: 22px; }
    @keyframes obs-spin { to { transform: rotate(360deg); } }
    .kicker { color: var(--text-muted); font: var(--text-label); font-size: .8125rem; margin: 0; }
    h1 { color: var(--text); font: 700 1.625rem/1.2 var(--font-sans); letter-spacing: -.01em; margin: 0; }
    h1:focus { outline: none; }
    h1:focus-visible { outline: 2px solid var(--focus); outline-offset: 4px; }
    .msg { color: var(--text-muted); font: var(--text-body); margin: 0; }
    .account { color: var(--text); font-weight: 600; }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
    .foot { border-top: 1px solid var(--border); color: var(--text-muted); font: var(--text-meta); margin: 4px 0 0; padding-top: 12px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      :host { padding: 32px 16px 96px; }
      .card { padding: 24px; }
      h1 { font-size: 1.375rem; }
      .acts > * { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) { .spin { animation-duration: 3s; } }
  `],
})
export class ObsAuthStatePageComponent {
  @Input({ required: true }) state: ObservatoryAuthState = 'checking';
  /** Where sign-in returns to (path + query of the page the owner asked for). */
  @Input() returnPath = '/';
  /** Signed-in account for the "not the owner" page, when known. */
  @Input() accountName: string | null = null;
  /** A retry (sign-out or session check) is running. */
  @Input() busy = false;
  @Output() readonly retryLogout = new EventEmitter<void>();
  @Output() readonly retrySession = new EventEmitter<void>();
  @Output() readonly signOut = new EventEmitter<void>();

  @ViewChild('heading') private heading?: ElementRef<HTMLHeadingElement>;

  get copy(): ObsAuthCopy { return obsAuthCopy(this.state); }
  get checking(): boolean { return this.state === 'checking'; }
  get loginHref(): string { return ownerLoginHref('', this.returnPath); }
  get iconNode(): IconNode | null { return this.copy.icon === 'wifi-off' ? WifiOff : null; }
  get iconName(): AuraIconName {
    const icon = this.copy.icon;
    return icon === 'checking' || icon === 'wifi-off' ? 'loader' : icon;
  }

  focus(): void { this.heading?.nativeElement.focus(); }

  run(button: ObsAuthButton): void {
    if (this.busy) return;
    const handlers: Record<Exclude<ObsAuthAction, 'login'>, () => void> = {
      'retry-logout': () => this.retryLogout.emit(),
      'retry-session': () => this.retrySession.emit(),
      'sign-out': () => this.signOut.emit(),
    };
    if (button.action !== 'login') handlers[button.action]();
  }
}
