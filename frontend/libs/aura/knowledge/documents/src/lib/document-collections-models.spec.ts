import { ApiError } from '@aura/aura-http';
import { describe, expect, it } from 'vitest';
import {
  ASK_ABOUT_MAX_FILES,
  DOCUMENT_COLLECTION_NAME_MAX,
  DocumentCollectionApiError,
  collectionErrorCode,
  collectionNameKey,
  collectionNameLength,
  collectionFailureReason,
  sortCollections,
  validateCollectionName,
} from './document-collections-models';
import { collectionFixture } from './document-collections-testing';

const existing = [collectionFixture({ id: 'c1', name: 'Trip planning' }), collectionFixture({ id: 'c2', name: 'Recipes' })];

describe('validateCollectionName', () => {
  it('exposes the limits', () => {
    expect(DOCUMENT_COLLECTION_NAME_MAX).toBe(80);
    expect(ASK_ABOUT_MAX_FILES).toBe(8);
  });

  it.each(['', '   ', '\n\t'])('asks for a name when it is blank (%j)', (name) => {
    expect(validateCollectionName(name, existing)).toBe('Give the collection a name.');
  });

  it('allows exactly 80 characters after trimming and refuses 81', () => {
    expect(validateCollectionName(`  ${'a'.repeat(80)}  `, existing)).toBeNull();
    expect(validateCollectionName('a'.repeat(81), existing)).toBe('Use 80 characters or fewer.');
  });

  it('refuses a name already used, ignoring case and spaces', () => {
    expect(validateCollectionName('  trip PLANNING ', existing)).toBe('You already have a collection with this name.');
  });

  it('counts length in code points, like the server', () => {
    expect(validateCollectionName('😀'.repeat(80), existing)).toBeNull();
    expect(validateCollectionName('😀'.repeat(81), existing)).toBe('Use 80 characters or fewer.');
    expect(collectionNameLength(' 😀a ')).toBe(2);
  });

  it('folds case close to the server (ß, final sigma) without normalizing compatibility forms', () => {
    expect(collectionNameKey('STRASSE')).toBe(collectionNameKey('straße'));
    expect(collectionNameKey('ΟΔΟΣ')).toBe(collectionNameKey('οδος'));
    expect(collectionNameKey('ﬁles')).not.toBe(collectionNameKey('FILES'));
    expect(validateCollectionName('Straße', [collectionFixture({ id: 'x', name: 'STRASSE' })])).toBe('You already have a collection with this name.');
  });

  it('lets a collection keep its own name when renaming', () => {
    expect(validateCollectionName('Trip Planning', existing, 'c1')).toBeNull();
    expect(validateCollectionName('recipes', existing, 'c1')).toBe('You already have a collection with this name.');
  });
});

describe('collection errors', () => {
  it.each([
    [409, 'collection name already used', 'name_taken', 'You already have a collection with this name.'],
    [409, 'collection limit reached', 'limit_reached', 'You can have up to 100 collections. Delete one to make room.'],
    [404, 'collection not found', 'collection_not_found', 'This collection no longer exists.'],
    [404, 'document not found', 'document_not_found', 'One of those files is no longer in your library. Refresh and try again.'],
    [503, 'document repository unavailable', 'unavailable', "Aura couldn't save that. Try again."],
    [500, '', 'unavailable', "Aura couldn't save that. Try again."],
    [null, '', 'unavailable', "Aura couldn't save that. Try again."],
    [422, 'bad', 'invalid', "Aura couldn't save that. Try again."],
    [401, '', 'session', 'Your session has expired. Sign in again.'],
  ] as const)('maps %s %j to %s', (status, detail, reason, message) => {
    const error = new DocumentCollectionApiError(status, detail);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ name: 'DocumentCollectionApiError', status, reason, code: reason, message });
    expect(collectionErrorCode(status, detail)).toBe(reason);
  });

  it('reads plain failures and network errors', () => {
    expect(collectionFailureReason({ status: 409, message: 'collection limit reached' })).toBe('limit_reached');
    expect(collectionFailureReason(new TypeError('Failed to fetch'))).toBe('unavailable');
  });
});

describe('sortCollections', () => {
  it('orders by name ignoring case, then id', () => {
    const sorted = sortCollections([
      collectionFixture({ id: 'b', name: 'recipes' }),
      collectionFixture({ id: 'z', name: 'Alpha' }),
      collectionFixture({ id: 'a', name: 'Recipes' }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['z', 'a', 'b']);
  });
});
