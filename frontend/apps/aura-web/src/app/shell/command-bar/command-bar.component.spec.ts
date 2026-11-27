import '@angular/compiler';
import { signal } from '@angular/core';
import { type ComponentFixture, getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandBarComponent } from './command-bar.component';
import type { CommandResultGroup } from './command-models';
import { CommandSearchService } from './command-search.service';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

/** Stands in for the search service: tests set its state and groups directly. */
class FakeSearch {
  readonly state = signal<'idle' | 'searching' | 'ready'>('idle');
  readonly groups = signal<CommandResultGroup[]>([]);
  readonly search = vi.fn((query: string) => { if (query.trim().length >= 2) this.state.set('searching'); else this.state.set('idle'); });
  readonly clear = vi.fn(() => { this.state.set('idle'); this.groups.set([]); });
}

function group(id: CommandResultGroup['id'], label: string, status: CommandResultGroup['status'], titles: string[] = [], retry = vi.fn(), message?: string): CommandResultGroup {
  return {
    id, label, status, hasMore: false, retry, ...(message ? { message } : {}),
    items: titles.map((title, index) => ({ id: `${id}-${index}`, groupId: id, title, icon: 'message-circle', route: ['/conversation', `${id}-${index}`] })),
  };
}

describe('CommandBarComponent', () => {
  let fixture: ComponentFixture<CommandBarComponent>;
  let root: HTMLElement;
  let search: FakeSearch;
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    search = new FakeSearch();
    navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      imports: [CommandBarComponent],
      providers: [{ provide: CommandSearchService, useValue: search }, { provide: Router, useValue: { navigate } }],
    });
    fixture = TestBed.createComponent(CommandBarComponent);
    document.body.appendChild(fixture.nativeElement);
    root = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.destroy(); TestBed.resetTestingModule(); });

  const input = () => root.querySelector('input[role="combobox"]') as HTMLInputElement;
  const headings = () => Array.from(root.querySelectorAll('[role="group"]')).map((el) => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent?.trim());
  const optionTitles = () => Array.from(root.querySelectorAll('[role="option"]')).map((el) => el.textContent?.replace(/\s+/g, ' ').trim());
  const type = (value: string) => { input().value = value; input().dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const key = (name: string) => { const event = new KeyboardEvent('keydown', { key: name, cancelable: true }); input().dispatchEvent(event); fixture.detectChanges(); return event; };
  const active = () => document.getElementById(input().getAttribute('aria-activedescendant') ?? '');

  it('opens with an empty query showing Go to and Actions', () => {
    expect(search.clear).toHaveBeenCalled();
    expect(input().value).toBe('');
    expect(headings()).toEqual(['Go to', 'Actions']);
    expect(optionTitles()[0]).toBe('Today');
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(input().getAttribute('aria-controls')).toBe(root.querySelector('[role="listbox"]')?.id);
    expect(root.querySelector('.footer-hint')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('↑↓ to move · Enter to open · Esc to close');
  });

  it('resets the query when it opens again', () => {
    type('rem');
    fixture.componentRef.setInput('open', false);
    fixture.detectChanges();
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    expect(input().value).toBe('');
    expect(headings()).toEqual(['Go to', 'Actions']);
  });

  it('filters actions as you type and highlights the match', () => {
    type('remind');
    expect(search.search).toHaveBeenLastCalledWith('remind');
    expect(optionTitles()).toEqual(['Reminders', 'New reminder']);
    expect(Array.from(root.querySelectorAll('[role="option"] mark')).map((el) => el.textContent)).toEqual(['Remind', 'remind']);
  });

  it('moves with the arrow keys (wrapping), leaves Home and End to the caret, and keeps aria-activedescendant on the active option', () => {
    type('remind');
    expect(active()?.textContent).toContain('Reminders');
    expect(active()?.getAttribute('aria-selected')).toBe('true');
    key('ArrowDown');
    expect(active()?.textContent).toContain('New reminder');
    key('ArrowDown');
    expect(active()?.textContent).toContain('Reminders');
    key('ArrowUp');
    expect(active()?.textContent).toContain('New reminder');
    expect(key('Home').defaultPrevented).toBe(false);
    expect(active()?.textContent).toContain('New reminder');
    expect(key('End').defaultPrevented).toBe(false);
    expect(active()?.textContent).toContain('New reminder');
  });

  it('gives options no tabindex: focus stays in the search box', () => {
    for (const option of Array.from(root.querySelectorAll('[role="option"]'))) expect(option.hasAttribute('tabindex')).toBe(false);
  });

  it('opens the active option with Enter and closes', () => {
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    type('remind');
    key('ArrowDown');
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledWith(['/reminders'], { queryParams: { new: '1' } });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('emits closed on Escape', () => {
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('shows "Searching…" per group while results load', () => {
    type('trip');
    search.groups.set([group('chats', 'Chats', 'loading'), group('files', 'Files', 'loading')]);
    fixture.detectChanges();
    expect(headings()).toEqual(['Chats', 'Files']);
    const loading = Array.from(root.querySelectorAll('[role="option"][aria-disabled="true"]'));
    expect(loading.map((el) => el.textContent?.trim())).toEqual(['Searching…', 'Searching…']);
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain('Searching…');
  });

  it('renders results, navigates to them and announces the count', () => {
    type('trip');
    search.groups.set([group('chats', 'Chats', 'ready', ['Trip to Rome', 'Trip budget']), group('files', 'Files', 'ready')]);
    search.state.set('ready');
    fixture.detectChanges();
    expect(headings()).toEqual(['Chats']);
    expect(root.querySelector('[aria-live="polite"]')?.textContent?.trim()).toBe('2 results.');
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(['/conversation', 'chats-0'], {});
  });

  it('shows a per-group error with Try again', () => {
    const retry = vi.fn();
    type('trip');
    search.groups.set([group('chats', 'Chats', 'ready', ['Trip to Rome']), group('files', 'Files', 'error', [], retry, "We couldn't search your files.")]);
    search.state.set('ready');
    fixture.detectChanges();
    const option = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')).find((el) => el.textContent?.includes('Try again'));
    expect(option?.querySelector('.option-title')?.textContent).toBe("We couldn't search your files.");
    option?.click();
    expect(retry).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows "Sign in again to search" as plain text with no Try again, skipped by the arrow keys', () => {
    const retry = vi.fn();
    type('trip');
    search.groups.set([
      group('chats', 'Chats', 'ready', ['Trip to Rome']),
      { ...group('memories', 'Memories', 'error', [], retry, 'Sign in again to search'), retryable: false },
    ]);
    search.state.set('ready');
    fixture.detectChanges();
    const notice = root.querySelector('.notice') as HTMLElement;
    expect(notice.textContent?.trim()).toBe('Sign in again to search');
    expect(notice.getAttribute('aria-disabled')).toBe('true');
    expect(notice.textContent).not.toContain('Try again');
    expect(root.querySelector('.retry')).toBeNull();
    key('ArrowDown');
    key('ArrowDown');
    expect(active()?.classList.contains('notice')).toBe(false);
    notice.click();
    expect(retry).not.toHaveBeenCalled();
  });

  it('shows a no-access group as an error without Try again (SHELL-31)', () => {
    type('trip');
    search.groups.set([{ ...group('files', 'Files', 'error', [], vi.fn(), "You don't have access to search your files."), retryable: false }]);
    search.state.set('ready');
    fixture.detectChanges();
    expect(headings()).toContain('Files');
    expect(root.querySelector('.notice .option-title')?.textContent).toBe("You don't have access to search your files.");
    expect(root.querySelector('.retry')).toBeNull();
  });

  it('words the Made by Aura error in plain English', () => {
    type('trip');
    search.groups.set([group('made', 'Made by Aura', 'error', [], vi.fn(), "We couldn't search what Aura made.")]);
    search.state.set('ready');
    fixture.detectChanges();
    expect(root.querySelector('.retry .option-title')?.textContent).toBe("We couldn't search what Aura made.");
  });

  it('keeps the option you moved to when an earlier group finishes loading', () => {
    type('boil');
    search.groups.set([group('chats', 'Chats', 'loading'), group('files', 'Files', 'ready', ['Boiler manual', 'Boiler invoice'])]);
    fixture.detectChanges();
    key('ArrowDown');
    expect(active()?.textContent).toContain('Boiler invoice');
    const idBefore = active()?.id;
    search.groups.set([group('chats', 'Chats', 'ready', ['Boil an egg', 'Boil water', 'Boiling point', 'Boil rice', 'Boil pasta']), group('files', 'Files', 'ready', ['Boiler manual', 'Boiler invoice'])]);
    search.state.set('ready');
    fixture.detectChanges();
    expect(active()?.textContent).toContain('Boiler invoice');
    expect(active()?.id).toBe(idBefore);
    key('Enter');
    expect(navigate).toHaveBeenCalledWith(['/conversation', 'files-1'], {});
  });

  it('asks the shell for a fresh chat on New chat instead of navigating', () => {
    const newChat = vi.fn();
    const closed = vi.fn();
    fixture.componentInstance.newChat.subscribe(newChat);
    fixture.componentInstance.closed.subscribe(closed);
    type('new chat');
    expect(active()?.textContent).toContain('New chat');
    key('Enter');
    expect(newChat).toHaveBeenCalledTimes(1);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('lists New chat and Settings once each with an empty query', () => {
    const titles = optionTitles();
    expect(titles.filter((title) => title === 'New chat')).toHaveLength(1);
    expect(titles.filter((title) => title === 'Settings')).toHaveLength(1);
  });

  it('clears the search with the Clear search button and keeps focus in the box', () => {
    type('remind');
    const clear = root.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]');
    expect(clear).not.toBeNull();
    clear?.click();
    fixture.detectChanges();
    expect(input().value).toBe('');
    expect(search.clear).toHaveBeenCalled();
    expect(headings()).toEqual(['Go to', 'Actions']);
    expect(document.activeElement).toBe(input());
    expect(root.querySelector('button[aria-label="Clear search"]')).toBeNull();
  });

  it('says there are no results when nothing matches', () => {
    type('zzqx');
    search.groups.set([group('chats', 'Chats', 'ready'), group('files', 'Files', 'ready')]);
    search.state.set('ready');
    fixture.detectChanges();
    expect(root.querySelectorAll('[role="option"]').length).toBe(0);
    expect(root.textContent).toContain('No results for “zzqx”');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[role="listbox"]')).toBeNull();
    expect(input().hasAttribute('aria-controls')).toBe(false);
  });
});
