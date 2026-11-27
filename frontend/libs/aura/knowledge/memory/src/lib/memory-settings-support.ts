import type { MemoryCompatibleModel, MemoryModelCapability, MemoryModelInventory, MemoryReindexStatus } from '@aura/aura-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import { isSelectableMemoryModel, recommendedMemoryModelId } from './memory-models';

/** The models the design recommends; `recommendedMemoryModelId` prefers these ids. */
export const MEMORY_PREFERRED_MODELS: Readonly<Record<MemoryModelCapability, string>> = { structured_output: 'qwen3:8b', embedding: 'qwen3-embedding:4b' };
export const MEMORY_INSTALL_COMMANDS: ReadonlyArray<string> = [`ollama pull ${MEMORY_PREFERRED_MODELS.structured_output}`, `ollama pull ${MEMORY_PREFERRED_MODELS.embedding}`];

export interface MemoryModelChoice {
  readonly id: string;
  readonly label: string;
}

export function selectableModels(inventory: MemoryModelInventory | null, capability: MemoryModelCapability): ReadonlyArray<MemoryCompatibleModel> {
  return inventory?.models.filter((model) => isSelectableMemoryModel(model) && model.capabilities.includes(capability)) ?? [];
}

/** True only for the design's preferred model, not for the first compatible fallback. */
export function isRecommendedModel(model: Pick<MemoryCompatibleModel, 'id' | 'displayName'>, capability: MemoryModelCapability): boolean {
  const preferred = MEMORY_PREFERRED_MODELS[capability];
  return model.id === preferred || model.displayName === preferred;
}

export function modelChoices(inventory: MemoryModelInventory | null, capability: MemoryModelCapability, technical: boolean): ReadonlyArray<MemoryModelChoice> {
  return selectableModels(inventory, capability).map((model) => {
    const parts = [model.displayName];
    if (isRecommendedModel(model, capability)) parts.push('Recommended');
    if (technical && model.modelRevision) parts.push(model.modelRevision);
    if (technical && model.dimension) parts.push(`${model.dimension.toLocaleString('en')} dimensions`);
    return { id: model.id, label: parts.join(' · ') };
  });
}

export function defaultModelId(inventory: MemoryModelInventory | null, capability: MemoryModelCapability): string {
  return recommendedMemoryModelId(capability, inventory?.models ?? []) ?? '';
}

export function modelName(inventory: MemoryModelInventory | null, id: string): string {
  return inventory?.models.find((model) => model.id === id)?.displayName ?? id;
}

/** Both kinds of model are needed before memory can be turned on. */
export function hasModelsForSetup(inventory: MemoryModelInventory | null): boolean {
  return selectableModels(inventory, 'structured_output').length > 0 && selectableModels(inventory, 'embedding').length > 0;
}

export interface InstalledModelRow {
  readonly id: string;
  readonly name: string;
  readonly use: string;
  readonly ready: boolean;
  readonly status: string;
  readonly reason: string | null;
}

export function installedModelRows(inventory: MemoryModelInventory | null): ReadonlyArray<InstalledModelRow> {
  return (inventory?.models ?? []).map((model) => {
    const ready = isSelectableMemoryModel(model);
    const uses = [
      model.capabilities.includes('structured_output') ? 'Understanding chats' : null,
      model.capabilities.includes('embedding') ? `Search${model.dimension ? ` · ${model.dimension.toLocaleString('en')} dimensions` : ''}` : null,
    ].filter((use): use is string => !!use);
    return {
      id: model.id,
      name: model.displayName,
      use: ready ? uses.join(' · ') : "Can't be used for memory",
      ready,
      status: ready ? 'Ready' : model.available ? 'Not compatible' : 'Not available',
      reason: model.disabledReason,
    };
  });
}

export interface MemorySearchView {
  readonly state: 'idle' | 'updating' | 'stopped' | 'done';
  readonly pill: string;
  readonly tone: AuraPillTone;
  /** Only when the API reports a total; never invented. */
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly canResume: boolean;
  /** Search keeps using the previous index while a replacement is built. */
  readonly oldSearchWorks: boolean;
}

export function memorySearchView(status: MemoryReindexStatus): MemorySearchView {
  const total = status.totalRevisionCount;
  const progress = total > 0 ? { done: Math.min(status.processedRevisionCount, total), total } : null;
  const oldSearchWorks = status.activeGeneration !== null;
  switch (status.phase) {
    case 'queued':
    case 'running':
      return { state: 'updating', pill: status.phase === 'queued' ? 'Starting' : 'Updating', tone: 'info', progress, canResume: false, oldSearchWorks };
    case 'failed':
      return { state: 'stopped', pill: 'Stopped', tone: 'danger', progress, canResume: status.retryable && status.replacementGeneration !== null, oldSearchWorks };
    case 'completed':
      return { state: 'done', pill: 'Done', tone: 'success', progress, canResume: false, oldSearchWorks };
    default:
      return { state: 'idle', pill: 'Up to date', tone: 'success', progress: null, canResume: false, oldSearchWorks };
  }
}

export function progressPercent(progress: { readonly done: number; readonly total: number } | null): number {
  return progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
}

/** Load failures come back joined in one notice; name the part that is missing in plain words. */
export function partialLoadMessage(notice: string): string {
  const parts: string[] = [];
  if (notice.includes('Model inventory')) parts.push("The model list isn't available right now.");
  if (notice.includes('Model configuration')) parts.push("Your current models couldn't be read.");
  if (notice.includes('Reindex status')) parts.push("Memory search status isn't available right now.");
  return parts.length > 0 ? `${parts.join(' ')} Everything else is up to date.` : notice;
}
