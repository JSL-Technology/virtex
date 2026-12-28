import { Injectable } from '@nestjs/common';
import type { RecordDestinationType, DuplicateEntityType, Permission } from '@virtex/shared/types';

export interface DuplicateRecord {
  id: string;
  name: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  /** A product's SKU, or any code the owner uses. */
  code?: string | null;
  barcode?: string | null;
}

export interface DuplicateSource {
  type: DuplicateEntityType;
  /** Needed to see this type's suggestions. */
  viewPermission: Permission;
  /** Needed to decide on them. */
  editPermission: Permission;
  /** Active records, a page at a time, in a stable order. */
  records(organizationId: string, offset: number, limit: number): Promise<DuplicateRecord[]>;
  /** What one of its records is, for the client to open it. */
  readonly destination: RecordDestinationType;
}

@Injectable()
export class DuplicateSourceRegistry {
  private readonly sources = new Map<DuplicateEntityType, DuplicateSource>();

  register(source: DuplicateSource): void {
    this.sources.set(source.type, source);
  }

  get(type: DuplicateEntityType): DuplicateSource | undefined {
    return this.sources.get(type);
  }

  all(): DuplicateSource[] {
    return [...this.sources.values()].sort((a, b) => a.type.localeCompare(b.type));
  }
}
