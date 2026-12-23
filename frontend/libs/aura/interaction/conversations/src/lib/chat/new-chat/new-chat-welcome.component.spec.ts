import { Component, computed, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AgentStore, BUILT_IN_AURA_AGENT_PROFILE_ID, type AgentProfile, type AgentReference } from '@aura/aura/interaction/agents';
import { ConversationStore } from '../../conversation-store';
import { AssistantPickerComponent, assistantOptions } from './assistant-picker.component';
import { NewChatWelcomeComponent } from './new-chat-welcome.component';
import { STARTER_PROMPTS } from './starter-prompts';

function profile(id: string, name: string, purpose: string, status: 'active' | 'disabled' = 'active'): AgentProfile {
  return {
    id, displayName: name, status, version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ profileId: id, revisionId: `${id}-r1`, revision: 1, displayName: name, status, purpose, behavioralInstructions: '', personaRevisionId: '', promptBundleRevisionId: '', modelPolicyRevisionId: '', createdAt: '2026-11-01T09:00:00Z' }],
  };
}

const aura = profile(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', 'Default');
const helper = profile('home-helper', 'Home helper', 'Everyday questions, bills, planning');
const coach = profile('writing-coach', 'Writing coach', 'Emails, letters, tone', 'disabled');

function stores(options: { agents?: AgentProfile[]; loading?: boolean; loadFailed?: boolean; agent?: AgentReference | null } = {}) {
  const selected = signal({ id: 'draft-1', turns: [] as unknown[], agent: options.agent ?? null });
  const conversation = {
    selected,
    selectedAgent: computed(() => selected().agent ?? { profileId: '', revisionId: '', revision: 1, displayName: 'Aura', status: 'active' }),
    updateDraft: vi.fn(),
    startWithPrompt: vi.fn().mockResolvedValue(undefined),
    requestAgent: vi.fn((agent: AgentReference) => selected.set({ ...selected(), agent })),
  };
  const agents = {
    agents: signal<ReadonlyArray<AgentProfile>>(options.agents ?? [aura, helper, coach]),
    loading: signal(options.loading ?? false),
    loadFailed: signal(options.loadFailed ?? false),
    load: vi.fn().mockResolvedValue(undefined),
  };
  return { conversation, agents };
}

@Component({
  standalone: true,
  imports: [NewChatWelcomeComponent],
  template: `<aura-new-chat-welcome><textarea aria-label="Message Aura"></textarea></aura-new-chat-welcome>`,
})
class HostComponent {}

function render(options: Parameters<typeof stores>[0] = {}) {
  const s = stores(options);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ConversationStore, useValue: s.conversation }, { provide: AgentStore, useValue: s.agents }] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, ...s };
}

function openPicker(fixture: ReturnType<typeof render>['fixture']): HTMLElement {
  const trigger = (fixture.nativeElement as HTMLElement).querySelector('aura-assistant-picker button') as HTMLButtonElement;
  trigger.click();
  fixture.detectChanges();
  return document.querySelector('aura-menu') as HTMLElement;
}

describe('NewChatWelcomeComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
  });

  it('shows the welcome heading and four starter buttons', () => {
    const { el } = render();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('What can I help with?');
    const starters = Array.from(el.querySelectorAll<HTMLButtonElement>('button.starter'));
    expect(starters).toHaveLength(4);
    expect(starters.map((button) => button.querySelector('.starter-title')?.textContent?.trim())).toEqual(['Compare two documents', 'Plan my week', 'Research a question', 'Write something']);
    expect(starters.every((button) => button.type === 'button')).toBe(true);
  });

  it('fills the message box with the starter and focuses it instead of sending', async () => {
    const { el, fixture, conversation } = render();
    (el.querySelectorAll<HTMLButtonElement>('button.starter')[1]).click();
    await Promise.resolve();
    fixture.detectChanges();
    expect(conversation.updateDraft).toHaveBeenCalledWith(STARTER_PROMPTS[1].prompt);
    expect(conversation.startWithPrompt).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(el.querySelector('textarea'));
  });

  it('starts the chat with the prompt in send mode', async () => {
    const s = stores();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ConversationStore, useValue: s.conversation }, { provide: AgentStore, useValue: s.agents }] });
    const fixture = TestBed.createComponent(NewChatWelcomeComponent);
    fixture.componentRef.setInput('starterMode', 'send');
    fixture.detectChanges();
    await fixture.componentInstance.choose(STARTER_PROMPTS[2]);
    expect(s.conversation.startWithPrompt).toHaveBeenCalledWith(STARTER_PROMPTS[2].prompt);
    expect(s.conversation.updateDraft).not.toHaveBeenCalled();
  });

  it('keeps the page usable and explains when a chat could not start', async () => {
    const s = stores();
    s.conversation.startWithPrompt.mockRejectedValueOnce(new Error('boom'));
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ConversationStore, useValue: s.conversation }, { provide: AgentStore, useValue: s.agents }] });
    const fixture = TestBed.createComponent(NewChatWelcomeComponent);
    fixture.componentRef.setInput('starterMode', 'send');
    fixture.detectChanges();
    await fixture.componentInstance.choose(STARTER_PROMPTS[0]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain("That chat couldn't start.");
    expect(fixture.componentInstance.busy()).toBe(false);
  });

  it('switches to Aura and offers Pick another when the chosen assistant is turned off', async () => {
    const turnedOff: AgentReference = { profileId: coach.id, revisionId: `${coach.id}-r1`, revision: 1, displayName: 'Writing coach', status: 'disabled' };
    const { el, fixture, conversation } = render({ agent: turnedOff });
    fixture.detectChanges();
    expect(conversation.requestAgent).toHaveBeenCalledWith(expect.objectContaining({ profileId: BUILT_IN_AURA_AGENT_PROFILE_ID }));
    expect(el.textContent).toContain('Writing coach is turned off. This chat will use Aura instead.');
    const pick = Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Pick another') as HTMLButtonElement;
    pick.click();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(document.querySelector('aura-menu')).not.toBeNull();
    expect(document.activeElement?.closest('aura-assistant-picker, aura-menu')).not.toBeNull();
  });
});

describe('AssistantPickerComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((node) => node.remove());
  });

  it('lists the default assistant first, greys out turned-off ones and pins the links', () => {
    const { fixture } = render({ agents: [helper, coach, aura] });
    const menu = openPicker(fixture);
    expect(menu.textContent).toContain('Who should answer?');
    const options = Array.from(menu.querySelectorAll<HTMLButtonElement>('button.option'));
    expect(options.map((item) => item.querySelector('.option-name')?.textContent?.replace('(selected)', '').trim())).toEqual(['Aura', 'Home helper', 'Writing coach']);
    expect(options[0].getAttribute('aria-current')).toBe('true');
    expect(options[0].textContent).toContain('The default assistant');
    expect(options[2].getAttribute('aria-disabled')).toBe('true');
    expect(options[2].textContent).toContain('Turned off');
    const links = Array.from(menu.querySelectorAll('a'));
    expect(links.map((link) => [link.textContent?.trim(), link.getAttribute('href')])).toEqual([['Manage assistants', '/agents'], ['New assistant', '/agents/new']]);
  });

  it('sets the picked assistant on the chat', () => {
    const { fixture, conversation } = render();
    const menu = openPicker(fixture);
    (menu.querySelectorAll<HTMLButtonElement>('button.option')[1]).click();
    fixture.detectChanges();
    expect(conversation.requestAgent).toHaveBeenCalledWith(expect.objectContaining({ profileId: 'home-helper', revisionId: 'home-helper-r1' }));
    expect((fixture.nativeElement as HTMLElement).querySelector('aura-assistant-picker button')?.textContent).toContain('Home helper');
  });

  it('shows skeleton rows while assistants load', () => {
    const { fixture } = render({ agents: [], loading: true });
    const menu = openPicker(fixture);
    expect(menu.querySelector('aura-skeleton')).not.toBeNull();
    expect(menu.textContent).toContain('Loading assistants');
    expect(menu.textContent).toContain('Manage assistants');
  });

  it('says chatting still works and retries when assistants fail to load', () => {
    const { fixture, agents } = render({ agents: [], loadFailed: true });
    const menu = openPicker(fixture);
    expect(menu.textContent).toContain("Assistants couldn't load. You can still chat with Aura.");
    (Array.from(menu.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    expect(agents.load).toHaveBeenCalled();
  });

  it('suggests making assistants when only the default exists', () => {
    const { fixture } = render({ agents: [aura] });
    const menu = openPicker(fixture);
    expect(menu.textContent).toContain('Make assistants for jobs you do often');
  });

  it('builds options with the current revision and a fallback description', () => {
    const custom = profile('custom', 'Garden planner', '  ');
    expect(assistantOptions([custom, aura]).map((item) => [item.name, item.description])).toEqual([['Aura', 'The default assistant'], ['Garden planner', 'Your assistant']]);
    expect(AssistantPickerComponent).toBeDefined();
  });

  it('lists each assistant once: no turned-off copy next to an active one with the same id or name', () => {
    const oldHelper = profile('home-helper', 'Home helper', 'Old copy', 'disabled');
    const replacedHelper = profile('home-helper-old', 'Home helper', 'Old demo copy', 'disabled');
    const options = assistantOptions([aura, oldHelper, helper, replacedHelper, coach, aura]);
    expect(options.map((item) => [item.profileId, item.name, item.turnedOff])).toEqual([
      [BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', false],
      ['home-helper', 'Home helper', false],
      ['writing-coach', 'Writing coach', true],
    ]);
    expect(options[1].description).toBe('Everyday questions, bills, planning');
  });

  it('shows the picker menu without duplicate demo assistants', () => {
    const replacedHelper = profile('home-helper-old', 'Home helper', 'Old demo copy', 'disabled');
    const { fixture } = render({ agents: [aura, replacedHelper, helper, coach] });
    const menu = openPicker(fixture);
    const names = Array.from(menu.querySelectorAll('button.option .option-name')).map((item) => item.textContent?.replace('(selected)', '').trim());
    expect(names).toEqual(['Aura', 'Home helper', 'Writing coach']);
    expect(menu.querySelectorAll('button.option[aria-disabled="true"]')).toHaveLength(1);
  });
});
