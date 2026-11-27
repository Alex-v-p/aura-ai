import { Injectable } from '@angular/core';
import {
  AuraApiClient,
  type DocumentCollection,
  type DocumentCollectionList,
  type DocumentPage,
} from '@aura/aura-api-client';
import { AuraHttpTransport, CsrfSession, problemMessage, readProblemBody } from '@aura/aura-http';
import {
  DOCUMENT_COLLECTION_MEMBER_PAGE,
  DocumentCollectionApiError,
  type DocumentCollectionApi,
  type DocumentCollectionMemberQuery,
} from './document-collections-models';

const emptyInput = (): {
  path: Record<string, never>;
  query: Record<string, never>;
  headers: Record<string, never>;
  body: never;
} => ({ path: {}, query: {}, headers: {}, body: undefined as never });

/** `/api/v1/document-collections` over the generated client; same transport rules as `AuraDocumentsApi`. */
@Injectable({ providedIn: 'root' })
export class AuraDocumentCollectionsApi implements DocumentCollectionApi {
  private readonly transport = new AuraHttpTransport({
    cache: 'no-store',
    toError: async (response) => {
      const body = await readProblemBody(response);
      // The FastAPI `detail` (or problem `code`) tells "name already used" from "limit reached".
      return new DocumentCollectionApiError(response.status, `${problemMessage(body)} ${typeof body?.code === 'string' ? body.code : ''}`);
    },
  });
  private readonly client = new AuraApiClient(this.transport);
  private readonly session = new CsrfSession(
    async () => (await this.client.execute('getSession', emptyInput())).csrfToken,
    () => new DocumentCollectionApiError(401, 'session changed'),
  );

  clearSession(): void {
    this.session.clearSession();
  }

  async list(): Promise<DocumentCollectionList> {
    return this.call(() => this.client.execute('listDocumentCollections', emptyInput()));
  }

  async create(name: string): Promise<DocumentCollection> {
    const csrf = await this.csrf();
    return this.call(() =>
      this.client.execute('createDocumentCollection', { ...emptyInput(), headers: { 'X-CSRF-Token': csrf }, body: { name } }),
    );
  }

  async rename(id: string, name: string): Promise<DocumentCollection> {
    const csrf = await this.csrf();
    return this.call(() =>
      this.client.execute('renameDocumentCollection', {
        ...emptyInput(),
        path: { collection_id: id },
        headers: { 'X-CSRF-Token': csrf },
        body: { name },
      }),
    );
  }

  async delete(id: string): Promise<void> {
    const csrf = await this.csrf();
    await this.call(() =>
      this.client.execute('deleteDocumentCollection', {
        ...emptyInput(),
        path: { collection_id: id },
        headers: { 'X-CSRF-Token': csrf },
      }),
    );
  }

  async addDocuments(id: string, documentIds: ReadonlyArray<string>): Promise<DocumentCollection> {
    const csrf = await this.csrf();
    return this.call(() =>
      this.client.execute('addDocumentCollectionMembers', {
        ...emptyInput(),
        path: { collection_id: id },
        headers: { 'X-CSRF-Token': csrf },
        body: { documentIds: [...new Set(documentIds)] },
      }),
    );
  }

  async removeDocument(id: string, documentId: string): Promise<DocumentCollection> {
    const csrf = await this.csrf();
    return this.call(() =>
      this.client.execute('removeDocumentCollectionMember', {
        ...emptyInput(),
        path: { collection_id: id, document_id: documentId },
        headers: { 'X-CSRF-Token': csrf },
      }),
    );
  }

  async listDocuments(id: string, query: DocumentCollectionMemberQuery = {}): Promise<DocumentPage> {
    return this.call(() =>
      this.client.execute('listDocuments', {
        ...emptyInput(),
        query: {
          collectionId: id,
          limit: query.limit ?? DOCUMENT_COLLECTION_MEMBER_PAGE,
          ...(query.status ? { status: query.status } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
      }),
    );
  }

  private async csrf(): Promise<string> {
    await this.call(() => this.session.ensure());
    return this.session.currentToken();
  }

  /** Network failures (fetch TypeError) become the same friendly error as a 5xx. */
  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error: unknown) {
      if (error instanceof DocumentCollectionApiError) throw error;
      throw new DocumentCollectionApiError(null);
    }
  }
}
