import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { FORMAT_PIPES, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { EMPTY, Subject, repeat, startWith, switchMap, timer } from 'rxjs';
import { AuthService } from '../../../core/services/auth';
import { DialogService } from '../../../core/services/dialog.service';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { NotificationService } from '../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxFileInputComponent } from '../../../shared/components/file-input/file-input.component';
import { VxTab, VxTabsComponent } from '../../../shared/components/tabs';
import { RegistryOverview, RegistryVersion, TaxpayerRegistriesService } from '../data/taxpayer-registries.service';
import { RegistryNamesComponent } from './registry-names.component';
import { RegistrySettingsComponent } from './registry-settings.component';
import { RegistryTaxpayerComponent } from './registry-taxpayer.component';
import { RegistryVersionComponent } from './registry-version.component';
import { RegistryVersionsComponent } from './registry-versions.component';

/** How often the page looks again while a file is being read. */
const WHILE_READING_MS = 4_000;

const FRESHNESS: Record<RegistryOverview['freshness'], { labelKey: string; tone: VxTone }> = {
  none: { labelKey: 'taxpayer_registry.operator.freshness.none', tone: 'neutral' },
  current: { labelKey: 'taxpayer_registry.operator.freshness.current', tone: 'ok' },
  late: { labelKey: 'taxpayer_registry.operator.freshness.late', tone: 'warning' },
  stale: { labelKey: 'taxpayer_registry.operator.freshness.stale', tone: 'danger' },
};

/**
 * The registry of taxpayers, as whoever runs the platform keeps it (ADR-0034): what is in force and of
 * when, the file of the day, and what waits for a second person.
 *
 * The authority publishes it for people to download, not for programs, so a person brings the file and
 * the server does everything else. A file that changes too much is not used until somebody other than
 * who sent it says so.
 */
@Component({
  selector: 'app-taxpayer-registry-page',
  standalone: true,
  imports: [
    TranslateModule,
    ...FORMAT_PIPES,
    VxBadgeComponent,
    VxDateFieldComponent,
    VxFileInputComponent,
    VxTabsComponent,
    RegistryNamesComponent,
    RegistrySettingsComponent,
    RegistryTaxpayerComponent,
    RegistryVersionComponent,
    RegistryVersionsComponent,
  ],
  templateUrl: './taxpayer-registry.page.html',
  styleUrls: ['./taxpayer-registry.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxpayerRegistryPage implements OnInit {
  private readonly api = inject(TaxpayerRegistriesService);
  private readonly auth = inject(AuthService);
  private readonly dialogs = inject(DialogService);
  private readonly errors = inject(ErrorHandlerService);
  private readonly notifications = inject(NotificationService);
  private readonly locale = inject(LocaleStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly freshness = FRESHNESS;
  protected readonly registries = signal<RegistryOverview[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly country = signal<string | null>(null);
  protected readonly registry = computed(() => {
    const all = this.registries();
    return all.find(({ countryCode }) => countryCode === this.country()) ?? all[0] ?? null;
  });

  protected readonly canApprove = computed(() => this.auth.hasPermissions(['platform:reference_data:approve']));
  private readonly myId = computed(() => this.auth.currentUser()?.id ?? null);

  protected readonly file = signal<File | null>(null);
  protected readonly publishedOn = signal<string | null>(null);
  protected readonly today = computed(() => this.locale.today());
  protected readonly busy = signal(false);

  protected readonly tab = signal('versions');
  protected readonly tabs = computed<VxTab[]>(() => [
    { id: 'versions', labelKey: 'taxpayer_registry.operator.tab.versions' },
    { id: 'taxpayer', labelKey: 'taxpayer_registry.operator.tab.taxpayer' },
    { id: 'names', labelKey: 'taxpayer_registry.operator.tab.names', badge: this.registry()?.openCorrections || null },
    { id: 'settings', labelKey: 'taxpayer_registry.operator.tab.settings' },
  ]);

  private readonly taxpayerPanel = viewChild(RegistryTaxpayerComponent);
  private readonly refresh = new Subject<void>();

  ngOnInit(): void {
    this.refresh
      .pipe(
        startWith(undefined),
        switchMap(() => this.api.all().pipe(repeat({ delay: () => (this.registries().some(({ moving }) => moving) ? timer(WHILE_READING_MS) : EMPTY) }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (registries) => {
          this.registries.set(registries);
          this.loading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          this.loading.set(false);
          this.error.set(this.errors.keyFor(error));
        },
      });
  }

  protected reload(): void {
    this.refresh.next();
  }

  protected retry(): void {
    this.loading.set(true);
    this.error.set(null);
    this.ngOnInit();
  }

  protected chooseFile(event: Event): void {
    this.file.set((event.target as HTMLInputElement).files?.[0] ?? null);
  }

  protected send(): void {
    const [registry, file] = [this.registry(), this.file()];
    if (!registry || !file || this.busy()) return;
    this.busy.set(true);
    this.api.send(registry.countryCode, file, this.publishedOn()).subscribe({
      next: () => {
        this.busy.set(false);
        this.file.set(null);
        this.publishedOn.set(null);
        this.notifications.showSuccess('taxpayer_registry.operator.sent');
        this.reload();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_sent');
      },
    });
  }

  /** Who sent a file does not release it: another person has to look at it. */
  protected isMine(version: RegistryVersion): boolean {
    return version.uploadedBy === this.myId();
  }

  protected async decide(version: RegistryVersion, decision: 'release' | 'discard'): Promise<void> {
    const registry = this.registry();
    if (!registry || this.busy()) return;
    const releasing = decision === 'release';
    const reason = await this.dialogs.prompt({
      title: releasing ? 'taxpayer_registry.operator.release_title' : 'taxpayer_registry.operator.discard_title',
      message: releasing ? 'taxpayer_registry.operator.release_message' : 'taxpayer_registry.operator.discard_message',
      confirmText: releasing ? 'taxpayer_registry.operator.release' : 'taxpayer_registry.operator.discard',
      minLength: 10,
      tooShort: 'taxpayer_registry.operator.reason_too_short',
      variant: releasing ? 'primary' : 'danger',
    });
    if (reason === null) return;
    this.busy.set(true);
    this.api.decide(registry.countryCode, version.id, decision, reason).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess(releasing ? 'taxpayer_registry.operator.released' : 'taxpayer_registry.operator.discarded');
        this.reload();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }

  /** From the list of names in doubt to the number they belong to. */
  protected openTaxpayer(taxId: string): void {
    this.tab.set('taxpayer');
    this.taxpayerPanel()?.open(taxId);
  }
}
