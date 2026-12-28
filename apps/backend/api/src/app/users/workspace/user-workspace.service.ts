import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { UserWorkspace } from './user-workspace.entity';
import { VersionedConflict, VersionedDocuments, VersionedRead, VersionedWrite } from '../../shared/database/versioned-documents';

/** Lo que el cliente manda al guardar. */
export type WorkspaceWrite = VersionedWrite;
/** Lo que el servidor devuelve. */
export type WorkspaceRead = VersionedRead;
/** Una escritura rechazada porque otro equipo escribió entremedias: el cliente une los dos conjuntos. */
export type WorkspaceConflict = VersionedConflict;

/** Las pestañas de una persona en una empresa. Cómo se guardan sin pisarse está en `VersionedDocuments`. */
@Injectable()
export class UserWorkspaceService {
  private readonly documents = new VersionedDocuments('user_workspaces', ['user_id', 'organization_id']);

  constructor(
    @InjectRepository(UserWorkspace)
    private readonly repository: Repository<UserWorkspace>,
  ) {}

  read(userId: string, organizationId: string): Promise<WorkspaceRead | null> {
    return this.documents.read(this.repository, { user_id: userId, organization_id: organizationId });
  }

  write(userId: string, organizationId: string, write: WorkspaceWrite): Promise<WorkspaceRead | WorkspaceConflict> {
    return this.documents.write(this.repository, { user_id: userId, organization_id: organizationId }, write);
  }

  /** Olvida el espacio de trabajo. Lo usa «no recordar mis pestañas». */
  forget(userId: string, organizationId: string): Promise<void> {
    return this.documents.forget(this.repository, { user_id: userId, organization_id: organizationId });
  }
}
