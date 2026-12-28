import { TranslateService } from '@ngx-translate/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import type { ConnectedMembers, MemberPresence } from '@virtex/shared/types';
import { NEVER, Observable, Subject, of } from 'rxjs';
import { UserManagementPage } from './user-management.page';
import { UsersService, InviteUserDto, UpdateUserDto } from '../../../core/api/users.service';
import { RolesService } from '../../../core/api/roles.service';
import { NotificationService } from '../../../core/services/notification';
import { WebSocketService } from '../../../core/services/websocket.service';
import { AuthService } from '../../../core/services/auth';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { LucideAngularModule, UserPlus, Save, X, Send, User, History, Trash2, Key, Search, Filter, ArrowUpDown, ArrowUp, ArrowDown, MoreHorizontal, FilePenLine, Ban, UserCog, Mail, ChevronLeft, ChevronRight, Plus, RefreshCw, Power, PowerOff, Building, Lock, Archive, UserCheck, Zap, FileInput, FileOutput, UserCircle2, LogOut } from 'lucide-angular';
import { UserStatus } from '../../../shared/enums/user-status.enum';
import { authServiceMock } from '../../../../testing/service-mocks';
import { ContextMenuService } from '../../../shared/components/context-menu';
import { StepUpActionId } from '../../../core/services/step-up-actions';
import { StepUpService } from '../../../core/services/step-up.service';
import { DialogService } from '../../../core/services/dialog.service';
import { agreedTo } from '../../../../testing/consequences';

const mockUsers: any[] = [
  { id: '1', firstName: 'John', lastName: 'Doe', email: 'john@doe.com', status: UserStatus.ACTIVE, roles: [{id: '1', name: 'Admin'}], organizationId: '1', createdAt: new Date() },
  { id: '2', firstName: 'Jane', lastName: 'Doe', email: 'jane@doe.com', status: UserStatus.PENDING, roles: [{id: '2', name: 'User'}], organizationId: '1', createdAt: new Date() },
];

const mockRoles: any[] = [
    { id: '1', name: 'Admin', permissions: [] },
    { id: '2', name: 'User', permissions: [] },
]

describe('UserManagementPage', () => {
  let component: UserManagementPage;
  let fixture: ComponentFixture<UserManagementPage>;

  const mockUsersService = {
    getUsers: jest.fn(() => of({ data: mockUsers, total: mockUsers.length })),
    // Invitations sent to people who already have an account: listed apart, withdrawable.
    getSentInvitations: jest.fn(() => of([])),
    getPresence: jest.fn((): Observable<ConnectedMembers> => of({ connected: ['1'] })),
    revokeInvitation: jest.fn(() => of({ messageKey: 'users.invitation_revoked' })),
    inviteUser: jest.fn(() => of(mockUsers[0])),
    updateUser: jest.fn(() => of(mockUsers[0])),
    deleteUser: jest.fn(() => of(undefined)),
    // The screen exposes these too; the double stopped at the first four, so the tests could not
    // reach the actions that matter most.
    sendPasswordReset: jest.fn(() => of({ message: 'Correo enviado.' })),
    forceLogout: jest.fn(() => of(undefined)),
    blockAndLogout: jest.fn(() => of(undefined)),
  };

  const presence = new Subject<MemberPresence>();
  const connection = new Subject<void>();

  const mockRolesService = {
    getRoles: jest.fn(() => of(mockRoles)),
  };

  const mockNotificationService = {
    showError: jest.fn(),
    showSuccess: jest.fn(),
  };

  const mockWebSocketService = {
    listen: () => presence,
    connectionReady$: connection,
  };

  // The page reads permissions and the current user, and now drives every mutation through the
  // step-up flow, so the double has to be the real shape rather than two methods.
  const mockAuthService = authServiceMock({ permissions: ['*'] });

  /**
   * Every mutation on this screen is guarded server-side by StepUpGuard and therefore goes
   * through `requireStepUp`, which opens a re-authentication prompt before running the action.
   * The double stands in for the prompt and runs the action straight away, so these tests keep
   * asserting what they are about — the request that gets made — rather than the modal.
   *
   * `requireStepUp` is asserted on separately, so a mutation that stopped requiring it would
   * still be caught.
   */
  // The page asks through DialogService, not `window.confirm`; a stub that always confirms keeps
  // these tests about step-up, which is what they are for.
  const mockDialogService = {
    confirm: jest.fn().mockResolvedValue(true),
  };

  const mockStepUpService = {
    requireStepUp: jest.fn((_scope: unknown, _vcr: unknown, action: () => unknown) => action()),
  };

  beforeEach(() => {
    // The doubles are module-level constants shared by every test, so without this the call
    // counts below accumulate across the file and assert nothing about the test that reads them.
    jest.clearAllMocks();
    mockUsersService.getUsers.mockReturnValue(of({ data: mockUsers, total: 2, page: 1, pageSize: 10 }));
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        UserManagementPage,
        ReactiveFormsModule,
        HasPermissionDirective,
        LucideAngularModule.pick({ UserPlus, Save, X, Send, User, History, Trash2, Key, Search, Filter, ArrowUpDown, ArrowUp, ArrowDown, MoreHorizontal, FilePenLine, Ban, UserCog, Mail, ChevronLeft, ChevronRight, Plus, RefreshCw, Power, PowerOff, Building, Lock, Archive, UserCheck, Zap, FileInput, FileOutput, UserCircle2, LogOut })
      ],
      providers: [
        provideZonelessChangeDetection(),
        { provide: UsersService, useValue: mockUsersService },
        { provide: RolesService, useValue: mockRolesService },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: WebSocketService, useValue: mockWebSocketService },
        { provide: AuthService, useValue: mockAuthService },
        { provide: StepUpService, useValue: mockStepUpService },
        { provide: DialogService, useValue: mockDialogService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(UserManagementPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('names roles in the reader’s language, not by their stored code (CG-27)', () => {
    const translate = TestBed.inject(TranslateService);
    jest.spyOn(translate, 'instant').mockImplementation((key: string | string[]) =>
      key === 'user.role.administrator' ? 'Administrador' : key === 'user.role.no_role' ? 'Sin rol' : String(key),
    );
    expect(component.getRoleNames({ roles: [{ name: 'ADMINISTRATOR' }, { name: 'QA-Caja' }] } as never)).toBe('Administrador, QA-Caja');
    expect(component.getRoleNames({ roles: [] } as never)).toBe('Sin rol');
  });

  it('should load users on init', () => {
    expect(mockUsersService.getUsers).toHaveBeenCalled();
    expect(component.users().length).toBe(2);
    expect(component.totalUsers()).toBe(2);
  });

  describe('who has the application open', () => {
    const marks = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('.user-avatar-small')].map(
        (avatar) => avatar.querySelector('.user-status')?.getAttribute('aria-label')?.split('.').pop() ?? 'unknown',
      );

    it('says it as the server knows it on opening, not once each one moves', () => {
      expect(marks()).toEqual(['connected', 'disconnected']);
    });

    it('follows whoever comes and goes', () => {
      presence.next({ userId: '2', isOnline: true });
      presence.next({ userId: '1', isOnline: false });
      fixture.detectChanges();
      expect(marks()).toEqual(['disconnected', 'connected']);
    });

    it('asks again after a reconnection, and marks nobody absent while it is not known', () => {
      mockUsersService.getPresence.mockReturnValueOnce(of({ connected: ['2'] }));
      connection.next();
      fixture.detectChanges();
      expect(marks()).toEqual(['disconnected', 'connected']);

      mockUsersService.getPresence.mockReturnValueOnce(NEVER);
      fixture = TestBed.createComponent(UserManagementPage);
      fixture.detectChanges();
      expect(marks()).toEqual(['unknown', 'unknown']);
    });
  });

  it('should open invite modal', () => {
    component.openInviteModal();
    expect(component.isEditMode()).toBe(false);
    expect(component.userModalOpen()).toBe(true);
    expect(component.userForm.value.id).toBeNull();
  });

  it('should open edit modal and patch form values', () => {
    const userToEdit = mockUsers[0];
    component.openEditModal(userToEdit);
    expect(component.isEditMode()).toBe(true);
    expect(component.userModalOpen()).toBe(true);
    expect(component.selectedUser).toBe(userToEdit);
    expect(component.userForm.value.firstName).toBe(userToEdit.firstName);
  });

  it('should invite a new user', fakeAsync(() => {
    component.openInviteModal();
    component.userForm.patchValue({
        firstName: 'Test',
        lastName: 'User',
        email: 'test@user.com',
        roleId: '1',
    });
    component.save();
    tick();

    const payload: InviteUserDto = {
        firstName: 'Test',
        lastName: 'User',
        email: 'test@user.com',
        roleId: '1',
    };
    expect(mockUsersService.inviteUser).toHaveBeenCalledWith(payload);
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('settings.user_management.user_invited_successfully');
    // Once when the page loaded, once after saving so the list reflects the change.
    expect(mockUsersService.getUsers).toHaveBeenCalledTimes(2);
  }));

  it('should update an existing user', fakeAsync(() => {
    const userToEdit = mockUsers[0];
    component.openEditModal(userToEdit);
    component.userForm.patchValue({
        firstName: 'John Updated',
        lastName: 'Doe Updated',
        email: 'john.updated@doe.com',
        roleId: '2',
    });
    component.save();
    tick();

    const payload: UpdateUserDto = {
        firstName: 'John Updated',
        lastName: 'Doe Updated',
        email: 'john.updated@doe.com',
        roleId: '2',
    };
    expect(mockUsersService.updateUser).toHaveBeenCalledWith(userToEdit.id, payload);
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('settings.user_management.user_updated_successfully');
    expect(mockUsersService.getUsers).toHaveBeenCalledTimes(2);
  }));

  it('elimina a una persona después de preguntar, y no si se dice que no', async () => {
    mockDialogService.confirm.mockResolvedValueOnce(false);
    await component.deleteUser(mockUsers[0]);
    expect(mockUsersService.deleteUser).not.toHaveBeenCalled();

    await component.deleteUser(mockUsers[0]);
    expect(mockDialogService.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ variant: 'danger', messageParams: { name: 'John Doe' } }),
    );
    expect(mockUsersService.deleteUser).toHaveBeenCalledWith(mockUsers[0].id, agreedTo('delete_user'));
    expect(mockNotificationService.showSuccess).toHaveBeenCalledWith('settings.user_management.user_deleted_successfully');
    expect(mockUsersService.getUsers).toHaveBeenCalledTimes(2);
  });

  describe('las acciones de una persona, en el menú común (V-24)', () => {
    const itemsFor = (user: (typeof mockUsers)[number]) => {
      const open = jest.spyOn(TestBed.inject(ContextMenuService), 'open').mockImplementation(() => undefined);
      const row = mockUsers.indexOf(user);
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')[row].click();
      const [, sections, context] = open.mock.calls[0];
      return sections.flatMap((section) => section.items).filter((item) => !item.visible || item.visible(context));
    };

    it('las abre desde el botón de la fila, que tiene nombre', () => {
      expect(itemsFor(mockUsers[0]).map((item) => item.id)).toEqual(
        expect.arrayContaining(['edit', 'branches', 'reset-password', 'impersonate', 'force-logout', 'block-and-logout', 'delete']),
      );
      const button = (fixture.nativeElement as HTMLElement).querySelector('button[aria-haspopup="menu"]');
      expect(button?.getAttribute('aria-label')).toBeTruthy();
    });

    it('cada una declara el permiso que el servidor pide', () => {
      const permissions = Object.fromEntries(itemsFor(mockUsers[0]).map((item) => [item.id, item.permission]));
      expect(permissions).toMatchObject({
        edit: 'users:edit',
        'reset-password': 'users:password_reset',
        'force-logout': 'users:force_logout',
        'block-and-logout': 'users:manage_status',
        impersonate: 'users:impersonate',
        delete: 'users:delete',
      });
    });
  });

  /**
   * The guarantee this screen lost and regained.
   *
   * Every mutation here is protected server-side by StepUpGuard, which requires a fresh proof of
   * the operator's identity delivered as a cookie. The previous guard expected that proof in a
   * request header no client ever sent, so each of these actions returned 403 — the screen
   * rendered, the buttons worked, and nothing happened. Asserting the action, not just that some
   * step-up occurred, means a mutation cannot quietly be re-scoped to something weaker.
   */
  describe('re-authentication', () => {
    it.each<[string, StepUpActionId, () => void]>([
      ['invite', 'invite_user', () => {
        component.openInviteModal();
        component.userForm.patchValue({ firstName: 'A', lastName: 'B', email: 'a@b.com', roleId: '1' });
        component.save();
      }],
      ['delete', 'delete_user', () => {
        component.deleteUser(mockUsers[0]);
      }],
      ['block', 'block_user', () => {
        component.blockAndLogout(mockUsers[0]);
      }],
      ['force logout', 'force_logout', () => {
        component.forceLogout(mockUsers[0]);
      }],
      ['password reset', 'reset_user_password', () => {
        component.resetPassword(mockUsers[0]);
      }],
      ['impersonate', 'impersonate', () => {
        component.impersonateUser(mockUsers[0]);
      }],
    /*
     * A real `await`, not `fakeAsync` + `tick`.
     *
     * Four of these six go through `DialogService.confirm`, which the page awaits. At the
     * workspace's `es2022` target that `await` compiles to a NATIVE async function, and a native
     * promise does not run on zone.js's patched `Promise` — so `tick()` never flushes it and the
     * step-up call had not happened yet when the assertion ran. The spec used to compile at
     * `es2016`, where TypeScript downlevels `await` into the patched promise and `tick()` does
     * flush it: the test passed against a build of the component that production never runs.
     */
    ])('requires step-up before %s', async (_label, action, act) => {
      act();
      // One turn of the microtask queue per `await` the page performs before the step-up call.
      await Promise.resolve();
      await Promise.resolve();

      expect(mockStepUpService.requireStepUp).toHaveBeenCalledWith(
        // Named, and about somebody: the prompt says to whom (V-37).
        expect.objectContaining({ action, details: expect.arrayContaining([expect.objectContaining({ name: 'person' })]) }),
        expect.anything(),
        expect.any(Function),
      );
    });
  });

});
