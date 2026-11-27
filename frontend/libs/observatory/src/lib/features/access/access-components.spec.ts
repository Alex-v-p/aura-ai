import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, provideRouter, UrlSegment } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ObservatoryAuthState } from '../../observatory-models';
import { ObsAuthStatePageComponent } from './auth-state-page.component';
import { ObsBottomNavComponent } from './bottom-nav.component';
import { obsConnectionStatus, type ObsConnectionStatus } from './connection-status';
import { ObsNotFoundPageComponent, requestedPath } from './not-found-page.component';
import { ObsShellHeaderComponent } from './shell-header.component';

const working = obsConnectionStatus({ snapshotState: 'ready', liveDisconnected: false, reconnecting: false, lastUpdatedAt: '2026-11-26T10:12:00Z' });
const offline = obsConnectionStatus({ snapshotState: 'disconnected', liveDisconnected: true, reconnecting: false, lastUpdatedAt: '2026-11-26T10:12:00Z' });

@Component({
  standalone: true,
  imports: [ObsShellHeaderComponent],
  template: `
    <obs-shell-header [signedIn]="signedIn()" [problemsCount]="count()" [connection]="connection()" updatedText="Updated 2 min ago"
      [refreshing]="refreshing()" [refreshDisabled]="refreshDisabled()"
      (refresh)="events.push('refresh')" (reconnect)="events.push('reconnect')" (signOut)="events.push('signOut')" (tabChosen)="events.push('tab')" />
  `,
})
class HeaderHost {
  readonly signedIn = signal(true);
  readonly count = signal<number | null>(3);
  readonly connection = signal<ObsConnectionStatus | null>(working);
  readonly refreshing = signal(false);
  readonly refreshDisabled = signal(false);
  readonly events: string[] = [];
}

@Component({
  standalone: true,
  imports: [ObsAuthStatePageComponent],
  template: `
    <obs-auth-state-page [state]="state()" returnPath="/problems?x=1" [busy]="busy()" accountName="sam@example.com"
      (retryLogout)="events.push('logout')" (retrySession)="events.push('session')" (signOut)="events.push('signOut')" />
  `,
})
class AuthHost {
  readonly state = signal<ObservatoryAuthState>('initial');
  readonly busy = signal(false);
  readonly events: string[] = [];
}

@Component({ standalone: true, template: '' })
class BlankPage {}
const routes = [{ path: '**', component: BlankPage }];

function text(element: Element | null): string { return (element?.textContent ?? '').replace(/\s+/g, ' ').trim(); }

describe('access components', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((element) => element.remove());
  });

  describe('shell header', () => {
    function render() {
      TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
      const fixture = TestBed.createComponent(HeaderHost);
      fixture.detectChanges();
      return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
    }

    it('shows the brand, four route tabs and the Problems count in words', () => {
      const { root } = render();
      expect(text(root.querySelector('.brand'))).toContain('Aura Observatory');
      const tabs = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav .tab'));
      expect(tabs.map((tab) => tab.getAttribute('href'))).toEqual(['/health', '/problems', '/quality', '/more']);
      expect(tabs[1].getAttribute('aria-label')).toBe('Problems, 3 failed today');
      expect(text(tabs[1].querySelector('.count'))).toBe('3');
    });

    it('shows a brand-only header when signed out', () => {
      const { fixture, host, root } = render();
      host.signedIn.set(false);
      fixture.detectChanges();
      expect(root.querySelector('nav')).toBeNull();
      expect(root.querySelector('obs-account-menu')).toBeNull();
      expect(root.querySelector('a.brand')).toBeNull();
      expect(text(root.querySelector('.brand'))).toContain('Observatory');
    });

    it('emits refresh, and disables it while refreshing or before the first check', () => {
      const { fixture, host, root } = render();
      const refresh = () => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.getAttribute('aria-label')?.startsWith('Refresh')) as HTMLButtonElement;
      refresh().click();
      expect(host.events).toContain('refresh');
      host.refreshing.set(true);
      fixture.detectChanges();
      expect(refresh().disabled).toBe(true);
      expect(refresh().getAttribute('aria-label')).toBe('Refreshing');
      host.refreshing.set(false);
      host.refreshDisabled.set(true);
      fixture.detectChanges();
      expect(refresh().disabled).toBe(true);
    });

    it('offers Reconnect next to a Disconnected badge, with the short word for phones', () => {
      const { fixture, host, root } = render();
      expect(root.querySelector('.reconnect')).toBeNull();
      host.connection.set(offline);
      fixture.detectChanges();
      expect(text(root.querySelector('.badge-long'))).toBe('Disconnected');
      expect(text(root.querySelector('.badge-short'))).toBe('Offline');
      (root.querySelector('.reconnect') as HTMLButtonElement).click();
      expect(host.events).toContain('reconnect');
    });

    it('reports a tab choice so the shell can move focus', async () => {
      const { fixture, host, root } = render();
      (root.querySelector('nav .tab') as HTMLAnchorElement).click();
      await fixture.whenStable();
      expect(host.events).toContain('tab');
    });

    it('opens the account menu with theme choices and Sign out, and no Open Aura without an address', () => {
      const { fixture, host, root } = render();
      const trigger = root.querySelector('obs-account-menu button') as HTMLButtonElement;
      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      expect(trigger.getAttribute('aria-label')).toBe('Account menu, Owner');
      trigger.click();
      fixture.detectChanges();
      const menu = document.querySelector('[role="menu"]') as HTMLElement;
      expect(text(menu)).toContain('Signed in to the Observatory');
      const radios = Array.from(menu.querySelectorAll('[role="menuitemradio"]')).map(text);
      expect(radios).toEqual(['Automatic', 'Light', 'Dark']);
      expect(text(menu)).not.toContain('Open Aura');
      const signOut = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => text(item) === 'Sign out') as HTMLElement;
      signOut.click();
      expect(host.events).toContain('signOut');
    });
  });

  describe('bottom nav', () => {
    it('renders the four tabs with the count', () => {
      TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
      const fixture = TestBed.createComponent(ObsBottomNavComponent);
      fixture.componentRef.setInput('problemsCount', 140);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelectorAll('a').length).toBe(4);
      expect(text(root.querySelector('.count'))).toBe('99+');
      expect(root.querySelector('nav')?.getAttribute('aria-label')).toBe('Observatory sections');
    });
  });

  describe('sign-in state page', () => {
    function render(state: ObservatoryAuthState) {
      const fixture = TestBed.createComponent(AuthHost);
      fixture.componentInstance.state.set(state);
      fixture.detectChanges();
      return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
    }

    it('links sign-in to the owner login with the return path', () => {
      const { root } = render('initial');
      expect(text(root.querySelector('h1'))).toBe('Sign in to the Observatory');
      const link = root.querySelector('a') as HTMLAnchorElement;
      expect(text(link)).toBe('Sign in as owner');
      expect(link.getAttribute('href')).toContain('return_to=%2Fproblems%3Fx%3D1');
      expect(text(root.querySelector('[role="status"]'))).toBe('Sign in to the Observatory to continue.');
    });

    it('shows a busy card while the session is checked', () => {
      const { root } = render('checking');
      expect(root.querySelector('section')?.getAttribute('aria-busy')).toBe('true');
      expect(text(root.querySelector('h1'))).toBe('Checking your session…');
      expect(root.querySelector('a, button')).toBeNull();
    });

    it('names the account and offers sign-out when the account is not the owner', () => {
      const { host, root } = render('callback_denied');
      expect(text(root)).toContain("You're signed in as sam@example.com.");
      expect(text(root.querySelector('a'))).toBe('Use the owner account');
      (root.querySelector('button') as HTMLButtonElement).click();
      expect(host.events).toEqual(['signOut']);
    });

    it('retries sign-out and shows Signing out… while it runs', () => {
      const { fixture, host, root } = render('logout_unconfirmed');
      (root.querySelector('button') as HTMLButtonElement).click();
      expect(host.events).toEqual(['logout']);
      host.busy.set(true);
      fixture.detectChanges();
      const button = root.querySelector('button') as HTMLButtonElement;
      expect(text(button)).toBe('Signing out…');
      expect(button.disabled).toBe(true);
    });

    it('checks the session again when the sign-in service was down', () => {
      const { host, root } = render('identity_unavailable');
      (root.querySelector('button') as HTMLButtonElement).click();
      expect(host.events).toEqual(['session']);
      expect(text(root.querySelector('a'))).toBe('Sign in as owner');
    });

    it('focuses its heading on request', () => {
      const fixture = TestBed.createComponent(ObsAuthStatePageComponent);
      fixture.componentRef.setInput('state', 'expired');
      fixture.detectChanges();
      document.body.appendChild(fixture.nativeElement);
      fixture.componentInstance.focus();
      expect(document.activeElement?.id).toBe('auth-title');
      fixture.nativeElement.remove();
    });
  });

  describe('not found page', () => {
    it('shows the address, the way home and the moved-pages table', () => {
      TestBed.configureTestingModule({
        providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { url: of([new UrlSegment('observatory', {}), new UrlSegment('timeline', {})]) } }],
      });
      const fixture = TestBed.createComponent(ObsNotFoundPageComponent);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      expect(text(root.querySelector('h1'))).toBe("We can't find that page");
      expect(text(root.querySelector('.path'))).toBe('/observatory/timeline');
      const links = Array.from(root.querySelectorAll<HTMLAnchorElement>('.acts a')).map((link) => [text(link), link.getAttribute('href')]);
      expect(links).toEqual([['Go to Health', '/health'], ['See all runs', '/problems/all'], ['Open More', '/more']]);
      expect(root.querySelectorAll('tbody tr').length).toBe(9);
    });

    it('shortens a very long address', () => {
      expect(requestedPath(['a'.repeat(400)]).length).toBe(160);
      expect(requestedPath([])).toBe('/');
    });
  });
});
