import type { RequiredPermission } from '@virtex/shared/types';
import { Injectable, computed, inject } from '@angular/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/services/auth';
import { SETTINGS_ALIASES, SETTINGS_SECTIONS, SettingsSectionDef } from './settings-registry';

/**
 * Which settings sections this person has, in this company: the registry seen through their
 * permissions, the plan and the market.
 *
 * The dialog draws itself with it, and every link to a section asks it (`CAN_OPEN_SETTINGS`), so a
 * link is offered exactly when the dialog would open what it names.
 */
@Injectable({ providedIn: 'root' })
export class SettingsCatalogue {
  private readonly auth = inject(AuthService);
  private readonly localeStore = inject(LocaleStore);

  private readonly country = computed(() => this.localeStore.tenantContext()?.countryCode ?? null);

  readonly visible = computed(() => SETTINGS_SECTIONS.filter((section) => this.applies(section) && this.allowed(section.viewPermission)));

  /**
   * The section an id names, with the group inside it that ids of the past lead to. A section of
   * another market gives way to the one that does its job in this one.
   */
  find(id: string): { section: SettingsSectionDef; focus: string | null } | null {
    const [current, focus = null] = SETTINGS_ALIASES[id] ?? [id];
    const named = SETTINGS_SECTIONS.find((section) => section.id === current);
    if (!named) return null;
    const here = named.elsewhere && !this.applies(named) ? SETTINGS_SECTIONS.find((section) => section.id === named.elsewhere) : named;
    return { section: here ?? named, focus };
  }

  canOpen(id: string): boolean {
    const found = this.find(id);
    return !!found && this.visible().includes(found.section);
  }

  canEdit(section: SettingsSectionDef): boolean {
    return this.allowed(section.editPermission ?? section.viewPermission);
  }

  private applies(section: SettingsSectionDef): boolean {
    // A section for a capability the company's plan does not include is not offered (IA-02).
    if (section.feature && !this.auth.hasFeature(section.feature)) return false;
    const country = this.country();
    // Unknown market: show both country-specific variants rather than hide the right one.
    if (!country) return true;
    if (section.countries && !section.countries.includes(country)) return false;
    return !section.exceptCountries?.includes(country);
  }

  /** Of several permissions, any one. */
  private allowed(permission: RequiredPermission | readonly RequiredPermission[] | undefined): boolean {
    return !permission || [permission].flat().some((one) => this.auth.hasPermissions([one]));
  }
}
