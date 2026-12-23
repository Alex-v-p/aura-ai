/** Retention actions: request and state shapes. */
import type { CreateRetentionActionRequest, RetentionAction } from '@aura/observatory-api-client';

export type RetentionRequest = CreateRetentionActionRequest & { confirmation: 'delete-before' | 'purge-all' };
export type RetentionState = { action: RetentionAction | null; running: boolean; error: string | null };
