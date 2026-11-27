import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { RenameChatDialogComponent } from './rename-chat-dialog.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ }

@Component({
  standalone: true,
  imports: [RenameChatDialogComponent],
  template: `<aura-rename-chat-dialog [open]="open()" [title]="title()" [saving]="saving()" [error]="error()" (save)="saved.push($event)" (closed)="closedCount = closedCount + 1" />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly title = signal('Plan for the garden shed');
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  saved: string[] = [];
  closedCount = 0;
}

function setup() {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  fixture.componentInstance.open.set(true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const input = () => root.querySelector('#rename-chat-title') as HTMLInputElement;
  const type = (value: string) => { input().value = value; input().dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const submit = () => { (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true })); fixture.detectChanges(); };
  return { fixture, root, input, type, submit };
}

describe('RenameChatDialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('opens with the current name in a labelled field and saves the trimmed name', () => {
    const { fixture, root, input, type, submit } = setup();
    expect(root.querySelector('h2')?.textContent).toContain('Rename chat');
    expect(input().value).toBe('Plan for the garden shed');
    const label = root.querySelector('label[for="rename-chat-title"]') as HTMLLabelElement;
    expect(label.textContent?.trim()).toBe('Chat name');
    expect(label.classList.contains('sr-only')).toBe(false);
    expect(input().getAttribute('maxlength')).toBe('255');
    type('  Shed plans  ');
    submit();
    expect(fixture.componentInstance.saved).toEqual(['Shed plans']);
  });

  it('asks for a name instead of saving an empty one', () => {
    const { fixture, root, type, submit } = setup();
    type('   ');
    submit();
    expect(fixture.componentInstance.saved).toEqual([]);
    expect(root.textContent).toContain('Give the chat a name.');
  });

  it('shows a counter near the limit and keeps the typed name when saving fails', () => {
    const { fixture, root, input, type } = setup();
    type('a'.repeat(238));
    expect(root.textContent).toContain('238 / 255');
    fixture.componentInstance.error.set("Couldn't rename. Try again.");
    fixture.detectChanges();
    expect(root.textContent).toContain("Couldn't rename. Try again.");
    expect(input().value.length).toBe(238);
  });

  it('shows Saving… and blocks Cancel while saving', () => {
    const { fixture, root } = setup();
    fixture.componentInstance.saving.set(true);
    fixture.detectChanges();
    const buttons = Array.from(root.querySelectorAll('button')).map((button) => button.textContent?.trim());
    expect(buttons).toContain('Saving…');
    const cancel = Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Cancel') as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    cancel.click();
    expect(fixture.componentInstance.closedCount).toBe(0);
  });
});
