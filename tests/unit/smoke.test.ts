import { describe, expect, it } from 'vitest';

describe('smoke', () => {
  it('loads the shared types module', async () => {
    const mod = await import('../../src/types');
    expect(typeof mod).toBe('object');
  });
});
