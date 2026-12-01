import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastOutletComponent } from './toast-outlet.component';
import { AuraToastService } from './toast.service';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

describe('ToastOutletComponent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { TestBed.inject(AuraToastService).clear(); TestBed.resetTestingModule(); vi.useRealTimers(); });

  function setup() {
    const fixture = TestBed.createComponent(ToastOutletComponent);
    const service = TestBed.inject(AuraToastService);
    fixture.detectChanges();
    return { fixture, service, el: fixture.nativeElement as HTMLElement };
  }

  it('renders toasts and announces them in the right live region', () => {
    const { fixture, service, el } = setup();
    service.undo('Chat archived.', () => undefined);
    service.show({ message: "Couldn't save.", tone: 'danger' });
    fixture.detectChanges();
    expect(el.querySelectorAll('.toast').length).toBe(2);
    expect(el.querySelector('[aria-live="polite"]')?.textContent).toContain('Chat archived.');
    expect(el.querySelector('[aria-live="assertive"]')?.textContent).toContain("Couldn't save.");
    expect(el.querySelector('.action')?.textContent).toContain('Undo');
    expect(el.querySelectorAll('button[aria-label="Dismiss"]').length).toBe(2);
  });

  it('pauses on hover and dismisses on Escape', () => {
    const { fixture, service, el } = setup();
    service.show({ message: 'Saved' });
    fixture.detectChanges();
    const toast = el.querySelector('.toast') as HTMLElement;
    toast.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(10_000);
    expect(service.toasts().length).toBe(1);
    toast.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(service.toasts().length).toBe(0);
    expect(el.querySelector('.toast')).toBeNull();
  });

  it('runs the action from its button', () => {
    const { fixture, service, el } = setup();
    const onUndo = vi.fn();
    service.undo('Reminder done', onUndo);
    fixture.detectChanges();
    (el.querySelector('.action') as HTMLButtonElement).click();
    expect(onUndo).toHaveBeenCalledOnce();
  });
});
