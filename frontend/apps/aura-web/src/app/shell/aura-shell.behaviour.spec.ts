import '@angular/compiler';
import { existsSync, readFileSync } from 'node:fs';
import { Component, EventEmitter, Input, Output, ɵresolveComponentResources as resolveComponentResources, signal } from '@angular/core';
import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalStore } from '@aura/aura/governance/approvals';
import { NotificationStore } from '@aura/aura/automation/notifications';
import { ConversationStore, type AuthState } from '@aura/aura/interaction/conversations';
import { AuraShellComponent, type ShellConversationSummary } from './aura-shell.component';
import { CommandBarComponent } from './command-bar/command-bar.component';

/** Stands in for the real command bar (which searches over HTTP): it only reflects whether it is open. */
@Component({ selector: 'aura-command-bar', standalone: true, template: '' })
class CommandBarStubComponent {
  @Input() open = false;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly newChat = new EventEmitter<void>();
}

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
  // Overriding the component re-queues its templateUrl/styleUrl, so serve them inline here.
  TestBed.overrideComponent(AuraShellComponent, {
    set: {
      template: readFileSync('apps/aura-web/src/app/shell/aura-shell.component.html', 'utf8'),
      templateUrl: undefined,
      styleUrl: undefined,
      styleUrls: undefined,
      styles: [readFileSync('apps/aura-web/src/app/shell/aura-shell.component.css', 'utf8')],
    },
  });
  TestBed.overrideComponent(AuraShellComponent, { remove: { imports: [CommandBarComponent] }, add: { imports: [CommandBarStubComponent] } });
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

function commandBar(fixture: ComponentFixture<AuraShellComponent>): CommandBarStubComponent {
  return fixture.debugElement.query((element) => element.componentInstance instanceof CommandBarStubComponent).componentInstance as CommandBarStubComponent;
}

function pressShortcut(modifier: 'ctrlKey' | 'metaKey' = 'ctrlKey'): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'k', [modifier]: true, bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  return event;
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

  it('has a search button in the top bar that opens the command bar', () => {
    const fixture = render();
    const root = fixture.nativeElement as HTMLElement;
    const button = root.querySelector('.mobile-bar button[aria-label="Search"]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    button.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.commandBarOpen()).toBe(true);
    expect(commandBar(fixture).open).toBe(true);
  });

  it('closes the drawer when Search is chosen from it and returns focus to the menu button afterwards', async () => {
    const fixture = render();
    const emitted = openDrawer(fixture);
    ((fixture.nativeElement as HTMLElement).querySelector('button.search-button') as HTMLButtonElement).click();
    expect(emitted).toEqual([false]);
    expect(fixture.componentInstance.commandBarOpen()).toBe(true);
    fixture.componentRef.setInput('mobileOpen', false);
    fixture.detectChanges();
    commandBar(fixture).closed.emit();
    (document.activeElement as HTMLElement | null)?.blur();
    await flushTimers();
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open menu');
  });

  it('starts a fresh chat when New chat is picked in the command bar, like the New chat button', () => {
    const fixture = render();
    const started = vi.fn();
    fixture.componentInstance.newConversation.subscribe(started);
    ((fixture.nativeElement as HTMLElement).querySelector('button.search-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    commandBar(fixture).newChat.emit();
    expect(started).toHaveBeenCalledTimes(1);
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

describe('AuraShellComponent search shortcut and button', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  it('opens the command bar with Ctrl+K, stops the browser default, and closes it on a second press', () => {
    const fixture = render();
    const event = pressShortcut('ctrlKey');
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.commandBarOpen()).toBe(true);
    expect(commandBar(fixture).open).toBe(true);
    pressShortcut('ctrlKey');
    fixture.detectChanges();
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
  });

  it('opens with ⌘K too', () => {
    const fixture = render();
    pressShortcut('metaKey');
    expect(fixture.componentInstance.commandBarOpen()).toBe(true);
  });

  it('ignores K without a modifier and while signed out', () => {
    const fixture = render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
    TestBed.resetTestingModule();
    const signedOut = render({ authState: 'unauthenticated' });
    const event = pressShortcut();
    expect(event.defaultPrevented).toBe(false);
    expect(signedOut.componentInstance.commandBarOpen()).toBe(false);
    expect((signedOut.nativeElement as HTMLElement).querySelector('aura-command-bar')).toBeNull();
  });

  it('does nothing while another modal dialog is open, but still closes its own', () => {
    const fixture = render();
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    document.body.appendChild(other);
    const event = pressShortcut();
    expect(event.defaultPrevented).toBe(false);
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
    other.remove();

    pressShortcut();
    fixture.detectChanges();
    expect(fixture.componentInstance.commandBarOpen()).toBe(true);
    const own = document.createElement('dialog');
    own.setAttribute('open', '');
    (fixture.nativeElement as HTMLElement).querySelector('aura-command-bar')?.appendChild(own);
    pressShortcut();
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
  });

  it('opens from the sidebar Search button, which shows the shortcut', () => {
    const fixture = render();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button.search-button') as HTMLButtonElement;
    expect(button.textContent).toContain('Search');
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+K Meta+K');
    expect(button.querySelector('kbd')?.textContent?.trim()).toMatch(/^(Ctrl K|⌘K)$/);
    button.click();
    fixture.detectChanges();
    expect(commandBar(fixture).open).toBe(true);
  });

  it('returns focus to what had it when the shortcut was pressed', async () => {
    const fixture = render();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a.nav-link') as HTMLAnchorElement;
    link.focus();
    pressShortcut();
    fixture.detectChanges();
    link.blur();
    commandBar(fixture).closed.emit();
    await flushTimers();
    expect(fixture.componentInstance.commandBarOpen()).toBe(false);
    expect(document.activeElement).toBe(link);
  });
});
