import { describe, expect, it } from 'vitest';
import { isChunkLoadError } from './chunk-recovery';

describe('chunk recovery', () => {
  it('recognises stale deploy chunk failures', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/ErpDocumentsPage-old.js'))).toBe(true);
    expect(isChunkLoadError(new Error('ChunkLoadError'))).toBe(true);
    expect(isChunkLoadError(new Error('Invalid credentials'))).toBe(false);
  });
});
