import { ChangeDetectionStrategy, Component, DestroyRef, EventEmitter, Injector, Input, Output, afterNextRender, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { WorkflowInputFieldDefinition } from '@aura/aura-api-client';
import { WorkflowStore } from './workflow-store';
import { DEFAULT_WAIT_HORIZON_SECONDS, humanizeInputName, localTimeZoneLabel } from './workflow-run-words';

const valueOf = (event: Event): string => (event.target as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';

/** Largest answer the backend accepts for a text input (UTF-8 bytes). */
export const WORKFLOW_TEXT_INPUT_MAX_BYTES = 8192;

/**
 * WF-14 Run now. The parent owns `open`; the dialog closes on `(closed)` and emits `(started)` with
 * the new run id, then opens the run view. A workflow without run inputs starts at once: no form,
 * only a dialog if starting fails. Dates and times are local fields, converted to an RFC 3339 instant.
 */
@Component({
  selector: 'aura-workflow-run-now-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, FieldComponent, AuraInputDirective, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workflow-run-now-dialog.component.html',
  styleUrl: './workflow-run-now-dialog.component.css',
})
export class WorkflowRunNowDialogComponent {
  readonly store = inject(WorkflowStore);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private destroyed = false;
  constructor() { inject(DestroyRef).onDestroy(() => { this.destroyed = true; }); }

  private readonly isOpen = signal(false);
  private readonly targetId = signal('');
  @Input() set open(value: boolean) { const next = Boolean(value); const was = this.isOpen(); this.isOpen.set(next); if (next && !was) this.onOpened(); }
  get open(): boolean { return this.isOpen(); }
  @Input({ required: true }) set workflowId(value: string) { this.targetId.set(value ?? ''); }
  get workflowId(): string { return this.targetId(); }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly started = new EventEmitter<string>();

  readonly texts = signal<Readonly<Record<string, string>>>({});
  readonly dates = signal<Readonly<Record<string, string>>>({});
  readonly times = signal<Readonly<Record<string, string>>>({});
  readonly errors = signal<Readonly<Record<string, string>>>({});
  readonly starting = signal(false);
  readonly failure = signal<{ readonly unknown: boolean; readonly message: string } | null>(null);
  readonly announcement = signal('');
  readonly zone = localTimeZoneLabel();
  readonly maxBytes = WORKFLOW_TEXT_INPUT_MAX_BYTES;
  readonly label = humanizeInputName;

  readonly workflowName = computed(() => this.store.selectedWorkflow()?.id === this.targetId() ? this.store.selectedWorkflow()?.displayName ?? 'this workflow' : 'this workflow');
  /** The saved version that runs; null while the workflow has not been saved and used yet. */
  readonly revision = computed(() => { const revision = this.store.revision(); return this.store.selectedWorkflow()?.id === this.targetId() && revision?.status === 'published' ? revision : null; });
  readonly fields = computed<ReadonlyArray<WorkflowInputFieldDefinition>>(() => this.revision()?.inputFields ?? []);
  readonly horizonDays = computed(() => Math.round((this.revision()?.limits.waitHorizonSeconds ?? DEFAULT_WAIT_HORIZON_SECONDS) / 86400));
  /** No dialog for a workflow without questions, unless there is something to say. */
  readonly showDialog = computed(() => this.isOpen() && (!this.revision() || this.fields().length > 0 || this.failure() !== null));
  readonly title = computed(() => this.revision() ? `Run ${this.workflowName()} now` : "Can't run yet");

  private onOpened(): void {
    this.texts.set({}); this.dates.set({}); this.times.set({}); this.errors.set({}); this.failure.set(null); this.starting.set(false); this.announcement.set('');
    // Inputs are set in template order; wait a tick so workflowId is current before deciding.
    queueMicrotask(() => { if (!this.destroyed && this.isOpen() && this.revision() && !this.fields().length) void this.start({}); });
  }

  setText(name: string, event: Event): void { const value = valueOf(event); this.texts.update((current) => ({ ...current, [name]: value })); this.clearError(name); }
  setDate(name: string, event: Event): void { const value = valueOf(event); this.dates.update((current) => ({ ...current, [name]: value })); this.clearError(name); }
  setTime(name: string, event: Event): void { const value = valueOf(event); this.times.update((current) => ({ ...current, [name]: value })); this.clearError(name); }
  bytes(value: string | undefined): number { return new TextEncoder().encode(value ?? '').length; }
  fieldId(name: string): string { return `run-now-${name}`; }

  close(): void { if (this.starting()) return; this.closed.emit(); }

  async submit(): Promise<void> {
    if (this.starting() || !this.revision()) return;
    const input = this.collect();
    if (!input) { this.focusFirstError(); return; }
    await this.start(input);
  }

  /** Retry for a workflow without run inputs. */
  async retryStart(): Promise<void> { if (!this.starting() && this.revision()) await this.start({}); }

  async refresh(): Promise<void> { this.failure.set(null); await this.store.reconcile(); }

  /** Checks every answer before sending. Returns the request input, or null with per-field errors set. */
  collect(now = Date.now()): Record<string, string> | null {
    const errors: Record<string, string> = {}; const input: Record<string, string> = {};
    const horizonMs = (this.revision()?.limits.waitHorizonSeconds ?? DEFAULT_WAIT_HORIZON_SECONDS) * 1000;
    for (const field of this.fields()) {
      if (field.valueType === 'instant') {
        const date = this.dates()[field.name] ?? ''; const time = this.times()[field.name] ?? '';
        const at = date && time ? new Date(`${date}T${time}`).getTime() : Number.NaN;
        if (Number.isNaN(at)) errors[field.name] = 'Pick a date and a time.';
        else if (at <= now) errors[field.name] = 'Pick a time in the future.';
        else if (at > now + horizonMs) errors[field.name] = `Pick a time in the next ${this.horizonDays()} days.`;
        else input[field.name] = new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z');
      } else {
        const value = this.texts()[field.name] ?? '';
        if (!value.trim()) errors[field.name] = 'Write an answer before starting.';
        else if (this.bytes(value) > WORKFLOW_TEXT_INPUT_MAX_BYTES) errors[field.name] = 'This answer is too long. Make it shorter.';
        else input[field.name] = value;
      }
    }
    this.errors.set(errors);
    return Object.keys(errors).length ? null : input;
  }

  private async start(input: Record<string, string>): Promise<void> {
    this.starting.set(true); this.failure.set(null); this.announcement.set('Starting the run…');
    const instance = await this.store.start(input);
    this.starting.set(false);
    if (!instance) {
      const unknown = this.store.mutationOutcome() === 'unknown';
      this.failure.set({ unknown, message: unknown ? "Aura lost contact while starting it. Refresh to check before trying again, so it doesn't run twice." : this.store.notice() ?? 'Nothing was started. Try again in a moment.' });
      this.announcement.set('');
      return;
    }
    this.announcement.set('Run started.');
    // A parent listening to (started) decides where to go; otherwise open the run view here.
    const parentNavigates = this.started.observed;
    this.started.emit(instance.id);
    this.closed.emit();
    if (!parentNavigates) void this.router.navigate(['/workflows', instance.workflowId, 'instances', instance.id]);
  }

  private clearError(name: string): void { if (this.errors()[name]) this.errors.update((current) => { const next = { ...current }; delete next[name]; return next; }); }

  private focusFirstError(): void {
    const first = this.fields().find((field) => this.errors()[field.name]);
    if (!first || typeof document === 'undefined') return;
    const id = first.valueType === 'instant' ? `${this.fieldId(first.name)}-date` : this.fieldId(first.name);
    // After the error text renders; tied to this component's injector, so nothing runs once it is gone.
    afterNextRender({ write: () => document.getElementById(id)?.focus() }, { injector: this.injector });
  }
}
