import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuraToastService } from './toast.service';

describe('AuraToastService', () => {
  let service: AuraToastService;
  beforeEach(() => { vi.useFakeTimers(); service = new AuraToastService(); });
  afterEach(() => { service.ngOnDestroy(); vi.useRealTimers(); });

  it('auto-dismisses after 5 seconds', async () => {
    const ref = service.show({ message: 'Saved' });
    expect(service.toasts().map((t) => t.message)).toEqual(['Saved']);
    expect(service.toasts()[0].tone).toBe('neutral');
    vi.advanceTimersByTime(4999);
    expect(service.toasts().length).toBe(1);
    vi.advanceTimersByTime(1);
    expect(service.toasts().length).toBe(0);
    await expect(ref.dismissed).resolves.toBe('timeout');
  });

  it('pauses while hovered or focused and resumes with the time left', () => {
    const ref = service.show({ message: 'Chat archived', durationMs: 5000 });
    vi.advanceTimersByTime(3000);
    service.pause(ref.id);
    vi.advanceTimersByTime(60_000);
    expect(service.toasts().length).toBe(1);
    service.resume(ref.id);
    vi.advanceTimersByTime(1999);
    expect(service.toasts().length).toBe(1);
    vi.advanceTimersByTime(1);
    expect(service.toasts().length).toBe(0);
  });

  it('runs undo and resolves with action', async () => {
    const onUndo = vi.fn();
    const ref = service.undo('Reminder done', onUndo);
    expect(service.toasts()[0].actionLabel).toBe('Undo');
    service.runAction(ref.id);
    expect(onUndo).toHaveBeenCalledOnce();
    expect(service.toasts().length).toBe(0);
    await expect(ref.dismissed).resolves.toBe('action');
  });

  it('keeps at most 3, dropping the oldest', async () => {
    const first = service.show({ message: '1' });
    service.show({ message: '2' });
    service.show({ message: '3' });
    service.show({ message: '4' });
    expect(service.toasts().map((t) => t.message)).toEqual(['2', '3', '4']);
    await expect(first.dismissed).resolves.toBe('timeout');
  });

  it('dismisses by ref, id and clear', async () => {
    const a = service.show({ message: 'a' });
    const b = service.show({ message: 'b', durationMs: 0 });
    service.show({ message: 'c' });
    a.dismiss();
    await expect(a.dismissed).resolves.toBe('dismiss');
    service.dismiss(b.id);
    await expect(b.dismissed).resolves.toBe('dismiss');
    service.clear();
    expect(service.toasts().length).toBe(0);
  });

  it('keeps sticky toasts when duration is 0', () => {
    service.show({ message: 'sticky', durationMs: 0 });
    vi.advanceTimersByTime(60_000);
    expect(service.toasts().length).toBe(1);
  });
});
