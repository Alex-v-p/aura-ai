import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonaProfile, PersonaStatus } from './persona-models';
import { PersonaDetailStatusComponent } from './persona-detail-status.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function profile(agentNames: string[], count = agentNames.length): PersonaProfile {
  return {
    id: 'p1', displayName: 'Friendly coach', status: 'active', version: 1, currentRevisionId: 'r1',
    revisions: [{ id: 'r1', profileId: 'p1', revision: 1, displayName: 'Friendly coach', description: 'd', behavioralInstructions: 'i', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: count,
    assignedAgents: agentNames.map((name, index) => ({ agentProfileId: `a${index}`, displayName: name, status: index === 1 ? 'disabled' : 'active', currentRevisionNumber: 1 })),
    assignedAgentsTruncated: count > agentNames.length,
  };
}

@Component({
  standalone: true,
  imports: [PersonaDetailStatusComponent],
  template: `<aura-persona-detail-status [persona]="persona()" [nextStatus]="next()" [busy]="busy()" [error]="error()" [conflict]="conflict()" (confirmed)="confirms = confirms + 1" (cancelled)="cancels = cancels + 1" />`,
})
class HostComponent {
  readonly persona = signal(profile(['Home helper', 'Money check']));
  readonly next = signal<PersonaStatus>('disabled');
  readonly busy = signal(false);
  readonly error = signal(false);
  readonly conflict = signal(false);
  confirms = 0;
  cancels = 0;
}

function setup(configure: (host: HostComponent) => void = () => undefined) {
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(HostComponent);
  configure(fixture.componentInstance);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = (): string => (root.textContent ?? '').replace(/\s+/g, ' ');
  const button = (label: string) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim().startsWith(label));
  return { fixture, root, host: fixture.componentInstance, text, button };
}

describe('PersonaDetailStatusComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('asks to turn off, lists affected assistants and focuses its heading', () => {
    const { root, text, host, button } = setup();
    expect(text()).toContain('Turn off Friendly coach?');
    expect(text()).toContain('Assistants already using it keep it.');
    expect(text()).toContain('2 assistants use it');
    expect(root.querySelector('a[href="/agents/a0"]')?.textContent).toBe('Home helper');
    expect(text()).toContain('Money check · turned off');
    expect(document.activeElement?.id).toBe('persona-status-heading');
    button('Turn off')?.click();
    expect(host.confirms).toBe(1);
  });

  it('says when no assistants use it', () => {
    const { text } = setup((host) => host.persona.set(profile([])));
    expect(text()).toContain('No assistants use it.');
  });

  it('shows the first six and expands the rest', () => {
    const names = Array.from({ length: 17 }, (_, i) => `Assistant ${i + 1}`);
    const { root, fixture, button } = setup((host) => host.persona.set(profile(names)));
    expect(root.querySelectorAll('li').length).toBe(6);
    button('and 11 more')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('li').length).toBe(17);
  });

  it('confirms turning on with the not-changed note', () => {
    const { text, button } = setup((host) => host.next.set('active'));
    expect(text()).toContain('Turn on Friendly coach?');
    expect(text()).toContain('Assistants that already use it are not changed.');
    expect(button('Turn on')).toBeDefined();
  });

  it('shows busy and error states and closes on Escape', () => {
    const { fixture, root, host, text, button } = setup();
    host.busy.set(true);
    fixture.detectChanges();
    expect(text()).toContain('Turning off…');
    host.busy.set(false);
    host.error.set(true);
    fixture.detectChanges();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn't turn it off. Try again.");
    expect(button('Try again')).toBeDefined();
    host.conflict.set(true);
    fixture.detectChanges();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('It was changed somewhere else. The latest version is loaded');
    root.querySelector('aura-persona-detail-status')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.cancels).toBe(1);
  });
});
