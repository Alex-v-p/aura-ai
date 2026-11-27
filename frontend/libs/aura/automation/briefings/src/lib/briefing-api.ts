import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type AuraOperationDescriptor,
  type AuraOperationId,
  type AuraOperationInput,
  type AuraOperationResponse,
  type AuraTransport,
  type CreateBriefingScheduleRequest,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, CsrfSession, readProblemBody } from '@aura/aura-http';
import {
  type BriefingCapabilities,
  type BriefingDeletionReceipt,
  type BriefingOccurrence,
  type BriefingResult,
  type BriefingSchedule,
  type BriefingApi as BriefingApiContract,
} from './briefing-models';

type EmptyInput = {
  readonly path: Record<string, never>;
  readonly query: Record<string, never>;
  readonly headers: Record<string, never>;
  readonly body: never;
};
const emptyInput = (): EmptyInput => ({
  path: {},
  query: {},
  headers: {},
  body: undefined as never,
});
const requestId = (): string => {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function')
    throw new BriefingApiError(
      0,
      'Secure mutation identity is unavailable. Retry when secure randomness is available.',
    );
  return crypto.randomUUID();
};

@Injectable({ providedIn: 'root' })
export class AuraBriefingApi implements BriefingApiContract {
  private readonly client = new AuraApiClient(new BriefingTransport());
  private readonly session = new CsrfSession(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new BriefingApiError(401, 'Your session changed. Sign in again.'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async capabilities(): Promise<BriefingCapabilities> {
    return this.client.execute('getBriefingCapabilities', emptyInput());
  }

  async list(status?: 'active' | 'paused' | 'deleted') {
    return this.client.execute('listBriefingSchedules', {
      ...emptyInput(),
      query: { limit: 50, ...(status ? { status } : {}) },
    });
  }

  async get(id: string): Promise<BriefingSchedule> {
    return this.client.execute('getBriefingSchedule', {
      ...emptyInput(),
      path: { schedule_id: id },
    });
  }

  async create(
    request: CreateBriefingScheduleRequest,
    idempotencyKey?: string,
  ): Promise<BriefingSchedule> {
    await this.session.ensure();
    return this.client.execute('createBriefingSchedule', {
      ...emptyInput(),
      headers: this.mutationHeaders(idempotencyKey),
      body: request,
    });
  }

  async pause(
    id: string,
    expectedVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingSchedule> {
    return this.transition('pauseBriefingSchedule', id, expectedVersion, idempotencyKey);
  }

  async resume(
    id: string,
    expectedVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingSchedule> {
    return this.transition('resumeBriefingSchedule', id, expectedVersion, idempotencyKey);
  }

  /** Queues a one-off occurrence now (202, status `scheduled`); works for active and paused schedules. */
  async requestNow(
    scheduleId: string,
    command: { readonly expectedVersion: number },
    idempotencyKey?: string,
  ): Promise<BriefingOccurrence> {
    await this.session.ensure();
    return this.client.execute('requestBriefingNow', {
      ...emptyInput(),
      path: { schedule_id: scheduleId },
      headers: this.mutationHeaders(idempotencyKey),
      body: { expectedVersion: command.expectedVersion },
    });
  }

  async deleteSchedule(
    id: string,
    expectedVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingDeletionReceipt> {
    await this.session.ensure();
    return this.client.execute('deleteBriefingSchedule', {
      ...emptyInput(),
      path: { schedule_id: id },
      headers: this.mutationHeaders(idempotencyKey),
      body: { scope: 'schedule', expectedVersion },
    });
  }

  /** One page of a schedule's history, newest first. `cursor` continues from a previous page's `nextCursor`. */
  async occurrences(id: string, options: { readonly cursor?: string; readonly limit?: number } = {}) {
    return this.client.execute('listBriefingOccurrences', {
      ...emptyInput(),
      path: { schedule_id: id },
      query: { limit: options.limit ?? 100, ...(options.cursor ? { cursor: options.cursor } : {}) },
    });
  }

  async occurrence(scheduleId: string, occurrenceId: string): Promise<BriefingOccurrence> {
    return this.client.execute('getBriefingOccurrence', {
      ...emptyInput(),
      path: { schedule_id: scheduleId, occurrence_id: occurrenceId },
    });
  }

  async deleteHistory(
    scheduleId: string,
    expectedScheduleVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingDeletionReceipt> {
    await this.session.ensure();
    return this.client.execute('deleteBriefingOccurrenceHistory', {
      ...emptyInput(),
      path: { schedule_id: scheduleId },
      headers: this.mutationHeaders(idempotencyKey),
      body: { scope: 'occurrence_history', expectedScheduleVersion },
    });
  }

  async result(id: string): Promise<BriefingResult> {
    return this.client.execute('getBriefingResult', { ...emptyInput(), path: { result_id: id } });
  }

  async deleteResult(
    id: string,
    expectedVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingDeletionReceipt> {
    await this.session.ensure();
    return this.client.execute('deleteBriefingResult', {
      ...emptyInput(),
      path: { result_id: id },
      headers: this.mutationHeaders(idempotencyKey),
      body: { scope: 'result_content', expectedVersion },
    });
  }

  private async transition(
    operation: 'pauseBriefingSchedule' | 'resumeBriefingSchedule',
    id: string,
    expectedVersion: number,
    idempotencyKey?: string,
  ): Promise<BriefingSchedule> {
    await this.session.ensure();
    return this.client.execute(operation, {
      ...emptyInput(),
      path: { schedule_id: id },
      headers: this.mutationHeaders(idempotencyKey),
      body: { expectedVersion },
    });
  }

  private mutationHeaders(key?: string): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': key ?? requestId() };
  }
}

export class BriefingApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'BriefingApiError';
  }
}

/** Shared transport plus the briefing-specific offline and problem-body messages. */
class BriefingTransport implements AuraTransport {
  private readonly http = new AuraHttpTransport({ cache: 'no-store', toError: briefingError });

  async execute<K extends AuraOperationId>(
    descriptor: AuraOperationDescriptor,
    input: AuraOperationInput<K>,
  ): Promise<AuraOperationResponse<K>> {
    let response: Response;
    try {
      response = await this.http.request(descriptor, input);
    } catch (error: unknown) {
      if (error instanceof BriefingApiError) throw error;
      throw new BriefingApiError(0, 'Briefings are unavailable while you are offline.');
    }
    return response.status === 204
      ? (undefined as AuraOperationResponse<K>)
      : ((await response.json()) as AuraOperationResponse<K>);
  }
}

async function briefingError(response: Response): Promise<BriefingApiError> {
  const body = await readProblemBody(response);
  const message =
    typeof body?.message === 'string'
      ? body.message
      : typeof body?.detail === 'string'
        ? body.detail
        : 'Aura could not complete that briefing action.';
  return new BriefingApiError(response.status, message);
}
