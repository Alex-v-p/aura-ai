import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONA_API, type PersonaProfile } from '@aura/aura/interaction/personas';
import { AssistantPersonalityPickerComponent, personalityPreview } from './assistant-personality-picker.component';
import { fakePersona, fakePersonaApi } from './agent-create-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [AssistantPersonalityPickerComponent],
  template: `<aura-assistant-personality-picker [value]="value()" returnTo="/agents/new" [error]="error()" (valueChange)="changes.push($event); value.set($event)" />`,
})
class HostComponent {
  readonly value = signal('');
  readonly error = signal('');
  readonly changes: string[] = [];
}

const flush = async (): Promise<void> => { for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setTimeout(resolve)); };

async function setup(list: () => Promise<ReadonlyArray<PersonaProfile>>) {
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideRouter([]), { provide: PERSONA_API, useValue: fakePersonaApi(list) }] });
  const fixture = TestBed.createComponent(HostComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await flush();
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('AssistantPersonalityPickerComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('lists only turned-on personalities with a one-line preview and emits the picked revision', async () => {
    const { fixture, root } = await setup(async () => [fakePersona('calm', 'Calm and practical', 'Short, clear, no fuss. Leads with the answer.'), fakePersona('old', 'Old voice', 'Retired.', 'disabled')]);
    const trigger = root.querySelector('button.picker') as HTMLButtonElement;
    expect(trigger.textContent).toContain('Pick a personality');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    trigger.click();
    fixture.detectChanges();
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>('.persona-option'));
    expect(options.map((option) => option.querySelector('b')?.textContent)).toEqual(['Calm and practical']);
    expect(options[0].textContent).toContain('Short, clear, no fuss.');
    expect(document.body.textContent).toContain("Turned-off personalities aren't listed.");
    const newLink = Array.from(document.querySelectorAll<HTMLAnchorElement>('a')).find((link) => link.textContent?.includes('New personality'));
    expect(newLink?.getAttribute('href')).toBe('/personas/new?returnTo=%2Fagents%2Fnew');
    expect(options[0].getAttribute('role')).toBe('menuitemradio');
    expect(options[0].getAttribute('aria-checked')).toBe('false');
    options[0].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.changes).toEqual(['calm-r1']);
    expect((root.querySelector('button.picker') as HTMLElement).textContent).toContain('Calm and practical');
  });

  it('shows an older pinned revision as its personality', async () => {
    const persona = fakePersona('calm', 'Calm', 'Short.');
    const pinned = { ...persona, currentRevisionId: 'calm-r2', revisions: [...persona.revisions, { ...persona.revisions[0], id: 'calm-r2', revision: 2 }] };
    const { fixture, root } = await setup(async () => [pinned]);
    fixture.componentInstance.value.set('calm-r1');
    fixture.detectChanges();
    expect((root.querySelector('button.picker') as HTMLElement).textContent).toContain('Calm');
  });

  it('shows the empty state with a Create a personality link', async () => {
    const { root } = await setup(async () => []);
    expect(root.textContent).toContain('No personalities yet');
    expect(root.textContent).toContain("Aura's default voice will be used.");
    expect(root.querySelector('a[href^="/personas/new"]')?.textContent).toContain('Create a personality');
  });

  it('shows loading, then an error with Try again that reloads', async () => {
    let attempts = 0;
    let release: (value: ReadonlyArray<PersonaProfile>) => void = () => undefined;
    const { fixture, root } = await setup(() => { attempts += 1; if (attempts === 1) return Promise.reject(new Error('down')); return new Promise((resolve) => { release = resolve; }); });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Personalities couldn't load.");
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Loading personalities');
    expect(root.querySelector('[aria-busy="true"] [role="status"]')).toBeNull();
    release([fakePersona('calm', 'Calm', 'Short.')]);
    await flush();
    fixture.detectChanges();
    expect(root.querySelector('button.picker')).not.toBeNull();
    expect(attempts).toBe(2);
  });

  it('wires an inline error to the trigger', async () => {
    const { fixture, root } = await setup(async () => [fakePersona('calm', 'Calm', 'Short.')]);
    fixture.componentInstance.error.set('Pick a personality for how it talks.');
    fixture.detectChanges();
    const trigger = root.querySelector('button.picker') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('Pick a personality for how it talks.');
  });

  it('builds the preview from the first sentence', () => {
    expect(personalityPreview('Short, clear. More detail here.', '')).toBe('Short, clear.');
    expect(personalityPreview('', 'Use bullet points\nSecond line')).toBe('Use bullet points');
  });
});
