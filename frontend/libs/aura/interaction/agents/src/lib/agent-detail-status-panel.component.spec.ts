import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentDetailStatusPanelComponent } from './agent-detail-status-panel.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(AgentDetailStatusPanelComponent);
  document.body.appendChild(fixture.nativeElement);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const events: string[] = [];
  fixture.componentInstance.confirmed.subscribe(() => events.push('confirmed'));
  fixture.componentInstance.cancelled.subscribe(() => events.push('cancelled'));
  const buttons = () => Array.from(el.querySelectorAll('button')).map((button) => button.textContent?.trim());
  return { fixture, el, events, buttons };
}

describe('AgentDetailStatusPanelComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('asks to turn off with the consequence, focuses its heading and confirms', () => {
    const { el, events, buttons } = render({ name: 'Home helper', target: 'disabled' });
    const heading = el.querySelector('h2') as HTMLElement;
    expect(heading.textContent).toBe('Turn off Home helper?');
    expect(document.activeElement).toBe(heading);
    expect(el.textContent).toContain("Its chats, history and settings stay.");
    expect(buttons()).toEqual(['Cancel', 'Turn off']);
    (el.querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(events).toEqual(['confirmed']);
  });

  it('shows the busy and error states and closes on Escape', () => {
    const { fixture, el, events, buttons } = render({ name: 'Home helper', target: 'active', busy: true });
    expect(buttons()).toEqual(['Cancel', 'Turning on…']);
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Turning on Home helper');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(events).toEqual([]);
    fixture.componentRef.setInput('busy', false);
    fixture.componentRef.setInput('error', "Couldn't turn it on. Try again.");
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Couldn't turn it on. Try again.");
    expect(buttons()).toEqual(['Cancel', 'Try again']);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(events).toEqual(['cancelled']);
  });
});
