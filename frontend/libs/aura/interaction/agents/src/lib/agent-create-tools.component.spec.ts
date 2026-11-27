import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentCreateToolsComponent, toolLimitsSentence } from './agent-create-tools.component';
import { fakeTool, fakeToolPolicyApi } from './agent-create-testing';
import { TOOL_POLICY_API, type ToolDescriptorSummary, type ToolGrant } from './tool-policy-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [AgentCreateToolsComponent],
  template: `<aura-agent-create-tools [grants]="grants()" (grantsChange)="grants.set($event)" />`,
})
class HostComponent { readonly grants = signal<ReadonlyArray<ToolGrant> | undefined>(undefined); }

const flush = async (): Promise<void> => { for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setTimeout(resolve)); };

async function setup(catalog: () => Promise<ReadonlyArray<ToolDescriptorSummary>>) {
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [{ provide: TOOL_POLICY_API, useValue: fakeToolPolicyApi(catalog) }] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await flush();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('AgentCreateToolsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows plain tool names, off by default, and toggles grants', async () => {
    const { fixture, root } = await setup(async () => [fakeTool('memory.search', 'Memory search'), fakeTool('document.search', 'Document search')]);
    expect(root.textContent).toContain('Search your memory');
    expect(root.textContent).toContain('Search your files');
    expect(root.textContent).toContain('Each one stops after 30 seconds.');
    expect(root.textContent).not.toContain('memory:read');
    const switches = Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="switch"]'));
    expect(switches.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    switches[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.grants()).toEqual([{ toolId: 'document.search', toolVersion: 1 }]);
    switches[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.grants()).toBeUndefined();
  });

  it('says it can still be created when the list fails, and retries', async () => {
    let attempts = 0;
    const { fixture, root } = await setup(async () => { attempts += 1; if (attempts === 1) throw new Error('down'); return []; });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('You can still create it with nothing turned on');
    (root.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    await flush();
    fixture.detectChanges();
    expect(attempts).toBe(2);
    expect(root.textContent).toContain('Nothing available to turn on yet');
  });

  it('words the limits from the catalog', () => {
    expect(toolLimitsSentence([])).toBe('');
    expect(toolLimitsSentence([{ ...fakeTool('a', 'A'), timeoutMs: 1000 }])).toBe('Each one stops after 1 second.');
  });
});
