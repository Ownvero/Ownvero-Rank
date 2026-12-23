import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  createDatabase,
  decryptSecret,
  encryptSecret,
  exportTenantBackup,
  hashPassword,
  projects,
  restoreTenantBackup,
  seedDemoWorkspace,
  tenants,
  verifyPassword,
} from './index.js';

describe('@ownvero-rank/db', () => {
  it('encrypts and decrypts secrets with AES-256-GCM and rejects tampering', () => {
    const key = 'ownvero-rank-test-master-key-2026-secure';
    const enc = encryptSecret('sk-live-secret-123', key);
    expect(enc.ciphertext).not.toContain('sk-live-secret-123');
    expect(decryptSecret(enc, key)).toBe('sk-live-secret-123');
    expect(() => decryptSecret({ ...enc, authTag: Buffer.from('0'.repeat(16)).toString('base64') }, key)).toThrow();

    const pw = hashPassword('hunter2');
    expect(verifyPassword('hunter2', pw)).toBe(true);
    expect(verifyPassword('wrong', pw)).toBe(false);
  });

  it('enforces tenant isolation and verifies checksummed backup/restore roundtrip on real PostgreSQL (PGlite)', async () => {
    const handle1 = await createDatabase({ pglitePath: 'memory://' });
    const seeded = await seedDemoWorkspace(handle1.db);

    // Create an isolated second tenant
    await handle1.db.insert(tenants).values({
      id: 'tenant_isolated_2',
      name: 'Other Agency',
      slug: 'other-agency',
      licenseKey: 'SIG-OTHER-1',
    });
    await handle1.db.insert(projects).values({
      id: 'proj_other_1',
      tenantId: 'tenant_isolated_2',
      slug: 'other-client',
      name: 'Other Client',
      primaryDomain: 'otherclient.example',
    });

    const t1Projects = await handle1.db.select().from(projects).where(eq(projects.tenantId, seeded.tenantId));
    expect(t1Projects.map((p) => p.slug).sort()).toEqual(['brightside-demo', 'harbourline-demo', 'ledgerly-demo']);
    expect(t1Projects.some((p) => p.id === 'proj_other_1')).toBe(false);

    // Export tenant 1 backup and verify tamper rejection + full restore into fresh DB
    const bundle = await exportTenantBackup(handle1.db, seeded.tenantId);
    expect(bundle.data.projects).toHaveLength(3);
    expect(bundle.data.projects.every((p) => p.tenantId === seeded.tenantId)).toBe(true);

    const handle2 = await createDatabase({ pglitePath: 'memory://' });
    await expect(restoreTenantBackup(handle2.db, { ...bundle, sha256: "deadbeef" }, bundle.tenantId)).rejects.toThrow(
      /BACKUP_INTEGRITY_ERROR/,
    );
    await expect(restoreTenantBackup(handle2.db, bundle, "tenant_isolated_2")).rejects.toThrow(/BACKUP_TENANT_MISMATCH/);
    await restoreTenantBackup(handle2.db, bundle, bundle.tenantId);

    const restoredProjects = await handle2.db.select().from(projects).where(eq(projects.tenantId, seeded.tenantId));
    expect(restoredProjects).toHaveLength(3);

    await handle1.close();
    await handle2.close();
  });
});
