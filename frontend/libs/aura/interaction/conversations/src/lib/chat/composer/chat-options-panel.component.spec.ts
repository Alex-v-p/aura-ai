import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentStore } from '@aura/aura/interaction/agents';
import { PersonaStore } from '@aura/aura/interaction/personas';
import { ConversationStore } from '../../conversation-store';
import { ChatOptionsPanelComponent } from './chat-options-panel.component';
import { BUDGET, fakeAgentStore, fakeConversationStore, fakePersonaStore, setMockFactory, type FakeConversationOptions } from './composer-test-fakes';

setMockFactory(vi.fn);

function render(options: FakeConversationOptions = {}, setup: { agentsLoading?: boolean; agentsFailed?: boolean } = {}) {
  const conversation = fakeConversationStore(options);
  const agents = fakeAgentStore(setup.agentsLoading || setup.agentsFailed ? [] : undefined);
  agents.loading.set(Boolean(setup.agentsLoading));
  agents.loadFailed.set(Boolean(setup.agentsFailed));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ConversationStore, useValue: conversation.store },
      { provide: AgentStore, useValue: agents },
      { provide: PersonaStore, useValue: fakePersonaStore() },
    ],
  });
  const fixture = TestBed.createComponent(ChatOptionsPanelComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const button = (text: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
  return { fixture, el, button, conversation, agents };
}

describe('ChatOptionsPanelComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('lists assistants with the current one marked and turned-off ones greyed with a Turn on link', () => {
    const { el, button } = render();
    const options = Array.from(el.querySelectorAll('.option'));
    expect(options.map((item) => item.querySelector('.option-name')?.textContent?.trim())).toEqual(['Aura', 'Home helper · now', 'Researcher', 'Budget buddy']);
    const budget = options[3];
    expect((budget.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    expect(budget.textContent).toContain('Turned off in Assistants');
    expect(budget.querySelector('a')?.getAttribute('href')).toBe(`/agents/${BUDGET.id}`);
    expect(button('Apply changes')?.disabled).toBe(true);
  });

  it('offers the default personality by name and greys out turned-off ones', () => {
    const { el } = render();
    const labels = Array.from((el.querySelector('#chat-options-personality') as HTMLSelectElement).options).map((option) => [option.textContent?.trim(), option.disabled]);
    expect(labels[0]).toEqual(["Friendly and brief (Home helper's default)", false]);
    expect(labels).toContainEqual(['Formal (turned off in Personalities)', true]);
  });

  it('keeps the model under Advanced with plain names and applies a model change straight away', async () => {
    const { el, fixture, button, conversation } = render({ agent: null, id: 'draft-1', turns: 0 });
    const advanced = el.querySelector('details') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    const select = el.querySelector('#chat-options-model') as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent?.trim())).toEqual(['Llama 3.1 8B', 'LLaVA 13B · can see images', 'Old 1B (not available)']);
    select.value = 'llava:13b';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const applied = vi.fn();
    fixture.componentInstance.applied.subscribe(applied);
    button('Apply changes')?.click();
    await fixture.whenStable();
    expect(conversation.store.selectModel).toHaveBeenCalledWith('llava:13b');
    expect(conversation.store.stageConfiguration).not.toHaveBeenCalled();
    expect(applied).toHaveBeenCalledWith({ needsConfirm: false });
  });

  it('opens Advanced and explains when the model is not available', () => {
    const { el } = render({ modelId: 'old:1b' });
    expect(el.textContent).toContain("The model this assistant uses isn't available right now. Pick another under Advanced.");
    expect((el.querySelector('details') as HTMLDetailsElement).open).toBe(true);
  });

  it('shows skeletons while loading and keeps Apply off', () => {
    const { el, button } = render({}, { agentsLoading: true });
    expect(el.querySelector('aura-skeleton')).not.toBeNull();
    expect(button('Apply changes')?.disabled).toBe(true);
  });

  it('says chatting still works when assistants fail to load', () => {
    const { el, button, agents } = render({}, { agentsFailed: true });
    expect(el.textContent).toContain("Assistants couldn't load. You can still chat with Aura.");
    button('Try again')?.click();
    expect(agents.load).toHaveBeenCalled();
  });

  it('turns controls off while Aura answers', () => {
    const { el } = render({ runState: 'working' });
    expect(el.textContent).toContain('You can change options once Aura has finished answering.');
    expect((el.querySelector('#chat-options-model') as HTMLSelectElement).disabled).toBe(true);
  });
});
