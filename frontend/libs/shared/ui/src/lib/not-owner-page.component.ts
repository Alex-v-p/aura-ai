import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, booleanAttribute } from '@angular/core';
import { ButtonComponent } from './button.component';

export const NOT_OWNER_TITLE = 'This Aura belongs to someone else';
export const NOT_OWNER_MESSAGE = "You're signed in with an account that can't open this Aura. Sign out, then sign in with the owner's account.";
export const NOT_OWNER_BRAND = 'Aura';

/**
 * Full-page card for someone signed in with the wrong account. Has the page h1; the host
 * page provides the <main> landmark. Defaults are Aura's copy; another app passes its own
 * `title`, `message` and `brand`.
 */
@Component({
  selector: 'aura-not-owner-page',
  standalone: true,
  imports: [ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input; keep a static title="…" from becoming a host tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <div class="wrap">
      <div class="card">
        <div class="brand"><span class="brand-mark" aria-hidden="true">✦</span><span class="brand-name">{{ brand }}</span></div>
        <h1>{{ title }}</h1>
        <p class="message">{{ message }}</p>
        @if (accountName) { <p class="account">Signed in as <strong>{{ accountName }}</strong></p> }
        <button auraButton class="sign-out" type="button" variant="primary" icon="log-out" [busy]="busy"
          [attr.aria-disabled]="busy ? 'true' : null" (click)="requestSignOut()">{{ busy ? 'Signing out…' : 'Sign out' }}</button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .wrap { align-items: center; box-sizing: border-box; display: flex; justify-content: center; min-height: min(100dvh, 640px); padding: 48px 16px; }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--shadow-sm); box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; max-width: 480px; overflow-wrap: anywhere; padding: 32px; width: 100%; }
    .brand { align-items: center; color: var(--text); display: flex; font: var(--text-card-title); font-size: 1.0625rem; gap: 10px; margin-bottom: 12px; }
    .brand-mark { align-items: center; background: var(--accent); border-radius: var(--r-sm); color: var(--on-accent); display: flex; font-size: 15px; height: 28px; justify-content: center; width: 28px; }
    h1 { color: var(--text); font: var(--text-section); font-size: 1.5rem; margin: 0; }
    .message { color: var(--text-muted); font: var(--text-body); margin: 0; }
    .account { color: var(--text); font: var(--text-meta); margin: 0; }
    .sign-out { align-self: flex-start; margin-top: 8px; }
    @media (max-width: 760px) { .card { padding: 24px; } .sign-out { align-self: stretch; } }
  `],
})
export class NotOwnerPageComponent {
  @Input() title = NOT_OWNER_TITLE;
  @Input() message = NOT_OWNER_MESSAGE;
  /** Product name next to the mark above the heading. */
  @Input() brand = NOT_OWNER_BRAND;
  @Input() accountName = '';
  @Input({ transform: booleanAttribute }) busy = false;
  @Output() readonly signOut = new EventEmitter<void>();

  requestSignOut(): void { if (!this.busy) this.signOut.emit(); }
}
