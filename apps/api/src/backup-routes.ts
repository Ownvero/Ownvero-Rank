import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  auditLogs, decryptSecret, encryptSecret, exportTenantBackup, restoreTenantBackup,
  type EncryptedPayload, type OwnveroRankDb, type TenantBackupBundle,
} from '@ownvero-rank/db';
import { httpError, requirePermission } from './auth.js';

const MAX_BYTES = 16 * 1024 * 1024;
const FORMAT = 'ownvero-rank.encrypted.v1';
const invalid = () => httpError(400, 'BACKUP_INTEGRITY_ERROR: Use an authenticated export and the original master key.');

// Keep the original JSON fields for existing consumers. Never accept checksums
// alone on the network. Backup encryption uses a separate key from the vault.
function signature(bundle: TenantBackupBundle, key: string) {
  return crypto.createHmac('sha256', key).update(JSON.stringify([
    'ownvero-rank.backup.v1', bundle.schemaVersion, bundle.tenantId, bundle.exportedAt, bundle.sha256,
  ])).digest('hex');
}

function openBackup(input: unknown, key: string): TenantBackupBundle {
  try {
    if (!input || typeof input !== 'object') throw invalid();
    if ('format' in input) {
      if (input.format !== FORMAT) throw invalid();
      const payload = input as unknown as EncryptedPayload;
      for (const field of ['iv', 'authTag', 'ciphertext'] as const) {
        const decoded = Buffer.from(payload[field], 'base64');
        if (decoded.toString('base64') !== payload[field]) throw invalid();
        if (field !== 'ciphertext' && decoded.length !== (field === 'iv' ? 12 : 16)) throw invalid();
      }
      input = JSON.parse(decryptSecret(payload, key));
    }
    const bundle = input as TenantBackupBundle & { signature: string };
    if (typeof bundle.signature !== 'string' || !/^[a-f0-9]{64}$/.test(bundle.signature) ||
        !crypto.timingSafeEqual(Buffer.from(bundle.signature), Buffer.from(signature(bundle, key)))) throw invalid();
    return bundle;
  } catch {
    throw invalid();
  }
}

export function registerBackups(app: FastifyInstance, db: OwnveroRankDb, masterKey: string) {
  const key = crypto.createHmac('sha256', masterKey).update('ownvero-rank.backup.key.v1').digest('hex');

  app.get('/api/admin/backup', async (req, reply) => {
    requirePermission(req, 'tenant:admin');
    const { format = 'json' } = req.query as { format?: string };
    if (!['json', 'encrypted'].includes(format)) throw httpError(400, 'Select json or encrypted.');
    const { tenantId, userId } = req.tenantCtx;
    const snapshot = await exportTenantBackup(db, tenantId, MAX_BYTES).catch(err => {
      if (err instanceof RangeError && err.message === 'BACKUP_SIZE_LIMIT') {
        throw httpError(413, 'Snapshot exceeds the 16 MiB portable limit. Use a PostgreSQL backup.');
      }
      throw err;
    });
    const signed = { ...snapshot, signature: signature(snapshot, key) };
    const payload = format === 'encrypted'
      ? { format: FORMAT, ...encryptSecret(JSON.stringify(signed), key) }
      : signed;
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_BYTES) {
      throw httpError(413, 'Snapshot exceeds the 16 MiB portable limit. Use a PostgreSQL backup.');
    }
    await db.insert(auditLogs).values({
      id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'tenant.exported',
      resourceType: 'tenant', resourceId: tenantId, metadata: { format },
    });
    return reply.header('cache-control', 'private, no-store').send(payload);
  });

  app.post('/api/admin/restore', {
    bodyLimit: MAX_BYTES, onRequest: async req => requirePermission(req, 'tenant:admin'),
  }, async req => {
    const { tenantId, userId } = req.tenantCtx;
    const bundle = openBackup(req.body, key);
    if (bundle.tenantId !== tenantId) throw httpError(400, 'BACKUP_TENANT_MISMATCH: Choose the original workspace.');
    try {
      await db.transaction(async tx => {
        await restoreTenantBackup(tx, bundle, tenantId);
        await tx.insert(auditLogs).values({
          id: 'aud_' + crypto.randomUUID(), tenantId, actorId: userId, action: 'tenant.restored',
          resourceType: 'tenant', resourceId: tenantId, metadata: { exportedAt: bundle.exportedAt },
        });
      });
    } catch {
      // Drizzle exceptions can include SQL parameters and private document bodies.
      throw httpError(400, 'Restore rejected. Check the snapshot checksum, ownership and conflicting records.');
    }
    return { restored: true, tenantId };
  });
}
