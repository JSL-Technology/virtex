import { RoleNamePipe } from '../../../../shared/pipes/role-name.pipe';
import { Component, ElementRef, OnInit, inject, signal, computed, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, Building, Check, ChevronsUpDown, Plus, Settings, Search, Mail, X } from 'lucide-angular';
import { ClickOutsideDirective } from '../../../../shared/directives/click-outside.directive';
import { AuthService } from '../../../../core/services/auth';
import { Organization } from '../../../../shared/interfaces/user.interface';
import { ActiveOrganizationService } from '../../../../core/tenancy/active-organization.service';
import { Router } from '@angular/router';
import { OrganizationInvitationsService, ReceivedInvitation } from '../../../../core/services/organization-invitations.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { StorageUrlPipe } from '../../../../shared/pipes/storage-url.pipe';

@Component({
  selector: 'app-company-switcher',
  standalone: true,
  imports: [RoleNamePipe, CommonModule, TranslateModule, LucideAngularModule, ClickOutsideDirective, StorageUrlPipe],
  templateUrl: './company-switcher.component.html',
  styleUrls: ['./company-switcher.component.scss'],
  host: { '(keydown.escape)': 'escape($event)' },
})
export class CompanySwitcherComponent implements OnInit {
  private readonly consequences = inject(ConsequencesService);
  private authService = inject(AuthService);
  private tenancy = inject(ActiveOrganizationService);
  private router = inject(Router);
  private invitations = inject(OrganizationInvitationsService);

  /** Organizations that have ASKED this person to join. Nothing is granted until they accept. */
  pendingInvitations = this.invitations.received;
  /** The invitation whose answer is in flight, so its buttons cannot be pressed twice. */
  answering = signal<string | null>(null);
  invitationError = signal<string | null>(null);

  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  isOpen = signal(false);
  searchQuery = signal('');
  switching = signal(false);
  /** La CLAVE del aviso, no su texto: quien lo escribe no decide en qué idioma se lee. */
  switchError = signal<string | null>(null);

  //  De la URL, no del token: es la empresa de ESTA ventana. Con dos ventanas en dos empresas,
  //  el token dice una sola cosa y cada ventana tiene que mostrar la suya.
  currentOrg = computed(() => this.tenancy.organization());

  /**
   * Tenants the user can actually switch into.
   *
   * This used to render three hardcoded placeholders ('Virtex Corp', 'Acme Industries',
   * 'Globex Corporation') because the API never exposed the membership list — even though the
   * backend already resolves it from the `user_organizations` join table on every authenticated
   * request. It is now driven by `user.organizations`, which always contains at least the active
   * tenant, so the switcher shows real data instead of fiction.
   */
  private accessibleOrganizations = computed<Organization[]>(
    () => this.authService.currentUser()?.organizations ?? [],
  );

  filteredOrganizations = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const current = this.currentOrg();
    const all = this.accessibleOrganizations();

    // Defensive: keep the active tenant visible even if the membership list is incomplete.
    const list = current && !all.some(o => o.id === current.id) ? [current, ...all] : all;

    if (!query) return list;
    return list.filter(org => org.legalName?.toLowerCase().includes(query));
  });

  protected readonly BuildingIcon = Building;
  protected readonly CheckIcon = Check;
  protected readonly ChevronsUpDownIcon = ChevronsUpDown;
  protected readonly PlusIcon = Plus;
  protected readonly SettingsIcon = Settings;
  protected readonly SearchIcon = Search;
  protected readonly MailIcon = Mail;
  protected readonly XIcon = X;

  ngOnInit(): void {
    // A failure here only hides the section; the switcher itself must keep working.
    this.invitations.refresh().subscribe({ error: () => undefined });
  }

  /**
   * Accept: the organization appears in the list once the session is re-read, because the
   * membership list comes from the server and is never edited on the client.
   */
  acceptInvitation(invitation: ReceivedInvitation, event: Event): void {
    event.stopPropagation();
    if (this.answering()) return;
    this.answering.set(invitation.id);
    this.invitationError.set(null);
    this.invitations.accept(invitation.id).subscribe({
      next: () => {
        this.authService.reloadSession().subscribe({
          next: () => this.answering.set(null),
          error: () => this.answering.set(null),
        });
      },
      error: () => {
        this.answering.set(null);
        this.invitationError.set('main.company_switcher.invitation_answer_failed');
        this.invitations.refresh().subscribe({ error: () => undefined });
      },
    });
  }

  async declineInvitation(invitation: ReceivedInvitation, event: Event): Promise<void> {
    event.stopPropagation();
    if (this.answering()) return;
    const consent = await this.consequences.ask('decline_invitation', { company: invitation.organizationName });
    if (!consent) return;
    this.answering.set(invitation.id);
    this.invitationError.set(null);
    this.invitations.decline(invitation.id, consent).subscribe({
      next: () => this.answering.set(null),
      error: () => {
        this.answering.set(null);
        this.invitationError.set('main.company_switcher.invitation_answer_failed');
      },
    });
  }

  toggleDropdown() {
    this.isOpen.update(v => !v);
    if (this.isOpen()) {
      this.searchQuery.set('');
    }
  }

  closeDropdown() {
    // Never while a switch is in flight: closing would hide the only place the failure is shown.
    if (this.switching()) return;
    this.isOpen.set(false);
  }

  /** Escape closes this list, and not the drawer it is in on a phone; the focus returns to its button. */
  escape(event: Event): void {
    if (!this.isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
    this.closeDropdown();
    this.trigger().nativeElement.focus();
  }

  /**
   * Cambia de empresa navegando.
   *
   * Tuvo dos vidas anteriores, y las dos costaban algo. La primera terminaba en
   * `// In a real app, this would call a service to switch organization.`: la interfaz decía que
   * habías cambiado de empresa y no habías cambiado. La segunda llamaba a
   * `POST /organizations/switch` para emitir tokens nuevos y recargaba la página entera, lo que
   * cerraba todas las pestañas y tiraba el espacio de trabajo — cambiar de empresa costaba la
   * sesión de trabajo completa.
   *
   * Con la empresa en la ruta, cambiarla es ir a la misma página en la otra empresa. No hay
   * recarga, no hay tokens nuevos y no se pierde nada: el espacio de trabajo de cada empresa se
   * guarda con su propia clave y sigue ahí al volver. Y los datos de una no quedan en pantalla
   * junto a los de otra, porque la ventana navega y cada pantalla vuelve a pedir los suyos con la
   * cabecera de la empresa nueva.
   *
   * El token sigue llevando una empresa, y sigue siendo la que se usa cuando una petición no
   * nombra ninguna. No se reemite aquí a propósito: el token lo comparten todas las pestañas, así
   * que reemitirlo por un cambio local volvería a convertir una decisión de ESTA ventana en una
   * decisión de todas, que es exactamente lo que este diseño elimina. Dónde aterriza la próxima
   * sesión lo recuerda `ActiveOrganizationService`, por navegador.
   */
  selectOrganization(org: Organization) {
    const current = this.currentOrg();
    if (current?.id === org.id) {
      this.closeDropdown();
      return;
    }

    this.switching.set(true);
    this.switchError.set(null);

    // Navegar, no recargar. Antes esto llamaba a `POST /organizations/switch` para emitir tokens
    // nuevos y recargaba la página entera, lo que cerraba todas las pestañas y tiraba el espacio
    // de trabajo: cambiar de empresa costaba la sesión de trabajo completa. Con la empresa en la
    // ruta, cambiarla es ir a la misma página en la otra empresa; el espacio de trabajo de cada
    // una se guarda con su propia clave y sigue ahí al volver.
    //
    // Tampoco hace falta cerrar pestañas: las de la otra empresa no se pierden, se quedan donde
    // estaban. Y no hay datos de un inquilino en pantalla junto a los de otro, porque la ventana
    // navega a la nueva empresa y cada pantalla vuelve a pedir sus datos con la cabecera nueva.
    void this.router
      .navigateByUrl(this.tenancy.urlInOrganization(org.slug))
      .then((ok) => {
        this.switching.set(false);
        if (ok) {
          this.tenancy.remember(org.slug);
          this.closeDropdown();
        } else {
          // Un guard rechazó la navegación: la razón la da él, no este menú.
          this.switchError.set('main.company_switcher.switch_failed');
        }
      })
      .catch(() => {
        this.switching.set(false);
        this.switchError.set('main.company_switcher.switch_failed');
      });
  }

  /**
   * Settings › My companies — the list, or straight to adding one. Whether the new company is a
   * subsidiary of this group or an independent one is the first thing asked there.
   */
  openMyCompanies(adding: boolean): void {
    this.isOpen.set(false);
    void this.router.navigate([], { queryParamsHandling: 'preserve', fragment: adding ? 'settings/organizations/new' : 'settings/organizations' });
  }

  onSearch(event: Event) {
    const target = event.target as HTMLInputElement;
    this.searchQuery.set(target.value);
  }
}
