import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import type { MemoryDetail } from '@aura/aura-api-client';
import { ButtonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { shortDate } from './memory-detail-words';

/** Required decorator inputs are set before the first render. */
function unset<T>(): T { return undefined as unknown as T; }

/** MEM-16: what a turned-off, archived, replaced or contradicted memory means, with the way back. */
@Component({
  selector: 'aura-memory-detail-banner',
  standalone: true,
  imports: [ButtonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (detailValue().status) {
      @case ('disabled') {
        <aura-status-message tone="info" title="Turned off" live="off">
          <p>Assistants won't use this until you turn it back on. Nothing was deleted.</p>
          <button auraButton variant="primary" size="sm" type="button" icon="play" [disabled]="disabledValue()" (click)="turnBackOn.emit()">Turn back on</button>
        </aura-status-message>
      }
      @case ('archived') {
        <aura-status-message tone="info" [title]="'Archived on ' + date(detailValue().archivedAt ?? detailValue().updatedAt)" live="off">
          <p>Assistants don't use it and it's hidden from your list. Bring it back any time.</p>
        </aura-status-message>
      }
      @case ('superseded') {
        <aura-status-message tone="info" title="Replaced" live="off">
          <p>A newer memory replaces this one, so assistants don't use it.</p>
          <button auraButton size="sm" type="button" icon="play" [disabled]="disabledValue()" (click)="turnBackOn.emit()">Turn back on</button>
        </aura-status-message>
      }
      @case ('disputed') {
        <aura-status-message tone="warning" title="Contradicted" live="off">
          <p>Another memory says otherwise. Correct this one, or turn it back on if it's right.</p>
          <button auraButton size="sm" type="button" icon="play" [disabled]="disabledValue()" (click)="turnBackOn.emit()">Turn back on</button>
        </aura-status-message>
      }
    }
  `,
  styles: [`
    :host { display: block; }
    :host:empty { display: none; }
    p { margin: 0 0 var(--space-2); }
    p:last-child { margin-bottom: 0; }
  `],
})
export class MemoryDetailBannerComponent {
  readonly detailValue = signal<MemoryDetail>(unset<MemoryDetail>());
  @Input({ required: true }) set detail(value: MemoryDetail) { this.detailValue.set(value); }
  readonly disabledValue = signal<boolean>(false);
  @Input() set disabled(value: boolean) { this.disabledValue.set(value); }
  @Output() readonly turnBackOn = new EventEmitter<void>();
  date(value: string | null): string { return shortDate(value); }
}
