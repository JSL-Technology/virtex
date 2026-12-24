import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ModuleInbox } from '@virtex/shared/types';
import { AuthService } from '../services/auth';
import { ActiveOrganizationService } from '../tenancy/active-organization.service';
import { ModuleInboxService } from './module-inbox.service';

const sales = (count: number, complete = true): ModuleInbox => ({ moduleId: 'ventas', count, items: [], complete });

describe('ModuleInboxService', () => {
  const user = signal<{ id: string } | null>({ id: 'u1' });
  const organization = signal<{ id: string } | null>({ id: 'o1' });
  let http: HttpTestingController;
  let inbox: ModuleInboxService;

  beforeEach(() => {
    user.set({ id: 'u1' });
    organization.set({ id: 'o1' });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { currentUser: user } },
        { provide: ActiveOrganizationService, useValue: { organization } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    inbox = TestBed.inject(ModuleInboxService);
  });

  const answer = async (modules: ModuleInbox[]) => {
    const refreshed = inbox.refresh();
    http.expectOne((request) => request.url.endsWith('/me/inbox')).flush(modules);
    await refreshed;
  };

  it('does not know anything until it has asked', async () => {
    expect(inbox.known()).toBe(false);
    await answer([sales(3)]);
    expect(inbox.known()).toBe(true);
    expect(inbox.countFor('ventas')).toBe(3);
    expect(inbox.countFor('compras')).toBe(0);
  });

  it('says when what it counted is a floor', async () => {
    await answer([sales(3), { ...sales(0, false), moduleId: 'compras' }]);
    expect(inbox.total()).toBe(3);
    expect(inbox.complete()).toBe(false);
  });

  it('keeps what it had when the question fails: emptying it would say there is nothing', async () => {
    await answer([sales(3)]);
    const refreshed = inbox.refresh();
    http.expectOne((request) => request.url.endsWith('/me/inbox')).flush(null, { status: 503, statusText: 'Unavailable' });
    await refreshed;
    expect(inbox.total()).toBe(3);
  });

  it('forgets it when the company or the person changes', async () => {
    await answer([sales(3)]);
    organization.set({ id: 'o2' });
    expect(inbox.known()).toBe(false);
    expect(inbox.total()).toBe(0);
    await answer([sales(1)]);
    user.set({ id: 'u2' });
    expect(inbox.total()).toBe(0);
  });

  it('drops the answer of the company that was left while it travelled', async () => {
    const refreshed = inbox.refresh();
    organization.set({ id: 'o2' });
    http.expectOne((request) => request.url.endsWith('/me/inbox')).flush([sales(9)]);
    await refreshed;
    expect(inbox.known()).toBe(false);
  });
});
