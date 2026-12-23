import { assertSafeOutboundUrl } from '@ownvero-rank/contracts';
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
  if (!['wordpress', 'webhook', 'ghost', 'webflow', 'shopify'].includes(provider) || url.protocol !== 'https:' || /[?#]/.test(url.href)) {
    throw new Error('Use an HTTPS destination without query or fragment');
  }
  if (provider === 'shopify' && !/\.myshopify\.com$/i.test(url.hostname)) {
    throw new Error('Shopify destination must be an HTTPS *.myshopify.com store origin');
  }
  return ['wordpress', 'ghost', 'webflow', 'shopify'].includes(provider) ? url.href.replace(/\/$/, '') : url.href;
}

const fields: Record<ConnectorKind, readonly string[]> = {
  wordpress: ['siteUrl', 'postType', 'postId'],
  github_pr: ['owner', 'repo', 'baseBranch', 'filePath'],
  webhook: ['endpointUrl'],
  ghost: ['siteUrl', 'postId'],
  webflow: ['siteUrl', 'collectionId', 'itemId'],
  shopify: ['shopDomain', 'blogId', 'articleId'],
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
      (config.postId !== undefined && (typeof config.postId !== 'number' || !Number.isSafeInteger(config.postId) || config.postId < 1))) {
      throw new Error('Invalid WordPress post');
    }
    return publicationDestination('wordpress', config.siteUrl);
  }
  if (kind === 'ghost') {
    if (config.postId !== undefined && (typeof config.postId !== 'string' || !/^[a-f0-9]{16,32}$/i.test(config.postId))) {
      throw new Error('Invalid Ghost postId');
    }
    return publicationDestination('ghost', config.siteUrl);
  }
  if (kind === 'webflow') {
    if (typeof config.collectionId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(config.collectionId)) {
      throw new Error('Invalid Webflow collectionId');
    }
    return publicationDestination('webflow', config.siteUrl);
  }
  if (kind === 'shopify') {
    if (typeof config.blogId !== 'string' && typeof config.blogId !== 'number') {
      throw new Error('Shopify connector requires numeric blogId');
    }
    if (!/^[1-9]\d{0,19}$/.test(String(config.blogId))) {
      throw new Error('Invalid Shopify blogId');
    }
    return publicationDestination('shopify', config.shopDomain);
  }
  return publicationDestination('webhook', config.endpointUrl);
}
