import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Building2, LogOut, LucideAngularModule, RefreshCw } from 'lucide-angular';
import { isCompanyUnavailableReason, type CompanyUnavailableReason } from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';

import { AuthService } from '../../core/services/auth';
import { ActiveOrganizationService } from '../../core/tenancy/active-organization.service';
import { mayPassOnItsOwn, unavailableMessageKey } from '../../core/tenancy/company-availability';
import { pathWithoutOrganization, slugFromUrl } from '../../core/tenancy/organization-url';
import { sanitizeReturnUrl } from '../../core/auth/return-url';
import { VxSpinnerComponent } from '../../shared/components/feedback/spinner.component';
import { NoticeShellComponent } from '../../shared/components/gestures';
import { Organization } from '../../shared/interfaces/user.interface';

/** Otra empresa de la persona, abierta en la misma página. */
interface OtherCompany {
  organization: Organization;
  /** Un árbol y no un texto: la página puede llevar consulta, y `routerLink` codificaría su `?`. */
  url: UrlTree;
}

/**
 * La empresa de esta ventana no se puede atender, por qué, y qué se puede hacer.
 *
 * Llegan aquí dos caminos: `companyAvailabilityGuard`, cuando la sesión ya dice al entrar que la
 * empresa no se puede atender, y el interceptor de la empresa, cuando el servidor empieza a
 * rechazarla mientras se trabaja en ella. Los dos dicen el motivo, la empresa y la página.
 *
 * Lo que la persona puede hacer depende del motivo, no de ella: ningún permiso, plan ni producto
 * abre una empresa en traslado o suspendida. Así que la página ofrece lo que sí está a su alcance:
 * - **volver a intentarlo**, cuando lo que la cierra pasa solo (un traslado que termina);
 * - **sus otras empresas**, cada una abierta en la misma página;
 * - **cerrar la sesión**, cuando no tiene ninguna otra.
 *
 * Vive fuera de las rutas de la empresa, como la de acceso denegado: dentro del armazón, el
 * espacio de trabajo pediría los datos de la empresa que no se puede atender, y cada petición
 * volvería a traer aquí.
 */
@Component({
  selector: 'app-company-unavailable-page',
  standalone: true,
  imports: [LucideAngularModule, NoticeShellComponent, RouterLink, TranslateModule, VxSpinnerComponent],
  templateUrl: './company-unavailable.page.html',
  styleUrls: ['./company-unavailable.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyUnavailablePage {
  protected readonly CompanyIcon = Building2;
  protected readonly RetryIcon = RefreshCw;
  protected readonly SignOutIcon = LogOut;

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly organizations = inject(ActiveOrganizationService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });

  /** Por qué, tal como lo dijo el servidor. Un valor que el contrato no conoce se lee como el genérico. */
  readonly reason = computed<CompanyUnavailableReason>(() => {
    const value = this.query().get('reason');
    return isCompanyUnavailableReason(value) ? value : 'unknown_company';
  });
  readonly reasonKey = computed(() => unavailableMessageKey(this.reason()));

  /**
   * La empresa, si es una de las de esta persona. El slug llega en la dirección, así que la página
   * solo nombra empresas que la sesión ya le dio: un enlace con otro slug no revela si existe.
   */
  readonly company = computed<Organization | null>(() => {
    const slug = this.query().get('org');
    return slug ? (this.organizations.available().find((o) => o.slug === slug) ?? null) : null;
  });

  /**
   * La página que se estaba viendo o abriendo, dentro de esa empresa.
   *
   * También llega en la dirección, y por eso pasa por la misma regla que el destino tras iniciar
   * sesión (`sanitizeReturnUrl`): solo una ruta de este origen y del espacio de trabajo, y además de
   * esta misma empresa. Cualquier otra cosa se ignora y se usa el inicio de la empresa.
   */
  private readonly destination = computed<string | null>(() => {
    const company = this.company();
    const url = sanitizeReturnUrl(this.query().get('url'));
    if (!company?.slug || !url) return null;
    return slugFromUrl(url) === company.slug ? url : null;
  });

  /** La misma página en cada una de sus otras empresas. */
  readonly otherCompanies = computed<OtherCompany[]>(() => {
    const unavailable = this.query().get('org');
    const page = pathWithoutOrganization(this.destination() ?? '/overview');
    return this.organizations
      .available()
      .filter((organization) => !!organization.slug && organization.slug !== unavailable)
      .map((organization) => ({
        organization,
        url: this.router.parseUrl(this.organizations.urlFor(page, organization.slug)),
      }));
  });

  /** Volver a intentarlo, solo cuando lo que cierra la empresa puede pasar solo. */
  readonly canRetry = computed(() => !!this.company() && mayPassOnItsOwn(this.reason()));

  readonly retrying = signal(false);
  /** Se volvió a intentar, y la empresa sigue sin poder atenderse. */
  readonly stillUnavailable = signal(false);

  /**
   * Vuelve a leer la sesión de la empresa, y si ya se puede atender, abre la página que se dejó.
   *
   * Leerla otra vez es lo que hace falta: la sesión ya describe esta empresa, así que navegar sin
   * más pasaría por los guards con la disponibilidad vieja y volvería aquí. Lo que no sea «sigue
   * cerrada» —la persona ya no pertenece a la empresa, la sesión terminó— lo resuelven los guards
   * de la navegación, igual que en cualquier otra.
   */
  retry(): void {
    const company = this.company();
    if (!company?.slug || this.retrying()) return;
    const slug = company.slug;
    this.retrying.set(true);
    this.stillUnavailable.set(false);

    // screen-reads-allow: entra en la empresa; el botón espera la respuesta.
    this.auth
      .adoptOrganization(slug)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((adoption) => {
        this.retrying.set(false);
        const stillClosed =
          adoption === 'failed' ||
          (adoption === 'adopted' && this.auth.currentUser()?.organization?.availability?.available === false);
        if (stillClosed) {
          this.stillUnavailable.set(true);
          return;
        }
        void this.router.navigateByUrl(this.destination() ?? this.organizations.urlFor('/overview', slug));
      });
  }

  /** Una salida deliberada: no hay nada que explicar en la página de inicio de sesión. */
  signOut(): void {
    this.auth.logout();
  }
}
