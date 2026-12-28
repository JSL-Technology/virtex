import { ValidationPipe } from '@nestjs/common';
import { CreateCustomerDto } from './create-customer.dto';
import { UpdateCustomerDto } from './update-customer.dto';

/**
 * How much was billed to a customer is what their invoices say. The customer's own request carried a
 * `totalBilled` that nothing computed: whoever could edit the customer could set it to any figure
 * (audit 2026-12-27, FU-16). The pipe is configured as `main.ts` configures it.
 */
describe('the customer request', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const body = { companyName: 'QA- Colmado La Esquina', country: 'DO' };

  it.each([CreateCustomerDto, UpdateCustomerDto])('takes who they are and no figure of what they were billed (%p)', async (metatype) => {
    await expect(pipe.transform(body, { type: 'body', metatype })).resolves.toBeInstanceOf(metatype);
    await expect(pipe.transform({ ...body, totalBilled: 123456.78 }, { type: 'body', metatype })).rejects.toMatchObject({ status: 400 });
  });
});
