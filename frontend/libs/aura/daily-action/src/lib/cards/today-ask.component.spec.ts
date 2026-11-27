import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TodayAskComponent } from './today-ask.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown> = {}): ComponentFixture<TodayAskComponent> {
  const f = TestBed.createComponent(TodayAskComponent);
  for (const [key, value] of Object.entries(inputs)) f.componentRef.setInput(key, value);
  f.detectChanges();
  return f;
}
const root = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
const submitButton = (f: ComponentFixture<unknown>) => root(f).querySelector('button[type="submit"]') as HTMLButtonElement;
function type(f: ComponentFixture<unknown>, value: string): HTMLTextAreaElement {
  const box = root(f).querySelector('textarea') as HTMLTextAreaElement;
  box.value = value;
  box.dispatchEvent(new Event('input'));
  f.detectChanges();
  return box;
}

describe('TodayAskComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('keeps Ask disabled until there is text, and labels the box', () => {
    const f = render();
    expect(submitButton(f).disabled).toBe(true);
    expect(submitButton(f).classList).toContain('variant-primary');
    expect(root(f).querySelector('label')?.textContent).toContain('Ask Aura anything');
    type(f, 'What should I ask the plumber?');
    expect(submitButton(f).disabled).toBe(false);
  });

  it('sends on Enter but not on Shift+Enter', () => {
    const f = render();
    const spy = vi.fn(); f.componentInstance.ask.subscribe(spy);
    const box = type(f, 'Hello');
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(spy).not.toHaveBeenCalled();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(spy).toHaveBeenCalledWith({ text: 'Hello', research: false, files: [] });
  });

  it('switches to Start research with the research toggle', () => {
    const f = render();
    const toggle = Array.from(root(f).querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Research') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click(); f.detectChanges();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(submitButton(f).textContent?.trim()).toBe('Start research');
    expect(root(f).textContent).toContain('Standard research: about 5 minutes');
  });

  it('keeps the draft on failure and disables Ask with the reason offline', () => {
    const f = render({ error: 'failed' });
    type(f, 'Draft a polite reply');
    expect(root(f).textContent).toContain("We couldn't start the chat");
    expect((root(f).querySelector('textarea') as HTMLTextAreaElement).value).toBe('Draft a polite reply');
    f.componentRef.setInput('error', 'offline'); f.detectChanges();
    expect(submitButton(f).disabled).toBe(true);
    expect(root(f).textContent).toContain("You're offline. Your question will stay here until you're back.");
  });

  it('lists attached files with a labelled remove button', () => {
    const f = render();
    f.componentInstance.attached.set([new File(['x'], 'Notes.pdf')]);
    f.detectChanges();
    const remove = root(f).querySelector('[aria-label="Remove Notes.pdf"]') as HTMLButtonElement;
    expect(remove).not.toBeNull();
    remove.click(); f.detectChanges();
    expect(root(f).querySelector('[aria-label="Remove Notes.pdf"]')).toBeNull();
  });
});
