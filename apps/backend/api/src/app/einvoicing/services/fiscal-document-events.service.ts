import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FiscalDocumentEvent, FiscalDocumentEventKind } from '../entities/fiscal-document-event.entity';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * What this tenant has declared ABOUT documents, whichever regime it files under.
 *
 * Reading the record is the same act in every market — the table is neutral and so is this — while
 * BUILDING and transmitting a declaration is its regime's (`fiscal-document-events.port.ts`). The door
 * used to read them through the Dominican service, so listing a tenant's declarations meant going
 * through one country's code.
 */
@Injectable()
export class FiscalDocumentEventsService {
  constructor(
    @InjectTenantRepository(FiscalDocumentEvent)
    private readonly events: Repository<FiscalDocumentEvent>,
  ) {}

  /** Everything this tenant has declared, newest first, optionally of one kind. */
  list(organizationId: string, kind?: FiscalDocumentEventKind): Promise<FiscalDocumentEvent[]> {
    return this.events.find({
      where: { organizationId, ...(kind ? { kind } : {}) },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  /** One declaration of this tenant, as it was recorded; null where there is none. */
  find(organizationId: string, id: string): Promise<FiscalDocumentEvent | null> {
    return this.events.findOne({ where: { organizationId, id } });
  }
}
