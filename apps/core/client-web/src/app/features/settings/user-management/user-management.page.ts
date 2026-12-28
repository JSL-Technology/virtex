import { SettingsActionsDirective } from '../shell';
import { emailField } from '@virtex/shared/formats';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { RoleNamePipe, roleLabel } from '../../../shared/pipes/role-name.pipe';
import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
  DestroyRef,
  ViewContainerRef,
  effect,
  untracked,
} from '@angular/core';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { LucideAngularModule, UserPlus, Trash2, Key, MoreHorizontal, FilePenLine, Ban, UserCog, Mail, RefreshCw, PowerOff, MapPin } from 'lucide-angular';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { UserBranchAccessDialogComponent } from './branch-access/branch-access.dialog';
import {
  InviteUserDto,
  UpdateUserDto,
  UsersService,
  SentInvitation,
} from '../../../core/api/users.service';
import { Role, RolesService } from '../../../core/api/roles.service';
import { AuthService } from '../../../core/services/auth';
import { User as ApiUser } from '../../../shared/interfaces/user.interface';
import { UserStatus } from '../../../shared/enums/user-status.enum';
import { WebSocketService } from '../../../core/services/websocket.service';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StepUpService } from '../../../core/services/step-up.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxErrorStateComponent, VxSpinnerComponent } from '../../../shared/components/feedback';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VX_SELECT } from '../../../shared/components/select';
import { TableSort, VX_SORT, sortable } from '../../../shared/components/sort';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { leaveToWindow } from '../../../core/http/reads/leave-to-window';
import { VxDialogComponent } from '../../../shared/components/dialog';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { StepUpShown, authorization } from '../../../core/services/step-up-actions';
import { refreshable } from '../../../core/http/reads/refreshable';

@Component({
  selector: 'app-user-management-page',
  standalone: true,
  imports: [NonePipe, SettingsActionsDirective, ...VX_SORT, ...FORMAT_PIPES, RoleNamePipe,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    HasPermissionDirective,
    ...VX_FORM_A11Y, ...VX_SELECT, VxErrorStateComponent, VxSpinnerComponent, VxPagerComponent, VxBadgeComponent,
    UserBranchAccessDialogComponent, VxDialogComponent, ...VX_CONTEXT_MENU],
  templateUrl: './user-management.page.html',
  styleUrls: ['./user-management.page.scss'],
})
export class UserManagementPage implements OnInit {
  /** Sortable by its headers (QA B-01). */
  readonly invitationsTable = sortable(() => this.sentInvitations(), { name: (invitation) => `${invitation.firstName} ${invitation.lastName}`, role: (invitation) => roleLabel(this.translate, invitation.roleName) });
  private readonly translate = inject(TranslateService);
  private readonly consequences = inject(ConsequencesService);
  // Servicios
  private fb = inject(FormBuilder);
  private usersService = inject(UsersService);
  private rolesService = inject(RolesService);
  private notificationService = inject(NotificationService);
  private webSocketService = inject(WebSocketService);
  public authService = inject(AuthService);
  // Every mutation below is guarded server-side by StepUpGuard: the request must carry a fresh
  // proof of the operator's own identity. Nothing on this screen worked before, because the
  // previous guard expected that proof in a request header no client ever sent.
  private stepUp = inject(StepUpService);
  private viewContainerRef = inject(ViewContainerRef);
  private readonly destroyRef = inject(DestroyRef);

  // Iconos
  protected readonly UserPlusIcon = UserPlus;
  /** The person whose branches are being edited, while that dialog is open. */
  readonly branchAccessUser = signal<{ id: string; name: string } | null>(null);
  protected readonly RefreshCwIcon = RefreshCw;
  protected readonly MoreHorizontalIcon = MoreHorizontal;

  // Formulario
  userForm!: FormGroup;

  // Estado
  protected readonly usersRead = refreshable(
    () =>
      this.usersService.getUsers({
        page: this.currentPage(),
        pageSize: this.pageSize(),
        searchTerm: this.searchTerm(),
        statusFilter: this.statusFilter(),
        sortColumn: this.sortColumn(),
        sortDirection: this.sortDirection(),
      }),
    { failed: 'settings.user_management.users_could_not_loaded' },
  );
  readonly users = computed<ApiUser[]>(() => this.usersRead.value()?.data ?? []);
  private readonly presenceRead = refreshable(() => this.usersService.getPresence());
  /** Who has a window open. While it is not known nobody is marked: «absent» would be a guess. */
  protected readonly connected = computed<ReadonlySet<string> | undefined>(() => {
    const presence = this.presenceRead.value();
    return presence && new Set(presence.connected);
  });
  protected readonly rolesRead = refreshable(() => this.rolesService.getRoles().pipe(leaveToWindow()));
  roles = computed<Role[]>(() => this.rolesRead.value() ?? []);

  protected readonly roleName = (role: Role): string => roleLabel(this.translate, role.name);
  protected readonly roleId = (role: Role): string => role.id;
  protected readonly saving = signal(false);
  isEditMode = signal(false);
  userModalOpen = signal(false);
  selectedUser: ApiUser | null = null;

  // Paginación y Filtros
  currentPage = signal(1);
  /**
   * Cuántas filas por página, ahora elegible.
   *
   * Era la constante `8`, decidida aquí y distinta de las otras dos del producto (50 en asientos,
   * 50 en nómina). El paginador ofrece 25/50/100 y esta señal recuerda lo elegido.
   */
  pageSize = signal(25);
  readonly totalUsers = computed(() => this.usersRead.latest()?.total ?? 0);
  protected readonly statusOptions = [
    { value: 'all', labelKey: 'users.views.all' },
    { value: 'ACTIVE', labelKey: 'user.status.active' },
    { value: 'ARCHIVED', labelKey: 'user.status.archived' },
    { value: 'PENDING', labelKey: 'user.status.pending' },
    { value: 'BLOCKED', labelKey: 'user.status.blocked' },
  ] as const;

  statusFilter = signal<string>('all');
  searchTerm = signal<string>('');
  /**
   * The order the server applies (QA B-01). The headers had their own handler, whose second click
   * set the direction it already had, and icons bound by `[name]` to objects, so nothing showed.
   * With no column chosen the server's default stands: newest member first.
   */
  readonly sort = new TableSort<unknown, 'firstName' | 'email' | 'status'>();
  readonly sortColumn = computed(() => this.sort.state().key ?? 'createdAt');
  readonly sortDirection = computed<'ASC' | 'DESC'>(() =>
    this.sort.state().key ? (this.sort.state().direction === 'asc' ? 'ASC' : 'DESC') : 'DESC',
  );

  totalPages = computed(() => Math.ceil(this.totalUsers() / this.pageSize()));

  /**
   * Invitations sent to people who already have an account. They are not members yet — they have
   * been ASKED — so they are listed apart from the table of members, and can be withdrawn.
   */
  private readonly invitationsRead = refreshable(() => this.usersService.getSentInvitations());
  readonly sentInvitations = computed<SentInvitation[]>(() => this.invitationsRead.value() ?? []);

  /** Lo que significa cada situación de una cuenta. El color lo pone `vx-badge`, una vez. */
  private readonly statusToneMap: Record<UserStatus, VxTone> = {
    [UserStatus.ACTIVE]: 'ok',
    [UserStatus.PENDING]: 'warning',
    [UserStatus.BLOCKED]: 'danger',
    [UserStatus.ARCHIVED]: 'neutral',
    [UserStatus.INACTIVE]: 'neutral',
  };

  constructor() {
    /** A new order is a new result set, from its first page. The initial state is `ngOnInit`'s load. */
    let initial = true;
    effect(() => {
      this.sort.state();
      if (initial) {
        initial = false;
        return;
      }
      untracked(() => {
        this.currentPage.set(1);
        this.usersRead.load();
      });
    });
  }

  ngOnInit(): void {
    this.buildForm();
    this.rolesRead.load();
    this.usersRead.load();
    this.invitationsRead.load();

    this.presenceRead.load();

    this.webSocketService
      .listen('user-status-update')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ userId, isOnline }) =>
        this.presenceRead.update(({ connected }) => {
          const others = connected.filter((id) => id !== userId);
          return { connected: isOnline ? [...others, userId] : others };
        }),
      );
    // Whoever came or went while this window was not connected was not told to it.
    this.webSocketService.connectionReady$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.presenceRead.load());
  }

  buildForm(): void {
    this.userForm = this.fb.group({
      id: [null],
      firstName: ['', Validators.required],
      lastName: ['', Validators.required],
      email: ['', [Validators.required, emailField]],
      roleId: [null, Validators.required],
      department: [''],
      invitationMessage: [''],
    });
  }

  async revokeInvitation(invitation: SentInvitation): Promise<void> {
    const consent = await this.consequences.ask('withdraw_invitation', { name: `${invitation.firstName} ${invitation.lastName}`.trim() || invitation.email });
    if (!consent) return;
    this.usersService.revokeInvitation(invitation.id, consent).subscribe({
      next: () => {
        this.invitationsRead.update((list) => list.filter((item) => item.id !== invitation.id));
        this.notificationService.showSuccess('settings.user_management.invitation_revoked');
      },
      error: (error: unknown) => this.notificationService.showHttpError(error, 'settings.user_management.invitation_revoke_failed'),
    });
  }

  openInviteModal(): void {
    this.isEditMode.set(false);
    this.userForm.reset({ roleId: null });
    this.userModalOpen.set(true);
  }

  openEditModal(user: ApiUser): void {
    this.isEditMode.set(true);
    this.selectedUser = user;
    this.userForm.patchValue({
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      roleId: user.roles?.[0]?.id || null,
    });
    this.userModalOpen.set(true);
  }

  closeUserModal(): void {
    this.userModalOpen.set(false);
    this.selectedUser = null;
  }

  /** Whether a field should show its error: only after the user touched it or tried to save. */
  invalid(name: string): boolean {
    const control = this.userForm.get(name);
    return !!control && control.invalid && (control.touched || control.dirty);
  }

  fieldError(name: string): string {
    const control = this.userForm.get(name);
    return control?.hasError('email') ? 'settings.user_management.errors.email_invalid' : 'settings.user_management.errors.required';
  }

  save(): void {
    if (this.userForm.invalid) {
      this.userForm.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    const formValue = this.userForm.value;

    if (this.isEditMode()) {
      const payload: UpdateUserDto = {
        firstName: formValue.firstName,
        lastName: formValue.lastName,
        email: formValue.email,
        roleId: formValue.roleId,
      };
      this.stepUp
        .requireStepUp(authorization('edit_user', this.draftSubject()), this.viewContainerRef, () =>
          this.usersService.updateUser(formValue.id, payload),
        )
        .subscribe({
          next: () => {
            this.notificationService.showSuccess('settings.user_management.user_updated_successfully');
            this.closeUserModal();
            this.usersRead.load();
          },
          error: (err) => {
            this.notificationService.showHttpError(err, 'errors.update_user');
            this.saving.set(false);
          },
          complete: () => this.saving.set(false),
        });
    } else {
      const payload: InviteUserDto = {
        firstName: formValue.firstName,
        lastName: formValue.lastName,
        email: formValue.email,
        roleId: formValue.roleId,
      };
      this.stepUp
        .requireStepUp(authorization('invite_user', this.draftSubject()), this.viewContainerRef, () =>
          this.usersService.inviteUser(payload),
        )
        .subscribe({
          next: () => {
            this.notificationService.showSuccess('settings.user_management.user_invited_successfully');
            this.closeUserModal();
            this.usersRead.load();
            this.invitationsRead.load();
          },
          error: (err) => {
            this.notificationService.showHttpError(err, 'errors.invite_user');
            this.saving.set(false);
          },
          complete: () => this.saving.set(false),
        });
    }
  }

  /**
   * What can be done to a person: on the row's button, its right click and the keyboard, in the
   * product's one menu. This page drew its own, which opened past the edge of the window and which
   * no key could reach (auditoría V-24). An item the reader may not use is not offered.
   */
  protected readonly rowMenus: ListMenuConfig<ApiUser> = {
    resource: 'users',
    row: ({ entity: user }) =>
      !user
        ? []
        : [
            {
              id: 'account',
              items: [
                { id: 'edit', label: 'settings.user_management.edit_user', icon: FilePenLine, permission: 'users:edit', run: () => this.openEditModal(user) },
                {
                  id: 'resend-invitation',
                  label: 'settings.user_management.resend_invitation',
                  icon: Mail,
                  permission: 'users:create',
                  visible: () => user.status === UserStatus.PENDING,
                  run: () => this.resendInvitation(user),
                },
                {
                  id: 'branches',
                  label: 'branches.access.menu',
                  icon: MapPin,
                  permission: 'branches:manage',
                  run: () => this.branchAccessUser.set({ id: user.id, name: nameOf(user) }),
                },
                { id: 'reset-password', label: 'settings.user_management.reset_password', icon: Key, permission: 'users:password_reset', run: () => this.resetPassword(user) },
              ],
            },
            {
              id: 'access',
              items: [
                { id: 'impersonate', label: 'settings.user_management.impersonate_user', icon: UserCog, permission: 'users:impersonate', run: () => this.impersonateUser(user) },
                { id: 'force-logout', label: 'settings.user_management.force_sign_out', icon: PowerOff, permission: 'users:force_logout', run: () => this.forceLogout(user) },
                { id: 'block-and-logout', label: 'settings.user_management.block_sign_out', icon: Ban, permission: 'users:manage_status', run: () => this.blockAndLogout(user) },
              ],
            },
            {
              id: 'danger',
              items: [{ id: 'delete', label: 'settings.user_management.delete_user', icon: Trash2, danger: true, permission: 'users:delete', run: () => this.deleteUser(user) }],
            },
          ],
  };

  /** Who is being invited or edited, and with which role: a role is what they will be able to do. */
  private draftSubject(): StepUpShown<'invite_user' | 'edit_user'> {
    const { firstName, lastName, email, roleId } = this.userForm.value;
    const role = this.roles().find((candidate) => candidate.id === roleId);
    return {
      person: [`${firstName ?? ''} ${lastName ?? ''}`.trim(), email].filter(Boolean).join(' · '),
      role: role ? this.roleName(role) : null,
    };
  }

  async deleteUser(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('delete_user', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('delete_user', { person: nameOf(user) }), this.viewContainerRef, () => this.usersService.deleteUser(user.id, consent))
      .subscribe({
        next: () => {
          this.notificationService.showSuccess('settings.user_management.user_deleted_successfully');
          this.usersRead.load();
        },
        error: (err) => this.notificationService.showHttpError(err, 'errors.delete_user'),
      });
  }

  /** A pending member gets a new link; the previous one stops working (QA B-02). */
  async resendInvitation(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('resend_invitation', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('resend_invitation', { person: nameOf(user) }), this.viewContainerRef, () => this.usersService.resendInvitation(user.id, consent))
      .subscribe({
        next: ({ email }) => this.notificationService.showSuccess('settings.user_management.invitation_resent', { email }),
        error: (err) => this.notificationService.showHttpError(err, 'errors.send_mail'),
      });
  }

  async resetPassword(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('reset_user_password', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('reset_user_password', { person: nameOf(user) }), this.viewContainerRef, () =>
        this.usersService.sendPasswordReset(user.id, consent),
      )
      .subscribe({
        next: (res) => this.notificationService.showSuccess(res.message),
        error: (err) =>
          this.notificationService.showHttpError(err, 'errors.send_mail'),
      });
  }

  async forceLogout(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('force_logout', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('force_logout', { person: nameOf(user) }), this.viewContainerRef, () =>
        this.usersService.forceLogout(user.id, consent),
      )
      .subscribe({
        next: () => this.notificationService.showSuccess('settings.user_management.user_session_has_closed'),
        error: (err) =>
          this.notificationService.showHttpError(err, 'errors.revoke_session'),
      });
  }

  async blockAndLogout(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('block_user', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('block_user', { person: nameOf(user) }), this.viewContainerRef, () =>
        this.usersService.blockAndLogout(user.id, consent),
      )
      .subscribe({
        next: () => {
          this.notificationService.showSuccess('settings.user_management.user_has_blocked_their_session_closed');
          this.usersRead.load();
        },
        error: (err) =>
          this.notificationService.showHttpError(err, 'errors.block_user'),
      });
  }

  async impersonateUser(user: ApiUser): Promise<void> {
    const consent = await this.consequences.ask('impersonate_user', { name: nameOf(user) });
    if (!consent) return;
    this.stepUp
      .requireStepUp(authorization('impersonate', { person: nameOf(user) }), this.viewContainerRef, () =>
        this.authService.impersonate(user.id, consent),
      )
      .subscribe({
        error: (err) =>
          this.notificationService.showHttpError(err, 'errors.impersonate'),
      });
  }

  onSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
    this.currentPage.set(1);
    this.usersRead.loadSoon();
  }

  applyStatusFilter(status: string): void {
    this.statusFilter.set(status);
    this.currentPage.set(1);
    this.usersRead.load();
  }

  changePageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(1);
    this.usersRead.load();
  }

  changePage(page: number): void {
    if (page > 0 && page <= this.totalPages()) {
      this.currentPage.set(page);
      this.usersRead.load();
    }
  }

  /** The user's roles in the reader's language: «Administrador», not «ADMINISTRATOR» (CG-27, QA R3-M05). */
  getRoleNames(user: ApiUser): string {
    if (!user.roles || user.roles.length === 0) return roleLabel(this.translate, null);
    return user.roles.map((r) => roleLabel(this.translate, r.name)).join(', ');
  }

  statusTone(status: UserStatus): VxTone {
    return this.statusToneMap[status] ?? 'neutral';
  }
}

const nameOf = (user: ApiUser): string => `${user.firstName} ${user.lastName ?? ''}`.trim() || user.email;
