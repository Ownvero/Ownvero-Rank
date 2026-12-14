import { expect, it, vi } from 'vitest';
import { DataForSeoClient } from './dataforseo-adapter.js';

it('does not turn missing billing details, failed tasks or unpriced markets into SERP evidence', async () => {
  const search = { term: 'drain survey', market: 'UK', language: 'en' };
  const response = { status_code: 20000, cost: 0.001234, tasks: [{ status_code: 20000, result: [{ items: [] }] }] };
  const fetchImpl = vi.fn(async (_input: unknown, _init?: RequestInit) => Response.json(response));
  const client = new DataForSeoClient('fixture', { fetchImpl });
  await expect(client.analyzeSerp({ ...search, market: 'XX' })).rejects.toThrow();
  await expect(client.analyzeSerp({ ...search, term: 'inurl:example' })).rejects.toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
  expect((await client.analyzeSerp(search)).costCents).toBeCloseTo(0.1234, 6);
  expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('error');
  for (const change of [{ tasks: [] }, { tasks: [{ status_code: 40200 }] }, { cost: -1 }, { cost: undefined }]) {
    fetchImpl.mockResolvedValueOnce(Response.json({ ...response, ...change }));
    await expect(client.analyzeSerp(search)).rejects.toThrow();
  }
});
