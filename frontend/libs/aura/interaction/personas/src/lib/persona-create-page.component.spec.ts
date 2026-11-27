import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { InMemoryPersonaApi, PERSONA_API, type PersonaDraft, type PersonaProfile } from './persona-models';
import { PersonaCreatePageComponent, personaCreateCanDeactivate } from './persona-create-page.component';
import { personaCreateErrors, personaDiscardCopy } from './persona-create-form';
import { PersonaStore } from './persona-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

beforeAll(() => {
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & { showModal?: () => void; close?: () => void };
  if (typeof proto.showModal !== 'function') proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  if (typeof proto.close !== 'function') proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

@Component({ standalone: true, template: '<p>elsewhere</p>' })
class BlankComponent {}

class FakeApi extends InMemoryPersonaApi {
  createFailure: { status: number } | null = null;
  override createPersona(draft: PersonaDraft): Promise<PersonaProfile> {
    if (this.createFailure) return Promise.reject(Object.assign(new Error('We could not complete that configuration change.'), this.createFailure));
    return super.createPersona(draft);
  }
}

async function settle(harness: RouterTestingHarness): Promise<void> {
  for (let i = 0; i < 4; i += 1) { await new Promise((r) => setTimeout(r, 0)); harness.detectChanges(); }
  await harness.fixture.whenStable();
  harness.detectChanges();
}

async function setup(url = '/personas/new', configure: (api: FakeApi) => void = () => undefined) {
  const api = new FakeApi();
  configure(api);
  TestBed.configureTestingModule({
    providers: [
      { provide: PERSONA_API, useValue: api },
      provideRouter([
        { path: 'personas/new', component: PersonaCreatePageComponent, canDeactivate: [personaCreateCanDeactivate] },
        { path: 'personas/:id', component: BlankComponent },
        { path: 'personas', component: BlankComponent },
        { path: 'agents/new', component: BlankComponent },
        { path: 'agents/:id', component: BlankComponent },
      ]),
    ],
  });
  const harness = await RouterTestingHarness.create(url);
  await settle(harness);
  const root = harness.routeNativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const field = (id: string) => root.querySelector(`#${id}`) as HTMLInputElement;
  const type = (id: string, value: string) => { const el = field(id); el.value = value; el.dispatchEvent(new Event('input')); harness.detectChanges(); };
  const fill = () => { type('persona-create-name', 'Warm but brief'); type('persona-create-description', 'Friendly, short.'); type('persona-create-how', 'Be friendly and keep it short.'); };
  const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
  return { api, harness, root, router, show, field, type, fill, button };
}

describe('PersonaCreatePageComponent', () => {
  afterEach(() => { TestBed.inject(PersonaStore).resetBuilderDraft(); TestBed.resetTestingModule(); });

  it('renders the hub header, the one-page form and Try it', async () => {
    const { root } = await setup();
    expect(root.querySelector('h1')?.textContent).toBe('Assistants');
    expect(root.querySelector('h2')?.textContent).toBe('New personality');
    expect(root.querySelector('label[for="persona-create-how"]')?.textContent).toContain('How it talks');
    expect(root.querySelector('aura-persona-try-it')).not.toBeNull();
    expect(root.querySelector('[data-create-return]')).toBeNull();
    expect(root.textContent).toContain('Save personality');
  });

  it('shows inline errors and focuses the first problem', async () => {
    const { root, harness, button } = await setup();
    button('Save personality').click();
    await settle(harness);
    expect(root.textContent).toContain('Add a name.');
    expect(root.textContent).toContain('Add a short description.');
    expect(root.textContent).toContain('Say how it should talk.');
    expect(document.activeElement?.id).toBe('persona-create-name');
    expect(root.querySelector('#persona-create-name')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('saves, opens the new personality and says Saved', async () => {
    const { harness, router, show, fill, button } = await setup();
    fill();
    button('Save personality').click();
    await settle(harness);
    expect(router.url).toMatch(/^\/personas\/[0-9a-f-]{36}$/);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Saved Warm but brief.', actionLabel: 'Use it in an assistant' }));
    expect(TestBed.inject(PersonaStore).builderDraft().displayName).toBe('');
  });

  it('goes back to New assistant with the new personality picked', async () => {
    const { root, harness, router, fill, button } = await setup('/personas/new?returnTo=%2Fagents%2Fnew');
    expect(root.querySelector('[data-create-return]')?.textContent).toContain("After saving, you'll go back to New assistant with this personality picked.");
    fill();
    button('Save personality').click();
    await settle(harness);
    const created = TestBed.inject(PersonaStore).personas().find((p) => p.displayName === 'Warm but brief');
    expect(router.url).toBe(`/agents/new?personality=${created?.currentRevisionId}`);
  });

  it('ignores an unsafe returnTo', async () => {
    const { root } = await setup('/personas/new?returnTo=https%3A%2F%2Fevil.test%2Fagents%2Fnew');
    expect(root.querySelector('[data-create-return]')).toBeNull();
  });

  it('keeps everything typed when saving fails and can try again', async () => {
    const { api, root, harness, router, field, fill, button } = await setup('/personas/new', (fake) => { fake.createFailure = { status: 500 }; });
    fill();
    button('Save personality').click();
    await settle(harness);
    expect(root.querySelector('[data-create-error]')?.textContent).toContain("Couldn't save");
    expect(root.querySelector('[data-create-error]')?.textContent).toContain('Everything you typed is kept.');
    expect(field('persona-create-name').value).toBe('Warm but brief');
    expect(field('persona-create-how').value).toBe('Be friendly and keep it short.');
    api.createFailure = null;
    button('Try again').click();
    await settle(harness);
    expect(router.url).toMatch(/^\/personas\/[0-9a-f-]{36}$/);
  });

  it('says the session ended on 401 and signs in back to the same page', async () => {
    const { root, harness, fill, button } = await setup('/personas/new?returnTo=%2Fagents%2Fnew', (fake) => { fake.createFailure = { status: 401 }; });
    fill();
    button('Save personality').click();
    await settle(harness);
    expect(root.querySelector('[data-create-signed-out]')?.textContent).toContain('Your session ended');
    expect(root.querySelector('a[href^="/api/v1/auth/login"]')?.textContent).toContain('Sign in again');
    expect(root.querySelector('a[href^="/api/v1/auth/login"]')?.getAttribute('href')).toBe(`/api/v1/auth/login?${new URLSearchParams({ return_to: '/personas/new?returnTo=%2Fagents%2Fnew' }).toString()}`);
    expect(root.querySelector('form')).toBeNull();
  });

  it('names the action on 403 without a retry', async () => {
    const { root, harness, fill, button } = await setup('/personas/new', (fake) => { fake.createFailure = { status: 403 }; });
    fill();
    button('Save personality').click();
    await settle(harness);
    expect(root.textContent).toContain("You can't create personalities");
    expect(root.textContent).not.toContain('Try again');
  });

  it('asks before discarding on Cancel, and Keep editing keeps the draft', async () => {
    const { harness, router, show, field, type, button } = await setup();
    type('persona-create-name', 'Warm but brief');
    button('Cancel').click();
    harness.detectChanges();
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Discard this new personality?');
    expect(dialog.textContent).toContain('"Warm but brief"');
    button('Keep editing').click();
    harness.detectChanges();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(field('persona-create-name').value).toBe('Warm but brief');
    button('Cancel').click();
    harness.detectChanges();
    button('Discard').click();
    await settle(harness);
    expect(router.url).toBe('/personas');
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Discarded the new personality.' }));
  });

  it('leaves without asking when nothing was typed', async () => {
    const { harness, router, button } = await setup();
    button('Cancel').click();
    await settle(harness);
    expect(router.url).toBe('/personas');
  });

  it('asks before leaving through another link (route guard)', async () => {
    const { harness, router, type, button } = await setup();
    type('persona-create-how', 'Be brief.');
    const navigation = router.navigateByUrl('/agents/new');
    // The navigation stays pending on the dialog, so don't wait for the app to be stable.
    for (let i = 0; i < 4; i += 1) { await new Promise((r) => setTimeout(r, 0)); harness.detectChanges(); }
    expect(document.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    button('Keep editing').click();
    expect(await navigation).toBe(false);
    expect(router.url).toBe('/personas/new');
  });
});

describe('persona create form helpers', () => {
  it('validates required fields', () => {
    expect(personaCreateErrors({ displayName: ' ', description: 'x', behavioralInstructions: '' })).toEqual({ displayName: 'Add a name.', behavioralInstructions: 'Say how it should talk.' });
  });
  it('writes the discard body', () => {
    expect(personaDiscardCopy({ displayName: 'Warm', description: '', behavioralInstructions: 'x' })).toBe('"Warm" and what you wrote about how it talks will be lost. Nothing was saved yet.');
    expect(personaDiscardCopy({ displayName: '', description: 'x', behavioralInstructions: '' })).toBe('What you typed will be lost. Nothing was saved yet.');
  });
});
