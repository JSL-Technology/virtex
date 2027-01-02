import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { PaymentTermsService } from './payment-terms.service';
import { paymentTermsFor } from './contracts/payment-terms.testing';
import type { UpdatePaymentTermDto } from './dto/payment-term.dto';

/**
 * The payment-terms master and the contract every document asks for its due dates (ARQ-11), over
 * the real tables: the deferred trigger, the unique code and the foreign keys are part of what is
 * tested.
 */
describeWithDb('PaymentTermsService', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let org: string;
  let other: string;
  let terms: PaymentTermsService;

  const dto = (code: string, installments: Array<[number, number]>, extra: Partial<UpdatePaymentTermDto> = {}): UpdatePaymentTermDto =>
    ({
      code,
      name: code,
      installments: installments.map(([percentage, dueDays]) => ({ percentage, dueDays })),
      ...extra,
    }) as UpdatePaymentTermDto;
  const ask = (request: Partial<Parameters<PaymentTermsService['dueScheduleFor']>[0]>) =>
    terms.dueScheduleFor({ organizationId: org, issueDate: '2026-03-01', total: 1000, currencyCode: 'DOP', ...request });

  /** A company's term by code, retired ones included; fails the test when it is not there. */
  const byCode = async (organizationId: string, code: string) => {
    const term = (await terms.findAll(organizationId, { includeInactive: true })).find((candidate) => candidate.code === code);
    if (!term) throw new Error(`no term ${code}`);
    return term;
  };

  let net30: string;
  let half: string;
  let defaultTerm: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    other = await createTestOrganization(db.admin, 'QA-arq11-terms-other');
    org = await createTestOrganization(db.admin, 'QA-arq11-terms');
    terms = paymentTermsFor(db.uow) as PaymentTermsService;
    // The company's own master, as its settings screen creates it: in its unit of work.
    await db.asTenant(org, async () => {
      defaultTerm = (await terms.create(dto('NET10', [[100, 10]], { isDefault: true }), org)).id;
      net30 = (await terms.create(dto('net30', [[100, 30]]), org)).id;
      half = (await terms.create(dto('HALF', [[50, 30], [50, 60]], { earlyPaymentDiscount: { percentage: 2, withinDays: 10 } }), org)).id;
    });
  });
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, other);
    await dropTestOrganization(db.admin, org);
  });

  afterAll(() => db?.close());

  describe('the master', () => {
    it('stores a term whole, its installments in order, the code upper-cased by the DTO', () =>
      db.asTenant(org, async () => {
        const term = await terms.findOne(half, org);
        expect(term.installments.map((part) => [Number(part.percentage), part.dueDays])).toEqual([
          [50, 30],
          [50, 60],
        ]);
        expect(Number(term.earlyDiscountPercentage)).toBe(2);
        expect(term.earlyDiscountDays).toBe(10);
      }));

    it('refuses a term that does not add up, with the shared rule, and stores nothing', () =>
      db.asTenant(org, async () => {
        await expect(terms.create(dto('BAD', [[60, 30]]), org)).rejects.toMatchObject({
          messageKey: 'payment_terms.percentages_must_total_100',
        });
        await expect(terms.create(dto('LATE', [[100, 30]], { earlyPaymentDiscount: { percentage: 2, withinDays: 30 } }), org)).rejects.toMatchObject({
          messageKey: 'payment_terms.discount_invalid',
        });
        expect((await terms.findAll(org, { includeInactive: true })).map((term) => term.code)).not.toContain('BAD');
      }));

    it('holds the rule in the database too: installments that do not total 100 % do not commit', () =>
      db.asTenant(org, async () => {
        await expect(
          db.uow.transaction(async (manager) => {
            await manager.query(`DELETE FROM payment_term_installments WHERE payment_term_id = $1 AND sequence = 2`, [half]);
          }),
        ).rejects.toThrow();
        expect((await terms.findOne(half, org)).installments).toHaveLength(2);
      }));

    it('refuses a code the company already has', () =>
      db.asTenant(org, async () => {
        await expect(terms.create(dto('NET30', [[100, 30]]), org)).rejects.toMatchObject({ messageKey: 'payment_terms.code_taken' });
        // Another company may use it.
        await expect(db.asTenant(other, () => terms.create(dto('NET30', [[100, 30]]), other))).resolves.toMatchObject({ code: 'NET30' });
      }));

    it('keeps one default: marking another moves it, and the default cannot be unset, retired or deleted', () =>
      db.asTenant(org, async () => {
        await expect(terms.update(defaultTerm, dto('NET10', [[100, 10]], { isDefault: false }), org)).rejects.toMatchObject({
          messageKey: 'payment_terms.default_cannot_be_unset',
        });
        await expect(terms.setActive(defaultTerm, false, org)).rejects.toMatchObject({
          messageKey: 'payment_terms.default_cannot_be_deactivated',
        });
        await expect(terms.remove(defaultTerm, org)).rejects.toMatchObject({ messageKey: 'payment_terms.default_cannot_be_deleted' });

        const current = await terms.findOne(net30, org);
        await terms.update(net30, dto('NET30', [[100, 30]], { isDefault: true, version: current.version }), org);
        const all = await terms.findAll(org);
        expect(all.filter((term) => term.isDefault).map((term) => term.code)).toEqual(['NET30']);
        // Back as it was, for the rest of the suite.
        const ten = await terms.findOne(defaultTerm, org);
        await terms.update(defaultTerm, dto('NET10', [[100, 10]], { isDefault: true, version: ten.version }), org);
      }));

    it('refuses an edit made over a version someone else has since changed', () =>
      db.asTenant(org, async () => {
        const { version } = await terms.findOne(half, org);
        await terms.update(half, dto('HALF', [[50, 30], [50, 60]], { name: 'Mitad', version, earlyPaymentDiscount: { percentage: 2, withinDays: 10 } }), org);
        await expect(
          terms.update(half, dto('HALF', [[100, 45]], { version }), org),
        ).rejects.toMatchObject({ messageKey: 'payment_terms.changed_by_someone_else' });
        expect((await terms.findOne(half, org)).installments).toHaveLength(2);
      }));

    it('deletes a term nothing uses; one a customer uses is refused and can be retired instead', () =>
      db.asTenant(org, async () => {
        const spare = await terms.create(dto('SPARE', [[100, 5]]), org);
        await terms.remove(spare.id, org);
        await expect(terms.findOne(spare.id, org)).rejects.toMatchObject({ messageKey: 'payment_terms.not_found' });

        const used = await terms.create(dto('USED', [[100, 7]]), org);
        await db.admin.query(`INSERT INTO customers (organization_id, "companyName", payment_term_id) VALUES ($1, 'QA term user', $2)`, [org, used.id]);
        await expect(terms.remove(used.id, org)).rejects.toMatchObject({ messageKey: 'payment_terms.in_use' });
        await terms.setActive(used.id, false, org);
        expect((await terms.options(org)).map((option) => option.code)).not.toContain('USED');
        await expect(terms.assertAssignable(org, used.id)).rejects.toMatchObject({ messageKey: 'payment_terms.inactive' });
      }));

    it("never reads or assigns another company's term", () =>
      db.asTenant(org, async () => {
        // The other company's term, looked up as that company; then asked for as this one.
        const foreign = await db.asTenant(other, () => byCode(other, 'NET30'));
        await expect(terms.findOne(foreign.id, org)).rejects.toMatchObject({ messageKey: 'payment_terms.not_found' });
        await expect(terms.assertAssignable(org, foreign.id)).rejects.toMatchObject({ messageKey: 'payment_terms.not_found' });
        await expect(ask({ paymentTermId: foreign.id })).rejects.toMatchObject({ messageKey: 'payment_terms.not_found' });
      }));
  });

  describe('the contract: when a document falls due', () => {
    it('1. a term chosen on the document: its schedule, due on the last installment, with its discount', () =>
      db.asTenant(org, async () => {
        const due = await ask({ paymentTermId: half, partyPaymentTermId: net30 });
        expect(due).toEqual({
          paymentTermId: half,
          schedule: [
            { dueDate: '2026-03-31', percentage: 50, amount: 500 },
            { dueDate: '2026-04-30', percentage: 50, amount: 500 },
          ],
          dueDate: '2026-04-30',
          earlyPaymentDiscount: { percentage: 2, until: '2026-03-11' },
        });
      }));

    it('a date given with a term must be the one the term gives', () =>
      db.asTenant(org, async () => {
        await expect(ask({ paymentTermId: net30, dueDate: '2026-03-20' })).rejects.toMatchObject({
          messageKey: 'payment_terms.due_date_differs_from_term',
        });
        await expect(ask({ paymentTermId: net30, dueDate: '2026-03-31' })).resolves.toMatchObject({ dueDate: '2026-03-31' });
      }));

    it('2. a typed date: one installment on it, no term; never before the issue date', () =>
      db.asTenant(org, async () => {
        await expect(ask({ dueDate: '2026-03-20', partyPaymentTermId: net30 })).resolves.toEqual({
          paymentTermId: null,
          schedule: [{ dueDate: '2026-03-20', percentage: 100, amount: 1000 }],
          dueDate: '2026-03-20',
          earlyPaymentDiscount: null,
        });
        await expect(ask({ dueDate: '2026-02-28' })).rejects.toMatchObject({ messageKey: 'payment_terms.due_date_before_issue' });
      }));

    it("3. the party's term; 4. the company default when the party has none or it was retired", () =>
      db.asTenant(org, async () => {
        await expect(ask({ partyPaymentTermId: net30 })).resolves.toMatchObject({ paymentTermId: net30, dueDate: '2026-03-31' });
        await expect(ask({})).resolves.toMatchObject({ paymentTermId: defaultTerm, dueDate: '2026-03-11' });
        const retired = await byCode(org, 'USED');
        await expect(ask({ partyPaymentTermId: retired.id })).resolves.toMatchObject({ paymentTermId: defaultTerm });
      }));

    it('splits to the cent, the rounding on the last installment', () =>
      db.asTenant(org, async () => {
        const thirds = await terms.create(dto('THIRDS', [[33.33, 10], [33.33, 20], [33.34, 30]]), org);
        const due = await ask({ paymentTermId: thirds.id, total: 100 });
        expect(due.schedule.map((line) => line.amount)).toEqual([33.33, 33.33, 33.34]);
      }));

    it('reads codes and days for import and export files', () =>
      db.asTenant(org, async () => {
        expect(await terms.activeTermIdByCode(org, ' net30 ')).toBe(net30);
        expect(await terms.activeTermIdByCode(org, 'USED')).toBeNull(); // retired
        expect(await terms.singleInstallmentTermOf(org, 30)).toBe(net30);
        expect(await terms.singleInstallmentTermOf(org, 31)).toBeNull();
        const described = await terms.describe(org, [net30, half, net30]);
        expect(described.get(net30)).toEqual({ code: 'NET30', creditDays: 30 });
        expect(described.get(half)).toEqual({ code: 'HALF', creditDays: null });
      }));
  });
});
