import { Router } from '@angular/router';
import { SettingsActionsDirective } from '../../shell';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal, computed } from '@angular/core';
import { CountryService, SupportedCountry } from '../../../../core/services/country.service';
import { NotificationService } from '../../../../core/services/notification';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, Building, Plus, X, Pencil } from 'lucide-angular';
import { SubsidiariesService, Subsidiary, CreateSubsidiaryDto, UpdateSubsidiaryDto, LinkSubsidiaryDto } from './subsidiaries.service';
import { AuthService } from '../../../../core/services/auth';
import { ActiveOrganizationService } from '../../../../core/tenancy/active-organization.service';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, LocaleStore } from '@virtex/shared/ui-i18n';
import { VX_SELECT } from '../../../../shared/components/select';
import { VxDateFieldComponent } from '../../../../shared/components/date';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';

import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { VxSpinnerComponent, VxEmptyStateComponent, VxErrorStateComponent } from '../../../../shared/components/feedback';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { CountryNamePipe } from '../../../../shared/pipes/country-name.pipe';
import { Choices } from '../../../../shared/choices';
import { refreshable } from '../../../../core/http/reads/refreshable';

@Component({
  selector: 'app-subsidiaries',
  standalone: true,
  imports: [VxErrorStateComponent, CountryNamePipe, NonePipe, VxNumberInputDirective, SettingsActionsDirective, CommonModule, LucideAngularModule, ReactiveFormsModule, TranslateModule, ...VX_FORM_A11Y, ...VX_SELECT, ...FORMAT_PIPES, VxDialogComponent, VxSpinnerComponent, VxEmptyStateComponent, VxDateFieldComponent, VxBadgeComponent],
  templateUrl: './subsidiaries.page.html',
  styleUrls: ['./subsidiaries.page.scss'],
  // Signals and OnPush (QA A-16): the state lived in plain fields under a modal host that does not
  // re-check its children on its own, so "loading" could stay on screen after the answer arrived.
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubsidiariesPage implements OnInit {
  /** Names kept in several languages, in the language the company's data is shown in. */
  protected readonly locale = inject(LocaleStore);
  // Icons
  protected readonly BuildingIcon = Building;
  protected readonly PlusIcon = Plus;
  protected readonly XIcon = X;
  protected readonly EditIcon = Pencil;

  protected readonly subsidiariesRead = refreshable(() => this.subsidiariesService.getSubsidiaries(), {
    failed: 'settings.subsidiaries.load_failed',
  });
  readonly subsidiaries = computed<Subsidiary[]>(() => this.subsidiariesRead.value() ?? []);
  readonly showModal = signal(false);
  readonly submitting = signal(false);
  protected readonly countriesRead = refreshable(() => this.countryService.getSupportedCountries());
  /** The countries the product supports: the country decides the subsidiary's fiscal rules. */
  readonly countries = computed<SupportedCountry[]>(() => this.countriesRead.value() ?? []);
  createForm: FormGroup;
  /** The subsidiary whose consolidation facts are being edited, while that dialog is open. */
  readonly editing = signal<Subsidiary | null>(null);
  readonly savingEdit = signal(false);
  readonly editForm: FormGroup;
  private readonly notifications = inject(NotificationService);

  private subsidiariesService = inject(SubsidiariesService);

  private fb = inject(FormBuilder);
  private readonly countryService = inject(CountryService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly tenancy = inject(ActiveOrganizationService);

  /** Linking an existing company (FINB-35). */
  readonly linking = signal(false);
  readonly savingLink = signal(false);
  readonly linkForm = this.fb.group({
    organizationId: ['', Validators.required],
    ownership: [100, [Validators.required, Validators.min(0), Validators.max(100)]],
    acquisitionDate: [''],
    acquisitionCost: [null as number | null, Validators.min(0)],
    investmentAccountId: [''],
  });

  /**
   * The companies the person belongs to that are not this one nor already in the list. The server
   * decides whether they administer it; this only avoids offering the obvious non-candidates.
   */
  protected linkCandidates(): Array<{ id: string; legalName: string }> {
    const current = this.tenancy.organization()?.id;
    const linked = new Set(this.subsidiaries().map((s) => s.subsidiaryOrganizationId));
    return (this.auth.currentUser()?.organizations ?? [])
      .filter((org) => org.id !== current && !linked.has(org.id))
      .map((org) => ({ id: org.id, legalName: org.legalName ?? org.id }));
  }

  openLink(): void {
    this.linkForm.reset({ organizationId: '', ownership: 100, acquisitionDate: '', acquisitionCost: null, investmentAccountId: '' });
    this.linking.set(true);
  }

  closeLink(): void {
    this.linking.set(false);
  }

  saveLink(): void {
    if (this.linkForm.invalid) {
      this.linkForm.markAllAsTouched();
      return;
    }
    const value = this.linkForm.getRawValue();
    const body: LinkSubsidiaryDto = {
      organizationId: value.organizationId as string,
      ownership: Number(value.ownership),
      acquisitionDate: value.acquisitionDate || null,
      acquisitionCost: value.acquisitionCost === null || (value.acquisitionCost as unknown) === '' ? null : Number(value.acquisitionCost),
      investmentAccountId: value.investmentAccountId || null,
    };
    this.savingLink.set(true);
    this.subsidiariesService.linkSubsidiary(body, this.linkCandidates().find(({ id }) => id === body.organizationId)?.legalName).subscribe({
      next: () => {
        this.savingLink.set(false);
        this.notifications.showSuccess('settings.subsidiaries.linked');
        this.closeLink();
        this.subsidiariesRead.load();
      },
      error: (error: unknown) => {
        this.savingLink.set(false);
        this.notifications.showHttpError(error, 'settings.subsidiaries.link_failed');
      },
    });
  }

  /** The country picked for the new company: it names the fiscal identifier and shows its shape (A-01). */
  private readonly newCountry = signal('');
  private readonly countryRead = refreshable(() => this.countryService.configOf(this.newCountry()));
  protected readonly taxIdExample = computed(() => this.countryRead.value()?.taxIdExample ?? '');
  protected readonly taxIdLabel = computed(() => this.countryRead.value()?.taxIdLabel ?? '');

  protected onCountryChanged(countryCode: string | null | undefined): void {
    this.newCountry.set((countryCode ?? '').trim().toUpperCase());
    if (this.newCountry()) this.countryRead.load();
    else this.countryRead.clear();
  }

  protected readonly accountChoices = inject(Choices).accounts('investment');

  constructor() {
    this.editForm = this.fb.group({
      ownership: [100, [Validators.required, Validators.min(0), Validators.max(100)]],
      acquisitionDate: [''],
      acquisitionCost: [null as number | null, [Validators.min(0)]],
      investmentAccountId: [''],
      controlEndedOn: [''],
    });
    this.createForm = this.fb.group({
      legalName: ['', [Validators.required]],
      taxId: ['', [Validators.required]],
      country: ['', [Validators.required]],
      ownership: [100, [Validators.required, Validators.min(0), Validators.max(100)]]
    });

    // Each subsidiary has its own country, so the tax-id example follows the picker rather than
    // being the Dominican one for all of them, which is what the hardcoded placeholder did.
    this.createForm
      .get('country')
      ?.valueChanges.subscribe((country: string) => this.onCountryChanged(country));
  }

  ngOnInit() {
    this.subsidiariesRead.load();
    // `#settings/subsidiaries/new` («Nueva subsidiaria», from the company switcher): open the form straight away, and leave
    // the fragment at the section so closing the form or reloading does not reopen it.
    if (this.router.url.split('#')[1] === 'settings/subsidiaries/new') {
      this.openCreateModal();
      void this.router.navigate([], { queryParamsHandling: 'preserve', fragment: 'settings/subsidiaries', replaceUrl: true });
    }
    this.countriesRead.load();
  }

  openCreateModal() {
    // The likeliest one is the company's own.
    this.createForm.reset({ ownership: 100, country: this.locale.tenantContext()?.countryCode ?? '' });
    this.showModal.set(true);
  }

  closeModal() {
    this.showModal.set(false);
  }

  openEdit(link: Subsidiary): void {
    this.editForm.reset({
      ownership: Number(link.ownership),
      acquisitionDate: link.acquisitionDate ?? '',
      acquisitionCost: link.acquisitionCost,
      investmentAccountId: link.investmentAccountId ?? '',
      controlEndedOn: link.controlEndedOn ?? '',
    });
    this.editing.set(link);
  }

  closeEdit(): void {
    this.editing.set(null);
  }

  /** Control cannot end before it began; the server says so too, this says it before the trip. */
  protected controlEndsTooEarly(): boolean {
    const { acquisitionDate, controlEndedOn } = this.editForm.value as { acquisitionDate: string; controlEndedOn: string };
    return Boolean(acquisitionDate && controlEndedOn && controlEndedOn < acquisitionDate);
  }

  saveEdit(): void {
    const link = this.editing();
    if (!link) return;
    if (this.editForm.invalid || this.controlEndsTooEarly()) {
      this.editForm.markAllAsTouched();
      return;
    }
    const value = this.editForm.getRawValue() as {
      ownership: number;
      acquisitionDate: string;
      acquisitionCost: number | null;
      investmentAccountId: string;
      controlEndedOn: string;
    };
    // Empty fields are sent as null: clearing a date is a change, not an omission.
    const body: UpdateSubsidiaryDto = {
      ownership: Number(value.ownership),
      acquisitionDate: value.acquisitionDate || null,
      acquisitionCost: value.acquisitionCost === null || (value.acquisitionCost as unknown) === '' ? null : Number(value.acquisitionCost),
      investmentAccountId: value.investmentAccountId || null,
      controlEndedOn: value.controlEndedOn || null,
    };
    this.savingEdit.set(true);
    this.subsidiariesService.updateSubsidiary(link.subsidiaryOrganizationId, body, link.subsidiary?.legalName).subscribe({
      next: (saved) => {
        this.subsidiariesRead.update((list) =>
          list.map((row) =>
            row.subsidiaryOrganizationId === saved.subsidiaryOrganizationId ? { ...row, ...saved, subsidiary: row.subsidiary } : row,
          ),
        );
        this.savingEdit.set(false);
        this.notifications.showSuccess('settings.subsidiaries.updated');
        this.closeEdit();
      },
      error: (error: unknown) => {
        this.savingEdit.set(false);
        this.notifications.showHttpError(error, 'settings.subsidiaries.update_failed');
      },
    });
  }

  onSubmit() {
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    const data: CreateSubsidiaryDto = this.createForm.value;
    this.subsidiariesService.createSubsidiary(data).subscribe({
      next: (created) => {
        this.subsidiariesRead.update((list) => [...list, created]);
        this.notifications.showSuccess('settings.subsidiaries.created');
        this.submitting.set(false);
        this.closeModal();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.notifications.showHttpError(error, 'settings.subsidiaries.create_failed');
      },
    });
  }
}
