import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AgentStore } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryCandidateDetail } from '@aura/aura-api-client';
import { MemoryCandidatesPageComponent } from './memory-candidates-page.component';
import { MEMORY_API } from './memory-models';
import { fakeAgentStore, fakeCandidate, fakeReviewApi, settle, type FakeReviewApi } from './memory-review-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const queue = () => [
  fakeCandidate('a', 'Sam is allergic to peanuts', { sensitivity: 'health', version: 2 }),
  fakeCandidate('b', 'Prefers vegetarian restaurants', { action: 'supersede', relatedMemoryId: 'memory-veg' }),
  fakeCandidate('c', 'Dentist check-ups every 6 months'),
];

async function setup(url: string, candidates: MemoryCandidateDetail[] = queue(), prepare?: (api: FakeReviewApi) => void) {
  const api = fakeReviewApi(candidates);
  prepare?.(api);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'memory/candidates', component: MemoryCandidatesPageComponent }, { path: '**', children: [] }]),
      { provide: MEMORY_API, useValue: api },
      { provide: AgentStore, useValue: fakeAgentStore() },
    ],
  });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const harness = await RouterTestingHarness.create(url);
  await settle();
  harness.detectChanges();
  const root = harness.routeNativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  const refresh = async () => { await settle(); harness.detectChanges(); await settle(); harness.detectChanges(); };
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const checkbox = (text: string) => root.querySelector<HTMLInputElement>(`input[aria-label="Select: ${text}"]`);
  return { api, root, router, show, refresh, button, checkbox, harness };
}

describe('MemoryCandidatesPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the hub header, the Memory chips and one row per suggestion', async () => {
    const { root } = await setup('/memory/candidates');
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    expect(root.querySelector('aura-memory-saved-subnav a[aria-current="page"]')?.textContent).toContain('To review');
    expect(root.querySelector('aura-memory-saved-subnav')?.textContent).toContain('3');
    expect(root.querySelectorAll('aura-memory-review-list li')).toHaveLength(3);
    expect(root.textContent).toContain('From a chat');
    expect(root.textContent).toContain('Health');
    expect(root.textContent).toContain('Updates a memory');
    expect(root.textContent).toContain('Select a suggestion');
  });

  it('shows the empty state when nothing waits', async () => {
    const { root } = await setup('/memory/candidates', []);
    expect(root.textContent).toContain('Nothing to review');
    expect(root.querySelector('a[href="/memory"]')).not.toBeNull();
  });

  it('shows the queue error with Try again that reloads', async () => {
    const { root, api, button, refresh } = await setup('/memory/candidates', queue(), (fake) => { fake.listFailure = 503; });
    expect(root.textContent).toContain('Your review queue is unavailable');
    expect(root.textContent).not.toContain('0 pending');
    api.listFailure = null;
    button('Try again')?.click();
    await refresh();
    expect(root.querySelectorAll('aura-memory-review-list li')).toHaveLength(3);
  });

  it('shows "Your session ended" after a 401', async () => {
    const { root } = await setup('/memory/candidates', queue(), (fake) => { fake.listFailure = 401; });
    expect(root.textContent).toContain('Your session ended');
    expect(root.querySelector('a[href^="/api/v1/auth/login?return_to="]')?.textContent).toContain('Sign in again');
  });

  it('opens ?selected=, keeps it and moves to the next suggestion with a toast', async () => {
    const { root, api, router, show, button, refresh } = await setup('/memory/candidates?selected=a');
    expect(root.querySelector('aura-memory-review-detail h2')?.textContent).toContain('Sam is allergic to peanuts');
    expect(root.textContent).toContain('Suggestion 1 of 3');
    button('Keep')?.click();
    await refresh();
    expect(api.calls[0]).toMatchObject({ op: 'approve', id: 'a', version: 2 });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Saved to memory.', actionLabel: 'View' }));
    expect(router.url).toContain('selected=b');
    expect(root.querySelector('aura-memory-review-detail h2')?.textContent).toContain('Prefers vegetarian restaurants');
    expect(root.textContent).toContain('It replaces');
  });

  it("sends the chip label as the Don't keep reason", async () => {
    const { root, api, show, button, refresh } = await setup('/memory/candidates?selected=c');
    button("Don't keep")?.click();
    await refresh();
    expect(root.textContent).toContain("Don't keep this?");
    Array.from(root.querySelectorAll('aura-segmented label')).find((option) => option.textContent?.includes('Out of date'))?.querySelector('input')?.click();
    await refresh();
    root.querySelector<HTMLFormElement>('aura-memory-review-reject-form form')?.dispatchEvent(new Event('submit'));
    await refresh();
    expect(api.calls[0]).toMatchObject({ op: 'reject', id: 'c', reason: 'Out of date' });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Not kept.' }));
  });

  it('shows an incomplete suggestion from the old candidateId link with only Don\'t keep and Skip', async () => {
    const incomplete = fakeCandidate('x', null, { decisionReason: 'incomplete_provider_output', version: 4 });
    const { root, api, router, button, refresh } = await setup('/memory/candidates?candidateId=x', [...queue(), incomplete]);
    expect(root.textContent).toContain('This suggestion is incomplete');
    expect(button('Keep')).toBeUndefined();
    expect(button('Edit and keep')).toBeUndefined();
    button("Don't keep")?.click();
    await refresh();
    expect(api.calls[0]).toMatchObject({ op: 'reject', id: 'x', version: 4 });
    expect(router.url).toContain('selected=a');
  });

  it('keeps several at once, then refreshes the list with a count toast', async () => {
    const { root, api, show, checkbox, refresh } = await setup('/memory/candidates');
    checkbox('Sam is allergic to peanuts')?.click();
    checkbox('Dentist check-ups every 6 months')?.click();
    await refresh();
    expect(root.querySelector('aura-memory-review-bulk-bar [role="group"]')?.textContent).toContain('2 selected');
    Array.from(root.querySelectorAll<HTMLButtonElement>('aura-memory-review-bulk-bar [role="group"] button')).find((item) => item.textContent?.includes('Keep selected'))?.click();
    await refresh();
    expect(api.calls.map((call) => `${call.op}:${call.id}`)).toEqual(['approve:a', 'approve:c']);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Kept 2 memories.' }));
    expect(root.querySelectorAll('aura-memory-review-list li')).toHaveLength(1);
    expect(root.querySelector('aura-memory-review-bulk-bar [role="group"]')).toBeNull();
  });

  it('reports a partial failure and retries only the failed ones', async () => {
    const { root, api, button, refresh } = await setup('/memory/candidates', queue(), (fake) => { fake.failures.set('b', 409); });
    button('Select all shown')?.click();
    await refresh();
    Array.from(root.querySelectorAll<HTMLButtonElement>('aura-memory-review-bulk-bar [role="group"] button')).find((item) => item.textContent?.includes('Keep selected'))?.click();
    await refresh();
    expect(root.textContent).toContain('2 of 3 kept');
    expect(root.textContent).toContain('It changed somewhere else');
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Select: Prefers vegetarian restaurants"]')?.checked).toBe(true);
    api.failures.clear();
    button('Try again')?.click();
    await refresh();
    expect(api.calls.map((call) => call.id)).toEqual(['a', 'b', 'c', 'b']);
    expect(root.textContent).toContain('Nothing to review');
  });

  it('retries a failed item from a Load more page with its fresh version, keeping loaded pages', async () => {
    const { root, api, button, refresh } = await setup('/memory/candidates', queue(), (fake) => { fake.secondPage.add('c'); fake.failures.set('c', 409); });
    expect(root.querySelectorAll('aura-memory-review-list li')).toHaveLength(2);
    button('Load more')?.click();
    await refresh();
    expect(root.querySelectorAll('aura-memory-review-list li')).toHaveLength(3);
    button('Select all shown')?.click();
    await refresh();
    Array.from(root.querySelectorAll<HTMLButtonElement>('aura-memory-review-bulk-bar [role="group"] button')).find((item) => item.textContent?.includes('Keep selected'))?.click();
    await refresh();
    expect(root.textContent).toContain('2 of 3 kept');
    // The failed item stays listed even though it came from page 2; nothing reloaded page 1 only.
    expect(Array.from(root.querySelectorAll('aura-memory-review-list .title')).map((link) => link.textContent?.trim())).toEqual(['Dentist check-ups every 6 months']);
    api.failures.clear();
    api.candidates = api.candidates.map((item) => item.id === 'c' ? { ...item, version: 7 } : item);
    button('Try again')?.click();
    await refresh();
    expect(api.calls.at(-1)).toMatchObject({ op: 'approve', id: 'c', version: 7 });
    expect(root.textContent).toContain('Nothing to review');
  });

  it("asks before not keeping several and sends 'Not worth keeping'", async () => {
    const { root, api, button, refresh } = await setup('/memory/candidates');
    button('Select all shown')?.click();
    await refresh();
    Array.from(root.querySelectorAll<HTMLButtonElement>('aura-memory-review-bulk-bar [role="group"] button')).find((item) => item.textContent?.includes("Don't keep selected"))?.click();
    await refresh();
    expect(root.textContent).toContain("Don't keep 3 suggestions?");
    expect(api.calls).toHaveLength(0);
    button("Don't keep 3")?.click();
    await refresh();
    expect(api.calls.map((call) => call.reason)).toEqual(['Not worth keeping', 'Not worth keeping', 'Not worth keeping']);
  });
});
