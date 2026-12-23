import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { Consent, RoleContract } from '@virtex/shared/types';
import { authorizing } from '../../../core/services/step-up-actions';
// import { environment } from '../../../../environments/environment';

// The Role shape is defined once in @virtex/shared/types and implemented by the backend's
// RoleResponseDto, so the two cannot drift. Re-exported here to keep existing imports working.
export type Role = RoleContract;

export interface CreateRoleDto {
  name: string;
  /** What the customer typed, when they created the role themselves. */
  description?: string | null;
  /**
   * Catalogue key for the description, when this is one of the four system roles.
   *
   * Exactly one of the two is set. The API used to send a single `description` that was sometimes a
   * key and sometimes prose, and the screen could not tell which — so it rendered
   * `USER.ROLE.ADMINISTRATOR_DESC` to every customer.
   */
  descriptionKey?: string | null;
  permissions: string[];
}

export type UpdateRoleDto = Partial<CreateRoleDto>;

/** One permission, as the catalogue describes it. `value` is stored; `actionKey` is displayed. */
export interface PermissionEntryContract {
  value: string;
  actionKey: string;
}

export interface PermissionGroupContract {
  key: string;
  labelKey: string;
  permissions: PermissionEntryContract[];
}


@Injectable({ providedIn: 'root' })
export class RolesService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/roles`;

  getRoles(): Observable<Role[]> {
    return this.http.get<Role[]>(this.apiUrl);
  }

  /**
   * The permission catalogue, grouped and named by the server.
   *
   * This returned a flat list of slugs and the roles page built its own labels by splitting on
   * the colon — so the screen that governs access to the ledger showed a group called
   * "Journal_entries" and a checkbox called "view". The server now names both, as keys.
   */
  getAvailablePermissions(): Observable<PermissionGroupContract[]> {
    return this.http.get<PermissionGroupContract[]>(`${this.apiUrl}/available-permissions`);
  }

  createRole(role: CreateRoleDto): Observable<Role> {
    return this.http.post<Role>(this.apiUrl, role, authorizing('create_role', { role: role.name }));
  }

  updateRole(id: string, role: UpdateRoleDto): Observable<Role> {
    return this.http.patch<Role>(`${this.apiUrl}/${id}`, role, authorizing('edit_role', { role: role.name }));
  }
  
  cloneRole({ id, name }: Pick<Role, 'id' | 'name'>): Observable<Role> {
    return this.http.post<Role>(`${this.apiUrl}/clone/${id}`, {}, authorizing('clone_role', { role: name }));
  }

  deleteRole({ id, name }: Pick<Role, 'id' | 'name'>, consent: Consent<'delete_role'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`, authorizing('delete_role', { role: name }));
  }
}