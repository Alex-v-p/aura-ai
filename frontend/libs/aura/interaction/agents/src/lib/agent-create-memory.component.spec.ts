import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentCreateMemoryComponent, validateExactMemoryValues } from './agent-create-memory.component';
import type { InitialAgentMemoryPolicy } from './agent-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [AgentCreateMemoryComponent],
  template: `<aura-agent-create-memory [policy]="policy()" assistantName="Move-out helper" (policyChange)="policy.set($event)" (validChange)="valid = $event" />`,
})
class HostComponent { readonly policy = signal<InitialAgentMemoryPolicy | undefined>(undefined); valid = true; }

function setup() {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

function pick(root: HTMLElement, value: string): void {
  const radio = root.querySelector(`input[type="radio"][value="${value}"]`) as HTMLInputElement;
  radio.checked = true;
  radio.dispatchEvent(new Event('change'));
}

describe('AgentCreateMemoryComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it("sends nothing until a choice is made, then the full policy", () => {
    const { fixture, root } = setup();
    expect(root.textContent).toContain("Uses Aura's standard memory settings.");
    expect(root.textContent).toContain("Only uses what's in the chat.");
    expect(root.textContent).toContain('Brings up saved memories when they clearly help.');
    expect(root.querySelector('button[role="switch"]')).toBeNull();
    pick(root, 'off');
    fixture.detectChanges();
    expect(fixture.componentInstance.policy()?.recallMode).toBe('off');
    expect(root.textContent).toContain("Move-out helper won't bring up saved memories.");
    const share = root.querySelectorAll<HTMLButtonElement>('button[role="switch"]')[2];
    share.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.policy()?.sharedUserPromotion).toBe(true);
  });

  it('keeps an out-of-range exact value with an inline error and blocks it', () => {
    const { fixture, root } = setup();
    pick(root, 'automatic');
    fixture.detectChanges();
    const max = root.querySelector('#agent-create-mem-max') as HTMLInputElement;
    max.value = '12';
    max.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.valid).toBe(false);
    expect(max.value).toBe('12');
    expect(max.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('Use a whole number from 1 to 8.');
    expect(fixture.componentInstance.policy()?.maxMemories).toBe(8);
    max.value = '4';
    max.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.valid).toBe(true);
    expect(fixture.componentInstance.policy()?.maxMemories).toBe(4);
  });

  it('ignores the hidden match threshold while Off and keeps More memory options open while typing', () => {
    const { fixture, root } = setup();
    pick(root, 'automatic');
    fixture.detectChanges();
    const more = root.querySelector('details.more') as HTMLDetailsElement;
    more.open = true;
    more.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    const threshold = root.querySelector('#agent-create-mem-threshold') as HTMLInputElement;
    threshold.value = '3';
    threshold.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.valid).toBe(false);
    threshold.value = '0.5';
    threshold.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.valid).toBe(true);
    expect(more.open).toBe(true);
    threshold.value = '3';
    threshold.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    pick(root, 'off');
    fixture.detectChanges();
    expect(fixture.componentInstance.valid).toBe(true);
    expect(root.querySelector('#agent-create-mem-threshold')).toBeNull();
    expect(fixture.componentInstance.policy()?.recallMode).toBe('off');
  });

  it('goes back to the standard settings', () => {
    const { fixture, root } = setup();
    pick(root, 'automatic');
    fixture.detectChanges();
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes("standard settings")) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.policy()).toBeUndefined();
  });

  it('validates exact values', () => {
    expect(validateExactMemoryValues({ automaticRecallThreshold: '0.7', maxMemories: '8', contextBudgetPercent: '15' })).toEqual({});
    expect(Object.keys(validateExactMemoryValues({ automaticRecallThreshold: '2', maxMemories: '1.5', contextBudgetPercent: '0' }))).toEqual(['automaticRecallThreshold', 'maxMemories', 'contextBudgetPercent']);
  });
});
