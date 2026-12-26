import { ValidationPipe } from '@nestjs/common';
import { UpdateInvoiceDraftDto } from './create-invoice.dto';

/**
 * `PUT /invoices/:id` replaces a draft's contents and does not issue.
 *
 * It took the creation DTO, whose `issue` flag defaults to issuing; the edit endpoint accepted
 * `issue: true` and ignored it, so a caller believed it had issued a draft that was still a draft.
 * Issuing is `POST /invoices/:id/issue`. The pipe is configured as `main.ts` configures it.
 */
describe('UpdateInvoiceDraftDto', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const metadata = { type: 'body' as const, metatype: UpdateInvoiceDraftDto };
  const body = {
    customerId: '6f1c1c2e-8f3a-4b0e-9d43-1c2b3a4d5e6f',
    issueDate: '2026-10-15',
    dueDate: '2026-10-15',
    documentDiscountRate: 0.1,
    lineItems: [{ description: 'Servicio', quantity: 1, unitPrice: 100 }],
  };

  it('accepts a draft body', async () => {
    await expect(pipe.transform(body, metadata)).resolves.toBeInstanceOf(UpdateInvoiceDraftDto);
  });

  it('refuses a body that asks to issue', async () => {
    await expect(pipe.transform({ ...body, issue: true }, metadata)).rejects.toMatchObject({ status: 400 });
  });
});
