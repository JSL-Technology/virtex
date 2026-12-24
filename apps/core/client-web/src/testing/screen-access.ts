import { Provider } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../app/core/services/auth';
import { EDIT_PERMISSION_DATA } from '../app/core/modules/screen-access';
import { authServiceMock } from './service-mocks';

/** A person with these permissions, on a screen that is changed with `editPermission`. */
export function provideScreen(options: { held: string[]; editPermission?: string }): Provider[] {
  const data = options.editPermission ? { [EDIT_PERMISSION_DATA]: options.editPermission } : {};
  return [
    { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: options.held }) },
    { provide: ActivatedRoute, useValue: { snapshot: { data } } },
  ];
}

/** Somebody who may open every screen: for a spec about where a link leads, not about who is offered it. */
export const anyoneWhoCan = (): Provider => ({ provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: ['*'] }) });
