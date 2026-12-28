import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Consent } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import type { Page } from '../../../core/api/page';
import { StepUpShown, authorizing } from '../../../core/services/step-up-actions';

/** Mirrors `BankAccountType` on the server. */
export type BankAccountType = 'CHECKING' | 'SAVINGS' | 'CASH' | 'CREDIT_CARD';

export interface BankAccount {
  id: string;
  name: string;
  /** The catalogue bank, when linked. `bankName` and `swiftBic` are copied from it. */
  bankId: string | null;
  bankName: string | null;
  /**
   * The full number, returned only by the bank-account endpoints, which a reconciliation needs in
   * order to match a statement header. The cash position sends a masked one instead.
   */
  accountNumber: string | null;
  iban: string | null;
  swiftBic: string | null;
  accountType: BankAccountType;
  currencyCode: string;
  glAccountId: string;
  openingBalance: number;
  openingDate: string | null;
  isActive: boolean;
  notes: string | null;
}

export interface CashPositionRow {
  bankAccountId: string;
  name: string;
  bankName: string | null;
  /** Only the last four digits leave the server. */
  accountNumberMasked: string | null;
  currencyCode: string;
  glAccountId: string;
  /** Balance of the control account, in the books' currency. */
  balanceInBaseCurrency: number;
  /**
   * The same balance in `currencyCode` — how many dollars are in the dollar account.
   *
   * `null` when the ledger holds no document-currency amount to derive it from: entries posted
   * before per-line currency existed are in that state permanently, and dividing by today's rate
   * would give a different answer every day. `currencyBalanceUnavailable` says which case it is.
   */
  balanceInAccountCurrency: number | null;
  currencyBalanceUnavailable: 'NOT_RECORDED' | null;
}

export interface CashPosition {
  asOfDate: string;
  baseCurrency: string;
  accounts: CashPositionRow[];
  total: number;
}

export interface BankTransfer {
  id: string;
  date: string;
  amount: number;
  amountReceived: number;
  fee: number;
  fromBankAccountId: string;
  toBankAccountId: string;
  description: string;
  reference: string | null;
  journalEntryId: string | null;
}

/** An institution in the tenant's bank catalogue. */
/** The categories banking regulators license institutions under; translated as `masters.banks.kind.*`. */
export const BANK_KINDS = [
  'multiple_bank',
  'savings_credit_bank',
  'savings_loan_association',
  'credit_corporation',
  'other',
] as const;
export type BankKind = (typeof BANK_KINDS)[number];

export interface Bank {
  id: string;
  name: string;
  legalName?: string | null;
  /** The institution's taxpayer number (RNC in the Dominican Republic). */
  taxId?: string | null;
  kind?: BankKind | null;
  swiftBic: string | null;
  countryCode: string | null;
  localCode: string | null;
  isActive: boolean;
  /** How many of the tenant's bank accounts are held there; present on the list. */
  accountCount?: number;
}

export interface ReferenceBanksStatus {
  country: string | null;
  available: number;
  missing: number;
}

export interface ReferenceBanksImport {
  country: string | null;
  added: number;
  skipped: number;
}

export interface SaveBank {
  name?: string;
  legalName?: string | null;
  taxId?: string | null;
  kind?: BankKind | null;
  swiftBic?: string | null;
  countryCode?: string | null;
  localCode?: string | null;
  isActive?: boolean;
}

export interface CreateBankAccount {
  name: string;
  /** Links the account to a catalogue bank; its name and BIC are then the bank's. */
  bankId?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  iban?: string | null;
  swiftBic?: string | null;
  accountType: BankAccountType;
  currencyCode: string;
  glAccountId: string;
  openingBalance?: number;
  /**
   * The equity or suspense account the opening balance is posted against.
   *
   * Required by the server whenever `openingBalance` is not zero. The balance is a journal entry
   * now, not a column read by nothing: the cash position and every statement come from the ledger,
   * so a figure that never reached the ledger was invisible in all of them.
   */
  openingBalanceAccountId?: string | null;
  openingDate?: string | null;
  notes?: string | null;
}

export type UpdateBankAccount = Partial<
  Omit<CreateBankAccount, 'currencyCode' | 'glAccountId'>
> & { isActive?: boolean };

export interface CreateBankTransfer {
  date: string;
  amount: number;
  fromBankAccountId: string;
  toBankAccountId: string;
  amountReceived?: number;
  fee?: number;
  description: string;
  reference?: string;
}

@Injectable({ providedIn: 'root' })
export class TreasuryService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${environment.apiUrl}/treasury`;

  listBanks(): Observable<Bank[]> {
    return this.http.get<Bank[]>(`${this.apiUrl}/banks`);
  }

  /** How many institutions of the official list for the company's country its catalogue lacks. */
  referenceBanks(): Observable<ReferenceBanksStatus> {
    return this.http.get<ReferenceBanksStatus>(`${this.apiUrl}/banks/reference`);
  }

  /** Adds the ones it lacks; never changes a bank already in the catalogue. */
  importReferenceBanks(): Observable<ReferenceBanksImport> {
    return this.http.post<ReferenceBanksImport>(`${this.apiUrl}/banks/reference-import`, {});
  }

  findBank(id: string): Observable<Bank> {
    return this.http.get<Bank>(`${this.apiUrl}/banks/${id}`);
  }

  createBank(body: SaveBank & { name: string }): Observable<Bank> {
    return this.http.post<Bank>(`${this.apiUrl}/banks`, body);
  }

  /** A changed name or BIC is carried by the server onto every account held at the bank. */
  updateBank(id: string, body: SaveBank): Observable<Bank> {
    return this.http.patch<Bank>(`${this.apiUrl}/banks/${id}`, body, authorizing('edit_bank', { bank: body.name }));
  }

  /** Refused while an account is held at the bank; deactivating is the alternative. */
  removeBank(id: string, consent: Consent<'delete_bank'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/banks/${id}`);
  }

  listBankAccounts(): Observable<BankAccount[]> {
    return this.http.get<BankAccount[]>(`${this.apiUrl}/bank-accounts`);
  }

  findBankAccount(id: string): Observable<BankAccount> {
    return this.http.get<BankAccount>(`${this.apiUrl}/bank-accounts/${id}`);
  }

  createBankAccount(body: CreateBankAccount): Observable<BankAccount> {
    return this.http.post<BankAccount>(`${this.apiUrl}/bank-accounts`, body, authorizing('create_bank_account', { own_account: body.name, account_number: body.accountNumber }));
  }

  /**
   * The currency and the control account are deliberately absent from the update body.
   *
   * The server refuses them whatever is sent, because movements already posted were measured
   * against both; sending them anyway would just make the form appear to accept an edit it cannot.
   */
  updateBankAccount(id: string, body: UpdateBankAccount): Observable<BankAccount> {
    return this.http.patch<BankAccount>(`${this.apiUrl}/bank-accounts/${id}`, body, authorizing('edit_bank_account', { own_account: body.name, account_number: body.accountNumber }));
  }

  cashPosition(asOfDate?: string): Observable<CashPosition> {
    const params = asOfDate ? new HttpParams().set('asOfDate', asOfDate) : undefined;
    return this.http.get<CashPosition>(`${this.apiUrl}/cash-position`, { params });
  }

  /**
   * A page of transfers, newest first.
   *
   * The route returned every transfer the tenant had ever made. A treasury that moves funds daily
   * crosses ten thousand rows in a few years, and the browser was asked to hold all of them.
   */
  listTransfers(query: { page?: number; pageSize?: number } = {}): Observable<Page<BankTransfer>> {
    let params = new HttpParams();
    if (query.page) params = params.set('page', query.page);
    if (query.pageSize) params = params.set('pageSize', query.pageSize);
    return this.http.get<Page<BankTransfer>>(`${this.apiUrl}/bank-transfers`, { params });
  }

  createTransfer(body: CreateBankTransfer, shown: StepUpShown<'transfer_funds'>): Observable<BankTransfer> {
    return this.http.post<BankTransfer>(`${this.apiUrl}/bank-transfers`, body, authorizing('transfer_funds', shown));
  }
}
