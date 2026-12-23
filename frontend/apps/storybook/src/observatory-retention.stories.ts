import { signal } from '@angular/core';
import { applicationConfig, componentWrapperDecorator } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { EvaluationWorkspaceStore, ObsStoragePageComponent, ObservatoryStore, type RetentionState } from '@aura/observatory';
import type { EvaluationDeletionAction } from '@aura/observatory-api-client';

/**
 * More › Storage and cleanup (was: Retention). The page reads the record count and cleanup state
 * from ObservatoryStore and the quality check data cleanup from EvaluationWorkspaceStore; both are
 * stand-ins with real signals here. Fictional fixtures only.
 */

const observedAt = '2026-11-26T09:00:00.000Z';

function observatoryStore(retention: RetentionState, observationCount: number | null = 48_210): ObservatoryStore {
  const state = signal<RetentionState>(retention);
  return {
    snapshot: signal({ overview: observationCount === null ? null : { observationCount }, state: 'ready' }),
    retention: state,
    load: async () => undefined,
    createRetention: async () => { state.set({ action: null, running: true, error: null }); },
  } as unknown as ObservatoryStore;
}

function evaluationStore(deletion: EvaluationDeletionAction | null = null): EvaluationWorkspaceStore {
  return {
    busyAction: signal<string | null>(null),
    data: signal({ deletion }),
    delete: async () => undefined,
    clear: () => undefined,
  } as unknown as EvaluationWorkspaceStore;
}

const withStores = (retention: RetentionState, deletion: EvaluationDeletionAction | null = null) =>
  applicationConfig({
    providers: [
      { provide: ObservatoryStore, useValue: observatoryStore(retention) },
      { provide: EvaluationWorkspaceStore, useValue: evaluationStore(deletion) },
    ],
  });

const idle: RetentionState = { action: null, running: false, error: null };
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const meta: Meta<ObsStoragePageComponent> = {
  title: 'Observatory/Storage and cleanup states',
  component: ObsStoragePageComponent,
  parameters: { a11y: { test: 'error' } },
  decorators: [componentWrapperDecorator((story) => `<div style="display:block;max-width:960px;padding:24px;background:var(--canvas)">${story}</div>`)],
};
export default meta;
type Story = StoryObj<ObsStoragePageComponent>;

export const RetentionProgress: Story = {
  name: 'Cleanup in progress',
  decorators: [withStores({ action: null, running: true, error: null })],
};

export const RetentionFailure: Story = {
  name: 'Cleanup failed with recovery guidance',
  decorators: [withStores({ action: null, running: false, error: 'storage_failure' })],
  play: async ({ canvasElement }) => {
    await settle();
    if (!canvasElement.textContent?.includes('Nothing was deleted')) throw new Error('Expected the plain failure title "Nothing was deleted".');
  },
};

export const PurgeConfirmation: Story = {
  name: 'Delete everything confirmation open',
  decorators: [withStores(idle)],
  play: async ({ canvasElement }) => {
    await settle();
    const open = Array.from(canvasElement.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === 'Delete all records…');
    if (!open) throw new Error('Expected the "Delete all records…" button.');
    open.click();
    await settle();
    if (!canvasElement.querySelector('dialog[open]')) throw new Error('Expected the delete everything confirmation dialog.');
  },
};

export const QualityCleanupRunning: Story = {
  name: 'Quality check data cleanup in progress',
  decorators: [withStores(idle, {
    actionId: '0d1e0000-0000-4000-8000-000000000001', scope: 'purge_all', resourceId: null, resourceVersion: null, cutoff: null,
    status: 'running', deletedArtifactCount: 0, deletedMetadataCount: 0, failureCode: null,
    createdAt: observedAt, startedAt: observedAt, finishedAt: null,
  } as EvaluationDeletionAction)],
};
