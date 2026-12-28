import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormatService, LocaleStore } from '@virtex/shared/ui-i18n';
import { AuthService } from './auth.service';
import { firstValueFrom, timeout } from 'rxjs';
import { PosApiService, PosSale, PosSaleReturn, ShiftReport } from './pos-api.service';
import { DevicesService } from '../devices/devices.service';
import {
  PrintFormat,
  ReceiptHeader,
  receiptDocument,
  returnReceiptDocument,
  shiftReportDocument,
} from '../domain/receipt';
import { TillStore } from '../state/till.store';

/**
 * Tickets and shift reports, worded in the tenant's language and printed — through the browser's
 * dialog, or straight to the receipt printer in ESC/POS (V6, `DevicesService`). With `openDrawer`,
 * a drawer wired to the printer opens with the ticket: a cash sale or a cash refund.
 */
@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly devices = inject(DevicesService);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly locale = inject(LocaleStore);
  private readonly auth = inject(AuthService);
  private readonly till = inject(TillStore);
  private readonly api = inject(PosApiService);

  async printReceipt(sale: PosSale, options: { openDrawer?: boolean } = {}): Promise<void> {
    const printed = await this.withCurrentStamp(sale);
    return this.devices.print(receiptDocument(printed, this.header(), this.printFormat()), options);
  }

  /**
   * The sale with its electronic document's verification as it stands now, when the copy at hand
   * may lack it: a sale from the journal (listed without it), or one printed before its e-CF was
   * sealed. A sale known to carry no electronic document is printed as it is, and so is one whose
   * reread fails: a ticket is never withheld for want of its stamp.
   */
  private async withCurrentStamp(sale: PosSale): Promise<PosSale> {
    const missing =
      !!sale.fiscalNumber &&
      (sale.fiscalStamp === undefined || (sale.fiscalStamp !== null && !sale.fiscalStamp.securityCode));
    if (!missing) return sale;
    try {
      return await firstValueFrom(this.api.sale(sale.id).pipe(timeout(8_000)));
    } catch {
      return sale;
    }
  }

  /**
   * A return's slip, with its credit note's verification as it stands now: one printed before the
   * note was sealed is reread once; a failed reread prints what is at hand.
   */
  async printReturn(saleReturn: PosSaleReturn, sale: PosSale, options: { openDrawer?: boolean } = {}): Promise<void> {
    let printed = saleReturn;
    if (saleReturn.fiscalNumber && saleReturn.fiscalStamp !== null && !saleReturn.fiscalStamp?.securityCode) {
      try {
        const current = await firstValueFrom(this.api.saleReturns(sale.id).pipe(timeout(8_000)));
        printed = current.find((candidate) => candidate.id === saleReturn.id) ?? saleReturn;
      } catch {
        printed = saleReturn;
      }
    }
    return this.devices.print(returnReceiptDocument(printed, sale, this.header(), this.printFormat()), options);
  }

  printReport(report: ShiftReport): Promise<void> {
    return this.devices.print(shiftReportDocument(report, this.header(), this.printFormat()));
  }

  private header(): ReceiptHeader {
    return {
      context: this.till.context(),
      terminalId: this.till.terminalId(),
      cashier: this.auth.displayName(),
      branch: this.till.shiftBranchName(),
    };
  }

  private printFormat(): PrintFormat {
    const currency = this.till.currency();
    return {
      t: (key, params) => this.translate.instant(key, params),
      money: (value) => this.format.money(value, currency),
      currency,
      dateTime: (value) => this.format.date(value, 'dateTime'),
      lang: this.locale.language(),
    };
  }
}
