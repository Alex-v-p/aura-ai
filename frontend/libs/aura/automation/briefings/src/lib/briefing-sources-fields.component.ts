import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { documentTypeLabel, formatDocumentSize } from '@aura/aura/knowledge/documents';
import {
  ButtonComponent,
  EmptyStateComponent,
  IconComponent,
  LoadMoreComponent,
  LoadingStateComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { BriefingStore } from './briefing-store';
import { friendlyFieldError } from './briefing-format';

/** BRF-03: "What to include" on the new-briefing form (reminders always, calendar and file checklists, source states). */
@Component({
  selector: 'aura-briefing-sources-fields',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ButtonComponent, EmptyStateComponent, IconComponent, LoadMoreComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="include" aria-labelledby="briefing-include-heading">
      <div class="head">
        <h3 id="briefing-include-heading" tabindex="-1">What to include</h3>
        <p class="aura-meta">Pick at least one calendar and one file.</p>
      </div>

      @switch (store.sourceState()) {
        @case ('calendar-error') {
          <aura-status-message tone="warning" title="Your calendar needs reconnecting">
            Aura lost access. Reconnect to pick calendars.
            <div class="banner-actions"><a auraButton size="sm" routerLink="/integrations/calendar">Reconnect</a></div>
          </aura-status-message>
        }
        @case ('documents-sign-in') {
          <aura-status-message tone="warning" title="Your session ended">
            Sign in again to finish. Your draft is kept on this page.
            <div class="banner-actions"><button auraButton type="button" size="sm" (click)="signIn.emit()">Sign in again</button></div>
          </aura-status-message>
        }
        @case ('documents-forbidden') {
          <aura-status-message tone="warning" title="You don't have permission to use these files">
            Ask the owner, or pick other files.
            <div class="banner-actions"><a auraButton size="sm" routerLink="/documents">Review file access</a></div>
          </aura-status-message>
        }
        @case ('documents-error') { <ng-container [ngTemplateOutlet]="retryBanner" /> }
        @case ('checking') { <ng-container [ngTemplateOutlet]="retryBanner" /> }
      }
      <ng-template #retryBanner>
        <aura-status-message tone="danger" title="Some sources didn't load">
          Your picks are kept. Create stays off until the lists are complete.
          <div class="banner-actions"><button auraButton type="button" size="sm" icon="refresh" [busy]="store.sourcesLoading()" (click)="retry()">Retry sources</button></div>
        </aura-status-message>
      </ng-template>

      <div class="box">
        <label class="check is-fixed">
          <input type="checkbox" checked disabled aria-describedby="briefing-reminders-note" />
          <span><b>Your reminders</b><span class="sub" id="briefing-reminders-note">Always included</span></span>
        </label>
      </div>

      <fieldset [attr.aria-describedby]="calendarError() ? 'calendarIds-error' : null">
        <legend>Calendars</legend>
        @if (store.calendarsLoading() && !store.listedCalendars().length) {
          <aura-loading-state label="Loading calendars…" skeleton="row" [count]="2" />
        } @else if (store.sourceState() === 'calendar-not-connected' || (!store.listedCalendars().length && !store.calendarsHaveMore() && store.sourceState() !== 'calendar-error')) {
          <aura-empty-state icon="calendar" [headingLevel]="3" title="No calendar connected" message="Connect your calendar so Aura can include your day.">
            <a auraButton routerLink="/integrations/calendar">Connect a calendar</a>
          </aura-empty-state>
        } @else if (store.listedCalendars().length) {
          <div class="box">
            @for (calendar of store.listedCalendars(); track calendar.id) {
              <label class="check">
                <input type="checkbox" [checked]="calendarPicked(calendar.id)" (change)="store.toggleCalendar(calendar.id)" />
                <span><b>{{ calendar.displayName }}</b></span>
              </label>
            }
          </div>
        }
        <div class="row">
          @if (store.calendarsHaveMore()) {
            <button auraButton type="button" size="sm" [busy]="store.calendarsLoading()" (click)="store.loadMoreCalendars()">{{ store.calendarsLoading() ? 'Loading…' : 'Load more calendars' }}</button>
          }
          @if (store.listedCalendars().length) { <a class="aura-meta" routerLink="/integrations/calendar">Manage calendars in Connections</a> }
        </div>
        @if (calendarError(); as message) { <p class="field-error" id="calendarIds-error"><aura-icon name="circle-alert" [size]="16" />{{ message }}</p> }
      </fieldset>

      <fieldset [attr.aria-describedby]="documentError() ? 'documentIds-error' : null">
        <legend>Files</legend>
        @if (store.documentsLoading() && !store.listedDocuments().length) {
          <aura-loading-state label="Loading files…" skeleton="row" [count]="3" />
        } @else if (!store.listedDocuments().length && !store.documentsHaveMore() && store.sourceState() !== 'documents-forbidden' && store.sourceState() !== 'documents-error' && store.sourceState() !== 'documents-sign-in') {
          <aura-empty-state icon="file-text" [headingLevel]="3" title="No ready files yet" message="Add a file in Library › Files. Only files Aura has finished reading can be used.">
            <a auraButton routerLink="/documents">Review file access</a>
          </aura-empty-state>
        } @else if (store.listedDocuments().length) {
          <div class="box">
            @for (document of store.listedDocuments(); track document.id) {
              <label class="check">
                <input type="checkbox" [checked]="documentPicked(document.id)" [attr.aria-describedby]="'briefing-file-' + document.id" (change)="store.toggleDocument(document.id)" />
                <span><b>{{ document.filename }}</b><span class="sub" [id]="'briefing-file-' + document.id">{{ fileFacts(document) }}</span></span>
              </label>
            }
          </div>
        }
        @if (store.listedDocuments().length || store.documentsHaveMore()) {
          <p class="aura-meta">Only files that are ready can be used. {{ pickedFiles() }} picked.</p>
          @if (store.documentsHaveMore()) {
            <aura-load-more [shown]="store.listedDocuments().length" [hasMore]="true" [loading]="store.documentsLoading()" [itemLabel]="store.listedDocuments().length === 1 ? 'ready file' : 'ready files'" (loadMore)="store.loadMoreDocuments()" />
          }
        }
        @if (documentError(); as message) { <p class="field-error" id="documentIds-error"><aura-icon name="circle-alert" [size]="16" />{{ message }}</p> }
      </fieldset>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .include { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .head h3 { font: var(--text-section); margin: 0; }
    .head h3:focus { outline: none; }
    .head p { margin: var(--space-1) 0 0; }
    fieldset { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    legend { font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .box { border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; overflow: hidden; }
    .check { align-items: flex-start; cursor: pointer; display: flex; gap: var(--space-3); min-height: 44px; padding: var(--space-3) var(--space-4); }
    .check + .check { border-top: 1px solid var(--border); }
    .check:hover { background: var(--surface-subtle); }
    .check input { accent-color: var(--accent); flex: 0 0 auto; height: 18px; margin: 2px 0 0; width: 18px; }
    .check > span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .check b { font: var(--text-label); overflow-wrap: anywhere; }
    .check .sub { color: var(--text-muted); font: var(--text-meta); }
    .check.is-fixed { cursor: default; }
    .check.is-fixed:hover { background: none; }
    .row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .row:empty { display: none; }
    p.aura-meta { margin: 0; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-3); }
    .field-error { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); gap: 6px; margin: 0; }
  `],
})
export class BriefingSourcesFieldsComponent {
  readonly store = inject(BriefingStore);
  @Output() readonly signIn = new EventEmitter<void>();

  readonly pickedFiles = computed(() => this.store.draft().documentIds.length);
  readonly calendarError = computed(() => friendlyFieldError('calendarIds', this.store.errors()['calendarIds']));
  readonly documentError = computed(() => friendlyFieldError('documentIds', this.store.errors()['documentIds']));

  calendarPicked(id: string): boolean { return this.store.draft().calendarIds.includes(id); }
  documentPicked(id: string): boolean { return this.store.draft().documentIds.includes(id); }
  retry(): void { void this.store.retrySources(); }

  fileFacts(document: { readonly mediaType: Parameters<typeof documentTypeLabel>[0] | null; readonly byteCount: number }): string {
    return [document.mediaType ? documentTypeLabel(document.mediaType) : null, document.byteCount ? formatDocumentSize(document.byteCount) : null].filter(Boolean).join(' · ') || 'Ready';
  }
}
