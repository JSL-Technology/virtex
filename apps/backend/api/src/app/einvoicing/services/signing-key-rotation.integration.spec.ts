import * as crypto from 'crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { assignTestTaxId } from '../../common/database/testing/test-taxpayer';
import { CertificateVaultService } from './certificate-vault.service';
import { SigningKeyRotationService } from './signing-key-rotation.service';

/**
 * Rotating the key that seals signing certificates (audit 2026-12-13, A-06), against PostgreSQL:
 * what the old key sealed — and what was sealed before the keyring — ends up under the new key,
 * still opens to the same bytes, and the old key can then leave the configuration.
 */
describeWithDb('SigningKeyRotationService, against PostgreSQL', () => {
  jest.setTimeout(60_000);
  const OLD = 'la-clave-de-2026-suficientemente-larga';
  const NEW = 'la-clave-de-2027-suficientemente-larga';
  let db: AppRoleHarness;
  let organizationId: string;
  let companyTaxId: string;

  const vaultWith = (settings: Record<string, string>) =>
    new CertificateVaultService({ get: (name: string) => settings[name] } as never);
  const before = vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: OLD, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2026' });
  const after = vaultWith({
    SIGNING_CERT_ENCRYPTION_KEY: NEW,
    SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027',
    SIGNING_CERT_RETIRED_KEYS: JSON.stringify({ k2026: OLD }),
  });

  /** What the vault wrote before the keyring: `v2:salt:iv:tag:data`, under the one secret. */
  const preKeyring = (secret: string, plaintext: string) => {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, 32), iv);
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return ['v2', ...[salt, iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join(':');
  };

  const certificate = async (pfx: string, password: string, keyId: string | null) => {
    // Issued to the company, as every stored certificate says it was (L-16).
    const [{ id }] = await db.admin.query(
      `INSERT INTO signing_certificates (organization_id, regime, alias, encrypted_pfx, encrypted_password, encryption_key_id, is_active,
                                         holder_tax_id, holder_kind)
       VALUES ($1, 'DGII', 'QA rotación', $2, $3, $4, false, $5, 'company') RETURNING id`,
      [organizationId, pfx, password, keyId, companyTaxId],
    );
    return id as string;
  };
  const range = async (secret: string, keyId: string | null) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO fiscal_document_ranges (organization_id, country_code, document_type, starts_at, ends_at, current_sequence,
                                           secret_kind, encrypted_secret, encryption_key_id, is_active)
       VALUES ($1, 'CL', '33', 1, 10, 0, 'AUTHORISED_FOLIOS', $2, $3, false) RETURNING id`,
      [organizationId, secret, keyId],
    );
    return id as string;
  };
  const stored = async (table: string, id: string) => (await db.admin.query(`SELECT * FROM "${table}" WHERE id = $1`, [id]))[0];

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'signing-key-rotation');
    companyTaxId = await assignTestTaxId(db.admin, organizationId);
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, organizationId);
    await db?.close();
  });

  it('re-seals under the active key what a retired key and the pre-keyring vault sealed', () =>
    db.asTenant(organizationId, async () => {
      const rotation = new SigningKeyRotationService(after, db.uow);
      const sealedOld = await certificate(await before.encrypt('pfx de 2026'), await before.encrypt('clave 2026'), 'k2026');
      const sealedV2 = await certificate(preKeyring(OLD, 'pfx v2'), preKeyring(OLD, 'clave v2'), null);
      const caf = await range(await before.encrypt('<CAF/>'), 'k2026');
      const current = await certificate(await after.encrypt('pfx de 2027'), await after.encrypt('clave 2027'), 'k2027');
      const untouched = await stored('signing_certificates', current);

      expect(await rotation.pending(organizationId)).toEqual({ certificates: 2, ranges: 1 });
      const report = await rotation.rotate(organizationId);
      expect(report).toEqual({ certificates: { resealed: 2, failed: 0 }, ranges: { resealed: 1, failed: 0 } });
      expect(await rotation.pending(organizationId)).toEqual({ certificates: 0, ranges: 0 });

      for (const [id, pfx, password] of [
        [sealedOld, 'pfx de 2026', 'clave 2026'],
        [sealedV2, 'pfx v2', 'clave v2'],
      ]) {
        const row = await stored('signing_certificates', id);
        expect(row.encryption_key_id).toBe('k2027');
        expect(CertificateVaultService.keyIdOf(row.encrypted_pfx)).toBe('k2027');
        expect(CertificateVaultService.keyIdOf(row.encrypted_password)).toBe('k2027');
        // Opens without the retired key: it can leave the configuration now.
        const withoutOld = vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: NEW, SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2027' });
        expect((await withoutOld.decrypt(row.encrypted_pfx)).toString('utf8')).toBe(pfx);
        expect((await withoutOld.decrypt(row.encrypted_password)).toString('utf8')).toBe(password);
      }
      const rangeRow = await stored('fiscal_document_ranges', caf);
      expect(rangeRow.encryption_key_id).toBe('k2027');
      expect((await after.decrypt(rangeRow.encrypted_secret)).toString('utf8')).toBe('<CAF/>');
      // What was already on the active key is not rewritten.
      expect((await stored('signing_certificates', current)).encrypted_pfx).toBe(untouched.encrypted_pfx);
    }));

  it('leaves a row it cannot open as it is, and says so', () =>
    db.asTenant(organizationId, async () => {
      const lost = vaultWith({ SIGNING_CERT_ENCRYPTION_KEY: 'una-clave-que-ya-nadie-tiene', SIGNING_CERT_ENCRYPTION_KEY_ID: 'k2020' });
      const sealed = await lost.encrypt('pfx perdido');
      const id = await certificate(sealed, await lost.encrypt('clave'), 'k2020');

      const report = await new SigningKeyRotationService(after, db.uow).rotate(organizationId);
      expect(report.certificates).toEqual({ resealed: 0, failed: 1 });
      const row = await stored('signing_certificates', id);
      expect(row.encrypted_pfx).toBe(sealed);
      expect(row.encryption_key_id).toBe('k2020');
      await db.admin.query(`DELETE FROM signing_certificates WHERE id = $1`, [id]);
    }));

  it('never overwrites a certificate replaced while it was being re-sealed', () =>
    db.asTenant(organizationId, async () => {
      const id = await certificate(await before.encrypt('pfx viejo'), await before.encrypt('clave vieja'), 'k2026');
      const replacement = await after.encrypt('pfx nuevo subido a mitad');
      const vault = after;
      // The upload lands between the rotation's read and its write.
      const racing = Object.create(vault) as CertificateVaultService;
      let raced = false;
      racing.decrypt = async (payload: string) => {
        if (!raced) {
          raced = true;
          await db.admin.query(`UPDATE signing_certificates SET encrypted_pfx = $2, encryption_key_id = 'k2027' WHERE id = $1`, [id, replacement]);
        }
        return vault.decrypt(payload);
      };

      const report = await new SigningKeyRotationService(racing, db.uow).rotate(organizationId);
      expect(report.certificates).toEqual({ resealed: 0, failed: 0 });
      expect((await stored('signing_certificates', id)).encrypted_pfx).toBe(replacement);
    }));
});
