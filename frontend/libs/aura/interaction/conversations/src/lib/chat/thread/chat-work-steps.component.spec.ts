import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ConversationStore } from '../../conversation-store';
import { ChatWorkStepsComponent } from './chat-work-steps.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

function render(activities: unknown[], thinking: string | null = null) {
  const store = { toolActivitiesForRun: () => activities, thinkingForRun: () => (thinking ? { text: thinking } : null) };
  TestBed.configureTestingModule({ imports: [ChatWorkStepsComponent], providers: [provideRouter([]), { provide: ConversationStore, useValue: store }] });
  const fixture = TestBed.createComponent(ChatWorkStepsComponent);
  fixture.componentRef.setInput('runId', 'r1');
  fixture.detectChanges();
  return fixture;
}
const tool = (callId: string, status: string) => ({ callId, toolId: 'documents.search', toolVersion: 1, status, resultCount: 3 });

describe('ChatWorkStepsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('is one line until Show steps opens the list', () => {
    const fixture = render([tool('a', 'completed')], 'Compare yearly totals.');
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('ol')).toBeNull();
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.textContent).toContain('Searched your files');
    expect(el.textContent).toContain('3 results');
    expect(el.querySelector('summary')?.textContent).toContain('Model thinking');
  });

  it('collapses after 5 steps', () => {
    const fixture = render(Array.from({ length: 8 }, (_, i) => tool(`c${i}`, 'completed')));
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('li')).toHaveLength(5);
    const more = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Show 3 more steps')) as HTMLButtonElement;
    more.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('li')).toHaveLength(8);
  });

  it('opens itself and links to Inbox when a step needs the owner', () => {
    const fixture = render([{ callId: 'x', toolId: 'calendar.read', toolVersion: 1, status: 'awaiting_confirmation' }]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Waiting for you');
    expect(el.querySelector('a[href="/approvals"]')?.textContent).toContain('Open in Inbox');
  });

  it('renders nothing when there are no steps', () => {
    const fixture = render([]);
    expect((fixture.nativeElement as HTMLElement).textContent?.trim()).toBe('');
  });
});
