import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ButtonComponent } from './button.component';
import { MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective } from './menu.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [ButtonComponent, MenuTriggerDirective, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent],
  template: `
    <button auraButton type="button" [auraMenuTriggerFor]="menu">More</button>
    <ng-template #menu>
      <aura-menu>
        <aura-menu-label>File</aura-menu-label>
        <button auraMenuItem icon="pencil" type="button">Rename</button>
        <aura-menu-separator />
        <button auraMenuItem icon="trash" tone="danger" type="button">Delete</button>
      </aura-menu>
    </ng-template>
  `,
})
class HostComponent {}

describe('Menu', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((el) => el.remove());
  });

  it('opens a menu with item, separator and label roles from the trigger', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const trigger = (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    fixture.detectChanges();
    const menu = document.querySelector('aura-menu') as HTMLElement;
    expect(menu.getAttribute('role')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.trim())).toEqual(['Rename', 'Delete']);
    expect(items[1].classList).toContain('tone-danger');
    expect(menu.querySelector('aura-menu-separator')?.getAttribute('role')).toBe('separator');
    expect(menu.querySelector('aura-menu-label')?.hasAttribute('tabindex')).toBe(false);
  });
});
