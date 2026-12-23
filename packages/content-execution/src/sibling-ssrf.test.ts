import { describe, expect, it } from 'vitest';
import { dispatchSignedSiblingWebhook, fetchWorkforceOsTask } from './sibling-integrations.js';

const base = {
  provider: 'ownvero_crm' as const,
  secret: 'x'.repeat(40),
  deliveryKey: 'dk_ssrf',
  payload: { probe: true },
};

describe('sibling integration transport refuses internal destinations', () => {
  it('rejects literal private, metadata and loopback addresses before connecting', async () => {
    for (const endpointUrl of ['https://10.0.0.5/hook', 'https://169.254.169.254/latest/meta-data', 'https://127.0.0.1/hook', 'https://[::1]/hook']) {
      await expect(dispatchSignedSiblingWebhook({ ...base, endpointUrl })).rejects.toThrow(/SSRF_BLOCKED/);
    }
  });

  it('refuses plain HTTP for credential-bearing sibling requests', async () => {
    await expect(dispatchSignedSiblingWebhook({ ...base, endpointUrl: 'http://crm.example/api/public/hooks/1' })).rejects.toThrow(/HTTPS/);
  });

  it('blocks a public-looking hostname that resolves or rebinds to a private address at connect time', async () => {
    const rebind = async () => [{ address: '10.1.2.3', family: 4 }];
    await expect(dispatchSignedSiblingWebhook({ ...base, endpointUrl: 'https://crm.attacker.example/api/public/hooks/1', resolver: rebind }))
      .rejects.toThrow(/private address/);
    const mixed = async () => [{ address: '93.184.216.34', family: 4 }, { address: '169.254.169.254', family: 4 }];
    await expect(fetchWorkforceOsTask({
      webhookUrl: 'https://workforce.attacker.example/api/webhook',
      externalTaskId: '00000000-0000-4000-8000-000000000000',
      serviceToken: 't'.repeat(40),
      resolver: mixed,
    })).rejects.toThrow(/private address/);
  });

  it('keeps the loopback seam closed unless a test explicitly enables it', async () => {
    await expect(dispatchSignedSiblingWebhook({ ...base, endpointUrl: 'http://127.0.0.1:9/hook' })).rejects.toThrow(/SSRF_BLOCKED/);
  });
});
