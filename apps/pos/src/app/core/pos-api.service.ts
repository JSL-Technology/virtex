import type { OfflineSigningKit } from '@virtex/shared/offline-signing';
import type { OfflineHolding } from '../domain/offline-sale';
import { Injectable, inject } from '@angular/core';
import {
  CashCountLine,
  Consent,
  ScaleLabelLayout,
  type TenderMethod,
  FiscalContingencyScopeValue,
  PosReceiptBlocker,
  PosSaleStatusValue,
  PosShiftStatusValue,
  ProductKindValue,
  SigningDeviceStatusValue,
  TrackingMethodValue,
  UnreceivedCauseValue,
} from '@virtex/shared/types';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

/** One sellable item, priced and taxed by the server (`GET /pos/catalog`). */
export interface CatalogueItem {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  /** Unit price before tax, for one unit (the default price list's, when it carries the item). */
  price: number;
  /**
   * The default price list's quantity breaks (FAC-PL-01): a line takes the price of the largest
   * minimum its quantity reaches, else `cataloguePrice`. Absent from an older server.
   */
  cataloguePrice?: number;
  priceBreaks?: Array<{ minQuantity: number; price: number }>;
  priceListId?: string | null;
  /** The rate the server will tax a line at, already resolved — the till never re-derives it. */
  taxRate: number;
  /** 'GOOD' is stocked; 'SERVICE' is not, and is never out of stock. */
  kind: ProductKindValue;
  stock: number;
  unitOfMeasure: string;
  imageUrl: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /**
   * How the warehouse follows it (V4). A serial product is sold only with each unit's serial
   * scanned; a lot product needs nothing — the server takes the lot that expires first. Absent
   * from an older server: none.
   */
  trackingMethod?: TrackingMethodValue;
  /** Its code in the shop's scales, read back from a scale label (V6). Absent from an older server. */
  scalePlu?: string | null;
  /** Sold by weight: its unit is a weight, so its quantity comes from the scale or the label (V6). */
  weighed?: boolean;
}

/** `GET /pos/context`. */
export interface PosContext {
  organization: {
    legalName: string | null;
    commercialName?: string | null;
    taxId: string | null;
    address?: string | null;
    country: string | null;
  };
  currency: string;
  standardTaxRate: number;
  taxRequiresConfiguration: boolean;
  /** Days after a sale within which a return still refunds the tax; null: always (absent: older server). */
  creditNoteTaxRefundWindowDays?: number | null;
  /** The till may take the buyer's tax ID and issue the taxpayer document (absent: older server). */
  buyerTaxIdAccepted?: boolean;
  /**
   * Whether a sale can carry the receipt the market requires (DO: every sale), and if not, why
   * (absent: older server).
   */
  fiscalReceipt?: {
    required: boolean;
    types: string[];
    blocker: PosReceiptBlocker | null;
    /** For `fiscal_attributes`: what every receipt declares and the company has not set (absent: older server). */
    missingFields?: string[];
  };
  /**
   * The largest discount a cashier grants on a line without a supervisor, in basis points of the
   * line's amount (1000 = 10 %; 0: every discount is a supervisor's). Absent: a server that takes
   * no discounts, and the till offers none (audit 2026-11-07, INV-04).
   */
  cashierDiscountLimitBps?: number;
  /** Whether the drawer is counted note by note at opening and closing (V5; absent: an older server). */
  requireCashCountByDenomination?: boolean;
  /** How the company's scales lay out their labels, one per prefix (V6; absent: none are read). */
  scaleLabelFormats?: Array<ScaleLabelLayout & { prefix: string }>;
}

export interface MyBranches {
  branches: {
    id: string;
    code: string;
    name: string;
    isHeadquarters: boolean;
  }[];
  closed: { id: string; code: string; name: string }[];
  defaultBranchId: string | null;
  restricted: boolean;
}

export interface PosShift {
  id: string;
  terminalId: string;
  userId: string;
  /** The branch the till stands in; every sale on the shift belongs to it. */
  branchId?: string | null;
  status: PosShiftStatusValue;
  openingBalance: number;
  salesTotal: number;
  salesCount: number;
  cashSalesTotal?: number;
  voidedTotal?: number;
  voidedCount?: number;
  /** Returns refunded on this shift, and the part that left the drawer in cash. */
  refundsTotal?: number;
  refundsCount?: number;
  cashRefundsTotal?: number;
  expectedBalance?: number | null;
  closingBalance?: number | null;
  closingVariance?: number | null;
  openedAt: string;
  closedAt?: string | null;
}

/** One tender of a sale. */
export interface PosPayment {
  method: TenderMethod;
  amount: number;
  reference?: string | null;
}

export interface PosSaleItemPayload {
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  /** The line's discount with its share of the ticket's, off `price × quantity`; absent: none. */
  discountAmount?: number;
  /** For a serial product, the serial of each unit (V4); the server refuses one without them. */
  lots?: Array<{ code: string; quantity: number }>;
  /** The rate it was taxed at and whether it is a service: stated only of a sale rung offline. */
  taxRate?: number;
  isService?: boolean;
}

/** What the till did by itself for a sale it rang without the server. */
export interface OfflineRinging {
  /** The reserved comprobante it printed. */
  fiscalNumber: string;
  /** ISO 8601. */
  issuedAt: string;
  /** The sale's id, which the ticket is numbered from (absent from a sale an older till queued). */
  saleId?: string;
  /** The electronic document it signed, and the authorisation it did so under (R-05). */
  document?: { leaseId: string; payload: string };
  /** The key of the online request it gave up for lost, if it had made one. */
  attemptKey?: string;
}

export interface ProcessSalePayload {
  terminalId: string;
  items: PosSaleItemPayload[];
  subtotal: number;
  tax: number;
  total: number;
  customerName?: string;
  /** The buyer's tax ID, for the document that credits them the tax. Requires `customerName`. */
  customerTaxId?: string;
  payments: PosPayment[];
  /** Present only on a sale rung offline. */
  offline?: OfflineRinging;
}

/** Where this terminal stands as a till that signs without the server (R-05). */
export interface TerminalSigningState {
  /** The company lets its authorised tills do it, in a market that allows it. */
  available: boolean;
  leaseHours: number;
  /** The device whose key the till named; null when the server knows none by it. */
  device: {
    id: string;
    status: SigningDeviceStatusValue;
    /** To compare with the one the administrator sees before authorising. */
    verificationCode: string;
    requestedAt: string;
    authorizedAt: string | null;
    revokedAt: string | null;
    revokeReason: string | null;
  } | null;
}

/** A purchase recorded twice: rung offline after its online request had been carried out. */
export interface DuplicatedSale {
  /** The sale the customer has the comprobante of. */
  offline: { id: string; fiscalNumber: string | null };
  /** The one nobody received, to be returned. */
  online: { id: string; fiscalNumber: string | null; total: number; createdAt: string };
}

/** A line as the server priced and stored it. */
export interface PosSaleLine {
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  taxRate: number;
  /** The discount on the line, off `price × quantity`; absent: none. */
  discountAmount?: number;
  /** What the line is charged before tax, after its discount. */
  lineSubtotal: number;
  lineTax: number;
}

export interface PosSale {
  id: string;
  terminalId: string;
  shiftId: string | null;
  branchId?: string | null;
  cashierId: string | null;
  items: PosSaleLine[];
  /** After the discounts, before tax. */
  subtotal: number;
  /** The discounts on the lines, already off `subtotal` (absent: older server, or none). */
  discountTotal?: number;
  tax: number;
  total: number;
  paymentMethod: string | null;
  customerName: string | null;
  /** The buyer's tax ID, on a taxpayer document; null on a consumer sale (absent: older server). */
  customerTaxId?: string | null;
  payments: PosPayment[];
  amountTendered: number | null;
  changeDue: number;
  status: PosSaleStatusValue;
  voidedAt?: string | null;
  voidReason?: string | null;
  /** The comprobante fiscal (B02 in the Dominican Republic), when the company has a range in force. */
  fiscalNumber?: string | null;
  /** Its type, as the market's catalogue names it: `E32`, `B02`. */
  fiscalDocumentType?: string | null;
  /** What the ticket prints of an electronic document; null when the sale carries none. */
  fiscalStamp?: FiscalStamp | null;
  /** Where its electronic document stands with the authority, in the journal; null without one. */
  fiscalStatus?: string | null;
  /**
   * Why its electronic document never reached the authority's books, when it did not (QA-05):
   * `REJECTED` (the authority answered no) or `NEVER_DELIVERED` (the regime's rules refused it
   * before it was sent). Either way the ticket can be reissued corrected or voided; null otherwise.
   */
  fiscalCause?: UnreceivedCauseValue | null;
  /** Rung while the till could not reach the server, and not yet received by it (the till's own mark). */
  offline?: boolean;
  createdAt: string;
}

/**
 * The verification an electronic receipt carries on paper (Dominican *Informe Técnico e-CF*
 * §18.2.3). Its fields are null until the document is sealed.
 */
export interface FiscalStamp {
  documentType: string | null;
  status: string;
  securityCode: string | null;
  /** As the signed document states it: printed verbatim. */
  signedAt: string | null;
  verificationUrl: string | null;
  qrDataUri: string | null;
  /** The market's legend while the authority has not received the document (DO: Decreto 587-24, art. 40.1). */
  contingencyLegend: string | null;
}

/** A line coming back, as the server priced it from the sale. */
export interface PosSaleReturnLine {
  lineIndex: number;
  productId: string;
  productName: string;
  price: number;
  quantity: number;
  taxRate: number;
  /** The part of the sale line's discount that goes back with these units; absent: none. */
  discountAmount?: number;
  lineSubtotal: number;
  lineTax: number;
}

/**
 * A return of a till sale and its credit note (DO: E34, or B04 on paper). `late`: rung more than
 * 30 days after the sale, so only the price goes back, without ITBIS (Reglamento 293-11, art. 28).
 */
export interface PosSaleReturn {
  id: string;
  posSaleId: string;
  shiftId: string;
  terminalId: string;
  items: PosSaleReturnLine[];
  subtotal: number;
  tax: number;
  total: number;
  refundMethod: TenderMethod;
  fullReturn: boolean;
  late: boolean;
  reason: string;
  fiscalNumber: string | null;
  fiscalDocumentType: string | null;
  fiscalStamp?: FiscalStamp | null;
  createdAt: string;
}

export interface ReturnSalePayload {
  terminalId: string;
  lines: Array<{ lineIndex: number; quantity: number }>;
  refundMethod: TenderMethod;
  reason: string;
}

/** A contingency declared to the tax authority, as the company registers it. */
export interface ContingencyDeclaration {
  /** The whole company, or only the branches named. */
  scope: FiscalContingencyScopeValue;
  branchIds?: string[];
  reason: string;
  authorityReference?: string;
  /** ISO 8601: when it was declared. */
  startedAt: string;
}

/** The X report of an open shift, the Z report of a closed one. */
export interface ShiftReport {
  shift: PosShift;
  salesCount: number;
  subtotal: number;
  tax: number;
  total: number;
  byMethod: Record<TenderMethod, number>;
  itemsSold: number;
  averageTicket: number;
  voidedCount: number;
  voidedTotal: number;
  /** Sales with a discount, and the discounts on them (absent from an older server). */
  discountsCount?: number;
  discountsTotal?: number;
  /** Returns refunded on the shift (absent from an older server). */
  refundsCount?: number;
  refundsTotal?: number;
  cashRefunds?: number;
  expectedCash: number;
  topProducts: Array<{
    productId: string;
    productName: string;
    quantity: number;
    total: number;
  }>;
  /** The drawer counted note by note at opening and closing (V5; absent from an older server). */
  cashCounts?: { opening: CashCountLine[]; closing: CashCountLine[] };
  /** Each time a supervisor opened the drawer with no sale (V6). */
  drawerOpenings?: Array<{ openedAt: string; openedBy: string; reason: string }>;
}

/**
 * Everything the terminal needs from the API. Only `pos:*` routes (plus the caller's own branches),
 * so a cashier's role needs nothing from the back office to sell. Registering a contingency is the
 * one exception, offered only to whoever already may do it there.
 */
@Injectable({ providedIn: 'root' })
export class PosApiService {
  private readonly http = inject(HttpClient);
  private readonly api = `${environment.apiUrl}/pos`;

  /**
   * The catalogue with the stock this terminal can sell: what the warehouse its sales leave from
   * holds, less what customers' orders have set aside there (INV-07).
   */
  catalogue(terminalId: string): Observable<CatalogueItem[]> {
    return this.http.get<CatalogueItem[]>(`${this.api}/catalog`, { params: { terminalId } });
  }

  context(): Observable<PosContext> {
    return this.http.get<PosContext>(`${this.api}/context`);
  }

  /** The branches this cashier may open a till in, and their default one. */
  myBranches(): Observable<MyBranches> {
    return this.http.get<MyBranches>(
      `${environment.apiUrl}/organizations/branches/mine`,
    );
  }

  activeShift(terminalId: string): Observable<PosShift | null> {
    return this.http.get<PosShift | null>(`${this.api}/shifts/active`, {
      params: { terminalId },
    });
  }

  /** `branchId` omitted: the cashier's default branch, else the headquarters. */
  openShift(
    terminalId: string,
    openingBalance: number,
    branchId?: string | null,
    openingCount?: CashCountLine[],
  ): Observable<PosShift> {
    return this.http.post<PosShift>(`${this.api}/shifts`, {
      terminalId,
      openingBalance,
      ...(branchId ? { branchId } : {}),
      ...(openingCount?.length ? { openingCount } : {}),
    });
  }

  closeShift(shiftId: string, closingBalance: number, consent: Consent<'close_till_shift'>, closingNotes?: string, closingCount?: CashCountLine[]): Observable<PosShift> {
    return this.http.post<PosShift>(`${this.api}/shifts/${shiftId}/close`, {
      closingBalance,
      ...(closingNotes ? { closingNotes } : {}),
      ...(closingCount?.length ? { closingCount } : {}),
    });
  }

  /** A supervisor opens the drawer with no sale, and says why (V6). */
  recordDrawerOpening(shiftId: string, reason: string, consent: Consent<'open_till_drawer'>): Observable<{ id: string; openedAt: string }> {
    return this.http.post<{ id: string; openedAt: string }>(`${this.api}/shifts/${shiftId}/drawer-openings`, { reason });
  }

  shiftReport(shiftId: string): Observable<ShiftReport> {
    return this.http.get<ShiftReport>(`${this.api}/shifts/${shiftId}/report`);
  }

  /**
   * Ring a sale. `idempotencyKey` identifies THIS sale: a retry of the same cart after a lost
   * response sends the same key, so the server returns the sale it already recorded instead of
   * ringing — and moving the stock of — a second one. The route requires it.
   */
  processSale(
    payload: ProcessSalePayload,
    idempotencyKey: string,
  ): Observable<PosSale> {
    return this.http.post<PosSale>(`${this.api}/sales`, payload, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  /** The comprobantes the server holds for this terminal's offline sales; its device's too, named. */
  offlineNumbers(terminalId: string, deviceId: string | null): Observable<OfflineHolding> {
    let params = new HttpParams().set('terminalId', terminalId);
    if (deviceId) params = params.set('deviceId', deviceId);
    return this.http.get<OfflineHolding>(`${this.api}/offline-numbers`, { params });
  }

  /** Register a contingency already declared to the authority (`settings:edit_company`). */
  declareContingency(declaration: ContingencyDeclaration): Observable<unknown> {
    return this.http.post(`${environment.apiUrl}/einvoicing/contingencies`, declaration);
  }

  /** Top them up to what the company's policy says, drawn now from its ranges. */
  reserveOfflineNumbers(terminalId: string, deviceId: string | null, idempotencyKey: string): Observable<OfflineHolding> {
    return this.http.post<OfflineHolding>(
      `${this.api}/offline-numbers`,
      { terminalId, ...(deviceId ? { deviceId } : {}) },
      { headers: { 'Idempotency-Key': idempotencyKey } },
    );
  }

  /** Give back numbers this till has erased without printing any of them. */
  releaseOfflineNumbers(terminalId: string, fiscalNumbers: string[]): Observable<{ released: number }> {
    return this.http.post<{ released: number }>(`${this.api}/offline-numbers/release`, { terminalId, fiscalNumbers });
  }

  /** The terminal's purchases recorded twice whose online sale still stands. */
  offlineDuplicates(terminalId: string): Observable<DuplicatedSale[]> {
    return this.http.get<DuplicatedSale[]>(`${this.api}/offline-duplicates`, { params: { terminalId } });
  }

  /** Whether this terminal may sign without the server, and where its device's request stands. */
  signingState(terminalId: string, fingerprint: string | null): Observable<TerminalSigningState> {
    return this.http.get<TerminalSigningState>(`${this.api}/offline-signing/terminal`, {
      params: { terminalId, ...(fingerprint ? { fingerprint } : {}) },
    });
  }

  /** Supervisor only (`pos:manage_shifts`): ask the company to authorise this device. */
  requestSigningDevice(terminalId: string, publicKey: string): Observable<TerminalSigningState> {
    return this.http.post<TerminalSigningState>(`${this.api}/offline-signing/devices`, { terminalId, publicKey });
  }

  /** The company's signing key, sealed for this device, and what it needs to issue by itself. */
  signingKit(terminalId: string, deviceId: string): Observable<OfflineSigningKit> {
    return this.http.post<OfflineSigningKit>(`${this.api}/offline-signing/kit`, { terminalId, deviceId });
  }

  /** One sale as its ticket prints it, with its electronic document's verification as it stands now. */
  sale(saleId: string): Observable<PosSale> {
    return this.http.get<PosSale>(`${this.api}/sales/${encodeURIComponent(saleId)}`);
  }

  /** The shift's sales, newest first. */
  listSales(shiftId: string): Observable<PosSale[]> {
    return this.http.get<PosSale[]>(`${this.api}/sales`, {
      params: new HttpParams().set('shiftId', shiftId),
    });
  }

  /**
   * A sale of any shift, found by the comprobante printed on its ticket (B02…, E32…): how a
   * return of an earlier day's sale is found. Empty when no sale carries it.
   */
  findSaleByFiscalNumber(fiscalNumber: string): Observable<PosSale[]> {
    return this.http.get<PosSale[]>(`${this.api}/sales`, {
      params: new HttpParams().set('fiscalNumber', fiscalNumber),
    });
  }

  /** A sale's returns so far, each with its credit note's verification, oldest first. */
  saleReturns(saleId: string): Observable<PosSaleReturn[]> {
    return this.http.get<PosSaleReturn[]>(`${this.api}/sales/${encodeURIComponent(saleId)}/returns`);
  }

  /**
   * Supervisor only (`pos:manage_shifts`): goods back, money back from this till's open shift, and
   * the credit note that cites the sale. The amounts are the server's; the till says what came back.
   */
  returnSale(
    saleId: string,
    payload: ReturnSalePayload,
    idempotencyKey: string,
    consent: Consent<'return_till_sale'>,
  ): Observable<PosSaleReturn> {
    return this.http.post<PosSaleReturn>(
      `${this.api}/sales/${encodeURIComponent(saleId)}/returns`,
      payload,
      { headers: { 'Idempotency-Key': idempotencyKey } },
    );
  }

  /**
   * A ticket whose e-CF the authority rejected, sent again (audit 2026-12-12, N-02): under the same
   * number where the DGII did not consume it, a new one otherwise. Supervisor only.
   */
  reissueRejectedSale(
    saleId: string,
    request: { reason: string; customerTaxId?: string | null; customerName?: string | null },
    idempotencyKey: string,
    consent: Consent<'reissue_till_sale'>,
  ): Observable<PosSale> {
    return this.http.post<PosSale>(`${this.api}/sales/${saleId}/rejection/reissue`, request, {
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  /** Supervisor only (`pos:manage_shifts`), on an open shift, with a reason. */
  voidSale(
    saleId: string,
    reason: string,
    idempotencyKey: string,
    consent: Consent<'void_till_sale'>,
  ): Observable<PosSale> {
    return this.http.post<PosSale>(
      `${this.api}/sales/${saleId}/void`,
      { reason },
      { headers: { 'Idempotency-Key': idempotencyKey } },
    );
  }
}
