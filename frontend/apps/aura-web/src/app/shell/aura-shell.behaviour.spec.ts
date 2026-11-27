import '@angular/compiler';
import { existsSync, readFileSync } from 'node:fs';
import { ɵresolveComponentResources as resolveComponentResources, signal } from '@angular/core';
import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { NotificationStore } from '@aura/aura/automation/notifications';
import { ConversationStore, type AuthState } from '@aura/aura/interaction/conversations';
import { AuraShellComponent, type ShellConversationSummary } from './aura-shell.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

// Vitest runs Angular in JIT without a resource loader: serve templateUrl/styleUrl from disk.
beforeAll(async () => {
  // Only the shell's own files matter here; other lazily referenced components get empty resources.
  await resolveComponentResources((url: string) => {
    const path = `apps/aura-web/src/app/shell/${url.replace(/^\.\//, '')}`;
    return Promise.resolve(existsSync(path) ? readFileSync(path, 'utf8') : '');
  });
});

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');

/** Report a phone viewport (≤760px) and light colour scheme. */
function mockPhoneViewport(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: query.includes('max-width: 760px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList,
  });
}

function flushTimers(): Promise<void> { return new Promise((resolve) => setTimeout(resolve, 0)); }

function render(options: { pendingCount?: number; conversations?: ReadonlyArray<ShellConversationSummary>; authState?: AuthState } = {}): ComponentFixture<AuraShellComponent> {
  const pendingCount = options.pendingCount ?? 0;
  const authState = signal<AuthState>(options.authState ?? 'authenticated');
  TestBed.configureTestingModule({
    imports: [AuraShellComponent],
    providers: [
      provideRouter([]),
      { provide: ConversationStore, useValue: { authState } },
      { provide: ApprovalStore, useValue: { start: async () => undefined, stop: () => undefined, pendingCount: () => pendingCount, pendingCountReconciled: () => true, pendingCountExact: () => true } },
      { provide: NotificationStore, useValue: { start: async () => undefined, stop: () => undefined, unreadCount: () => 0 } },
    ],
  });
  const fixture = TestBed.createComponent(AuraShellComponent);
  document.body.appendChild(fixture.nativeElement as HTMLElement);
  fixture.componentRef.setInput('accountName', 'Robin');
  if (options.conversations) fixture.componentRef.setInput('conversations', options.conversations);
  fixture.detectChanges();
  return fixture;
}

function wrapper(fixture: ComponentFixture<AuraShellComponent>): HTMLElement {
  return (fixture.nativeElement as HTMLElement).querySelector('#primary-navigation') as HTMLElement;
}

function pressEscape(prevented = false): void {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  if (prevented) event.preventDefault();
  document.dispatchEvent(event);
}

function openDrawer(fixture: ComponentFixture<AuraShellComponent>): boolean[] {
  const emitted: boolean[] = [];
  fixture.componentInstance.mobileOpenChange.subscribe((open) => emitted.push(open));
  fixture.componentRef.setInput('mobileOpen', true);
  fixture.detectChanges();
  return emitted;
}

describe('AuraShellComponent on a phone', () => {
  beforeEach(() => mockPhoneViewport());

  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    else Reflect.deleteProperty(window, 'matchMedia');
  });

  it('keeps the closed drawer inert and hidden, without a dialog role', () => {
    const drawer = wrapper(render());
    expect(drawer.hasAttribute('inert')).toBe(true);
    expect(drawer.getAttribute('aria-hidden')).toBe('true');
    expect(drawer.getAttribute('role')).toBeNull();
    expect(drawer.querySelector('nav')?.getAttribute('aria-label')).toBe('Main');
  });

  it('turns the open drawer into a labelled modal dialog around the Main landmark', () => {
    const fixture = render();
    openDrawer(fixture);
    const drawer = wrapper(fixture);
    expect(drawer.getAttribute('role')).toBe('dialog');
    expect(drawer.getAttribute('aria-modal')).toBe('true');
    expect(drawer.getAttribute('aria-label')).toBe('Menu');
    expect(drawer.hasAttribute('inert')).toBe(false);
    expect(drawer.getAttribute('aria-hidden')).toBeNull();
    expect(drawer.querySelector('nav')?.getAttribute('role')).toBeNull();
  });

  it('closes on Escape', () => {
    const fixture = render();
    const emitted = openDrawer(fixture);
    pressEscape();
    expect(emitted).toEqual([false]);
  });

  it('ignores an Escape that something inside it (the account menu) already handled', () => {
    const fixture = render();
    const emitted = openDrawer(fixture);
    pressEscape(true);
    expect(emitted).toEqual([]);
  });

  it('returns focus to the menu button after Escape closes it', async () => {
    const fixture = render();
    openDrawer(fixture);
    pressEscape();
    fixture.componentRef.setInput('mobileOpen', false);
    fixture.detectChanges();
    await flushTimers();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open menu');
  });

  it('moves focus to the page after a new chat closes it', async () => {
    const fixture = render();
    const emitted = openDrawer(fixture);
    ((fixture.nativeElement as HTMLElement).querySelector('button.new-chat') as HTMLButtonElement).click();
    expect(emitted).toEqual([false]);
    fixture.componentRef.setInput('mobileOpen', false);
    fixture.detectChanges();
    await flushTimers();
    expect(document.activeElement?.id).toBe('main-content');
  });

  it('lists at most five recent chats and skips archived ones', () => {
    const conversations: ShellConversationSummary[] = Array.from({ length: 8 }, (_, index) => ({ id: `c${index}`, title: `Chat ${index}`, active: false, archived: index === 1 }));
    const fixture = render({ conversations });
    const titles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.recent-link:not(.all-chats) .recent-title')).map((element) => element.textContent?.trim());
    expect(titles).toEqual(['Chat 0', 'Chat 2', 'Chat 3', 'Chat 4', 'Chat 5']);
  });

  it('names the pending approvals count on the Inbox link', () => {
    const fixture = render({ pendingCount: 3 });
    const inbox = (fixture.nativeElement as HTMLElement).querySelector('a.nav-link[aria-label^="Inbox"]');
    expect(inbox?.getAttribute('aria-label')).toBe('Inbox, 3 need you');
    expect(inbox?.querySelector('.nav-count')?.textContent?.trim()).toBe('3');
  });
});

describe('AuraShellComponent session states (SHELL-07, SHELL-08)', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  const conversations: ShellConversationSummary[] = [{ id: 'c1', title: 'Plan for the garden shed', active: false }];
  const navLabels = (root: HTMLElement): string[] => Array.from(root.querySelectorAll('.nav-list > li > a.nav-link .nav-text')).map((element) => element.textContent?.trim() ?? '');
  const newChatButtons = (root: HTMLElement): Element[] => Array.from(root.querySelectorAll('button')).filter((button) => button.textContent?.trim() === 'New chat' || button.getAttribute('aria-label') === 'New chat');

  it('signed out: shows the plain links but no New chat, recent chats, counts or account name', () => {
    const root = render({ authState: 'unauthenticated', conversations, pendingCount: 2 }).nativeElement as HTMLElement;
    expect(navLabels(root)).toEqual(['Today', 'Chats', 'Library', 'Automations', 'Assistants', 'Inbox']);
    expect(newChatButtons(root)).toEqual([]);
    expect(root.querySelector('[aria-label="Recent chats"]')).toBeNull();
    expect(root.textContent).not.toContain('Plan for the garden shed');
    expect(root.querySelector('.nav-count')).toBeNull();
    expect(Array.from(root.querySelectorAll('[aria-label^="Inbox"]')).map((element) => element.getAttribute('aria-label'))).toEqual(['Inbox', 'Inbox']);
    const account = root.querySelector('button.account') as HTMLButtonElement;
    expect(account.querySelector('.account-name')?.textContent?.trim()).toBe('Not signed in');
    expect(account.querySelector('.avatar')?.textContent?.trim()).toBe('?');
    expect(account.getAttribute('aria-label')).toMatch(/^Not signed in, theme /);
    expect(root.textContent).not.toContain('Robin');
    expect(root.textContent).not.toContain('Owner');
    expect(root.textContent).not.toContain('Theme:');
  });

  it('session check failed: treated as signed out, never as Owner', () => {
    const root = render({ authState: 'error', conversations }).nativeElement as HTMLElement;
    expect(newChatButtons(root)).toEqual([]);
    expect(root.querySelector('button.account .account-name')?.textContent?.trim()).toBe('Not signed in');
  });

  it('checking: shows a skeleton and "Checking your session…" instead of an account, with no New chat or recents', () => {
    const root = render({ authState: 'loading', conversations, pendingCount: 2 }).nativeElement as HTMLElement;
    expect(newChatButtons(root)).toEqual([]);
    expect(root.querySelector('[aria-label="Recent chats"]')).toBeNull();
    expect(root.querySelector('.nav-count')).toBeNull();
    expect(root.querySelector('button.account')).toBeNull();
    const status = root.querySelector('.account-checking[role="status"]');
    expect(status?.textContent?.trim()).toBe('Checking your session…');
    expect(status?.querySelectorAll('aura-skeleton').length).toBe(2);
    expect(root.textContent).not.toContain('Owner');
    expect(root.textContent).not.toContain('Robin');
  });

  it('signed in: shows New chat (sidebar and top bar), recent chats, the Inbox count and the account name', () => {
    const root = render({ authState: 'authenticated', conversations, pendingCount: 2 }).nativeElement as HTMLElement;
    expect(newChatButtons(root).length).toBe(2);
    expect(root.querySelector('[aria-label="Recent chats"]')?.textContent).toContain('Plan for the garden shed');
    expect(root.querySelector('.nav-count')?.textContent?.trim()).toBe('2');
    const account = root.querySelector('button.account') as HTMLButtonElement;
    expect(account.querySelector('.account-name')?.textContent?.trim()).toBe('Robin');
    expect(account.querySelector('.avatar')?.textContent?.trim()).toBe('R');
    expect(account.getAttribute('aria-label')).toMatch(/^Account: Robin, theme /);
    expect(account.querySelector('.hint')?.textContent).toContain('Theme:');
  });
});
