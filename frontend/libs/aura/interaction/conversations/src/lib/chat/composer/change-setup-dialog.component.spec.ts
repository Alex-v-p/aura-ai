import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationStore } from '../../conversation-store';
import { ChangeSetupDialogComponent } from './change-setup-dialog.component';
import { HOME_HELPER, RESEARCHER, agentRef, fakeConversationStore, setMockFactory } from './composer-test-fakes';

setMockFactory(vi.fn);

function render() {
  const conversation = fakeConversationStore();
  TestBed.configureTestingModule({ providers: [{ provide: ConversationStore, useValue: conversation.store }] });
  const fixture = TestBed.createComponent(ChangeSetupDialogComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const button = (text: string): HTMLButtonElement | undefined => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
  return { fixture, el, button, conversation };
}

describe('ChangeSetupDialogComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('stays closed until the store holds a pending change', () => {
    const { el } = render();
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('names both setups and switches on confirm', async () => {
    const { fixture, el, button, conversation } = render();
    const switched = vi.fn();
    fixture.componentInstance.switched.subscribe(switched);
    conversation.store.stageConfiguration(agentRef(RESEARCHER), null, true);
    fixture.detectChanges();
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(el.querySelector('dialog')?.getAttribute('role')).toBe('alertdialog');
    expect(el.querySelector('h2')?.textContent).toContain('Switch this chat to Researcher?');
    expect(el.textContent).toContain('Researcher will read the whole chat so far to keep going. Earlier answers stay as they were written.');
    expect(el.textContent).toContain(`Assistant: ${HOME_HELPER.displayName} → Researcher`);
    button('Switch assistant')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(switched).toHaveBeenCalled();
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('keeps the dialog open on failure and tries the same change again', async () => {
    const { fixture, el, button, conversation } = render();
    vi.mocked(conversation.store.confirmConfigurationChange).mockImplementationOnce(async () => { conversation.pendingConfiguration.set(null); });
    conversation.store.stageConfiguration(agentRef(RESEARCHER), null, true);
    fixture.detectChanges();
    button('Switch assistant')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't switch the assistant. This chat still uses Home helper.");
    button('Try again')?.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(conversation.store.stageConfiguration).toHaveBeenCalledTimes(2);
    expect(conversation.store.confirmConfigurationChange).toHaveBeenCalledTimes(2);
    expect(conversation.selected().agent?.profileId).toBe(RESEARCHER.id);
  });

  it('cancels without changing the chat', () => {
    const { fixture, button, conversation } = render();
    conversation.store.stageConfiguration(agentRef(RESEARCHER), null, true);
    fixture.detectChanges();
    button('Cancel')?.click();
    expect(conversation.store.cancelPendingConfiguration).toHaveBeenCalled();
    expect(conversation.selected().agent?.profileId).toBe(HOME_HELPER.id);
  });
});
