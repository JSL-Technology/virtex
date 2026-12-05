import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ExecutionContext, ForbiddenException, HttpStatus, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { COMPANY_UNAVAILABLE_REASONS, type CompanyAvailabilityContract } from '@virtex/shared/types';
import { IS_PUBLIC_KEY } from '../../security/decorators/public.decorator';
import { ALLOW_UNAVAILABLE_COMPANY_KEY, AllowUnavailableCompany } from '../../shared/tenancy/allow-unavailable-company.decorator';
import { MisdirectedRequestError } from '../../i18n/localized.exception';
import { CellStatus } from '../entities/cell.entity';
import { SubscriberOrganizationStatus } from '../entities/subscriber-organization.entity';
import { TenantStatus } from '../entities/tenant.entity';
import { availabilityOf, MOVING_RETRY_AFTER_SECONDS, refusalFor, type CompanyPlacement } from './company-availability';
import { CompanyPlacementGuard } from './company-placement.guard';
import type { CompanyPlacementReader } from './company-placement.reader';

/** Stand-ins for the route the guard reads metadata from; the reflector here is a plain map. */
const routeHandler = (): undefined => undefined;
class RouteController {}


/**
 * Whether a company can be served here, decided from the control plane (M5), and what a request to
 * one that cannot be served is answered with.
 */
describe('a company is served only where, and while, the control plane places it', () => {
  const placed = (overrides: Partial<CompanyPlacement> = {}): CompanyPlacement => ({
    legalEntityId: 'company-1',
    tenantId: 'tenant-1',
    tenantStatus: TenantStatus.ACTIVE,
    cellCode: 'primary',
    cellStatus: CellStatus.ACTIVE,
    subscriberOrganizationId: 'customer-1',
    organizationStatus: SubscriberOrganizationStatus.ACTIVE,
    ...overrides,
  });

  describe('availabilityOf', () => {
    it('serves an active tenant of an active customer in this cell, also while the cell drains', () => {
      expect(availabilityOf(placed(), 'primary')).toEqual({ available: true });
      // A draining cell takes no new tenants, and serves the ones it hosts until they move.
      expect(availabilityOf(placed({ cellStatus: CellStatus.DRAINING }), 'primary')).toEqual({ available: true });
    });

    it.each([
      ['an unknown company', null, 'unknown_company'],
      ['a company of another cell', placed({ cellCode: 'eu-1' }), 'other_cell'],
      ['a company of a closed cell', placed({ cellStatus: CellStatus.CLOSED }), 'cell_closed'],
      ['a closed customer', placed({ organizationStatus: SubscriberOrganizationStatus.CLOSED }), 'organization_closed'],
      ['a suspended customer', placed({ organizationStatus: SubscriberOrganizationStatus.SUSPENDED }), 'organization_suspended'],
      ['a closed tenant', placed({ tenantStatus: TenantStatus.CLOSED }), 'tenant_closed'],
      ['a suspended tenant', placed({ tenantStatus: TenantStatus.SUSPENDED }), 'tenant_suspended'],
      ['a tenant frozen to move', placed({ tenantStatus: TenantStatus.MOVING }), 'tenant_moving'],
    ])('refuses %s', (_case, placement, reason) => {
      expect(availabilityOf(placement as CompanyPlacement | null, 'primary')).toEqual({ available: false, reason });
    });

    it('names the widest cause: another cell before any state, the customer before its tenant', () => {
      expect(
        availabilityOf(placed({ cellCode: 'eu-1', tenantStatus: TenantStatus.SUSPENDED, organizationStatus: SubscriberOrganizationStatus.CLOSED }), 'primary')
          .reason,
      ).toBe('other_cell');
      expect(
        availabilityOf(placed({ tenantStatus: TenantStatus.MOVING, organizationStatus: SubscriberOrganizationStatus.SUSPENDED }), 'primary').reason,
      ).toBe('organization_suspended');
    });

    it('fails closed on a state it does not know: a new state in the database is refused, never served', () => {
      expect(availabilityOf(placed({ tenantStatus: 'READ_ONLY' as TenantStatus }), 'primary')).toEqual({ available: false, reason: 'tenant_suspended' });
      expect(availabilityOf(placed({ organizationStatus: 'ON_HOLD' as SubscriberOrganizationStatus }), 'primary')).toEqual({
        available: false,
        reason: 'organization_suspended',
      });
      expect(availabilityOf(placed({ cellStatus: 'MAINTENANCE' as CellStatus }), 'primary')).toEqual({ available: false, reason: 'cell_closed' });
    });
  });

  describe('refusalFor', () => {
    it('answers with the status that tells the truth, and a catalogue key for every reason', () => {
      const statuses = Object.fromEntries(COMPANY_UNAVAILABLE_REASONS.map((reason) => [reason, refusalFor(reason).getStatus()]));
      expect(statuses).toEqual({
        tenant_moving: HttpStatus.SERVICE_UNAVAILABLE,
        cell_closed: HttpStatus.SERVICE_UNAVAILABLE,
        other_cell: HttpStatus.MISDIRECTED,
        tenant_suspended: HttpStatus.FORBIDDEN,
        tenant_closed: HttpStatus.FORBIDDEN,
        organization_suspended: HttpStatus.FORBIDDEN,
        organization_closed: HttpStatus.FORBIDDEN,
        unknown_company: HttpStatus.FORBIDDEN,
      });
      for (const reason of COMPANY_UNAVAILABLE_REASONS) {
        expect(refusalFor(reason)).toMatchObject({ messageKey: `organizations.unavailable.${reason}` });
      }
    });

    it('every reason the contract can name is worded in the three languages', () => {
      // The contract and the catalogue are two lists; a reason added to one and not the other would
      // reach a person as a bare key.
      const catalogue = JSON.parse(
        readFileSync(join(__dirname, '../../../../../../../libs/shared/locales/src/base/organizations.json'), 'utf8'),
      ) as Record<string, Record<string, string>>;
      for (const reason of COMPANY_UNAVAILABLE_REASONS) {
        const entry = catalogue[`organizations.unavailable.${reason}`];
        expect({ reason, es: Boolean(entry?.['es']), en: Boolean(entry?.['en']), pt: Boolean(entry?.['pt']) }).toEqual({ reason, es: true, en: true, pt: true });
      }
    });
  });

  describe('CompanyPlacementGuard', () => {
    const metadata: Record<string, unknown> = {};
    const reflector = { getAllAndOverride: (key: string) => metadata[key] } as unknown as Reflector;
    let availability: CompanyAvailabilityContract = { available: true };
    const reader = { availabilityOf: jest.fn(async () => availability) } as unknown as CompanyPlacementReader;
    const guard = new CompanyPlacementGuard(reflector, reader);

    const headers: Record<string, string> = {};
    const context = (user: unknown, type = 'http'): ExecutionContext =>
      ({
        getType: () => type,
        getHandler: () => routeHandler,
        getClass: () => RouteController,
        switchToHttp: () => ({
          getRequest: () => ({ user, url: '/api/v1/chart-of-accounts' }),
          getResponse: () => ({ header: (name: string, value: string) => void (headers[name] = value) }),
        }),
      }) as unknown as ExecutionContext;

    const member = { id: 'user-1', organization: { id: 'company-1' } };

    beforeEach(() => {
      for (const key of Object.keys(metadata)) delete metadata[key];
      for (const key of Object.keys(headers)) delete headers[key];
      availability = { available: true };
      (reader.availabilityOf as jest.Mock).mockClear();
    });

    it('lets a company that can be served through', async () => {
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
      expect(reader.availabilityOf).toHaveBeenCalledWith('company-1');
    });

    it('refuses a suspended tenant with 403 and its reason', async () => {
      availability = { available: false, reason: 'tenant_suspended' };
      await expect(guard.canActivate(context(member))).rejects.toBeInstanceOf(ForbiddenException);
      await expect(guard.canActivate(context(member))).rejects.toMatchObject({ messageKey: 'organizations.unavailable.tenant_suspended' });
    });

    it('answers 503 with Retry-After while the tenant moves: a write accepted now would be lost', async () => {
      availability = { available: false, reason: 'tenant_moving' };
      await expect(guard.canActivate(context(member))).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(headers['Retry-After']).toBe(String(MOVING_RETRY_AFTER_SECONDS));
    });

    it('answers 421 for a company another cell hosts', async () => {
      availability = { available: false, reason: 'other_cell' };
      await expect(guard.canActivate(context(member))).rejects.toBeInstanceOf(MisdirectedRequestError);
      expect(headers['Retry-After']).toBeUndefined();
    });

    it('lets through what concerns the person rather than the company, and only what says so', async () => {
      availability = { available: false, reason: 'organization_suspended' };
      metadata[ALLOW_UNAVAILABLE_COMPANY_KEY] = 'The person signs out whatever state the company is in.';
      await expect(guard.canActivate(context(member))).resolves.toBe(true);
      expect(reader.availabilityOf).not.toHaveBeenCalled();
    });

    it('an exemption must say why', () => {
      expect(() => AllowUnavailableCompany('  ')).toThrow(/reason/);
    });

    it('does not run for public routes, outside HTTP, or without a company to place', async () => {
      availability = { available: false, reason: 'tenant_closed' };
      metadata[IS_PUBLIC_KEY] = true;
      await expect(guard.canActivate(context(undefined))).resolves.toBe(true);
      delete metadata[IS_PUBLIC_KEY];
      await expect(guard.canActivate(context(member, 'ws'))).resolves.toBe(true);
      await expect(guard.canActivate(context({ id: 'user-1' }))).resolves.toBe(true);
      expect(reader.availabilityOf).not.toHaveBeenCalled();
    });
  });
});
