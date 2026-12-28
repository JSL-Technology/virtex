import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { UserPreferenceKey } from '@virtex/shared/types';

import { BadRequestError } from '../../i18n/localized.exception';
import { VersionedConflict, VersionedDocuments, VersionedRead, VersionedWrite } from '../../shared/database/versioned-documents';
import { UserPreference } from './user-preference.entity';

/** An arrangement is a few hundred bytes. This is the ceiling for something that is not one. */
export const MAX_PREFERENCE_BYTES = 32_768;

/** How each person has arranged their screens, per company. */
@Injectable()
export class UserPreferencesService {
  private readonly documents = new VersionedDocuments('user_preferences', ['user_id', 'organization_id', 'key']);

  constructor(
    @InjectRepository(UserPreference)
    private readonly repository: Repository<UserPreference>,
  ) {}

  read(userId: string, organizationId: string, key: UserPreferenceKey): Promise<VersionedRead | null> {
    return this.documents.read(this.repository, { user_id: userId, organization_id: organizationId, key });
  }

  async write(
    userId: string,
    organizationId: string,
    key: UserPreferenceKey,
    write: VersionedWrite,
  ): Promise<VersionedRead | VersionedConflict> {
    if (Buffer.byteLength(JSON.stringify(write.payload)) > MAX_PREFERENCE_BYTES) {
      throw new BadRequestError('users.preference_too_large', undefined, 'PREFERENCE_TOO_LARGE');
    }
    return this.documents.write(this.repository, { user_id: userId, organization_id: organizationId, key }, write);
  }

  /** Back to the default: there is nothing of the person's own any more. */
  forget(userId: string, organizationId: string, key: UserPreferenceKey): Promise<void> {
    return this.documents.forget(this.repository, { user_id: userId, organization_id: organizationId, key });
  }
}
