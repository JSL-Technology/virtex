import { DialogService } from '../../../core/services/dialog.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { McpAgentsPanelComponent } from './mcp-agents-panel.component';
import { McpService } from './mcp.service';
import { agreedTo, answering } from '../../../../testing/consequences';

describe('McpAgentsPanelComponent', () => {
  const dialog = answering();
  let fixture: ComponentFixture<McpAgentsPanelComponent>;
  let api: Record<string, jest.Mock | string>;
  let notifications: { showHttpError: jest.Mock };

  async function create(allowed = true) {
    api = {
      endpoint: 'https://api.test/api/v1/mcp',
      grants: jest.fn().mockReturnValue(of([{ id: 'g1', client: 'Claude', scope: 'erp:read erp:draft', since: '2026-10-01T00:00:00Z', lastUsedAt: null }])),
      revoke: jest.fn().mockReturnValue(of(undefined)),
    };
    notifications = { showHttpError: jest.fn() };
    await TestBed.configureTestingModule({
      imports: [McpAgentsPanelComponent],
      providers: [
        { provide: McpService, useValue: api },
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialog },
        { provide: AuthService, useValue: { hasPermissions: () => allowed, hasFeature: () => true } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(McpAgentsPanelComponent);
    fixture.detectChanges();
  }

  afterEach(() => fixture.destroy());

  it('lists the connected agents and the address to connect one', async () => {
    await create();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Claude');
    expect(text).toContain('https://api.test/api/v1/mcp');
    expect(text).toContain('ai.mcp.scope.draft');
  });

  it('disconnects an agent, and keeps it listed when that fails', async () => {
    await create();
    const grant = fixture.componentInstance.grants()[0];
    (api['revoke'] as jest.Mock).mockReturnValueOnce(throwError(() => ({ status: 500 })));
    dialog.confirm.mockResolvedValueOnce(false);
    await fixture.componentInstance.revoke(grant);
    expect(api['revoke']).not.toHaveBeenCalled();

    await fixture.componentInstance.revoke(grant);
    expect(fixture.componentInstance.grants()).toHaveLength(1);
    expect(notifications.showHttpError).toHaveBeenCalled();
    await fixture.componentInstance.revoke(grant);
    expect(api['revoke']).toHaveBeenLastCalledWith('g1', agreedTo('disconnect_ai_agent'));
    expect(fixture.componentInstance.grants()).toHaveLength(0);
  });

  it('shows nothing, and asks for nothing, to someone without the copilot', async () => {
    await create(false);
    expect(api['grants']).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });
});
