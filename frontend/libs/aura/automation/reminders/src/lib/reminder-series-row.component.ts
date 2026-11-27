import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconButtonComponent, IconComponent, MenuComponent, MenuItemComponent, MenuSeparatorComponent, MenuTriggerDirective, PillComponent } from '@aura/shared/ui';
import { Repeat } from 'lucide';
import { ReminderActions } from './reminder-actions';
import { dateTimeLabel, daysFrom, shortWhen, timeLabel } from './reminder-format';
import type { ReminderSeriesRouteAction } from './reminder-hub';
import type { ReminderSeries } from './reminder-models';
import { describeRecurrence } from './reminder-recurrence';
import { ReminderStore } from './reminder-store';

/** Repeating reminder in the Upcoming agenda (active or paused) with its … menu (REM-11). */
@Component({
  selector: 'aura-reminder-series-row',
  standalone: true,
  imports: [RouterLink, IconComponent, IconButtonComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuSeparatorComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './reminder-row.css',
  template: `
    <div class="row" [class.pending]="busy()">
      <span class="ico" [class.accent]="!paused()"><aura-icon [icon]="repeatIcon" [size]="18" /></span>
      <a class="main" [id]="'series-' + series.id" [routerLink]="['/reminders/series', series.id]" [state]="{ returnFocusRequested: true, returnFocusId: 'series-' + series.id }" [title]="series.content" (click)="opened.emit('series-' + series.id)">
        <span class="title">{{ series.content }}</span>
        <span class="meta">
          @if (paused()) { {{ rule() }} · <span class="rep">no reminders until you resume</span> }
          @else { {{ when() }} · <span class="rep"><aura-icon [icon]="repeatIcon" [size]="13" />{{ rule() }}</span> }
        </span>
      </a>
      @if (paused()) { <aura-pill class="status" tone="neutral">Paused</aura-pill> }
      <button auraIconButton type="button" icon="ellipsis" [attr.aria-label]="'More options for ' + series.content" [disabled]="busy()" [auraMenuTriggerFor]="menu"></button>
    </div>
    <ng-template #menu>
      <aura-menu>
        @if (paused()) {
          <button auraMenuItem type="button" icon="play" (triggered)="resume()">Resume</button>
          <button auraMenuItem type="button" icon="undo" [disabled]="true">Skip next comes back once it's resumed</button>
        } @else {
          <button auraMenuItem type="button" icon="undo" (triggered)="openWith('skip')"><span class="menu-row"><span>Skip next</span>@if (skipHint()) { <span class="menu-hint">{{ skipHint() }}</span> }</span></button>
          <button auraMenuItem type="button" icon="pause" (triggered)="pause()">Pause</button>
        }
        <button auraMenuItem type="button" icon="pencil" (triggered)="openWith('edit')">Edit repeat</button>
        <a auraMenuItem icon="external-link" [routerLink]="['/reminders/series', series.id]">Open reminder page</a>
        <aura-menu-separator />
        <button auraMenuItem type="button" icon="stop" tone="danger" (triggered)="openWith('stop')">Stop repeating…</button>
      </aura-menu>
    </ng-template>
  `,
})
export class ReminderSeriesRowComponent {
  private readonly actions = inject(ReminderActions);
  private readonly store = inject(ReminderStore);
  @Input({ required: true }) series!: ReminderSeries;
  @Input() showDate = false;
  @Input() now: Date = new Date();
  @Output() readonly opened = new EventEmitter<string>();
  /** Skip next / Edit repeat / Stop repeating open FR-B's series page with `?action=`. */
  @Output() readonly action = new EventEmitter<{ readonly series: ReminderSeries; readonly action: ReminderSeriesRouteAction }>();
  readonly repeatIcon = Repeat;

  paused(): boolean { return this.series.status === 'paused'; }
  busy(): boolean { return this.store.saving() && this.store.seriesMutationOutcome() === 'pending'; }
  /** Same words as the drawer and the repeating reminder page (one formatter). */
  rule(): string { return this.series.recurrence ? describeRecurrence(this.series.recurrence) : this.series.readableRule || 'Repeats'; }
  when(): string { const next = this.series.nextOccurrence; return next ? (this.showDate ? dateTimeLabel(next) : timeLabel(next)) : ''; }
  skipHint(): string { const next = this.series.nextOccurrence; if (!next) return ''; return daysFrom(new Date(next), this.now) === 0 ? `today ${timeLabel(next)}` : shortWhen(next, this.now); }
  pause(): void { void this.actions.pauseSeries(this.series); }
  resume(): void { void this.actions.resumeSeries(this.series); }
  openWith(action: ReminderSeriesRouteAction): void { this.action.emit({ series: this.series, action }); }
}
