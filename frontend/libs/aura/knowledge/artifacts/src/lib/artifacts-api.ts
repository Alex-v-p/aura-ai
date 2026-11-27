import { Injectable } from '@angular/core';
import {
  AURA_API_OPERATIONS,
  type AuraBinaryResponse,
  type AuraOperationInput,
  type GeneratedArtifactDetail,
  type GeneratedArtifactMediaType,
  type GeneratedArtifactPage,
  type GeneratedArtifactPreview,
  type GeneratedArtifactRevision,
  type Session,
} from '@aura/aura-api-client';
import { ApiError, AuraHttpTransport, CsrfSession } from '@aura/aura-http';
import type { ArtifactBinary, ArtifactsApi } from './artifacts-models';

type Descriptor = { readonly method: string; readonly pathTemplate: string };
type RequestParts = {
  path: Record<string, string>;
  query: Record<string, unknown>;
  headers: Record<string, string>;
  body: unknown;
};

const SESSION_DENIED = 'Your session no longer has access to artifacts.';
const PREVIEW_MAX_CHARS = 50000;

@Injectable({ providedIn: 'root' })
export class AuraArtifactsApi implements ArtifactsApi {
  private readonly transport = new ArtifactTransport();
  private readonly session = new CsrfSession(
    (signal) =>
      this.transport
        .json(
          AURA_API_OPERATIONS.getSession,
          { path: {}, query: {}, headers: {}, body: undefined } as AuraOperationInput<'getSession'>,
          signal,
        )
        .then((value) => (value as Session).csrfToken),
    () => new ArtifactApiError(401, SESSION_DENIED),
  );

  clearSession(): void {
    this.session.clearSession();
    this.transport.abort();
  }

  async list(
    mediaType?: GeneratedArtifactMediaType,
    cursor?: string,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactPage> {
    await this.session.ensure(signal);
    return this.transport.json(
      AURA_API_OPERATIONS.listGeneratedArtifacts,
      {
        path: {},
        query: { limit: 50, ...(mediaType ? { mediaType } : {}), ...(cursor ? { cursor } : {}) },
        headers: {},
        body: undefined,
      },
      signal,
    ) as Promise<GeneratedArtifactPage>;
  }

  async get(id: string, signal?: AbortSignal): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.transport.json(
      AURA_API_OPERATIONS.getGeneratedArtifact,
      { path: { artifact_id: id }, query: {}, headers: {}, body: undefined },
      signal,
    ) as Promise<GeneratedArtifactDetail>;
  }

  async revisions(
    id: string,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<GeneratedArtifactRevision>> {
    await this.session.ensure(signal);
    return this.transport.json(
      AURA_API_OPERATIONS.listGeneratedArtifactRevisions,
      { path: { artifact_id: id }, query: {}, headers: {}, body: undefined },
      signal,
    ) as Promise<ReadonlyArray<GeneratedArtifactRevision>>;
  }

  async preview(
    id: string,
    revision?: number,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactPreview> {
    await this.session.ensure(signal);
    const value = (await this.transport.json(
      AURA_API_OPERATIONS.previewGeneratedArtifact,
      {
        path: { artifact_id: id },
        query: revision === undefined ? {} : { revision },
        headers: {},
        body: undefined,
      },
      signal,
    )) as GeneratedArtifactPreview;
    return {
      ...value,
      text: sanitizePreview(value.text).slice(0, PREVIEW_MAX_CHARS),
      truncated: value.truncated || value.text.length > PREVIEW_MAX_CHARS,
    };
  }

  async download(
    id: string,
    revision: number,
    expectedMediaType: string,
    expectedByteCount: number,
    signal?: AbortSignal,
  ): Promise<ArtifactBinary> {
    await this.session.ensure(signal);
    const result = await this.transport.binary(
      AURA_API_OPERATIONS.downloadGeneratedArtifact,
      {
        path: { artifact_id: id },
        query: { revision },
        headers: {},
        body: undefined,
      } as AuraOperationInput<'downloadGeneratedArtifact'>,
      signal,
    );
    validateBinary(result, expectedMediaType, expectedByteCount);
    return result;
  }

  async delete(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.deleteGeneratedArtifact,
      id,
      expectedVersion,
      key,
      signal,
    ) as Promise<GeneratedArtifactDetail>;
  }

  async retryCleanup(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.retryGeneratedArtifactCleanup,
      id,
      expectedVersion,
      key,
      signal,
    ) as Promise<GeneratedArtifactDetail>;
  }

  async reconcileCleanup(
    id: string,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.reconcileGeneratedArtifactCleanup,
      id,
      expectedVersion,
      key,
      signal,
    ) as Promise<GeneratedArtifactDetail>;
  }

  /** Restore an earlier version: Core saves its content as a new latest version; history stays. */
  async restore(
    id: string,
    revision: number,
    expectedVersion: number,
    key: string,
    signal?: AbortSignal,
  ): Promise<GeneratedArtifactDetail> {
    await this.session.ensure(signal);
    return this.command(
      AURA_API_OPERATIONS.restoreGeneratedArtifactRevision,
      id,
      expectedVersion,
      key,
      signal,
      { revision: String(revision) },
    ) as Promise<GeneratedArtifactDetail>;
  }

  private command(
    descriptor: Descriptor,
    id: string,
    version: number,
    key: string,
    signal?: AbortSignal,
    extraPath: Record<string, string> = {},
  ): Promise<unknown> {
    return this.transport.json(
      descriptor,
      {
        path: { artifact_id: id, ...extraPath },
        query: {},
        headers: { 'X-CSRF-Token': this.session.currentToken(), 'Idempotency-Key': key },
        body: { expectedVersion: version },
      },
      signal,
    );
  }
}

export class ArtifactTransport {
  private readonly http = new AuraHttpTransport({
    cache: 'no-store',
    omitQueryValues: 'undefined',
    toError: (response) =>
      new ArtifactApiError(
        response.status,
        response.status === 401 || response.status === 403
          ? SESSION_DENIED
          : 'Aura could not complete that artifact action.',
      ),
  });

  abort(): void {
    this.http.abortAll();
  }

  async json(descriptor: Descriptor, input: RequestParts, signal?: AbortSignal): Promise<unknown> {
    const response = await this.request(descriptor, input, signal);
    return response.status === 204 ? undefined : response.json();
  }

  async binary(
    descriptor: Descriptor,
    input: RequestParts,
    signal?: AbortSignal,
  ): Promise<AuraBinaryResponse> {
    const response = await this.request(descriptor, input, signal);
    return {
      body: response.body ?? new ReadableStream<Uint8Array>(),
      contentType: response.headers.get('Content-Type') ?? '',
      contentLength: Number(response.headers.get('Content-Length') ?? 0),
      contentDisposition: response.headers.get('Content-Disposition') ?? '',
    };
  }

  private request(
    descriptor: Descriptor,
    input: RequestParts,
    signal?: AbortSignal,
  ): Promise<Response> {
    // Artifacts historically accept any content type, for JSON and downloads alike.
    return this.http.request(
      { method: descriptor.method, pathTemplate: descriptor.pathTemplate },
      { ...input, signal },
      '*/*',
    );
  }
}

export class ArtifactApiError extends ApiError {
  constructor(
    override readonly status: number,
    message: string,
  ) {
    super(status, message);
    this.name = 'ArtifactApiError';
  }
}

function validateBinary(
  result: AuraBinaryResponse,
  expectedMediaType: string,
  expectedByteCount: number,
): void {
  const actual = normalizeMediaType(result.contentType);
  const expected = normalizeMediaType(expectedMediaType);
  const textUtf8 =
    !actual.startsWith('text/') ||
    /(?:^|;)\s*charset\s*=\s*utf-8\s*(?:;|$)/i.test(result.contentType);
  if (
    !['text/markdown', 'text/plain', 'application/json'].includes(actual) ||
    actual !== expected ||
    !textUtf8 ||
    !/attachment/i.test(result.contentDisposition) ||
    !Number.isSafeInteger(result.contentLength) ||
    result.contentLength !== expectedByteCount ||
    result.contentLength > 10000000
  ) {
    throw new ArtifactApiError(422, 'The artifact download did not match its authorized revision.');
  }
}

function normalizeMediaType(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase();
}

function sanitizePreview(value: string): string {
  return value
    .replace(/<\/?script[^>]*>/gi, '')
    .replace(/<[^>]+>/g, (match) => match.replace(/[<>]/g, ''));
}
