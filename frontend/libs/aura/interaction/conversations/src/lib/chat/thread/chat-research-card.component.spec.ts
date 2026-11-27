import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import type { ResearchActivity } from '@aura/aura-api-client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversationResearchActivityApi } from '../../conversation-research-activity-api';
import { ChatResearchCardComponent } from './chat-research-card.component';

beforeAll(() => { try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already set up */ } });

const activity = (admissionState: 'admitted' | 'rejected' = 'admitted'): ResearchActivity => ({ taskRef: { taskId: 'task-1' }, mode: 'standard', admissionState } as unknown as ResearchActivity);

async function render(getTask: () => Promise<unknown>, value = activity()) {
  TestBed.configureTestingModule({ imports: [ChatResearchCardComponent], providers: [provideRouter([]), { provide: ConversationResearchActivityApi, useValue: { getTask: vi.fn(getTask) } }] });
  const fixture = TestBed.createComponent(ChatResearchCardComponent);
  fixture.componentRef.setInput('activity', value);
  fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ChatResearchCardComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows a finished research with Open report and Open research', async () => {
    const el = await render(async () => ({ id: 'task-1', sourceKind: 'research', sourceId: 'res-9', status: 'completed', sourceStatus: 'completed', stage: null, progress: null, displayLabel: 'Best e-bikes', artifactRefs: [{ artifactId: 'art-2' }] }));
    expect(el.textContent).toContain('Research: Best e-bikes');
    expect(el.textContent).toContain('Finished');
    const links = Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toContain('/artifacts/art-2');
    expect(links).toContain('/research/res-9');
    expect(el.textContent).not.toContain('task-1');
  });

  it('says it cannot start when admission was rejected', async () => {
    const getTask = vi.fn();
    const el = await render(getTask as never, activity('rejected'));
    expect(el.textContent).toContain("Can't start");
    expect(el.textContent).toContain('Change what the assistant can use');
  });

  it('keeps a calm message when the status cannot load', async () => {
    const el = await render(async () => { throw new Error('down'); });
    expect(el.textContent).toContain('Status unavailable');
    expect(el.querySelector('a[href="/tasks/task-1"]')).not.toBeNull();
  });
});
