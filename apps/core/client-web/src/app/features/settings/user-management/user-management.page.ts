import { SettingsActionsDirective } from '../shell';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { RoleNamePipe, roleLabel } from '../../../shared/pipes/role-name.pipe';
import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
  OnDestroy,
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
import { LucideAngularModule, UserPlus, User, Trash2, Key, MoreHorizontal, FilePenLine, Ban, UserCog, Mail, RefreshCw, PowerOff, MapPin } from 'lucide-angular';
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
import { debounceTime, distinctUntilChanged, Subject, Subscription } from 'rxjs';
import { StepUpService } from '../../../core/services/step-up.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxSpinnerComponent } from '../../../shared/components/feedback';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VX_SELECT } from '../../../shared/components/select';
import { TableSort, VX_SORT, sortable } from '../../../shared/components/sort';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { leaveToWindow } from '../../../core/http/reads/leave-to-window';
import { VxDialogComponent } from '../../../shared/components/dialog';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { StepUpShown, authorization } from '../../../core/services/step-up-actions';

@Component({
  selector: 'app-user-management-page',
  standalone: true,
  imports: [NonePipe, SettingsActionsDirective, ...VX_SORT, ...FORMAT_PIPES, RoleNamePipe,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    HasPermissionDirective,
    ...VX_FORM_A11Y, ...VX_SELECT, VxSpinnerComponent, VxPagerComponent, VxBadgeComponent,
    UserBranchAccessDialogComponent, VxDialogComponent, ...VX_CONTEXT_MENU],
  templateUrl: './user-management.page.html',
  styleUrls: ['./user-management.page.scss'],
})
export class UserManagementPage implements OnInit, OnDestroy {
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

  // Iconos
  protected readonly UserPlusIcon = UserPlus;
  /** The person whose branches are being edited, while that dialog is open. */
  readonly branchAccessUser = signal<{ id: string; name: string } | null>(null);
  protected readonly RefreshCwIcon = RefreshCw;
  protected readonly MoreHorizontalIcon = MoreHorizontal;

  // Formulario
  userForm!: FormGroup;

  // Estado
  users = signal<ApiUser[]>([]);
  roles = signal<Role[]>([]);

  protected readonly roleName = (role: Role): string => roleLabel(this.translate, role.name);
  protected readonly roleId = (role: Role): string => role.id;
  loading = signal(true);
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
  totalUsers = signal(0);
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
  /** A new order is a new result set, from its first page. The initial state is `ngOnInit`'s load. */
  private readonly reloadOnSort = (() => {
    let initial = true;
    return effect(() => {
      this.sort.state();
      if (initial) {
        initial = false;
        return;
      }
      untracked(() => {
        this.currentPage.set(1);
        this.loadUsers();
      });
    });
  })();

  private searchSubject = new Subject<string>();
  private subscriptions = new Subscription();

  totalPages = computed(() => Math.ceil(this.totalUsers() / this.pageSize()));

  /**
   * Invitations sent to people who already have an account. They are not members yet — they have
   * been ASKED — so they are listed apart from the table of members, and can be withdrawn.
   */
  sentInvitations = signal<SentInvitation[]>([]);

  /** Lo que significa cada situación de una cuenta. El color lo pone `vx-badge`, una vez. */
  private readonly statusToneMap: Record<UserStatus, VxTone> = {
    [UserStatus.ACTIVE]: 'ok',
    [UserStatus.PENDING]: 'warning',
    [UserStatus.BLOCKED]: 'danger',
    [UserStatus.ARCHIVED]: 'neutral',
    [UserStatus.INACTIVE]: 'neutral',
  };

  ngOnInit(): void {
    this.buildForm();
    this.loadRoles();
    this.loadUsers();
    this.loadSentInvitations();

    const searchSubscription = this.searchSubject
      .pipe(debounceTime(300), distinctUntilChanged())
      .subscribe((term) => {
        this.searchTerm.set(term);
        this.currentPage.set(1);
        this.loadUsers();
      });

    const wsSubscription = this.webSocketService
      .listen<{ userId: string; isOnline: boolean }>('user-status-update')
      .subscribe((data) => {
        this.users.update((currentUsers) =>
          currentUsers.map((user) =>
            user.id === data.userId ? { ...user, isOnline: data.isOnline } : user
          )
        );
      });

    this.subscriptions.add(searchSubscription);
    this.subscriptions.add(wsSubscription);
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  buildForm(): void {
    this.userForm = this.fb.group({
      id: [null],
      firstName: ['', Validators.required],
      lastName: ['', Validators.required],
      email: ['', [Validators.required, Validators.email]],
      roleId: [null, Validators.required],
      department: [''],
      invitationMessage: [''],
    });
  }

  loadUsers(): void {
    this.loading.set(true);
    const options = {
      page: this.currentPage(),
      pageSize: this.pageSize(),
      searchTerm: this.searchTerm(),
      statusFilter: this.statusFilter(),
      sortColumn: this.sortColumn(),
      sortDirection: this.sortDirection(),
    };

    this.usersService.getUsers(options).subscribe({
      next: (response) => {
        this.users.set(response.data);
        this.totalUsers.set(response.total);
        this.loading.set(false);
      },
      error: () => {
        this.notificationService.showError('settings.user_management.users_could_not_loaded');
        this.loading.set(false);
      },
    });
  }

  loadSentInvitations(): void {
    this.usersService.getSentInvitations().subscribe({
      next: (list) => this.sentInvitations.set(list ?? []),
      // The member list is what matters on this page; a missing side panel must not block it.
      error: () => this.sentInvitations.set([]),
    });
  }

  async revokeInvitation(invitation: SentInvitation): Promise<void> {
    const consent = await this.consequences.ask('withdraw_invitation', { name: `${invitation.firstName} ${invitation.lastName}`.trim() || invitation.email });
    if (!consent) return;
    this.usersService.revokeInvitation(invitation.id, consent).subscribe({
      next: () => {
        this.sentInvitations.update((list) => list.filter((item) => item.id !== invitation.id));
        this.notificationService.showSuccess('settings.user_management.invitation_revoked');
      },
      error: (error: unknown) => this.notificationService.showHttpError(error, 'settings.user_management.invitation_revoke_failed'),
    });
  }

  loadRoles(): void {
    this.rolesService
      .getRoles()
      .pipe(leaveToWindow())
      .subscribe((roles) => this.roles.set(roles));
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

    this.loading.set(true);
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
            this.loadUsers();
          },
          error: (err) => {
            this.notificationService.showHttpError(err, 'errors.update_user');
            this.loading.set(false);
          },
          complete: () => this.loading.set(false),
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
            this.loadUsers();
            this.loadSentInvitations();
          },
          error: (err) => {
            this.notificationService.showHttpError(err, 'errors.invite_user');
            this.loading.set(false);
          },
          complete: () => this.loading.set(false),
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
          this.loadUsers();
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
          this.loadUsers();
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
    const term = (event.target as HTMLInputElement).value;
    this.searchSubject.next(term);
  }

  applyStatusFilter(status: string): void {
    this.statusFilter.set(status);
    this.currentPage.set(1);
    this.loadUsers();
  }

  sortTable(column: 'firstName' | 'email' | 'status'): void {
    this.sort.toggle(column);
  }

  changePageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(1);
    this.loadUsers();
  }

  changePage(page: number): void {
    if (page > 0 && page <= this.totalPages()) {
      this.currentPage.set(page);
      this.loadUsers();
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
