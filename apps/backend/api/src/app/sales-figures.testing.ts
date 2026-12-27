import { SalesSourceRegistry } from './contracts/sales/sales-source.contract';
import { InvoiceSales } from './invoices/contracts/invoice-sales.source';
import { TillSales } from './pos/contracts/till-sales.source';
import { SalesFigures } from './sales-figures/contracts/sales-figures';

/**
 * The sales figures as the application puts them together, for a test over the database. Here, with
 * `AppModule`, because it knows every module that sells and none of them may know the others.
 */
export function testSalesFigures(): SalesFigures {
  const sources = new SalesSourceRegistry();
  new InvoiceSales(sources).onModuleInit();
  new TillSales(sources).onModuleInit();
  return new SalesFigures(sources);
}
