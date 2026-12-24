import type { DataSource } from 'typeorm';
import { OrganizationSettings } from '../entities/organization-settings.entity';
import { OrgSettingsService } from '../services/org-settings.service';

/** The real company settings over a test database, for another module's integration tests. */
export function orgSettingsFor(dataSource: DataSource): OrgSettingsService {
  return new OrgSettingsService(dataSource.getRepository(OrganizationSettings));
}
