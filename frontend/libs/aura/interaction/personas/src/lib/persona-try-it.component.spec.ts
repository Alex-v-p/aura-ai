import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InMemoryPersonaApi, PERSONA_API, type PersonaDraft, type PersonaModelOption, type PersonaPreviewRequest } from './persona-models';
import { PersonaTryItComponent } from './persona-try-it.component';
import { TRY_IT_COPY, TRY_IT_DETAIL_COPY, previewDraftFor, tryItInputError } from './persona-try-it-state';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [PersonaTryItComponent],
  template: `<aura-persona-try-it [context]="context()" [draft]="draft()" [disabled]="disabled()" />`,
})
class HostComponent {
  readonly draft = signal<PersonaDraft>({ displayName: 'Warm but brief', description: 'Friendly.', behavioralInstructions: 'Be friendly and short.' });
  readonly disabled = signal(false);
  readonly context = signal<'create' | 'detail'>('create');
}

class FakeApi extends InMemoryPersonaApi {
  models: ReadonlyArray<PersonaModelOption> = [{ id: 'fast', displayName: 'Fast' }, { id: 'big', displayName: 'Most capable' }];
  modelsFail = false;
  previewFail: { status?: number } | null = null;
  requests: PersonaPreviewRequest[] = [];
  override listModels(): Promise<ReadonlyArray<PersonaModelOption>> {
    return this.modelsFail ? Promise.reject(new Error('down')) : Promise.resolve(this.models);
  }
  override preview(request: PersonaPreviewRequest) {
    this.requests.push(request);
    if (this.previewFail) return Promise.reject(Object.assign(new Error('nope'), this.previewFail));
    return Promise.resolve({ modelId: request.modelId, content: `Sample for: ${request.prompt}` });
  }
}

async function setup(configure: (api: FakeApi) => void = () => undefined) {
  const api = new FakeApi();
  configure(api);
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [{ provide: PERSONA_API, useValue: api }] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await settle(fixture);
  const root = fixture.nativeElement as HTMLElement;
  const input = () => root.querySelector('input') as HTMLInputElement;
  const tryButton = () => Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Try') as HTMLButtonElement;
  const type = (value: string) => { input().value = value; input().dispatchEvent(new Event('input')); fixture.detectChanges(); };
  return { api, fixture, root, input, tryButton, type };
}

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i += 1) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); fixture.detectChanges(); }
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('PersonaTryItComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the prompt box with an example and the optional tag', async () => {
    const { root, input } = await setup();
    expect(root.querySelector('h3')?.textContent).toBe('Try it');
    expect(root.textContent).toContain('Optional · Not saved');
    expect(input().placeholder).toContain('What should I pack first?');
    expect((root.querySelector('label') as HTMLLabelElement).htmlFor).toBe(input().id);
  });

  it('asks for a message before trying', async () => {
    const { root, tryButton, fixture, api } = await setup();
    tryButton().click();
    await settle(fixture);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(TRY_IT_COPY.needsPrompt);
    expect(api.requests).toHaveLength(0);
  });

  it('writes a sample labelled Not saved with the first model by default', async () => {
    const { root, tryButton, type, fixture, api } = await setup();
    type('What should I pack first?');
    tryButton().click();
    fixture.detectChanges();
    expect(root.textContent).toContain('Writing a sample…');
    await settle(fixture);
    expect(api.requests[0]).toMatchObject({ modelId: 'fast', prompt: 'What should I pack first?', draft: { behavioralInstructions: 'Be friendly and short.' } });
    expect(root.querySelector('[data-try-it-reply]')?.textContent).toBe('Sample for: What should I pack first?');
    expect(root.textContent).toContain(TRY_IT_COPY.sampleNote);
  });

  it('runs on Enter without submitting a parent form', async () => {
    const { input, type, fixture, api } = await setup();
    type('Hello');
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    input().dispatchEvent(event);
    await settle(fixture);
    expect(event.defaultPrevented).toBe(true);
    expect(api.requests).toHaveLength(1);
  });

  it('uses the model picked under Advanced', async () => {
    const { root, tryButton, type, fixture, api } = await setup();
    const select = root.querySelector('select') as HTMLSelectElement;
    select.value = 'big';
    select.dispatchEvent(new Event('change'));
    type('Hi');
    tryButton().click();
    await settle(fixture);
    expect(api.requests[0].modelId).toBe('big');
  });

  it('shows the plain error and keeps the message when the sample fails', async () => {
    const { root, tryButton, type, fixture, input } = await setup((api) => { api.previewFail = { status: 500 }; });
    type('Hi there');
    tryButton().click();
    await settle(fixture);
    expect(root.querySelector('[data-try-it-error]')?.textContent).toContain(TRY_IT_COPY.failed);
    expect(input().value).toBe('Hi there');
  });

  it('explains when no models can be used and blocks trying', async () => {
    const { root, input, tryButton } = await setup((api) => { api.models = []; });
    expect(root.querySelector('[data-try-it-no-models]')?.textContent).toContain(TRY_IT_COPY.noModels);
    expect(input().disabled).toBe(true);
    expect(tryButton().disabled).toBe(true);
  });

  it('opens Advanced with "Try loading models again" when models fail', async () => {
    const { root, fixture, api } = await setup((fake) => { fake.modelsFail = true; });
    const details = root.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    const retry = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Try loading models again')) as HTMLButtonElement;
    api.modelsFail = false;
    const spy = vi.spyOn(api, 'listModels');
    retry.click();
    await settle(fixture);
    expect(spy).toHaveBeenCalled();
    expect(root.querySelector('select')).not.toBeNull();
  });

  it('uses the personality page copy in the detail context', async () => {
    const { root, fixture } = await setup((api) => { api.models = []; });
    fixture.componentInstance.context.set('detail');
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Optional');
    expect(root.querySelector('.intro')?.textContent).toContain('Hear how Warm but brief talks.');
    expect(root.querySelector('[data-try-it-no-models]')?.textContent).toContain(TRY_IT_DETAIL_COPY.noModels);
  });

  it('says Try is paused when models fail on the personality page', async () => {
    const { root, fixture } = await setup((api) => { api.modelsFail = true; });
    fixture.componentInstance.context.set('detail');
    fixture.detectChanges();
    expect(root.querySelector('details')?.textContent).toContain(TRY_IT_DETAIL_COPY.modelsFailed);
  });

  it('lets the person close Advanced again after a models error', async () => {
    const { root, fixture } = await setup((api) => { api.modelsFail = true; });
    const details = root.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(details.open).toBe(false);
  });

  it('says the session ended when the sample gets a 401', async () => {
    const { root, tryButton, type, fixture } = await setup((api) => { api.previewFail = { status: 401 }; });
    type('Hi');
    tryButton().click();
    await settle(fixture);
    expect(root.querySelector('[data-try-it-error]')?.textContent).toContain(TRY_IT_COPY.signedOut);
  });

  it('keeps the live region out of busy containers', async () => {
    const { root, tryButton, type, fixture } = await setup();
    type('Hi');
    tryButton().click();
    fixture.detectChanges();
    const live = root.querySelector('[aria-live]') as HTMLElement;
    expect(live.textContent).toContain('Writing a sample…');
    expect(live.closest('[aria-busy="true"]')).toBeNull();
    await settle(fixture);
  });

  it('is blocked with an explanation while turned off', async () => {
    const { root, fixture, input, tryButton } = await setup();
    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();
    expect(root.querySelector('[data-try-it-disabled]')?.textContent).toContain('Turn it on to try it.');
    expect(input().disabled).toBe(true);
    expect(tryButton().disabled).toBe(true);
  });
});

describe('try it helpers', () => {
  it('fills blank name and description for the preview only', () => {
    expect(previewDraftFor({ displayName: ' ', description: '', behavioralInstructions: ' Be kind. ' })).toEqual({ displayName: 'New personality', description: 'A personality being drafted.', behavioralInstructions: 'Be kind.' });
  });
  it('validates the input', () => {
    const draft = { displayName: '', description: '', behavioralInstructions: '' };
    expect(tryItInputError('hi', draft)).toBe(TRY_IT_COPY.needsInstructions);
    expect(tryItInputError(' ', { ...draft, behavioralInstructions: 'x' })).toBe(TRY_IT_COPY.needsPrompt);
    expect(tryItInputError('hi', { ...draft, behavioralInstructions: 'x' })).toBeNull();
  });
});
