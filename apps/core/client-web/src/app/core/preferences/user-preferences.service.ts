import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import type { SavedPreference, StoredPreference, UserPreferenceKey } from '@virtex/shared/types';
import { environment } from '../../../environments/environment';

/**
 * How the person has arranged a screen, kept in their account for the company they are in — so it is
 * there on any machine, and never shared with whoever uses this browser next (auditoría V-17).
 */
@Injectable({ providedIn: 'root' })
export class UserPreferencesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/me/preferences`;

  /** `null` when the person has not changed it: the screen shows its default. */
  read<T>(key: UserPreferenceKey): Observable<StoredPreference<T> | null> {
    return this.http.get<StoredPreference<T> | null>(`${this.url}/${key}`);
  }

  /** Saves over the revision last seen. A `conflict` brings what was saved elsewhere in between. */
  save<T>(key: UserPreferenceKey, write: { schemaVersion: number; baseRevision: number; payload: T }): Observable<SavedPreference<T>> {
    return this.http.put<SavedPreference<T>>(`${this.url}/${key}`, write);
  }

  /** Back to the default. */
  forget(key: UserPreferenceKey): Observable<void> {
    return this.http.delete<void>(`${this.url}/${key}`);
  }
}
