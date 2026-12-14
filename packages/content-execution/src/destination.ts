import { assertSafeOutboundUrl } from '@signal/contracts';
import type { ConnectorKind, PublishConnectorConfig } from './connectors.js';

export function publicationDestination(provider: string, value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) throw new Error('Missing destination');
  if (provider === 'github') {
    const parts = value.split('/');
    if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9._-]+$/.test(part) && !/^\.+$/.test(part))) {
      throw new Error('Use owner/repository');
    }
    return value.toLowerCase();
  }
  const url = new URL(assertSafeOutboundUrl(value));
  if (!['wordpress', 'webhook'].includes(provider) || url.protocol !== 'https:' || /[?#]/.test(url.href)) {
    throw new Error('Use an HTTPS destination without query or fragment');
  }
  return provider === 'wordpress' ? url.href.replace(/\/$/, '') : url.href;
}

const fields = {
  wordpress: ['siteUrl', 'postType', 'postId'],
  github_pr: ['owner', 'repo', 'baseBranch', 'filePath'],
  webhook: ['endpointUrl'],
};

/** Reject unexpected fields, including credentials accidentally entered as public configuration. */
export function connectorDestination(kind: ConnectorKind, config: Omit<PublishConnectorConfig, 'kind'>): string {
  if (!Object.hasOwn(fields, kind) || Object.keys(config).some(key => !fields[kind].includes(key))) {
    throw new Error('Invalid connector configuration');
  }
  if (kind === 'github_pr') {
    const { owner, repo, filePath, baseBranch = 'main' } = config;
    if (typeof owner !== 'string' || typeof repo !== 'string' || typeof filePath !== 'string' ||
        typeof baseBranch !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(baseBranch) || baseBranch.includes('..') ||
        !/^[A-Za-z0-9_./ -]+$/.test(filePath) || [baseBranch, filePath].some(path =>
          path.split('/').some(segment => !segment.trim() || /^\.+$/.test(segment)))) {
      throw new Error('Invalid GitHub destination');
    }
    return publicationDestination('github', owner + '/' + repo);
  }
  if (kind === 'wordpress') {
    if ((config.postType !== undefined && !['posts', 'pages'].includes(config.postType)) ||
      (config.postId !== undefined && (!Number.isSafeInteger(config.postId) || config.postId < 1))) {
      throw new Error('Invalid WordPress post');
    }
    return publicationDestination('wordpress', config.siteUrl);
  }
  return publicationDestination('webhook', config.endpointUrl);
}
