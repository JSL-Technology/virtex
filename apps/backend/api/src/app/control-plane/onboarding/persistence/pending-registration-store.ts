import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';
import { wholeSeconds } from '../../../common/dates';
import { PendingRegistrationStatus } from '../entities/pending-registration.entity';
import type { TaxpayerKindValue } from '../../../markets';

/** What a signup gives, kept until its payment confirms it. */
export interface PendingApplicant {
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  phoneVerified: boolean;
  passwordHash: string;
  organizationName: string;
  taxId: string | null;
  taxpayerKind: TaxpayerKindValue | null;
  fiscalProfile: Record<string, string> | null;
  industry: string | null;
  companySize: string | null;
  address: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  city: string | null;
  localityCode: string | null;
  state: string | null;
  postalCode: string | null;
  countryCode: string;
  planSlug: string;
  termsVersion: string | null;
  privacyVersion: string | null;
  termsAcceptedAt: Date | null;
  termsAcceptedIp: string | null;
  termsAcceptedUserAgent: string | null;
}

/** A signup awaiting its payment, as it was opened. */
export interface OpenedRegistration {
  id: string;
  expiresAt: Date;
}

/** A signup held by the transaction that claimed it. */
export interface ClaimedRegistration extends PendingApplicant {
  id: string;
  status: PendingRegistrationStatus;
  /** The company it produced, once completed. */
  organizationId: string | null;
  expiresAt: Date;
}

/**
 * What a paid signup that could not be materialised leaves to undo.
 *
 *   - `recorded`: it was awaiting payment and is now failed; its charge is to be undone and the
 *     applicant told, at `addressee`.
 *   - `settled`: it was completed, or is gone and a company holds its subscription; nothing to undo.
 *   - `already_failed`: its failure was recorded, and undone, before.
 *   - `absent`: there is no signup and no company holds the subscription; a charge with nothing
 *     behind it, to be undone.
 */
export type RegistrationFailure =
  | { outcome: 'recorded'; addressee: { email: string; firstName: string } }
  | { outcome: 'settled' | 'already_failed' | 'absent' };

/** What the hourly sweep removed, and how many paid signups wait for somebody. */
export interface PurgedRegistrations {
  abandoned: number;
  settled: number;
  stranded: number;
}

/**
 * The one way into `pending_registrations` (`PendingRegistrationRowSecurity1790202100000`).
 *
 * A signup belongs to no company or person of the product yet, so no policy can tell whose it is:
 * the application reaches it only through bounded functions, each keyed by the registration's id,
 * an unguessable uuid only its applicant and the payment provider hold. This version's connections
 * have no policy of their own on the table.
 */
@Injectable()
export class PendingRegistrationStore {
  constructor(private readonly db: TenantUnitOfWork) {}

  /** Stores a signup awaiting payment, for `ttlMs`. */
  async open(applicant: PendingApplicant, ttlMs: number): Promise<OpenedRegistration> {
    const [opened] = (await this.db.query(`SELECT * FROM public.pending_registration_open($1::jsonb, $2)`, [
      JSON.stringify(applicant),
      wholeSeconds(ttlMs),
    ])) as Array<{ id: string; expires_at: Date }>;
    return { id: opened.id, expiresAt: new Date(opened.expires_at) };
  }

  /** Records the checkout opened for a signup still awaiting payment; refuses any other. */
  async attachCheckout(id: string, checkoutSessionId: string): Promise<void> {
    await this.db.query(`SELECT public.pending_registration_attach_checkout($1, $2)`, [id, checkoutSessionId]);
  }

  /**
   * The signup, held until `manager`'s transaction ends: a second completion of the same signup
   * waits for this one and then finds the company it made. Called outside a transaction it would
   * hold nothing, so it takes the transaction's manager.
   */
  async claim(manager: EntityManager, id: string): Promise<ClaimedRegistration | null> {
    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('A pending registration is claimed inside the transaction that materialises it.');
    }
    const [row] = (await manager.query(`SELECT * FROM public.pending_registration_claim($1)`, [id])) as ClaimedRow[];
    return row ? claimed(row) : null;
  }

  /** Marks a signup awaiting payment as completed by the company it produced, in `manager`'s transaction. */
  async complete(manager: EntityManager, id: string, organizationId: string): Promise<void> {
    await manager.query(`SELECT public.pending_registration_complete($1, $2)`, [id, organizationId]);
  }

  /** Records that a paid signup could not be materialised, and says what is left to undo. */
  async fail(id: string, reason: string, subscriptionId: string | null): Promise<RegistrationFailure> {
    const [row] = (await this.db.query(`SELECT * FROM public.pending_registration_fail($1, $2, $3)`, [id, reason, subscriptionId])) as Array<{
      outcome: RegistrationFailure['outcome'];
      email: string | null;
      first_name: string | null;
    }>;
    if (row.outcome === 'recorded') {
      return { outcome: 'recorded', addressee: { email: row.email as string, firstName: row.first_name as string } };
    }
    return { outcome: row.outcome };
  }

  /** Removes the signups whose personal data no longer serves a purpose. */
  async purge(): Promise<PurgedRegistrations> {
    const [purged] = (await this.db.query(`SELECT * FROM public.pending_registrations_purge()`)) as PurgedRegistrations[];
    return purged;
  }
}

interface ClaimedRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  phone_verified: boolean;
  password_hash: string;
  organization_name: string;
  tax_id: string | null;
  taxpayer_kind: TaxpayerKindValue | null;
  fiscal_profile: Record<string, string> | null;
  industry: string | null;
  company_size: string | null;
  address: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_district: string | null;
  city: string | null;
  locality_code: string | null;
  state: string | null;
  postal_code: string | null;
  country_code: string;
  plan_slug: string;
  terms_version: string | null;
  privacy_version: string | null;
  terms_accepted_at: Date | null;
  terms_accepted_ip: string | null;
  terms_accepted_user_agent: string | null;
  status: PendingRegistrationStatus;
  organization_id: string | null;
  expires_at: Date;
}

function claimed(row: ClaimedRow): ClaimedRegistration {
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    phoneVerified: row.phone_verified,
    passwordHash: row.password_hash,
    organizationName: row.organization_name,
    taxId: row.tax_id,
    taxpayerKind: row.taxpayer_kind,
    fiscalProfile: row.fiscal_profile,
    industry: row.industry,
    companySize: row.company_size,
    address: row.address,
    addressNumber: row.address_number,
    addressComplement: row.address_complement,
    addressDistrict: row.address_district,
    city: row.city,
    localityCode: row.locality_code,
    state: row.state,
    postalCode: row.postal_code,
    countryCode: row.country_code,
    planSlug: row.plan_slug,
    termsVersion: row.terms_version,
    privacyVersion: row.privacy_version,
    termsAcceptedAt: row.terms_accepted_at ? new Date(row.terms_accepted_at) : null,
    termsAcceptedIp: row.terms_accepted_ip,
    termsAcceptedUserAgent: row.terms_accepted_user_agent,
    status: row.status,
    organizationId: row.organization_id,
    expiresAt: new Date(row.expires_at),
  };
}
