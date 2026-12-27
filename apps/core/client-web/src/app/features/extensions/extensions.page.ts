import { AuthService } from '../../core/services/auth';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import {
  LucideAngularModule,
  Puzzle,
  Play,
  Trash2,
  ShieldCheck,
  RefreshCw,
} from 'lucide-angular';
import { ListShellComponent } from '../../shared/components/gestures';
import {
  ExecuteExtensionResult,
  ExtensionConsent,
  ExtensionSummary,
  ExtensionsService,
} from './extensions.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ConsequencesService } from '../../core/consequences/consequences.service';
import { NotificationService } from '../../core/services/notification';
import { VX_SORT, sortable } from '../../shared/components/sort';
import { HasPermissionDirective } from '../../shared/directives/has-permission.directive';
import { VxEmptyStateComponent, VxSpinnerComponent } from '../../shared/components/feedback';
import { VxBadgeComponent } from '../../shared/components/badge';
import { refreshable } from '../../core/http/reads/refreshable';

/**
 * The extensions manager: install signed extensions into the tenant, grant them capabilities, run
 * them in the sandbox, and see the result.
 *
 * A deliberately consolidated single page rather than a wizard — installing, consenting and running
 * are the whole loop an operator does when trying an extension, and keeping them on one screen makes
 * the consent gate (capabilities requested vs granted) visible at the moment it matters.
 */
@Component({
  selector: 'app-extensions-page',
  standalone: true,
  imports: [
    VxBadgeComponent,
    VxEmptyStateComponent,
    VxSpinnerComponent,
    HasPermissionDirective,
    ...VX_SORT,
    CommonModule,
    RouterLink,
    ReactiveFormsModule,
    TranslateModule,
    LucideAngularModule,
    ListShellComponent,
    ...VX_FORM_A11Y,
  ],
  templateUrl: './extensions.page.html',
  styleUrls: ['./extensions.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExtensionsPage {
  /** Opened as a section of Settings, which draws the heading. */
  readonly embedded = input(false);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.extensions());
  /** Turns the API's error contract (`code`, `messageKey`, `params`) into the reader's sentence. */
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(ExtensionsService);

  protected readonly PuzzleIcon = Puzzle;
  protected readonly PlayIcon = Play;
  protected readonly TrashIcon = Trash2;
  protected readonly ShieldIcon = ShieldCheck;
  protected readonly RefreshIcon = RefreshCw;

  private readonly auth = inject(AuthService);
  protected readonly extensionsRead = refreshable(() => this.service.list(), { failed: 'errors.unexpected' });
  readonly extensions = computed<ExtensionSummary[]>(() => this.extensionsRead.value() ?? []);
  protected readonly consentsRead = refreshable(() => this.service.consents());
  readonly consents = computed<ExtensionConsent[]>(() => this.consentsRead.value() ?? []);
  readonly busy = signal(false);
  readonly result = signal<ExecuteExtensionResult | null>(null);

  readonly consentByPlugin = computed(() => {
    const map = new Map<string, ExtensionConsent>();
    for (const c of this.consents()) map.set(c.plugin, c);
    return map;
  });

  /**
   * Publishing and revoking act on the catalogue every tenant shares, and need a PLATFORM right
   * that no tenant role grants — `'*'` does not satisfy it. The form was shown to a tenant
   * administrator, who re-entered their password to submit it and then got 403 (QA M-13).
   * Exact strings, matching the server's `hasPlatformPermission`.
   */
  private readonly platformPermissions = computed(() => new Set(this.auth.currentUser()?.permissions ?? []));
  private readonly canManage = computed(() => this.auth.hasPermissions(['extensions:manage']));
  readonly canPublish = computed(() => this.canManage() && this.platformPermissions().has('platform:extensions:publish'));
  readonly canRevoke = computed(() => this.canManage() && this.platformPermissions().has('platform:extensions:revoke'));
  /** What the company consents to is `extensions:install`; without it the switch only tells. */
  readonly canInstall = computed(() => this.auth.hasPermissions(['extensions:install']));

  readonly registerForm = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]],
    version: ['1.0.0', [Validators.required]],
    description: [''],
    capabilities: [''],
    requestedEgress: [''],
    code: ['log("Hello from the extension sandbox");', [Validators.required]],
    // Optional client-side UI (JavaScript). Runs in a sandboxed iframe via the extension runtime.
    uiEntry: [''],
  });

  readonly executeForm = this.fb.group({
    pluginName: ['', [Validators.required]],
  });

  constructor() {
    this.refresh();
  }

  refresh(): void {
    this.extensionsRead.load();
    this.consentsRead.load();
  }

  private parseList(value: string | null | undefined): string[] {
    return (value ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  register(): void {
    if (this.registerForm.invalid) return;
    const v = this.registerForm.getRawValue();
    this.busy.set(true);
    const uiEntry = (v.uiEntry ?? '').trim() || undefined;
    this.service
      .register({
        name: v.name!,
        version: v.version!,
        description: v.description || undefined,
        capabilities: this.parseList(v.capabilities),
        requestedEgress: this.parseList(v.requestedEgress),
        code: v.code!,
        uiEntry,
        // A UI extension contributes a page by default; the runtime reads this to mount it.
        contributes: uiEntry ? { points: [{ type: 'page' }] } : undefined,
      })
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.refresh();
        },
        error: (err) => this.fail(err),
      });
  }

  toggleEnabled(ext: ExtensionSummary): void {
    const current = this.consentByPlugin().get(ext.name);
    this.service
      .setConsent(ext.name, { enabled: !(current?.enabled ?? false) })
      .subscribe({ next: () => this.refresh(), error: (err) => this.fail(err) });
  }

  grantAll(ext: ExtensionSummary, capabilities: string): void {
    this.service
      .setConsent(ext.name, { grantedCapabilities: this.parseList(capabilities), enabled: true })
      .subscribe({ next: () => this.refresh(), error: (err) => this.fail(err) });
  }

  async revoke(ext: ExtensionSummary): Promise<void> {
    const consent = await this.consequences.ask('revoke_extension', { name: ext.name });
    if (!consent) return;
    this.service.revoke(ext.name, consent).subscribe({
      next: () => this.refresh(),
      error: (err) => this.fail(err),
    });
  }

  execute(): void {
    if (this.executeForm.invalid) return;
    this.busy.set(true);
    this.result.set(null);
    this.service.execute({ pluginName: this.executeForm.getRawValue().pluginName! }).subscribe({
      next: (res) => {
        this.result.set(res);
        this.busy.set(false);
      },
      error: (err) => this.fail(err),
    });
  }

  /** An action refused, not the list: its rows stay (it used to put the refusal in their place). */
  private fail(err: unknown): void {
    this.busy.set(false);
    this.notifications.showHttpError(err, 'errors.unexpected');
  }
}
