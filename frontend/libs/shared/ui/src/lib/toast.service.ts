import { Injectable, OnDestroy, signal } from '@angular/core';

export type AuraToastTone = 'neutral' | 'success' | 'danger';
export type AuraToastCloseReason = 'timeout' | 'action' | 'dismiss';

export interface AuraToastOptions {
  message: string;
  tone?: AuraToastTone;
  actionLabel?: string;
  action?: () => void;
  /** Default 5000. 0 or less keeps the toast until it is dismissed. */
  durationMs?: number;
}

export interface AuraToast {
  readonly id: string;
  readonly message: string;
  readonly tone: AuraToastTone;
  readonly actionLabel?: string;
}

export interface AuraToastRef {
  id: string;
  dismiss(): void;
  dismissed: Promise<AuraToastCloseReason>;
}

interface ToastEntry {
  toast: AuraToast;
  action?: () => void;
  resolve: (reason: AuraToastCloseReason) => void;
  remaining: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  paused: boolean;
}

export const TOAST_DEFAULT_DURATION_MS = 5000;
export const TOAST_MAX_VISIBLE = 3;

/**
 * Short confirmations for routine actions ("Chat archived. Undo"). Render them with one
 * `<aura-toast-outlet />` in the app shell. Max 3 visible; the oldest drops (reason 'timeout').
 */
@Injectable({ providedIn: 'root' })
export class AuraToastService implements OnDestroy {
  private readonly entries = new Map<string, ToastEntry>();
  private readonly list = signal<readonly AuraToast[]>([]);
  private counter = 0;

  /** Visible toasts, oldest first. */
  readonly toasts = this.list.asReadonly();

  show(options: AuraToastOptions): AuraToastRef {
    const id = `aura-toast-${++this.counter}`;
    const toast: AuraToast = {
      id,
      message: options.message,
      tone: options.tone ?? 'neutral',
      actionLabel: options.actionLabel && options.action ? options.actionLabel : undefined,
    };
    let resolve!: (reason: AuraToastCloseReason) => void;
    const dismissed = new Promise<AuraToastCloseReason>((r) => { resolve = r; });
    const entry: ToastEntry = {
      toast, action: options.action, resolve,
      remaining: options.durationMs ?? TOAST_DEFAULT_DURATION_MS, startedAt: 0, timer: null, paused: false,
    };
    this.entries.set(id, entry);
    this.list.update((all) => [...all, toast]);
    this.startTimer(entry);
    while (this.list().length > TOAST_MAX_VISIBLE) this.close(this.list()[0].id, 'timeout');
    return { id, dismiss: () => this.dismiss(id), dismissed };
  }

  undo(message: string, onUndo: () => void, durationMs?: number): AuraToastRef {
    return this.show({ message, actionLabel: 'Undo', action: onUndo, durationMs });
  }

  dismiss(id: string): void { this.close(id, 'dismiss'); }

  clear(): void { for (const id of [...this.entries.keys()]) this.close(id, 'dismiss'); }

  /** Runs the toast's action, then closes it with reason 'action'. */
  runAction(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.close(id, 'action');
    try { entry.action?.(); } catch (error) { console.error(error); }
  }

  /** Stops the countdown (hover or focus). */
  pause(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || entry.paused) return;
    entry.paused = true;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
      // Leave at least a second after the pointer or focus moves away.
      entry.remaining = Math.max(1000, entry.remaining - (Date.now() - entry.startedAt));
    }
  }

  /** Continues the countdown with the time that was left. */
  resume(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || !entry.paused) return;
    entry.paused = false;
    this.startTimer(entry);
  }

  ngOnDestroy(): void { this.clear(); }

  private startTimer(entry: ToastEntry): void {
    if (!(entry.remaining > 0) || !Number.isFinite(entry.remaining)) return;
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => this.close(entry.toast.id, 'timeout'), entry.remaining);
  }

  private close(id: string, reason: AuraToastCloseReason): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    this.entries.delete(id);
    this.list.update((all) => all.filter((t) => t.id !== id));
    entry.resolve(reason);
  }
}
