import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { OfflineTaxpayers, OfflineTaxpayersPort } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';

/** What a till asked for of the registry: a newer one to keep, or word that the one it has still serves. */
export interface OfflineTaxpayersView {
  /** The one the till says it has is the one in force: nothing to replace. */
  current: boolean;
  /** Null with `current`, and where no registry answers: the till then forgets the one it had. */
  taxpayers: OfflineTaxpayers | null;
}

/** The part of the registry of taxpayers a till keeps to serve a buyer who asks for their tax credit while it is cut off. */
@Injectable()
export class PosOfflineTaxpayersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly taxpayers: OfflineTaxpayersPort,
  ) {}

  /** @param have the version the till keeps, so half a megabyte is sent once a day and not once an hour. */
  async take(organizationId: string, have: number | null): Promise<OfflineTaxpayersView> {
    const country = (await organizationFiscalIdentity(this.dataSource.manager, organizationId))?.country;
    if (!country) return { current: false, taxpayers: null };
    if (have !== null && have === (await this.taxpayers.version(country))) return { current: true, taxpayers: null };
    return { current: false, taxpayers: await this.taxpayers.current(country) };
  }
}
