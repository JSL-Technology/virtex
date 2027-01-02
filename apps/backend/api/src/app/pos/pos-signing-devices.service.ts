import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { OfflineSigningKit, deviceVerificationCode } from '@virtex/shared/offline-signing';
import { EntityManager } from 'typeorm';
import { ChangeAuditPort, TransactionalChange } from '../contracts/audit/access-audit.contract';
import { OfflineSigningKitService } from '../einvoicing/services/offline-signing-kit.service';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { personDisplayNames } from '../users/contracts/person-names.contract';
import type { OfflineSigningKitDto, RequestSigningDeviceDto } from './dto/offline-signing.dto';
import { PosShift, PosShiftStatus } from './entities/pos-shift.entity';
import { PosSigningDevice, PosSigningDeviceStatus } from './entities/pos-signing-device.entity';
import { PosSigningLease } from './entities/pos-signing-lease.entity';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';
import { PosOfflinePolicyService } from './pos-offline-policy.service';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** How many revoked devices the administrator's list keeps showing. */
const REVOKED_SHOWN = 20;

/** A device as the person who authorises it sees it. */
export interface SigningDeviceView {
  id: string;
  terminalId: string;
  label: string | null;
  branch: { id: string; code: string; name: string } | null;
  status: PosSigningDeviceStatus;
  fingerprint: string;
  /** What both screens show, to compare before authorising. */
  verificationCode: string;
  requestedAt: string;
  requestedBy: string | null;
  authorizedAt: string | null;
  authorizedBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  /** Until when it can sign without asking again; null when it was never handed the key. */
  leaseExpiresAt: string | null;
  /** Electronic numbers it holds that no sale has used. */
  numbersHeld: number;
  /** Its numbers may be given up for lost: it was revoked and can no longer sign. */
  canRetireNumbers: boolean;
}

/** Where a terminal stands, as its own screen needs it. */
export interface TerminalSigningState {
  /** The company lets authorised tills sign without the server, in a market that allows it. */
  available: boolean;
  leaseHours: number;
  /** The device whose key the till named; null when it has not asked, or its key is not known. */
  device: Pick<SigningDeviceView, 'id' | 'status' | 'verificationCode' | 'requestedAt' | 'authorizedAt' | 'revokedAt' | 'revokeReason'> | null;
}

/**
 * The devices the company lets sign without the server, from the request to the key they are handed
 * (R-05).
 *
 * The steps are kept apart on purpose. A supervisor at the till asks; someone who may touch the
 * company's fiscal credentials, and proves again who they are, authorises that one device after
 * comparing a code shown on both screens; and only then, each time and for a while, the till gets
 * the key, sealed for that device. Every delivery leaves a lease. Revoking stops the next one, and
 * the lease bounds how long the last one is worth.
 */
@Injectable()
export class PosSigningDevicesService {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly policies: PosOfflinePolicyService,
    private readonly kits: OfflineSigningKitService,
    private readonly numbers: PosOfflineNumbersService,
    private readonly audit: ChangeAuditPort,
  ) {}

  async state(organizationId: string, terminalId: string, fingerprint: string | null): Promise<TerminalSigningState> {
    const { manager } = this.db;
    const [policy, country] = await Promise.all([this.policies.policyOf(manager, organizationId), this.policies.countryOf(manager, organizationId)]);
    const device = fingerprint
      ? await manager.findOne(PosSigningDevice, { where: { organizationId, terminalId, keyFingerprint: fingerprint } })
      : null;
    return {
      available: policy.signingEnabled && this.kits.supports(country),
      leaseHours: policy.leaseHours,
      device: device && {
        id: device.id,
        status: device.status,
        verificationCode: deviceVerificationCode(device.keyFingerprint),
        requestedAt: device.requestedAt.toISOString(),
        authorizedAt: device.authorizedAt?.toISOString() ?? null,
        revokedAt: device.revokedAt?.toISOString() ?? null,
        revokeReason: device.revokeReason ?? null,
      },
    };
  }

  /**
   * A device asks. Asking again with the same key changes nothing; asking with another replaces the
   * request the terminal had pending, whose key the device no longer has.
   */
  async request(organizationId: string, actorUserId: string, dto: RequestSigningDeviceDto): Promise<TerminalSigningState> {
    const key = this.kits.inspectDeviceKey(dto.publicKey);
    await this.db.transaction(async (manager) => {
      await this.assertAvailable(manager, organizationId);
      const known = await manager.findOne(PosSigningDevice, { where: { organizationId, keyFingerprint: key.fingerprint } });
      if (known?.status === PosSigningDeviceStatus.REVOKED) throw new ConflictError('pos.offline_signing.device_revoked');
      if (known && known.terminalId !== dto.terminalId) throw new ConflictError('pos.offline_signing.device_of_another_terminal', { terminal: known.terminalId });
      if (known) return;

      const shift = await this.openShift(manager, organizationId, dto.terminalId);
      const asked = {
        label: dto.label?.trim() || null,
        branchId: shift?.branchId ?? null,
        publicKey: key.publicKey,
        keyFingerprint: key.fingerprint,
        requestedBy: actorUserId,
        requestedAt: new Date(),
      };
      const pending = await this.lockDevice(manager, organizationId, { terminalId: dto.terminalId, status: PosSigningDeviceStatus.PENDING });
      const device = await manager.save(
        pending ? Object.assign(pending, asked) : manager.create(PosSigningDevice, { organizationId, terminalId: dto.terminalId, status: PosSigningDeviceStatus.PENDING, ...asked }),
      );
      await this.record(manager, device, actorUserId, pending ? 'UPDATE' : 'CREATE', 'requested');
    });
    return this.state(organizationId, dto.terminalId, key.fingerprint);
  }

  /** The company's devices: those waiting, those authorised, and the last ones revoked. */
  async list(organizationId: string): Promise<SigningDeviceView[]> {
    const { manager } = this.db;
    const find = (status: PosSigningDeviceStatus, take?: number) =>
      manager.find(PosSigningDevice, {
        where: { organizationId, status },
        relations: { branch: true },
        order: status === PosSigningDeviceStatus.REVOKED ? { revokedAt: 'DESC' } : { terminalId: 'ASC' },
        take,
      });
    const devices = (
      await Promise.all([
        find(PosSigningDeviceStatus.PENDING),
        find(PosSigningDeviceStatus.AUTHORIZED),
        find(PosSigningDeviceStatus.REVOKED, REVOKED_SHOWN),
      ])
    ).flat();
    return this.viewsOf(manager, organizationId, devices);
  }

  /**
   * Let a device sign. It must still hold the key whose code was compared: a request replaced in
   * the meantime is another device's. The terminal's previous device, if any, stops being it.
   */
  async authorize(organizationId: string, actorUserId: string, id: string, fingerprint: string): Promise<SigningDeviceView> {
    return this.db.transaction(async (manager) => {
      await this.assertAvailable(manager, organizationId);
      const device = await this.lockDevice(manager, organizationId, { id });
      if (!device) throw new NotFoundError('pos.offline_signing.device_not_found');
      if (device.keyFingerprint !== fingerprint) throw new ConflictError('pos.offline_signing.device_changed');
      if (device.status === PosSigningDeviceStatus.REVOKED) throw new ConflictError('pos.offline_signing.device_revoked');
      if (device.status === PosSigningDeviceStatus.PENDING) {
        const previous = await this.lockDevice(manager, organizationId, { terminalId: device.terminalId, status: PosSigningDeviceStatus.AUTHORIZED });
        if (previous) await this.withdraw(manager, previous, actorUserId, null);
        device.status = PosSigningDeviceStatus.AUTHORIZED;
        device.authorizedBy = actorUserId;
        device.authorizedAt = new Date();
        await manager.save(device);
        await this.record(manager, device, actorUserId, 'UPDATE', 'authorized');
      }
      return this.viewOf(manager, organizationId, id);
    });
  }

  /** Stop delivering the key to a device. What it was already handed is worth until its lease ends. */
  async revoke(organizationId: string, actorUserId: string, id: string, reason: string): Promise<SigningDeviceView> {
    return this.db.transaction(async (manager) => {
      const device = await this.lockDevice(manager, organizationId, { id });
      if (!device) throw new NotFoundError('pos.offline_signing.device_not_found');
      if (device.status !== PosSigningDeviceStatus.REVOKED) await this.withdraw(manager, device, actorUserId, reason.trim());
      return this.viewOf(manager, organizationId, id);
    });
  }

  /**
   * Give up for lost the electronic numbers of a device that will not come back: they are never
   * issued, and appear among the ones the company may declare void. Only once it cannot sign any
   * more — revoked, and past the end of its last lease.
   */
  async retireNumbers(organizationId: string, actorUserId: string, id: string): Promise<SigningDeviceView> {
    return this.db.transaction(async (manager) => {
      const device = await this.lockDevice(manager, organizationId, { id });
      if (!device) throw new NotFoundError('pos.offline_signing.device_not_found');
      const leaseEnd = (await this.leaseEnds(manager, organizationId, [id])).get(id) ?? null;
      if (!mayRetire(device, leaseEnd)) throw new ConflictError('pos.offline_signing.device_may_still_sign');
      const retired = await this.numbers.retire(manager, organizationId, id);
      if (retired > 0) {
        await this.audit.recordChangesWithin(manager, [
          {
            userId: actorUserId,
            organizationId,
            entity: 'pos_signing_devices',
            entityId: id,
            action: 'UPDATE',
            before: null,
            after: { event: 'numbers-retired', name: device.terminalId, numbers: retired },
          },
        ]);
      }
      return this.viewOf(manager, organizationId, id);
    });
  }

  /**
   * The signing kit for a till that may have it: its device authorised, for the terminal it says it
   * is, with a shift open. Whoever else asked would receive something they cannot open.
   */
  async kit(organizationId: string, actorUserId: string, dto: OfflineSigningKitDto): Promise<OfflineSigningKit> {
    return this.db.transaction(async (manager) => {
      const { policy, country } = await this.assertAvailable(manager, organizationId);
      const device = await this.authorizedDevice(manager, organizationId, dto.terminalId, dto.deviceId);
      if (!device) throw new ForbiddenError('pos.offline_signing.device_not_authorized');
      if (!(await this.openShift(manager, organizationId, dto.terminalId))) throw new BadRequestError('pos.no_open_shift');
      const { kit, issuer } = await this.kits.issue(manager, {
        organizationId,
        countryCode: country,
        leaseId: randomUUID(),
        deviceId: device.id,
        terminalId: device.terminalId,
        devicePublicKey: device.publicKey,
        issuedAt: new Date(),
        leaseHours: policy.leaseHours,
        documentTypes: this.policies.electronicTypes(country),
      });
      const lease = manager.create(PosSigningLease, {
        id: kit.leaseId,
        organizationId,
        deviceId: device.id,
        format: kit.format,
        certificateThumbprint: kit.certificate.thumbprint,
        issuer: { ...issuer },
        issuedTo: actorUserId,
        issuedAt: new Date(kit.issuedAt),
        expiresAt: new Date(kit.expiresAt),
      });
      await manager.save(lease);
      return kit;
    });
  }

  private authorizedDevice(manager: EntityManager, organizationId: string, terminalId: string, id: string): Promise<PosSigningDevice | null> {
    return manager.findOne(PosSigningDevice, { where: { id, organizationId, terminalId, status: PosSigningDeviceStatus.AUTHORIZED } });
  }

  private async assertAvailable(manager: EntityManager, organizationId: string) {
    const policy = await this.policies.policyOf(manager, organizationId);
    const country = await this.policies.countryOf(manager, organizationId);
    if (!policy.signingEnabled || !country || !this.kits.supports(country)) throw new BadRequestError('pos.offline_signing.not_enabled');
    return { policy, country };
  }

  private async withdraw(manager: EntityManager, device: PosSigningDevice, actorUserId: string, reason: string | null): Promise<void> {
    device.status = PosSigningDeviceStatus.REVOKED;
    device.revokedBy = actorUserId;
    device.revokedAt = new Date();
    device.revokeReason = reason;
    await manager.save(device);
    await this.record(manager, device, actorUserId, 'UPDATE', reason === null ? 'replaced' : 'revoked');
  }

  private record(manager: EntityManager, device: PosSigningDevice, userId: string, action: TransactionalChange['action'], event: string): Promise<void> {
    return this.audit.recordChangesWithin(manager, [
      {
        userId,
        organizationId: device.organizationId,
        entity: 'pos_signing_devices',
        entityId: device.id,
        action,
        before: null,
        after: {
          event,
          name: device.terminalId,
          status: device.status,
          fingerprint: device.keyFingerprint,
          ...(device.revokeReason ? { reason: device.revokeReason } : {}),
        },
      },
    ]);
  }

  private lockDevice(
    manager: EntityManager,
    organizationId: string,
    where: { id?: string; terminalId?: string; status?: PosSigningDeviceStatus },
  ): Promise<PosSigningDevice | null> {
    return manager.findOne(PosSigningDevice, { where: { organizationId, ...where }, lock: { mode: 'pessimistic_write' } });
  }

  private openShift(manager: EntityManager, organizationId: string, terminalId: string): Promise<PosShift | null> {
    return manager.findOne(PosShift, { where: { organizationId, terminalId, status: PosShiftStatus.OPEN }, select: ['id', 'branchId'] });
  }

  private async leaseEnds(manager: EntityManager, organizationId: string, deviceIds: string[]): Promise<Map<string, Date>> {
    if (deviceIds.length === 0) return new Map();
    const rows: Array<{ device_id: string; expires_at: Date }> = await manager.query(
      `SELECT "device_id", max("expires_at") AS "expires_at" FROM "pos_signing_leases"
        WHERE "organization_id" = $1 AND "device_id" = ANY($2::uuid[]) GROUP BY "device_id"`,
      [organizationId, deviceIds],
    );
    return new Map(rows.map((row) => [row.device_id, new Date(row.expires_at)]));
  }

  private async viewOf(manager: EntityManager, organizationId: string, id: string): Promise<SigningDeviceView> {
    const devices = await manager.find(PosSigningDevice, { where: { organizationId, id }, relations: { branch: true } });
    return (await this.viewsOf(manager, organizationId, devices))[0];
  }

  private async viewsOf(manager: EntityManager, organizationId: string, devices: PosSigningDevice[]): Promise<SigningDeviceView[]> {
    const ids = devices.map((device) => device.id);
    const people = devices.flatMap((device) => [device.requestedBy, device.authorizedBy, device.revokedBy]).filter((id): id is string => !!id);
    const [leases, held, names] = await Promise.all([
      this.leaseEnds(manager, organizationId, ids),
      this.numbers.heldByDevice(manager, organizationId, ids),
      personDisplayNames(manager, people),
    ]);
    const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null);
    return devices.map((device) => {
      const leaseEnd = leases.get(device.id) ?? null;
      const numbersHeld = held.get(device.id) ?? 0;
      return {
        id: device.id,
        terminalId: device.terminalId,
        label: device.label ?? null,
        branch: device.branch ? { id: device.branch.id, code: device.branch.code, name: device.branch.name } : null,
        status: device.status,
        fingerprint: device.keyFingerprint,
        verificationCode: deviceVerificationCode(device.keyFingerprint),
        requestedAt: device.requestedAt.toISOString(),
        requestedBy: nameOf(device.requestedBy),
        authorizedAt: device.authorizedAt?.toISOString() ?? null,
        authorizedBy: nameOf(device.authorizedBy),
        revokedAt: device.revokedAt?.toISOString() ?? null,
        revokedBy: nameOf(device.revokedBy),
        revokeReason: device.revokeReason ?? null,
        leaseExpiresAt: leaseEnd?.toISOString() ?? null,
        numbersHeld,
        canRetireNumbers: numbersHeld > 0 && mayRetire(device, leaseEnd),
      };
    });
  }
}

/** A revoked device whose last lease has ended can sign nothing new. */
function mayRetire(device: PosSigningDevice, leaseEnd: Date | null): boolean {
  return device.status === PosSigningDeviceStatus.REVOKED && (!leaseEnd || leaseEnd.getTime() <= Date.now());
}
