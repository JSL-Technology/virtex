import { Component, OnInit, inject, ChangeDetectionStrategy, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { InvoicesService, InvoicingContext } from '../../../core/services/invoices';
import {
  FiscalDocumentTypeView,
  FiscalSettingsService,
  MarketCoverage,
} from '../../../core/api/fiscal-settings.service';
import {
  AuthorityConductCardComponent,
  ContingencyCardComponent,
  EmissionModeCardComponent,
  FiscalArchiveCardComponent,
  FiscalRangesCardComponent,
  OfflineTillsCardComponent,
  ReceptorServicesCardComponent,
  SigningCertificateCardComponent,
  UnusedNumbersCardComponent,
} from './shared';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { composeKey } from '@virtex/shared/types';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { CountryNamePipe } from '../../../shared/pipes/country-name.pipe';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * The company's fiscal documents: how it issues them, the ranges its authority granted, and the
 * certificate that signs the electronic ones — the same cards in every market (emission mode,
 * ranges, certificate), each driven by the market's catalogue and the server's answer.
 *
 * A company may issue traditional documents (numbered from an authorised range and printed,
 * nothing transmitted), electronic ones (signed with a certificate and sent to the authority), or
 * both while it moves from one to the other, where its market has both kinds.
 */
@Component({
  selector: 'app-fiscal-settings-page',
  standalone: true,
  imports: [CountryNamePipe, CommonModule, TranslateModule, VxBadgeComponent, EmissionModeCardComponent, FiscalRangesCardComponent, UnusedNumbersCardComponent, SigningCertificateCardComponent, ReceptorServicesCardComponent, AuthorityConductCardComponent, ContingencyCardComponent, OfflineTillsCardComponent, FiscalArchiveCardComponent],
  templateUrl: './fiscal.page.html',
  styleUrls: ['./fiscal.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FiscalSettingsPage implements OnInit {
  private invoices = inject(InvoicesService);
  private fiscalSettings = inject(FiscalSettingsService);

  protected readonly invoicingRead = refreshable(() => this.invoices.context());
  /**
   * How the company issues and what the invoice form will offer, as the server computes it: the one
   * answer the cards of this page draw from. `vx-emission-mode-card` changes the mode, and it is read again.
   */
  readonly invoicing = computed<InvoicingContext | null>(() => this.invoicingRead.value() ?? null);

  protected readonly documentTypesRead = refreshable(() => this.fiscalSettings.documentTypes(), {
    failed: 'settings.fiscal.document_types_load_failed',
  });
  /**
   * The market's document types, from its catalogue (`GET localization/fiscal-document-types`): what
   * the ranges card offers a range for. Notes and buyer-issued types are there too — a range is
   * authorised for them as for any other.
   */
  readonly documentTypes = computed<FiscalDocumentTypeView[]>(() => this.documentTypesRead.value() ?? []);

  protected readonly coverageRead = refreshable(() => this.fiscalSettings.coverage());
  /** What the product does and does not do in the tenant's market. */
  readonly coverage = computed<MarketCoverage | null>(() => this.coverageRead.value() ?? null);

  /** `needs-credentials` → `settings.fiscal.level_needs_credentials`. */
  levelKey(level: string): string {
    return composeKey('settings.fiscal.level', level);
  }

  /** The badge tone of a coverage level: a state, not a sentence (QA U31). */
  levelTone(level: string): 'ok' | 'warning' | 'danger' | 'neutral' {
    switch (level) {
      case 'implemented':
        return 'ok';
      case 'needs-credentials':
      case 'needs-configuration':
        return 'warning';
      case 'not-implemented':
        return 'danger';
      // The law asks for nothing here: neither an achievement nor a gap.
      case 'not-applicable':
      default:
        return 'neutral';
    }
  }

  /** `taxDetermination` → `settings.fiscal.tax_determination`. */
  capabilityKey(capability: string): string {
    return composeKey('settings.fiscal.capability', capability);
  }

  ngOnInit(): void {
    this.invoicingRead.load();

    this.documentTypesRead.load();

    this.coverageRead.load();
  }

  /** Something the issue readiness depends on changed: read it again. */
  refreshInvoicingState(): void {
    this.invoicingRead.load();
  }
}
