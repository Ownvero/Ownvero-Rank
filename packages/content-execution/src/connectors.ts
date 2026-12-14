import { guardedHttps } from '@signal/search-infra';
import crypto from 'node:crypto';
import { assertSafeOutboundUrl } from '@signal/contracts';
import { evaluateFactualFidelity, type FactualFidelityReport } from '@signal/intelligence';

/**
 * Genuine External Publishing Connectors with Version-Bound Approvals,
 * External Receipt Verification, and Deterministic Rollback:
 * 1. WordPress REST API (`/wp-json/wp/v2/posts` or `/pages`)
 * 2. GitHub Pull Request API (branch -> commit -> PR -> revert PR on rollback)
 * 3. Authenticated Webhook (HMAC-SHA256 signed POST + rollback webhook)
 */

export type ConnectorKind = 'wordpress' | 'github_pr' | 'webhook';

export interface PublishConnectorConfig {
  kind: ConnectorKind;
  /** WordPress: siteUrl (https://...), postType ('posts'|'pages'), postId? */
  siteUrl?: string;
  postType?: 'posts' | 'pages';
  postId?: number;
  /** GitHub: owner, repo, baseBranch, filePath */
  owner?: string;
  repo?: string;
  baseBranch?: string;
  filePath?: string;
  /** Webhook: endpointUrl */
  endpointUrl?: string;
}

export interface ExternalPublishReceipt {
  connectorKind: ConnectorKind;
  externalId: string;
  externalUrl: string;
  verified: boolean;
  confirmation: 'wordpress_published' | 'pull_request_opened' | 'webhook_acknowledged' | 'unconfirmed';
  verifiedAt: string;
  factualGate: FactualFidelityReport;
  rollbackMetadata: Record<string, unknown>;
}

export interface ExternalRollbackReceipt {
  connectorKind: ConnectorKind;
  rolledBack: boolean;
  externalId: string;
  verifiedAt: string;
  details: string;
}

export async function publishViaConnector(params: {
  connector: PublishConnectorConfig;
  credential: string | undefined;
  title: string;
  markdownBody: string;
  sourceEvidenceText: string;
  brandName: string;
  documentVersion: number;
  approvedContentVersion: number | null;
  approvalStatus: string;
  fetchImpl?: typeof fetch;
}): Promise<ExternalPublishReceipt> {
  if (params.approvalStatus !== 'approved') {
    throw new Error('APPROVAL_REQUIRED: Publishing requires an explicit approved decision');
  }
  if (params.approvedContentVersion !== params.documentVersion) {
    throw new Error(
      `VERSION_MISMATCH: Approval was granted for v${params.approvedContentVersion}, but document is now v${params.documentVersion}. Re-approval is required.`,
    );
  }
  if (!params.sourceEvidenceText.trim()) {
    throw new Error('EVIDENCE_REQUIRED: Independent source evidence is required for factual validation before publishing');
  }
  const factualGate = evaluateFactualFidelity({
    candidateText: params.markdownBody,
    sourceEvidenceText: params.sourceEvidenceText,
    brandName: params.brandName,
  });
  if (!factualGate.passed) {
    throw new Error(`FACTUAL_GATE_BLOCKED: ${factualGate.issues.map((i) => i.code).join(', ')}`);
  }
  if (!params.credential?.trim()) {
    throw new Error(`CONNECTOR_CREDENTIAL_MISSING: Store ${params.connector.kind} credentials in Settings → Integrations`);
  }

  const fetchFn = params.fetchImpl ?? guardedHttps;
  const now = new Date().toISOString();
  const safeSegment = (val: string, label: string): string => {
    const trimmed = val.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) throw new Error(`Invalid ${label}: contains disallowed path characters`);
    return trimmed;
  };
  const safeBranch = (val: string): string => {
    const trimmed = val.trim();
    if (!/^[A-Za-z0-9._/-]+$/.test(trimmed) || trimmed.includes('..')) {
      throw new Error('Invalid GitHub baseBranch');
    }
    return trimmed;
  };

  if (params.connector.kind === 'wordpress') {
    if (!params.connector.siteUrl) throw new Error('WordPress connector requires siteUrl');
    const base = assertSafeOutboundUrl(params.connector.siteUrl).replace(/\/$/, '');
    const postType = safeSegment(params.connector.postType ?? 'posts', 'WordPress postType');
    const postId = params.connector.postId !== undefined ? safeSegment(String(params.connector.postId), 'WordPress postId') : undefined;
    const endpoint = postId ? `${base}/wp-json/wp/v2/${postType}/${postId}` : `${base}/wp-json/wp/v2/${postType}`;
    const auth = params.credential.includes(':')
      ? `Basic ${Buffer.from(params.credential, 'utf8').toString('base64')}`
      : `Bearer ${params.credential}`;

    const resp = await fetchFn(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: params.title,
        content: params.markdownBody,
        status: 'publish',
      }),
    });
    if (!resp.ok) throw new Error(`WordPress publish failed: HTTP ${resp.status}`);
    const created = (await resp.json()) as { id?: number; link?: string; status?: string };
    const extId = created.id !== undefined ? safeSegment(String(created.id), 'WordPress created id') : '';
    const extUrl = created.link ?? `${base}/?p=${extId}`;

    // External GET verification
    let verified = Boolean(extId);
    if (extId) {
      const verifyResp = await fetchFn(`${base}/wp-json/wp/v2/${postType}/${extId}`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: { Authorization: auth },
      });
      verified = verifyResp.ok;
    }

    return {
      connectorKind: 'wordpress',
      externalId: extId,
      externalUrl: extUrl,
      verified,
      confirmation: verified ? 'wordpress_published' : 'unconfirmed',
      verifiedAt: new Date().toISOString(),
      factualGate,
      rollbackMetadata: { siteUrl: base, postType, postId: created.id },
    };
  }

  if (params.connector.kind === 'github_pr') {
    const { owner: rawOwner, repo: rawRepo, baseBranch: rawBase = 'main', filePath } = params.connector;
    if (!rawOwner || !rawRepo || !filePath) {
      throw new Error('GitHub PR connector requires owner, repo, and filePath');
    }
    const owner = safeSegment(rawOwner, 'GitHub owner');
    const repo = safeSegment(rawRepo, 'GitHub repo');
    const baseBranch = safeBranch(rawBase);
    const headers = {
      Authorization: `Bearer ${params.credential.trim()}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'SIGNAL-Publisher/1.0',
    };

    // 1. Get base ref SHA
    const refResp = await fetchFn(`https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${baseBranch}`, {
      headers,
      redirect: 'error',
    });
    if (!refResp.ok) throw new Error(`GitHub base branch lookup failed: HTTP ${refResp.status}`);
    const refJson = (await refResp.json()) as { object?: { sha?: string } };
    const baseSha = refJson.object?.sha;
    if (!baseSha) throw new Error('GitHub base branch SHA missing');

    // 2. Create feature branch
    const branchName = `signal/content-v${params.documentVersion}-${Date.now().toString(36)}`;
    const createBranch = await fetchFn(`https://api.github.com/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: baseSha }),
    });
    if (!createBranch.ok) throw new Error(`GitHub branch creation failed: HTTP ${createBranch.status}`);

    // 3. Upsert file contents on branch
    let existingSha: string | undefined;
    const existingFile = await fetchFn(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(filePath)}?ref=${branchName}`,
      { headers, redirect: 'error' },
    );
    if (existingFile.ok) {
      const ef = (await existingFile.json()) as { sha?: string };
      existingSha = ef.sha;
    }

    const putFile = await fetchFn(
      `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(filePath)}`,
      {
        method: 'PUT',
        redirect: 'error',
        headers,
        body: JSON.stringify({
          message: `content(signal): ${params.title} (v${params.documentVersion})`,
          content: Buffer.from(params.markdownBody, 'utf8').toString('base64'),
          branch: branchName,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      },
    );
    if (!putFile.ok) throw new Error(`GitHub file commit failed: HTTP ${putFile.status}`);

    // 4. Open Pull Request
    const prResp = await fetchFn(`https://api.github.com/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify({
        title: `[SIGNAL] ${params.title} (v${params.documentVersion})`,
        head: branchName,
        base: baseBranch,
        body: `Approved SIGNAL content update (v${params.documentVersion}).\n\nFactual Fidelity Gate: ${factualGate.score}/100 (${factualGate.issues.length} issues).`,
      }),
    });
    if (!prResp.ok) throw new Error(`GitHub PR creation failed: HTTP ${prResp.status}`);
    const prJson = (await prResp.json()) as { number?: number; html_url?: string };

    const url = `https://github.com/${owner}/${repo}/pull/${prJson.number}`;
    if (!Number.isSafeInteger(prJson.number) || prJson.number! < 1 || prJson.html_url?.toLowerCase() !== url.toLowerCase()) {
      throw new Error('GitHub did not confirm the requested repository and pull number');
    }
    return {
      connectorKind: 'github_pr',
      externalId: String(prJson.number),
      externalUrl: url,
      verified: true,
      confirmation: 'pull_request_opened',
      verifiedAt: new Date().toISOString(),
      factualGate,
      rollbackMetadata: { owner, repo, pullNumber: prJson.number, branchName, filePath, previousSha: existingSha },
    };
  }

  // Authenticated HMAC-SHA256 Webhook
  if (!params.connector.endpointUrl) throw new Error('Webhook connector requires endpointUrl');
  const safeUrl = assertSafeOutboundUrl(params.connector.endpointUrl);
  const payloadStr = JSON.stringify({
    event: 'signal.content.publish',
    version: params.documentVersion,
    title: params.title,
    markdownBody: params.markdownBody,
    factualScore: factualGate.score,
    timestamp: now,
  });
  const sig = crypto.createHmac('sha256', params.credential.trim()).update(`${now}.${payloadStr}`).digest('hex');
  const resp = await fetchFn(safeUrl, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
    headers: {
      'Content-Type': 'application/json',
      'x-signal-timestamp': now,
      'x-signal-signature': `sha256=${sig}`,
    },
    body: payloadStr,
  });
  if (!resp.ok) throw new Error(`Webhook publish failed: HTTP ${resp.status}`);
  const receiptId = resp.headers.get('x-request-id')?.trim();
  if (!receiptId || receiptId.length > 256) throw new Error('Webhook did not acknowledge the operation with a request ID');

  return {
    connectorKind: 'webhook',
    externalId: receiptId,
    externalUrl: safeUrl,
    confirmation: 'webhook_acknowledged',
    verified: true,
    verifiedAt: now,
    factualGate,
    rollbackMetadata: { endpointUrl: safeUrl, receiptId },
  };
}

export async function rollbackViaConnector(params: {
  connectorKind: ConnectorKind;
  credential: string | undefined;
  rollbackMetadata: Record<string, unknown>;
  previousMarkdown: string;
  fetchImpl?: typeof fetch;
}): Promise<ExternalRollbackReceipt> {
  if (!params.credential?.trim()) {
    throw new Error(`CONNECTOR_CREDENTIAL_MISSING: Missing ${params.connectorKind} credentials for rollback`);
  }
  const fetchFn = params.fetchImpl ?? guardedHttps;
  const now = new Date().toISOString();
  const safeSegment = (val: string, label: string): string => {
    const trimmed = val.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) throw new Error(`Invalid ${label}: contains disallowed path characters`);
    return trimmed;
  };

  if (params.connectorKind === 'wordpress') {
    const base = assertSafeOutboundUrl(String(params.rollbackMetadata.siteUrl ?? '')).replace(/\/$/, '');
    const postType = safeSegment(String(params.rollbackMetadata.postType ?? 'posts'), 'WordPress postType');
    const postId = safeSegment(String(params.rollbackMetadata.postId ?? ''), 'WordPress postId');
    const auth = params.credential.includes(':')
      ? `Basic ${Buffer.from(params.credential, 'utf8').toString('base64')}`
      : `Bearer ${params.credential}`;
    const resp = await fetchFn(`${base}/wp-json/wp/v2/${postType}/${postId}`, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: params.previousMarkdown, status: 'draft' }),
    });
    if (!resp.ok) throw new Error(`WordPress rollback failed: HTTP ${resp.status}`);
    return {
      connectorKind: 'wordpress',
      rolledBack: true,
      externalId: postId,
      verifiedAt: now,
      details: `Reverted WordPress ${postType}/${postId} to previous content and set status=draft`,
    };
  }

  if (params.connectorKind === 'github_pr') {
    const owner = safeSegment(String(params.rollbackMetadata.owner ?? ''), 'GitHub owner');
    const repo = safeSegment(String(params.rollbackMetadata.repo ?? ''), 'GitHub repo');
    const pullNumber = safeSegment(String(params.rollbackMetadata.pullNumber ?? ''), 'GitHub pullNumber');
    const resp = await fetchFn(`https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}`, {
      method: 'PATCH',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${params.credential.trim()}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'SIGNAL-Publisher/1.0',
      },
      body: JSON.stringify({ state: 'closed' }),
    });
    if (!resp.ok) throw new Error(`GitHub PR rollback failed: HTTP ${resp.status}`);
    return {
      connectorKind: 'github_pr',
      rolledBack: true,
      externalId: pullNumber,
      verifiedAt: now,
      details: `Closed GitHub PR #${pullNumber} on ${owner}/${repo}`,
    };
  }

  const endpointUrl = assertSafeOutboundUrl(String(params.rollbackMetadata.endpointUrl ?? ''));
  const body = JSON.stringify({
    event: 'signal.content.rollback',
    previousMarkdown: params.previousMarkdown,
    receiptId: params.rollbackMetadata.receiptId,
    timestamp: now,
  });
  const sig = crypto.createHmac('sha256', params.credential.trim()).update(`${now}.${body}`).digest('hex');
  const resp = await fetchFn(endpointUrl, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'x-signal-timestamp': now,
      'x-signal-signature': `sha256=${sig}`,
    },
    body,
  });
  if (!resp.ok) throw new Error(`Webhook rollback failed: HTTP ${resp.status}`);
  if (!resp.headers.get('x-request-id')?.trim()) throw new Error('Missing webhook rollback acknowledgement');
  return {
    connectorKind: 'webhook',
    rolledBack: true,
    externalId: String(params.rollbackMetadata.receiptId ?? ''),
    verifiedAt: now,
    details: 'The receiver acknowledged the signed rollback request. Check the page independently.',
  };
}
