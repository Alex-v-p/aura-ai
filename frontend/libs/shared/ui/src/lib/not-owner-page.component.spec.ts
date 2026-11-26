import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { NotOwnerPageComponent } from './not-owner-page.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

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
});
