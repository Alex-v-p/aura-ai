import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { NOT_OWNER_BRAND, NOT_OWNER_MESSAGE, NOT_OWNER_TITLE, NotOwnerPageComponent } from './not-owner-page.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [NotOwnerPageComponent],
  template: `<aura-not-owner-page title="This workspace belongs to someone else" brand="Observatory"
    message="Sign in with the account that owns this workspace." />`,
})
class CustomCopyHostComponent {}

describe('NotOwnerPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('has an h1, the account name and a sign-out button', () => {
    const fixture = TestBed.createComponent(NotOwnerPageComponent);
    fixture.componentRef.setInput('accountName', 'sam@example.com');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('This Aura belongs to someone else');
    expect(el.textContent).toContain('Signed in as sam@example.com');
    expect(el.querySelector('main')).toBeNull();
    let signOuts = 0;
    fixture.componentInstance.signOut.subscribe(() => signOuts++);
    const button = el.querySelector('button') as HTMLButtonElement;
    button.click();
    expect(signOuts).toBe(1);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    button.click();
    expect(signOuts).toBe(1);
    expect(button.textContent).toContain('Signing out');
  });

  it('uses the exported Aura copy by default', () => {
    const fixture = TestBed.createComponent(NotOwnerPageComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe(NOT_OWNER_TITLE);
    expect(el.querySelector('.message')?.textContent?.trim()).toBe(NOT_OWNER_MESSAGE);
    expect(el.querySelector('.brand-name')?.textContent?.trim()).toBe(NOT_OWNER_BRAND);
  });

  it('renders another app\'s title in the h1 without a host tooltip', () => {
    const fixture = TestBed.createComponent(CustomCopyHostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('This workspace belongs to someone else');
    expect(el.querySelector('.brand-name')?.textContent?.trim()).toBe('Observatory');
    expect(el.textContent).toContain('Sign in with the account that owns this workspace.');
    expect(el.textContent).not.toContain(NOT_OWNER_TITLE);
    expect(el.querySelector('aura-not-owner-page')?.hasAttribute('title')).toBe(false);
  });
});
