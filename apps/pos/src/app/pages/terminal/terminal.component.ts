import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  LucideAngularModule,
  ReceiptText,
  ClipboardList,
  Settings,
  Keyboard,
  Maximize,
  Minimize,
  LogOut,
  Building2,
  Wifi,
  WifiOff,
  Store,
} from 'lucide-angular';
import { DEFAULT_TERMINAL_ID } from '@virtex/shared/types';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { environment } from '../../../environments/environment';
import { AuthService } from '../../core/auth.service';
import { DocumentsService } from '../../core/documents.service';
import { PosSale } from '../../core/pos-api.service';
import { TerminalConfigService } from '../../core/terminal-config.service';
import { OfflineTillStore } from '../../state/offline-till.store';
import { TillStore } from '../../state/till.store';
import { ToastService } from '../../core/toast.service';
import { DevicesService } from '../../devices/devices.service';
import { CustomerDisplayPublisher } from '../../devices/customer-display-publisher.service';
import { TranslateService } from '@ngx-translate/core';
import { CatalogPanelComponent } from './components/catalog-panel.component';
import { DiscountDialogComponent, DiscountTarget } from './components/discount-dialog.component';
import { SerialDialogComponent } from './components/serial-dialog.component';
import { WeighDialogComponent } from './components/weigh-dialog.component';
import { DevicesDialogComponent } from './components/devices-dialog.component';
import { JournalDialogComponent } from './components/journal-dialog.component';
import { OfflineDialogComponent } from './components/offline-dialog.component';
import { ParkedDialogComponent } from './components/parked-dialog.component';
import { PaymentDialogComponent } from './components/payment-dialog.component';
import { ReceiptDialogComponent } from './components/receipt-dialog.component';
import { SettingsDialogComponent } from './components/settings-dialog.component';
import { ShortcutsDialogComponent } from './components/shortcuts-dialog.component';
import { ShiftDialogComponent } from './components/shift-dialog.component';
import { TicketPanelComponent } from './components/ticket-panel.component';
import { ToastsComponent } from './components/toasts.component';

type Dialog =
  | 'payment'
  | 'receipt'
  | 'shift'
  | 'journal'
  | 'settings'
  | 'devices'
  | 'shortcuts'
  | 'parked'
  | 'discount'
  | 'offline'
  | null;

/** What the till must say about working without the server, and what its button is called. */
interface OfflineNotice {
  key: string;
  /** Null when its dialog would add nothing. */
  action: string | null;
  count: number;
  /** ISO 8601, for the ones that say until when. */
  until?: string;
  /** A person has to act: nothing goes on by itself. */
  urgent: boolean;
}

/**
 * The till: one full-screen surface — catalogue on the left, ticket on the right, the whole
 * sell/charge loop without navigating away, every frequent action on a function key.
 *
 * This is the point of sale *application*, separate from the ERP: it is deployed on its own, signs
 * in with the same accounts (whoever's role carries `pos:view`), and links back to the ERP for the
 * back office. It merges what used to be two tills — the ERP's embedded screen (payment dialog,
 * change, receipt, customer, product pictures, tax shown at its rate) and this application (sign-in
 * with a second factor, idempotent sales, branch choice, cash-up against the counted drawer).
 */
@Component({
  selector: 'pos-terminal',
  standalone: true,
  imports: [
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    CatalogPanelComponent,
    TicketPanelComponent,
    PaymentDialogComponent,
    ReceiptDialogComponent,
    ShiftDialogComponent,
    JournalDialogComponent,
    SettingsDialogComponent,
    ShortcutsDialogComponent,
    ParkedDialogComponent,
    DiscountDialogComponent,
    SerialDialogComponent,
    WeighDialogComponent,
    DevicesDialogComponent,
    OfflineDialogComponent,
    ToastsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './terminal.component.html',
  styleUrl: './terminal.component.scss',
})
export class TerminalComponent {
  protected readonly till = inject(TillStore);
  protected readonly offline = inject(OfflineTillStore);
  protected readonly auth = inject(AuthService);
  private readonly config = inject(TerminalConfigService);
  private readonly documents = inject(DocumentsService);
  private readonly devices = inject(DevicesService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  /** Keeps the customer's screen in step with the ticket, when this till has one (V6). */
  private readonly customerDisplay = inject(CustomerDisplayPublisher);
  private readonly router = inject(Router);

  private readonly catalog = viewChild(CatalogPanelComponent);

  protected readonly erpUrl = environment.erpUrl;
  /** The default till is named in words, not by its id «main» (QA R3-B09). */
  protected readonly defaultTerminal = DEFAULT_TERMINAL_ID;
  protected readonly icons = {
    journal: ReceiptText,
    shift: ClipboardList,
    settings: Settings,
    shortcuts: Keyboard,
    maximize: Maximize,
    minimize: Minimize,
    logout: LogOut,
    erp: Building2,
    online: Wifi,
    offline: WifiOff,
    brand: Store,
  };

  protected readonly dialog = signal<Dialog>(null);
  /** What the discount dialog grants a discount on, while it is open. */
  protected readonly discountTarget = signal<DiscountTarget>({ kind: 'ticket' });
  protected readonly fullscreen = signal(false);
  protected readonly now = signal(new Date());
  protected readonly organization = computed(
    () =>
      this.till.context()?.organization.legalName ||
      this.auth.user()?.organization?.legalName ||
      '',
  );

  /** The contingency the company registered, while it still lets this till issue on paper. */
  private readonly contingencyUntil = computed(() => {
    const until = this.offline.contingencyUntil();
    return until && Date.parse(until) >= this.now().getTime() ? until : null;
  });
  /** The most pressing thing about selling without the server; null when there is nothing to say. */
  protected readonly offlineNotice = computed<OfflineNotice | null>(() => {
    const cutOff = this.offline.offline() && this.till.shiftReady();
    const outlook = this.offline.outlook();
    if (cutOff && this.offline.contingencyMissing()) {
      return { key: 'pos.contingency.missing_notice', action: 'pos.contingency.record', count: 0, urgent: true };
    }
    if (cutOff && !outlook.route) return { key: 'pos.offline_sale.no_numbers_notice', action: null, count: 0, urgent: true };
    const refused = this.offline.refused();
    if (refused > 0) return { key: 'pos.offline_sale.refused_notice', action: 'pos.offline_sale.review', count: refused, urgent: true };
    const pending = this.offline.pending();
    const review = pending > 0 ? 'pos.offline_sale.review' : null;
    if (cutOff) {
      const until = outlook.route === 'ELECTRONIC' ? this.offline.signsUntil() : null;
      const key = until ? 'pos.offline_sale.offline_notice_electronic' : 'pos.offline_sale.offline_notice';
      return { key, action: review, count: outlook.count, ...(until ? { until } : {}), urgent: false };
    }
    const twice = this.offline.duplicates().length;
    if (twice > 0) return { key: 'pos.duplicates.notice', action: 'pos.offline_sale.review', count: twice, urgent: true };
    if (pending > 0) return { key: 'pos.offline_sale.pending_notice', action: review, count: pending, urgent: false };
    // Receipts go out on paper while a contingency lasts: the cashier hands over another document.
    const until = this.contingencyUntil();
    return until ? { key: 'pos.contingency.paper_until', action: null, count: 0, until, urgent: false } : null;
  });

  constructor() {
    this.till.init();
    this.customerDisplay.start();
    const clock = setInterval(() => {
      this.now.set(new Date());
      this.offline.tick(this.till.shiftReady());
    }, 30_000);
    const onFullscreen = () =>
      this.fullscreen.set(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFullscreen);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      document.removeEventListener('fullscreenchange', onFullscreen);
    });
  }

  protected open(dialog: Exclude<Dialog, null>): void {
    if (
      dialog === 'payment' &&
      (this.till.lines().length === 0 ||
        !this.till.canSell() ||
        this.till.discountPastLimit())
    )
      return;
    // Without a contingency nothing may be printed: say it before the money changes hands, not after.
    if (dialog === 'payment' && this.offline.offline() && this.offline.contingencyMissing()) dialog = 'offline';
    // The outage may have ended since the last try: ask again as its dialog opens.
    if (dialog === 'offline' && this.offline.offline()) void this.offline.refreshHolding();
    if ((dialog === 'shift' || dialog === 'journal') && !this.till.shift())
      return;
    this.dialog.set(dialog);
  }

  /**
   * The discount dialog, for a line or for the whole ticket (INV-04). Offered only where the server
   * says what a cashier grants: a till that does not know the policy grants nothing.
   */
  protected openDiscount(target: DiscountTarget): void {
    if (!this.till.discountsOffered() || this.till.lines().length === 0) return;
    if (target.kind === 'line' && !this.till.lines().some((line) => line.productId === target.productId)) return;
    this.discountTarget.set(target);
    this.dialog.set('discount');
  }

  protected closeDialog(): void {
    this.dialog.set(null);
    // Back to the search box: the next scan must land in it.
    queueMicrotask(() => this.catalog()?.focusSearch());
  }

  protected saleCompleted(sale: PosSale): void {
    this.dialog.set('receipt');
    // Cash goes in the drawer: it opens with the ticket, or on its own when tickets are not
    // printed automatically (V6). A sale paid otherwise never opens it.
    const cash = (sale.payments ?? []).some((payment) => payment.method === 'cash');
    if (this.config.autoPrint()) void this.documents.printReceipt(sale, { openDrawer: cash }).catch(() => this.deviceFailed());
    else if (cash) void this.devices.openDrawer();
  }

  /** A ticket that did not print: said once, the sale stands and the cashier reprints. */
  private deviceFailed(): void {
    const failure = this.devices.lastFailure();
    if (failure) this.toast.warning('pos.devices.print_failed', { reason: this.translate.instant('pos.devices.' + failure) });
  }

  protected newSale(): void {
    this.till.lastSale.set(null);
    this.closeDialog();
  }

  protected toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else
      void document.documentElement.requestFullscreen?.().catch(() => void 0);
  }

  /**
   * Cut off, this page is the only one there is: closed or reloaded, it cannot be loaded again, and
   * the key this device signs with goes with it. The browser asks before letting it go.
   */
  @HostListener('window:beforeunload', ['$event'])
  protected onLeave(event: BeforeUnloadEvent): void {
    if (this.offline.offline() && this.till.shiftReady()) event.preventDefault();
  }

  protected logout(): void {
    this.auth
      .logout()
      .subscribe(() => void this.router.navigateByUrl('/login'));
  }

  /**
   * Function keys, so a cashier with a scanner in one hand never reaches for the mouse. Only while
   * no dialog is open — inside one, Enter and Escape belong to the dialog.
   */
  @HostListener('document:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    if (this.dialog()) return;
    const target = event.target as HTMLElement | null;
    const typing = !!target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
    const selected = this.till.selectedId();
    switch (event.key) {
      case 'F1':
        event.preventDefault();
        this.open('shortcuts');
        return;
      case 'F2':
        event.preventDefault();
        this.catalog()?.focusSearch();
        return;
      case 'F3':
        // The selected line's discount; with Shift, or with no line selected, the ticket's.
        event.preventDefault();
        this.openDiscount(
          !event.shiftKey && selected ? { kind: 'line', productId: selected } : { kind: 'ticket' },
        );
        return;
      case 'F4':
        event.preventDefault();
        document
          .querySelector<HTMLInputElement>('[data-testid="pos-customer"]')
          ?.focus();
        return;
      case 'F6':
        event.preventDefault();
        this.open('journal');
        return;
      case 'F7':
        event.preventDefault();
        this.open('shift');
        return;
      case 'F8':
        event.preventDefault();
        this.till.park();
        return;
      case 'F9':
        event.preventDefault();
        this.open('payment');
        return;
    }
    if (typing || !selected) return;
    if (event.key === '+') {
      event.preventDefault();
      this.till.increment(selected, 1);
    } else if (event.key === '-') {
      event.preventDefault();
      this.till.increment(selected, -1);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      this.till.remove(selected);
    }
  }
}
