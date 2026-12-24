import { normaliseScalePlu, scalePluTransformer } from '../inventory/contracts/scale-plu';
import { PosService } from './pos.service';
import { PosShiftStatus } from './entities/pos-shift.entity';
import { PosScaleLabelFormat } from './entities/pos-scale-label-format.entity';
import { replaceScaleLabelFormats, scaleLabelFormatsOf } from './pos-scale-labels';

/** Doc 15, V6: what the server keeps for the till's devices. */
describe('store devices', () => {
  describe('a product\'s scale PLU', () => {
    it('is kept as digits without leading zeros, so every label width finds the same item', () => {
      expect(normaliseScalePlu('00123')).toBe('123');
      expect(normaliseScalePlu(' 0123 ')).toBe('123');
      expect(normaliseScalePlu('0000')).toBe('0');
      expect(normaliseScalePlu('')).toBeNull();
      expect(normaliseScalePlu(null)).toBeNull();
      expect(scalePluTransformer.to('000042')).toBe('42');
    });

    it('passes anything that is not 1–6 digits through, for the DTO and the column CHECK to refuse', () => {
      expect(normaliseScalePlu('12A')).toBe('12A');
      expect(normaliseScalePlu('1234567')).toBe('1234567');
    });
  });

  describe('scale label layouts', () => {
    /** An entity manager holding the layouts in memory, transaction included. */
    function memory() {
      let rows: Array<Record<string, unknown>> = [];
      const manager: any = {
        find: jest.fn(async (_entity: unknown, options: { where: { organizationId: string } }) =>
          rows.filter((row) => row.organizationId === options.where.organizationId).sort((a, b) => String(a.prefix).localeCompare(String(b.prefix))),
        ),
        delete: jest.fn(async (_entity: unknown, where: { organizationId: string }) => {
          rows = rows.filter((row) => row.organizationId !== where.organizationId);
        }),
        insert: jest.fn(async (_entity: unknown, values: Array<Record<string, unknown>>) => {
          rows.push(...values);
        }),
      };
      manager.transaction = jest.fn(async (work: (tx: unknown) => unknown) => work(manager));
      return { manager, rows: () => rows };
    }

    const weight = { prefix: '21', pluDigits: 5, value: 'WEIGHT' as const, decimals: 3, weightUnit: 'kg', valueCheckDigit: false };
    const price = { prefix: '20', pluDigits: 4, value: 'PRICE' as const, decimals: 2, weightUnit: 'KG', valueCheckDigit: true };

    it('replaces the company\'s layouts in one transaction, and reads them back by prefix', async () => {
      const { manager } = memory();
      await manager.insert(PosScaleLabelFormat, [{ organizationId: 'org-2', prefix: '29', pluDigits: 6, value: 'WEIGHT', decimals: 0, weightUnit: 'G', valueCheckDigit: false }]);
      const saved = await replaceScaleLabelFormats(manager, 'org-1', [weight, price], 'admin-1');
      expect(manager.transaction).toHaveBeenCalledTimes(1);
      expect(saved).toEqual([
        { prefix: '20', prefixes: ['20'], pluDigits: 4, value: 'PRICE', decimals: 2, weightUnit: '', valueCheckDigit: true },
        { prefix: '21', prefixes: ['21'], pluDigits: 5, value: 'WEIGHT', decimals: 3, weightUnit: 'KG', valueCheckDigit: false },
      ]);
      // Another company's layouts are not touched.
      expect(await scaleLabelFormatsOf(manager, 'org-2')).toHaveLength(1);
      // An empty list removes them all: the till then reads no scale labels.
      await expect(replaceScaleLabelFormats(manager, 'org-1', [], 'admin-1')).resolves.toEqual([]);
    });

    it('refuses a layout no scale could print, and a prefix given twice, before writing anything', async () => {
      const { manager } = memory();
      await expect(replaceScaleLabelFormats(manager, 'org-1', [{ ...weight, weightUnit: 'L' }], null)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.scale_label.invalid_weight_unit' }),
      });
      await expect(replaceScaleLabelFormats(manager, 'org-1', [{ ...price, pluDigits: 6 }], null)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.scale_label.value_check_digit_needs_4_or_5_digits' }),
      });
      await expect(replaceScaleLabelFormats(manager, 'org-1', [weight, { ...price, prefix: '21' }], null)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.scale_label.repeated_prefix' }),
      });
      expect(manager.transaction).not.toHaveBeenCalled();
    });
  });

  describe('opening the drawer with no sale', () => {
    function service(shift: Record<string, unknown> | null) {
      const shifts: any = { findOne: jest.fn(async () => shift) };
      const manager: any = {
        create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
        save: jest.fn(async (values: Record<string, unknown>) => ({ id: 'opening-1', openedAt: new Date('2026-12-20T15:00:00Z'), ...values })),
      };
      const none = {} as never;
      const pos = new PosService(shifts, none, none, { manager } as never, none, none, none, none, none, none, none, none, none);
      return { pos, manager };
    }
    const supervisor = { id: 'supervisor-1', organizationId: 'org-1', permissions: ['pos:manage_shifts'] } as never;

    it('records who opened it, on which shift and terminal, and why', async () => {
      const { pos, manager } = service({ id: 's1', terminalId: 'caja-2', status: PosShiftStatus.OPEN });
      await expect(pos.recordDrawerOpening('org-1', 's1', '  QA-cambio para el cliente ', supervisor)).resolves.toEqual({
        id: 'opening-1',
        openedAt: new Date('2026-12-20T15:00:00Z'),
      });
      expect(manager.create).toHaveBeenCalledWith(expect.anything(), {
        organizationId: 'org-1',
        shiftId: 's1',
        terminalId: 'caja-2',
        openedBy: 'supervisor-1',
        reason: 'QA-cambio para el cliente',
      });
    });

    it('refuses an opening on a closed shift, on another company\'s shift, and without a reason', async () => {
      await expect(service({ id: 's1', terminalId: 'main', status: PosShiftStatus.CLOSED }).pos.recordDrawerOpening('org-1', 's1', 'QA-motivo', supervisor)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.shift_already_closed' }),
      });
      await expect(service(null).pos.recordDrawerOpening('org-1', 's9', 'QA-motivo', supervisor)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.shift_not_found' }),
      });
      const { pos, manager } = service({ id: 's1', terminalId: 'main', status: PosShiftStatus.OPEN });
      await expect(pos.recordDrawerOpening('org-1', 's1', ' a ', supervisor)).rejects.toMatchObject({
        response: expect.objectContaining({ message: 'pos.drawer.reason_required' }),
      });
      expect(manager.save).not.toHaveBeenCalled();
    });
  });
});
