import { Injectable } from '@angular/core';
import { AURA_API_OPERATIONS, type DurableTaskDetail } from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport } from '@aura/aura-http';

@Injectable({ providedIn: 'root' })
export class ConversationResearchActivityApi {
  private readonly transport = new AuraHttpTransport({
    cache: 'no-store',
    omitQueryValues: 'undefined',
    toError: (response) =>
      new ApiError(response.status, `Task snapshot unavailable (${response.status}).`),
  });

  getTask(taskId: string): Promise<DurableTaskDetail> {
    return this.transport.json<DurableTaskDetail>(AURA_API_OPERATIONS.getDurableTask, {
      path: { task_id: taskId },
    });
  }
}
