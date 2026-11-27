import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ChatConfirmationCardComponent } from './chat-confirmation-card.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const approval = { id: 'a1', runId: 'r1', conversationId: 'c1', toolId: 'reminder.create', status: 'pending', expiresAt: '2026-11-27T09:00:00Z' };

function render(store: Record<string, unknown>, value: Record<string, unknown> = approval) {
  TestBed.configureTestingModule({ imports: [ChatConfirmationCardComponent], providers: [provideRouter([]), { provide: ApprovalStore, useValue: store }] });
  const fixture = TestBed.createComponent(ChatConfirmationCardComponent);
  fixture.componentRef.setInput('approval', value);
  fixture.detectChanges();
  return fixture;
}
const settle = async (fixture: { detectChanges(): void }): Promise<void> => { for (let i = 0; i < 3; i += 1) { await new Promise((resolve) => setTimeout(resolve)); fixture.detectChanges(); } };
const button = (el: HTMLElement, text: string): HTMLButtonElement => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text)) as HTMLButtonElement;

describe('ChatConfirmationCardComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('declines and shows that nothing was changed', async () => {
    const store = { inspect: vi.fn(async () => ({ id: 'a1' })), approve: vi.fn(), reject: vi.fn(async () => true) };
    const fixture = render(store);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a[href="/approvals/a1"]')?.textContent).toContain('Review in Inbox');
    button(el, 'No thanks').click();
    await settle(fixture);
    expect(store.reject).toHaveBeenCalled();
    expect(el.textContent).toContain('You said no thanks');
  });

  it('keeps the card and offers Try again when saving fails', async () => {
    const store = { inspect: vi.fn(async () => ({ id: 'a1' })), approve: vi.fn(async () => false), reject: vi.fn() };
    const fixture = render(store);
    const el = fixture.nativeElement as HTMLElement;
    button(el, 'Create reminder').click();
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't save this. Nothing was changed.");
    expect(button(el, 'Try again')).toBeDefined();
  });

  it('shows an expired request without actions', () => {
    const fixture = render({ inspect: vi.fn() }, { ...approval, status: 'expired' });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Expired');
    expect(el.querySelector('button')).toBeNull();
  });
});
