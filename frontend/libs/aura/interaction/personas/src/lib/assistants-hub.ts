import type { AuraTab } from '@aura/shared/ui';

/** Hub tab strip shared by All assistants, Personalities and Memory (contracts.md, "Hub tab strips"). */
export const ASSISTANTS_HUB_TITLE = 'Assistants';
export const ASSISTANTS_HUB_DESCRIPTION = 'Helpers with their own job, way of talking and memory.';
export const ASSISTANTS_HUB_TABS: ReadonlyArray<AuraTab> = [
  { id: 'agents', label: 'All assistants', route: '/agents' },
  { id: 'personas', label: 'Personalities', route: '/personas' },
  { id: 'memory', label: 'Memory', route: '/memory' },
];
export type AssistantsHubTab = 'agents' | 'personas' | 'memory';
