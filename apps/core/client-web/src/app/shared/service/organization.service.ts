
import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import type { TaxpayerKind } from '../../core/services/country.service';

export interface OrganizationProfile {
  id: string;
  legalName: string;
  taxId?: string | null;
  address?: string | null;
  /** The parts of the street line the country's documents state apart (Brazil's número, complemento, bairro). */
  addressNumber?: string | null;
  addressComplement?: string | null;
  addressDistrict?: string | null;
  city?: string | null;
  /** The authority's code of the locality, where the country codes them (Brazil's IBGE município). */
  localityCode?: string | null;
  /** First-level division: a code (`TX`, `CMX`) where the country publishes a catalogue. */
  state?: string | null;
  postalCode?: string | null;
  /** ISO 3166-1 alpha-2. */
  country?: string | null;
  phone?: string | null;
  website?: string | null;
  industry?: string | null;
  companySize?: string | null;
  /** A juridical or a natural person; stated whenever the company has a tax id. */
  taxpayerKind?: TaxpayerKind | null;
  /**
   * The company's answers to what its tax authority requires, by field key. Read as stored
   * (a multi-valued answer comma-separated); sent as answered, a list where the field takes several.
   */
  fiscalProfile?: Record<string, string | string[]>;
  logoUrl?: string | null;
}

export interface OrganizationMembership {
  id: string;
  legalName: string;
  isActive: boolean;
}

@Injectable({
  providedIn: 'root'
})
export class OrganizationService {
  private apiUrl = `${environment.apiUrl}/organizations`;

  private http = inject(HttpClient);
getProfile(): Observable<OrganizationProfile> {
    return this.http.get<OrganizationProfile>(`${this.apiUrl}/profile`);
  }

  updateProfile(data: Partial<OrganizationProfile>): Observable<OrganizationProfile> {
    return this.http.patch<OrganizationProfile>(`${this.apiUrl}/profile`, data);
  }

  /**
   * The tenants the signed-in person can act in.
   *
   * `user_organizations` has backed multi-tenancy in the database since long before there was any
   * way to use it: nothing wrote the table and nothing let a user move between the rows it held.
   * A person working with two customers had to keep two accounts, with two passwords and two sets
   * of MFA factors.
   */
  getMemberships(): Observable<OrganizationMembership[]> {
    return this.http.get<OrganizationMembership[]>(`${this.apiUrl}/memberships`);
  }

  /**
   * Switch the active tenant.
   *
   * The tenant is a claim in the access token, so this re-issues the session rather than setting a
   * client-side preference — a preference would leave the server enforcing the old tenant. The new
   * cookies arrive on the response; the caller reloads so every resolver re-runs against the new
   * tenant instead of leaving stale data on screen.
   */
  switchOrganization(organizationId: string): Observable<{ user: unknown }> {
    return this.http.post<{ user: unknown }>(`${this.apiUrl}/switch`, { organizationId });
  }
}
