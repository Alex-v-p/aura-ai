import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type CreateReminderRequest,
  type Reminder,
  type ReminderPage,
  type ReminderTransitionRequest,
  type ReminderUpdateRequest,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, problemMessage, readProblemBody } from '@aura/aura-http';
import type {
  RecurrenceInput,
  ReminderSeries,
  ReminderSeriesCommandInput,
  ReminderSeriesPage,
  ReminderOccurrencePage,
  ReminderSeriesUpdateInput,
  ReminderUpdateInput,
  ReminderView,
  RemindersApi,
} from './reminder-models';
import { ReminderSessionHydrator } from './reminder-session-hydration';

function emptyInput(): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} {
  return { path: {}, query: {}, headers: {}, body: undefined as never };
}

function idempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `aura-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export class ReminderApiError extends ApiError {
  declare readonly status: number;

  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'ReminderApiError';
  }
}

async function reminderError(response: Response): Promise<ReminderApiError> {
  const detail = problemMessage(await readProblemBody(response));
  return new ReminderApiError(
    response.status,
    detail ||
      (response.status === 409
        ? 'This reminder changed elsewhere. Refresh and try again.'
        : 'We could not complete that reminder request.'),
  );
}

@Injectable({ providedIn: 'root' })
export class AuraRemindersApi implements RemindersApi {
  private readonly client = new AuraApiClient(new AuraHttpTransport({ toError: reminderError }));
  private readonly session = new ReminderSessionHydrator(
    () => this.client.execute('getSession', emptyInput()).then((value) => value.csrfToken),
    () => new ReminderApiError(401, 'Session changed.'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async list(view: ReminderView = 'upcoming', cursor?: string): Promise<ReminderPage> {
    await this.ensureSession();
    return this.client.execute('listReminders', {
      ...emptyInput(),
      query: { view, limit: 50, ...(cursor ? { cursor } : {}) },
    });
  }

  async get(id: string): Promise<Reminder> {
    await this.ensureSession();
    return this.client.execute('getReminder', { ...emptyInput(), path: { reminder_id: id } });
  }

  async create(content: string, dueAt: string, requestId = idempotencyKey()): Promise<Reminder> {
    await this.ensureSession();
    const body: CreateReminderRequest = { content, dueAt };
    return this.client.execute('createReminder', {
      ...emptyInput(),
      headers: this.mutationHeaders(requestId),
      body,
    });
  }

  async complete(id: string, expectedVersion: number): Promise<Reminder> {
    await this.ensureSession();
    const body: ReminderTransitionRequest = { expectedVersion };
    return this.client.execute('completeReminder', {
      ...emptyInput(),
      path: { reminder_id: id },
      headers: this.mutationHeaders(),
      body,
    });
  }

  async cancel(id: string, expectedVersion: number): Promise<Reminder> {
    await this.ensureSession();
    const body: ReminderTransitionRequest = { expectedVersion };
    return this.client.execute('cancelReminder', {
      ...emptyInput(),
      path: { reminder_id: id },
      headers: this.mutationHeaders(),
      body,
    });
  }

  async update(
    id: string,
    input: ReminderUpdateInput,
    requestId = idempotencyKey(),
  ): Promise<Reminder> {
    await this.ensureSession();
    const body: ReminderUpdateRequest = {
      expectedVersion: input.expectedVersion,
      ...(input.content === undefined ? {} : { content: input.content }),
      ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
    };
    return this.client.execute('updateReminder', {
      ...emptyInput(),
      path: { reminder_id: id },
      headers: this.mutationHeaders(requestId),
      body,
    });
  }

  /**
   * Snooze without a loaded store (Today card): GET the reminder for its version, then update
   * `dueAt` with a fresh idempotency key. A change in between surfaces as a 409 ReminderApiError.
   */
  async snooze(reminderId: string, until: string): Promise<Reminder> {
    const current = await this.get(reminderId);
    return this.update(reminderId, { expectedVersion: current.version, dueAt: until }, idempotencyKey());
  }

  async listSeries(cursor?: string): Promise<ReminderSeriesPage> {
    await this.ensureSession();
    return this.client.execute('listReminderSeries', {
      ...emptyInput(),
      query: { limit: 50, ...(cursor ? { cursor } : {}) },
    });
  }

  async createSeries(
    content: string,
    recurrence: RecurrenceInput,
    requestId = idempotencyKey(),
  ): Promise<ReminderSeries> {
    await this.ensureSession();
    return this.client.execute('createReminderSeries', {
      ...emptyInput(),
      headers: this.mutationHeaders(requestId),
      body: { content, recurrence },
    });
  }

  async getSeries(id: string): Promise<ReminderSeries> {
    await this.ensureSession();
    return this.client.execute('getReminderSeries', { ...emptyInput(), path: { series_id: id } });
  }

  async listOccurrences(id: string, cursor?: string): Promise<ReminderOccurrencePage> {
    await this.ensureSession();
    return this.client.execute('listReminderSeriesOccurrences', {
      ...emptyInput(),
      path: { series_id: id },
      query: { limit: 50, ...(cursor ? { cursor } : {}) },
    });
  }

  async updateSeries(id: string, input: ReminderSeriesUpdateInput): Promise<ReminderSeries> {
    await this.ensureSession();
    const { expectedVersion, idempotencyKey, content, recurrence } = input;
    return this.client.execute('updateReminderSeries', {
      ...emptyInput(),
      path: { series_id: id },
      headers: this.mutationHeaders(idempotencyKey),
      body: {
        expectedVersion,
        ...(content === undefined ? {} : { content }),
        ...(recurrence === undefined ? {} : { recurrence }),
      },
    });
  }

  async pauseSeries(id: string, input: ReminderSeriesCommandInput): Promise<ReminderSeries> {
    return this.command('pauseReminderSeries', id, input);
  }

  async resumeSeries(id: string, input: ReminderSeriesCommandInput): Promise<ReminderSeries> {
    return this.command('resumeReminderSeries', id, input);
  }

  async skipNextSeriesOccurrence(
    id: string,
    input: ReminderSeriesCommandInput,
  ): Promise<ReminderSeries> {
    return this.command('skipNextReminderSeriesOccurrence', id, input);
  }

  async cancelSeries(id: string, input: ReminderSeriesCommandInput): Promise<ReminderSeries> {
    return this.command('cancelReminderSeries', id, input);
  }

  private async command(
    operation:
      | 'pauseReminderSeries'
      | 'resumeReminderSeries'
      | 'skipNextReminderSeriesOccurrence'
      | 'cancelReminderSeries',
    id: string,
    input: ReminderSeriesCommandInput,
  ): Promise<ReminderSeries> {
    await this.ensureSession();
    return this.client.execute(operation, {
      ...emptyInput(),
      path: { series_id: id },
      headers: this.mutationHeaders(input.idempotencyKey),
      body: { expectedVersion: input.expectedVersion },
    });
  }

  private async ensureSession(): Promise<void> {
    await this.session.ensure();
  }

  private mutationHeaders(requestId = idempotencyKey()): {
    readonly 'X-CSRF-Token': string;
    readonly 'Idempotency-Key': string;
  } {
    return { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': requestId };
  }
}
