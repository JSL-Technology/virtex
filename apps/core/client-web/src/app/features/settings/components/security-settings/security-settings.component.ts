
import { Component, OnInit, ChangeDetectionStrategy, inject, signal, DestroyRef, ViewChildren, ViewChild, QueryList, ElementRef, PLATFORM_ID, ViewContainerRef, computed } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { LucideAngularModule, Shield, QrCode, Laptop, Globe, AlertTriangle, CheckCircle, MapPin, Copy, Download, RefreshCw, X, ArrowRight, ImageIcon, User, Mail, Phone, Building, KeyRound, ChevronDown, Fingerprint, Pencil, Trash2, Check, Cloud, HardDrive } from 'lucide-angular';
import { TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../../core/services/auth';
import { SecurityService, Session } from '../../../../core/api/security.service';
import { StepUpService } from '../../../../core/services/step-up.service';
import { DesktopWindowService } from '../../../../core/windows/desktop-window.service';
import { NotificationService } from '../../../../core/services/notification';
import { saveFile } from '../../../../core/files/browser-files';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { from, firstValueFrom } from 'rxjs';
import { Passkey } from '../../../../shared/interfaces/passkey.interface';
import { QRCodeComponent } from 'angularx-qrcode';
import { FormsModule } from '@angular/forms';
import { ConfirmationModalComponent } from '../../../../shared/components/confirmation-modal/confirmation-modal.component';
import { OtpComponent } from '../../../../shared/components/otp/otp.component';
import { token } from '../../../../core/utils/chart-theme';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { DeviceIconComponent } from './device-icon.component';
import { DeviceIconId, deviceIconFor, isDesktopApp } from './device-presentation';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { leaveToWindow } from '../../../../core/http/reads/leave-to-window';
import { authorization } from '../../../../core/services/step-up-actions';
import { CountryNamePipe } from '../../../../shared/pipes/country-name.pipe';

type SetupStep = 'INTRO' | 'EMAIL_VERIFY' | 'QR_SETUP' | 'BACKUP_CODES';

@Component({
  selector: 'app-security-settings',
  standalone: true,
  imports: [CountryNamePipe, NonePipe, CommonModule, LucideAngularModule, TranslateModule, QRCodeComponent, FormsModule, ConfirmationModalComponent, OtpComponent, ...FORMAT_PIPES, ...VX_FORM_A11Y, VxDialogComponent, VxBadgeComponent, DeviceIconComponent],
  templateUrl: './security-settings.component.html',
  styleUrls: ['./security-settings.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecuritySettingsComponent implements OnInit {
  /** The server records an agent it cannot read as `'Unknown'`; that word is not for the screen. */
  protected known(value: string | null | undefined): string | null {
    return value && value !== 'Unknown' ? value : null;
  }

  /** The brand/form-factor icon for a session's device (see `device-presentation`). */
  protected deviceIcon(session: Session): DeviceIconId {
    return deviceIconFor(session);
  }

  /**
   * El nombre del «navegador» para la fila de sesión. La app de escritorio llega como «Electron»
   * desde `bowser`; a un usuario con la aplicación instalada eso no le dice nada, así que se muestra
   * como «Virtex Desktop». Un navegador ilegible («Unknown») cae al texto neutro de siempre.
   */
  protected deviceBrowserLabel(session: Session): string {
    if (isDesktopApp(session)) {
      return this.translate.instant('settings.sessions.desktop_app');
    }
    return this.known(session.browser) ?? this.translate.instant('settings.sessions.unknown_browser');
  }

  private authService = inject(AuthService);
  private securityService = inject(SecurityService);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);
  private translate = inject(TranslateService);
  private stepUpService = inject(StepUpService);
  private viewContainerRef = inject(ViewContainerRef);

  /**
   * Whether a passkey can be ADDED here. Managing existing passkeys (list, rename, revoke) is a set
   * of plain API calls and works anywhere; only the registration ceremony needs an authenticator,
   * which the Electron desktop shell does not provide — so there the «Add» action is replaced with a
   * note directing the user to a browser, rather than a button that silently does nothing.
   */
  protected readonly canAddPasskey = !inject(DesktopWindowService).isDesktop();

  @ViewChild(OtpComponent) otpComponent?: OtpComponent;

  // Icons
  protected readonly ShieldIcon = Shield;
  protected readonly QrCodeIcon = QrCode;
  protected readonly LaptopIcon = Laptop;
  protected readonly GlobeIcon = Globe;
  protected readonly AlertTriangleIcon = AlertTriangle;
  protected readonly CheckCircleIcon = CheckCircle;
  protected readonly MapPinIcon = MapPin;
  protected readonly ChevronDownIcon = ChevronDown;
  protected readonly CopyIcon = Copy;
  protected readonly DownloadIcon = Download;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly ArrowRightIcon = ArrowRight;
  protected readonly XIcon = X;
  protected readonly ImageIcon = ImageIcon;
  protected readonly UserIcon = User;
  protected readonly MailIcon = Mail;
  protected readonly PhoneIcon = Phone;
  protected readonly CompanyIcon = Building;

  currentUser = this.authService.currentUser;

  protected readonly PasskeyIcon = KeyRound;
  protected readonly FingerprintIcon = Fingerprint;
  protected readonly PencilIcon = Pencil;
  protected readonly TrashIcon = Trash2;
  protected readonly CheckIcon = Check;
  protected readonly CloudIcon = Cloud;
  protected readonly HardDriveIcon = HardDrive;
  readonly registeringPasskey = signal(false);

  /** The account's registered passkeys, and the UI state for renaming/removing them. */
  readonly passkeys = signal<Passkey[]>([]);
  readonly passkeysLoading = signal(false);
  readonly editingPasskeyId = signal<string | null>(null);
  readonly editingPasskeyName = signal('');
  readonly removingPasskeyId = signal<string | null>(null);

  /**
   * Registers a passkey for this account.
   *
   * Step-up is proven BEFORE the WebAuthn ceremony, like every other sensitive action here. The
   * `verify` endpoint is `@StepUp(REGISTER_PASSKEY)`, and the server mints the registration
   * challenge (`GET /webauthn/register/options`) with a ~1-minute TTL. If the proof were obtained
   * reactively — the first `verify` 401s, the HTTP interceptor shows the password prompt, then
   * replays — the interactive prompt would sit AFTER the ceremony, the challenge would expire while
   * the user typed, and `verify` came back 400 (and every attempt wasted a ceremony on a guaranteed
   * 401). Proving identity first keeps options → ceremony → verify back-to-back with a fresh
   * challenge, so the interceptor's retry is never needed.
   *
   * `AuthService` already reports success or failure to the reader; a cancelled prompt completes
   * without emitting and a failure rejects, both swallowed here so neither is an unhandled error.
   */
  async registerPasskey(): Promise<void> {
    this.registeringPasskey.set(true);
    try {
      await firstValueFrom(
        this.stepUpService.requireStepUp(authorization('register_passkey'), this.viewContainerRef, () =>
          from(this.authService.registerPasskey()),
        ),
        { defaultValue: undefined },
      );
      // A new credential was (or may have been) added; refresh the managed list either way.
      this.loadPasskeys();
    } catch {
      // Already reported by AuthService (or the step-up prompt).
    } finally {
      this.registeringPasskey.set(false);
    }
  }

  // 2FA State
  is2faEnabled = signal(false);
  showSetupModal = signal(false);
  currentStep = signal<SetupStep>('EMAIL_VERIFY');

  /**
   * El nombre del diálogo, que cambia con el paso.
   *
   * Estaba en un `@switch` dentro de un `<h2>` del cuerpo, así que el diálogo no tenía nombre
   * accesible: un lector de pantalla anunciaba «diálogo» y el título llegaba después, como texto
   * cualquiera. Ahora es el `aria-labelledby` del propio diálogo.
   */
  readonly setupTitle = computed(() => {
    switch (this.currentStep()) {
      case 'INTRO':
        return this.translate.instant('settings.security.two_step_verification');
      case 'EMAIL_VERIFY':
        return this.translate.instant('settings.security.setup_2_fa_title');
      case 'QR_SETUP':
        return this.translate.instant('settings.security.setup_authenticator');
      default:
        return this.translate.instant('settings.security.backup_codes_title');
    }
  });

  // Step 1: Email Verify
  emailCode = signal('');
  isResendingEmail = signal(false);

  // Step 2: QR Setup
  qrCodeData = signal<string>('');
  twoFactorSecret = signal<string>('');
  verificationCode = signal('');

  // Step 3: Backup Codes
  backupCodes = signal<string[]>([]);
  hasSavedBackupCodes = signal(false);

  // Sessions
  sessions = signal<Session[]>([]);
  expandedSessionId = signal<string | null>(null);

  /** Sessions grouped by device — browser, system and kind — current group first (QA M-10). */
  readonly sessionGroups = computed(() => {
    const groups = new Map<string, Session[]>();
    for (const session of this.sessions()) {
      const key = `${session.deviceType}|${session.browser}|${session.os}`;
      groups.set(key, [...(groups.get(key) ?? []), session]);
    }
    const time = (s: Session) => new Date(s.lastActiveAt).getTime() || 0;
    return [...groups.entries()]
      .map(([key, list]) => ({
        key,
        sessions: [...list].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || time(b) - time(a)),
      }))
      .sort((a, b) => Number(b.sessions[0].isCurrent) - Number(a.sessions[0].isCurrent) || time(b.sessions[0]) - time(a.sessions[0]));
  });

  readonly otherSessionCount = computed(() => this.sessions().filter((s) => !s.isCurrent).length);
  private readonly openGroups = signal<ReadonlySet<string>>(new Set());

  isGroupOpen(key: string): boolean {
    return this.openGroups().has(key);
  }

  toggleGroup(key: string): void {
    this.openGroups.update((open) => {
      const next = new Set(open);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** Whether this device/client is the one the caller is signed in from right now. */
  protected groupHasCurrent(group: { sessions: Session[] }): boolean {
    return group.sessions.some((s) => s.isCurrent);
  }

  /**
   * Un clic en la cabecera del grupo: si guarda varias sesiones, se despliega; si es una sola,
   * abre (o cierra) su mapa de ubicación. Así un solo gesto hace lo esperado en cada caso.
   */
  protected onGroupHeadClick(group: { key: string; sessions: Session[] }): void {
    if (group.sessions.length > 1) {
      this.toggleGroup(group.key);
    } else {
      this.toggleSessionDetails(group.sessions[0]);
    }
  }

  /** Teclado para la cabecera desplegable: Enter y Espacio la abren, como un botón. */
  protected onGroupHeadKeydown(group: { key: string; sessions: Session[] }, event: Event): void {
    if (group.sessions.length <= 1) return;
    event.preventDefault();
    this.toggleGroup(group.key);
  }

  /** Signs out every device but this one, behind the same step-up as revoking one. */
  revokeOtherSessions(): void {
    this.stepUpService.requireStepUp(authorization('revoke_other_sessions'), this.viewContainerRef, () => {
      return this.securityService.revokeOtherSessions();
    }).pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({
      next: () => {
        this.loadSessions();
        this.notificationService.showSuccess('auth.other_sessions_have_closed');
      },
      error: () => this.notificationService.showError('settings.security.errors.revoke_failed'),
    });
  }
  private map: any;

  @ViewChildren('mapContainer') mapContainers!: QueryList<ElementRef<HTMLDivElement>>;

  // Confirmation Modal
  showDisableConfirmation = signal(false);

  ngOnInit() {
    this.is2faEnabled.set(!!this.currentUser()?.isTwoFactorEnabled);
    this.loadSessions();
    this.loadPasskeys();
  }

  loadSessions() {
    this.securityService.getActiveSessions()
      .pipe(leaveToWindow(), takeUntilDestroyed(this.destroyRef))
      .subscribe(sessions => this.sessions.set(sessions));
  }

  // --- Passkeys ---

  loadPasskeys() {
    this.passkeysLoading.set(true);
    this.authService.listPasskeys()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (passkeys) => { this.passkeys.set(passkeys); this.passkeysLoading.set(false); },
        error: () => this.passkeysLoading.set(false),
      });
  }

  /** The label to show: the owner's name, or a fallback derived from the sync state. */
  passkeyLabel(passkey: Passkey): string {
    if (passkey.name && passkey.name.trim().length > 0) return passkey.name;
    return this.translate.instant(passkey.synced ? 'settings.security.passkey_synced' : 'settings.security.passkey_device_bound');
  }

  beginRenamePasskey(passkey: Passkey) {
    this.editingPasskeyId.set(passkey.id);
    this.editingPasskeyName.set(passkey.name ?? '');
  }

  cancelRenamePasskey() {
    this.editingPasskeyId.set(null);
    this.editingPasskeyName.set('');
  }

  saveRenamePasskey(passkey: Passkey) {
    const name = this.editingPasskeyName().trim();
    if (!name || name === passkey.name) { this.cancelRenamePasskey(); return; }
    this.authService.renamePasskey(passkey.id, name)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.passkeys.update((list) => list.map((p) => (p.id === updated.id ? updated : p)));
          this.cancelRenamePasskey();
          this.notificationService.showSuccess('settings.security.passkey_renamed');
        },
        error: () => this.notificationService.showError('settings.security.errors.passkey_rename_failed'),
      });
  }

  /**
   * Revoke a passkey. Behind step-up (`REMOVE_PASSKEY`): removing a sign-in factor is as sensitive
   * as disabling 2FA, so the server re-verifies identity before the credential is destroyed.
   */
  removePasskey(passkey: Passkey) {
    this.removingPasskeyId.set(passkey.id);
    this.stepUpService.requireStepUp(authorization('remove_passkey', { passkey: passkey.name }), this.viewContainerRef, () =>
      this.authService.deletePasskey(passkey.id),
    ).pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({
      next: () => {
        this.passkeys.update((list) => list.filter((p) => p.id !== passkey.id));
        this.removingPasskeyId.set(null);
        this.notificationService.showSuccess('settings.security.passkey_removed');
      },
      error: () => {
        this.removingPasskeyId.set(null);
        this.notificationService.showError('settings.security.errors.passkey_remove_failed');
      },
      complete: () => this.removingPasskeyId.set(null),
    });
  }

  // --- 2FA Setup Flow ---

  start2faSetup() {
    this.currentStep.set('INTRO');
    this.emailCode.set('');
    this.showSetupModal.set(true);
  }

  proceedToEmailVerification() {
    this.currentStep.set('EMAIL_VERIFY');
    this.sendEmailVerification();
  }

  closeSetupModal() {
    this.showSetupModal.set(false);
    this.emailCode.set('');
    this.verificationCode.set('');
    this.backupCodes.set([]);
    this.hasSavedBackupCodes.set(false);
  }

  // Step 1 Logic
  sendEmailVerification() {
    this.isResendingEmail.set(true);
    this.securityService.sendEmailVerification()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notificationService.showSuccess('settings.security.email_code_sent');
          this.isResendingEmail.set(false);
        },
        error: () => {
          this.notificationService.showError('settings.security.errors.send_failed');
          this.isResendingEmail.set(false);
        }
      });
  }

  verifyEmailCode(code?: string) {
    const finalCode = code || this.emailCode();
    if (!finalCode || finalCode.length < 6) return;

    this.securityService.verifyEmailVerification(finalCode)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (this.otpComponent) this.otpComponent.handleSuccess(this.translate.instant('common.success'));
          setTimeout(() => this.generateQrCode(), 1000);
        },
        error: () => {
          this.notificationService.showError('settings.security.errors.invalid_code');
          if (this.otpComponent) {
            this.otpComponent.handleError(this.translate.instant('settings.security.errors.invalid_code'));
          }
        }
      });
  }

  // Step 2 Logic
  private generateQrCode() {
    this.securityService.generate2faSecret()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.twoFactorSecret.set(res.secret);
          this.qrCodeData.set(res.otpauthUrl);
          this.currentStep.set('QR_SETUP');
        },
        error: () => {
            this.notificationService.showError('settings.security.errors.setup_failed');
            this.closeSetupModal();
        }
      });
  }

  verifyAndEnable2fa(code?: string) {
    const finalCode = code || this.verificationCode();
    if (!finalCode || finalCode.length < 6) return;

    this.stepUpService.requireStepUp(authorization('enable_2fa'), this.viewContainerRef, () => {
      return this.securityService.enable2fa(finalCode);
    }).pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({
      next: (res: any) => {
        if (this.otpComponent) this.otpComponent.handleSuccess(this.translate.instant('settings.security.2_fa_enabled'));
        setTimeout(() => {
            this.is2faEnabled.set(true);
            this.backupCodes.set(res.backupCodes);
            this.currentStep.set('BACKUP_CODES');
            this.notificationService.showSuccess('settings.security.2_fa_enabled');
        }, 1000);
      },
      error: () => {
        this.notificationService.showError('settings.security.errors.invalid_code');
        if (this.otpComponent) {
          this.otpComponent.handleError(this.translate.instant('settings.security.errors.invalid_code'));
        }
      }
    });
  }

  copySecret() {
      navigator.clipboard.writeText(this.twoFactorSecret()).then(() => {
          this.notificationService.showSuccess('settings.security.copied');
      });
  }

  // Step 3 Logic
  copyBackupCodes() {
      const text = this.backupCodes().join('\n');
      navigator.clipboard.writeText(text).then(() => {
          this.notificationService.showSuccess('settings.security.copied');
      });
  }

  downloadBackupCodes() {
      saveFile({ blob: new Blob([this.backupCodes().join('\n')], { type: 'text/plain' }), fileName: 'backup-codes.txt' });
  }

  completeSetup() {
      if (!this.hasSavedBackupCodes()) {
          this.notificationService.showError('settings.security.confirm_backup_codes');
          return;
      }
      this.closeSetupModal();
      this.authService.reloadSession().subscribe();
  }

  // --- End 2FA Setup Flow ---

  confirmDisable2fa() {
    this.showDisableConfirmation.set(true);
  }

  onDisableConfirmed() {
    this.showDisableConfirmation.set(false);

    this.stepUpService.requireStepUp(authorization('disable_2fa'), this.viewContainerRef, () => {
      return this.securityService.disable2fa();
    }).pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({
      next: () => {
        this.is2faEnabled.set(false);
        this.notificationService.showSuccess('settings.security.2_fa_disabled');
        this.authService.reloadSession().subscribe();
      },
      error: () => this.notificationService.showError('settings.security.errors.two_step_verification_could_not_turned')
    });
  }

  revokeSession(sessionId: string, event: Event) {
    event.stopPropagation();
    const session = this.sessions().find((candidate) => candidate.id === sessionId);
    const device = session && [session.browser, session.os, session.city].filter(Boolean).join(' · ');
    this.stepUpService.requireStepUp(authorization('revoke_session', { device }), this.viewContainerRef, () => {
      return this.securityService.revokeSession(sessionId);
    }).pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe({
      next: () => {
        this.loadSessions();
        this.notificationService.showSuccess('settings.security.session_revoked');
      },
      error: () => this.notificationService.showError('settings.security.errors.revoke_failed')
    });
  }

  disable2fa() {
    this.confirmDisable2fa();
  }

  toggleSessionDetails(session: Session) {
    if (this.expandedSessionId() === session.id) {
      this.expandedSessionId.set(null);
      this.destroyMap();
    } else {
      this.expandedSessionId.set(session.id);
      setTimeout(() => this.initMap(session), 0);
    }
  }

  private async initMap(session: Session) {
    if (!isPlatformBrowser(this.platformId)) return;
    this.destroyMap();
    const L = await import('leaflet');
    const containerRef = this.mapContainers.find(c => c.nativeElement.dataset['sessionId'] === session.id);
    if (!containerRef) return;
    const element = containerRef.nativeElement;
    const lat = session.latitude || 18.4861;
    const lng = session.longitude || -69.9312;

    this.map = L.map(element, {
        center: [lat, lng],
        zoom: 13,
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { attribution: '' }).addTo(this.map);

    L.circleMarker([lat, lng], {
        radius: 8,
        //  Marcador de mapa: se toma del sistema para que el punto de sesión
        //  contraste con el mapa en ambos temas.
        fillColor: token('--warning-solid'),
        color: token('--warning-on-solid'),
        weight: 2,
        opacity: 1,
        fillOpacity: 1
    }).addTo(this.map);
  }

  private destroyMap() {
    if (this.map) {
      this.map.remove();
      this.map = undefined;
    }
  }
}
