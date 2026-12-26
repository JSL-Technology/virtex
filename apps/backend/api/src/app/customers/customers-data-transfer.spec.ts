import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_PAYMENT_TERM_DAYS } from '@virtex/shared/types';
import { DataTransferRegistry } from '../contracts/data-transfer/data-transfer.registry';
import { ImportCustomerDto } from './dto/import-customer.dto';
import { CustomersDataTransferProvider } from './customers-data-transfer.provider';

/**
 * The import template of customers teaches by example, so its example has to be importable: it offered
 * `LEGAL_ENTITY` as the kind of taxpayer, a value the import itself refuses (R-11).
 */
describe('the import template of customers', () => {
  const dataset = new CustomersDataTransferProvider(new DataTransferRegistry(), {} as never, {} as never, {} as never, {} as never);
  const columns: ReadonlyArray<{ key: string; property: string; example?: string }> = dataset.columns;

  // Read as the import reads a row: every cell is text and converts to what the field takes.
  it('gives examples its own validation accepts', async () => {
    const row = Object.fromEntries(columns.filter((column) => column.example !== undefined).map((column) => [column.property, column.example]));
    const errors = await validate(plainToInstance(ImportCustomerDto, row, { enableImplicitConversion: true }));
    expect(errors.filter((error) => error.property in row)).toEqual([]);
  });

  // The column an older sheet carries (`dias_credito`), read through the company's term of those days (ARQ-11).
  it('reads the credit days of a CSV as the number they are, and refuses what is not one', async () => {
    const read = async (creditDays: unknown) => {
      const dto = plainToInstance(ImportCustomerDto, { creditDays }, { enableImplicitConversion: true });
      const refused = (await validate(dto)).some((error) => error.property === 'creditDays');
      return refused ? 'refused' : dto.creditDays;
    };
    expect(await Promise.all(['30', ' 0 ', 45, null].map(read))).toEqual([30, 0, 45, null]);
    // Past the longest term there is (`MAX_PAYMENT_TERM_DAYS`), and an empty cell, which is no number of days.
    expect(await Promise.all(['treinta', '30.5', '-1', String(MAX_PAYMENT_TERM_DAYS + 1), ''].map(read))).toEqual(Array(5).fill('refused'));
  });

  it('carries the tax regime, which decides what is withheld', () => {
    expect(columns).toContainEqual({ key: 'regimen_tributario', property: 'taxRegime' });
  });
});
