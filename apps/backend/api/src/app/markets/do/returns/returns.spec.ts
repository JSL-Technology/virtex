import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnDataset,
  ReturnEmployeeEventRecord,
  ReturnPayslipRecord,
  ReturnPurchaseRecord,
  ReturnSalesRecord,
} from '../../contracts';
import { FORMAT_607_BOXES, annulled608, annulmentCode, consumerInvoices607, foreign609, novedades, purchases606, sales607, suir } from './index';

/**
 * The DGII's periodic returns, built from the period's facts.
 *
 * The first implementation emitted six pipe-delimited fields for the 607 and five for the 606, with
 * no header line, against published formats of twenty-three boxes each: what it produced could not
 * be uploaded at all. It also reported annulled comprobantes as sales and derived the tax on a
 * purchase by dividing an inclusive total by 1.18.
 *
 * The expected records below are written from the published layouts (Norma General 07-2018), box by
 * box, independently of the generator — a test written from the code agrees with the code.
 */
describe('DGII periodic returns', () => {
  const periodOf = ({ year, month }: { year: number; month: number }) => {
    const mm = String(month).padStart(2, '0');
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { year, month, from: `${year}-${mm}-01`, to: `${year}-${mm}-${last}` };
  };

  const dataset = (
    parts: {
      sales?: readonly ReturnSalesRecord[];
      purchases?: readonly ReturnPurchaseRecord[];
      foreign?: readonly ReturnPurchaseRecord[];
      payslips?: readonly ReturnPayslipRecord[];
      events?: readonly ReturnEmployeeEventRecord[];
      fiscalProfile?: Record<string, string>;
      period?: { year: number; month: number };
      filerTaxId?: string;
    } = {},
  ): ReturnDataset => ({
    filer: {
      taxId: parts.filerTaxId ?? '131-19031-7',
      legalName: 'Mi Empresa SRL',
      country: 'DO',
      fiscalProfile: parts.fiscalProfile ?? { tipoIngreso: '01' },
    },
    period: periodOf(parts.period ?? { year: 2026, month: 8 }),
    sales: async () => parts.sales ?? [],
    purchases: async () => parts.purchases ?? [],
    foreignPurchases: async () => parts.foreign ?? [],
    accounts: async () => [],
    journals: async () => [],
    payslips: async () => parts.payslips ?? [],
    employeeEvents: async () => parts.events ?? [],
    withholdingsSuffered: async () => [],
  });

  const sale = (overrides: Partial<ReturnSalesRecord> = {}): ReturnSalesRecord => ({
    fiscalNumber: 'E310000000001',
    documentType: 'E31',
    issueDate: '2026-08-15',
    counterpartyTaxId: '101234563',
    counterpartyName: 'Cliente SRL',
    modifiedFiscalNumber: null,
    netAmount: 1000,
    taxAmount: 180,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    withheldOn: null,
    settlement: { cash: 1180, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
    annulled: false,
    annulmentCode: null,
    annulmentReason: null,
    origin: 'DOCUMENT',
    ...overrides,
  });

  const purchase = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord => ({
    kind: 'bill',
    reference: 'B0100000001',
    supplierName: 'Suplidor SRL',
    supplierTaxId: '130862346',
    supplierCountry: 'DO',
    fiscalNumber: 'B0100000001',
    modifiedFiscalNumber: null,
    date: '2026-08-10',
    paidOn: null,
    fiscalAttributes: { purchaseCategory: '06' },
    paymentFiscalCode: '01',
    servicesAmount: 0,
    goodsAmount: 1000,
    taxAmount: 180,
    taxWithheld: 0,
    taxProportional: 0,
    taxToCost: 0,
    incomeTaxWithheld: 0,
    exciseAmount: 0,
    otherTaxes: 0,
    serviceCharge: 0,
    total: 1180,
    ...overrides,
  });

  const creditNote = (overrides: Partial<ReturnPurchaseRecord> = {}): ReturnPurchaseRecord =>
    purchase({
      kind: 'credit_note',
      reference: 'ND-2026-000001',
      fiscalNumber: 'B0400000007',
      modifiedFiscalNumber: 'B0100000001',
      date: '2026-08-12',
      // The 606 codes a credit note's «forma de pago» itself; the note carries none.
      paymentFiscalCode: null,
      servicesAmount: 50,
      goodsAmount: 150,
      taxAmount: 36,
      total: 236,
      ...overrides,
    });

  /** The file, or a failure naming the refusal that came back instead. */
  const fileOf = async (filing: MarketReturnFiling, data: ReturnDataset, options = {}): Promise<string> => {
    const result: MarketReturnResult = await filing.build(data, options);
    if (!result.file) throw new Error(`refused: ${result.refusal?.messageKey}`);
    return result.file;
  };

  describe('607 — ventas', () => {
    it('has the twenty-three boxes of the published format, in order', () => {
      expect(FORMAT_607_BOXES).toHaveLength(23);
      expect(FORMAT_607_BOXES[6]).toBe('Fecha de Retención');
      expect(FORMAT_607_BOXES[7]).toBe('Monto Facturado');
      expect(FORMAT_607_BOXES.slice(16)).toEqual([
        'Efectivo',
        'Cheque/Transferencia/Depósito',
        'Tarjeta Débito/Crédito',
        'Venta a Crédito',
        'Bonos o Certificados de Regalo',
        'Permuta',
        'Otras Formas de Ventas',
      ]);
    });

    it('writes the header and a cash sale exactly as the format lays them out', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale()] }));
      const [header, row] = body.split('\r\n');

      // 607 | RNC | período | cantidad de registros
      expect(header).toBe('607|131190317|202608|1');
      //           1         2 3             4 5  6        7 8       9      10   11   12   13   14   15   16   17      18   19   20   21   22   23
      // 5 — tipo de ingreso: one digit, as the DGII's tool writes it (`Mid(campo, 2, 1)` of `01`).
      expect(row).toBe('101234563|1|E310000000001||1|20260815||1000.00|180.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|1180.00|0.00|0.00|0.00|0.00|0.00|0.00');
    });

    it('reports what the customer withheld, and when, from the receipts that carried it', async () => {
      const body = await fileOf(
        sales607,
        dataset({
          sales: [
            sale({
              taxWithheld: 54,
              incomeTaxWithheld: 100,
              withheldOn: '2026-09-10',
              settlement: { cash: 0, transfer: 0, card: 0, credit: 1180, giftCard: 0, swap: 0, other: 0 },
            }),
          ],
        }),
      );
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes[6]).toBe('20260910'); // 7 — Fecha de Retención
      expect(boxes[9]).toBe('54.00'); // 10 — ITBIS retenido por terceros
      expect(boxes[11]).toBe('100.00'); // 12 — Retención renta por terceros
      expect(boxes[19]).toBe('1180.00'); // 20 — Venta a crédito
    });

    it('leaves the withholding date empty when nothing was withheld', async () => {
      // Expected at issuance is not withheld: until a receipt carries it, boxes 7, 10 and 12 are empty.
      const body = await fileOf(sales607, dataset({ sales: [sale()] }));
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes[6]).toBe('');
      expect(boxes[9]).toBe('0.00');
    });

    it('classifies an eleven-digit identifier as a cédula', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale({ counterpartyTaxId: '00112345678' })] }));
      expect(body.split('\r\n')[1].split('|')[1]).toBe('2');
    });

    it('reports the legal service charge in box 16', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale({ serviceCharge: 100 })] }));
      expect(body.split('\r\n')[1].split('|')[15]).toBe('100.00');
    });

    it('leaves a factura de consumo under RD$250,000 out of the TXT: it goes to the summary (NG 10-18)', async () => {
      const ticket = sale({
        fiscalNumber: 'B0200000001',
        documentType: 'B02',
        issueDate: '2026-08-02',
        counterpartyTaxId: null,
        counterpartyName: null,
        netAmount: 100,
        taxAmount: 18,
        total: 118,
        settlement: { cash: 118, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
        origin: 'TILL',
      });
      const body = await fileOf(sales607, dataset({ sales: [sale(), ticket] }));
      expect(body.split('\r\n')).toHaveLength(2);
      expect(body).not.toContain('B0200000001');
    });

    it('writes a factura de consumo of RD$250,000 or more as a line, with the buyer identified', async () => {
      const large = sale({
        fiscalNumber: 'E320000000009',
        documentType: 'E32',
        counterpartyTaxId: '00112345678',
        netAmount: 250000,
        taxAmount: 45000,
        total: 295000,
        settlement: { cash: 0, transfer: 295000, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
      });
      const row = (await fileOf(sales607, dataset({ sales: [large] }))).split('\r\n')[1].split('|');
      expect(row.slice(0, 3)).toEqual(['00112345678', '2', 'E320000000009']);
      expect(row[7]).toBe('250000.00');

      const anonymous = await sales607.build(dataset({ sales: [{ ...large, counterpartyTaxId: null }] }), {});
      expect(anonymous.refusal).toMatchObject({
        messageKey: 'compliance.report_607_record_incomplete',
        params: { count: 1, documents: 'E320000000009 (1)' },
      });
    });

    it('lets a note on a small factura de consumo through without the buyer, as the tool does', async () => {
      const note = sale({
        fiscalNumber: 'E340000000001',
        documentType: 'E34',
        modifiedFiscalNumber: 'E320000000001',
        counterpartyTaxId: null,
        netAmount: 50,
        taxAmount: 9,
        total: 59,
        settlement: { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 },
      });
      const row = (await fileOf(sales607, dataset({ sales: [note] }))).split('\r\n')[1].split('|');
      expect(row.slice(0, 4)).toEqual(['', '', 'E340000000001', 'E320000000001']);
    });

    it('refuses the lines the DGII tool rejects, naming each with the fields to correct', async () => {
      const result = await sales607.build(
        dataset({
          sales: [
            sale({ fiscalNumber: 'E310000000002', counterpartyTaxId: null }),
            sale({ fiscalNumber: 'E340000000002', documentType: 'E34', modifiedFiscalNumber: null }),
            sale({ fiscalNumber: 'E310000000003', netAmount: 10, taxAmount: 18 }),
            sale({ fiscalNumber: 'E310000000004', settlement: { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 } }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_607_record_incomplete',
        params: { count: 4, documents: 'E310000000002 (1); E340000000002 (4); E310000000003 (8); E310000000004 (17)' },
      });
    });

    it('writes the income type as one digit; unstated or unknown, the 01 every e-CF declared', async () => {
      const row = (await fileOf(sales607, dataset({ sales: [sale()], fiscalProfile: { tipoIngreso: '04' } }))).split('\r\n')[1];
      expect(row.split('|')[4]).toBe('4');
      for (const fiscalProfile of [{}, { tipoIngreso: '99' }] as Array<Record<string, string>>) {
        const unstated = (await fileOf(sales607, dataset({ sales: [sale()], fiscalProfile }))).split('\r\n')[1];
        // The e-CF builder's own default (`incomeTypeCode`): the two never disagree.
        expect(unstated.split('|')[4]).toBe('1');
      }
    });

    it('leaves an annulled comprobante to the 608', async () => {
      const body = await fileOf(
        sales607,
        dataset({ sales: [sale(), sale({ fiscalNumber: 'E310000000002', annulled: true })] }),
      );
      expect(body.split('\r\n')).toHaveLength(2);
      expect(body).toContain('607|131190317|202608|1');
      expect(body).not.toContain('E310000000002');
    });

    it('counts no records when the period is empty', async () => {
      expect(await fileOf(sales607, dataset())).toBe('607|131190317|202608|0');
    });

    it('ends lines in CRLF with no break after the last, as the DGII tool writes the file', async () => {
      const body = await fileOf(sales607, dataset({ sales: [sale(), sale({ fiscalNumber: 'E310000000002' })] }));
      expect(body.match(/\r\n/g)).toHaveLength(2);
      expect(body.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
      expect(body.endsWith('\r\n')).toBe(false);
    });
  });

  describe('607-FC — resumen de facturas de consumo', () => {
    it('totals every factura de consumo of the period, including those also in the TXT, and none annulled', async () => {
      const consumer = (overrides: Partial<ReturnSalesRecord>) =>
        sale({ documentType: 'B02', counterpartyTaxId: null, ...overrides });
      const body = await fileOf(
        consumerInvoices607,
        dataset({
          sales: [
            sale(), // a crédito fiscal: not a factura de consumo
            consumer({ fiscalNumber: 'B0200000001', netAmount: 100, taxAmount: 18, serviceCharge: 10 }),
            consumer({ fiscalNumber: 'E320000000001', documentType: 'E32', netAmount: 300000, taxAmount: 54000, counterpartyTaxId: '00112345678' }),
            consumer({ fiscalNumber: 'B0200000002', netAmount: 999, taxAmount: 0, annulled: true }),
          ],
        }),
      );
      expect(body.split('\r\n').slice(1)).toEqual([
        'Cantidad NCFs Emitidos de F.C.|2',
        'Total Monto Facturado|300100.00',
        'Total ITBIS Facturado|54018.00',
        'Impuesto Selectivo al Consumo|0.00',
        'Total Otros Impuestos/Tasas|0.00',
        'Total Monto Propina Legal|10.00',
        'De ellas, menores de RD$250,000.00|1',
      ]);
    });
  });

  describe('606 — compras', () => {
    it('emits a header and the full column set', async () => {
      const body = await fileOf(purchases606, dataset({ purchases: [purchase()] }));
      const [header, row] = body.split('\r\n');
      expect(header).toBe('606|131190317|202608|1');
      expect(row.split('|')).toHaveLength(23);
    });

    it('reports the tax actually borne, not one reverse-engineered from the total', async () => {
      // An exempt purchase: the old report derived 18 % from the inclusive total regardless.
      const body = await fileOf(
        purchases606,
        dataset({ purchases: [purchase({ goodsAmount: 1000, taxAmount: 0, total: 1000 })] }),
      );
      expect(body.split('\r\n')[1].split('|')[10]).toBe('0.00');
    });

    it('carries the withholding and the deductible remainder, as the DGII tool computes it', async () => {
      const body = await fileOf(
        purchases606,
        dataset({
          purchases: [
            purchase({
              paidOn: '2026-08-20',
              taxWithheld: 54,
              taxProportional: 30,
              taxToCost: 20,
              incomeTaxWithheld: 100,
              fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
            }),
          ],
        }),
      );
      const columns = body.split('\r\n')[1].split('|');
      expect(columns[6]).toBe('20260820'); // fecha de pago
      expect(columns[11]).toBe('54.00'); // ITBIS retenido
      expect(columns[12]).toBe('30.00'); // ITBIS sujeto a proporcionalidad
      expect(columns[13]).toBe('20.00'); // ITBIS llevado al costo
      // ITBIS por adelantar = facturado − llevado al costo (instructivo 606, campo 15; the tool's
      // `ItbisAdelantar = ItbisFacturado - ItbisAgregado`). Proportionality is not subtracted here.
      expect(columns[14]).toBe('160.00');
      expect(columns[16]).toBe('02'); // tipo de retención en ISR
      expect(columns[17]).toBe('100.00');
      expect(columns[22]).toBe('01'); // forma de pago: the method that settled it
    });

    it('reports a bill still owed at the end of the month as a purchase on credit, without a payment date', async () => {
      const body = await fileOf(purchases606, dataset({ purchases: [purchase({ paidOn: null })] }));
      const columns = body.split('\r\n')[1].split('|');
      expect(columns[6]).toBe('');
      expect(columns[22]).toBe('04');
    });

    it('leaves a payment made after the period, and its withholding, to the month it was made', async () => {
      const paidLater = purchase({
        paidOn: '2026-09-05',
        taxWithheld: 54,
        incomeTaxWithheld: 100,
        fiscalAttributes: { purchaseCategory: '02', isrRetentionType: '02' },
      });
      const august = (await fileOf(purchases606, dataset({ purchases: [paidLater] }))).split('\r\n')[1].split('|');
      expect(august[6]).toBe('');
      expect(august[11]).toBe('0.00');
      expect(august[16]).toBe('');
      expect(august[17]).toBe('0.00');
      expect(august[22]).toBe('04');

      // September's 606 sends it again, on its NCF and original date, with the withholding.
      const september = (
        await fileOf(purchases606, dataset({ period: { year: 2026, month: 9 }, purchases: [paidLater] }))
      ).split('\r\n')[1].split('|');
      expect(september[3]).toBe('B0100000001');
      expect(september[5]).toBe('20260810');
      expect(september[6]).toBe('20260905');
      expect(september[11]).toBe('54.00');
      expect(september[16]).toBe('02');
      expect(september[17]).toBe('100.00');
    });

    it('names the filer on the comprobantes it issues itself for minor expenses and payments abroad', async () => {
      const body = await fileOf(
        purchases606,
        dataset({
          // A valid RNC: the line is checked like any other, and the DGII rejects a wrong one.
          filerTaxId: '131190316',
          purchases: [
            purchase({ fiscalNumber: 'B1300000001', supplierTaxId: null, supplierName: 'Caja chica' }),
            purchase({ fiscalNumber: 'E470000000001', supplierTaxId: null, supplierName: 'Cloud Inc.', supplierCountry: 'US' }),
          ],
        }),
      );
      const [, minor, abroad] = body.split('\r\n');
      expect(minor.split('|').slice(0, 2)).toEqual(['131190316', '1']);
      expect(abroad.split('|').slice(0, 2)).toEqual(['131190316', '1']);
    });

    it('refuses the lines the DGII tool rejects, naming each with the fields to correct', async () => {
      const result = await purchases606.build(
        dataset({
          purchases: [
            // A comprobante de compras is issued to a person: a cédula, not an RNC.
            purchase({ fiscalNumber: 'B1100000001', supplierTaxId: '130862346' }),
            // An ISR withholding without its type.
            purchase({ fiscalNumber: 'B0100000003', paidOn: '2026-08-20', incomeTaxWithheld: 100 }),
            // Nothing billed.
            purchase({ fiscalNumber: 'B0100000004', goodsAmount: 0, servicesAmount: 0, taxAmount: 0 }),
            // Paid by a method that has no DGII code.
            purchase({ fiscalNumber: 'B0100000005', paidOn: '2026-08-20', paymentFiscalCode: null }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_606_record_incomplete',
        params: {
          count: 4,
          bills: 'B1100000001 (1); B0100000003 (17); B0100000004 (10); B0100000005 (23)',
        },
      });
    });

    it('refuses to produce a file the DGII would reject, naming the documents without a supplier id (QA B-02)', async () => {
      const result = await purchases606.build(
        dataset({
          purchases: [
            purchase(),
            purchase({ fiscalNumber: 'B0100000002', supplierTaxId: null, supplierName: 'Sin RNC SRL' }),
            purchase({ fiscalNumber: 'B0100000003', supplierTaxId: '130862347', supplierName: 'Dígito malo SRL' }),
          ],
        }),
        {},
      );
      expect(result.refusal).toMatchObject({
        messageKey: 'compliance.report_606_supplier_tax_id_missing',
        params: { count: 2, bills: 'B0100000002 (Sin RNC SRL), B0100000003 (Dígito malo SRL)' },
      });
      expect(result.file).toBeUndefined();
    });

    it('refuses a purchase nobody classified rather than filing a category it never stated', async () => {
      const result = await purchases606.build(
        dataset({ purchases: [purchase({ fiscalAttributes: {} })] }),
        {},
      );
      expect(result.refusal).toMatchObject({ messageKey: 'compliance.report_606_purchase_not_classified' });
    });

    describe('supplier credit notes', () => {
      it('reports the note as its own record, paired with the bill it modifies', async () => {
        const body = await fileOf(purchases606, dataset({ purchases: [purchase(), creditNote()] }));
        const [header, , noteRow] = body.split('\r\n');
        expect(header).toBe('606|131190317|202608|2');

        const columns = noteRow.split('|');
        expect(columns).toHaveLength(23);
        expect(columns[0]).toBe('130862346');
        expect(columns[3]).toBe('B0400000007'); // the note's own NCF
        expect(columns[4]).toBe('B0100000001'); // NCF modificado: the bill's
        expect(columns[5]).toBe('20260812');
        expect(columns[6]).toBe(''); // no payment date: it was not paid, it reduced a debt
        expect(columns[9]).toBe('200.00');
        expect(columns[10]).toBe('36.00');
        expect(columns[14]).toBe('36.00'); // the ITBIS credit it gives back
        expect(columns[22]).toBe('06'); // forma de pago: nota de crédito
      });

      it('refuses a note whose bill carries no NCF, naming it', async () => {
        const result = await purchases606.build(
          dataset({ purchases: [creditNote({ modifiedFiscalNumber: null })] }),
          {},
        );
        expect(result.refusal).toMatchObject({
          messageKey: 'compliance.report_606_credit_note_without_modified_ncf',
          params: { count: 1, notes: 'ND-2026-000001 (B0400000007)' },
        });
      });
    });
  });

  describe('608 — comprobantes anulados', () => {
    it('reports an annulled comprobante with the code recorded when it was voided', async () => {
      const body = await fileOf(
        annulled608,
        dataset({ sales: [sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentCode: '02', annulmentReason: 'Error de impresión' })] }),
      );
      const [header, row] = body.split('\r\n');
      expect(header).toBe('608|131190317|202608|1');
      expect(row).toBe('B0100000001|20260815|02');
    });

    it('leaves an e-NCF out: the 608 tool takes paper NCFs only, and an e-NCF is annulled by ANECF', async () => {
      const body = await fileOf(annulled608, dataset({ sales: [sale({ annulled: true, annulmentCode: '04' })] }));
      expect(body).toBe('608|131190317|202608|0');
    });

    it('derives the code from the words only where they are the DGII catalogue\'s own', async () => {
      const body = await fileOf(
        annulled608,
        dataset({ sales: [sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentReason: 'Devolución de productos' })] }),
      );
      expect(body.split('\r\n')[1]).toBe('B0100000001|20260815|06');
      expect(annulmentCode('Impresión defectuosa')).toBe('03');
      expect(annulmentCode('Errores de impresión')).toBe('02');
      expect(annulmentCode('Pérdida de talonario')).toBe('10');
      // Neither «duplicado» nor «cancelada» is one of the ten, and «06» is not «otros».
      expect(annulmentCode('Duplicado por error')).toBeNull();
      expect(annulmentCode('Cancelada')).toBeNull();
    });

    it('refuses an uncoded annulment unless the filer states its type, and then files that one', async () => {
      const voided = sale({ fiscalNumber: 'B0100000001', annulled: true, annulmentReason: 'Duplicado por error' });
      const refused = await annulled608.build(dataset({ sales: [voided] }), {});
      expect(refused.refusal).toMatchObject({
        messageKey: 'compliance.report_608_annulment_type_missing',
        params: { count: 1, documents: 'B0100000001 (Duplicado por error)' },
      });
      const body = await fileOf(annulled608, dataset({ sales: [voided] }), { tipoAnulacion: '04' });
      expect(body.split('\r\n')[1]).toBe('B0100000001|20260815|04');
    });

    it('reports nothing for a comprobante a credit note reversed', async () => {
      // It stays a sale of its period (607) and its note is the record of the reversal.
      expect(await fileOf(annulled608, dataset({ sales: [sale()] }))).toBe('608|131190317|202608|0');
    });
  });

  /**
   * Written from the DGII's «Herramienta de Envío Formato 609» v2018.5.0 (its «Generar Archivo»
   * macro and «Listas» sheet), not from the generator: header `609|RNC|AAAAMM|n`, then thirteen fields.
   */
  describe('609 — pagos al exterior', () => {
    const foreign = (overrides: Partial<ReturnPurchaseRecord> = {}) =>
      purchase({
        reference: 'bill-2',
        supplierName: 'Global Services, LLC',
        supplierTaxId: '12-3456789',
        supplierCountry: 'US',
        fiscalNumber: 'INV-2026/0815',
        date: '2026-08-20',
        paidOn: '2026-08-25',
        fiscalAttributes: { foreignServiceDetail: '21', foreignRelatedParty: '0' },
        paymentFiscalCode: null,
        servicesAmount: 5000,
        goodsAmount: 0,
        taxAmount: 0,
        incomeTaxWithheld: 1350,
        total: 5000,
        ...overrides,
      });

    it('writes the thirteen fields of the DGII tool', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign()] }));
      const [header, row] = body.split('\r\n');
      expect(header).toBe('609|131190317|202608|1');
      // name | 2 company (fees to companies) | NIT | 840 USA | 2 | 21 | not related | number | date | billed | paid | base | ISR
      expect(row).toBe('Global Services LLC|2|123456789|840|2|21|0|INV20260815|20260820|5000.00|20260825|5000.00|1350.00');
    });

    it('leaves the retention date empty and the base at zero when nothing was withheld', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign({ incomeTaxWithheld: 0 })] }));
      const boxes = body.split('\r\n')[1].split('|');
      expect(boxes).toHaveLength(13);
      expect(boxes.slice(10)).toEqual(['', '0.00', '0.00']);
    });

    it('dates the retention in the reported month when the payment falls in another', async () => {
      const body = await fileOf(foreign609, dataset({ foreign: [foreign({ paidOn: '2026-09-02' })] }));
      expect(body.split('\r\n')[1].split('|')[10]).toBe('20260820');
    });

    it('takes the kind of payee from the bill when the service does not fix it', async () => {
      const row = (await fileOf(
        foreign609,
        dataset({ foreign: [foreign({ fiscalAttributes: { foreignServiceDetail: '52', foreignRelatedParty: '1', foreignPayeeKind: '1' } })] }),
      )).split('\r\n')[1].split('|');
      expect(row.slice(1, 7)).toEqual(['1', '123456789', '840', '5', '52', '1']);
    });

    it('refuses the file and names the payments with missing fields, instead of guessing them', async () => {
      const result = await foreign609.build(
        dataset({
          foreign: [
            foreign({ reference: 'bill-3', fiscalNumber: null, supplierCountry: null, fiscalAttributes: { foreignServiceDetail: '52' } }),
          ],
        }),
        {},
      );
      expect(result).toEqual({
        refusal: {
          messageKey: 'compliance.report_609_payment_incomplete',
          params: { count: 1, bills: 'bill-3 (Global Services, LLC: 2, 4, 7, 8)' },
        },
      });
    });
  });

  /**
   * What the Tesorería de la Seguridad Social is told about the month's payroll.
   *
   * These were a service of the payroll module with their own HTTP routes, so a Dominican filing
   * lived in payroll and the module knew the names of four funds.
   */
  describe('TSS — seguridad social', () => {
    const payslip = (overrides: Partial<ReturnPayslipRecord> = {}): ReturnPayslipRecord => ({
      employeeName: 'Ana Pérez',
      socialSecurityNumber: '12345678901',
      contributoryBase: 50_000,
      contributions: [
        { code: 'AFP', employeeAmount: 1437.5, employerAmount: 3914 },
        { code: 'SFS', employeeAmount: 1526.5, employerAmount: 3573.5 },
        { code: 'SRL', employeeAmount: 0, employerAmount: 605 },
        { code: 'INFOTEP', employeeAmount: 0, employerAmount: 500 },
      ],
      ...overrides,
    });

    it('declares what was paid, fund by fund, from the period’s approved payslips', async () => {
      const body = await fileOf(suir, dataset({ payslips: [payslip()] }));
      const [, period, count, columns, row] = body.split('\n');

      expect(period).toBe('# Periodo: 202608');
      expect(count).toBe('# Empleados: 1');
      expect(columns).toContain('NSS|Nombre|SalarioCotizable');
      // NSS, name, contributory base, then each fund's employee and employer share.
      expect(row).toBe('12345678901|Ana Pérez|50000.00|1437.50|3914.00|1526.50|3573.50|605.00|500.00');
    });

    it('sums a fund that appears twice, as an adjustment run leaves it', async () => {
      const body = await fileOf(
        suir,
        dataset({
          payslips: [
            payslip({
              contributions: [
                { code: 'AFP', employeeAmount: 1000, employerAmount: 2000 },
                { code: 'AFP', employeeAmount: 437.5, employerAmount: 1914 },
              ],
            }),
          ],
        }),
      );
      expect(body.split('\n')[4]).toContain('|1437.50|3914.00|');
    });

    it('declares each worker once, however many runs paid them in the month', async () => {
      // A fortnightly payroll: two approved runs, one record for the TSS.
      const half = payslip({
        contributoryBase: 25_000,
        contributions: [
          { code: 'AFP', employeeAmount: 718.75, employerAmount: 1957 },
          { code: 'SFS', employeeAmount: 763.25, employerAmount: 1786.75 },
          { code: 'SRL', employeeAmount: 0, employerAmount: 302.5 },
          { code: 'INFOTEP', employeeAmount: 0, employerAmount: 250 },
        ],
      });
      const body = await fileOf(suir, dataset({ payslips: [half, half, payslip({ employeeName: 'Luis Gómez', socialSecurityNumber: '40212345678' })] }));
      const lines = body.split('\n');
      expect(lines[2]).toBe('# Empleados: 2');
      expect(lines[4]).toBe('12345678901|Ana Pérez|50000.00|1437.50|3914.00|1526.50|3573.50|605.00|500.00');
      expect(lines[5]).toMatch(/^40212345678\|Luis Gómez\|50000\.00\|/);
    });

    it('refuses a worker the TSS could not identify, naming them', async () => {
      const result = await suir.build(dataset({ payslips: [payslip(), payslip({ employeeName: 'Sin Documento', socialSecurityNumber: null })] }), {});
      expect(result.refusal).toEqual({ messageKey: 'returns.do.tss_employee_id_missing', params: { count: 1, employees: 'Sin Documento' } });
    });

    it('refuses to declare a period nothing was approved for', async () => {
      // Declaring a calculation nobody was paid is the one thing this filing must never do.
      const result = await suir.build(dataset(), {});
      expect(result.refusal).toMatchObject({ messageKey: 'returns.do.tss_requires_approved_run' });
    });

    it('reports who joined, who left and whose salary changed, in the TSS’s own words', async () => {
      const body = await fileOf(
        novedades,
        dataset({
          events: [
            { kind: 'HIRE', employeeName: 'Ana Pérez', socialSecurityNumber: '1', effectiveDate: '2026-08-03', salary: null, currencyCode: null },
            { kind: 'SALARY_CHANGE', employeeName: 'Luis Gómez', socialSecurityNumber: '2', effectiveDate: '2026-08-15', salary: 60_000, currencyCode: 'DOP' },
            { kind: 'TERMINATION', employeeName: 'Sara Díaz', socialSecurityNumber: null, effectiveDate: '2026-08-28', salary: null, currencyCode: null },
          ],
        }),
      );
      const [, , count, , ...rows] = body.split('\n');

      expect(count).toBe('# Registros: 3');
      expect(rows[0]).toBe('ALTA|1|Ana Pérez|20260803|');
      expect(rows[1]).toBe('CAMBIO_SALARIO|2|Luis Gómez|20260815|60000.00');
      expect(rows[2]).toBe('BAJA||Sara Díaz|20260828|');
    });

    it('needs the right to read payroll, which reading a sales return is not', () => {
      expect(suir.permission).toBe('payroll:view');
      expect(novedades.permission).toBe('payroll:view');
      expect(sales607.permission).toBeUndefined();
    });
  });

  it('declares what each filing is, for the door that offers it', () => {
    expect([purchases606, sales607, annulled608, foreign609].map((filing) => filing.code)).toEqual(['606', '607', '608', '609']);
    for (const filing of [purchases606, sales607, annulled608, foreign609]) {
      expect(filing.periodicity).toBe('MONTHLY');
      expect(filing.tracked).toBe(true);
      expect(filing.mediaType).toContain('text/plain');
      expect(filing.fileName({ year: 2026, month: 8, from: '2026-08-01', to: '2026-08-31' })).toBe(`DGII_${filing.code}_202608.txt`);
    }
  });
});
