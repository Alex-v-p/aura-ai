import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { evalSetupTestProviders, fakeEvaluationStore, settle } from './eval-setup-testing';
import type { ScopeStatus } from './eval-setup-wording';

@Component({
  standalone: true,
  imports: [ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-eval-back-link />
    <obs-eval-scope-state [status]="status()" errorTitle="Couldn't load judges" (retry)="retries = retries + 1">
      <p class="content">List</p>
    </obs-eval-scope-state>
    <obs-eval-confirm [open]="open()" title="Delete this check job?" what="Using tools job" affects="Only this job"
      consequence="Its results are deleted for good." confirmLabel="Delete job" [busy]="busy()" [error]="error()"
      (confirmed)="confirms = confirms + 1" (closed)="open.set(false)" />
  `,
})
class HostComponent {
  readonly store = connectEvaluationWorkspace();
  readonly status = signal<ScopeStatus>({ view: 'loading', stale: false, partial: false });
  readonly open = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  retries = 0;
  confirms = 0;
}

describe('eval-setup shared pieces', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  function render() {
    const store = fakeEvaluationStore();
    TestBed.configureTestingModule({ providers: evalSetupTestProviders(store) });
    const fixture = TestBed.createComponent(HostComponent);
    return { fixture, store, el: fixture.nativeElement as HTMLElement };
  }

  it('loads the shared store on entry and again on the header Refresh', async () => {
    const { fixture, store } = render();
    await settle(fixture);
    expect(store.calls.filter((call) => call.method === 'load')).toHaveLength(1);
    TestBed.inject(ObsRefreshService).request();
    await settle(fixture);
    expect(store.calls.filter((call) => call.method === 'load')).toHaveLength(2);
    expect(TestBed.inject(ObsRefreshService).busy()).toBe(false);
  });

  it('renders the back link, loading, error with retry, and the projected list', async () => {
    const { fixture, el } = render();
    await settle(fixture);
    expect(el.querySelector('a')?.textContent).toContain('Back to Experiments and baselines');
    expect(el.querySelector('aura-loading-state')).not.toBeNull();
    fixture.componentInstance.status.set({ view: 'error', stale: false, partial: false });
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't load judges");
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again')) as HTMLButtonElement).click();
    expect(fixture.componentInstance.retries).toBe(1);
    fixture.componentInstance.status.set({ view: 'ready', stale: true, partial: false });
    await settle(fixture);
    expect(el.querySelector('.content')?.textContent).toContain('List');
    expect(el.textContent).toContain('This may be out of date');
  });

  it('confirm dialog shows What/Affects/What happens, Working… and Try again on error', async () => {
    const { fixture, el } = render();
    fixture.componentInstance.open.set(true);
    await settle(fixture);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.textContent).toContain('What');
    expect(dialog.textContent).toContain('Only this job');
    const buttons = () => Array.from(dialog.querySelectorAll('[dialogActions] button')) as HTMLButtonElement[];
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(['Keep it', 'Delete job']);
    buttons()[1].click();
    expect(fixture.componentInstance.confirms).toBe(1);
    fixture.componentInstance.busy.set(true);
    await settle(fixture);
    expect(buttons()[1].textContent).toContain('Working…');
    buttons()[1].click();
    expect(fixture.componentInstance.confirms).toBe(1);
    fixture.componentInstance.busy.set(false);
    fixture.componentInstance.error.set("The check service didn't answer. Nothing was deleted.");
    await settle(fixture);
    expect(buttons()[1].textContent).toContain('Try again');
    expect(dialog.textContent).toContain('Nothing was deleted.');
    buttons()[0].click();
    await settle(fixture);
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
