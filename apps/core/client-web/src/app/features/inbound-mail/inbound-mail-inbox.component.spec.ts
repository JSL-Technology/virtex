import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { NotificationService } from '../../core/services/notification';
import { InboundMailInboxComponent } from './inbound-mail-inbox.component';
import { InboundMailService, InboundMessage } from './inbound-mail.service';
import { agreedTo, answered } from '../../../testing/consequences';
import { anyoneWhoCan } from '../../../testing/screen-access';

const message = (overrides: Partial<InboundMessage> = {}): InboundMessage => ({
  id: 'm1',
  from: 'ana@supplier.com',
  fromName: 'Ana',
  subject: 'Factura B0100000123',
  receivedAt: '2026-10-22T10:00:00Z',
  status: 'NEEDS_REVIEW',
  reason: null,
  records: [],
  review: { bills: [{ attachmentId: 'a1', fileName: 'factura.pdf', reasons: ['unknown_supplier'], purchaseOrder: { id: 'po-1' } }] },
  attachments: [{ id: 'x1', fileName: 'factura.pdf', mimeType: 'application/pdf', size: 10 }],
  skippedAttachments: [],
  ...overrides,
});

describe('InboundMailInboxComponent', () => {
  const notifications = { showSuccess: jest.fn(), showHttpError: jest.fn() };

  function render(messages: InboundMessage[]) {
    const api = { messages: jest.fn((..._: unknown[]) => of(messages)), dismiss: jest.fn(() => of({ id: 'm1', status: 'DISMISSED' })), restore: jest.fn(() => of({ id: 'm1', status: 'PROCESSED' })), retry: jest.fn(() => of({})) };
    TestBed.configureTestingModule({ imports: [InboundMailInboxComponent], providers: [anyoneWhoCan(), provideRouter([]), { provide: InboundMailService, useValue: api }, { provide: NotificationService, useValue: notifications }] });
    const fixture = TestBed.createComponent(InboundMailInboxComponent);
    fixture.componentRef.setInput('purpose', 'BILLS');
    fixture.detectChanges();
    return { fixture, api };
  }

  it('sends a bill left for review to the form, prefilled, with the order it matched', () => {
    const { fixture } = render([message()]);
    const link: HTMLAnchorElement = fixture.nativeElement.querySelector('.mail-inbox__review a');
    expect(link.getAttribute('href')).toBe('/accounts-payable/new?fromMail=m1&attachment=a1&purchaseOrderId=po-1');
    expect(fixture.nativeElement.textContent).toContain('inbound_mail.bill_reason.unknown_supplier');
  });

  it('links the drafts it made, and lets a message be archived and brought back', async () => {
    const { fixture, api } = render([message({ status: 'PROCESSED', review: null, records: [{ type: 'vendor_bill', id: 'b1', label: 'B01' }] })]);
    expect(fixture.nativeElement.querySelector('.mail-inbox__record').getAttribute('href')).toBe('/accounts-payable/b1');
    api.messages.mockReturnValue(of([]));
    await fixture.componentInstance.dismiss(fixture.componentInstance.messages()[0]);
    expect(api.dismiss).toHaveBeenCalledWith('BILLS', 'm1', agreedTo('dismiss_inbound_message'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.mail-inbox')).toBeNull();

    api.messages.mockReturnValue(of([message()]));
    notifications.showSuccess.mock.lastCall[2].handler();
    await answered();
    expect(api.restore).toHaveBeenCalledWith('BILLS', 'm1');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.mail-inbox')).not.toBeNull();
  });

  it('names every attachment that came to nothing, and why: refused by the mailbox, or kept and not read', () => {
    const { fixture } = render([
      message({
        skippedAttachments: [
          { fileName: 'factura.pdf.exe', reason: 'not_allowed' },
          // Recognised by the malware scanner: refused for what it carried, and said so.
          { fileName: 'pago.pdf', reason: 'infected' },
          // Not judged whole by the scanner: refused, and never called malware.
          { fileName: 'catalogo.pdf', reason: 'unscannable' },
        ],
        review: { bills: [], unread: [{ attachmentId: 'x2', fileName: 'recibo.heic', reason: 'not_allowed' }, { attachmentId: 'x3', fileName: 'foto.jpg', reason: 'unreadable_image' }] },
      }),
    ]);
    const groups = Array.from(fixture.nativeElement.querySelectorAll('.mail-inbox__refused') as NodeListOf<HTMLElement>);
    expect(groups.map((group) => group.querySelector('.mail-inbox__refused-title')?.textContent?.trim())).toEqual([
      'inbound_mail.attachments_not_kept',
      'inbound_mail.attachments_not_read',
    ]);
    const files = (group: HTMLElement) =>
      Array.from(group.querySelectorAll('.mail-inbox__refused-file') as NodeListOf<HTMLElement>).map((file) => file.textContent?.replace(/\s+/g, ' ').trim());
    expect(files(groups[0])).toEqual([
      'factura.pdf.exe inbound_mail.attachment_reason.not_allowed',
      'pago.pdf inbound_mail.attachment_reason.infected',
      'catalogo.pdf inbound_mail.attachment_reason.unscannable',
    ]);
    expect(files(groups[1])).toEqual(['recibo.heic inbound_mail.attachment_reason.not_allowed', 'foto.jpg inbound_mail.attachment_reason.unreadable_image']);
  });

  it('lists no refused attachments when every one was read', () => {
    const { fixture } = render([message()]);
    expect(fixture.nativeElement.querySelector('.mail-inbox__refused')).toBeNull();
  });

  it('shows nothing when nothing arrived', () => {
    const { fixture } = render([]);
    expect(fixture.nativeElement.querySelector('.mail-inbox')).toBeNull();
  });
});
