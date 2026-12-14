import { describe, expect, it } from 'vitest';
import { testProviderConnection } from './integration-tester.js';

describe('Integration checks', () => {
  it('never generates a billable Perplexity answer to test a key', async () => {
    const urls: string[] = [];
    const result = await testProviderConnection({
      provider: 'perplexity', credential: 'pplx-test',
      fetchImpl: async url => { urls.push(String(url)); return new Response('{}'); },
    });
    expect(urls).toEqual([]);
    expect(result).toMatchObject({ ok: false, status: 'unverified' });
  });
});
