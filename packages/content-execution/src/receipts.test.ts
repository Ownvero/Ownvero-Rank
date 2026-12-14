import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { publishViaConnector, rollbackViaConnector } from './connectors.js';

describe('Publishing receipts', () => {
  const wordpress = { siteUrl: 'https://cms.example/site', postType: 'posts', postId: 77 } as const;
  const params = {
    connector: { ...wordpress, kind: 'wordpress' as const }, credential: 'user:fixture',
    title: 'Pipe survey', markdownBody: 'Inspect the pipe.', brandName: 'Survey',
    sourceEvidenceText: 'Survey checklist specifies a pipe inspection.',
    documentVersion: 2, approvedContentVersion: 2, approvalStatus: 'approved',
  };
  const post = { id: 77, status: 'publish', title: { raw: 'Pipe survey' }, content: { raw: 'Inspect the pipe.' } };

  it('withholds WordPress verification for mismatched ID, content or publication status even after a successful GET', async () => {
    for (const mismatch of [{ id: 78 }, { content: { raw: 'Another draft' } }, { status: 'draft' }]) {
      const receipt = await publishViaConnector({
        ...params, fetchImpl: async (_, init) => Response.json(init?.method === 'GET' ? { ...post, ...mismatch } : post),
      });
      expect(receipt.verified).toBe(false);
    }
  });

  it('requires an independent readback of a WordPress rollback and refuses a merged PR', async () => {
    const rollback = { credential: 'fixture', previousMarkdown: 'Old draft.' };
    const wp = await rollbackViaConnector({
      ...rollback, connectorKind: 'wordpress', rollbackMetadata: { ...wordpress, contentSha256: createHash('sha256').update('Inspect the pipe.').digest('hex') }, fetchImpl: async () => Response.json(post),
    });
    expect(wp.rolledBack).toBe(false);
    const gh = await rollbackViaConnector({
      ...rollback, connectorKind: 'github_pr', rollbackMetadata: { owner: 'org', repo: 'site', pullNumber: 42 },
      fetchImpl: async () => Response.json({ state: 'closed', merged: true, number: 42 }),
    });
    expect(gh.rolledBack).toBe(false);
  });
});
