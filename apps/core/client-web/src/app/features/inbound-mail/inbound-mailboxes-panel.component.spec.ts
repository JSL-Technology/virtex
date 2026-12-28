import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth';
import { authServiceMock } from '../../../testing/service-mocks';
import { InboundMailService } from './inbound-mail.service';
import { InboundMailboxesPanelComponent } from './inbound-mailboxes-panel.component';

/** The address carries its secret: only whoever manages the mailboxes reads it, or is asked for it. */
describe('InboundMailboxesPanelComponent', () => {
  const mailbox = { purpose: 'BILLS', address: 'bills+qa@in.example.test', active: true, allowedSenders: [] };
  const setup = (held: string[], mailboxes: jest.Mock = jest.fn(() => of({ configured: true, mailboxes: [mailbox] }))) => {
    TestBed.configureTestingModule({
      imports: [InboundMailboxesPanelComponent],
      providers: [
        { provide: InboundMailService, useValue: { mailboxes } },
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: held }) },
      ],
    });
    const fixture = TestBed.createComponent(InboundMailboxesPanelComponent);
    fixture.detectChanges();
    return { mailboxes, el: fixture.nativeElement as HTMLElement };
  };

  it('without the permission it is neither read nor drawn', () => {
    const { el, mailboxes } = setup(['settings:view']);
    expect(mailboxes).not.toHaveBeenCalled();
    expect(el.querySelector('section')).toBeNull();
  });

  it('whoever manages them reads the address', () => {
    const { el } = setup(['inbound_mail:manage']);
    expect(el.querySelector('code')?.textContent).toBe(mailbox.address);
  });

  it('a company whose plan has none sees no panel rather than an empty one', () => {
    const { el } = setup(['inbound_mail:manage'], jest.fn(() => throwError(() => new Error('403'))));
    expect(el.querySelector('section')).toBeNull();
  });
});
