import { createHash, createPrivateKey, randomUUID, webcrypto } from 'node:crypto';
import { EcfOfflineProfile, ecfSchemaName, signTillEcf } from '@virtex/shared/ecf';
import {
  OfflineSigningKit,
  createDeviceKeyPair,
  deviceKeyFingerprint,
  devicePublicKey,
  deviceVerificationCode,
  fromBase64,
  openSigningKey,
} from '@virtex/shared/offline-signing';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
  purgeFiscalRecords,
} from './common/database/testing/integration-db';
import { createTestTaxpayer, uniqueTestTaxId } from './common/database/testing/test-taxpayer';
import { testSigningCertificate } from './common/testing/test-signing-certificate';
import { IssuedFiscalNumbersRegistry } from './contracts/fiscal-records/issued-fiscal-numbers.registry';
import { DgiiOfflineIssuingService } from './einvoicing/regimes/do/dgii-offline-issuing.service';
import { DgiiSchemaValidatorService } from './einvoicing/regimes/do/dgii-schema-validator.service';
import { EcfSignerService } from './einvoicing/regimes/do/ecf-signer.service';
import { EcfValidatorService } from './einvoicing/regimes/do/ecf-validator.service';
import { CertificateVaultService } from './einvoicing/services/certificate-vault.service';
import { FiscalRangeService } from './einvoicing/services/fiscal-range.service';
import { OfflineSigningKitService } from './einvoicing/services/offline-signing-kit.service';
import { FiscalAdapterFactory } from './invoices/adapters/fiscal-adapter.factory';
import { PosIssuedFiscalNumbers } from './pos/issued-fiscal-numbers.source';
import { PosOfflineNumbersService } from './pos/pos-offline-numbers.service';
import { PosOfflinePolicyService } from './pos/pos-offline-policy.service';
import { PosSigningDevicesService } from './pos/pos-signing-devices.service';
import { organizationToday } from './organizations/contracts/fiscal-today.contract';

/**
 * R-05 (audit 2026-12-18): a till the company authorised gets what it needs to issue e-CF without
 * the server — the numbers, the company as its documents state it, and the signing key sealed for
 * that one device — and any other till gets none of it.
 *
 * Against PostgreSQL. Real: the policy, the devices, the ranges, the DGII's rules and XSD, the test
 * certificate, the sealing, and WebCrypto opening it as a browser would. Stood in for: the
 * certificate's storage and the audit trail, which have their own tests.
 */
describeWithDb('a till authorised to sign without the server (R-05)', () => {
  jest.setTimeout(120_000);

  const TILL = 'CAJA-1';
  const SUPERVISOR = randomUUID();
  const ADMIN = randomUUID();
  const POLICY = { signingEnabled: true, leaseHours: 48, consumerReserve: 5, taxpayerReserve: 2, paperReserve: 3 };

  let db: AppRoleHarness;
  let organizationId: string;
  let ranges: FiscalRangeService;
  let policies: PosOfflinePolicyService;
  let offline: PosOfflineNumbersService;
  let devices: PosSigningDevicesService;
  let audited: Array<{ entity: string; after: Record<string, unknown> }> = [];
  const vault = new CertificateVaultService({ get: () => 'clave-de-pruebas-suficientemente-larga' } as never);
  // The company's RNC is the suite's own, drawn for this run, and so is the certificate made for it:
  // the RNC of a file on disk was shared with two other suites, which then could not run at once
  // (`UQ_organizations_tax_id_country`).
  const RNC = uniqueTestTaxId('DO');
  const certificate = vault.parsePkcs12(
    testSigningCertificate({ country: 'DO', taxId: RNC, name: 'Emisor QA SRL', password: 'virtex-pruebas' }),
    'virtex-pruebas',
  );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    const issued = new IssuedFiscalNumbersRegistry();
    new PosIssuedFiscalNumbers(issued).onModuleInit();
    ranges = new FiscalRangeService(vault, issued);
    const issuing = new DgiiOfflineIssuingService(
      { endpointsFor: async () => ({ timbre: 'https://timbre.test/ecf', timbreConsumo: 'https://timbre.test/fc' }) } as never,
      new EcfValidatorService(),
      new DgiiSchemaValidatorService(),
      new EcfSignerService(),
    );
    const adapter = { offlineIssuing: issuing, loadCertificate: async () => certificate };
    const regimes = { forCountry: (country: string | null) => ((country ?? '').toUpperCase() === 'DO' ? adapter : null) };
    const audit = { recordChangesWithin: async (_manager: unknown, changes: typeof audited) => void audited.push(...changes) };
    const numbering = new FiscalAdapterFactory(ranges, db.uow);
    const kits = new OfflineSigningKitService(regimes as never, { assertReadyToSign: async () => undefined } as never);
    policies = new PosOfflinePolicyService(db.uow, numbering, kits, audit as never);
    offline = new PosOfflineNumbersService(
      db.uow,
      numbering,
      { paperIssuing: async () => ({ declarationRequired: true, covered: false, coveredUntil: null, termDays: 15 }) } as never,
      policies,
      kits,
      ranges,
    );
    devices = new PosSigningDevicesService(db.uow, policies, kits, offline, audit as never);
  });

  beforeEach(async () => {
    audited = [];
    ({ id: organizationId } = await createTestTaxpayer(db.admin, 'QA-Firma-Caja', { taxId: RNC }));
    await db.admin.query(
      `UPDATE organizations SET legal_name = 'Emisor QA SRL', address = 'Av. Winston Churchill 1',
              fiscal_profile = '{"tipoIngreso": "01"}' WHERE id = $1`,
      [organizationId],
    );
    const [{ today }] = await db.admin.query(`SELECT to_char(now() AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS today`);
    for (const documentType of ['B02', 'E31', 'E32']) {
      await db.uow.within(organizationId, () => db.uow.transaction((manager) =>
        ranges.register(manager, {
          organizationId, countryCode: 'DO', documentType, startsAt: 1, endsAt: 100, validUntil: `${Number(today.slice(0, 4)) + 1}-12-31`, today,
        }),
      ));
    }
    await openShift(TILL);
  });

  afterEach(async () => {
    await purgeFiscalRecords(
      db.admin,
      ['fiscal_reusable_numbers', 'pos_offline_numbers', 'pos_signing_leases', 'pos_signing_devices', 'pos_offline_policies', 'pos_shifts']
        .map((table) => [`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]] as [string, unknown[]])
        .concat([[`DELETE FROM organizations WHERE id = $1`, [organizationId]]]),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  const openShift = (terminalId: string) =>
    db.admin.query(`INSERT INTO pos_shifts (organization_id, "terminalId", "userId", "openingBalance") VALUES ($1, $2, $3, 0)`, [organizationId, terminalId, SUPERVISOR]);
  const enable = (over: Partial<typeof POLICY> = {}) => policies.save(organizationId, ADMIN, { ...POLICY, ...over });
  /** A browser that made itself a key and asked. */
  const newDevice = async (terminalId = TILL) => {
    const pair = await createDeviceKeyPair(webcrypto as never);
    const publicKey = await devicePublicKey(webcrypto as never, pair);
    const fingerprint = await deviceKeyFingerprint(webcrypto as never, publicKey);
    const state = await devices.request(organizationId, SUPERVISOR, { terminalId, publicKey, label: 'Mostrador' });
    return { pair, publicKey, fingerprint, id: state.device?.id as string, state };
  };
  const authorized = async (terminalId = TILL) => {
    const device = await newDevice(terminalId);
    await devices.authorize(organizationId, ADMIN, device.id, device.fingerprint);
    return device;
  };
  const kitFor = (deviceId: string, terminalId = TILL) => devices.kit(organizationId, SUPERVISOR, { terminalId, deviceId });
  const expireLeases = () =>
    db.admin.query(`UPDATE pos_signing_leases SET issued_at = now() - interval '3 days', expires_at = now() - interval '1 day' WHERE organization_id = $1`, [organizationId]);
  const typesOf = (numbers: Array<{ documentType: string }>) =>
    numbers.reduce<Record<string, number>>((count, { documentType }) => ({ ...count, [documentType]: (count[documentType] ?? 0) + 1 }), {});

  it('is turned on only for a company whose documents the DGII would take', () =>
    db.asTenant(organizationId, async () => {
      expect(await policies.view(organizationId)).toMatchObject({
        signingEnabled: false, supported: true, leaseHours: 72, documentTypes: { consumer: 'E32', taxpayer: 'E31', paper: 'B02' }, updatedAt: null,
      });

      await db.admin.query(`UPDATE organizations SET address = NULL WHERE id = $1`, [organizationId]);
      await expect(enable()).rejects.toMatchObject({ messageKey: 'pos.offline_signing.company_data_refused' });
      expect((await policies.view(organizationId)).signingEnabled).toBe(false);

      await db.admin.query(`UPDATE organizations SET address = 'Av. Winston Churchill 1' WHERE id = $1`, [organizationId]);
      expect(await enable()).toMatchObject({ ...POLICY, updatedAt: expect.any(String) });
      expect(audited).toEqual([expect.objectContaining({ entity: 'pos_offline_policies', after: POLICY })]);
    }));

  it('gives a device nothing until somebody compares its code and authorises it', () =>
    db.asTenant(organizationId, async () => {
      await expect(newDevice()).rejects.toMatchObject({ messageKey: 'pos.offline_signing.not_enabled' });
      await enable();
      const device = await newDevice();
      expect(device.state).toMatchObject({ available: true, device: { status: 'PENDING', verificationCode: deviceVerificationCode(device.fingerprint) } });

      await expect(kitFor(device.id)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_not_authorized' });
      const pending = await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id });
      expect(typesOf(pending.numbers)).toEqual({ B02: 3 });

      // Another browser asked in the meantime: the code that was compared is not this key's any more.
      const other = await newDevice();
      expect(other.id).toBe(device.id);
      await expect(devices.authorize(organizationId, ADMIN, device.id, device.fingerprint)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_changed' });
      const view = await devices.authorize(organizationId, ADMIN, other.id, other.fingerprint);
      expect(view).toMatchObject({ status: 'AUTHORIZED', label: 'Mostrador', numbersHeld: 0, leaseExpiresAt: null, canRetireNumbers: false });
      expect(audited.map(({ after }) => after['event']).filter(Boolean)).toEqual(['requested', 'requested', 'authorized']);
    }));

  it('refuses a key too weak to seal for', () =>
    db.asTenant(organizationId, async () => {
      await enable();
      const weak = await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['wrapKey', 'unwrapKey']);
      const publicKey = Buffer.from(await webcrypto.subtle.exportKey('spki', weak.publicKey)).toString('base64');
      await expect(devices.request(organizationId, SUPERVISOR, { terminalId: TILL, publicKey })).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_key_invalid' });
      await expect(devices.request(organizationId, SUPERVISOR, { terminalId: TILL, publicKey: 'bm8gZXMgdW5hIGNsYXZl' })).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_key_invalid' });
    }));

  it('hands the authorised device a kit only it can open, with which it signs a valid e-CF', () =>
    db.asTenant(organizationId, async () => {
      await enable();
      const device = await authorized();
      const kit = await kitFor(device.id);

      expect(kit).toMatchObject({ deviceId: device.id, terminalId: TILL, documentTypes: { consumer: 'E32', taxpayer: 'E31' } });
      expect(new Date(kit.expiresAt).getTime() - new Date(kit.issuedAt).getTime()).toBe(48 * 3_600_000);
      // None of the key's secret numbers is in it, in any of its fields. (Its modulus is: that is public, and in the certificate.)
      const secret = createPrivateKey(certificate.privateKeyPem).export({ format: 'jwk' });
      const delivered = [Buffer.from(JSON.stringify(kit)), ...[kit.certificate.der, kit.key.ciphertext, kit.key.wrappedKey].map((field) => Buffer.from(field, 'base64'))];
      for (const part of ['d', 'p', 'q', 'dp', 'dq', 'qi'] as const) {
        expect(delivered.some((bytes) => bytes.includes(Buffer.from(secret[part] as string, 'base64url')) || bytes.includes(secret[part] as string))).toBe(false);
      }
      const [lease] = await db.admin.query(`SELECT * FROM pos_signing_leases WHERE organization_id = $1`, [organizationId]);
      expect(lease).toMatchObject({ id: kit.leaseId, device_id: device.id, certificate_thumbprint: kit.certificate.thumbprint, issued_to: SUPERVISOR });
      expect(JSON.stringify(lease)).not.toContain(kit.key.ciphertext.slice(0, 40));
      expect(lease.issuer).toMatchObject({ emisor: { rnc: RNC, razonSocial: 'Emisor QA SRL' }, tipoIngresos: '01' });
      expect(lease.issuer).not.toHaveProperty('layouts');

      const key = await openSigningKey(webcrypto as never, kit, device.pair.privateKey);
      expect(key.extractable).toBe(false);
      const { numbers } = await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id });
      const number = numbers.find(({ documentType }) => documentType === 'E32');
      const signed = await signTillEcf(
        kit.profile as unknown as EcfOfflineProfile,
        {
          internalNumber: 'CAJA10001', fiscalNumber: number?.fiscalNumber as string, numberExpiresOn: number?.expiresOn ?? null, issuedAt: new Date(),
          buyerTaxId: null, buyerName: null,
          lines: [{ name: 'Café', quantity: 1, price: 100, taxRate: 0.18, tax: 18, isService: false }],
          settlement: [{ method: 'cash', amount: 118 }],
        },
        {
          certificate: kit.certificate.der,
          sign: async (data) => new Uint8Array(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data)),
          digest: async (data) => new Uint8Array(await webcrypto.subtle.digest('SHA-256', data)),
        },
      );
      expect(signed.xml).toContain(`<eNCF>${number?.fiscalNumber}</eNCF>`);
      expect(signed.verificationUrl).toContain('https://timbre.test/fc');
      expect(new EcfSignerService().securityCode(signed.xml)).toBe(signed.securityCode);
      expect(await new DgiiSchemaValidatorService().validate(signed.xml, ecfSchemaName('32'))).toEqual([]);
    }));

  it('opens for no other device, and not with its lease altered', () =>
    db.asTenant(organizationId, async () => {
      await enable();
      const device = await authorized();
      const kit = await kitFor(device.id);
      const stranger = await createDeviceKeyPair(webcrypto as never);
      await expect(openSigningKey(webcrypto as never, kit, stranger.privateKey)).rejects.toThrow();
      const longer: OfflineSigningKit = { ...kit, expiresAt: new Date(Date.now() + 365 * 86_400_000).toISOString() };
      await expect(openSigningKey(webcrypto as never, longer, device.pair.privateKey)).rejects.toThrow();
      expect(createHash('sha256').update(fromBase64(kit.certificate.der)).digest('hex')).toBe(kit.certificate.thumbprint);
    }));

  it('keeps the electronic numbers for the device, by the company’s policy, and tops them up once', () =>
    db.asTenant(organizationId, async () => {
      await enable();
      const device = await authorized();
      const view = await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id });
      expect(typesOf(view.numbers)).toEqual({ E32: 5, E31: 2, B02: 3 });
      expect(view.targets).toEqual([{ documentType: 'E32', count: 5 }, { documentType: 'E31', count: 2 }, { documentType: 'B02', count: 3 }]);
      expect((await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id })).numbers).toEqual(view.numbers);

      // Whoever else uses the terminal's name sees the paper ones only; a till from before, too.
      expect(typesOf((await offline.held(organizationId, TILL)).numbers)).toEqual({ B02: 3 });
      expect(typesOf((await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, count: 4 })).numbers)).toEqual({ B02: 4 });
      expect((await devices.list(organizationId))[0]).toMatchObject({ numbersHeld: 7, canRetireNumbers: false });
    }));

  it('takes back the numbers a till erased, and issues them again, as many times as it happens', () =>
    db.asTenant(organizationId, async () => {
      await enable({ consumerReserve: 2, taxpayerReserve: 0 });
      const device = await authorized();
      const reserve = () => offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id });
      const electronic = async () => (await reserve()).numbers.filter(({ documentType }) => documentType === 'E32').map(({ fiscalNumber }) => fiscalNumber);
      const first = await electronic();
      expect(first).toEqual(['E320000000001', 'E320000000002']);

      expect(await offline.release(organizationId, 'OTRA-CAJA', first)).toEqual({ released: 0 });
      // The second time was where the number was lost: it had a row already, and was ignored.
      for (let round = 0; round < 3; round += 1) {
        expect(await offline.release(organizationId, TILL, first)).toEqual({ released: 2 });
        expect(await electronic()).toEqual(first);
      }
    }));

  it('replaces a terminal’s device, and gives up its numbers only once it cannot sign any more', () =>
    db.asTenant(organizationId, async () => {
      await enable({ consumerReserve: 2, taxpayerReserve: 0, paperReserve: 0 });
      const lost = await authorized();
      await kitFor(lost.id);
      const held = (await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: lost.id })).numbers;
      const replacement = await authorized();

      await expect(kitFor(lost.id)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_not_authorized' });
      await expect(devices.request(organizationId, SUPERVISOR, { terminalId: TILL, publicKey: lost.publicKey })).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_revoked' });
      // It may be selling somewhere without connection: its lease has not ended.
      await expect(devices.retireNumbers(organizationId, ADMIN, lost.id)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_may_still_sign' });
      await expireLeases();
      expect((await devices.list(organizationId)).find(({ id }) => id === lost.id)).toMatchObject({ status: 'REVOKED', numbersHeld: 2, canRetireNumbers: true });
      expect(await devices.retireNumbers(organizationId, ADMIN, lost.id)).toMatchObject({ numbersHeld: 0, canRetireNumbers: false });

      // Nobody else ever gets them: the device may have signed under any of them.
      const fresh = (await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: replacement.id })).numbers;
      expect(fresh.map(({ fiscalNumber }) => fiscalNumber)).toEqual(['E320000000003', 'E320000000004']);

      // The lost till turned up with a sale: its number is taken back, unless the DGII was told it is void.
      const [found, voided] = held.map(({ fiscalNumber }) => fiscalNumber);
      const today = await organizationToday(db.admin.manager, organizationId);
      const claimed = await db.uow.transaction((manager) => offline.claim(manager, organizationId, TILL, found, today, lost.id));
      expect(claimed.retiredAt).toBeNull();
      await db.admin.query(`UPDATE fiscal_reusable_numbers SET voided_at = now() WHERE organization_id = $1 AND fiscal_number = $2`, [organizationId, voided]);
      await expect(db.uow.transaction((manager) => offline.claim(manager, organizationId, TILL, voided, today, lost.id))).rejects.toMatchObject({ messageKey: 'pos.offline_number_voided' });
    }));

  it('stops at once when the company turns it off or revokes the device', () =>
    db.asTenant(organizationId, async () => {
      await enable();
      const device = await authorized();
      await kitFor(device.id);
      await enable({ signingEnabled: false });
      await expect(kitFor(device.id)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.not_enabled' });
      expect(typesOf((await offline.reserve(organizationId, SUPERVISOR, { terminalId: TILL, deviceId: device.id })).numbers)).toEqual({ B02: 3 });

      await enable();
      const revoked = await devices.revoke(organizationId, ADMIN, device.id, ' La caja fue robada ');
      expect(revoked).toMatchObject({ status: 'REVOKED', revokeReason: 'La caja fue robada' });
      await expect(kitFor(device.id)).rejects.toMatchObject({ messageKey: 'pos.offline_signing.device_not_authorized' });
      expect((await devices.state(organizationId, TILL, device.fingerprint)).device).toMatchObject({ status: 'REVOKED', revokeReason: 'La caja fue robada' });
    }));
});
