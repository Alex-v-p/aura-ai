import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryLifecycleStatus } from '@aura/aura-api-client';
import { MemoryDetailDeleteDialogComponent } from './memory-detail-delete-dialog.component';
import { MemoryDetailStatusDialogComponent } from './memory-detail-status-dialog.component';
import type { MemoryStatusTarget } from './memory-detail-words';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailStatusDialogComponent, MemoryDetailDeleteDialogComponent],
  template: `
    <aura-memory-detail-status-dialog [open]="status()" [target]="target()" [from]="from()" text="Budget for a new e-bike is about 2,500"
      scopeLabel="Only Home helper" [saving]="saving()" [error]="error()" (confirm)="confirms = confirms + 1" (cancelled)="cancels = cancels + 1" />
    <aura-memory-detail-delete-dialog [open]="remove()" text="Budget for a new e-bike is about 2,500" [canArchive]="canArchive()" [saving]="saving()" [error]="error()"
      (confirm)="confirms = confirms + 1" (cancelled)="cancels = cancels + 1" (archiveInstead)="archives = archives + 1" />
  `,
})
class HostComponent {
  readonly status = signal(false);
  readonly remove = signal(false);
  readonly target = signal<MemoryStatusTarget>('disabled');
  readonly from = signal<MemoryLifecycleStatus>('active');
  readonly saving = signal(false);
  readonly error = signal(false);
  readonly canArchive = signal(true);
  confirms = 0;
  cancels = 0;
  archives = 0;
}

function setup() {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  return { fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}
const byText = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((item) => item.textContent?.trim() === text) as HTMLButtonElement;

describe('MemoryDetailStatusDialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('asks to turn off, says nothing is deleted and who uses it', () => {
    const { el, host, fixture } = setup();
    host.status.set(true);
    fixture.detectChanges();
    const dialog = el.querySelector('aura-memory-detail-status-dialog') as HTMLElement;
    expect(dialog.textContent).toContain('Turn off this memory?');
    expect(dialog.textContent).toContain(`Assistants won't use "Budget for a new e-bike is about 2,500" until you turn it back on. Nothing is deleted.`);
    expect(dialog.textContent).toContain('Used by: only Home helper');
    byText(dialog, 'Turn off').click();
    byText(dialog, 'Cancel').click();
    expect(host.confirms).toBe(1);
    expect(host.cancels).toBe(1);
  });

  it('offers Bring back for an archived memory and keeps Cancel off while saving', () => {
    const { el, host, fixture } = setup();
    host.target.set('active');
    host.from.set('archived');
    host.status.set(true);
    host.saving.set(true);
    fixture.detectChanges();
    const dialog = el.querySelector('aura-memory-detail-status-dialog') as HTMLElement;
    expect(dialog.textContent).toContain('Bring this memory back?');
    expect(byText(dialog, 'Turning on…').disabled).toBe(true);
    expect(byText(dialog, 'Cancel').disabled).toBe(true);
  });

  it('shows the archive error inline and turns the button into Try again', () => {
    const { el, host, fixture } = setup();
    host.target.set('archived');
    host.status.set(true);
    host.error.set(true);
    fixture.detectChanges();
    const dialog = el.querySelector('aura-memory-detail-status-dialog') as HTMLElement;
    expect(dialog.textContent).toContain("Couldn't archive it");
    expect(dialog.textContent).toContain('Nothing was changed. Try again.');
    expect(dialog.textContent).not.toContain('Used by:');
    expect(byText(dialog, 'Try again')).toBeTruthy();
  });
});

describe('MemoryDetailDeleteDialogComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  function open() {
    const result = setup();
    result.host.remove.set(true);
    result.fixture.detectChanges();
    return { ...result, dialog: result.el.querySelector('aura-memory-detail-delete-dialog') as HTMLElement };
  }

  it('needs DELETE typed before it deletes', () => {
    const { dialog, host, fixture } = open();
    expect(dialog.textContent).toContain("This can't be undone.");
    const confirm = byText(dialog, 'Delete permanently');
    expect(confirm.disabled).toBe(true);
    const input = dialog.querySelector('input') as HTMLInputElement;
    input.value = 'DELET';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(confirm.disabled).toBe(true);
    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(confirm.disabled).toBe(false);
    confirm.click();
    expect(host.confirms).toBe(1);
  });

  it('offers Archive it instead, hidden for an archived memory', () => {
    const { dialog, host, fixture } = open();
    byText(dialog, 'Archive it instead.').click();
    expect(host.archives).toBe(1);
    host.canArchive.set(false);
    fixture.detectChanges();
    expect(dialog.textContent).not.toContain('Archive it instead.');
  });

  it('says nothing was deleted when it fails, and clears the word when reopened', () => {
    const { dialog, host, fixture } = open();
    const input = dialog.querySelector('input') as HTMLInputElement;
    input.value = 'DELETE';
    input.dispatchEvent(new Event('input'));
    host.error.set(true);
    fixture.detectChanges();
    expect(dialog.textContent).toContain("Couldn't delete it");
    expect(dialog.textContent).toContain('Nothing was deleted. Try again.');
    host.remove.set(false);
    fixture.detectChanges();
    host.remove.set(true);
    fixture.detectChanges();
    expect((dialog.querySelector('input') as HTMLInputElement).value).toBe('');
  });
});
