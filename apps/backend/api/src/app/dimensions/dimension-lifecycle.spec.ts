import { DimensionsService } from './dimensions.service';
import { Dimension } from './entities/dimension.entity';
import { DimensionRule } from './entities/dimension-rule.entity';
import { normaliseDimensionTags } from './dimension-tags';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * Analytic dimensions are immutable once posted lines use them.
 *
 * Part of the record-lifecycle audit (docs/CICLO_DE_VIDA_DE_REGISTROS.md): a record nothing
 * depends on can be deleted; a used one is deactivated, closed, cancelled or retired; a posted one
 * is reversed. This `remove()` used to be a bare `repository.delete()`.
 */
describeWithDb('dimension lifecycle', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'dimension lifecycle');
  });

  afterAll(() => dropTestOrganization(db.admin, organizationId));

  afterAll(() => db?.close());

  it('refuses to rename or delete a dimension posted lines are tagged with', () =>
    db.asTenant(organizationId, async () => {
      const dimensions = new DimensionsService(
        db.uow.getRepository(Dimension),
        db.uow.getRepository(DimensionRule),
        db.uow,
      );
      const dimension = await dimensions.create({ name: `Centro ${Date.now()}`, values: [{ value: 'Ventas' }] } as never, organizationId);

      // A posted, balanced entry tagged with the dimension.
      const [ledger, journal, entry, account] = [await newId(db.admin), await newId(db.admin), await newId(db.admin), await newId(db.admin)];
      await db.admin.query(`INSERT INTO ledgers (id, organization_id, name, currency) VALUES ($1, $2, 'Principal', 'DOP')`, [
        ledger,
        organizationId,
      ]);
      await db.admin.query(
        `INSERT INTO journals (id, organization_id, code, name, type) VALUES ($1, $2, 'GENERAL', 'General', 'GENERAL')`,
        [journal, organizationId],
      );
      await db.admin.query(
        `INSERT INTO accounts (id, organization_id, code, name, type, category, nature, "isPostable", version, effective_from)
         VALUES ($1, $2, '6101', '{"es":"Gastos"}'::jsonb, 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', true, 1, '2000-01-01')`,
        [account, organizationId],
      );
      await db.admin.query(
        `INSERT INTO journal_entries (id, organization_id, ledger_id, journal_id, date, description)
         VALUES ($1, $2, $3, $4, '2026-09-01', 'Gasto')`,
        [entry, organizationId, ledger, journal],
      );
      // Balanced and valued in the ledger, in ONE transaction: the ledger's balance check runs at
      // commit and must see the whole entry.
      await db.uow.transaction(async (manager) => {
        for (const [debit, credit] of [
          [100, 0],
          [0, 100],
        ]) {
          const line = await newId(db.admin);
          await manager.query(
            `INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, dimensions)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
            [line, entry, account, debit, credit, JSON.stringify({ [dimension.name]: 'Ventas' })],
          );
          await manager.query(
            `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit)
             VALUES ($1, $2, $3, $4)`,
            [line, ledger, debit, credit],
          );
        }
      });

      await expect(
        dimensions.update(dimension.id, { name: 'Otro nombre' } as never, organizationId),
      ).rejects.toMatchObject({ messageKey: 'dimensions.dimension_in_use' });
      await expect(dimensions.remove(dimension.id, organizationId)).rejects.toMatchObject({
        messageKey: 'dimensions.dimension_in_use',
      });
      const ventas = dimension.values.find((value) => value.value === 'Ventas');
      await expect(
        dimensions.update(dimension.id, { values: [{ id: ventas?.id, value: 'Comercial' }] } as never, organizationId),
      ).rejects.toMatchObject({ messageKey: 'dimensions.dimension_value_in_use' });
    }));

  it('retires a used value instead of deleting it, and keeps the tree its parents describe', () =>
    db.asTenant(organizationId, async (manager) => {
      const dimensions = new DimensionsService(
        db.uow.getRepository(Dimension),
        db.uow.getRepository(DimensionRule),
        db.uow,
      );
      const created = await dimensions.create(
        {
          name: `Region ${Date.now()}`,
          description: 'Zonas de venta',
          values: [
            { value: 'NORTE', name: 'Region norte' },
            { value: 'SANTIAGO', name: 'Santiago', parent: 'NORTE' },
            { value: 'SUR' },
          ],
        },
        organizationId,
      );
      expect(created.values.find((value) => value.value === 'SANTIAGO')?.parent).toBe('NORTE');
      expect(created.inUse).toBe(false);

      const retired = await dimensions.update(
        created.id,
        {
          values: [
            { value: 'NORTE', name: 'Region norte' },
            { value: 'SANTIAGO', name: 'Santiago', parent: 'NORTE' },
            { value: 'SUR', isActive: false },
          ],
        },
        organizationId,
      );
      expect(retired.values.find((value) => value.value === 'SUR')?.isActive).toBe(false);

      await expect(
        dimensions.update(
          created.id,
          { values: [{ value: 'NORTE', parent: 'SANTIAGO' }, { value: 'SANTIAGO', parent: 'NORTE' }] },
          organizationId,
        ),
      ).rejects.toMatchObject({ messageKey: 'dimensions.value_cycle' });
      await expect(
        dimensions.create({ name: created.name, values: [] }, organizationId),
      ).rejects.toMatchObject({ messageKey: 'dimensions.dimension_name_taken' });

      // Posting checks the tags against the list: unknown and retired values are refused.
      await expect(
        normaliseDimensionTags(manager, organizationId, [{ dimensions: { [created.name]: 'NORTE ' } }]),
      ).resolves.toEqual([{ [created.name]: 'NORTE' }]);
      await expect(
        normaliseDimensionTags(manager, organizationId, [{ dimensions: { [created.name]: 'ESTE' } }]),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.unknown_dimension_value' });
      await expect(
        normaliseDimensionTags(manager, organizationId, [{ dimensions: { [created.name]: 'SUR' } }]),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.inactive_dimension_value' });
      await expect(
        normaliseDimensionTags(manager, organizationId, [{ dimensions: { Inexistente: 'X' } }]),
      ).rejects.toMatchObject({ messageKey: 'journal_entries.unknown_dimension' });
      await expect(
        normaliseDimensionTags(manager, organizationId, [{ dimensions: { [created.name]: '  ' } }, {}]),
      ).resolves.toEqual([undefined, undefined]);
    }));
});
