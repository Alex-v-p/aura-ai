import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ObsDataBannerComponent, obsDataBannerCopy } from './obs-data-banner.component';

const NOW = Date.parse('2026-11-26T10:46:00Z');
const AT = '2026-11-26T10:12:00Z';

function text(element: Element | null): string { return (element?.textContent ?? '').replace(/\s+/g, ' ').trim(); }

describe('obsDataBannerCopy (OBS-H-21)', () => {
  it('says how old the numbers are when live updates stopped, and offers Reconnect', () => {
    const copy = obsDataBannerCopy('disconnected', AT, [], NOW);
    expect(copy.title).toMatch(/^Showing the last known numbers, from \d\d:\d\d$/);
    expect(copy.message).toBe('Live updates stopped 34 min ago, so everything below may be out of date.');
    expect(copy.canReconnect).toBe(true);
  });

  it('works without a last good time', () => {
    expect(obsDataBannerCopy('disconnected', null, [], NOW).title).toBe('Showing the last known numbers');
    expect(obsDataBannerCopy('stale', null, [], NOW).canReconnect).toBe(false);
  });

  it('lists the parts that could not be refreshed', () => {
    expect(obsDataBannerCopy('partial', null, ['Runs'], NOW).message).toBe('Runs shows its last known numbers. Everything else is up to date.');
    expect(obsDataBannerCopy('partial', null, ['Runs', 'Parts of Aura', ' '], NOW).message).toBe('Runs, Parts of Aura show their last known numbers. Everything else is up to date.');
    expect(obsDataBannerCopy('partial', null, [], NOW).title).toBe("Some numbers couldn't be refreshed");
  });
});

describe('ObsDataBannerComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function render(kind: 'stale' | 'disconnected' | 'partial' | null) {
    const fixture = TestBed.createComponent(ObsDataBannerComponent);
    fixture.componentRef.setInput('kind', kind);
    fixture.componentRef.setInput('lastGoodAt', AT);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('renders nothing without a kind', () => {
    expect(render(null).root.querySelector('aura-status-message')).toBeNull();
  });

  it('announces politely and emits Reconnect and Try again', () => {
    const { fixture, root } = render('disconnected');
    const events: string[] = [];
    fixture.componentInstance.reconnect.subscribe(() => events.push('reconnect'));
    fixture.componentInstance.retry.subscribe(() => events.push('retry'));
    expect(root.querySelector('[role="status"]')).not.toBeNull();
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons.map(text)).toEqual(['Reconnect live updates', 'Try again']);
    buttons.forEach((button) => button.click());
    expect(events).toEqual(['reconnect', 'retry']);
  });

  it('shows only Try again for stale numbers, and a busy label while retrying', () => {
    const { fixture, root } = render('stale');
    expect(Array.from(root.querySelectorAll('button')).map(text)).toEqual(['Try again']);
    fixture.componentRef.setInput('retrying', true);
    fixture.detectChanges();
    const button = root.querySelector('button') as HTMLButtonElement;
    expect(text(button)).toBe('Trying again…');
    expect(button.disabled).toBe(true);
  });
});
