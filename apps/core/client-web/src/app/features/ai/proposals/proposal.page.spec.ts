import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { NotificationService } from '../../../core/services/notification';
import { CopilotApiService } from '../copilot/copilot-api.service';
import { ProposalPage } from './proposal.page';
import { notificationMock } from '../../../../testing/service-mocks';
import { anyoneWhoCan } from '../../../../testing/screen-access';

const PENDING = {
  id: 'p1', tool: 'draft_quote', summary: 'Cotización para Cliente de prueba', status: 'PROPOSED', channel: 'MCP', afterExternalText: true,
  result: null, error: null,
  preview: { customer: 'Cliente de prueba', currency: 'USD', subtotal: 1000, tax: 180, total: 1180, lines: [{ description: 'Servicio', quantity: 2, unitPrice: 500, subtotal: 1000 }] },
};

describe('ProposalPage', () => {
  let fixture: ComponentFixture<ProposalPage>;
  let api: Record<string, jest.Mock>;

  async function create(proposal = of(PENDING)) {
    api = {
      proposal: jest.fn().mockReturnValue(proposal),
      confirm: jest.fn().mockReturnValue(of({ ...PENDING, status: 'CONFIRMED', result: { label: 'COT-1', destination: { type: 'quote', id: 'q1' } } })),
      reject: jest.fn().mockReturnValue(of({ ...PENDING, status: 'REJECTED' })),
    };
    await TestBed.configureTestingModule({
      imports: [ProposalPage],
      providers: [
        anyoneWhoCan(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'p1' }) } } },
        { provide: CopilotApiService, useValue: api },
        { provide: NotificationService, useValue: notificationMock() },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProposalPage);
    fixture.detectChanges();
  }

  afterEach(() => fixture.destroy());

  it('shows a proposal from an external agent with its warning and lines', async () => {
    await create();
    expect(api['proposal']).toHaveBeenCalledWith('p1');
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('ai.mcp.proposal_from_agent');
    // The server's figures, in the draft's own currency: nothing on this page multiplies them again.
    expect(text).toMatch(/Servicio.*1[.,]?000[.,]00.*180[.,]00.*1[.,]?180[.,]00/s);
    expect(text).toMatch(/US\$|USD|\$/);
  });

  it('confirms and links to what was created', async () => {
    await create();
    fixture.componentInstance.decide('confirm');
    fixture.detectChanges();
    expect(api['confirm']).toHaveBeenCalledWith('p1');
    expect(fixture.nativeElement.querySelector('a')?.getAttribute('href')).toBe('/quotes/q1/edit');
  });

  it('says so when the proposal does not exist or is not yours', async () => {
    await create(throwError(() => ({ status: 404 })));
    expect(fixture.nativeElement.textContent).toContain('ai.copilot.proposal_not_found');
  });
});
