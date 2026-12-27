import { VxEmptyStateComponent } from '../../../../shared/components/feedback/empty-state.component';
import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  SsoAdminService,
  SsoDomain,
  SsoIdentityProvider,
} from '../../../../core/services/sso-admin.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
import { VX_SORT, sortable } from '../../../../shared/components/sort';
import { refreshable } from '../../../../core/http/reads/refreshable';

/**
 * Per-organization enterprise SSO settings: manage verified email domains and OIDC identity
 * providers (Okta, Microsoft Entra, Google Workspace, Ping, Auth0, ...). A provider can only
 * be enabled once at least one domain is verified via the published DNS TXT record.
 */
@Component({
  selector: 'app-sso-settings',
  standalone: true,
  imports: [VxEmptyStateComponent, ...VX_SORT, CommonModule, ReactiveFormsModule, TranslateModule, ...VX_FORM_A11Y, VxBadgeComponent],
  templateUrl: './sso.page.html',
  styleUrls: ['./sso.page.scss'],
})
export class SsoSettingsPage implements OnInit {
  /** Sortable by its headers (QA B-01). */
  readonly providersTable = sortable(() => this.providers());
  /** Sortable by its headers (QA B-01). */
  readonly domainsTable = sortable(() => this.domains());
  /** Turns the API's error contract (`code`, `messageKey`, `params`) into the reader's sentence. */
  private readonly consequences = inject(ConsequencesService);
  private readonly errorText = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly api = inject(SsoAdminService);
  private readonly fb = inject(FormBuilder);

  private readonly domainsRead = refreshable(() => this.api.listDomains(), { failed: 'settings.sso.domains_load_failed' });
  private readonly providersRead = refreshable(() => this.api.listProviders(), { failed: 'settings.sso.providers_load_failed' });
  readonly domains = computed<SsoDomain[]>(() => this.domainsRead.value() ?? []);
  readonly providers = computed<SsoIdentityProvider[]>(() => this.providersRead.value() ?? []);
  /** What an action was answered. */
  private readonly refused = signal<string | null>(null);
  readonly error = computed(() => this.refused() ?? this.domainsRead.error() ?? this.providersRead.error());
  notice = signal<string | null>(null);

  // Inline editing: the id of the provider currently being edited, or 'new', or null.
  editingProviderId = signal<string | null>(null);

  domainForm: FormGroup = this.fb.group({
    domain: ['', [Validators.required]],
  });

  providerForm: FormGroup = this.fb.group({
    name: ['', [Validators.required]],
    issuerUrl: ['', [Validators.required]],
    clientId: ['', [Validators.required]],
    clientSecret: [''],
    scopes: ['openid email profile'],
    defaultRoleId: [''],
  });

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.domainsRead.load();
    this.providersRead.load();
  }

  // --- Domains ---

  addDomain(): void {
    if (this.domainForm.invalid) return;
    this.clearMessages();
    this.api.addDomain(this.domainForm.value.domain).subscribe({
      next: () => {
        this.domainForm.reset();
        this.tell('settings.sso.domain_added');
        this.refresh();
      },
      error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'errors.add_domain')),
    });
  }

  verifyDomain(d: SsoDomain): void {
    this.clearMessages();
    this.api.verifyDomain(d).subscribe({
      next: () => {
        this.tell('settings.sso.domain_verified_notice', { domain: d.domain });
        this.refresh();
      },
      error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'errors.verify_domain')),
    });
  }

  async deleteDomain(d: SsoDomain): Promise<void> {
    const consent = await this.consequences.ask('delete_sso_domain', { domain: d.domain });
    if (!consent) return;
    this.clearMessages();
    this.api.deleteDomain(d, consent).subscribe({
      next: () => this.refresh(),
      error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'settings.sso.domain_delete_failed')),
    });
  }

  copy(value: string): void {
    navigator.clipboard?.writeText(value).then(
      () => this.tell('settings.sso.copied'),
      () => undefined,
    );
  }

  // --- Providers ---

  startNewProvider(): void {
    this.providerForm.reset({ scopes: 'openid email profile' });
    this.editingProviderId.set('new');
    this.clearMessages();
  }

  startEditProvider(p: SsoIdentityProvider): void {
    this.providerForm.reset({
      name: p.name,
      issuerUrl: p.issuerUrl,
      clientId: p.clientId,
      clientSecret: '', // never prefilled
      scopes: (p.scopes || []).join(' '),
      defaultRoleId: p.defaultRoleId || '',
    });
    this.editingProviderId.set(p.id);
    this.clearMessages();
  }

  cancelEdit(): void {
    this.editingProviderId.set(null);
  }

  saveProvider(): void {
    const editing = this.editingProviderId();
    if (!editing || this.providerForm.invalid) return;
    this.clearMessages();

    const raw = this.providerForm.value;
    const scopes = String(raw.scopes || '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const base: any = {
      name: raw.name,
      issuerUrl: raw.issuerUrl,
      clientId: raw.clientId,
      scopes: scopes.length ? scopes : ['openid', 'email', 'profile'],
    };
    if (raw.clientSecret) base.clientSecret = raw.clientSecret;
    if (raw.defaultRoleId) base.defaultRoleId = raw.defaultRoleId;

    if (editing === 'new') {
      if (!raw.clientSecret) {
        this.refused.set(this.translate.instant('settings.sso.client_secret_required'));
        return;
      }
      this.api.createProvider(base).subscribe({
        next: () => {
          this.editingProviderId.set(null);
          this.tell('settings.sso.provider_created');
          this.refresh();
        },
        error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'errors.create_sso_provider')),
      });
    } else {
      this.api.updateProvider(editing, base, base.name).subscribe({
        next: () => {
          this.editingProviderId.set(null);
          this.tell('settings.sso.provider_updated');
          this.refresh();
        },
        error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'errors.update_sso_provider')),
      });
    }
  }

  toggleEnabled(p: SsoIdentityProvider): void {
    this.clearMessages();
    this.api.updateProvider(p.id, { enabled: !p.enabled }, p.name).subscribe({
      next: () => this.refresh(),
      error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'errors.change_status')),
    });
  }

  async deleteProvider(p: SsoIdentityProvider): Promise<void> {
    const consent = await this.consequences.ask('delete_identity_provider', { name: p.name });
    if (!consent) return;
    this.clearMessages();
    this.api.deleteProvider(p, consent).subscribe({
      next: () => this.refresh(),
      error: (e) => this.refused.set(this.errorText.httpErrorMessage(e, 'settings.sso.provider_delete_failed')),
    });
  }

  hasVerifiedDomain(): boolean {
    return this.domains().some((d) => d.verified);
  }

  private tell(key: string, params?: Record<string, unknown>): void {
    this.notice.set(this.translate.instant(key, params));
  }

  private clearMessages(): void {
    this.refused.set(null);
    this.notice.set(null);
  }
}
